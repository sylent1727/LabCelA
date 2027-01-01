// Dos chats que se llaman igual (1.54.2): cada uno abre el suyo y nunca se manda nada al que no es.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { abrirBase } from '../src/db.js'
import { crearGestorNavegador } from '../src/navegador.js'
import { crearWhatsApp, nombreDeChat, partirChat } from '../src/whatsapp.js'
import { filasWa, juntarChats, llaveWa, nombreWa } from '../public/whatsapp-vista.js'

const temporal = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wa1542-'))

test('la pantalla trata como dos chats a los que se llaman igual', () => {
  const [g, p] = ['Oficina\u2063s1', 'Oficina\u2063fa'].map((chat) => ({ nombre: 'Oficina', chat, hora: '', ultimo: '' }))
  assert.equal(nombreWa(g.chat), 'Oficina')
  assert.equal(nombreDeChat(p.chat), 'Oficina')
  assert.deepEqual(partirChat('Ventas'), { nombre: 'Ventas', marca: undefined })
  const html = filasWa([g, p], p.chat, String)
  assert.equal(html.match(/wa-fila activa/g).length, 1, 'solo uno queda marcado')
  assert.ok(html.indexOf('data-i="1" class="wa-fila activa"') > 0)
  assert.deepEqual(juntarChats([g, p], [{ nombre: 'Oficina' }, { nombre: 'Bodega' }]).map(llaveWa), [g.chat, p.chat, 'Bodega'], 'el de antes, sin llave, ya no se queda')
  assert.deepEqual(juntarChats([g], [g, p]).map(llaveWa), [g.chat, p.chat], 'el que no salió arriba se conserva')
})

test('con navegador real: grupo y persona con el mismo nombre', { skip: process.env.MESA_PRUEBA_NAVEGADOR !== '1' }, async (t) => {
  const html = fs.readFileSync(new URL('./whatsapp-falso.html', import.meta.url))
  const pagina = http.createServer((q, r) => (r.writeHead(200, { 'content-type': 'text/html' }), r.end(html)))
  await new Promise((r) => pagina.listen(0, '127.0.0.1', r))
  const db = abrirBase(':memory:')
  const id = Number(db.prepare("INSERT INTO puestos (nombre, whatsapp) VALUES ('Supervision', 1)").run().lastInsertRowid)
  const nav = crearGestorNavegador({ carpetaDatos: temporal(), canal: 'msedge', sinVentana: true })
  t.after(async () => (await nav.cerrarTodo?.(), pagina.close()))
  const wa = crearWhatsApp({ db, navegador: nav, url: `http://127.0.0.1:${pagina.address().port}/?nuevo&gemelos`, carpetaMedios: temporal(), traerUrl: async () => new Response('') })
  const l = await wa.chats(id, 40)
  const dos = l.filter((c) => c.nombre === 'Oficina')
  assert.equal(new Set(dos.map((c) => c.chat)).size, 2)
  assert.equal(l.find((c) => c.nombre === 'Ventas').chat, 'Ventas', 'los demás siguen con su nombre')
  const [grupo, persona] = dos.map((c) => c.chat)
  const p = await nav.pagina({ id: `puesto-${id}`, usuario: `puesto-${id}` })
  const abierto = () => p.evaluate(() => window.abiertos.at(-1))

  // Cada quien el suyo, de ida y de vuelta (con el otro, del mismo nombre, abierto).
  const vistos = {}
  for (const [chat, cual, esGrupo] of [[grupo, 'grupo-of', true], [persona, 'persona-of', false], [grupo, 'grupo-of', true]]) {
    const v = await wa.ver(id, chat)
    assert.equal(await abierto(), cual)
    assert.equal(v.grupo, esGrupo)
    assert.ok(v.mensajes.every((m) => m.tipo === 'aviso' || m.id.startsWith(cual)))
    vistos[cual] = v.mensajes.filter((m) => m.tipo !== 'aviso').map((m) => m.id)
  }
  // Fuera de la vista: hay que buscarlos, y la lista se mueve a media búsqueda.
  const lejos = () => p.evaluate(() => { document.getElementById('pane-side').scrollTop = 3000 })
  await lejos()
  await new Promise((r) => setTimeout(r, 200))
  await wa.ver(id, persona)
  assert.equal(await abierto(), 'persona-of')
  await lejos()
  await new Promise((r) => setTimeout(r, 200))
  await wa.ver(id, 'Horas extras')
  assert.equal(await abierto(), 'Horas extras')

  // En la lista solo hay un «Doble»; el buscador enseña además uno viejo. Al tocar el de la lista se abre ese (1.59.3).
  await assert.rejects(wa.ver(id, 'Doble'), /más de un chat/, 'sin haber visto la lista no se adivina')
  const fila = (await crearWhatsApp({ db, navegador: nav, url: `http://127.0.0.1:${pagina.address().port}/?nuevo&gemelos`, carpetaMedios: temporal(), traerUrl: async () => new Response('') }).masChats(id, 20)).chats.find((c) => c.nombre === 'Doble')
  assert.equal(fila.chat, 'Doble')
  const d = await wa.ver(id, 'Doble', { marca: fila.marca })
  assert.equal(await abierto(), 'doble-hoy')
  const [hoy, viejo] = (await wa.buscar(id, 'Doble')).map((c) => c.chat)
  assert.notEqual(hoy, viejo)
  await wa.ver(id, viejo)
  assert.equal(await abierto(), 'doble-viejo')
  await wa.ver(id, 'Doble', { abierto: true }) // con el otro abierto, regresa al suyo
  assert.equal(await abierto(), 'doble-hoy')
  await wa.enviar(id, 'Doble', 'al de hoy', '', true, '', [], d.mensajes.filter((m) => m.tipo !== 'aviso').map((m) => m.id))
  assert.equal(await p.evaluate(() => platicas['doble-viejo'].some((m) => m.yo && m.t === 'al de hoy')), false)
  assert.equal(await p.evaluate(() => platicas['doble-hoy'].at(-1).t), 'al de hoy')
  assert.match(filasWa((await wa.masChats(id, 20)).chats, 'Doble', String), /wa-fila activa/)

  // Solo el nombre, desde la pantalla: no se adivina.
  await assert.rejects(wa.ver(id, 'Oficina'), /más de un chat que se llama «Oficina»/)
  await assert.rejects(wa.enviar(id, 'Oficina', 'hola', '', true), /más de un chat/)

  // Al mandar: lo que se está viendo tiene que ser lo del chat abierto.
  const mios = () => p.evaluate(() => Object.fromEntries(Object.entries(platicas).map(([k, l]) => [k, l.filter((m) => m.yo).map((m) => m.t)])))
  await assert.rejects(wa.enviar(id, grupo, 'NO', '', true, '', [], vistos['persona-of']), /no es el que tienes en pantalla[\s\S]*Vuelve a tocarlo/)
  await wa.enviar(id, grupo, 'al grupo', '', true, '', [], vistos['grupo-of'])
  await wa.enviar(id, persona, 'a la persona', '', true, '', [], vistos['persona-of'])
  // La IA lo pide por tipo.
  assert.match(await wa.enviar(id, 'Oficina', 'de la IA', 'grupo'), /\(grupo\)/)
  const m = await mios()
  assert.deepEqual(m['grupo-of'].slice(-2), ['al grupo', 'de la IA'])
  assert.equal(m['persona-of'].at(-1), 'a la persona')
  assert.ok(!Object.values(m).flat().includes('NO') && !Object.values(m).flat().includes('hola'))
})
