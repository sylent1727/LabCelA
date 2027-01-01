// WhatsApp como WhatsApp (1.54): citas, reacciones, palomitas, fotos de perfil, stickers y cada persona en su chat.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { abrirBase } from '../src/db.js'
import { crearGestorNavegador } from '../src/navegador.js'
import { crearWhatsApp, hayNuevo } from '../src/whatsapp.js'
import { filasWa, globosWa } from '../public/whatsapp-vista.js'

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const m = (x) => ({ id: 'a', autor: 'Pedro', hora: '2:05 p.m.', fecha: '', texto: '', tipo: '', mio: false, ...x })
const pinta = (l, x = {}) => globosWa(l, { esc, fotos: new Map(), grupo: true, ...x })

test('un mensaje se pinta con su cita, reacciones, palomitas, foto y botones', () => {
  const h = pinta([m({ texto: 'Listo *ya* quedó', cita: { autor: 'Laura', texto: '¿<b>Quién</b>?' }, reacciones: { cuales: ['😂'], total: 2 }, cara: 'c1' })], { cara: (c) => (c ? `/cara/${c}` : '') })
  assert.match(h, /wa-cita[\s\S]*Laura[\s\S]*¿&#60;b&#62;Quién/)
  assert.match(h, /wa-reac[\s\S]*😂<small>2</)
  assert.match(h, /<img src="\/cara\/c1"/)
  assert.match(h, /Listo <b>ya<\/b> quedó/)
  assert.match(h, /data-responder="a"/)
  assert.match(pinta([m({ mio: true, visto: 'leido', texto: 'ok' })]), /wa-visto leido[\s\S]*aria-label="Leído"/)
  const borrado = pinta([m({ borrado: true, texto: 'Se eliminó este mensaje.' })])
  assert.match(borrado, /wa-borrado/)
  assert.doesNotMatch(borrado + pinta([m({ id: 'sale-1', mio: true, texto: 'x' })]), /data-responder/, 'a lo borrado o que va saliendo no se le contesta')
  // Una liga con guiones bajos o un precio con asteriscos sueltos no se rompen.
  assert.match(pinta([m({ texto: 'https://x.mx/a_b_c?d=_e_ y 2*3*4' })]), /href="https:\/\/x\.mx\/a_b_c\?d=_e_"[\s\S]*2\*3\*4/)
  assert.match(filasWa([{ nombre: 'Ana', hora: '', ultimo: 'ok', visto: 'entregado', cara: 'k' }], '', esc, (c) => `/c/${c}`), /\/c\/k[\s\S]*Entregado/)
})

test('cada quien se entera de lo suyo aunque la página esté en otro chat', () => {
  assert.deepEqual(hayNuevo('', 'x~1.L'), { chat: true, lista: true })
  assert.deepEqual(hayNuevo('x~1.L', 'x~1.L'), { chat: false, lista: false })
  assert.equal(hayNuevo('x~1.L', 'y~1.L').chat, true)
  assert.equal(hayNuevo('x~1.L', '~1.L').chat, false, 'otra persona abrió el suyo: a mí no me cambió nada')
  assert.equal(hayNuevo('~1.L', '~2.M').chat, true, 'me escribieron mientras estaba abierto otro')
  assert.equal(hayNuevo('~1.L', '~.M').chat, false, 'su fila ya no se ve')
})

const temporal = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wa154-'))
test('con navegador real: ver, responder, reaccionar, sticker y dos personas a la vez', { skip: process.env.MESA_PRUEBA_NAVEGADOR !== '1' }, async (t) => {
  const html = fs.readFileSync(new URL('./whatsapp-falso.html', import.meta.url))
  const pagina = http.createServer((q, r) => (r.writeHead(200, { 'content-type': 'text/html' }), r.end(html)))
  await new Promise((r) => pagina.listen(0, '127.0.0.1', r))
  const db = abrirBase(':memory:')
  const id = Number(db.prepare("INSERT INTO puestos (nombre, whatsapp) VALUES ('Supervision', 1)").run().lastInsertRowid)
  const nav = crearGestorNavegador({ carpetaDatos: temporal(), canal: 'msedge', sinVentana: true })
  const pedidas = []
  const traerUrl = async (u, x) => (pedidas.push([u, x.redirect]), new Response(Buffer.from('\xff\xd8\xff\xe0foto', 'latin1')))
  const wa = crearWhatsApp({ db, navegador: nav, url: `http://127.0.0.1:${pagina.address().port}/`, carpetaMedios: temporal(), traerUrl })
  t.after(async () => (await nav.cerrarTodo?.(), pagina.close()))

  const v = await wa.ver(id, 'Avisos Redes')
  const listo = v.mensajes.find((x) => x.texto.startsWith('Listo'))
  assert.deepEqual([listo.texto, listo.tipo, listo.cita, listo.reacciones], ['Listo💞', '', { autor: 'Laura', texto: '¿Quién revisa mañana?' }, { cuales: ['😂'], total: 2 }])
  assert.equal(v.gente, 'Laura, Pedro, Tú')
  assert.equal(v.mensajes.find((x) => x.texto === 'Sí, llegó completo').visto, 'leido')
  assert.deepEqual([v.mensajes.at(-1).borrado, v.mensajes.at(-1).texto], [true, 'Se eliminó este mensaje.'])
  assert.match(listo.cara, /^[a-f0-9]{32}$/, 'a la pantalla no le llega la dirección')
  const caras = await Promise.all([wa.cara(id, listo.cara), wa.cara(id, listo.cara)])
  assert.equal(caras[0].tipo, 'image/jpeg')
  assert.equal(pedidas.length, 1)
  assert.match(pedidas[0].join(), /^https:\/\/pps\.whatsapp\.net\/v\/pedro\.jpg.*,error$/)
  assert.equal(await wa.cara(id, 'f'.repeat(32)), null)

  // Responder: con su cita; y si no se puede citar no sale nada, ni se queda la cita para el siguiente.
  await wa.enviar(id, 'Avisos Redes', 'yo reviso', '', true, listo.id)
  const leer = async (chat = 'Avisos Redes') => (await wa.ver(id, chat, { abierto: true })).mensajes
  assert.deepEqual((await leer()).at(-1).cita, { autor: 'Pedro', texto: 'Listo' })
  const pg = await nav.pagina({ id: `puesto-${id}`, usuario: `puesto-${id}` })
  await pg.evaluate(() => (window.sinResponder = true))
  const cuantos = (await leer()).length
  await assert.rejects(wa.enviar(id, 'Avisos Redes', 'no debe salir', '', true, listo.id), (e) => /no mandé nada/.test(e.message) && e.pistas.length > 0)
  assert.equal((await leer()).length, cuantos)
  await pg.evaluate(() => { window.sinResponder = false; document.querySelector('footer').insertAdjacentHTML('afterbegin', '<div class="citando"><span class="quoted-mention">vieja</span><button aria-label="Cancelar" onclick="this.parentElement.remove()">x</button></div>'); citando = { a: 'X', t: 'vieja' }; document.querySelector('.citando button').addEventListener('click', () => (citando = null)) })
  await wa.enviar(id, 'Avisos Redes', 'normal', '', true)
  assert.equal((await leer()).at(-1).cita, undefined)

  // Reaccionar, cambiarla por el menú y quitarla.
  const reac = async () => (await leer()).find((x) => x.id === listo.id).reacciones
  await wa.reaccionar(id, 'Avisos Redes', listo.id, '❤')
  assert.deepEqual([(await reac()).total, (await reac()).cuales.length], [3, 2])
  await pg.evaluate(() => { window.sinReaccion = true; pintar() })
  await wa.reaccionar(id, 'Avisos Redes', listo.id, '❤️')
  assert.deepEqual(await reac(), { cuales: ['😂'], total: 2 })
  await assert.rejects(wa.reaccionar(id, 'Avisos Redes', listo.id, 'hola'), /no está disponible/)

  // Stickers: tal cual los tiene la cuenta, y se manda el elegido.
  const st = await wa.stickers(id, 'Avisos Redes')
  assert.equal(st.length, 2)
  assert.equal(wa.medioGuardado(id, st[1].clave).tipo, 'image/webp')
  assert.deepEqual(await wa.stickers(id, '', true), st)
  await wa.enviarSticker(id, 'Avisos Redes', st[1].clave)
  assert.equal((await leer()).findLast((x) => x.texto !== 'esto llegó solo').tipo, 'sticker')
  await assert.rejects(wa.enviarSticker(id, 'Avisos Redes', 'x'), /elige otra vez/)

  // Dos personas: una en «Avisos Redes» y otra en «Gerencia». A la primera le escriben mientras está abierto el de la segunda.
  const f1 = await wa.cambios(id, '', { chat: 'Avisos Redes' })
  await wa.ver(id, 'Gerencia')
  assert.equal(hayNuevo(f1, await wa.cambios(id, f1, { chat: 'Avisos Redes', maxMs: 700 })).chat, false)
  const espera = wa.cambios(id, f1, { chat: 'Avisos Redes', maxMs: 5000 })
  await pg.evaluate(() => { platicas['Avisos Redes'].push({ a: 'Pedro', d: 0, h: '3:00 p.m.', t: 'para la primera', i: n++ }); chats.find((x) => x[0] === 'Avisos Redes')[2] = 'Pedro : para la primera'; pintarLista() })
  assert.equal(hayNuevo(f1, await espera).chat, true)
  assert.equal((await leer()).findLast((x) => x.texto !== 'esto llegó solo').texto, 'para la primera')
  assert.match((await leer('Gerencia'))[0].texto, /^Gerencia/, 'la segunda sigue leyendo el suyo')
})
