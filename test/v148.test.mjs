// 1.48: transcripción en el servidor (src/oido.js), nombres corregidos por cómo suenan y cortes de voz más largos.
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearLlamadas, muestrasDeWav } from '../src/llamadas.js'
import { comoSuena, crearCorrector, leerPalabras } from '../src/nombres.js'
import { ARCHIVOS, crearOido, puedeOir } from '../src/oido.js'
import { dibujar, leerVocabulario, transcribirCon } from '../src/parakeet.js'
import { crearVozLocal } from '../src/voz-local.js'
import { aWav, escucharTurno } from '../public/voz.js'
import { crearTranscriptor, partirMuestras } from '../public/voz-local.js'

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms))
const LISTO = { estado: () => ({ listo: true, por: 100, error: '' }) }

// Proceso de mentiras: contesta cuando se le dice.
function obreroFalso({ solo = true } = {}) {
  const o = new EventEmitter()
  o.recibidos = []
  o.send = (m) => { o.recibidos.push(m); if (solo) setImmediate(() => o.emit('message', { id: m.id, texto: `frase ${m.id}` })) }
  o.kill = () => { o.muerto = true; setImmediate(() => o.emit('exit')) }
  setImmediate(() => o.emit('message', { listo: true }))
  return o
}

test('nombres: se corrigen por cómo suenan, sin tocar palabras parecidas', () => {
  const c = crearCorrector({
    nombres: ['Brayan', 'Vanesa', 'Lorena', 'Blanca', 'Juliana', 'Johana', 'Xesca', 'Abic', 'Bea', 'Julio', 'Victoria'],
    palabras: leerPalabras('TaskUs = tasus, tas que\nMarketplace'),
  })
  assert.equal(c('Brian ya subió la publicación de Avic. Bryan también.'), 'Brayan ya subió la publicación de Abic. Brayan también.')
  assert.equal(c('Vanessa y Cesca, Joana.'), 'Vanesa y Xesca, Johana.')
  assert.equal(c('Trabaja con TASUS y con tas que en Marlet Place'), 'Trabaja con TaskUs y con TaskUs en Marketplace')
  assert.equal(c('No puede entrar a la upsel ni a lab cel.'), 'No puede entrar a LabCel ni a LabCel.')
  for (const igual of ['La morena vea el blanco en julio', 'Julián ganó dos victorias', 'Vea, ya voy a ver.', 'la casa blanca', '', '¿Qué? ¡Sí!']) assert.equal(c(igual), igual)
  assert.equal(comoSuena('Xesca'), comoSuena('cesca'))
  assert.notEqual(comoSuena('Lorena'), comoSuena('morena'))
  assert.deepEqual(leerPalabras('  \nTaskUs = a , tasus,\n=nada\nMeta'), [{ palabra: 'TaskUs', suena: ['a', 'tasus'] }, { palabra: 'Meta', suena: [] }])
})

test('oído: una frase a la vez, en orden, y se cierra solo sin voz', async () => {
  const abiertos = []
  const o = crearOido({ carpeta: '.', archivos: LISTO, crearObrero: () => { const h = obreroFalso(); abiertos.push(h); return h }, ocioMs: 30 })
  assert.equal(o.preparar(), true)
  const s = new Float32Array(16000)
  assert.deepEqual(await Promise.all([o.oir(s), o.oir(s), o.oir(s)]), ['frase 1', 'frase 2', 'frase 3'])
  assert.equal(abiertos.length, 1)
  await tick(80)
  assert.equal(abiertos[0].muerto, true, 'soltó la memoria')
  assert.equal(o.estado().descansa, false, 'cerrarse por ocio no es una falla')
  assert.equal(await o.oir(s), 'frase 4', 'y vuelve a abrir')
  assert.equal(abiertos.length, 2)
  o.cerrar()
})

test('oído: si se junta mucha voz, se cae o no hay modelo, dice «ocupado»', async () => {
  const s = (n) => new Float32Array(16000 * n)
  const mudo = obreroFalso({ solo: false })
  const o = crearOido({ carpeta: '.', archivos: LISTO, crearObrero: () => mudo })
  const primera = o.oir(s(18))
  await tick()
  await assert.rejects(o.oir(s(18)), (e) => e.ocupado === true)
  await assert.rejects(o.oir(s(40)), (e) => e.ocupado === true)
  mudo.emit('exit')
  await assert.rejects(primera, (e) => e.ocupado === true)
  assert.equal(o.estado().descansa, true, 'descansa un rato antes de intentar otra vez')
  await assert.rejects(o.oir(s(1)), (e) => e.ocupado === true)

  const lento = crearOido({ carpeta: '.', archivos: LISTO, crearObrero: () => obreroFalso({ solo: false }), topeMs: 20 })
  await assert.rejects(lento.oir(s(1)), /tardó/)
  const sin = crearOido({ carpeta: '.', archivos: { estado: () => ({ listo: false }) }, crearObrero: () => assert.fail('no debe abrir') })
  assert.equal(sin.preparar(), false)
  await assert.rejects(sin.oir(s(1)), (e) => e.ocupado === true)
  // Solo en un servidor con máquina de sobra; nunca en la app de cada quien.
  assert.equal(puedeOir({ electron: undefined, nucleos: 12, memoria: 48e9 }), true)
  for (const x of [{ electron: '40' }, { nucleos: 2 }, { memoria: 8e9 }]) assert.equal(puedeOir({ electron: undefined, nucleos: 12, memoria: 48e9, ...x }), false)
  for (const a of Object.values(ARCHIVOS)) assert.match(a.sha, /^[0-9a-f]{64}$/)
})

test('modelo de voz: baja directo a disco y no deja nada si la huella no coincide', async () => {
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'mesa-v148-'))
  try {
    const dato = Buffer.from('modelo de mentiras')
    const sha = crypto.createHash('sha256').update(dato).digest('hex')
    const traer = async () => new Response(dato)
    const hacer = (h) => crearVozLocal({ carpeta, sub: 'oido', traer, archivos: { 'm/a.onnx': { url: 'x', bytes: dato.length, sha: h } } })
    const malo = hacer('0'.repeat(64))
    await malo.preparar()
    assert.match(malo.estado().error, /no es el archivo esperado/)
    assert.deepEqual(fs.readdirSync(path.join(carpeta, 'oido', 'm')), [])
    const bueno = hacer(sha)
    await bueno.preparar()
    assert.equal(bueno.estado().listo, true)
    assert.equal(fs.readFileSync(path.join(carpeta, 'oido', 'm', 'a.onnx'), 'utf8'), 'modelo de mentiras')
  } finally {
    fs.rmSync(carpeta, { recursive: true, force: true })
  }
})

test('llamadas: la voz la pasa el servidor; si no puede, le toca a la computadora', async () => {
  const db = abrirBase(':memory:')
  const u = { id: Number(crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-de-prueba-1' })), nombre: 'Brayan', rol: 'usuario' }
  u.id = db.prepare("SELECT id FROM usuarios WHERE usuario = 'brayan'").get().id
  crearUsuario(db, { usuario: 'vanesa', nombre: 'Vanesa Ruiz', clave: 'clave-de-prueba-2' })
  db.prepare('INSERT INTO bots_pcs (nombre, token_hash, reporte) VALUES (?, ?, ?)').run('PC', 'x', JSON.stringify({ cuentas: [{ nombre: 'xesca_ventas' }] }))
  let dice = 'Brian le avisó a Vanessa y a Cesca'
  let preparado = 0
  const oido = { preparar: () => { preparado++ }, oir: async (m) => { assert.equal(m.length, 16000); if (!dice) throw Object.assign(new Error('x'), { ocupado: true }); return dice } }
  const ll = crearLlamadas({ db, oido })
  const { id } = ll.crear(u, { titulo: 'Prueba', invitados: [] })
  const wav = Buffer.from(aWav(new Float32Array(16000)))
  await assert.rejects(ll.audio(u, id, wav), /apagada/)
  ll.transcribir(u, id, true)
  assert.equal(preparado, 1)
  assert.equal((await ll.audio(u, id, wav)).linea.texto, 'Brayan le avisó a Vanesa y a Xesca')
  dice = 'En el próximo vídeo.'
  assert.equal((await ll.audio(u, id, wav)).linea, null, 'lo que inventan los modelos no se guarda')
  dice = 'abre task us'
  ll.guardarPalabras(u, 'TaskUs = tas us')
  assert.equal(ll.palabras().texto, 'TaskUs = tas us')
  assert.equal((await ll.audio(u, id, wav)).linea.texto, 'abre TaskUs')
  dice = ''
  assert.deepEqual(await ll.audio(u, id, wav, 'wav', { aqui: true }), { linea: null, aqui: true })
  await assert.rejects(ll.audio(u, id, wav), (e) => e.codigo === 503)
  assert.equal(muestrasDeWav(Buffer.from('no es un wav, es otra cosa distinta y más larga')), null)
})

test('parakeet: dibujo del sonido y armado del texto', async () => {
  const tono = Float32Array.from({ length: 16000 }, (_, i) => Math.sin((2 * Math.PI * 1000 * i) / 16000) * (i > 8000 ? 0.5 : 0.001))
  const { datos, cuadros, utiles } = dibujar(tono)
  assert.deepEqual([cuadros, utiles, datos.length], [101, 100, 128 * 101])
  assert.ok(datos.every(Number.isFinite))
  assert.ok(datos[41 * cuadros + 80] > datos[41 * cuadros + 20], 'donde suena hay más')

  class Tensor { constructor(tipo, data, dims) { Object.assign(this, { tipo, data, dims }) } }
  const vocabulario = leerVocabulario('<unk> 0\n▁ho 1\nla 2\n▁Brayan 3\n<blk> 4\n')
  const guion = [[1, 1], [2, 0], [4, 2], [3, 1]] // [pedacito, cuántos cuadros brincar]
  let i = 0
  const texto = await transcribirCon({
    ort: { Tensor }, vocabulario,
    codificador: { run: async () => ({ outputs: { data: new Float32Array(2 * 5), dims: [1, 2, 5] }, encoded_lengths: { data: [4n] } }) },
    decodificador: { run: async () => { const [k, d] = guion[i++]; const v = new Float32Array(5 + 5); v[k] = 9; v[5 + d] = 9; return { outputs: { data: v }, output_states_1: 1, output_states_2: 2 } } },
  }, tono)
  assert.equal(texto, 'hola Brayan')
  assert.equal(i, 4)
})

test('en la computadora: una frase larga se parte en un silencio', async () => {
  const m = new Float32Array(16000 * 20).fill(0.3)
  m.fill(0, 16000 * 9, 16000 * 10)
  const partes = partirMuestras(m)
  assert.equal(partes.length, 2)
  assert.ok(partes[0].length >= 16000 * 9 && partes[0].length <= 16000 * 10)
  assert.equal(partes[0].length + partes[1].length, m.length)
  const largos = []
  const obrero = { postMessage(d) { setImmediate(() => { if (d.tipo === 'cargar') return this.onmessage({ data: { tipo: 'listo' } }); largos.push(d.muestras.length); this.onmessage({ data: { tipo: 'texto', id: d.id, texto: 'ok', ms: 1 } }) }) }, terminate() {} }
  const t = crearTranscriptor({ estado: async () => ({ listo: true }), alTexto() {}, crearObrero: () => obrero })
  t.oir(aWav(m))
  await tick(30)
  assert.equal(largos.length, 2)
  t.cerrar()
})

test('se oye a quien habla quedito', async () => {
  const oir = async (piso) => {
    let f
    const mic = { alNivel: (x) => { f = x; return () => { f = null } }, empezar() {}, cancelar() {}, segundos: () => 1, detener: () => 'wav' }
    const c = new AbortController()
    const p = escucharTurno(mic, { signal: c.signal, pausa: 0.5, piso })
    for (let i = 0; i < 30 && f; i++) f(0.002, 0.1)
    for (let i = 0; i < 10 && f; i++) f(0.015, 0.1)
    for (let i = 0; i < 10 && f; i++) f(0.001, 0.1)
    c.abort()
    return p
  }
  assert.equal(await oir(0.018), null)
  assert.equal(await oir(0.012), 'wav')
})
