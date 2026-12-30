// Consultar todo el WhatsApp de otro puesto, solo leer, y buscar en los mensajes de todos los chats (1.57).
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { crearUsuario } from '../src/auth.js'
import { abrirBase } from '../src/db.js'
import { herramientasPara } from '../src/herramientas.js'
import { armar } from '../src/iniciar.js'
import { crearGestorNavegador } from '../src/navegador.js'
import { crearWhatsApp } from '../src/whatsapp.js'

const temporal = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wa157-'))
const REAL = { skip: process.env.MESA_PRUEBA_NAVEGADOR !== '1' }

test('el permiso lo da un administrador, deja leer todo y nunca escribir', async (t) => {
  const db = abrirBase(':memory:')
  const clave = crypto.randomBytes(9).toString('hex')
  for (const [usuario, rol] of [['jefa', 'admin'], ['mayra', 'miembro'], ['otra', 'miembro']]) crearUsuario(db, { usuario, nombre: usuario, clave, rol })
  const de = (u) => db.prepare('SELECT * FROM usuarios WHERE usuario = ?').get(u)
  const [sup, otro] = ['Supervision', 'Bancos'].map((n) => Number(db.prepare('INSERT INTO puestos (nombre, whatsapp) VALUES (?, 1)').run(n).lastInsertRowid))
  const vueltas = []
  const obrero = {
    nombre: 'x', modelo: 'x',
    chat: async (o) => {
      vueltas.push(o)
      return { texto: /Clasifica la petici/.test(o.system) ? '{"ruta":"herramientas","grupos":["whatsapp"],"skills":[]}' : 'Listo.', llamadas: [], uso: { entrada: 0, salida: 0, cache_lectura: 0, cache_escritura: 0 }, modelo: 'x', fin: 'stop' }
    },
  }
  const { servidor, orquestador, whatsapp } = armar({ puerto: 0, host: '127.0.0.1', datos: temporal(), modo: 'auto', ahorro: true, carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }, { db, cabeza: obrero, obrero, navegador: { pagina: async () => { throw new Error('sin navegador') } } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  t.after(() => servidor.close())
  const base = `http://127.0.0.1:${servidor.address().port}`
  const asignar = async (quien, dar) => {
    const cookie = (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'x-mesa': '1' }, body: JSON.stringify({ usuario: quien, clave }) })).headers.get('set-cookie').split(';')[0]
    return (await fetch(`${base}/api/admin/puestos/${sup}/asignar`, { method: 'POST', headers: { cookie, 'x-mesa': '1', 'content-type': 'application/json' }, body: JSON.stringify({ tipo: 'consulta', valor: de('mayra').id, dar }) })).status
  }
  assert.throws(() => whatsapp.permitidoLeer(de('mayra'), 'Supervision'), /No tienes acceso/)
  assert.equal(await asignar('mayra', true), 403, 'nadie se lo da a sí mismo')
  assert.equal(await asignar('jefa', true), 200)
  assert.equal(whatsapp.permitidoLeer(de('mayra'), 'supervisión').id, sup)
  assert.throws(() => whatsapp.permitido(de('mayra'), 'Supervision'), /No tienes acceso/, 'para escribir o verlo en la pestaña, no')
  assert.throws(() => whatsapp.permitidoLeer(de('mayra'), otro), /No tienes acceso/)
  assert.throws(() => whatsapp.permitidoLeer(de('otra'), sup), /No tienes acceso/)

  const nombres = (x) => herramientasPara({ puede_navegador: 0 }, ['whatsapp'], x).map((h) => h.nombre)
  assert.deepEqual(nombres({ wa_mio: false, wa_consulta: 1 }), ['whatsapp_chats', 'whatsapp_leer', 'whatsapp_buscar_mensajes'])
  assert.ok(nombres({ whatsapp: 1 }).includes('whatsapp_enviar'))
  assert.deepEqual(nombres({ wa_mio: false }), [])
  const enviar = herramientasPara(de('mayra'), ['whatsapp'], { wa_mio: true, wa_consulta: 1 }).find((h) => h.nombre === 'whatsapp_enviar')
  await assert.rejects(enviar.ejecutar({ puesto: 'Supervision', chat: 'x', texto: 'x' }, { usuario: de('mayra'), whatsapp }), /No tienes acceso/)

  const conv = Number(db.prepare('INSERT INTO conversaciones (usuario_id, titulo) VALUES (?, ?)').run(de('mayra').id, 'x').lastInsertRowid)
  await orquestador.preguntar({ usuario: de('mayra'), conversacionId: conv, texto: 'según el chat de fondo aguascalientes dame lo de diciembre' })
  assert.match(vueltas.at(-1).mensajes[0].texto, /PUEDE CONSULTAR TODO EL WHATSAPP DE: Supervision/)
  assert.match(vueltas.at(-1).system, /«Supervision»; ponlo en «puesto»[\s\S]*whatsapp_buscar_mensajes/)
  assert.equal(await asignar('jefa', false), 200)
  assert.throws(() => whatsapp.permitidoLeer(de('mayra'), 'Supervision'), /No tienes acceso/)
})

test('con navegador real: busca en los mensajes de todos los chats y deja la lista como estaba', REAL, async (t) => {
  const html = fs.readFileSync(new URL('./whatsapp-falso.html', import.meta.url))
  const pagina = http.createServer((q, r) => (r.writeHead(200, { 'content-type': 'text/html' }), r.end(html)))
  await new Promise((r) => pagina.listen(0, '127.0.0.1', r))
  const db = abrirBase(':memory:')
  const id = Number(db.prepare("INSERT INTO puestos (nombre, whatsapp) VALUES ('Supervision', 1)").run().lastInsertRowid)
  const nav = crearGestorNavegador({ carpetaDatos: temporal(), canal: 'msedge', sinVentana: true })
  t.after(async () => (await nav.cerrarTodo?.(), pagina.close()))
  const wa = crearWhatsApp({ db, navegador: nav, url: `http://127.0.0.1:${pagina.address().port}/?nuevo`, carpetaMedios: temporal(), traerUrl: async () => new Response('') })
  const antes = (await wa.chats(id, 5)).map((c) => c.nombre)
  const r = await wa.buscarMensajes(id, 'papelería')
  assert.deepEqual(r.mensajes.map((m) => [m.chat, m.hora]), [['Fondo Aguascalientes', '12/12/2026'], ['Gerencia', 'ayer']])
  assert.match(r.mensajes[0].texto, /Gasto de papelería \$120/)
  assert.deepEqual((await wa.buscarMensajes(id, 'zzzz')).mensajes, [])
  assert.deepEqual((await wa.chats(id, 5)).map((c) => c.nombre), antes)
  await assert.rejects(wa.buscarMensajes(id, ' '), /Falta qué buscar/)
})
