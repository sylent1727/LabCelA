// Mandar fotos y archivos por WhatsApp (1.56), con navegador real contra la página de prueba. Las descargas: v156.test.mjs.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { abrirBase } from '../src/db.js'
import { crearGestorNavegador } from '../src/navegador.js'
import { crearWhatsApp } from '../src/whatsapp.js'

const temporal = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wa156m-'))
const REAL = { skip: process.env.MESA_PRUEBA_NAVEGADOR !== '1' }

test('con navegador real: se mandan fotos y archivos, y lo que no cuadra no sale', REAL, async (t) => {
  const html = fs.readFileSync(new URL('./whatsapp-falso.html', import.meta.url))
  const pagina = http.createServer((q, r) => (r.writeHead(200, { 'content-type': 'text/html' }), r.end(html)))
  await new Promise((r) => pagina.listen(0, '127.0.0.1', r))
  const db = abrirBase(':memory:')
  const id = Number(db.prepare("INSERT INTO puestos (nombre, whatsapp) VALUES ('Supervision', 1)").run().lastInsertRowid)
  const nav = crearGestorNavegador({ carpetaDatos: temporal(), canal: 'msedge', sinVentana: true })
  t.after(async () => (await nav.cerrarTodo?.(), pagina.close()))
  const wa = crearWhatsApp({ db, navegador: nav, url: `http://127.0.0.1:${pagina.address().port}/?nuevo`, carpetaMedios: temporal(), traerUrl: async () => new Response('') })
  const p = async () => nav.pagina({ id: `puesto-${id}`, usuario: `puesto-${id}` })

  // Un mensaje viejo que WhatsApp se brinca al subir también se encuentra (1.56.4): se llega a él aunque no sea una foto.
  await wa.ver(id, 'Bodega')
  const viejo = await (await nav.pagina({ id: `puesto-${id}`, usuario: `puesto-${id}` })).evaluate(() => { const x = globo({ a: 'Caro', d: 14 - 7, h: '9:10 a.m.', t: 'x' }, 'b70', 'Bodega'); return x.querySelector('[data-id]').dataset.id })
  await assert.rejects(wa.medio(id, 'Bodega', viejo, 'foto', { solo: true }), /no pudo cargarla/)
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
