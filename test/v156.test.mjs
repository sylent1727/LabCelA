// WhatsApp (1.56): los archivos bajan aunque el navegador no avise, sin ocupar el chat de los demás, y se mandan fotos y archivos.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { armar } from '../src/iniciar.js'
import { proveedorFalso } from '../src/llm.js'
import { crearGestorNavegador } from '../src/navegador.js'
import { crearWhatsApp } from '../src/whatsapp.js'
import { crearSubidas, esVisual } from '../src/whatsapp-adjuntar.js'
import { guardarDescarga, marcarMensaje, traerArchivo } from '../src/whatsapp-medios.js'

const temporal = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wa156-'))
const REAL = { skip: process.env.MESA_PRUEBA_NAVEGADOR !== '1' }

test('lo que se sube antes de mandar: de quien lo subió, con su nombre, y se limpia', () => {
  const raiz = temporal()
  const s = crearSubidas(raiz)
  const a = s.guardar(1, '../../Corte del día.xlsx', Buffer.from('x'))
  assert.equal(a.nombre, 'Corte del día.xlsx')
  const [x] = s.tomar(1, [a.clave])
  assert.ok(path.resolve(x.ruta).startsWith(path.resolve(raiz)))
  assert.throws(() => s.tomar(2, [a.clave]), /otra vez/)
  assert.throws(() => s.tomar(1, []), /otra vez/)
  assert.throws(() => s.guardar(1, 'a', Buffer.alloc(0)), /vacío/)
  s.guardar(1, 'b.pdf', Buffer.from('b'), Date.now() + 2 * 3600e3) // pasó más de una hora: lo viejo se va
  assert.throws(() => s.tomar(1, [a.clave]), /otra vez/)
  assert.equal(fs.existsSync(x.ruta), false)
  assert.deepEqual(['a.JPG', 'b.mp4', 'c.pdf', 'd.svg'].map(esVisual), [true, true, false, false])
})

test('una descarga que nunca termina deja de esperarse', async () => {
  await assert.rejects(guardarDescarga({ saveAs: () => new Promise(() => {}) }, 'x', 50), /no terminó de entregar/)
})

test('las rutas: subir y mandar, solo con permiso y solo lo propio', async (t) => {
  const datos = temporal()
  const db = abrirBase(':memory:')
  for (const u of ['ana', 'luz']) crearUsuario(db, { usuario: u, nombre: u, clave: `clave-${u}-12`, rol: 'admin' })
  const salieron = []
  const whatsapp = { permitido: (u, id) => { if (id !== '1') throw new Error('No es tu puesto'); return { id: 1, nombre: 'Supervision' } }, enviarArchivos: async (id, chat, l, texto, o) => { if (texto === 'falla') throw Object.assign(new Error('no'), { pistas: ['adjuntar'] }); salieron.push([chat, l.map((x) => [x.nombre, fs.readFileSync(x.ruta, 'utf8')]), texto, o.cita, o.ensayo]) }, cerrar: async () => {} }
  const f = proveedorFalso('x', () => ({ texto: 'ok' }))
  const { servidor } = armar({ puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }, { db, cabeza: f, obrero: f, navegador: {}, whatsapp })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  t.after(() => (servidor.closeAllConnections(), servidor.close()))
  const base = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (u) => (await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario: u, clave: `clave-${u}-12` }) })).headers.get('set-cookie').split(';')[0]
  const [ana, luz] = [await entrar('ana'), await entrar('luz')]
  const subir = async (cookie, nombre, cuerpo, id = 1) => { const r = await fetch(`${base}/api/whatsapp/${id}/subir`, { method: 'POST', headers: { cookie, 'x-mesa': '1', 'x-nombre': encodeURIComponent(nombre) }, body: cuerpo }); return [r.status, await r.json()] }
  const mandar = async (cookie, x) => (await fetch(`${base}/api/whatsapp/1/archivos`, { method: 'POST', headers: { cookie, 'x-mesa': '1' }, body: JSON.stringify({ chat: 'Ventas', ...x }) })).status
  const [e1, { clave }] = await subir(ana, 'Día 1.pdf', '{no es json')
  assert.equal(e1, 200)
  assert.equal((await subir(ana, 'x', 'x', 2))[0], 403)
  assert.equal((await subir(ana, 'x', ''))[0], 400)
  assert.equal(await mandar(luz, { claves: [clave] }), 400)
  assert.equal(await mandar(ana, { claves: [clave], texto: 'x'.repeat(1001) }), 400)
  assert.equal(await mandar(ana, { claves: [clave], texto: 'van', cita: 'm1' }), 200)
  assert.deepEqual(salieron, [['Ventas', [['Día 1.pdf', '{no es json']], 'van', 'm1', false]])
  assert.equal(await mandar(ana, { claves: [clave] }), 400, 'no se manda dos veces')
  assert.match(db.prepare("SELECT detalle FROM bitacora WHERE accion = 'whatsapp_enviado'").get().detalle, /Ventas: \(Día 1\.pdf\) van/)
  const otra = (await subir(ana, 'y.pdf', 'y'))[1].clave
  assert.equal(await mandar(ana, { claves: [otra], texto: 'falla' }), 502)
  assert.equal(db.prepare("SELECT COUNT(*) n FROM bitacora WHERE accion = 'whatsapp_enviado'").get().n, 1)
})

test('con navegador real: bajan los archivos que se quedaban cargando y se mandan fotos y archivos', REAL, async (t) => {
  const html = fs.readFileSync(new URL('./whatsapp-falso.html', import.meta.url))
  const pagina = http.createServer((q, r) => (r.writeHead(200, { 'content-type': 'text/html' }), r.end(html)))
  await new Promise((r) => pagina.listen(0, '127.0.0.1', r))
  const db = abrirBase(':memory:')
  const id = Number(db.prepare("INSERT INTO puestos (nombre, whatsapp) VALUES ('Supervision', 1)").run().lastInsertRowid)
  const nav = crearGestorNavegador({ carpetaDatos: temporal(), canal: 'msedge', sinVentana: true })
  t.after(async () => (await nav.cerrarTodo?.(), pagina.close()))
  const wa = crearWhatsApp({ db, navegador: nav, url: `http://127.0.0.1:${pagina.address().port}/?nuevo`, carpetaMedios: temporal(), traerUrl: async () => new Response('') })
  const p = async () => nav.pagina({ id: `puesto-${id}`, usuario: `puesto-${id}` })

  const m = (await wa.ver(id, 'Medios')).mensajes
  const de = (n) => m.find((x) => x.archivo === n)
  assert.deepEqual(['false_13', 'false_14'].map((x) => m.find((y) => y.id === x).tipo), ['foto', 'sticker'], 'aunque todavía no carguen')
  // El navegador no avisó, pero la página ya lo tenía.
  const callado = await wa.medio(id, 'Medios', de('Callado.xlsx').id, 'archivo')
  assert.deepEqual([callado.nombre, fs.readFileSync(callado.archivo, 'latin1')], ['Callado.xlsx', 'PK\x03\x04documento'])
  // Tocarlo no hace nada: baja por el menú de los tres puntos, y Escape no cerró el chat.
  assert.equal((await wa.medio(id, 'Medios', de('Nomina.xlsx').id, 'archivo')).nombre, 'Nomina.xlsx')
  assert.equal(await (await p()).locator('#main').count(), 1)
  // La siguiente vez empieza por el camino que sí funcionó, sin volver a esperar al otro (1.56.1).
  await marcarMensaje(await p(), de('Nomina.xlsx').id)
  const otra = await traerArchivo(await p(), 'archivo')
  assert.match(otra.como, /^menu \d+$/)
  await (await otra.descarga).delete()
  // El que no se puede: mientras se espera, el WhatsApp sigue libre para lo demás.
  const t0 = Date.now()
  const malo = wa.medio(id, 'Medios', de('Secreto.pdf').id, 'archivo').then(() => 0, (e) => e)
  await wa.ver(id, 'Avisos Redes')
  assert.ok(Date.now() - t0 < 25000, `otro chat esperó ${Date.now() - t0} ms`)
  assert.match((await malo).message, /no entregó el archivo/)
  assert.ok((await malo).pistas.length)

  // Mandar: fotos juntas con comentario, y un documento contestando a un mensaje.
  const dir = temporal()
  const archivo = (nombre) => { const ruta = path.join(dir, nombre); fs.writeFileSync(ruta, 'x'); return { ruta, nombre } }
  const mandados = async () => (await p()).evaluate(() => window.mandados)
  const vista = (await wa.ver(id, 'Avisos Redes')).mensajes
  await wa.enviarArchivos(id, 'Avisos Redes', [archivo('uno.jpg'), archivo('dos.png')], 'así quedó\nla vitrina', { vistos: vista.map((x) => x.id) })
  const listo = vista.find((x) => x.texto.startsWith('Listo'))
  await wa.enviarArchivos(id, 'Avisos Redes', [archivo('Corte del día.xlsx')], '', { cita: listo.id })
  const l = await mandados()
  assert.deepEqual(l.map((x) => [x.como, x.nombres]), [['foto', ['uno.jpg', 'dos.png']], ['doc', ['Corte del día.xlsx']]])
  assert.match(l[0].t, /así quedó\s+la vitrina/)
  assert.ok(l[1].cita)
  // Lo que no cuadra no sale, y no deja nada a medias.
  await wa.enviarArchivos(id, 'Avisos Redes', [archivo('uno.jpg')], 'prueba', { ensayo: true })
  await assert.rejects(wa.enviarArchivos(id, 'Avisos Redes', [archivo('uno.jpg')], '', { vistos: ['otro'] }), /no mandé nada/)
  await (await p()).evaluate(() => (window.sinComentario = true))
  await assert.rejects(wa.enviarArchivos(id, 'Avisos Redes', [archivo('uno.jpg')], 'hola', {}), /no tomó el texto/)
  assert.equal(await (await p()).locator('.previa').count(), 0)
  assert.equal((await mandados()).length, 2)
})
