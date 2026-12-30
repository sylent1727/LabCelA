// Algo que se quedó encima de los chats de WhatsApp (1.56.5): se cierra solo, y una pregunta la contesta una persona.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { abrirBase } from '../src/db.js'
import { crearGestorNavegador } from '../src/navegador.js'
import { crearWhatsApp } from '../src/whatsapp.js'

const temporal = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wa156t-'))
const REAL = { skip: process.env.MESA_PRUEBA_NAVEGADOR !== '1' }

test('con navegador real: lo que tapa los chats se quita solo, sin contestar preguntas', REAL, async (t) => {
  const html = fs.readFileSync(new URL('./whatsapp-falso.html', import.meta.url))
  const pagina = http.createServer((q, r) => (r.writeHead(200, { 'content-type': 'text/html' }), r.end(html)))
  await new Promise((r) => pagina.listen(0, '127.0.0.1', r))
  const db = abrirBase(':memory:')
  const id = Number(db.prepare("INSERT INTO puestos (nombre, whatsapp) VALUES ('Supervision', 1)").run().lastInsertRowid)
  const nav = crearGestorNavegador({ carpetaDatos: temporal(), canal: 'msedge', sinVentana: true })
  t.after(async () => (await nav.cerrarTodo?.(), pagina.close()))
  const wa = crearWhatsApp({ db, navegador: nav, url: `http://127.0.0.1:${pagina.address().port}/?nuevo`, carpetaMedios: temporal(), traerUrl: async () => new Response('') })
  const p = async () => nav.pagina({ id: `puesto-${id}`, usuario: `puesto-${id}` })

  // Algo encima de los chats (1.56.5). El visor de un PDF se cierra solo al terminar de pedirlo…
  const visor = (await wa.ver(id, 'Medios')).mensajes.find((x) => x.archivo === 'Visor.pdf').id
  const pidiendo = wa.medio(id, 'Medios', visor, 'archivo').catch((e) => e)
  assert.ok((await wa.ver(id, 'Avisos Redes')).mensajes.length)
  assert.equal(await (await p()).locator('.tapa').count(), 0)
  await (await p()).evaluate(() => (window.nueva = 1))
  // …uno que quedó abierto también, y si no hay con qué cerrarlo se carga WhatsApp de nuevo.
  await (await p()).evaluate(() => tapar('<button aria-label="Cerrar" onclick="this.parentNode.remove()">x</button>'))
  assert.ok((await wa.ver(id, 'Gerencia')).mensajes.length)
  assert.equal(await (await p()).evaluate(() => window.nueva), 1, 'sin recargar')
  await (await p()).evaluate(() => tapar('<canvas></canvas>'))
  assert.ok((await wa.ver(id, 'Supervisión CCF')).mensajes.length)
  // La lista quedó abajo (1.56.6): se lee desde arriba, lo más reciente primero, y así se queda.
  const deArriba = (await wa.chats(id, 40)).map((c) => c.nombre)
  await (await p()).evaluate(() => { for (let i = 0; i < 40; i++) chats.push(['Viejo ' + i, '1/10/2026', 'x', 0]); pintarLista(''); document.getElementById('pane-side').scrollTop = 1e6 })
  await (await p()).waitForFunction(() => !!document.querySelector('[title="Viejo 39"]'))
  assert.equal((await wa.chats(id, 40))[0].nombre, deArriba[0])
  assert.ok((await wa.masChats(id, 30)).chats.length >= 30)
  assert.equal(await (await p()).evaluate(() => document.getElementById('pane-side').scrollTop), 0)
  // Tocar una fila de abajo la baja; al terminar queda arriba. Y si algo la baja, la vigilancia la sube sola (1.56.7).
  assert.deepEqual((await wa.chats(id, 3)).map((c) => !!c.fijado), [true, false, false])
  await (await p()).evaluate(() => { document.getElementById('pane-side').style.height = '150px' })
  await wa.ver(id, 'Supervisión CCF')
  assert.equal(await (await p()).evaluate(() => document.getElementById('pane-side').scrollTop), 0)
  await (await p()).evaluate(() => { document.getElementById('pane-side').scrollTop = 900 })
  wa.cambios(id, '', { maxMs: 1500, sigue: () => true })
  await (await p()).waitForFunction(() => document.getElementById('pane-side').scrollTop === 0, null, { timeout: 5000 })
  // Una pregunta la contesta una persona: no se toca ni se recarga.
  await (await p()).evaluate(() => (tapar('<div role="dialog"><h1>Condiciones</h1><button onclick="window.mal = 1">Aceptar</button></div>'), (window.sigo = 1)))
  await assert.rejects(wa.ver(id, 'Gerencia'), /aviso encima/)
  assert.deepEqual(await (await p()).evaluate(() => [window.mal, window.sigo]), [undefined, 1])
  assert.ok(db.prepare("SELECT COUNT(*) n FROM bitacora WHERE detalle LIKE 'encima (%'").get().n >= 3)
  assert.match((await pidiendo).message, /no entregó/)
})
