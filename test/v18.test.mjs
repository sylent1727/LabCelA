// v1.8: sincronizar solo las sesiones de Claude Code a paquetes, tapando llaves y contraseñas.
// No gasta: no usa modelos.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { abrirBase } from '../src/db.js'
import { taparSecretos, proyectosClaude, sesionesPendientes, docSesionClaude, crearPaquete, agregarDocumento } from '../src/conocimiento.js'
import { sincronizarClaude } from '../public/sincro.js'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-'))
const HACE_UNA_HORA = Date.now() - 60 * 60e3

// Una sesión de Claude Code de mentira (mismo formato que ~/.claude/projects/<proyecto>/<id>.jsonl).
function sesion(base, proyecto, id, mensajes, mtime = HACE_UNA_HORA) {
  fs.mkdirSync(path.join(base, proyecto), { recursive: true })
  const ruta = path.join(base, proyecto, `${id}.jsonl`)
  const lineas = mensajes.map(([quien, texto]) =>
    JSON.stringify(quien === 'u' ? { type: 'user', message: { content: texto } } : { type: 'assistant', message: { content: [{ type: 'text', text: texto }] } }),
  )
  fs.writeFileSync(ruta, lineas.join('\n') + '\n')
  fs.utimesSync(ruta, mtime / 1000, mtime / 1000)
  return ruta
}

test('taparSecretos: tapa llaves y contraseñas, deja lo normal', () => {
  const casos = [
    ['mi llave sk-or-v1-0123456789abcdef0123456789abcdef0123 listo', 'mi llave [dato oculto] listo'],
    ['sk-ant-api03-AbCdEf0123456789AbCdEf0123456789', '[dato oculto]'],
    ['X-API-Key: a1b2c3d4e5f6a7b8c9d0', 'X-API-Key: [dato oculto]'],
    ['Authorization: Bearer abcDEF123456ghiJKL', 'Authorization: Bearer [dato oculto]'],
    ['la contraseña es Lab2026!x', 'la contraseña es [dato oculto]'],
    ['token=ghp_abcdefghijklmnopqrstuvwxyz0123456789', 'token=[dato oculto]'],
    ['una llave larga 9f8e7d6c5b4a39281706f5e4d3c2b1a09f8e7d6c5b4a3928 en medio', 'una llave larga [dato oculto] en medio'],
  ]
  for (const [entrada, salida] of casos) assert.equal(taparSecretos(entrada), salida, entrada)
  // Lo que no es secreto se queda.
  for (const normal of [
    'la clave es importante para el negocio',
    'precio $1,850 con instalación, 90 días de garantía',
    'sesión d65eafe0-d239-438c-8cf3-6b9f5c97bf6e',
    'el commit 998fcd4 arregló el bug',
    'https://gestorpro.ejemplo.com/api/v1/horarios',
  ])
    assert.equal(taparSecretos(normal), normal)
})

test('agregarDocumento tapa secretos de todo lo que se importa (también chats de claude.ai y texto pegado)', () => {
  const db = abrirBase(':memory:')
  const paq = crearPaquete(db, 'Pruebas')
  agregarDocumento(db, paq, { origen: 'x', titulo: 'Chat', texto: 'Usuario: aquí está la llave sk-or-v1-0123456789abcdef0123456789abcdef0123\n\nClaude: gracias' })
  const t = db.prepare('SELECT texto FROM trozos WHERE paquete_id = ?').all(paq).map((r) => r.texto).join(' ')
  assert.match(t, /\[dato oculto\]/)
  assert.doesNotMatch(t, /sk-or-v1/)
})

test('proyectos y pendientes: nuevas o cambiadas, quietas 10 min, solo proyectos elegidos', () => {
  const base = tmp()
  const a1 = sesion(base, 'C--Users-ana-tienda', 's1', [['u', 'precio pantallas'], ['a', 'A54: $1,850']])
  sesion(base, 'C--Users-ana-tienda', 's2', [['u', 'sigo trabajando']], Date.now() - 60e3) // se está usando
  sesion(base, 'C--Users-ana-personal', 's3', [['u', 'algo personal']])
  fs.mkdirSync(path.join(base, 'vacio'))

  const proyectos = proyectosClaude(base)
  assert.deepEqual(proyectos.map((p) => [p.proyecto, p.sesiones]).sort(), [['C--Users-ana-personal', 1], ['C--Users-ana-tienda', 2]])
  assert.deepEqual(proyectosClaude(path.join(base, 'no-existe')), [])

  const reglas = { 'C--Users-ana-tienda': 7 }
  const p1 = sesionesPendientes(base, reglas, {})
  assert.deepEqual(p1.map((p) => [p.ruta, p.paquete]), [[a1, 7]], 'solo la quieta del proyecto elegido')

  const hechas = { [`7|${a1}`]: p1[0].mtime }
  assert.deepEqual(sesionesPendientes(base, reglas, hechas), [], 'ya subida y sin cambios')
  fs.utimesSync(a1, (HACE_UNA_HORA + 60e3) / 1000, (HACE_UNA_HORA + 60e3) / 1000)
  assert.equal(sesionesPendientes(base, reglas, hechas).length, 1, 'cambió: se vuelve a subir')
  assert.equal(sesionesPendientes(base, { 'C--Users-ana-tienda': 8 }, hechas).length, 1, 'otro paquete: se sube también ahí')
  assert.deepEqual(sesionesPendientes(base, { '../fuera': 7, 'C--Users-ana-tienda': 0 }, {}), [], 'nada fuera de la carpeta ni sin paquete')
})

test('docSesionClaude: título con el primer mensaje y las llaves tapadas', () => {
  const base = tmp()
  const ruta = sesion(base, 'proy', 'abc', [['u', 'conecta GestorPro, la X-API-Key: gp_9f8e7d6c5b4a3928'], ['a', 'Listo, quedó guardada.']])
  const d = docSesionClaude(ruta)
  assert.equal(d.origen, 'claude-code/abc')
  assert.match(d.titulo, /^conecta GestorPro.*\(proy\)$/)
  assert.doesNotMatch(d.titulo + d.texto, /gp_9f8e7d6c5b4a3928/)
  assert.match(d.texto, /Claude: Listo, quedó guardada\./)
})

// La app de escritorio de mentira: las mismas funciones que usa escritorio/main.cjs, con su estado en memoria.
function escritorioFalso(base, reglas) {
  const estado = { reglas, hechas: {}, resultado: '' }
  return {
    estado,
    async pendientesClaude() {
      return sesionesPendientes(base, estado.reglas, estado.hechas).map((p) => {
        const doc = docSesionClaude(p.ruta)
        return { clave: `${p.paquete}|${p.ruta}|${p.mtime}`, paquete: p.paquete, doc: doc.texto.trim() ? doc : null }
      })
    },
    async marcarSincroClaude({ claves, resultado }) {
      for (const c of claves) {
        const [paq, ruta, mtime] = [c.split('|')[0], c.split('|').slice(1, -1).join('|'), c.split('|').at(-1)]
        estado.hechas[`${paq}|${ruta}`] = Number(mtime)
      }
      estado.resultado = resultado
    },
  }
}

test('sincronizarClaude: sube por paquete, marca lo subido y reintenta lo que falló', async () => {
  const base = tmp()
  for (let i = 0; i < 25; i++) sesion(base, 'tienda', `t${i}`, [['u', `pregunta ${i}`], ['a', `respuesta ${i}`]], HACE_UNA_HORA + i * 1000)
  sesion(base, 'tienda', 'vacia', [['a', '']]) // sin texto: se marca sin subir
  sesion(base, 'bancos', 'b1', [['u', 'conciliación'], ['a', 'se hace el lunes']])
  const esc = escritorioFalso(base, { tienda: 1, bancos: 2 })

  const subidas = []
  let bancosCaido = true
  const api = async (metodo, ruta, cuerpo) => {
    assert.equal(metodo, 'POST')
    const paq = Number(/paquetes\/(\d+)\/importar/.exec(ruta)[1])
    if (paq === 2 && bancosCaido) throw new Error('No existe el paquete')
    subidas.push(...cuerpo.documentos.map((d) => [paq, d.origen]))
    return { documentos: cuerpo.documentos.length }
  }

  const r1 = await sincronizarClaude({ escritorio: esc, api })
  assert.equal(r1.subidas, 25, 'las 25 de la tienda, en varias vueltas de 20')
  assert.equal(r1.fallas, 1)
  assert.match(r1.resultado, /no se pudo con 1 paquete.*No existe el paquete/)
  assert.ok(subidas.every(([p]) => p === 1))
  assert.equal(esc.estado.resultado, r1.resultado)

  // La siguiente vez: no repite lo de la tienda y sube lo que había fallado.
  bancosCaido = false
  subidas.length = 0
  const r2 = await sincronizarClaude({ escritorio: esc, api })
  assert.deepEqual(subidas, [[2, 'claude-code/b1']])
  assert.equal(r2.fallas, 0)

  const r3 = await sincronizarClaude({ escritorio: esc, api })
  assert.equal(r3.subidas, 0)
  assert.match(r3.resultado, /nada nuevo/)
})

test('el servidor también tapa secretos al importar documentos', async () => {
  const { armar } = await import('../src/iniciar.js')
  const { proveedorFalso } = await import('../src/llm.js')
  const db = abrirBase(':memory:')
  const falso = proveedorFalso('x', async () => ({ texto: 'ok' }))
  const config = { puerto: 0, host: '127.0.0.1', datos: tmp(), navegador: {}, precios: {}, instrucciones: '' }
  const r = armar(config, { db, navegador: {}, whatsapp: null, obrero: falso, cabeza: falso })
  await new Promise((ok) => r.servidor.listen(0, '127.0.0.1', ok))
  const url = `http://127.0.0.1:${r.servidor.address().port}`
  const pedir = (metodo, ruta, cuerpo, cookie) =>
    fetch(url + ruta, {
      method: metodo,
      headers: { 'content-type': 'application/json', 'x-mesa': '1', ...(cookie ? { cookie } : {}) },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    })
  try {
    await pedir('POST', '/api/instalacion', { codigo: r.instalacion.codigo, usuario: 'dev', nombre: 'Dev', clave: 'clave-dev-123' })
    const cookie = (await pedir('POST', '/api/login', { usuario: 'dev', clave: 'clave-dev-123' })).headers.get('set-cookie').split(';')[0]
    await pedir('POST', '/api/admin/paquetes', { nombre: 'Sistemas' }, cookie)
    const paq = (await (await pedir('GET', '/api/admin/paquetes', null, cookie)).json())[0].id
    const imp = await pedir('POST', `/api/admin/paquetes/${paq}/importar`, { documentos: [{ origen: 'claude-code/z', titulo: 'GestorPro', texto: 'Usuario: la llave es sk-or-v1-0123456789abcdef0123456789abcdef0123' }] }, cookie)
    assert.equal(imp.status, 200)
    const t = db.prepare('SELECT texto FROM trozos WHERE paquete_id = ?').all(paq).map((x) => x.texto).join(' ')
    assert.match(t, /\[dato oculto\]/)
    assert.doesNotMatch(t, /sk-or-v1-0123/)
  } finally {
    r.servidor.close()
  }
})
