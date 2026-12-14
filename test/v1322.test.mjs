// 1.32.2: escribir una dirección web en la barra de direcciones del navegador y dar Enter solo abre una página: no pide
// el sí aunque la pestaña sea Gmail. En el cuadro de un mensaje, o en una app de mensajes, sigue pidiéndolo.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HERRAMIENTAS } from '../src/herramientas.js'

const h = (n) => HERRAMIENTAS.find((x) => x.nombre === n)

async function verPantalla(usuarioId, app, ventana, elementos) {
  const ctx = { usuario: { id: usuarioId }, puente: { enviar: async (_id, o) => (o.tipo === 'pantalla' ? { app, ventana, ancho: 1920, alto: 1080, elementos } : { ok: true, salida: '' }) } }
  await h('pc_ver_pantalla').ejecutar({}, ctx)
  return ctx
}

test('Enter en la barra de direcciones no pide el sí; en un mensaje sí', async () => {
  const elementos = [
    { t: 'Edit', n: 'Campo de dirección', x: 400, y: 60 },
    { t: 'Edit', n: 'Cuerpo del mensaje', x: 800, y: 700 },
  ]
  const ctx = await verPantalla(901, 'opera', 'Recibidos - Gmail - Opera', elementos)
  const teclear = (a) => h('pc_teclear').peligro(a, ctx)

  // Sin clic en la barra: la pestaña es Gmail → pide el sí (como antes).
  assert.match(await teclear({ texto: 'https://mail.google.com/mail/u/0/#search/from%3Agithub.com', enter: true }), /puede enviar un mensaje/)

  await h('pc_clic').ejecutar({ ref: 'p1' }, ctx)
  assert.equal(await teclear({ texto: 'https://mail.google.com/mail/u/0/#search/from%3Agithub.com', enter: true }), null)
  assert.equal(await teclear({ texto: 'github.com/notifications', enter: true }), null)
  assert.equal(await h('pc_tecla').peligro({ tecla: 'Enter' }, ctx), null)
  // Texto que no es una dirección, o con saltos de línea: sí pide.
  assert.match(await teclear({ texto: 'hola, ya quedó', enter: true }), /puede enviar un mensaje/)
  assert.match(await teclear({ texto: 'https://a.com\nhttps://b.com', enter: false }), /puede enviar un mensaje/)

  // En el cuadro del mensaje: aunque sea una dirección, Enter puede mandarla.
  await h('pc_clic').ejecutar({ ref: 'p2' }, ctx)
  assert.match(await teclear({ texto: 'https://labcel.mx', enter: true }), /puede enviar un mensaje/)
  assert.match(await h('pc_tecla').peligro({ tecla: 'Enter' }, ctx), /puede enviar un mensaje/)

  // Una app de mensajes (no navegador) con un campo que se llame parecido: sigue pidiendo.
  const wa = await verPantalla(902, 'WhatsApp', 'WhatsApp', [{ t: 'Edit', n: 'Buscar o empezar un chat nuevo', x: 100, y: 100 }, { t: 'Edit', n: 'Dirección', x: 200, y: 200 }])
  await h('pc_clic').ejecutar({ ref: 'p2' }, wa)
  assert.match(await h('pc_teclear').peligro({ texto: 'https://labcel.mx', enter: true }, wa), /puede enviar un mensaje/)
})

test('la herramienta sugiere pc_abrir para ir a una dirección', () => {
  assert.match(h('pc_teclear').descripcion, /usa mejor pc_abrir/)
})
