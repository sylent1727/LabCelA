// 1.52: la pestaña WhatsApp se ve y se usa como WhatsApp; las ventanas aparte no siguen la plática de la original.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { diaWa, filasWa, globosWa, inicialesWa, juntarChats, unirMensajes } from '../public/whatsapp-vista.js'
import { crearUsuario } from '../src/auth.js'
import { armar } from '../src/iniciar.js'
import { abrirBase } from '../src/db.js'
import { crearGestorNavegador } from '../src/navegador.js'
import { HERRAMIENTAS } from '../src/herramientas.js'
import { crearAjustes } from '../src/ajustes.js'
import { crearGestor } from '../src/gestor.js'
import { crearProveedores } from '../src/proveedores.js'
import { crearWhatsApp, juntarTramo } from '../src/whatsapp.js'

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

test('juntar pedazos de una plática en su orden', () => {
  const l = (t) => [...t].map((clave) => ({ clave }))
  const j = (a, b) => juntarTramo(l(a), l(b)).map((x) => x.clave).join('')
  assert.deepEqual([j('defg', 'abcd'), j('ab', 'bcd'), j('ae', 'abcde'), j('de', 'ab'), j('', 'abb'), j('abc', '')], ['abcdefg', 'abcd', 'abcde', 'abde', 'ab', 'abc'])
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
  assert.match(html, /mensaje de voz/)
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
  assert.deepEqual(v.mensajes.map((x) => x.tipo), ['', '', '', 'foto', 'foto', 'audio', '', 'aviso', '', ''])
  assert.deepEqual(v.mensajes.filter((x) => x.mio).length, 2)
  assert.equal(v.mensajes.at(-2).texto, 'Listo💞', 'con sus emojis')
  assert.match(v.mensajes[3].foto.datos, /^data:image\/jpeg;base64,/)
  const otra = await wa.ver(id, 'Avisos Redes', { abierto: true, tengo: v.mensajes.filter((x) => x.foto).map((x) => x.foto.clave) })
  assert.ok(otra.mensajes.every((x) => !x.foto?.datos), 'las fotos que ya tiene la pantalla no se repiten')
  const mas = await wa.ver(id, 'Avisos Redes', { antes: true, abierto: true })
  assert.equal(mas.mensajes.filter((x) => /de antes/.test(x.texto)).length, 12)
  assert.match((await wa.ver(id, 'Gerencia', { abierto: true })).mensajes[0].texto, /^Gerencia/, 'desde 1.54 cada quien ve el suyo: el servidor se turna')
  const h = (n) => HERRAMIENTAS.find((x) => x.nombre === n)
  const ctx = { whatsapp: { ...wa, permitidoLeer: () => ({ id }) }, usuario: {} }
  assert.match(await h('whatsapp_chats').ejecutar({ puesto: 'Supervision', buscar: 'horas extras' }, ctx), /^Horas Extras labcel/)
  const dos = await h('whatsapp_leer').ejecutar({ puesto: 'Supervision', chat: 'Horas Extras labcel', tipo: 'grupo', dias: 2 }, ctx)
  assert.match(dos, /^Chat «Horas Extras labcel»\. 6 mensajes/)
  assert.doesNotMatch(dos, /de antes/, 'solo los días pedidos')
  // Una plática larga (1.53.1): empieza en lo último aunque el chat se haya quedado arriba, y sube sin saltarse nada.
  const largo = await wa.leerDesde(id, 'Bodega', 9, 'grupo')
  const numeros = largo.mensajes.map((x) => Number(/reporte (\d+)/.exec(x)[1]))
  assert.deepEqual([numeros.at(-1), largo.completo, largo.hueco], [150, true, false])
  assert.deepEqual(numeros, Array.from({ length: numeros.length }, (_, i) => 151 - numeros.length + i))
  assert.ok(numeros.length >= 90, `${numeros.length} mensajes`)
  const cerca = await wa.ver(id, 'Bodega')
  assert.equal(cerca.mensajes.at(-1).texto, 'reporte 150')
  const arriba = (await wa.ver(id, 'Bodega', { abierto: true, antes: true, primero: cerca.mensajes[0].id })).mensajes.map((x) => Number(x.texto.slice(8)))
  assert.ok(arriba[0] < Number(cerca.mensajes[0].texto.slice(8)) && arriba.at(-1) >= Number(cerca.mensajes[0].texto.slice(8)), 'se tocan con lo que ya se tenía')
  assert.deepEqual(arriba, Array.from({ length: arriba.length }, (_, i) => arriba[0] + i), 'tampoco al pedir los anteriores')
  assert.ok(arriba.length > cerca.mensajes.length + 14)
  assert.equal((await wa.ver(id, 'Bodega', { abierto: true })).mensajes.at(-1).texto, 'reporte 150', 'regresa a lo más reciente')
  assert.match((await wa.ver(id, '+52 1 000 000 0001')).mensajes[0].texto, /^\+52 1 000 000 0001/, 'un chat sin nombre, solo con número')
})

test('el gestor que enseña modelos pero pide llave: contesta Codex, aunque se esté reiniciando, y no se insiste', async () => {
  const db = abrirBase(':memory:')
  const ajustes = crearAjustes(db)
  let intentos = 0
  const f = async (u) => u.endsWith('/salud') ? Response.json({ gestor: '2.21' }) : u.endsWith('/models') ? Response.json({ data: [{ id: 'claude-api-1/claude-sonnet-5-5' }] }) : (intentos++, Response.json({ error: { type: 'llave', message: 'falta la llave del proyecto' } }, { status: 401 }))
  const gestor = crearGestor({ url: 'http://127.0.0.1:8777', fetch: f })
  await gestor.refrescar()
  const dueno = crearUsuario(db, { usuario: 'jefe', nombre: 'jefe', clave: 'clave-jefe-12', rol: 'admin' })
  db.prepare("INSERT INTO agentes_ventanas (nombre, token_hash, usuario_id) VALUES ('mesa', 'x', ?)").run(Number(dueno.id ?? dueno))
  let vivos = []
  const ventanas = { agentesConCodex: () => vivos, pedirAgente: async () => ({ texto: '{"texto":"desde Codex","llamadas":[]}' }) }
  const p = crearProveedores({ ajustes, db, ventanas, gestor, esperaAgente: 1500 })
  const pregunta = { system: 'Sistema', mensajes: [{ rol: 'user', texto: 'hola' }] }
  setTimeout(() => { vivos = ['mesa'] }, 600)
  assert.equal((await p.obrero.chat(pregunta)).texto, 'desde Codex')
  await gestor.refrescar()
  assert.deepEqual([gestor.estado().error, gestor.fuentes()], ['llave', []])
  assert.equal((await p.obrero.chat(pregunta)).texto, 'desde Codex')
  assert.equal(intentos, 1)
  vivos = []
  await assert.rejects(p.obrero.chat(pregunta), /Intenta en unos 3 minutos/, 'nunca «falta la llave del proyecto»')
})

test('horas extras: la IA recibe el grupo correcto antes de empezar y lee todos los días pedidos', async (t) => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-152h-'))
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'jefe', nombre: 'jefe', clave: 'clave-jefe-12', rol: 'admin' })
  const id = Number(db.prepare("INSERT INTO puestos (nombre, whatsapp) VALUES ('Supervision', 1)").run().lastInsertRowid)
  const real = crearWhatsApp({ db, navegador: {} })
  const pedidos = []
  const wa = { ...real, buscar: async (x, q) => (pedidos.push(['buscar', x, q]), [{ nombre: 'Horas extras LabCel' }]), leerDesde: async (...a) => (pedidos.push(['leer', ...a]), { mensajes: ['[9:00, 20/12/2026] Caro: 2 horas'], completo: true, desde: 0 }) }
  const sistemas = []
  const uso = { entrada: 0, salida: 0, cache_lectura: 0, cache_escritura: 0 }
  const falso = { nombre: 'x', modelo: 'x', chat: async (p) => {
    if (p.system.startsWith('Clasifica')) return { texto: '{"ruta":"herramientas","grupos":["conocimiento"],"skills":[]}', llamadas: [], uso, modelo: 'x' }
    sistemas.push(p.system)
    return sistemas.length === 1 ? { texto: '', llamadas: [{ id: '1', nombre: 'whatsapp_leer', args: { puesto: 'Supervision', chat: 'Horas extras LabCel', tipo: 'grupo', dias: 14 } }], uso, modelo: 'x' } : { texto: 'Reportó 2 horas.', llamadas: [], uso, modelo: 'x' }
  } }
  const { servidor } = armar({ puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }, { db, cabeza: falso, obrero: falso, navegador: { cerrar: async () => {} }, whatsapp: wa })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  t.after(() => { servidor.closeAllConnections(); servidor.close() })
  const url = `http://127.0.0.1:${servidor.address().port}`
  const pedir = (ruta, cuerpo, cookie) => fetch(url + ruta, { method: 'POST', headers: { 'x-mesa': '1', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(cuerpo) })
  const cookie = (await pedir('/api/login', { usuario: 'jefe', clave: 'clave-jefe-12' })).headers.get('set-cookie').split(';')[0]
  const conv = (await (await pedir('/api/conversaciones', {}, cookie)).json()).id
  const r = await (await pedir(`/api/conversaciones/${conv}/preguntar`, { texto: 'cuantas horas extras ha reportado carolina en las ultimas 2 semanas' }, cookie)).text()
  assert.match(sistemas[0], /CHATS DE WHATSAPP SOBRE «horas extra»: «Horas extras LabCel» \(puesto: Supervision\)/)
  assert.deepEqual(pedidos, [['buscar', id, 'horas extra'], ['leer', id, 'Horas extras LabCel', 14, 'grupo']])
  assert.match(r, /Reportó 2 horas/)
})
