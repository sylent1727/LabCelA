// 1.50.1: el agente de ventanas gasta menos (no revisa lo que no cambió, recuerda la cuenta del consumo) y una ventana
// aparte se encuentra buscando la original y dice por qué Claude no abrió.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearAgenteVentanas, crearVentanas, loQueDijo } from '../src/ventanas.js'

const { crearAgente, crearContador } = createRequire(import.meta.url)('../agente-ventanas/ventanas.js')
const temporal = () => fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-v1501-'))
const respuesta = (id, salida) => JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { id, model: 'claude-opus-5-6', usage: { input_tokens: 10, output_tokens: salida }, content: [{ type: 'text', text: 'hola' }] } }) + '\n'
const salidaDe = (horas) => Object.values(horas).flatMap((h) => Object.values(h)).reduce((s, c) => s + c[4], 0)

test('la cuenta del consumo sigue donde iba después de reiniciar, sin contar dos veces', () => {
  const casa = temporal()
  const dir = path.join(casa, '.claude', 'projects', '-trabajo')
  fs.mkdirSync(dir, { recursive: true })
  const archivo = path.join(dir, 'aaaaaaaa.jsonl')
  const guardar = path.join(casa, 'consumo.json')
  fs.writeFileSync(archivo, respuesta('m1', 5) + respuesta('m2', 7))
  const uno = crearContador({ casa, guardar })
  assert.deepEqual([...uno.leer(['/trabajo'])], ['/trabajo'])
  assert.equal(salidaDe(uno.horas('/trabajo')), 12)
  // Reinicio: lo ya leído no se vuelve a leer (se cambia sin mover el tamaño: si lo releyera, saldría distinto).
  fs.writeFileSync(archivo, respuesta('x1', 9) + respuesta('x2', 9))
  fs.appendFileSync(archivo, respuesta('m2', 7) + respuesta('m3', 1))
  const dos = crearContador({ casa, guardar })
  assert.equal(salidaDe(dos.horas('/trabajo')), 12, 'ya la tiene antes de leer nada')
  dos.leer(['/trabajo'])
  assert.equal(salidaDe(dos.horas('/trabajo')), 13, 'solo la nueva; m2 repetida no')
  // Un archivo dañado no lo tira: empieza de cero.
  fs.writeFileSync(guardar, '{"formato":1,"casa":')
  const tres = crearContador({ casa, guardar })
  tres.leer(['/trabajo'])
  assert.equal(salidaDe(tres.horas('/trabajo')), 26)
  fs.rmSync(casa, { recursive: true, force: true })
})

test('con muchas conversaciones quietas no les pregunta la fecha en cada vuelta, y nota la que se mueve y la nueva', async () => {
  const casa = temporal()
  const dir = path.join(casa, '.claude', 'projects', '-trabajo')
  fs.mkdirSync(dir, { recursive: true })
  const vieja = new Date(Date.now() - 3600000)
  for (let i = 0; i < 300; i++) {
    fs.writeFileSync(path.join(dir, `vieja-${i}.jsonl`), respuesta(`v${i}`, 1))
    fs.utimesSync(path.join(dir, `vieja-${i}.jsonl`), vieja, vieja)
  }
  fs.writeFileSync(path.join(dir, 'actual00.jsonl'), respuesta('a', 1))
  let mandado
  const tmux = async (a) => (a[0] === 'list-panes' ? ['1', '2', '3', '4'].map((p) => [`%${p}`, `t-${p}`, 'w', '/trabajo', 'bash', 80, 24, 0, '', ''].join('\t')).join('\n') : '')
  const f = async (u, o) => { mandado = JSON.parse(o.body); return { ok: true, status: 200, json: async () => ({ mirar: [], chat: ['1', '2', '3', '4'], ordenes: [] }) } }
  const agente = crearAgente({ servidor: 'http://x', llave: 'k', tmux, fetch: f, casa, equipo: 'vps', cuenta: 'mesa', git: async () => { throw new Error('no') }, ritmo: { info: 0, consumo: 3600000 } })
  await agente.ciclo()
  assert.equal(mandado.ventanas[0].conversacion, 'actual00')
  await agente.ciclo()
  const real = fs.statSync
  let preguntas = 0
  fs.statSync = (...a) => { if (String(a[0]).includes('vieja-')) preguntas++; return real(...a) }
  try {
    for (let i = 0; i < 5; i++) await agente.ciclo()
  } finally {
    fs.statSync = real
  }
  assert.equal(preguntas, 0)
  fs.writeFileSync(path.join(dir, 'nueva000.jsonl'), respuesta('n', 1))
  const luego = new Date(Date.now() + 5000)
  fs.utimesSync(path.join(dir, 'nueva000.jsonl'), luego, luego)
  await agente.ciclo()
  assert.equal(mandado.ventanas[0].conversacion, 'nueva000', 'una conversación nueva se ve enseguida')
  fs.rmSync(casa, { recursive: true, force: true })
})

test('la ventana aparte recuerda de cuál salió, abre Claude como programa propio y no enseña la plática de otra', async () => {
  const casa = temporal()
  const dir = path.join(casa, '.claude', 'projects', casa.replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'deotra00.jsonl'), respuesta('o', 1))
  const pedidos = []
  let mandado
  let ordenes = [{ tipo: 'nueva', nombre: 'QRs', carpeta: casa, de: 't-infra' }]
  const tmux = async (a) => { pedidos.push(a); return a[0] === 'list-panes' ? [['%1', 't-infra', 'w', casa, '2.1.358', 80, 24, 0, '', ''], ['%2', 'QRs', 'w', casa, 'bash', 80, 24, 0, '1', 't-infra']].map((x) => x.join('\t')).join('\n') : '' }
  const f = async (u, o) => { mandado = JSON.parse(o.body); const r = { mirar: [], chat: ['1', '2'], ordenes }; ordenes = []; return { ok: true, status: 200, json: async () => r } }
  const agente = crearAgente({ servidor: 'http://x', llave: 'k', tmux, fetch: f, casa, equipo: 'vps', cuenta: 'mesa', git: async () => { throw new Error('no') } })
  await agente.ciclo()
  const abrir = pedidos.find((a) => a[0] === 'new-session')
  assert.match(abrir[abrir.indexOf(';') - 1], /^set -m; claude;/)
  assert.deepEqual(abrir.slice(abrir.indexOf(';')), [';', 'set-option', '-t', 'QRs', '@labcel', '1', ';', 'set-option', '-t', 'QRs', '@labcel_de', 't-infra'], 'marcada desde que nace, en la misma orden')
  const [infra, qrs] = mandado.ventanas
  assert.equal(infra.conversacion, 'deotra00')
  assert.equal(qrs.conversacion, '')
  assert.equal(qrs.de, 't-infra')
  fs.rmSync(casa, { recursive: true, force: true })
})

test('si Claude no arranca, el chat dice lo que dijo la terminal y regresa el mensaje sin esperar minuto y medio', () => {
  const candado = 'Solo Infra está abierta (orden de David 26/12). Para regresar: quitar ~/reinicio\n/SOLO-INFRA.\nmesa@mesa:~/Proyectos/x$'
  assert.equal(loQueDijo(candado), 'Solo Infra está abierta (orden de David 26/12). Para regresar: quitar ~/reinicio /SOLO-INFRA.')
  assert.equal(loQueDijo('Abriendo…'), '')
  assert.equal(loQueDijo(''), '')
  const db = abrirBase(':memory:')
  const id = crearUsuario(db, { usuario: 'david', nombre: 'David', clave: 'clave-david-12', rol: 'admin' })
  const { id: agente } = crearAgenteVentanas(db, { nombre: 'mesa', usuarioId: id })
  let t = 1_000_000_000_000
  const v = crearVentanas({ db, ahora: () => t })
  const infra = { pane: '3', sesion: 't-infra', ventana: 'w', carpeta: '/x', programa: '2.1.358' }
  const fila = db.prepare('SELECT * FROM agentes_ventanas WHERE id = ?').get(agente)
  v.sync(fila, { ventanas: [infra] })
  const usuario = { id, usuario: 'david', nombre: 'David', rol: 'admin' }
  v.conversacionAparte(usuario, agente, '3', { titulo: 'QRs', pedido: 'Revisa los QR' })
  const orden = v.sync(fila, { ventanas: [infra] }).ordenes.find((o) => o.tipo === 'nueva')
  assert.equal(orden.de, 't-infra')
  const nueva = { pane: '4', sesion: 'QRs', ventana: 'w', carpeta: '/x', programa: 'bash', labcel: true, de: 't-infra' }
  const vuelta = () => v.sync(fila, { ventanas: [infra, nueva], pantallas: { 4: { texto: candado } }, chats: { 4: { archivo: '', reinicio: true, mensajes: [] } } })
  vuelta()
  assert.equal(v.chat(agente, '4', { usuarioId: id })?.regresa, undefined)
  t += 16000
  vuelta()
  const r = v.chat(agente, '4', { usuarioId: id })
  assert.match(r.regresa, /Revisa los QR/)
  assert.match(r.dijo, /Solo Infra está abierta/)
  const lista = v.lista()[0].ventanas
  assert.deepEqual(lista.map((x) => [x.sesion, x.de, x.sinClaude]), [['t-infra', '', false], ['QRs', 't-infra', true]])
})
