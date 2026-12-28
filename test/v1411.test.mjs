// 1.41.1: el chat de una ventana no pierde mensajes (envíos fallidos, ráfagas, lo escrito mientras Claude trabaja) y
// trae la conversación completa desde su inicio, sin cortar los mensajes largos.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearAgenteVentanas, crearVentanas } from '../src/ventanas.js'

const { crearAgente, mensajesDeLinea } = createRequire(import.meta.url)('../agente-ventanas/ventanas.js')
const hora = (i) => new Date(Date.UTC(2026, 11, 28, 12, 0, i)).toISOString()
const claude = (i, texto) => JSON.stringify({ type: 'assistant', uuid: `a${i}`, timestamp: hora(i), message: { role: 'assistant', content: [{ type: 'text', text: texto }] } }) + '\n'
const relleno = (i, mb) => JSON.stringify({ type: 'user', uuid: `r${i}`, timestamp: hora(i), message: { role: 'user', content: [{ type: 'tool_result', content: 'x'.repeat(mb * 1024 * 1024) }] } }) + '\n'

function preparar(ventanas = [['3', 't-infra', '/home/mesa/infra']]) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-1411-'))
  const archivo = (carpeta, nombre = 's1') => {
    const dir = path.join(casa, '.claude', 'projects', carpeta.replace(/[^a-zA-Z0-9]/g, '-'))
    fs.mkdirSync(dir, { recursive: true })
    return path.join(dir, nombre + '.jsonl')
  }
  const db = abrirBase(':memory:')
  const uid = crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  const { id } = crearAgenteVentanas(db, { nombre: 'mesa@vps', usuarioId: uid })
  const reloj = { t: Date.now() }
  let v = crearVentanas({ db, ahora: () => reloj.t })
  const red = { falla: '', envios: 0 }
  const f = async (url, o) => {
    red.envios++
    if (red.falla === 'antes') throw new Error('sin red')
    const r = v.sync({ id, nombre: 'mesa@vps' }, JSON.parse(o.body))
    if (red.falla === 'despues') throw new Error('se cortó la respuesta')
    return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(r)) }
  }
  const tmux = async (a) => (a[0] === 'list-panes' ? ventanas.map(([p, s, c]) => ['%' + p, s, 'claude', c, 'claude', 120, 40, 999].join('\t')).join('\n') + '\n' : '')
  const agente = crearAgente({ servidor: 'http://x', llave: 'k', tmux, fetch: f, casa, equipo: 'vps', cuenta: 'mesa', procesos: () => new Map() })
  const vueltas = async (n) => { for (let i = 0; i < n; i++) await agente.ciclo() }
  const todos = (pane = '3') => {
    let r = v.chat(id, pane)
    let lista = r.mensajes
    while (r.mas) {
      r = v.anteriores(id, pane, lista[0].n)
      lista = [...r.mensajes, ...lista]
    }
    return lista
  }
  return { db, id, archivo, red, reloj, vueltas, todos, agente, chat: (pane = '3', o) => v.chat(id, pane, o), reiniciarServidor: () => (v = crearVentanas({ db, ahora: () => reloj.t })) }
}

test('si un envío falla, el mensaje llega en el siguiente (y no se repite si solo se perdió la respuesta)', async () => {
  const x = preparar()
  const a = x.archivo('/home/mesa/infra')
  fs.writeFileSync(a, claude(1, 'uno'))
  await x.vueltas(4)
  assert.deepEqual(x.todos().map((m) => m.texto), ['uno'])
  for (const [i, modo] of [[2, 'antes'], [3, 'despues']]) {
    fs.appendFileSync(a, claude(i, `mensaje ${i}`))
    x.red.falla = modo
    await assert.rejects(x.agente.ciclo())
    x.red.falla = ''
    await x.vueltas(1)
  }
  assert.deepEqual(x.todos().map((m) => m.texto), ['uno', 'mensaje 2', 'mensaje 3'])
})

test('trae la conversación completa desde el inicio, en orden, y una ráfaga grande no se salta nada', async () => {
  const x = preparar()
  const a = x.archivo('/home/mesa/infra')
  let t = ''
  for (let i = 0; i < 30; i++) t += claude(i, `m${i}`) + (i % 5 === 0 ? relleno(i, 1) : '')
  t += claude(30, 'm30') + relleno(30, 9) + claude(31, 'm31') // una línea de 9 MB en medio
  fs.writeFileSync(a, t)
  await x.vueltas(3)
  assert.equal(x.todos().at(-1).texto, 'm31', 'lo último sale primero, sin esperar al historial')
  await x.vueltas(20)
  const esperado = Array.from({ length: 32 }, (_, i) => `m${i}`)
  assert.deepEqual(x.todos().map((m) => m.texto), esperado)
  assert.equal(x.chat().trayendo, false)
  // Ráfaga de más de 2 MB entre dos vueltas.
  t = ''
  for (let i = 32; i < 40; i++) t += claude(i, `m${i}`) + relleno(i, 1)
  fs.appendFileSync(a, t)
  await x.vueltas(8)
  assert.equal(x.todos().length, 40)
  // Mientras el servidor estuvo apagado entró mucho: se rellena desde donde iba, sin repetir.
  t = ''
  for (let i = 40; i < 50; i++) t += claude(i, `m${i}`) + relleno(i, 1)
  fs.appendFileSync(a, t)
  x.reiniciarServidor()
  await x.vueltas(20)
  assert.deepEqual(x.todos().map((m) => m.texto), Array.from({ length: 50 }, (_, i) => `m${i}`))
  const antes = x.red.envios
  await x.vueltas(1)
  assert.equal(x.red.envios, antes + 1)
})

test('mensajes largos completos, y los que se guardaron cortados se corrigen', async () => {
  const x = preparar()
  const largo = 'palabra '.repeat(5000).trim()
  x.db.prepare("INSERT INTO chat_ventanas (agente, sesion, pane, clave, quien, texto, hora) VALUES ('mesa@vps', 't-infra', '3', 'a1:0', 'claude', ?, ?)").run(largo.slice(0, 6000) + '…', hora(1))
  fs.writeFileSync(x.archivo('/home/mesa/infra'), claude(1, largo))
  await x.vueltas(4)
  assert.deepEqual(x.todos().map((m) => m.texto), [largo])
})

test('de cada mensaje de Claude se sabe si es la respuesta final o un avance', () => {
  const l = (stop_reason) => mensajesDeLinea(JSON.stringify({ type: 'assistant', uuid: 'x', timestamp: hora(1), message: { stop_reason, content: [{ type: 'text', text: 'hola' }] } }))[0].fin
  assert.deepEqual([l('end_turn'), l('tool_use'), l(null)], [1, 2, undefined])
})

test('lo que se escribe mientras Claude trabaja sí sale; los avisos internos no', () => {
  const linea = (attachment) => JSON.stringify({ type: 'attachment', uuid: 'q1', timestamp: hora(5), attachment: { type: 'queued_command', ...attachment } })
  assert.deepEqual(mensajesDeLinea(linea({ prompt: 'y otra cosa', commandMode: 'prompt', origin: { kind: 'human' } })), [{ id: 'q1:0', quien: 'persona', texto: 'y otra cosa', hora: hora(5) }])
  assert.equal(mensajesDeLinea(linea({ prompt: [{ type: 'image' }, { type: 'text', text: 'mira' }], commandMode: 'prompt' }))[0].texto, 'mira')
  assert.deepEqual(mensajesDeLinea(linea({ prompt: 'x', commandMode: 'task-notification', origin: { kind: 'task-notification' } })), [])
  assert.deepEqual(mensajesDeLinea(linea({ prompt: 'x', commandMode: 'prompt', isMeta: true, origin: { kind: 'peer' } })), [])
  assert.equal(mensajesDeLinea(JSON.stringify({ type: 'user', uuid: 'i', timestamp: hora(1), message: { content: [{ type: 'image' }] } }))[0].texto, '[imagen]')
})

test('al cambiar de conversación no se pierde lo último de la anterior; varias ventanas a la vez', async () => {
  const x = preparar([['3', 't-infra', '/home/mesa/infra'], ['4', 't-bancos', '/home/mesa/bancos']])
  const a = x.archivo('/home/mesa/infra')
  fs.writeFileSync(a, claude(1, 'uno'))
  fs.writeFileSync(x.archivo('/home/mesa/bancos'), claude(1, 'bancos'))
  await x.vueltas(6)
  fs.appendFileSync(a, claude(2, 'dos'))
  const b = x.archivo('/home/mesa/infra', 's2')
  fs.writeFileSync(b, claude(3, 'tres'))
  fs.utimesSync(b, new Date(), new Date(Date.now() + 5000))
  await x.vueltas(6)
  assert.deepEqual(x.todos().map((m) => m.texto), ['uno', 'dos', 'tres'])
  assert.deepEqual(x.todos('4').map((m) => m.texto), ['bancos'])
})

test('si la base no pudo guardar, se vuelve a pedir y no se pierde', async () => {
  const x = preparar()
  const a = x.archivo('/home/mesa/infra')
  fs.writeFileSync(a, claude(1, 'uno'))
  await x.vueltas(4)
  x.db.exec("CREATE TRIGGER falla BEFORE INSERT ON chat_ventanas BEGIN SELECT RAISE(ABORT, 'llena'); END")
  fs.appendFileSync(a, claude(2, 'dos'))
  const error = console.error
  console.error = () => {}
  try { await x.vueltas(2) } finally { console.error = error }
  x.db.exec('DROP TRIGGER falla')
  x.reloj.t += 11000
  await x.vueltas(4)
  assert.deepEqual(x.todos().map((m) => m.texto), ['uno', 'dos'])
})

test('la pantalla ordena por hora, sabe si falta algo de antes y no deja huecos al volver la conexión', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
  const trozo = app.slice(app.indexOf('function vtJuntar('), app.indexOf('async function vtCargarAnteriores'))
  const { vt, vtJuntar } = new Function(`const vt = { mensajes: [], mas: false, conAnteriores: false }; ${trozo}; return { vt, vtJuntar }`)()
  const m = (n, h) => ({ n, hora: hora(h), texto: String(h) })
  vtJuntar([m(5, 5), m(6, 6)], true, 9)
  assert.equal(vt.mas, true)
  // Subió a ver lo de antes: el 9 es más viejo aunque se guardó después.
  vt.conAnteriores = true
  vtJuntar([m(9, 1), m(6, 6), m(10, 7)], false, 9)
  assert.deepEqual(vt.mensajes.map((x) => x.n), [9, 5, 6, 10])
  assert.equal(vt.mas, false)
  // Mucho rato sin conexión: la página nueva no se junta con lo de antes, para no esconder el hueco.
  vtJuntar([m(50, 50), m(51, 51)], true, 9)
  assert.deepEqual(vt.mensajes.map((x) => x.n), [50, 51])
  assert.equal(vt.mas, true)
  assert.match(app, /chat\?c=\$\{vt\.c\}&p=\$\{vt\.p\}`, \{ credentials: 'same-origin', signal: AbortSignal\.timeout/)
})
