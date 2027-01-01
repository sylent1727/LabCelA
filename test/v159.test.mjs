// Fotos que llegan juntas, lo más nuevo al abrir, días anteriores en orden, eliminar y reenviar (1.59).
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { globosWa, unirMensajes } from '../public/whatsapp-vista.js'
import { crearUsuario } from '../src/auth.js'
import { abrirBase } from '../src/db.js'
import { armar } from '../src/iniciar.js'
import { crearGestorNavegador } from '../src/navegador.js'
import { AYUDAS } from '../src/whatsapp-pagina.js'
import { crearWhatsApp, juntarTramo } from '../src/whatsapp.js'

const temporal = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wa159-'))
const REAL = { skip: process.env.MESA_PRUEBA_NAVEGADOR !== '1' }

test('los avisos repetidos ya no cambian de lugar los mensajes de otros días', () => {
  globalThis.window = {}
  AYUDAS()
  const { conDias } = globalThis.window.__labcel
  delete globalThis.window
  const hoy = new Date(2026, 11, 31, 18)
  const av = (texto) => ({ id: `|||aviso|${texto}`, hora: '', fecha: '', tipo: 'aviso', texto })
  const m = (id, hora, fecha = '', tipo = '') => ({ id, hora, fecha, tipo, texto: id })
  const abajo = conDias([m('a', '9:00 a.m.', '', 'foto'), m('b', '9:05 a.m.', '30/12/2026'), av('Hoy'), m('c', '8:00 a.m.', '', 'foto'), av('Laura salió'), m('d', '1:00 p.m.', '31/12/2026')], hoy)
  assert.deepEqual(abajo.map((x) => [x.texto, x.fecha]), [['a', '30/12/2026'], ['b', '30/12/2026'], ['c', '31/12/2026'], ['Laura salió', ''], ['d', '31/12/2026']])
  // Lo último antes de un letrero es de otro día: no se le pone el de abajo.
  assert.equal(conDias([m('x', '9:00 a.m.', '', 'foto'), av('Hoy'), m('y', '10:00 a.m.')], hoy)[0].fecha, '')
  assert.equal(conDias([av('martes'), m('x', '9:00 a.m.')], hoy)[0].fecha, '29/12/2026')

  // El mismo aviso salió también hace un mes: lo viejo va arriba, no abajo.
  const arriba = conDias([m('v1', '9:00 a.m.', '1/11/2026'), av('Laura salió'), m('v2', '9:01 a.m.', '1/11/2026'), ...abajo.map((x) => ({ ...x, id: x.id.split('>')[0] }))], hoy)
  const clave = (l) => l.map((x) => ({ ...x, clave: x.id }))
  const orden = ['v1', 'Laura salió', 'v2', 'a', 'b', 'c', 'Laura salió', 'd']
  assert.deepEqual(juntarTramo(clave(abajo), clave(arriba)).map((x) => x.texto), orden)
  assert.deepEqual(unirMensajes(abajo, arriba).map((x) => x.texto), orden)
  assert.deepEqual(unirMensajes(arriba, abajo).map((x) => x.texto), orden, 'la siguiente lectura no borra lo que se trajo')
})

test('la pantalla enseña todas las fotos que llegaron juntas', () => {
  const m = { id: 'x1', hora: '12:33 p.m.', fecha: '31/12/2026', autor: 'Tepic', tipo: 'foto', total: 6, album: [1, 2, 3, 4].map((i) => ({ tipo: 'foto', foto: { clave: `k${i}` } })) }
  const html = globosWa([m], { esc: String, fotos: new Map([1, 2, 3, 4].map((i) => [`k${i}`, `data:${i}`])), grupo: true })
  assert.equal(html.match(/data-n="/g).length, 4)
  assert.match(html, /<b>\+2<\/b>/)
  assert.match(html, /la foto 4 de 6/)
  assert.match(html, /data-mas="x1"/)
})

test('eliminar y reenviar: solo quien tiene ese WhatsApp, con lo que pidió, y queda en la bitácora', async (t) => {
  const db = abrirBase(':memory:')
  const clave = crypto.randomBytes(9).toString('hex')
  for (const usuario of ['ana', 'otro']) crearUsuario(db, { usuario, nombre: usuario, clave, rol: 'miembro' })
  const pid = Number(db.prepare("INSERT INTO puestos (nombre, whatsapp) VALUES ('Sup', 1)").run().lastInsertRowid)
  db.prepare('INSERT INTO puesto_miembros (usuario_id, puesto_id) VALUES (?, ?)').run(db.prepare("SELECT id FROM usuarios WHERE usuario = 'ana'").get().id, pid)
  const nada = { chat: async () => ({}) }
  const { servidor, whatsapp } = armar({ puerto: 0, host: '127.0.0.1', datos: temporal(), modo: 'auto', ahorro: true, carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }, { db, cabeza: nada, obrero: nada, navegador: { paginaDe: async () => { throw new Error('sin navegador') }, cerrarTodo: async () => {} } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  t.after(() => servidor.close())
  const hechos = []
  whatsapp.eliminar = async (...a) => (hechos.push(a), { ok: true })
  whatsapp.editar = async (...a) => (hechos.push(a), { ok: true })
  whatsapp.reenviar = async (...a) => (hechos.push(a), { ok: true })
  const base = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (usuario) => (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'x-mesa': '1' }, body: JSON.stringify({ usuario, clave }) })).headers.get('set-cookie').split(';')[0]
  const [ana, otro] = [await entrar('ana'), await entrar('otro')]
  const pedir = async (cookie, que, cuerpo) => (await fetch(`${base}/api/whatsapp/${pid}/${que}`, { method: 'POST', headers: { cookie, 'x-mesa': '1', 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) })).status
  assert.ok((await pedir(otro, 'eliminar', { chat: 'A', mensaje: 'm1', todos: true })) >= 400)
  assert.ok((await pedir(otro, 'reenviar', { chat: 'A', mensaje: 'm1', a: ['B'] })) >= 400)
  assert.equal(await pedir(ana, 'eliminar', { chat: 'A', todos: true }), 400)
  assert.equal(await pedir(ana, 'reenviar', { chat: 'A', mensaje: 'm1', a: [] }), 400)
  assert.equal(await pedir(ana, 'reenviar', { chat: 'A', mensaje: 'm1', a: ['1', '2', '3', '4', '5', '6'] }), 400)
  assert.deepEqual(hechos, [])
  assert.equal(await pedir(ana, 'eliminar', { chat: 'A', mensaje: 'm1' }), 200)
  assert.equal(await pedir(ana, 'reenviar', { chat: 'A', mensaje: 'm1', a: ['B', 'B', 'C'] }), 200)
  assert.deepEqual(hechos, [[pid, 'A', 'm1', { todos: false, ensayo: false }], [pid, 'A', 'm1', ['B', 'C'], { ensayo: false }]], 'sin decirlo nunca es para todos')
  assert.equal(await pedir(ana, 'eliminar', { chat: 'A', mensaje: 'm1', todos: true, ensayo: true }), 200)
  assert.ok((await pedir(otro, 'editar', { chat: 'A', mensaje: 'm1', texto: 'x' })) >= 400)
  assert.equal(await pedir(ana, 'editar', { chat: 'A', mensaje: 'm1', texto: '  ' }), 400)
  assert.equal(await pedir(ana, 'editar', { chat: 'A', mensaje: 'm1', texto: 'ya bien' }), 200)
  const b = db.prepare("SELECT accion, detalle FROM bitacora WHERE accion IN ('whatsapp_eliminado', 'whatsapp_enviado') ORDER BY id").all()
  assert.deepEqual(b.map((x) => [x.accion, x.detalle]), [['whatsapp_eliminado', 'Sup → A: solo para mí'], ['whatsapp_enviado', 'Sup → B, C: (reenviado de A)'], ['whatsapp_enviado', 'Sup → A: (editó un mensaje) ya bien']])
})

for (const version of ['album', 'nuevo&album', 'nuevo'])
  test(`con navegador real (${version})`, REAL, async (t) => {
    const html = fs.readFileSync(new URL('./whatsapp-falso.html', import.meta.url))
    const pagina = http.createServer((q, r) => (r.writeHead(200, { 'content-type': 'text/html' }), r.end(html)))
    await new Promise((r) => pagina.listen(0, '127.0.0.1', r))
    const db = abrirBase(':memory:')
    const id = Number(db.prepare("INSERT INTO puestos (nombre, whatsapp) VALUES ('Supervision', 1)").run().lastInsertRowid)
    const nav = crearGestorNavegador({ carpetaDatos: temporal(), canal: 'msedge', sinVentana: true })
    t.after(async () => (await nav.cerrarTodo?.(), pagina.close()))
    const wa = crearWhatsApp({ db, navegador: nav, url: `http://127.0.0.1:${pagina.address().port}/?${version}`, carpetaMedios: temporal(), traerUrl: async () => new Response('') })
    await wa.chats(id, 5)
    const p = await nav.pagina({ id: `puesto-${id}`, usuario: `puesto-${id}` })
    if (!version.includes('album')) {
      // La ventana sale directo, sin pasar por «1 seleccionado».
      const l = (await wa.ver(id, 'Avisos Redes')).mensajes
      const mio = l.find((m) => m.mio)
      const ajeno = l.find((m) => !m.mio && m.texto && m.tipo === '')
      assert.equal((await wa.eliminar(id, 'Avisos Redes', mio.id, { todos: true, ensayo: true })).esta, true)
      assert.equal((await wa.reenviar(id, 'Avisos Redes', mio.id, ['Gerencia'], { ensayo: true })).esta, true)
      assert.deepEqual(await p.evaluate(() => [window.borrados, window.reenvios, document.querySelectorAll('[role=dialog]').length]), [[], [], 0])
      assert.equal((await wa.editar(id, 'Avisos Redes', mio.id, 'x', { ensayo: true })).esta, true)
      assert.equal(await p.locator('[role=dialog]').count(), 0)
      await wa.editar(id, 'Avisos Redes', mio.id, 'Sí, llegó\nincompleto')
      assert.deepEqual(await p.evaluate(() => window.editados), ['Sí, llegó\nincompleto'])
      assert.equal((await wa.ver(id, 'Avisos Redes', { abierto: true })).mensajes.find((m) => m.id === mio.id).texto, 'Sí, llegó\nincompleto')
      await assert.rejects(wa.editar(id, 'Avisos Redes', ajeno.id, 'x'), /Solo se pueden editar los mensajes que mandaste/)
      await p.evaluate(() => (window.yaNoSePuede = true))
      await assert.rejects(wa.editar(id, 'Avisos Redes', mio.id, 'x'), /primeros 15 minutos/)
      await p.evaluate(() => (window.yaNoSePuede = false))
      await assert.rejects(wa.eliminar(id, 'Avisos Redes', ajeno.id, { todos: true }), /ya no deja anular/)
      await wa.eliminar(id, 'Avisos Redes', ajeno.id)
      assert.equal((await p.evaluate(() => window.borrados)).length, 1)
      return
    }
    const r = await wa.ver(id, 'Comprobantes')
    assert.equal(r.mensajes.at(-1).texto, 'No redes', 'abre en lo más nuevo aunque WhatsApp lo traiga por partes')
    const hoy = new Date()
    const fecha = `${hoy.getDate()}/${hoy.getMonth() + 1}/${hoy.getFullYear()}`
    assert.equal(r.mensajes.filter((m) => m.fecha === fecha).length, 6, 'las fotos y audios también dicen que son de hoy')
    const album = r.mensajes.find((m) => m.album)
    assert.deepEqual([album.album.length, album.total, album.tipo], [4, 6, 'foto'])
    assert.equal(new Set(album.album.map((x) => x.foto.datos)).size, 4)
    // Cada una en grande: las de los cuadros y las que están detrás de «+3».
    const anchos = []
    for (const n of [1, 3, 6]) {
      const m = await wa.medio(id, 'Comprobantes', album.id, 'foto', { n })
      anchos.push(fs.readFileSync(m.archivo).readUInt32BE(16))
    }
    assert.deepEqual(anchos, [610, 630, 660])
    assert.equal(await p.locator('.tapa').count(), 0, 'el visor queda cerrado')
    // Días anteriores, en orden y sin perder lo de abajo.
    const antes = await wa.ver(id, 'Comprobantes', { abierto: true, antes: true, primero: r.mensajes.find((m) => !m.id.includes('|')).id })
    assert.equal(antes.mensajes[0].texto, 'mensaje de antes 1')
    assert.equal(antes.mensajes.at(-1).texto, 'No redes')
    assert.equal(antes.mensajes.filter((m) => m.texto.startsWith('mensaje de antes')).length, 12)

    const de = (texto) => r.mensajes.find((m) => m.texto === texto).id
    assert.equal((await wa.eliminar(id, 'Comprobantes', de('me equivoqué'), { todos: true, ensayo: true })).esta, true)
    assert.deepEqual(await p.evaluate(() => [window.borrados, window.eligiendo, !!document.getElementById('barraSel')]), [[], null, false], 'el ensayo cancela todo')
    await p.evaluate(() => (window.eligeOtro = true))
    await assert.rejects(wa.eliminar(id, 'Comprobantes', de('me equivoqué'), { todos: true }), /eligió otro mensaje/)
    await p.evaluate(() => (window.eligeOtro = false))
    await wa.eliminar(id, 'Comprobantes', de('me equivoqué'), { todos: true })
    await wa.eliminar(id, 'Comprobantes', de('No redes'))
    assert.deepEqual(await p.evaluate(() => window.borrados), [['todos', 'me equivoqué'], ['mi', 'No redes']])
    const queda = (await wa.ver(id, 'Comprobantes', { abierto: true })).mensajes
    assert.ok(queda.some((m) => m.texto === 'este se queda') && queda.some((m) => m.borrado) && !queda.some((m) => m.texto === 'No redes'))
    await assert.rejects(wa.reenviar(id, 'Comprobantes', album.id, ['Gerencia', 'No existe']), /No encontré el chat «No existe»/)
    assert.deepEqual(await p.evaluate(() => window.reenvios), [])
    await wa.reenviar(id, 'Comprobantes', album.id, ['Gerencia', 'Sucursal 1'])
    assert.deepEqual(await p.evaluate(() => window.reenvios), [['fotos', ['Gerencia', 'Sucursal 1']]])
  })
