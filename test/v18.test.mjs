// v1.8–1.9: Claude se conecta solo. Gancho de Claude Code (sube cada sesión) y conector de claude.ai (MCP).
// Todo lo que se importa tapa llaves y contraseñas. No gasta: no usa modelos.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { spawnSync } from 'node:child_process'
import { abrirBase } from '../src/db.js'
import { taparSecretos, docSesionClaude, sesionDeJsonl, crearPaquete, agregarDocumento } from '../src/conocimiento.js'
import { scriptSh, scriptPs, entradaGancho, ajustarSettings, tieneGancho } from '../src/gancho-claude.js'
import { armar } from '../src/iniciar.js'
import { proveedorFalso } from '../src/llm.js'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-'))
const LLAVE_FALSA = 'sk-or-v1-0123456789abcdef0123456789abcdef0123'

// Líneas de una sesión de Claude Code (mismo formato que ~/.claude/projects/<proyecto>/<id>.jsonl).
const jsonl = (mensajes, { sesion = 'ses-1', cwd = '/Users/juan/trabajo/tienda' } = {}) =>
  mensajes
    .map(([quien, texto]) =>
      JSON.stringify(
        quien === 'u'
          ? { type: 'user', sessionId: sesion, cwd, message: { content: texto } }
          : { type: 'assistant', sessionId: sesion, cwd, message: { content: [{ type: 'text', text: texto }] } },
      ),
    )
    .join('\n') + '\n'

test('taparSecretos: tapa llaves y contraseñas, deja lo normal', () => {
  const casos = [
    [`mi llave ${LLAVE_FALSA} listo`, 'mi llave [dato oculto] listo'],
    ['sk-ant-api03-AbCdEf0123456789AbCdEf0123456789', '[dato oculto]'],
    ['X-API-Key: a1b2c3d4e5f6a7b8c9d0', 'X-API-Key: [dato oculto]'],
    ['Authorization: Bearer abcDEF123456ghiJKL', 'Authorization: Bearer [dato oculto]'],
    ['la contraseña es Lab2026!x', 'la contraseña es [dato oculto]'],
    ['token=ghp_abcdefghijklmnopqrstuvwxyz0123456789', 'token=[dato oculto]'],
    ['una llave larga 9f8e7d6c5b4a39281706f5e4d3c2b1a09f8e7d6c5b4a3928 en medio', 'una llave larga [dato oculto] en medio'],
  ]
  for (const [entrada, salida] of casos) assert.equal(taparSecretos(entrada), salida, entrada)
  for (const normal of [
    'la clave es importante para el negocio',
    'precio $1,850 con instalación, 90 días de garantía',
    'sesión d65eafe0-d239-438c-8cf3-6b9f5c97bf6e',
    'el commit 998fcd4 arregló el bug',
    'https://gestorpro.ejemplo.com/api/v1/horarios',
  ])
    assert.equal(taparSecretos(normal), normal)
})

test('agregarDocumento tapa secretos en el texto y en el título', () => {
  const db = abrirBase(':memory:')
  const paq = crearPaquete(db, 'Pruebas')
  agregarDocumento(db, paq, { origen: 'x', titulo: `llave ${LLAVE_FALSA}`, texto: `Usuario: aquí está ${LLAVE_FALSA}\n\nClaude: gracias` })
  const t = db.prepare('SELECT texto FROM trozos WHERE paquete_id = ?').all(paq).map((r) => r.texto).join(' ')
  const titulo = db.prepare('SELECT titulo FROM documentos WHERE paquete_id = ?').get(paq).titulo
  assert.doesNotMatch(t + titulo, /sk-or-v1/)
  assert.match(t, /\[dato oculto\]/)
})

test('sesiones: de archivo (esta compu) y de texto (las manda el gancho), con título y llaves tapadas', () => {
  const dir = path.join(tmp(), 'proy')
  fs.mkdirSync(dir)
  const ruta = path.join(dir, 'abc.jsonl')
  fs.writeFileSync(ruta, jsonl([['u', 'conecta GestorPro, la X-API-Key: gp_9f8e7d6c5b4a3928'], ['a', 'Listo, quedó guardada.']]))
  const d = docSesionClaude(ruta)
  assert.equal(d.origen, 'claude-code/abc')
  assert.match(d.titulo, /^conecta GestorPro.*\(proy\)$/)
  assert.doesNotMatch(d.titulo + d.texto, /gp_9f8e7d6c5b4a3928/)

  const s = sesionDeJsonl(jsonl([['u', 'hola'], ['a', 'qué tal']], { sesion: 's-9', cwd: 'C:\\Users\\ana\\tienda' }))
  assert.equal(s.origen, 'claude-code/s-9')
  assert.equal(s.proyecto, 'tienda')
  assert.equal(s.texto, 'Usuario: hola\n\nClaude: qué tal')
  // Lo que manda el gancho (session_id y cwd) manda sobre lo de las líneas.
  assert.equal(sesionDeJsonl(jsonl([['u', 'x']]), { sesion: 'otra', cwd: '/home/ana/bancos' }).proyecto, 'bancos')
})

test('settings.json de Claude Code: agrega el gancho sin tocar lo demás, no lo duplica y se quita limpio', () => {
  const antes = {
    model: 'opus',
    permissions: { allow: ['Bash(npm test)'] },
    hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say listo' }] }], PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'revisar.sh' }] }] },
  }
  const entrada = entradaGancho({ sistema: 'darwin', ruta: '/Users/juan/.labcel/subir-sesion-claude.sh' })
  const con = ajustarSettings(antes, entrada)
  assert.equal(con.model, 'opus')
  assert.deepEqual(con.permissions, antes.permissions)
  assert.equal(con.hooks.Stop.length, 2, 'el gancho que ya tenía se queda')
  assert.equal(con.hooks.SessionEnd.length, 1)
  assert.deepEqual(con.hooks.PreToolUse, antes.hooks.PreToolUse)
  assert.ok(tieneGancho(con))
  assert.equal(ajustarSettings(con, entrada).hooks.Stop.length, 2, 'instalar dos veces no lo duplica')
  assert.equal(antes.hooks.Stop.length, 1, 'no cambia el objeto original')

  const sin = ajustarSettings(con, null)
  assert.deepEqual(sin, antes, 'al quitarlo queda igual que antes')
  assert.equal(tieneGancho(sin), false)
  assert.deepEqual(ajustarSettings({}, null), {})

  const win = entradaGancho({ sistema: 'win32', ruta: "C:\\Users\\o'brien\\.labcel\\subir-sesion-claude.ps1" }).hooks[0]
  assert.equal(win.shell, 'powershell')
  assert.match(win.command, /-File 'C:\\Users\\o''brien\\\.labcel\\subir-sesion-claude\.ps1'$/)
  assert.ok(win.timeout >= 60)
})

// Servidor de prueba con cuenta dev y un paquete.
async function servidor() {
  const db = abrirBase(':memory:')
  const falso = proveedorFalso('x', async () => ({ texto: 'ok' }))
  const config = { puerto: 0, host: '127.0.0.1', datos: tmp(), navegador: {}, precios: {}, instrucciones: '' }
  const r = armar(config, { db, navegador: {}, whatsapp: null, obrero: falso, cabeza: falso })
  await new Promise((ok) => r.servidor.listen(0, '127.0.0.1', ok))
  const url = `http://127.0.0.1:${r.servidor.address().port}`
  const pedir = (metodo, ruta, cuerpo, cabeceras = {}) =>
    fetch(url + ruta, {
      method: metodo,
      headers: { 'content-type': 'application/json', 'x-mesa': '1', ...cabeceras },
      body: cuerpo === undefined ? undefined : Buffer.isBuffer(cuerpo) ? cuerpo : JSON.stringify(cuerpo),
    })
  await pedir('POST', '/api/instalacion', { codigo: r.instalacion.codigo, usuario: 'dev', nombre: 'Dev', clave: 'clave-dev-123' })
  const cookie = (await pedir('POST', '/api/login', { usuario: 'dev', clave: 'clave-dev-123' })).headers.get('set-cookie').split(';')[0]
  const comoDev = (metodo, ruta, cuerpo) => pedir(metodo, ruta, cuerpo, { cookie })
  await comoDev('POST', '/api/admin/paquetes', { nombre: 'Sistemas' })
  await comoDev('POST', '/api/admin/paquetes', { nombre: 'Tienda' })
  const paquetes = await (await comoDev('GET', '/api/admin/paquetes')).json()
  const paq = (n) => paquetes.find((p) => p.nombre === n).id
  const textos = (id) => db.prepare('SELECT texto FROM trozos WHERE paquete_id = ?').all(id).map((x) => x.texto).join('\n')
  return { db, url, pedir, comoDev, paq, textos, cerrar: () => r.servidor.close() }
}

test('gancho de Claude Code: la sesión llega comprimida, se guarda tapada, respeta proyectos y la llave', async () => {
  const s = await servidor()
  try {
    const nueva = await (await s.comoDev('POST', '/api/admin/conexiones', { tipo: 'code', nombre: 'Mac de Juan', paquete: s.paq('Sistemas'), proyectos: 'tienda\n' })).json()
    assert.match(nueva.token, /^cc_/)
    const subir = (token, contenido, { sesion = 'ses-1', cwd = '/Users/juan/trabajo/tienda' } = {}) =>
      s.pedir('POST', '/api/claude-code/sesion', zlib.gzipSync(contenido), {
        authorization: `Bearer ${token}`,
        'content-type': 'application/gzip',
        'x-mesa': '', // el gancho no la manda: se autoriza solo con la llave
        'x-sesion': sesion,
        'x-cwd': Buffer.from(cwd).toString('base64'),
      })

    const r1 = await (await subir(nueva.token, jsonl([['u', '¿cómo reviso el stock?'], ['a', `Con el API de inventario; la llave es ${LLAVE_FALSA}`]]))).json()
    assert.deepEqual(r1, { guardada: true, proyecto: 'tienda', trozos: 1 })
    assert.match(s.textos(s.paq('Sistemas')), /Con el API de inventario; la llave es \[dato oculto\]/)
    assert.doesNotMatch(s.textos(s.paq('Sistemas')), /sk-or-v1/)

    // La misma sesión otra vez (creció): se actualiza, no se duplica.
    await subir(nueva.token, jsonl([['u', '¿cómo reviso el stock?'], ['a', 'Con el API.'], ['u', 'gracias'], ['a', 'De nada.']]))
    assert.equal(s.db.prepare("SELECT COUNT(*) n FROM documentos WHERE origen = 'claude-code/ses-1'").get().n, 1)

    const otro = await (await subir(nueva.token, jsonl([['u', 'algo personal']]), { sesion: 'ses-2', cwd: '/Users/juan/personal' })).json()
    assert.deepEqual(otro, { guardada: false, motivo: 'proyecto no elegido' })

    assert.equal((await subir('cc_inventada-0123456789abcdef', jsonl([['u', 'x']]))).status, 401)
    const lista = await (await s.comoDev('GET', '/api/admin/conexiones')).json()
    assert.equal(lista[0].usos, 2)
    assert.equal(JSON.stringify(lista).includes(nueva.token), false, 'la llave no se vuelve a mostrar')
    await s.comoDev('DELETE', `/api/admin/conexiones/${lista[0].id}`)
    assert.equal((await subir(nueva.token, jsonl([['u', 'x']]))).status, 401, 'quitada: ya no sirve')
  } finally {
    s.cerrar()
  }
})

test('conector de claude.ai (MCP): inicia, lista, guarda tapado, busca; llave en la dirección o en la cabecera', async () => {
  const s = await servidor()
  try {
    const { token } = await (await s.comoDev('POST', '/api/admin/conexiones', { tipo: 'ai', nombre: 'Claude de Juan', paquete: s.paq('Sistemas') })).json()
    assert.match(token, /^ca_/)
    let id = 0
    const rpc = async (method, params, { ruta = `/api/mcp/${token}`, cabeceras = {} } = {}) => {
      const r = await fetch(s.url + ruta, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...cabeceras }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) })
      return { status: r.status, j: r.status === 200 ? await r.json() : null }
    }

    const ini = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-ai', version: '1' } })
    assert.equal(ini.status, 200)
    assert.equal(ini.j.result.protocolVersion, '2025-06-18')
    assert.equal(ini.j.result.serverInfo.name, 'labcel-ia')
    const noti = await fetch(`${s.url}/api/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) })
    assert.equal(noti.status, 202)

    const herramientas = (await rpc('tools/list', {})).j.result.tools.map((t) => t.name)
    assert.deepEqual(herramientas, ['buscar_en_labcel', 'guardar_en_labcel', 'ver_sesiones_claude_code', 'leer_sesion', 'ver_paquetes'])

    const g = await rpc('tools/call', { name: 'guardar_en_labcel', arguments: { titulo: 'Garantía de pantallas', texto: `Las pantallas tienen 90 días de garantía. Llave del proveedor: ${LLAVE_FALSA}`, paquete: 'tienda' } })
    assert.match(g.j.result.content[0].text, /Guardado en LabCel, paquete «Tienda»/)
    assert.match(s.textos(s.paq('Tienda')), /90 días de garantía/)
    assert.doesNotMatch(s.textos(s.paq('Tienda')), /sk-or-v1/)

    const b = await rpc('tools/call', { name: 'buscar_en_labcel', arguments: { consulta: 'garantía pantallas' } }, { ruta: '/api/mcp', cabeceras: { authorization: `Bearer ${token}` } })
    assert.match(b.j.result.content[0].text, /90 días de garantía/, 'también con la llave en la cabecera')

    const malo = await rpc('tools/call', { name: 'guardar_en_labcel', arguments: { titulo: 'x', texto: 'y', paquete: 'No existe' } })
    assert.equal(malo.j.result.isError, true)
    assert.match((await rpc('tools/call', { name: 'ver_paquetes', arguments: {} })).j.result.content[0].text, /Sistemas \(el de esta conexión\)/)
    assert.equal((await rpc('metodo/raro', {})).j.error.code, -32601)

    assert.equal((await rpc('tools/list', {}, { ruta: '/api/mcp/ca_inventada' })).status, 401)
    assert.equal((await fetch(`${s.url}/api/mcp/${token}`)).status, 405, 'sin flujo SSE por GET')
    // Una llave de Claude Code no sirve como conector (ni al revés).
    const cc = await (await s.comoDev('POST', '/api/admin/conexiones', { tipo: 'code', nombre: 'x', paquete: s.paq('Sistemas') })).json()
    assert.equal((await rpc('tools/list', {}, { ruta: `/api/mcp/${cc.token}` })).status, 401)
  } finally {
    s.cerrar()
  }
})

test('conexiones: solo admin/dev; si quien la creó deja de ser admin, deja de servir', async () => {
  const s = await servidor()
  try {
    const { token } = await (await s.comoDev('POST', '/api/admin/conexiones', { tipo: 'ai', nombre: 'x', paquete: s.paq('Sistemas') })).json()
    const lista = () => fetch(`${s.url}/api/mcp/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })
    assert.equal((await lista()).status, 200)
    s.db.prepare("UPDATE usuarios SET rol = 'miembro' WHERE usuario = 'dev'").run()
    assert.equal((await lista()).status, 401)
    assert.equal((await s.pedir('POST', '/api/admin/conexiones', { tipo: 'ai', nombre: 'y', paquete: 1 })).status, 401, 'sin sesión no se crean')
  } finally {
    s.cerrar()
  }
})

// El script de verdad, contra el servidor de prueba (sh + curl + gzip + base64; en Windows, Git Bash).
const hay = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8' }).status === 0
test('script del gancho (sh): sube la sesión de verdad y respeta los 15 minutos', { skip: !hay('sh', ['-c', 'command -v curl && command -v gzip && command -v base64']) && 'falta sh/curl/gzip/base64' }, async () => {
  const s = await servidor()
  try {
    const { token } = await (await s.comoDev('POST', '/api/admin/conexiones', { tipo: 'code', nombre: 'esta', paquete: s.paq('Sistemas') })).json()
    const casa = tmp()
    const script = path.join(casa, 'subir-sesion-claude.sh')
    fs.writeFileSync(script, scriptSh({ servidor: s.url, token }))
    const transcript = path.join(casa, 'ses-sh.jsonl').replace(/\\/g, '/')
    fs.writeFileSync(transcript, jsonl([['u', '¿dónde quedó el respaldo?'], ['a', 'En la carpeta de respaldos.']], { sesion: 'ses-sh' }))
    const correr = (evento) =>
      spawnSync('sh', [script.replace(/\\/g, '/')], {
        input: JSON.stringify({ session_id: 'ses-sh', transcript_path: transcript, cwd: '/Users/juan/trabajo/oficina', hook_event_name: evento }),
        env: { ...process.env, HOME: casa.replace(/\\/g, '/') },
        encoding: 'utf8',
      })
    const esperar = async () => {
      for (let i = 0; i < 50 && !/respaldos/.test(s.textos(s.paq('Sistemas'))); i++) await new Promise((ok) => setTimeout(ok, 100))
    }
    assert.equal(correr('Stop').status, 0)
    await esperar() // sube en segundo plano
    assert.match(s.textos(s.paq('Sistemas')), /En la carpeta de respaldos\./)
    assert.match(s.db.prepare("SELECT titulo FROM documentos WHERE origen = 'claude-code/ses-sh'").get().titulo, /\(oficina\)$/)

    // Otra respuesta enseguida: no vuelve a subir (cada 15 min). Al cerrar la sesión, sí.
    const usos = () => s.db.prepare('SELECT usos FROM conexiones_claude').get().usos
    correr('Stop')
    await new Promise((ok) => setTimeout(ok, 1500))
    assert.equal(usos(), 1)
    correr('SessionEnd')
    for (let i = 0; i < 50 && usos() < 2; i++) await new Promise((ok) => setTimeout(ok, 100))
    assert.equal(usos(), 2)
  } finally {
    s.cerrar()
  }
})

test('script del gancho (PowerShell, Windows): sube la sesión de verdad', { skip: process.platform !== 'win32' && 'solo en Windows' }, async () => {
  const s = await servidor()
  try {
    const { token } = await (await s.comoDev('POST', '/api/admin/conexiones', { tipo: 'code', nombre: 'esta', paquete: s.paq('Sistemas') })).json()
    const casa = tmp()
    const script = path.join(casa, 'subir-sesion-claude.ps1')
    fs.writeFileSync(script, scriptPs({ servidor: s.url, token }))
    const transcript = path.join(casa, 'ses-ps.jsonl')
    fs.writeFileSync(transcript, jsonl([['u', '¿quién abre la sucursal?'], ['a', 'Ana abre a las 10.']], { sesion: 'ses-ps' }))
    const comando = entradaGancho({ sistema: 'win32', ruta: script }).hooks[0].command
    // Corre igual que Claude Code: el comando del gancho, en PowerShell (asíncrono: el servidor de prueba vive en este proceso).
    const { spawn } = await import('node:child_process')
    await new Promise((ok, mal) => {
      const p = spawn('powershell', ['-NoProfile', '-Command', comando], { env: { ...process.env, USERPROFILE: casa, HOME: casa } })
      p.on('error', mal)
      p.on('close', ok)
      p.stdin.end(JSON.stringify({ session_id: 'ses-ps', transcript_path: transcript, cwd: 'C:\\Users\\ana\\Sucursales', hook_event_name: 'SessionEnd' }))
    })
    assert.match(s.textos(s.paq('Sistemas')), /Ana abre a las 10\./, fs.existsSync(path.join(casa, '.labcel', 'ultima-subida.log')) ? fs.readFileSync(path.join(casa, '.labcel', 'ultima-subida.log'), 'utf8') : 'sin log')
    assert.match(s.db.prepare("SELECT titulo FROM documentos WHERE origen = 'claude-code/ses-ps'").get().titulo, /\(Sucursales\)$/)
  } finally {
    s.cerrar()
  }
})
