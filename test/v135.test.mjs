// 1.35: cómo se leen los mensajes de cada perfil de los bots, transcripción en la computadora de cada quien y cámara ocupada.
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'
import { crearVozLocal, ARCHIVOS, MODELO, MOTOR } from '../src/voz-local.js'
import { recortarVentana } from '../src/onnx-ventana.js'
import { limpiarTexto, muestrasDeWav, crearTranscriptor } from '../public/voz-local.js'
import { aWav } from '../public/voz.js'
import { abrirCamaraConReintento, motivoCamara } from '../public/camara.js'

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex')
const tick = () => new Promise((r) => setTimeout(r, 5))

async function conServidor(extra, fn) {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'mesa-v135-'))
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const falso = proveedorFalso(async () => ({ texto: '' }))
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'jefa', nombre: 'Jefa', clave: 'clave-de-prueba-1', rol: 'admin' })
  crearUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-de-prueba-2' })
  const { servidor } = armar(config, { db, cabeza: falso, obrero: falso, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) }, ...extra(datos) })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (usuario, clave) => (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario, clave }) })).headers.get('set-cookie').split(';')[0]
  const pedir = async (cookie, metodo, ruta, cuerpo, headers = {}) => {
    const r = await fetch(url + ruta, { method: metodo, headers: { 'content-type': 'application/json', 'x-mesa': '1', ...(cookie ? { cookie } : {}), ...headers }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
    return { status: r.status, headers: r.headers, cuerpo: await r.json().catch(() => null) }
  }
  try {
    await fn({ url, db, pedir, jefa: await entrar('jefa', 'clave-de-prueba-1'), ana: await entrar('ana', 'clave-de-prueba-2') })
  } finally {
    servidor.closeAllConnections?.()
    await new Promise((r) => servidor.close(r))
    fs.rmSync(config.datos, { recursive: true, force: true })
  }
}

test('bots: se ve por qué no llegan los mensajes de cada perfil y se cambia cómo se leen', async () => {
  await conServidor(() => ({}), async ({ pedir, jefa, ana }) => {
    const { cuerpo: llave } = await pedir(jefa, 'POST', '/api/bots/pcs', { nombre: 'PC' })
    const sync = async (cuerpo) => (await pedir(null, 'POST', '/api/bots/sync', cuerpo, { authorization: `Bearer ${llave.token}` })).cuerpo
    const cuenta = (nombre, ajustes, lectura) => ({ nombre, ajustes, lectura, estado: 'ok' })
    const cuentas = [
      cuenta('abic', { modo_mensajes: 'contesta' }, { modo: 'contesta', estado: 'bien', motivo: 'Vio 9 chats', ts: 1798000000, filas: 9, abiertos: 2, nuevos: 3 }),
      cuenta('blanca', { modo_mensajes: 'lista', mensajes_bot: false }, { modo: 'lista', estado: 'mal', motivo: 'Messenger pide un PIN', ts: 1798000000, filas: 'x', abiertos: -1, extra: 'no' }),
      cuenta('xesca', { mensajes_bot: true }),
    ]
    await sync({ cuentas, mensajes: [
      { cuenta: 'abic', conv_id: '111', autor: 'Rosa', texto: 'Precio?', hash: 'a', direccion: 'in', ts: '2026-12-22 10:00:00' },
      { cuenta: 'blanca', conv_id: 'lista-abc', autor: 'Leo', texto: 'Hola', hash: 'b', direccion: 'in', categoria: 'lista', ts: '2026-12-22 11:00:00' },
    ] })
    assert.equal((await pedir(ana, 'GET', '/api/bots/mensajes')).status, 403)
    const ver = async () => Object.fromEntries((await pedir(jefa, 'GET', '/api/bots/mensajes')).cuerpo.lectura.map((l) => [l.cuenta, l]))
    let l = await ver()
    assert.deepEqual(Object.keys(l), ['abic', 'blanca', 'xesca'], 'también las que no tienen chats')
    assert.deepEqual([l.blanca.modo, l.blanca.estado, l.blanca.motivo, l.blanca.filas, l.blanca.abiertos, l.blanca.chats], ['lista', 'mal', 'Messenger pide un PIN', 0, 0, 1])
    assert.equal(l.blanca.extra, undefined)
    assert.equal(l.xesca.estado, 'sin_datos')
    assert.match(l.xesca.motivo, /versión nueva/)

    // Cambiar desde aquí: llega a la PC en su siguiente reporte.
    assert.equal((await pedir(jefa, 'PUT', '/api/bots/cuentas/blanca', { ajustes: { modo_mensajes: 'leer', releer: 1798000500 } })).status, 200)
    assert.equal((await pedir(jefa, 'PUT', '/api/bots/cuentas/blanca', { ajustes: { modo_mensajes: 'borrar' } })).status, 400)
    assert.equal((await pedir(jefa, 'PUT', '/api/bots/general', { ajustes: { chats_por_vuelta: 20, dias_chat_viejo: 7 } })).status, 200)
    l = await ver()
    assert.deepEqual([l.blanca.modo, l.blanca.releyendo], ['leer', true])
    const { control } = await sync({ cuentas })
    assert.deepEqual(control.cuentas.blanca, { modo_mensajes: 'leer', releer: 1798000500 })
    assert.deepEqual(control.general, { chats_por_vuelta: 20, dias_chat_viejo: 7 })
    cuentas[1].ajustes.releer = 1798000500
    await sync({ cuentas })
    assert.equal((await ver()).blanca.releyendo, false)

    // De un chat que solo se vio en la lista no se puede contestar (no hay número de chat).
    assert.equal((await pedir(jefa, 'GET', '/api/bots/mensajes/blanca/lista-abc')).cuerpo.solo_lista, true)
    assert.equal((await pedir(jefa, 'POST', '/api/bots/mensajes/blanca/lista-abc', { texto: 'Hola' })).status, 409)
    assert.equal((await pedir(jefa, 'POST', '/api/bots/mensajes/abic/111', { texto: 'Hola' })).status, 200)
  })
})

const archivosDePrueba = (mal = false) => ({
  'modelo/config.json': { url: 'x://config', bytes: 9, sha: sha('{"a":750}'), cambio: (b) => Buffer.from(b.toString().replace('750', '1')) },
  'motor/onnx/m.wasm': { url: 'x://wasm', bytes: 4, sha: mal ? sha('otra cosa') : sha('wasm') },
})
const traerDePrueba = (pedidos) => async (u) => { pedidos.push(u); return new Response(u.endsWith('config') ? '{"a":750}' : 'wasm') }

test('voz local: el servidor baja el modelo una vez, revisa la huella y solo lo da con sesión', async () => {
  const pedidos = []
  await conServidor((carpeta) => ({ vozLocal: crearVozLocal({ carpeta, archivos: archivosDePrueba(), traer: traerDePrueba(pedidos) }) }), async ({ url, pedir, ana }) => {
    assert.equal((await pedir(null, 'GET', '/api/voz-local')).status, 401)
    let e
    for (let i = 0; i < 50 && !e?.listo; i++) { e = (await pedir(ana, 'GET', '/api/voz-local')).cuerpo; await tick() }
    assert.equal(e.listo, true)
    await pedir(ana, 'GET', '/api/voz-local')
    assert.equal(pedidos.length, 2, 'una sola descarga')
    const r = await fetch(`${url}/api/voz-local/modelo/config.json`, { headers: { cookie: ana } })
    assert.equal(await r.text(), '{"a":1}')
    assert.match(r.headers.get('cache-control'), /private.*immutable/)
    assert.equal((await fetch(`${url}/api/voz-local/motor/onnx/m.wasm`, { headers: { cookie: ana } })).headers.get('content-type'), 'application/wasm')
    assert.equal((await fetch(`${url}/api/voz-local/motor/onnx/m.wasm`)).status, 401)
    for (const malo of ['modelo/otro.json', '..%2F..%2Fmesa.db/x', 'constructor/x']) assert.equal((await fetch(`${url}/api/voz-local/${malo}`, { headers: { cookie: ana } })).status, 404)
    // WebAssembly solo en el hilo que transcribe.
    assert.match((await fetch(`${url}/voz-local-obrero.js`)).headers.get('content-security-policy'), /wasm-unsafe-eval/)
    assert.doesNotMatch((await fetch(`${url}/`)).headers.get('content-security-policy'), /wasm/)
  })
})

test('voz local: un archivo que no coincide no se usa y se vuelve a intentar después', async () => {
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'mesa-voz-'))
  const pedidos = []
  let reloj = 0
  const v = crearVozLocal({ carpeta, archivos: archivosDePrueba(true), traer: traerDePrueba(pedidos), ahora: () => reloj })
  await v.preparar()
  const e = v.estado()
  assert.equal(e.listo, false)
  assert.match(e.error, /no es el archivo esperado/)
  assert.equal(v.archivo('motor/onnx/m.wasm'), null)
  assert.equal(pedidos.length, 2, 'no insiste de inmediato')
  reloj = 61e3
  await v.preparar()
  assert.equal(pedidos.length, 3, 'solo lo que falta')
  fs.rmSync(carpeta, { recursive: true, force: true })
  for (const [r, a] of Object.entries(ARCHIVOS)) {
    assert.ok(r.startsWith(`${MODELO}/`) || r.startsWith(`${MOTOR}/`))
    assert.match(a.url, /^https:\/\/(huggingface\.co\/.+\/resolve\/[0-9a-f]{40}\/|cdn\.jsdelivr\.net\/npm\/(onnxruntime-web@[\d.]+-dev[^/]*|@huggingface\/transformers@\d+\.\d+\.\d+)\/)/, 'versión fija')
    assert.match(a.sha, /^[0-9a-f]{64}$/)
  }
})

test('ventana del modelo: solo recorta las posiciones', () => {
  const vi = (n) => { const r = []; do { const b = n % 128; n = Math.floor(n / 128); r.push(n ? b | 128 : b) } while (n); return Buffer.from(r) }
  const L = (c, d) => Buffer.concat([vi(c * 8 + 2), vi(d.length), d])
  const N = (c, v) => Buffer.concat([vi(c * 8), vi(v)])
  const tensor = (a, b, nombre, datos) => Buffer.concat([N(1, a), N(1, b), N(2, 1), L(8, Buffer.from(nombre)), L(9, datos)])
  const posiciones = Buffer.from(Float32Array.from({ length: 3000 }, (_, i) => i).buffer)
  const otro = tensor(2, 2, 'otro', Buffer.alloc(16, 7))
  const salida = (dims) => Buffer.concat([L(1, Buffer.from('sale')), L(2, L(1, Buffer.concat([N(1, 1), ...dims])))])
  const modelo = (t, dims, extra = []) => Buffer.concat([N(1, 8), L(7, Buffer.concat([L(5, otro), L(5, t), ...extra, L(12, salida(dims))])), L(8, Buffer.from('fin'))])
  const r = recortarVentana(modelo(tensor(1500, 2, 'pos', posiciones), [L(2, L(1, N(1, 1500)))], [L(13, Buffer.from([]))]), 750)
  const esperado = Buffer.concat([N(1, 750), N(1, 2), N(2, 1), L(8, Buffer.from('pos')), L(9, posiciones.subarray(0, 750 * 8))])
  assert.deepEqual(r, modelo(esperado, []))
  assert.throws(() => recortarVentana(modelo(otro, []), 750), /posiciones esperadas/)
})

// Un obrero de mentiras: contesta cuando se le dice.
function obreroFalso() {
  const o = { pedidos: [], cerrado: false, postMessage(m) { m.tipo === 'cargar' ? queueMicrotask(() => o.onmessage({ data: { tipo: 'listo' } })) : o.pedidos.push(m) }, terminate() { o.cerrado = true }, contestar: (texto, ms = 10) => o.onmessage({ data: { tipo: 'texto', id: o.pedidos.at(-1).id, texto, ms } }) }
  return o
}
const wavDe = (segundos) => aWav(new Float32Array(16000 * segundos).fill(0.5))

test('voz local: una frase a la vez, suelta la memoria en silencio y se apaga si la computadora no alcanza', async () => {
  const obreros = []
  const textos = []
  const fallas = []
  const avisos = []
  let listo = false
  const t = crearTranscriptor({
    estado: async () => { const e = { listo, modelo: 'm', motor: 'x' }; listo = true; return e },
    crearObrero: () => { obreros.push(obreroFalso()); return obreros.at(-1) },
    alTexto: (x) => textos.push(x), alFallar: (m) => fallas.push(m), alAviso: (a) => avisos.push(a), esperar: tick, ocioMs: 30,
  })
  await t.preparar()
  await tick()
  assert.equal(avisos.length, 1, 'avisa que el servidor lo está bajando')
  t.oir(wavDe(4)); t.oir(wavDe(4))
  await tick()
  assert.equal(obreros[0].pedidos.length, 1, 'la segunda espera')
  assert.ok(Math.abs(obreros[0].pedidos[0].muestras[5] - 0.5) < 0.001)
  obreros[0].contestar('Hola equipo'); await tick()
  assert.equal(obreros[0].pedidos.length, 2)
  obreros[0].contestar(' y '); await tick()
  assert.deepEqual(textos, ['Hola equipo'], 'el ruido no se escribe')
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(obreros[0].cerrado, true, 'sin voz, suelta la memoria')
  for (let i = 0; i < 3; i++) { t.oir(wavDe(4)); await tick(); obreros[1].contestar('ok va', 9000); await tick() }
  assert.match(fallas[0], /va lenta/)
  assert.equal(obreros[1].cerrado, true)
  t.oir(wavDe(4)); await tick()
  assert.equal(obreros.length, 2, 'apagado se queda apagado')

  const malo = []
  const t2 = crearTranscriptor({ estado: async () => ({ listo: false, error: 'sin internet' }), alTexto() {}, alFallar: (m) => malo.push(m) })
  await t2.preparar()
  assert.match(malo[0], /sin internet/)
})

test('voz local: limpia repeticiones y ruido sin tocar lo que sí se dijo', () => {
  assert.equal(limpiarTexto(`una cuenta ${'de la aplicación '.repeat(20)}`), 'una cuenta de la aplicación')
  assert.equal(limpiarTexto('Bueno, bueno, bueno, bueno, bueno, bueno'), 'Bueno')
  for (const x of ['y', ' . ', '[Música]', '']) assert.equal(limpiarTexto(x), '')
  for (const x of ['No', 'Sí, sí, claro', 'El enganche es de 500 o 550, 550 mejor', 'Quedamos el viernes a las 10:00.']) assert.equal(limpiarTexto(x), x)
  assert.equal(muestrasDeWav(wavDe(1)).length, 16000)
})

test('cámara ocupada: se intenta otra vez y el aviso está en español', async () => {
  const error = (name) => Object.assign(new Error('Could not start video source'), { name })
  let n = 0
  const pista = await abrirCamaraConReintento(async () => { if (++n < 3) throw error('NotReadableError'); return { getVideoTracks: () => ['pista'] } }, {}, { esperar: tick })
  assert.deepEqual([pista, n], ['pista', 3])
  n = 0
  await assert.rejects(abrirCamaraConReintento(async () => { n++; throw error('NotAllowedError') }, {}, { esperar: tick }))
  assert.equal(n, 1, 'sin permiso no insiste')
  assert.match(motivoCamara(error('NotReadableError')), /ocupada.*Teams/)
  assert.doesNotMatch(motivoCamara(error('NotReadableError')), /Could not/)
})
