// 1.38: audio combinado (varias personas de la llamada en el mismo cuarto): una bocina y un micrófono a la vez.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearLlamadas, paraInvitado, VUELVE_MS } from '../src/llamadas.js'
import { crearDecisor, crearNivel, PASO_MS } from '../public/mismo-lugar.js'

// Al final se cuelgan las llamadas: sus relojes (45 s sin preguntar = salió) dejarían la prueba esperando.
const abiertas = []
after(() => abiertas.forEach((cerrar) => cerrar()))

function montar() {
  const db = abrirBase(':memory:')
  for (const [usuario, rol] of [['brayan', 'admin'], ['ana'], ['beto'], ['caro']]) crearUsuario(db, { usuario, nombre: usuario, clave: `clave-${usuario}-1`, ...(rol ? { rol } : {}) })
  const u = Object.fromEntries(db.prepare('SELECT * FROM usuarios').all().map((x) => [x.nombre, x]))
  const reloj = { t: Date.now() }
  const ll = crearLlamadas({ db, ahora: () => reloj.t })
  const l = ll.crear(u.brayan, { titulo: 'x', invitados: [u.ana.id, u.beto.id, u.caro.id] })
  abiertas.push(() => ll.terminar(u.brayan, l.id))
  const entrar = async (quien, red) => { const r = await ll.sondeo(u[quien], l.id, '', null, red); return { clave: r.clave, primeros: r.eventos } }
  const leer = async (quien, c) => (await ll.sondeo(u[quien], l.id, c.clave)).eventos
  return { ll, l, u, reloj, entrar, leer }
}

test('mismo lugar: se junta, todos se enteran, y al quedar uno solo se deshace', async () => {
  const { ll, l, u, entrar, leer } = montar()
  const b = await entrar('brayan'), a = await entrar('ana')
  assert.throws(() => ll.juntar(u.caro, l.id, { personas: [u.ana.id, u.brayan.id] }), { codigo: 409 }, 'solo quien está adentro')
  assert.throws(() => ll.juntar(u.ana, l.id, { personas: [u.ana.id, u.caro.id] }), { codigo: 400 }, 'caro no está en la llamada')
  await entrar('caro')
  await leer('brayan', b)
  const quiero = [{ bocina: u.brayan.id, personas: [u.ana.id, u.brayan.id] }]
  assert.deepEqual(ll.juntar(u.ana, l.id, { personas: [u.ana.id, u.brayan.id, 999], bocina: u.brayan.id }).lugares, quiero)
  assert.deepEqual(await leer('brayan', b), [{ tipo: 'lugares', lugares: quiero }])
  const be = await entrar('beto')
  assert.deepEqual(be.primeros[0].lugares, quiero, 'quien entra después también lo sabe')
  // Otro grupo en otra oficina, y cambiarse de grupo no deja a nadie en dos.
  assert.equal(ll.juntar(u.caro, l.id, { personas: [u.caro.id, u.beto.id] }).lugares.length, 2)
  assert.deepEqual(ll.juntar(u.beto, l.id, { personas: [u.beto.id, u.ana.id, u.brayan.id], bocina: 12345 }).lugares, [{ bocina: u.beto.id, personas: [u.beto.id, u.ana.id, u.brayan.id] }])
  // Se va la computadora que sonaba: suena otra.
  ll.soltar(u.beto, be.clave)
  assert.deepEqual((await leer('ana', a)).filter((e) => e.tipo === 'lugares').at(-1).lugares, [{ bocina: u.ana.id, personas: [u.ana.id, u.brayan.id] }])
  assert.deepEqual(ll.separar(u.ana, l.id).lugares, [])
})

test('mismo lugar: al recargar la página se conserva; quien se fue y vuelve más tarde entra con su sonido', async () => {
  const { ll, l, u, reloj, entrar } = montar()
  await entrar('brayan')
  let a = await entrar('ana')
  ll.juntar(u.ana, l.id, { personas: [u.ana.id, u.brayan.id] })
  ll.soltar(u.ana, a.clave)
  reloj.t += 5000
  a = await entrar('ana')
  assert.equal(a.primeros[0].lugares.length, 1)
  ll.soltar(u.ana, a.clave)
  reloj.t += VUELVE_MS + 1000
  assert.deepEqual((await entrar('ana')).primeros[0].lugares, [])
})

test('mismo lugar: se pregunta a quien sale por el mismo internet, sin mandar la dirección', async () => {
  const { l, u, entrar, leer, ll } = montar()
  const b = await entrar('brayan', '200.1.1.1')
  const c = await entrar('caro', '189.9.9.9')
  assert.ok(!c.primeros.some((e) => e.tipo === 'cerca'))
  const a = await entrar('ana', '200.1.1.1')
  assert.deepEqual(a.primeros.filter((e) => e.tipo === 'cerca'), [{ tipo: 'cerca', personas: [{ id: u.brayan.id, nombre: 'brayan' }] }])
  assert.ok(!JSON.stringify([a, b, c, await leer('brayan', b), ll.detalle(u.brayan, l.id)]).includes('200.1.1.1'))
})

test('mismo lugar: quien entró con enlace recibe los grupos y solo puede salirse él', async () => {
  const { ll, l, u, entrar, leer } = montar()
  const b = await entrar('brayan', '1.1.1.1')
  const { enlace } = ll.enlace(u.brayan, l.id)
  const g = ll.invitado.entrar(enlace, 'Rosa')
  const s = await ll.invitado.sondeo(enlace, g.id, g.llave, '', null, '1.1.1.1')
  assert.ok(!s.eventos.some((e) => e.tipo === 'cerca'))
  assert.deepEqual((await leer('brayan', b)).find((e) => e.tipo === 'cerca').personas, [{ id: g.id, nombre: 'Rosa (invitado)' }], 'se le pregunta al del equipo')
  ll.juntar(u.brayan, l.id, { personas: [u.brayan.id, g.id], bocina: u.brayan.id })
  assert.equal((await ll.invitado.sondeo(enlace, g.id, g.llave, s.clave)).eventos.at(-1).lugares.length, 1)
  assert.equal(ll.invitado.juntar, undefined)
  assert.deepEqual(ll.invitado.separar(enlace, g.id, g.llave).lugares, [])
  assert.equal(paraInvitado({ tipo: 'cerca', personas: [] }), null)
})

const simular = (d, desde, ms, datos) => { let r; for (let t = desde; t < desde + ms; t += PASO_MS) r = d.decidir(t, datos); return r }

test('micrófono: gana el más cercano a quien habla, sin brincar por poca diferencia', () => {
  const d = crearDecisor()
  const enc = new Set([1, 2])
  const n = (a, b) => ({ lider: 1, encendidos: enc, niveles: new Map([[1, a], [2, b]]) })
  assert.equal(simular(d, 0, 500, n(0, 0)), 1, 'en silencio queda el de la bocina')
  assert.equal(simular(d, 500, 200, n(12, 30)), 2, 'habla quien está junto al 2: cambia en menos de 0.2 s')
  assert.equal(simular(d, 700, 1000, n(33, 30)), 2, 'por 3 dB no cambia')
  assert.equal(simular(d, 1700, 1000, n(0, 0)), 2, 'en la pausa sigue el mismo')
  assert.equal(simular(d, 2700, 500, n(30, 12)), 1)
})

test('micrófono: cuando habla alguien de fuera solo queda el de la computadora que suena', () => {
  const d = crearDecisor()
  const base = { lider: 1, encendidos: new Set([1, 2]), niveles: new Map([[1, 10], [2, 35]]) }
  assert.equal(simular(d, 0, 1000, base), 2)
  assert.equal(simular(d, 1000, 1000, { ...base, fuera: true }), 1, 'aunque el otro oiga fuerte la bocina')
  assert.equal(simular(d, 2000, 400, base), 1, 'y un momento después, mientras se apaga en el cuarto')
  assert.equal(simular(d, 2400, 600, base), 2)
  const sinLider = { ...base, encendidos: new Set([2]) }
  assert.equal(simular(d, 4000, 500, { ...sinLider, fuera: true }), null)
  assert.equal(simular(d, 5000, 500, sinLider), 2, 'si el de la bocina se silenció, pasa el otro')
  assert.equal(simular(d, 6000, 200, { ...base, callar: true }), null, 'la IA leyendo en voz alta no se regresa')
  assert.equal(simular(d, 7000, 200, { ...base, encendidos: new Set() }), null)
})

test('volumen: el ruido parejo del cuarto no cuenta como voz; una voz sí', () => {
  const v = crearNivel()
  let r
  for (let t = 0; t < 30000; t += PASO_MS) r = v.medir(-44, t)
  assert.ok(r < 3, `ruido: ${r}`)
  assert.ok(v.medir(-22, 30050) > 15)
  assert.equal(crearNivel().medir(-100, 0), 0)
})

test('mismo lugar: está en la app y en la página del enlace', () => {
  const lee = (f) => fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8')
  assert.match(lee('index.html'), /id="ll-lugar"/)
  for (const f of ['llamadas.js', 'unirse.js']) assert.match(lee(f), /s\.lugar\.pista\(\)/, f)
  assert.match(lee('llamadas.js'), /pasa: \(\) => s\.lugar\.abierto\(\)/)
})

test('transcripción: con el paso cerrado se graba silencio y al abrir no se pierde el inicio de la frase', async () => {
  const { abrirMicrofono } = await import('../public/voz.js')
  let proc
  const antes = { ctx: globalThis.AudioContext, nav: Object.getOwnPropertyDescriptor(globalThis, 'navigator') }
  globalThis.AudioContext = class { constructor() { this.sampleRate = 16000 } async resume() {} createMediaStreamSource() { return { connect() {} } } createScriptProcessor() { return (proc = { connect() {} }) } }
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia: async () => ({}) } } })
  try {
    let abierto = true
    const mic = await abrirMicrofono('', { pasa: () => abierto })
    const oye = (v) => proc.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(4).fill(v) } })
    mic.empezar()
    oye(0.1)
    abierto = false
    for (const v of [0.2, 0.3, 0.4]) oye(v) // habla otra persona del cuarto; 0.3 y 0.4 ya son el inicio de la mía
    abierto = true
    oye(0.5)
    const wav = mic.detener()
    const muestras = new Int16Array(wav.buffer.slice(44))
    assert.deepEqual([0, 4, 8, 12, 16].map((i) => Math.round((muestras[i] / 0x7fff) * 10) / 10), [0.1, 0, 0.3, 0.4, 0.5])
  } finally {
    globalThis.AudioContext = antes.ctx
    Object.defineProperty(globalThis, 'navigator', antes.nav)
  }
})
