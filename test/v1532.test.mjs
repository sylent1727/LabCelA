// 1.53.2: en la pestaña WhatsApp se ven las fotos nítidas, los stickers, los videos y audios, y se bajan los archivos.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { medioWa } from '../public/whatsapp-vista.js'
import { crearUsuario } from '../src/auth.js'
import { abrirBase } from '../src/db.js'
import { armar } from '../src/iniciar.js'
import { crearGestorNavegador } from '../src/navegador.js'
import { crearAlmacenMedios, nombreLimpio, tipoDeBytes } from '../src/whatsapp-medios.js'
import { crearWhatsApp } from '../src/whatsapp.js'

const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const temporal = () => fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-1532-'))
const MP4 = Buffer.from('\0\0\0\x18ftypmp42video-de-prueba', 'latin1')

test('el tipo sale de los bytes y el nombre no puede salirse de su carpeta', () => {
  const t = (s) => tipoDeBytes(Buffer.from(s, 'latin1'))
  assert.deepEqual([t('\xff\xd8\xff\xe0'), t('RIFF0000WEBP'), t('\0\0\0\x18ftypisom'), t('\0\0\0\x18ftypM4A '), t('OggS'), t('%PDF-1.7')], ['image/jpeg', 'image/webp', 'video/mp4', 'audio/mp4', 'audio/ogg', 'application/pdf'])
  assert.equal(t('<html><script>'), 'application/octet-stream', 'una página nunca se abre dentro de la app')
  assert.equal(nombreLimpio('../../a\\b/"acta\u202e".docx').includes('/'), false)
})

test('lo guardado: completo o nada, y se va a los dos días', async () => {
  const raiz = temporal()
  const a = crearAlmacenMedios(raiz)
  const c = a.claveDe(1, 'Ventas', 'm1')
  assert.notEqual(c, a.claveDe(2, 'Ventas', 'm1'), 'cada WhatsApp aparte')
  await assert.rejects(a.guardar(1, c, 'x', (f) => fs.promises.writeFile(f, '')), /vacío/)
  assert.equal(a.leer(1, c), null)
  const m = await a.guardar(1, c, 'video.mp4', (f) => fs.promises.writeFile(f, MP4))
  assert.deepEqual([m.tipo, m.nombre, m.tam], ['video/mp4', 'video.mp4', MP4.length])
  assert.equal(a.leer(2, c), null)
  assert.equal(a.leer(1, '../1/' + c), null)
  a.limpiar(Date.now() + 3 * 86400e3)
  assert.equal(a.leer(1, c), null)
})

test('cómo se pinta cada cosa', () => {
  const m = (tipo, x = {}) => ({ id: '"><b>', tipo, texto: '', ...x })
  assert.match(medioWa(m('foto', { borrosa: true }), 'data:x', null, esc), /borrosa/)
  assert.doesNotMatch(medioWa(m('foto', { borrosa: true }), 'data:x', { url: '/api/m' }, esc), /borrosa/)
  assert.match(medioWa(m('video', { dura: '0:34' }), 'data:x', null, esc), /Reproducir el video[\s\S]*0:34/)
  assert.match(medioWa(m('video'), null, { url: '/api/m', tipo: 'video/mp4' }, esc), /<video [^>]*src="\/api\/m" controls/)
  assert.match(medioWa(m('audio'), null, { url: '/api/m', tipo: 'audio/ogg' }, esc), /<audio /)
  assert.match(medioWa(m('archivo', { texto: '<i>acta</i>.docx', peso: '21 kB' }), null, { error: 'No se pudo' }, esc), /21 kB[\s\S]*No se pudo/)
  for (const t of ['foto', 'video', 'audio', 'archivo']) assert.doesNotMatch(medioWa(m(t, { texto: '<i>' }), null, null, esc), /<b>"|<i>|"><b>/)
})

test('la ruta: solo quien puede ver ese WhatsApp, por pedazos, y nada raro se abre dentro de la app', async (t) => {
  const datos = temporal()
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'jefe', nombre: 'Jefe', clave: 'clave-jefe-12', rol: 'admin' })
  crearUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-ana-123', rol: 'miembro' })
  const almacen = crearAlmacenMedios(datos)
  const pedidos = []
  const whatsapp = {
    permitido: (u, id) => { if (u.usuario !== 'jefe') throw new Error('No es tu puesto'); return { id: Number(id) } },
    medio: async (id, chat, mensaje, tipo) => {
      pedidos.push([id, chat, mensaje, tipo])
      if (chat === 'otro') return null
      if (chat === 'malo') throw Object.assign(new Error('No encontré cómo'), { pistas: ['ic-x', 'Responder'] })
      return almacen.guardar(id, almacen.claveDe(id, chat, mensaje), tipo === 'archivo' ? 'Acta ñ.html' : 'v.mp4', (f) => fs.promises.writeFile(f, tipo === 'archivo' ? '<script>1</script>' : MP4))
    },
    medioGuardado: (id, clave) => almacen.leer(id, clave),
  }
  const { servidor } = armar({ puerto: 0, host: '127.0.0.1', datos, modo: 'prueba', carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }, { db, whatsapp })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  t.after(() => { servidor.closeAllConnections(); servidor.close() })
  const base = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (usuario, clave) => (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'x-mesa': '1' }, body: JSON.stringify({ usuario, clave }) })).headers.get('set-cookie')?.split(';')[0]
  const [jefe, ana] = [await entrar('jefe', 'clave-jefe-12'), await entrar('ana', 'clave-ana-123')]
  assert.ok(jefe && ana)
  const pedir = (cookie, x) => fetch(`${base}/api/whatsapp/1/medio`, { method: 'POST', headers: { 'x-mesa': '1', cookie }, body: JSON.stringify({ chat: 'Ventas', mensaje: 'm1', tipo: 'video', ...x }) })
  const v = await (await pedir(jefe, {})).json()
  assert.equal(v.tipo, 'video/mp4')
  assert.equal((await fetch(base + v.url, { headers: { cookie: ana } })).status, 403)
  assert.equal((await fetch(base + v.url)).status, 401)
  const todo = await fetch(base + v.url, { headers: { cookie: jefe } })
  assert.match(todo.headers.get('content-disposition'), /^inline/)
  assert.deepEqual(Buffer.from(await todo.arrayBuffer()), MP4)
  const pedazo = await fetch(base + v.url, { headers: { cookie: jefe, range: 'bytes=4-7' } })
  assert.deepEqual([pedazo.status, pedazo.headers.get('content-range'), await pedazo.text()], [206, `bytes 4-7/${MP4.length}`, 'ftyp'])
  assert.equal((await fetch(base + v.url, { headers: { cookie: jefe, range: 'bytes=9999-' } })).status, 416)
  const h = await (await pedir(jefe, { tipo: 'archivo', mensaje: 'm2' })).json()
  const pagina = await fetch(base + h.url, { headers: { cookie: jefe } })
  assert.match(pagina.headers.get('content-disposition'), /^attachment; filename="Acta _\.html"; filename\*=UTF-8''Acta%20%C3%B1\.html$/)
  assert.deepEqual([pagina.headers.get('content-type'), pagina.headers.get('x-content-type-options')], ['application/octet-stream', 'nosniff'])
  assert.equal((await pedir(jefe, { chat: 'otro' })).status, 409)
  assert.equal((await pedir(jefe, { chat: 'malo' })).status, 502)
  assert.equal((await pedir(jefe, { tipo: 'otro' })).status, 400)
  assert.equal((await pedir(ana, {})).status, 403)
})

test('con navegador real: foto borrosa, sticker, video, audio y archivo', { skip: process.env.MESA_PRUEBA_NAVEGADOR !== '1' }, async (t) => {
  const html = fs.readFileSync(new URL('./whatsapp-falso.html', import.meta.url))
  const pagina = http.createServer((req, res) => (res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }), res.end(html)))
  await new Promise((r) => pagina.listen(0, '127.0.0.1', r))
  const db = abrirBase(':memory:')
  const id = Number(db.prepare("INSERT INTO puestos (nombre, whatsapp) VALUES ('Supervision', 1)").run().lastInsertRowid)
  const nav = crearGestorNavegador({ carpetaDatos: temporal(), canal: 'msedge', sinVentana: true })
  t.after(async () => { await nav.cerrarTodo?.(); pagina.closeAllConnections(); pagina.close() })
  const wa = crearWhatsApp({ db, navegador: nav, url: `http://127.0.0.1:${pagina.address().port}/`, carpetaMedios: temporal() })
  const v = await wa.ver(id, 'Medios')
  const [foto, sticker, video, audio, archivo, vacio] = v.mensajes
  assert.deepEqual(v.mensajes.map((x) => x.tipo), ['foto', 'sticker', 'video', 'audio', 'archivo', 'audio'])
  assert.deepEqual([foto.borrosa, sticker.borrosa, video.dura, audio.dura, archivo.texto, archivo.peso], [true, undefined, '0:34', '0:12', 'Acta administrativa.docx', 'DOCX • 21 kB'])
  const traer = (m) => wa.medio(id, 'Medios', m.id, m.tipo)
  const f = await traer(foto)
  assert.equal(f.tipo, 'image/jpeg')
  assert.ok(f.tam > 2000, 'la buena, no la miniatura')
  assert.equal((await wa.ver(id, 'Medios', { abierto: true })).mensajes[0].borrosa, undefined)
  const [a, b] = await Promise.all([traer(video), traer(video)])
  assert.deepEqual([a.tipo, a.nombre, b.clave], ['video/mp4', 'VID.mp4', a.clave])
  assert.equal((await traer(audio)).tipo, 'audio/ogg')
  const doc = await traer(archivo)
  assert.deepEqual([doc.nombre, doc.tipo], ['Acta administrativa.docx', 'application/octet-stream'])
  await assert.rejects(traer(vacio), /vacío/)
  await wa.ver(id, 'Gerencia')
  // Entrar a la pestaña: contesta ya, aunque la página esté ocupada, y con la última lista.
  await wa.chats(id)
  const lento = wa.leerDesde(id, 'Bodega', 5, 'grupo')
  const t0 = Date.now()
  assert.equal(await wa.estado(id), 'vinculado')
  assert.ok(Date.now() - t0 < 100, 'sin hacer fila')
  assert.equal(wa.ultimaLista(id)[1].nombre, 'Avisos Redes')
  await lento
  assert.equal(db.prepare('SELECT wa_vinculado v FROM puestos WHERE id = ?').get(id).v, 1)
  // Un aviso que sale a media plática se quita solo, y lo que se manda y lo que llega se avisa al momento.
  const pg = await nav.pagina({ id: `puesto-${id}`, usuario: `puesto-${id}` })
  assert.notEqual(await pg.title(), 'MAL', '«Ahora no», nunca «Continuar»')
  const firma = await wa.cambios(id)
  assert.equal(await wa.cambios(id, firma, { maxMs: 700 }), firma, 'sin cambios espera')
  const aviso = wa.cambios(id, firma)
  await pg.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div data-wds-dialog-overlay="true" id="otra" style="position:fixed;inset:0"><button onclick="document.getElementById(\'otra\').remove()">Ahora no</button></div>'))
  const t1 = Date.now()
  assert.match(await wa.enviar(id, 'Avisos Redes', 'hola\nsegunda línea', '', true), /^Enviado a «Avisos Redes»/)
  assert.ok(Date.now() - t1 < 6000, `${Date.now() - t1} ms`)
  assert.notEqual(await aviso, firma)
  const t2 = Date.now()
  await wa.enviar(id, 'Avisos Redes', 'otra', '', true)
  assert.ok(Date.now() - t2 < 1200, `con el chat abierto: ${Date.now() - t2} ms`)
  assert.deepEqual((await wa.ver(id, 'Avisos Redes', { abierto: true })).mensajes.slice(-2).map((x) => x.texto), ['hola\nsegunda línea', 'otra'])
  await pg.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div data-wds-dialog-overlay="true" id="fijo" style="position:fixed;inset:0"><button>Aceptar condiciones</button></div>'))
  await assert.rejects(wa.ver(id, 'Gerencia'), (er) => /aviso encima/.test(er.message) && !/locator|Call log/.test(er.message))
  await pg.evaluate(() => document.getElementById('fijo').remove())
  // Un servidor recién arrancado abre solo los que ya estaban vinculados.
  const sinUsar = Number(db.prepare("INSERT INTO puestos (nombre, whatsapp) VALUES ('Nuevo', 1)").run().lastInsertRowid)
  const abiertos = []
  const espia = { ...nav, pagina: (q) => (abiertos.push(q.id), nav.pagina(q)) }
  const otro = crearWhatsApp({ db, navegador: espia, url: `http://127.0.0.1:${pagina.address().port}/`, carpetaMedios: temporal() })
  assert.deepEqual(otro.ultimaLista(id), [])
  await otro.calentar()
  assert.equal(otro.ultimaLista(id)[1].nombre, 'Avisos Redes')
  assert.deepEqual([...new Set(abiertos)], [`puesto-${id}`], `el puesto ${sinUsar} nunca se ha vinculado: no se abre`)
  await assert.rejects(wa.medio(id, 'Medios', 'false_9', 'audio'), /No encontré ese mensaje/) // desde 1.54 regresa al chat y busca ahí
  assert.equal((await traer(video)).nombre, 'VID.mp4', 'lo ya bajado sale aunque esté en otro chat')
})
