// Quién está gastando en las ventanas (1.55): por conversación, con lo que se disparó solo aparte.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import test from 'node:test'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { armar } from '../src/iniciar.js'
import { proveedorFalso } from '../src/llm.js'
import { crearAgenteVentanas } from '../src/ventanas.js'
import { limpiarGasto, quienGasta } from '../src/gasto-ventanas.js'

const pedirCjs = createRequire(import.meta.url)
const { crearAgente, crearContador } = pedirCjs('../agente-ventanas/ventanas.js')
const { quienPidio } = pedirCjs('../agente-ventanas/gasto.js')
const temporal = () => fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-155-'))
const cerca = (a, b) => assert.ok(Math.abs(a - b) < 0.001, `${a} ≈ ${b}`)
const MIN = 60000
const T0 = Date.now()
const linea = (x) => JSON.stringify(x) + '\n'
const dice = (min, content, extra = {}) => linea({ type: 'user', uuid: `u${min}`, timestamp: new Date(T0 - min * MIN).toISOString(), message: { role: 'user', content }, ...extra })
// 1M de entrada de Sonnet 5.6 = $2
const gasta = (id, min, millones = 1) => linea({ type: 'assistant', timestamp: new Date(T0 - min * MIN).toISOString(), message: { id, model: 'claude-sonnet-5-6', usage: { input_tokens: millones * 1e6, output_tokens: 0 } } })

test('quién pidió un turno', () => {
  const u = (content, x = {}) => quienPidio({ type: 'user', message: { content }, ...x })
  assert.deepEqual([u('hola'), u([{ type: 'image' }]), u('[Buzon] 1 aviso(s) de otras ventanas', { origin: { kind: 'human' } }), u('<task-notification>x'), u('sigue', { origin: { kind: 'cron' } })], ['p', 'p', 's', 's', 's'])
  assert.deepEqual([u([{ type: 'tool_result', content: 'x' }]), u('x', { isMeta: true }), u('resumen', { isCompactSummary: true }), u('<command-name>/clear</command-name>'), u('x', { isSidechain: true }), quienPidio({ type: 'assistant' })], ['', '', '', '', '', ''])
  const cola = (x) => quienPidio({ type: 'attachment', attachment: { type: 'queued_command', prompt: 'x', ...x } })
  assert.deepEqual([cola({}), cola({ commandMode: 'task-notification' })], ['p', 's'])
})

const armarCasa = () => {
  const casa = temporal()
  const carpeta = path.join(casa, 'infra')
  const dir = path.join(casa, '.claude', 'projects', carpeta.replace(/[^a-zA-Z0-9]/g, '-'))
  const otra = path.join(casa, '.claude', 'projects', '-otra-carpeta')
  for (const d of [carpeta, path.join(dir, 'conversa-a', 'subagents'), otra]) fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(dir, 'conversa-a.jsonl'), dice(170, 'haz esto') + gasta('a1', 169) + dice(100, '[Buzon] 1 aviso(s) de otras ventanas: secreto') + gasta('a2', 99, 2) + gasta('a2', 99, 2))
  fs.writeFileSync(path.join(dir, 'conversa-a', 'subagents', 'agente.jsonl'), dice(98, 'encargo', { isSidechain: true }) + gasta('s1', 97))
  fs.writeFileSync(path.join(dir, 'conversa-b.jsonl'), dice(5, 'otra cosa') + gasta('b1', 4))
  fs.writeFileSync(path.join(otra, 'conversa-c.jsonl'), dice(30, 'suelta') + gasta('c1', 29))
  return { casa, carpeta, dir, otra }
}

test('el contador: cada conversación por separado, los ayudantes con quien los mandó y lo que no tiene ventana', () => {
  const { casa, carpeta, dir, otra } = armarCasa()
  const guardar = path.join(casa, 'cuenta.json')
  const c = crearContador({ casa, guardar, cadaSueltas: 0 })
  c.leer([carpeta])
  const ver = (x) => Object.fromEntries(quienGasta(limpiarGasto(x.gasto()), [], { nombreDe: (id) => id }).map((f) => [f.sesion, [Math.round(f.usd), Math.round(f.solo), f.veces]]))
  const esperado = { 'conversa-a': [8, 6, 1], 'conversa-b': [2, 0, 0], 'conversa-c': [2, 0, 0] }
  assert.deepEqual(ver(c), esperado)
  assert.doesNotMatch(JSON.stringify(c.gasto()), /secreto|haz esto/)
  // Una cuenta guardada por la versión de antes (sin gasto): se pone al día una vez y no se duplica nada.
  const d = JSON.parse(fs.readFileSync(guardar, 'utf8'))
  delete d.gasto
  fs.writeFileSync(guardar, JSON.stringify(d))
  const horas = JSON.stringify(c.horas(carpeta))
  const c2 = crearContador({ casa, guardar, cadaSueltas: 0 })
  c2.leer([carpeta])
  assert.deepEqual(ver(c2), esperado)
  assert.equal(JSON.stringify(c2.horas(carpeta)), horas)
  // Sigue contando lo nuevo, también de una carpeta sin ventana; y si le abren una, lo suyo pasa a su carpeta.
  fs.appendFileSync(path.join(dir, 'conversa-a.jsonl'), dice(1, 'gracias') + gasta('a3', 0))
  fs.appendFileSync(path.join(otra, 'conversa-c.jsonl'), dice(1, '<task-notification>') + gasta('c2', 0))
  c2.leer([carpeta])
  assert.deepEqual([ver(c2)['conversa-a'], ver(c2)['conversa-c']], [[10, 6, 1], [4, 2, 1]])
  c2.leer([carpeta, '/otra/carpeta'])
  assert.equal(Object.values(c2.horas('/otra/carpeta')).flatMap(Object.values).reduce((s, v) => s + v[5], 0), 2)
  assert.deepEqual(ver(c2)['conversa-c'], [4, 2, 1])
})

test('en LabCel: quién gasta, solo para administradores, y el aviso de la que gasta sola', async (t) => {
  const { casa, carpeta, dir } = armarCasa()
  fs.mkdirSync(path.join(casa, '.claude', 'sessions'), { recursive: true })
  for (const [pid, id] of [[100, 'conversa-a'], [200, 'conversa-b']]) fs.writeFileSync(path.join(casa, '.claude', 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId: id, cwd: carpeta }))
  const db = abrirBase(':memory:')
  const david = crearUsuario(db, { usuario: 'david', nombre: 'David', clave: 'clave-david-12', rol: 'admin' })
  crearUsuario(db, { usuario: 'luz', nombre: 'Luz', clave: 'clave-luz-123' })
  const falso = proveedorFalso('x', () => ({ texto: 'ok' }))
  const { servidor } = armar({ puerto: 0, host: '127.0.0.1', datos: casa, modo: 'auto', carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }, { db, cabeza: falso, obrero: falso, navegador: {} })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  t.after(() => (servidor.closeAllConnections(), servidor.close()))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (usuario, clave) => (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario, clave }) })).headers.get('set-cookie').split(';')[0]
  const pedir = async (cookie, ruta) => (await fetch(url + ruta, { headers: { cookie } })).json()
  const jefe = await entrar('david', 'clave-david-12')
  const luz = await entrar('luz', 'clave-luz-123')
  const { token } = crearAgenteVentanas(db, { nombre: 'mesa', usuarioId: david })
  const panes = [['%1', 'prueba', 'x', carpeta, 'claude', 200, 50, 60, '1', ''], ['%2', 't-infra', 'x', carpeta, 'claude', 200, 50, 50, '', ''], ['%3', 'consola', 'x', casa, 'bash', 200, 50, 70, '', '']]
  const tmux = async (a) => (a[0] === 'list-panes' ? panes.map((p) => p.join('\t')).join('\n') : '❯ ')
  const padres = new Map([[100, 50], [200, 60], [50, 1], [60, 1], [70, 1]])
  const agente = crearAgente({ servidor: url, llave: token, tmux, git: async () => { throw new Error('no') }, equipo: 'vps', cuenta: 'mesa', casa, procesos: () => padres, vivo: (p) => padres.has(p), ritmo: { info: 0, consumo: 0 } })
  await agente.ciclo()
  await agente.ciclo()
  const mapa = await pedir(jefe, '/api/ventanas/mapa')
  const g = mapa.gasto
  assert.deepEqual(g.ventanas.map((v) => [v.sesion, v.abierta, Math.round(v.usd), Math.round(v.solo), v.sola]), [['t-infra', true, 8, 6, true], ['', false, 2, 0, false], ['prueba', true, 2, 0, false], ['consola', true, 0, 0, false]])
  cerca(g.total, 12)
  assert.equal(mapa.areas.flatMap((a) => a.ventanas).find((v) => v.sesion === 'prueba').gasto24, 2)
  assert.equal((await pedir(jefe, '/api/ventanas/consumo')).ventanas.find((v) => v.carpeta === carpeta).sesion, 't-infra', 'la carpeta lleva el nombre de la ventana principal')
  assert.equal((await pedir(luz, '/api/ventanas/mapa')).gasto ?? null, null)
  const aviso = async () => (await pedir(jefe, '/api/admin/avisos')).avisos.filter((a) => a.clave.startsWith('ventana-sola'))
  assert.match((await aviso())[0].titulo + (await aviso())[0].detalle, /«t-infra» está gastando sola.*\$6\.00/)
  // Alguien le escribe: ya no está sola.
  fs.appendFileSync(path.join(dir, 'conversa-a.jsonl'), dice(0, 'hola') + gasta('a9', 0))
  await agente.ciclo()
  assert.deepEqual(await aviso(), [])
})
