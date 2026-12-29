// 1.52: la pestaña WhatsApp se ve y se usa como WhatsApp; las ventanas aparte no siguen la plática de la original.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { diaWa, filasWa, globosWa, inicialesWa, juntarChats, unirMensajes } from '../public/whatsapp-vista.js'
import { abrirBase } from '../src/db.js'
import { crearGestorNavegador } from '../src/navegador.js'
import { crearWhatsApp } from '../src/whatsapp.js'

const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const m = (id, x = {}) => ({ id, hora: '9:00', fecha: '1/1/2020', autor: 'Pedro', texto: id, tipo: '', mio: false, foto: null, ...x })

test('juntar lo que llega con lo que ya se veía', () => {
  const ids = (l) => l.map((x) => x.id).join('')
  const l = (t) => [...t].map((x) => m(x))
  assert.equal(ids(unirMensajes([], l('abc'))), 'abc')
  assert.equal(ids(unirMensajes(l('abc'), l('bcd'))), 'abcd', 'llegó uno nuevo')
  assert.equal(ids(unirMensajes(l('cde'), l('abcd'))), 'abcde', 'los de antes, sin perder el último')
  assert.equal(ids(unirMensajes(l('abc'), l('xyz'))), 'xyz', 'sin nada en común no se inventa el orden')
  assert.equal(ids(unirMensajes(l('abc'), [])), 'abc')
})

test('lo que ya se trajo de la lista no se pierde al refrescarla', () => {
  const l = (t) => [...t].map((nombre) => ({ nombre }))
  assert.equal(juntarChats(l('cab'), l('abcde')).map((x) => x.nombre).join(''), 'cabde')
})

test('los globos: días, autor una vez, fotos, ligas y nada de HTML ajeno', () => {
  const fotos = new Map([['f1', 'data:image/jpeg;base64,AA']])
  const html = globosWa([m('uno'), m('dos'), m('<img src=x onerror=alert(1)>', { autor: '<b>Ana</b>' }), m('ve https://ejemplo.com/a?b=1.', { mio: true }), m('foto', { tipo: 'foto', texto: '', foto: { clave: 'f1' } }), m('v', { tipo: 'audio', texto: '' }), m('a', { tipo: 'aviso', texto: 'Ana salió' })], { esc, fotos, grupo: true })
  assert.equal(html.match(/<strong/g).length, 3, 'el nombre solo cuando cambia quien escribe')
  assert.equal(html.match(/1\/1\/2020/g).length, 1)
  assert.doesNotMatch(html, /<img src=x|<b>Ana/)
  assert.match(html, /<a href="https:\/\/ejemplo\.com\/a\?b=1" [^>]*rel="noopener noreferrer">/)
  assert.match(html, /wa-globo mio nuevo/)
  assert.match(html, /<img src="data:image\/jpeg;base64,AA" alt="Foto">/)
  assert.match(html, /Mensaje de voz/)
  assert.match(html, /<div class="wa-dia">Ana salió<\/div>/)
  assert.doesNotMatch(globosWa([m('uno')], { esc, fotos, grupo: false }), /<strong/, 'con una sola persona no se repite su nombre')
  const hoy = new Date(2026, 0, 1)
  assert.deepEqual(['1/1/2026', '31/12/2025', '30/12/2025'].map((f) => diaWa(f, hoy)), ['Hoy', 'Ayer', '30/12/2025'])
  assert.deepEqual([inicialesWa('Horas Extras'), inicialesWa('+52 1 867 000 0012'), inicialesWa('')], ['HE', '12', '#'])
  assert.match(filasWa([{ nombre: '"><script>', hora: '', ultimo: '', noLeidos: 2 }], null, esc), /2 sin leer/)
  assert.doesNotMatch(filasWa([{ nombre: '"><script>', hora: '', ultimo: '', noLeidos: 0 }], null, esc), /<script>/)
})

test('en una ventana aparte no se ofrece seguir la plática de la otra', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
  assert.match(app, /\$\{cerrable \? '' : '<button type="button" data-vt-abrir-claude>/)
})

test('con navegador real: lista, buscador, plática con fotos, anteriores y el chat que ya no está abierto', { skip: process.env.MESA_PRUEBA_NAVEGADOR !== '1' }, async (t) => {
  const html = fs.readFileSync(new URL('./whatsapp-falso.html', import.meta.url))
  const pagina = http.createServer((req, res) => (res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }), res.end(html)))
  await new Promise((r) => pagina.listen(0, '127.0.0.1', r))
  const db = abrirBase(':memory:')
  const id = Number(db.prepare("INSERT INTO puestos (nombre, whatsapp) VALUES ('Supervision', 1)").run().lastInsertRowid)
  const nav = crearGestorNavegador({ carpetaDatos: fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-152n-')), canal: 'msedge', sinVentana: true })
  t.after(async () => { await nav.cerrarTodo?.(); pagina.closeAllConnections(); pagina.close() })
  const wa = crearWhatsApp({ db, navegador: nav, url: `http://127.0.0.1:${pagina.address().port}/` })
  const lista = await wa.chats(id)
  assert.deepEqual(lista.slice(0, 4).map((c) => [c.nombre, c.ultimo, c.noLeidos]), [['+52 1 000 000 0001', 'Sticker', 0], ['Avisos Redes', 'Pedro: Listo', 41], ['Supervisión CCF', 'Laura: Se cayó el internet', 0], ['Gerencia', 'Revisar inventario el lunes', 3]], 'en el orden de la pantalla')
  assert.deepEqual((await wa.buscar(id, 'horas')).map((c) => c.nombre), ['Horas Extras labcel'], 'uno que no estaba a la vista')
  assert.equal((await wa.chats(id)).length, lista.length, 'el buscador queda limpio')
  const algunos = await wa.masChats(id, 30)
  assert.ok(algunos.chats.length >= 30 && algunos.chats.length < 60 && !algunos.fin, `${algunos.chats.length} chats`)
  const todos = await wa.masChats(id, 400)
  assert.deepEqual([todos.chats.length, todos.fin, todos.chats.at(-2).nombre], [96, true, 'Horas Extras labcel'], 'baja hasta el último, sin repetir ni saltarse')
  assert.equal(todos.chats[50].nombre, 'Sucursal 47')
  assert.equal((await wa.chats(id))[0].nombre, '+52 1 000 000 0001', 'la lista se queda arriba')

  const v = await wa.ver(id, 'Avisos Redes')
  assert.equal(v.grupo, true)
  assert.deepEqual(v.mensajes.map((x) => x.tipo), ['', '', '', 'foto', 'foto', 'audio', '', 'aviso', ''])
  assert.deepEqual(v.mensajes.filter((x) => x.mio).length, 2)
  assert.equal(v.mensajes.at(-1).texto, 'Listo💞', 'con sus emojis')
  assert.match(v.mensajes[3].foto.datos, /^data:image\/jpeg;base64,/)
  const otra = await wa.ver(id, 'Avisos Redes', { abierto: true, tengo: v.mensajes.filter((x) => x.foto).map((x) => x.foto.clave) })
  assert.ok(otra.mensajes.every((x) => !x.foto?.datos), 'las fotos que ya tiene la pantalla no se repiten')
  const mas = await wa.ver(id, 'Avisos Redes', { antes: true, abierto: true })
  assert.equal(mas.mensajes.filter((x) => /de antes/.test(x.texto)).length, 12)
  assert.equal(await wa.ver(id, 'Gerencia', { abierto: true }), null, 'mirar no cambia el chat que alguien más abrió')
  assert.match((await wa.ver(id, '+52 1 000 000 0001')).mensajes[0].texto, /^\+52 1 000 000 0001/, 'un chat sin nombre, solo con número')
})
