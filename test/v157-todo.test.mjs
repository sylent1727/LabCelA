// Que la IA pueda leer todo (1.57): la feria y todas las colecciones del punto de venta, los bots y GestorPro. Nunca escribir.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { crearUsuario } from '../src/auth.js'
import { crearLlaveBots, pcDeToken, syncBots } from '../src/bots.js'
import { crearConectores } from '../src/conectores.js'
import { abrirBase } from '../src/db.js'
import { GESTORPRO } from '../src/gestorpro.js'
import { HERRAMIENTAS, herramientasPara } from '../src/herramientas.js'
import { armar } from '../src/iniciar.js'
import { crearPuntoVenta, HABLA_DE_VENTAS, PREGUNTA_DE_VENTAS, PUNTO_VENTA } from '../src/punto-venta.js'

const ajustes = { cifrarTexto: (t) => `c:${t}`, descifrarTexto: (t) => String(t || '').slice(2) }
const colecciones = Array.from({ length: 66 }, (_, i) => ({ coleccion: `cosa${i}`, campos: Array.from({ length: 12 }, (_, k) => `campo_${i}_${k}`) }))
colecciones[40] = { coleccion: 'desgloseferia', campos: ['franchiseLocation', 'denominaciones', 'dolares', 'totalMxn'] }
const respuestas = {
  '/indice': { colecciones, consultas: [{ url: '/api/lectura/logticket', que: 'Tickets impresos' }], escritura: [{ url: '/api/lectura/liquidacion' }] },
  '/franchiselocation': { items: [{ name: 'Hidalgo', _id: 's1' }] },
  '/desgloseferia': { items: [{ franchiseLocation: 's1', denominaciones: { m1: 3, b20: 2 } }, { franchiseLocation: 's2', denominaciones: { m1: 9 } }], nextAfter: 'x9' },
}
const fetchImpl = async (u) => {
  const r = respuestas[new URL(u).pathname.replace(/^\/api\/(lectura|v1)/, '')]
  return new Response(JSON.stringify(r || { error: 'no' }), { status: r ? 200 : 404 })
}

test('punto de venta: conoce todas las colecciones y busca en las respuestas largas', async () => {
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'jefa', nombre: 'Jefa', clave: crypto.randomBytes(9).toString('hex'), rol: 'admin' })
  const u = db.prepare('SELECT * FROM usuarios').get()
  const con = crearConectores({ db, ajustes, fetchImpl })
  crearPuntoVenta({ db, conectores: con })
  con.guardar({ ...PUNTO_VENTA, credencial: 'x'.repeat(20) })
  await con.listas(u)
  const texto = con.textoPara(u)
  for (const x of ['cosa65', 'desgloseferia', '/logticket', 'Hidalgo = s1', 'b20', 'no compartas teléfonos']) assert.ok(texto.includes(x), x)
  assert.ok(!texto.includes('/liquidacion'), 'lo de escribir no se ofrece')
  const pedir = (ruta, buscar) => con.consultar(u, { conector: 'Punto de venta', ruta, buscar })
  assert.match(await pedir('/indice'), /recortado/)
  const r = await pedir('/indice', 'feria')
  assert.match(r, /1 de 68 registros[\s\S]*desgloseferia[\s\S]*denominaciones/)
  assert.doesNotMatch(r, /recortado|cosa1"/)
  assert.match(await pedir('/desgloseferia', 's1'), /Con «s1»: 1 de 2 registros de esta página\. Hay más páginas: after=x9\n.*"m1":3/)
  assert.match(await pedir('/desgloseferia', 'zz'), /0 de 2/)
  await assert.rejects(con.consultar(u, { conector: 'Punto de venta', metodo: 'POST', ruta: '/liquidacion' }), /solo lectura/)
  for (const t of ['cuánto tiene de feria Hidalgo', 'cuántas monedas de 5 hay en Colinas', 'dime los billetes de 20 de Ixtlán']) assert.ok(PREGUNTA_DE_VENTAS(t) && HABLA_DE_VENTAS.test(t), t)
})

test('bots y GestorPro: cada quien lee lo que le dieron, y un administrador conecta GestorPro con su llave', async (t) => {
  const db = abrirBase(':memory:')
  const clave = crypto.randomBytes(9).toString('hex')
  for (const [usuario, rol] of [['jefa', 'admin'], ['mayra', 'miembro']]) crearUsuario(db, { usuario, nombre: usuario, clave, rol })
  const de = (u) => db.prepare('SELECT * FROM usuarios WHERE usuario = ?').get(u)
  const { token } = crearLlaveBots(db, { nombre: 'PC bots', usuarioId: de('jefa').id })
  syncBots(db, pcDeToken(db, token), { cuentas: [{ nombre: 'juliana', nombre_fb: 'Juliana V', estado: 'ok' }] })
  db.prepare("INSERT INTO bots_mensajes (pc, cuenta, conv_id, autor, texto, direccion, ts, hash) VALUES ('PC bots', 'juliana', 'c1', 'Pedro', 'quiero el moto g', 'in', ?, 'k1')").run(new Date().toISOString())

  const h = HERRAMIENTAS.find((x) => x.nombre === 'bots_consultar')
  assert.ok(!h.peligro && !h.construye, 'solo lee')
  const nombres = (x) => herramientasPara({}, ['bots'], x).map((y) => y.nombre)
  assert.deepEqual([nombres({ bots: true }), nombres({})], [['bots_consultar'], []])
  const ctx = { db, usuario: de('mayra') }
  assert.match(await h.ejecutar({ pregunta: 'cómo va juliana' }, ctx), /Resumen de 7 días[\s\S]*Juliana V/)
  assert.doesNotMatch(await h.ejecutar({ pregunta: 'x' }, ctx), /"gasto"/)
  assert.match(await h.ejecutar({ pregunta: 'x', buscar: 'moto' }, ctx), /1 chats:\n- juliana · Pedro[\s\S]*PLÁTICA de Pedro con juliana:\n.*Pedro: quiero el moto g/)
  assert.match(await h.ejecutar({ pregunta: 'x', buscar: 'zzz' }, ctx), /Ningún chat con «zzz»/)

  const vueltas = []
  const obrero = { nombre: 'x', modelo: 'x', chat: async (o) => (vueltas.push(o), { texto: /Clasifica la petici/.test(o.system) ? '{"ruta":"herramientas","grupos":[],"skills":[]}' : 'Listo.', llamadas: [], uso: { entrada: 0, salida: 0, cache_lectura: 0, cache_escritura: 0 }, modelo: 'x', fin: 'stop' }) }
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'todo157-'))
  const { servidor, orquestador, conectores } = armar({ puerto: 0, host: '127.0.0.1', datos, modo: 'auto', ahorro: true, carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }, { db, cabeza: obrero, obrero })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  t.after(() => servidor.close())
  const base = `http://127.0.0.1:${servidor.address().port}`
  const cookie = (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'x-mesa': '1' }, body: JSON.stringify({ usuario: 'jefa', clave }) })).headers.get('set-cookie').split(';')[0]
  const pedir = async (m, r, cuerpo) => (await fetch(base + r, { method: m, headers: { cookie, 'x-mesa': '1', 'content-type': 'application/json' }, ...(cuerpo && { body: JSON.stringify(cuerpo) }) })).json()
  assert.equal((await pedir('GET', '/api/admin/gestorpro')).conectado, false)
  assert.equal((await pedir('GET', '/api/admin/punto-venta')).conectado, false)
  conectores.guardar({ ...GESTORPRO, credencial: 'y'.repeat(20) })
  assert.equal((await pedir('GET', '/api/admin/gestorpro')).conectado, true)
  await pedir('POST', '/api/admin/gestorpro/persona', { usuario_id: de('mayra').id, dar: true })
  assert.deepEqual(conectores.de(de('mayra')).map((c) => [c.nombre, c.escritura]), [['GestorPro', 0]])
  const preguntar = async (texto) => {
    const conv = Number(db.prepare('INSERT INTO conversaciones (usuario_id, titulo) VALUES (?, ?)').run(de('mayra').id, 'x').lastInsertRowid)
    await orquestador.preguntar({ usuario: de('mayra'), conversacionId: conv, texto })
    return (vueltas.at(-1).herramientas || []).map((x) => x.nombre)
  }
  assert.ok((await preguntar('quién está en turno hoy en Colinas')).includes('api_consultar'))
})

test('la pantalla de Puestos trae las dos apps', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
  assert.match(app, /tarjetaApp\('punto-venta'/)
  assert.match(app, /tarjetaApp\('gestorpro'/)
})
