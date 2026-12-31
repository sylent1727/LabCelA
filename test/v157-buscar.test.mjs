// Buscar mensajes dentro de un chat y brincar a uno viejo (1.57).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { abrirBase } from '../src/db.js'
import { HERRAMIENTAS } from '../src/herramientas.js'
import { crearGestorNavegador } from '../src/navegador.js'
import { crearWhatsApp } from '../src/whatsapp.js'
import { resaltado } from '../public/whatsapp-vista.js'

const temporal = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wa158-'))
const REAL = { skip: process.env.MESA_PRUEBA_NAVEGADOR !== '1' }
const esc = (t) => t.replace(/</g, '&lt;')

test('lo buscado sale marcado sin importar acentos, y nada se cuela como código', () => {
  assert.equal(resaltado('Qué Holá hola', 'hola', esc), 'Qué <mark>Holá</mark> <mark>hola</mark>')
  assert.equal(resaltado('<b>papelería</b>', 'PAPELERIA', esc), '&lt;b><mark>papelería</mark>&lt;/b>')
  assert.equal(resaltado('👍 ok', 'zz', esc), '👍 ok')
})

for (const como of ['nuevo', 'nuevo&pelon', 'nuevo&pelon&barra']) test(`con navegador real (${como}): encuentra lo viejo, brinca al mensaje y deja el chat en lo reciente`, { ...REAL, concurrency: true }, async (t) => {
  const html = fs.readFileSync(new URL('./whatsapp-falso.html', import.meta.url))
  const pagina = http.createServer((q, r) => (r.writeHead(200, { 'content-type': 'text/html' }), r.end(html)))
  await new Promise((r) => pagina.listen(0, '127.0.0.1', r))
  const db = abrirBase(':memory:')
  const id = Number(db.prepare("INSERT INTO puestos (nombre, whatsapp) VALUES ('Supervision', 1)").run().lastInsertRowid)
  const nav = crearGestorNavegador({ carpetaDatos: temporal(), canal: 'msedge', sinVentana: true })
  t.after(async () => (await nav.cerrarTodo?.(), pagina.close()))
  const wa = crearWhatsApp({ db, navegador: nav, url: `http://127.0.0.1:${pagina.address().port}/?${como}`, carpetaMedios: temporal(), traerUrl: async () => new Response('') })
  const p = async () => nav.pagina({ id: `puesto-${id}`, usuario: `puesto-${id}` })
  const cajon = async () => (await p()).locator('#cajon').count()

  // «reporte 1»: 1, 10-19, 100-150 = 62, más de los que WhatsApp dibuja a la vez.
  const r = await wa.buscarEn(id, 'Bodega', 'reporte 1')
  assert.equal(r.resultados.length, 62)
  if (como.includes('pelon')) assert.equal(await (await p()).locator('#suelto').inputValue(), '', 'no escribe en el buscador de chats')
  assert.equal(r.fin, true)
  assert.equal(r.resultados[0].texto, 'Caro: reporte 150')
  assert.equal(r.resultados.at(-1).texto, 'Caro: reporte 1')
  assert.match(r.resultados[0].fecha, /^\d+\/\d+\/\d{4}$/)
  assert.equal(await cajon(), 0, 'el cajón se cierra')
  assert.equal((await wa.buscarEn(id, 'Bodega', 'reporte 1', { max: 20 })).fin, false)

  const uno = await wa.buscarEn(id, 'Bodega', 'reporte 1', { ir: r.resultados.find((x) => x.texto === 'Caro: reporte 12') })
  assert.equal(uno.mensajes.find((m) => m.id === uno.id).texto, 'reporte 12')
  assert.ok(uno.mensajes.length > 20 && uno.mensajes.some((m) => m.texto === 'reporte 13'))
  assert.equal(await cajon(), 0)
  assert.equal((await wa.ver(id, 'Bodega')).mensajes.at(-1).texto, 'reporte 150', 'sigue en lo más reciente')
  if (como.includes('barra')) assert.deepEqual([await (await p()).locator('#barra').count(), await (await p()).evaluate('calendarios')], [0, 0], 'se cierra con su X, no con el calendario')
  if (como.includes('pelon')) return // lo demás es igual

  assert.deepEqual((await wa.buscarEn(id, 'Bodega', 'zzzz')).resultados, [])
  await assert.rejects(wa.buscarEn(id, 'Bodega', 'reporte 1', { ir: { fecha: 'x', texto: 'y', n: 0 } }), /ya no sale/)
  await assert.rejects(wa.buscarEn(id, 'Bodega', 'a'), /al menos 2 letras/)
  await assert.rejects(wa.buscarEn(id, 'Gerencia', 'hola'), /No encontré el buscador/)
  assert.equal(await cajon(), 0)

  // La IA también puede buscar dentro de un chat.
  const h = HERRAMIENTAS.find((x) => x.nombre === 'whatsapp_buscar_mensajes')
  const ctx = { usuario: {}, whatsapp: { ...wa, permitidoLeer: () => ({ id }) } }
  assert.match(await h.ejecutar({ puesto: 'Supervision', chat: 'Bodega', texto: 'reporte 77' }, ctx), /^1 mensajes con «reporte 77» en «Bodega»:\n.* · Caro: reporte 77$/)
})
