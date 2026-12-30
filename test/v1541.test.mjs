// WhatsApp al instante (1.54.1): chats ya leídos, turnos, ir a lo citado, archivos, etiquetar y la página sin nombres de iconos.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { abrirBase } from '../src/db.js'
import { crearGestorNavegador } from '../src/navegador.js'
import { crearWhatsApp } from '../src/whatsapp.js'
import { marcarMensaje, traerArchivo } from '../src/whatsapp-medios.js'
import { buscarCitado } from '../public/citado.js'
import { arrobaDe, globosWa, personasPara } from '../public/whatsapp-vista.js'

const temporal = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wa1541-'))
const REAL = { skip: process.env.MESA_PRUEBA_NAVEGADOR !== '1' }
async function montar(t, extra = {}) {
  const html = fs.readFileSync(new URL('./whatsapp-falso.html', import.meta.url))
  const pagina = http.createServer((q, r) => (r.writeHead(200, { 'content-type': 'text/html' }), r.end(html)))
  await new Promise((r) => pagina.listen(0, '127.0.0.1', r))
  const db = abrirBase(':memory:')
  const id = Number(db.prepare("INSERT INTO puestos (nombre, whatsapp) VALUES ('Supervision', 1)").run().lastInsertRowid)
  const nav = crearGestorNavegador({ carpetaDatos: temporal(), canal: 'msedge', sinVentana: true })
  t.after(async () => (await nav.cerrarTodo?.(), pagina.close()))
  const wa = crearWhatsApp({ db, navegador: nav, url: `http://127.0.0.1:${pagina.address().port}/?nuevo`, carpetaMedios: temporal(), traerUrl: async () => new Response(''), ...extra })
  return { wa, id, pg: () => nav.pagina({ id: `puesto-${id}`, usuario: `puesto-${id}` }) }
}

test('a cuál mensaje se refiere una cita', () => {
  const l = [
    { id: 1, autor: 'Ana', texto: 'buenos *días* a todos' }, { id: 2, tipo: 'foto', texto: '' }, { id: 3, mio: true, texto: 'ok' },
    { id: 4, autor: 'Luis', tipo: 'archivo', texto: 'van', archivo: 'Cortes.xlsx' }, { id: 5, autor: 'Luis', texto: 'ok' },
  ]
  const cual = (autor, texto) => buscarCitado(l, { autor, texto })?.id
  assert.equal(cual('Ana', 'buenos días a…'), 1)
  assert.equal(cual('Ana', ''), 2, 'una foto sin texto, aunque el nombre solo venga en el primero de la tanda')
  assert.equal(cual('Ana', 'Foto'), 2)
  assert.deepEqual([cual('Tú', 'ok'), cual('Luis', 'ok')], [3, 5])
  assert.equal(cual('Luis', 'Cortes.xlsx'), 4)
  assert.equal(cual('Luis', 'nada de eso'), undefined)
})

test('etiquetar: qué se está escribiendo y a quién se ofrece', () => {
  assert.equal(arrobaDe('hola @bla', 9), 'bla')
  assert.equal(arrobaDe('@', 1), '')
  assert.equal(arrobaDe('correo@bla', 10), null, 'una dirección de correo no es una etiqueta')
  assert.equal(arrobaDe('hola @bla', 4), null)
  assert.deepEqual(personasPara(['Blanca Carreño', 'Ana Blas', 'Luis'], 'BLA'), ['Blanca Carreño', 'Ana Blas'])
  const h = globosWa([{ id: 'a', autor: 'Ana', tipo: 'archivo', archivo: 'Cortes.xlsx', texto: 'aquí van', hora: '', fecha: '' }], { esc: String, fotos: new Map() })
  assert.match(h, /<b>Cortes\.xlsx<\/b>[\s\S]*<span>aquí van<\/span>/)
})

test('con navegador real: el WhatsApp nuevo (palomitas, fotos, stickers, archivos y etiquetas)', REAL, async (t) => {
  const { wa, id, pg } = await montar(t)
  const v = await wa.ver(id, 'Avisos Redes')
  assert.equal(v.mensajes.find((x) => x.texto === 'Sí, llegó completo').visto, 'leido')
  assert.equal(v.mensajes.find((x) => x.texto.startsWith('Gracias')).visto, 'enviado')
  assert.match(v.mensajes.find((x) => x.texto.startsWith('Listo')).cara, /^[a-f0-9]{32}$/)
  assert.equal(v.mensajes.filter((x) => x.cara).length, 1, 'la foto es solo de quien está a su altura')
  assert.equal(v.mensajes.at(-1).borrado, true)
  const st = await wa.stickers(id, 'Avisos Redes')
  assert.equal(st.length, 2)
  assert.equal(wa.medioGuardado(id, st[0].clave).tipo, 'image/webp')

  // Etiquetar: la lista completa, y al mandar se elige a la persona de verdad; con dos iguales o si no está, no sale nada.
  const gente = await wa.personas(id, 'Avisos Redes')
  assert.ok(gente.includes('Pedro Gómez') && gente.includes('Vendedora 30'), gente.join())
  const p = await pg()
  assert.equal(await p.evaluate(() => document.getElementById('escribe').innerText.trim()), '')
  await wa.enviar(id, 'Avisos Redes', 'hola @Pedro Gómez y @Laura ya\nquedó', '', true, '', ['Laura', 'Pedro Gómez'])
  assert.deepEqual(await p.evaluate(() => window.etiquetas), ['Pedro Gómez', 'Laura'])
  const leer = async () => (await wa.ver(id, 'Avisos Redes', { abierto: true })).mensajes.filter((x) => x.texto !== 'esto llegó solo')
  assert.equal((await leer()).at(-1).texto.replace(/\s+/g, ' '), 'hola @Pedro Gómez y @Laura ya quedó')
  const cuantos = (await leer()).length
  await assert.rejects(wa.enviar(id, 'Avisos Redes', 'oye @Karina Ortega', '', true, '', ['Karina Ortega']), /más de una persona[\s\S]*no mandé nada/)
  await assert.rejects(wa.enviar(id, 'Avisos Redes', 'oye @Nadie', '', true, '', ['Nadie']), /no mandé nada/)
  assert.equal((await leer()).length, cuantos)
  assert.equal(await p.evaluate(() => document.getElementById('escribe').innerText.trim()), '')

  // Archivos: el que pregunta antes de bajar, el que trae comentario y el que no se puede.
  const m = (await wa.ver(id, 'Medios')).mensajes
  const [acta, cortes, secreto] = ['Acta administrativa.docx', 'Cortes.xlsx', 'Secreto.pdf'].map((n) => m.find((x) => x.archivo === n))
  assert.equal(cortes.texto, 'aquí van los cortes')
  assert.equal((await wa.medio(id, 'Medios', acta.id, 'archivo')).nombre, 'Acta administrativa.docx')
  assert.equal((await wa.medio(id, 'Medios', cortes.id, 'archivo')).nombre, 'Cortes.xlsx')
  assert.equal((await wa.medio(id, 'Medios', m[0].id, 'foto')).tipo, 'image/jpeg')
  // Un video de verdad (1.54.5): la miniatura va de fondo (o no hay) y arriba dice quién lo mandó. No es un mensaje «Victoria T».
  const [con, sin] = ['false_9', 'false_0'].map((x) => m.find((y) => y.id === x))
  for (const x of [con, sin]) assert.deepEqual([x.tipo, x.dura, x.autor, x.texto], ['video', '0:13', 'Victoria T', ''])
  assert.deepEqual(['false_4', 'false_6'].map((x) => m.find((y) => y.id === x).tipo), ['audio', 'audio'], 'una nota de voz sin icono también trae solo lo que dura')
  assert.deepEqual([!!con.foto?.datos, con.raro, sin.foto, sin.raro], [true, undefined, undefined, 'video'])
  assert.deepEqual([(await wa.medio(id, 'Medios', con.id, 'video')).nombre, (await wa.medio(id, 'Medios', sin.id, 'video')).nombre], ['VID9.mp4', 'VID0.mp4'])
  assert.match(await wa.formaDe(id, '#main [data-labcel-raro="video"]'), /svg/)
  assert.deepEqual(await wa.medio(id, 'Avisos Redes', 'x', 'foto', { solo: true }), { ocupado: true }, 'una que se pide sola no cambia de chat')
  await marcarMensaje(p, secreto.id)
  await assert.rejects(traerArchivo(p, 'archivo', { esperaMs: 20500 }).then((r) => r.descarga), (e) => e.pistas.join().includes('title~descargar') && !/secreto/i.test(e.pistas.join()))
})

test('con navegador real: los chats salen de memoria, sin abrir los pendientes, y lo citado se busca solo', REAL, async (t) => {
  const { wa, id, pg } = await montar(t, { adelantar: true, esperaAdelanto: 50 })
  await wa.ver(id, 'Gerencia')
  assert.equal(wa.guardada(id, 'Supervisión CCF'), null)
  await wa.chats(id, 40)
  const p = await pg()
  const abiertos = () => p.evaluate(() => window.abiertos)
  for (let i = 0; i < 200 && ((await abiertos()).length < 5 || (await p.locator('#main').count())); i++) await new Promise((r) => setTimeout(r, 100))
  const l = await abiertos()
  assert.ok(l.includes('Supervisión CCF') && l.includes('Sucursal 2'), l.join())
  assert.ok(!l.includes('Avisos Redes'), 'uno con mensajes sin leer no se abre solo')
  assert.equal(await p.locator('#main').count(), 0, 'el que estaba abierto tiene pendientes: no se vuelve a abrir, se cierra')
  const g = wa.guardada(id, 'Supervisión CCF')
  assert.equal(g.guardada, true)
  assert.ok(g.mensajes.length > 5 && g.mensajes.some((m) => m.foto?.datos))
  const claves = g.mensajes.filter((m) => m.foto).map((m) => m.foto.clave)
  assert.ok(wa.guardada(id, 'Supervisión CCF', claves).mensajes.every((m) => !m.foto?.datos), 'las fotos que ya tiene no se repiten')

  // Tres toques seguidos: el de en medio ya no se abre.
  const r = await Promise.allSettled(['Sucursal 1', 'Sucursal 2', 'Sucursal 3'].map((c, i) => wa.ver(id, c, { vista: 'v', turno: i + 1 })))
  assert.deepEqual([r[1].status, r[2].status], ['rejected', 'fulfilled'])

  const b = await wa.ver(id, 'Bodega')
  const cita = { autor: 'Caro', texto: 'reporte 20', id: b.mensajes.at(-1).id }
  assert.equal(buscarCitado(b.mensajes, cita), undefined)
  const con = await wa.ver(id, 'Bodega', { abierto: true, antes: true, hasta: cita })
  assert.equal(buscarCitado(con.mensajes, cita).texto, 'reporte 20')
})
