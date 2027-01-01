// Mensajes anteriores rápidos, en orden y sin repetir fotos, aunque WhatsApp solo tenga cargado un pedazo (1.59.1).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { anteponer, juntarTramo, pedazos, pegar, seTocan, sinSueltas, unirMensajes } from '../public/juntar.js'
import { globosWa } from '../public/whatsapp-vista.js'
import { abrirBase } from '../src/db.js'
import { crearGestorNavegador } from '../src/navegador.js'
import { crearWhatsApp } from '../src/whatsapp.js'

const temporal = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wa1591-'))
const REAL = { skip: process.env.MESA_PRUEBA_NAVEGADOR !== '1' }
const m = (id, hora, x = {}) => ({ id, hora, fecha: '31/12/2026', autor: 'Ana', mio: false, tipo: '', texto: id, ...x })
const foto = (id, x) => m(id, '7:03 p.m.', { tipo: 'foto', texto: '', ...x })
const todosDe = (desde) => Array.from({ length: 162 - desde }, (_, i) => desde + i).filter((i) => i % 40 !== 20 && (i % 40 < 34 || i % 40 > 37)) // los que llevan texto
const ids = (l) => l.map((x) => x.id).join(' ')

test('las fotos que primero salen sueltas no se repiten cuando WhatsApp las junta', () => {
  const grupo = foto('album-A1-A4-4', { album: [{}, {}, {}, {}], total: 4 })
  const sueltas = [foto('A2'), foto('A3'), foto('A4')]
  const [antes, t] = [m('x', '7:00 p.m.'), m('t', '7:04 p.m.')]
  assert.equal(ids(anteponer([...sueltas, t], [antes, grupo, t])), 'x album-A1-A4-4 t')
  assert.equal(ids(unirMensajes([antes, grupo, t], [...sueltas, t, m('u', '7:05 p.m.')])), 'x album-A1-A4-4 t u', 'al releer lo de abajo tampoco')
  // Otra foto del mismo minuto que no es del grupo se queda.
  assert.equal(ids(sinSueltas([grupo, foto('B1'), t])), 'album-A1-A4-4 B1 t')
  // Borraron una: la primera y la última ya vienen sueltas, y el grupo es el que sobra.
  assert.equal(ids(sinSueltas([grupo, foto('A1'), foto('A4')], new Set(['A1', 'A4']))), 'A1 A4')
})

test('con un hueco en medio, cada mensaje va a su hora', () => {
  const abajo = [m('e', '6:40 p.m.'), m('f', '7:03 p.m.'), m('g', '7:04 p.m.')]
  const tramo = [m('a', '9:00 a.m.'), m('b', '9:05 a.m.', { junto: true }), m('g', '7:04 p.m.', { junto: false })]
  assert.equal(ids(juntarTramo(abajo, tramo)), 'a b e f g')
  assert.equal(ids(juntarTramo(juntarTramo(abajo, tramo), [m('c', '10:00 a.m.'), { id: 'e', ya: true, fecha: '', hora: '6:40 p.m.' }])), 'a b c e f g')
  assert.equal(juntarTramo(abajo, [{ id: 'f', ya: true, fecha: '', hora: '' }]).find((x) => x.id === 'f').texto, 'f', 'lo que no se releyó no se borra')
})

test('se ve como en WhatsApp: hora sobre la foto, PDF con su hoja y mensaje de voz', () => {
  const pinta = (x) => globosWa([x], { esc: String, fotos: new Map([['k', 'blob:1']]), grupo: true })
  assert.match(pinta(foto('p', { foto: { clave: 'k', ancho: 660, alto: 1000 } })), /sobre con-foto.*width:224px;aspect-ratio:660\/1000/)
  assert.doesNotMatch(pinta(foto('p', { texto: 'hola', foto: { clave: 'k' } })), / sobre/)
  assert.match(pinta(m('d', '7:03 p.m.', { tipo: 'archivo', texto: 'Contrato.pdf', archivo: 'Contrato.pdf', peso: '2 páginas•PDF•23 kB', foto: { clave: 'k' } })), /con-vista.*blob:1.*wa-sello.*PDF.*2 páginas • PDF • 23 kB/)
  assert.match(pinta(m('v', '7:03 p.m.', { tipo: 'audio', texto: '', dura: '1:04' })), /Reproducir el mensaje de voz de 1:04.*wa-onda/)
  assert.match(pinta(m('z', '7:03 p.m.')), /wa-dia fecha/)
})

test('solo se agrega lo que va de corrido con lo que ya se tiene', () => {
  const m = (id, junto = true) => ({ id, junto, tipo: '', hora: '', fecha: '' })
  const aviso = (junto) => ({ id: '|Hoy>x', junto, tipo: 'aviso', texto: 'Hoy', hora: '', fecha: '' })
  const tengo = [m('f'), m('g')]
  const lectura = [m('a', false), m('b'), m('f', false), m('g')]
  assert.deepEqual(pedazos(lectura).map(ids), ['a b', 'f g'])
  assert.equal(ids(pegar(tengo, lectura)), 'f g', 'a y b esperan: falta lo de en medio')
  assert.equal(ids(pegar(tengo, [m('b', false), m('c'), m('d', false), m('e'), m('f')])), 'd e f g')
  assert.equal(ids(pegar(pegar(tengo, [m('b', false), m('c'), m('d'), m('e'), m('f')]), lectura)), 'a b c d e f g')
  assert.equal(seTocan([aviso()], [aviso()]), false, 'un aviso se repite: no une nada')
})

// «brinca»: al traer más, WhatsApp se queda hasta arriba y lo de en medio no se dibuja.
for (const version of ['largo', 'largo&brinca']) test(`con navegador real (${version}): al deslizar, lo anterior ya está, en orden, sin huecos y sin repetir`, REAL, async (t) => {
  const html = fs.readFileSync(new URL('./whatsapp-falso.html', import.meta.url))
  const pagina = http.createServer((q, r) => (r.writeHead(200, { 'content-type': 'text/html' }), r.end(html)))
  await new Promise((r) => pagina.listen(0, '127.0.0.1', r))
  const db = abrirBase(':memory:')
  const id = Number(db.prepare("INSERT INTO puestos (nombre, whatsapp) VALUES ('Supervision', 1)").run().lastInsertRowid)
  const nav = crearGestorNavegador({ carpetaDatos: temporal(), canal: 'msedge', sinVentana: true })
  t.after(async () => (await nav.cerrarTodo?.(), pagina.close()))
  const wa = crearWhatsApp({ db, navegador: nav, url: `http://127.0.0.1:${pagina.address().port}/?${version}`, carpetaMedios: temporal(), traerUrl: async () => new Response(''), adelantar: true, esperaAdelanto: 600000 })
  await wa.chats(id, 5)
  const p = await nav.pagina({ id: `puesto-${id}`, usuario: `puesto-${id}` })
  let l = (await wa.ver(id, 'Ventas')).mensajes
  assert.equal(l.at(-1).texto, 'venta 160')
  let [tope, pedidos, lentos] = [false, 0, 0]
  await new Promise((r) => setTimeout(r, 2500)) // alguien lee lo de abajo antes de subir
  while (!tope && pedidos++ < 25) {
    const t0 = Date.now()
    const r = await wa.ver(id, 'Ventas', { abierto: true, antes: true, primeros: l.slice(0, 8).map((x) => x.id) })
    if (Date.now() - t0 > 1500) lentos++
    l = anteponer(l, r.mensajes)
    tope = r.tope
    await new Promise((r) => setTimeout(r, 400))
  }
  assert.equal(tope, true)
  const numero = (x) => Number((/venta (\d+)/.exec(x.texto) || /-v(\d+)(-4)?$/.exec(x.id))[1])
  const n = l.filter((x) => x.tipo !== 'aviso').map(numero)
  assert.deepEqual(n, [...n].sort((a, b) => a - b), 'en orden')
  assert.equal(new Set(n).size, n.length, 'sin repetir')
  assert.equal(l.filter((x) => x.album).length, 4)
  assert.equal(l.filter((x) => x.tipo === 'foto' && !x.album).length, 0, 'ninguna suelta')
  assert.equal(n.length, 160 - 4 * 3, `completa: del ${n[0]} al ${n.at(-1)}, brincos ${n.filter((x, i) => i && x - n[i - 1] > 4)}`)
  assert.ok(l.filter((x) => x.hora).every((x) => x.fecha), 'todos dicen de qué día son')
  assert.ok(lentos <= 2, `esperó ${lentos} veces`)
  assert.ok((await p.evaluate(() => window.subidas)) <= 16, 'no vuelve a subir desde abajo cada vez')
  // Llega uno nuevo mientras la página está arriba: se nota por la lista y sale al final.
  const f = await wa.cambios(id, '', { chat: 'Ventas', maxMs: 600 })
  await p.evaluate(() => { todosLargo.push({ i: 'v161', a: 'Vendedor 1', d: 0, h: '11:40 a.m.', t: 'venta 161' }); chats.find((x) => x[0] === 'Ventas')[2] = 'Vendedor 1: venta 161'; pintarLista() })
  await wa.cambios(id, f, { chat: 'Ventas', maxMs: 4000 })
  const r = (await wa.ver(id, 'Ventas', { abierto: true })).mensajes
  assert.equal(r.at(-1).texto, 'venta 161')
  // La IA tampoco se salta nada al leer varios días.
  const dias = (await wa.leerDesde(id, 'Ventas', 3, 'grupo'))
  const textos = dias.mensajes.map((x) => Number(/venta (\d+)/.exec(x)[1]))
  const con = todosDe(textos[0])
  assert.deepEqual(textos, con)
  assert.ok(textos.length > 60 && !dias.hueco)
  assert.ok(unirMensajes(l, r).length === l.length + 1)
})
