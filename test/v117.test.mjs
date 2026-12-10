// v1.17: ventanas compartidas. Ver en vivo y escribir en las ventanas de tmux (Claude Code y agentes) de otra cuenta
// desde la pestaña «Ventanas». Prueba el agente real (agente-ventanas/ventanas.js) con un tmux simulado y el servidor real.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync, execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearAgenteVentanas, agenteDeToken } from '../src/ventanas.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'
import { ansiAHtml, teclaDeEvento } from '../public/ansi.js'

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { crearAgente, tmuxReal } = createRequire(import.meta.url)('../agente-ventanas/ventanas.js')

// tmux de mentira: ventanas en memoria; lo que se teclea se agrega a su pantalla.
function tmuxFalso() {
  const panes = [
    { id: '3', sesion: 'financiera', ventana: 'claude', carpeta: '/home/mesa/financiera', programa: 'claude', texto: '\x1b[1mClaude Code\x1b[0m\n> ' },
    { id: '7', sesion: 'labcel', ventana: 'claude', carpeta: '/home/mesa/labcel', programa: 'claude', texto: '> ' },
  ]
  const llamadas = []
  let buffer = ''
  const tmux = async (args, entrada) => {
    llamadas.push(args)
    const [cmd] = args
    const pane = () => panes.find((p) => `%${p.id}` === args[args.indexOf('-t') + 1])
    if (cmd === 'list-panes') return panes.map((p) => [`%${p.id}`, p.sesion, p.ventana, p.carpeta, p.programa, 120, 40].join('\t')).join('\n') + '\n'
    if (cmd === 'capture-pane') return pane().texto + '\n\n'
    if (cmd === 'send-keys') {
      const p = pane()
      if (args.includes('-l')) p.texto += args[args.length - 1]
      else p.texto += `[${args[args.length - 1]}]`
      return ''
    }
    if (cmd === 'load-buffer') return void (buffer = entrada)
    if (cmd === 'paste-buffer') return void (pane().texto += `<pegado:${buffer}>`)
    if (cmd === 'new-session') {
      panes.push({ id: '9', sesion: args[args.indexOf('-s') + 1], ventana: 'bash', carpeta: args[args.indexOf('-c') + 1], programa: 'claude', texto: '' })
      return ''
    }
    throw new Error(`tmux falso: ${cmd}`)
  }
  return { tmux, panes, llamadas }
}

async function montar() {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-vt-'))
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const db = abrirBase(':memory:')
  const brayan = crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  crearUsuario(db, { usuario: 'luz', nombre: 'Luz', clave: 'clave-luz-123' })
  const falso = proveedorFalso('x', () => ({ texto: 'ok' }))
  const { servidor } = armar(config, { db, cabeza: falso, obrero: falso, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (usuario, clave) =>
    (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario, clave }) })).headers.get('set-cookie').split(';')[0]
  const pedir = (cookie, metodo, ruta, cuerpo) =>
    fetch(url + ruta, { method: metodo, headers: { cookie, 'content-type': 'application/json', 'x-mesa': '1' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
  return { db, brayan, servidor, url, entrar, pedir, cerrar: () => (servidor.closeAllConnections(), servidor.close()) }
}

test('colores de la terminal a HTML seguro y teclas del navegador', () => {
  const html = ansiAHtml('\x1b[1;38;5;208mHola\x1b[0m <script>x</script> \x1b[48;2;1;2;3mfondo\x1b[49m\x1b]0;título\x07\x1b[2K fin')
  assert.match(html, /<span style="color:rgb\(255,135,0\);font-weight:bold">Hola<\/span>/)
  assert.match(html, /&lt;script&gt;x&lt;\/script&gt;/)
  assert.match(html, /background:rgb\(1,2,3\)">fondo/)
  assert.doesNotMatch(html, /título|\x1b/)
  const k = (key, extra = {}) => teclaDeEvento({ key, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...extra })
  assert.deepEqual(k('a'), { texto: 'a' })
  assert.deepEqual(k('ñ'), { texto: 'ñ' })
  assert.deepEqual(k('Enter'), { tecla: 'Enter' })
  assert.deepEqual(k('Tab', { shiftKey: true }), { tecla: 'BTab' })
  assert.deepEqual(k('c', { ctrlKey: true }), { tecla: 'C-c' })
  assert.equal(k('v', { ctrlKey: true }), null) // pegar lo maneja el evento paste
  assert.equal(k('Shift'), null)
})

test('ver y escribir ventanas por persona, con permisos inmediatos y bitácora', async () => {
  const m = await montar()
  const { tmux, panes, llamadas } = tmuxFalso()
  const { token } = crearAgenteVentanas(m.db, { nombre: 'mesa@vps', usuarioId: m.brayan })
  const agente = crearAgente({ servidor: m.url, llave: token, tmux, equipo: 'vps', cuenta: 'mesa', casa: os.tmpdir() })
  try {
    const admin = await m.entrar('brayan', 'clave-brayan-1')
    const luz = await m.entrar('luz', 'clave-luz-123')
    await agente.ciclo()

    const [a] = await (await m.pedir(admin, 'GET', '/api/ventanas')).json()
    assert.equal(a.nombre, 'mesa@vps')
    assert.deepEqual(a.ventanas.map((v) => `${v.pane} ${v.sesion}`), ['3 financiera', '7 labcel'])
    // Un miembro sin reglas NO ve ni escribe en ninguna ventana (escribir = teclear con el poder de esa cuenta).
    assert.deepEqual(await (await m.pedir(luz, 'GET', '/api/ventanas')).json(), [])
    assert.equal((await (await m.pedir(luz, 'GET', '/api/yo')).json()).ventanas, false)
    assert.equal((await m.pedir(luz, 'GET', '/api/ventanas/' + a.id + '/3')).status, 403)
    assert.equal((await m.pedir(luz, 'POST', '/api/ventanas/' + a.id + '/nueva', { nombre: 'luz-prueba' })).status, 403)
    const luzId = m.db.prepare("SELECT id FROM usuarios WHERE usuario = 'luz'").get().id
    m.db.prepare('INSERT INTO ventanas_accesos (usuario_id, agente_id, sesion, permitido) VALUES (?, ?, ?, 1)').run(luzId, a.id, 'otra-sesion')
    assert.deepEqual((await (await m.pedir(luz, 'GET', '/api/ventanas')).json()).flatMap((x) => x.ventanas), [])
    assert.equal((await m.pedir(luz, 'GET', '/api/ventanas/' + a.id + '/3')).status, 403)
    assert.equal((await m.pedir(luz, 'GET', '/api/ventanas/' + a.id + '/3/chat')).status, 403)
    assert.equal((await m.pedir(luz, 'POST', '/api/ventanas/' + a.id + '/3/teclas', { texto: 'no' })).status, 403)
    assert.equal((await m.pedir(luz, 'GET', '/api/admin/ventanas-accesos')).status, 403)
    assert.equal((await m.pedir(admin, 'POST', '/api/admin/ventanas-accesos', {
      usuarioId: luzId, agenteId: a.id, sesion: 'financiera', permitido: true,
    })).status, 200)
    assert.deepEqual((await (await m.pedir(luz, 'GET', '/api/ventanas')).json()).flatMap((x) => x.ventanas.map((v) => v.sesion)), ['financiera'])
    assert.equal((await (await m.pedir(luz, 'GET', '/api/yo')).json()).ventanas, true)
    assert.equal((await m.pedir(admin, 'POST', '/api/admin/ventanas-accesos', {
      usuarioId: luzId, agenteId: a.id, sesion: 'financiera', permitido: false,
    })).status, 200)
    assert.deepEqual((await (await m.pedir(luz, 'GET', '/api/ventanas')).json()).flatMap((x) => x.ventanas), [])
    // A otro miembro nuevo, abrirle UNA ventana no le abre las demás.
    const julio = crearUsuario(m.db, { usuario: 'julio', nombre: 'Julio', clave: 'clave-julio-123' })
    assert.equal((await m.pedir(admin, 'POST', '/api/admin/ventanas-accesos', { usuarioId: julio, agenteId: a.id, sesion: 'labcel', permitido: true })).status, 200)
    const cJulio = await m.entrar('julio', 'clave-julio-123')
    assert.deepEqual((await (await m.pedir(cJulio, 'GET', '/api/ventanas')).json()).flatMap((x) => x.ventanas.map((v) => v.sesion)), ['labcel'])
    // A un admin sí se le conservan las demás al ponerle su primera regla (antes las veía todas).
    const ana = crearUsuario(m.db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-ana-1234', rol: 'admin' })
    assert.equal((await m.pedir(admin, 'POST', '/api/admin/ventanas-accesos', { usuarioId: ana, agenteId: a.id, sesion: 'labcel', permitido: false })).status, 200)
    const cAna = await m.entrar('ana', 'clave-ana-1234')
    assert.deepEqual((await (await m.pedir(cAna, 'GET', '/api/ventanas')).json()).flatMap((x) => x.ventanas.map((v) => v.sesion)), ['financiera'])
    // Los roles que no existen no dan permisos de administrador.
    m.db.prepare("UPDATE usuarios SET rol = 'dueño' WHERE id = ?").run(luzId)
    assert.equal((await m.pedir(luz, 'GET', '/api/admin/ventanas-accesos')).status, 403)
    m.db.prepare("UPDATE usuarios SET rol = 'miembro' WHERE id = ?").run(luzId)

    // La primera vez está «cargando»; el agente la manda en su siguiente vuelta (solo la que se mira).
    assert.equal((await (await m.pedir(admin, 'GET', `/api/ventanas/${a.id}/3`)).json()).cargando, true)
    assert.equal((await agente.ciclo()).pronto, true) // se entera de que la miran…
    await agente.ciclo() // …y la manda enseguida
    assert.ok(llamadas.some((l) => l[0] === 'capture-pane' && l.includes('%3')))
    assert.ok(!llamadas.some((l) => l[0] === 'capture-pane' && l.includes('%7')))
    let p = await (await m.pedir(admin, 'GET', `/api/ventanas/${a.id}/3`)).json()
    assert.match(p.texto, /Claude Code/)
    // Sin cambios: 204.
    assert.equal((await m.pedir(admin, 'GET', `/api/ventanas/${a.id}/3?desde=${p.version}`)).status, 204)

    // Escribir: texto, tecla, varias líneas (se pega) y una tecla que no existe.
    assert.equal((await m.pedir(admin, 'POST', `/api/ventanas/${a.id}/3/teclas`, { texto: 'revisa el corte password=abc12345' })).status, 200)
    assert.equal((await m.pedir(admin, 'POST', `/api/ventanas/${a.id}/3/teclas`, { tecla: 'Enter' })).status, 200)
    assert.equal((await m.pedir(admin, 'POST', `/api/ventanas/${a.id}/3/teclas`, { texto: 'línea 1\nlínea 2' })).status, 200)
    assert.equal((await m.pedir(admin, 'POST', `/api/ventanas/${a.id}/3/teclas`, { tecla: 'rm -rf /' })).status, 400)
    assert.equal((await m.pedir(luz, 'POST', `/api/ventanas/${a.id}/3/teclas`, { texto: 'hola' })).status, 403)
    await agente.ciclo() // aplica lo pendiente
    await agente.ciclo() // y manda la pantalla nueva
    assert.equal(panes[0].texto, '\x1b[1mClaude Code\x1b[0m\n> revisa el corte password=abc12345[Enter]<pegado:línea 1\nlínea 2>')
    assert.equal(panes[1].texto, '> ')
    p = await (await m.pedir(admin, 'GET', `/api/ventanas/${a.id}/3?desde=${p.version}`)).json()
    assert.match(p.texto, /revisa el corte/)

    const bitacora = m.db.prepare("SELECT detalle FROM bitacora WHERE accion = 'ventana_escribir' ORDER BY id").all().map((r) => r.detalle)
    assert.equal(bitacora.length, 3)
    assert.match(bitacora[0], /^mesa@vps › financiera:claude › revisa el corte/)
    assert.doesNotMatch(bitacora.join(' '), /abc12345/)
    assert.equal(bitacora[1], 'mesa@vps › financiera:claude › [Enter]')

    // Abrir una ventana nueva con Claude Code; nombres y carpetas raros no.
    assert.equal((await m.pedir(admin, 'POST', `/api/ventanas/${a.id}/nueva`, { nombre: 'a b; rm', carpeta: '' })).status, 400)
    assert.equal((await m.pedir(admin, 'POST', `/api/ventanas/${a.id}/nueva`, { nombre: 'brayan-1', carpeta: '../etc' })).status, 400)
    assert.equal((await m.pedir(admin, 'POST', `/api/ventanas/${a.id}/nueva`, { nombre: 'brayan-1', carpeta: '' })).status, 200)
    await agente.ciclo()
    const nueva = llamadas.find((l) => l[0] === 'new-session')
    assert.deepEqual(nueva.slice(0, 5), ['new-session', '-d', '-s', 'brayan-1', '-c'])
    assert.deepEqual(nueva.slice(-3), ['bash', '-lc', 'claude; exec bash -l'])
    await agente.ciclo()
    assert.ok((await (await m.pedir(admin, 'GET', '/api/ventanas')).json())[0].ventanas.some((v) => v.sesion === 'brayan-1'))

    // Llave falsa: 401. Quien creó el agente deja de ser admin: su llave deja de servir.
    const r = await fetch(`${m.url}/api/ventanas/sync`, { method: 'POST', headers: { authorization: 'Bearer vt_falsa', 'content-type': 'application/json' }, body: '{}' })
    assert.equal(r.status, 401)
    m.db.prepare("UPDATE usuarios SET rol = 'miembro' WHERE id = ?").run(m.brayan)
    assert.equal(agenteDeToken(m.db, token), null)
  } finally {
    agente.detener()
    m.cerrar()
  }
})

test('solo comparte las ventanas elegidas (--solo) y no escribe en otras', async () => {
  const m = await montar()
  const { tmux, panes } = tmuxFalso()
  const { token } = crearAgenteVentanas(m.db, { nombre: 'mesa@vps', usuarioId: m.brayan })
  const agente = crearAgente({ servidor: m.url, llave: token, tmux, solo: ['labcel'] })
  try {
    const admin = await m.entrar('brayan', 'clave-brayan-1')
    await agente.ciclo()
    const [a] = await (await m.pedir(admin, 'GET', '/api/ventanas')).json()
    assert.deepEqual(a.ventanas.map((v) => v.sesion), ['labcel'])
    assert.equal((await m.pedir(admin, 'POST', `/api/ventanas/${a.id}/3/teclas`, { texto: 'x' })).status, 404)
    assert.equal(panes[0].texto.endsWith('> '), true)
  } finally {
    m.cerrar()
  }
})

test('terminal: «cli.js ventanas» guarda la llave en la cuenta (sin mostrarla) y --quitar la borra', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-vtcli-'))
  const casa = path.join(base, 'casa')
  fs.mkdirSync(casa)
  fs.writeFileSync(path.join(base, 'config.json'), JSON.stringify({ puerto: 8799, datos: './datos' }))
  const cli = (...args) => spawnSync(process.execPath, [path.join(RAIZ, 'src', 'cli.js'), ...args], { env: { ...process.env, LABCEL_CONFIG: path.join(base, 'config.json') }, encoding: 'utf8' })
  cli('admin', 'brayan', 'Brayan')
  const r = cli('ventanas', '--cuenta', 'mesa', '--carpeta', casa, '--usuario', 'brayan', '--solo', 'financiera,labcel', '--nombre', 'mesa@vps')
  assert.equal(r.status, 0, r.stderr)
  assert.doesNotMatch(r.stdout + r.stderr, /vt_/)
  assert.match(r.stdout, /systemctl enable --now labcel-ventanas@mesa/)
  const conf = JSON.parse(fs.readFileSync(path.join(casa, '.labcel-ventanas.json'), 'utf8'))
  assert.equal(conf.servidor, 'http://127.0.0.1:8799')
  assert.deepEqual(conf.solo, ['financiera', 'labcel'])
  assert.equal(cli('ventanas-acceso', 'abrir', 'brayan', 'mesa@vps', 'financiera').status, 0)
  let db = abrirBase(path.join(base, 'datos', 'mesa.db'))
  assert.equal(db.prepare("SELECT permitido FROM ventanas_accesos WHERE sesion = 'financiera'").get().permitido, 1)
  db.close()
  assert.equal(cli('ventanas-acceso', 'cerrar', 'brayan', 'mesa@vps', 'financiera').status, 0)
  db = abrirBase(path.join(base, 'datos', 'mesa.db'))
  assert.equal(db.prepare("SELECT permitido FROM ventanas_accesos WHERE sesion = 'financiera'").get().permitido, 0)
  db.close()
  assert.match(cli('ventanas-acceso', 'listar', 'brayan').stdout, /financiera/)
  db = abrirBase(path.join(base, 'datos', 'mesa.db'))
  assert.equal(agenteDeToken(db, conf.llave).nombre, 'mesa@vps')
  db.close()
  assert.equal(cli('ventanas', '--cuenta', 'mesa', '--carpeta', casa, '--nombre', 'mesa@vps', '--quitar').status, 0)
  assert.equal(fs.existsSync(path.join(casa, '.labcel-ventanas.json')), false)
})

// Con tmux de verdad (Linux/Mac donde esté instalado): una ventana real, se lee y se escribe.
let hayTmux = false
try {
  execFileSync('tmux', ['-V'], { stdio: 'ignore' })
  hayTmux = true
} catch {}
test('tmux real: lee la ventana y escribe en ella', { skip: !hayTmux && 'sin tmux' }, async () => {
  const socket = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vt-')), 's')
  const tmux = tmuxReal(socket)
  await tmux(['new-session', '-d', '-s', 'prueba', '-x', '80', '-y', '20', 'cat'])
  try {
    const [pane] = (await tmux(['list-panes', '-a', '-F', '#{pane_id}'])).trim().split('\n')
    await tmux(['send-keys', '-t', pane, '-l', '--', 'hola ñandú'])
    await tmux(['send-keys', '-t', pane, 'Enter'])
    await new Promise((r) => setTimeout(r, 300))
    const texto = await tmux(['capture-pane', '-p', '-t', pane])
    assert.match(texto, /hola ñandú/)
  } finally {
    await tmux(['kill-server']).catch(() => {})
  }
})
