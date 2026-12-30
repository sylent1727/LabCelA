// Ventas y permisos (1.56.8): sin permiso se dice cuál falta; la IA solo ofrece lo que hay, y una tarea de ventas lleva su app.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { crearUsuario } from '../src/auth.js'
import { abrirBase } from '../src/db.js'
import { armar } from '../src/iniciar.js'
import { PREGUNTA_DE_VENTAS, PUNTO_VENTA } from '../src/punto-venta.js'

test('permiso que falta, lo que sí puede hacer y tareas de ventas', async (t) => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'v1568-'))
  const tickets = path.join(datos, 'tickets')
  fs.mkdirSync(tickets)
  const db = abrirBase(':memory:')
  const clave = crypto.randomBytes(9).toString('hex')
  crearUsuario(db, { usuario: 'jefa', nombre: 'Jefa', clave, rol: 'admin' })
  crearUsuario(db, { usuario: 'mayra', nombre: 'Mayra', clave, rol: 'miembro' })
  const mayra = db.prepare("SELECT * FROM usuarios WHERE usuario = 'mayra'").get()
  const vueltas = []
  const obrero = {
    nombre: 'x', modelo: 'x',
    chat: async (o) => {
      vueltas.push(o)
      const uso = { entrada: 0, salida: 0, cache_lectura: 0, cache_escritura: 0 }
      const texto = /Clasifica la petici/.test(o.system) ? '{"ruta":"herramientas","grupos":[],"skills":[],"pedido":""}' : 'Listo.\nRESULTADO: bien'
      return { texto, llamadas: [], uso, modelo: 'x', fin: 'stop' }
    },
  }
  const responde = async () => new Response(JSON.stringify({ data: [{ _id: 's1', name: 'CCF Aguascalientes' }] }), { status: 200 })
  const { servidor, orquestador, ajustes } = armar({ puerto: 0, host: '127.0.0.1', datos, modo: 'auto', ahorro: true, carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }, { db, cabeza: obrero, obrero, fetch: responde })
  ajustes.guardarGeneral({ carpeta_tickets: tickets })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  t.after(() => servidor.close())
  const base = `http://127.0.0.1:${servidor.address().port}`
  const cookie = (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'x-mesa': '1' }, body: JSON.stringify({ usuario: 'jefa', clave }) })).headers.get('set-cookie').split(';')[0]
  const pedir = async (ruta, cuerpo) => {
    const r = await fetch(`${base}${ruta}`, { method: 'POST', headers: { cookie, 'x-mesa': '1', 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) })
    assert.equal(r.status, 200)
    return r.json()
  }
  const conv = () => Number(db.prepare('INSERT INTO conversaciones (usuario_id, titulo) VALUES (?, ?)').run(mayra.id, 'x').lastInsertRowid)
  const di = async (texto, mas = {}) => {
    vueltas.length = 0
    await orquestador.preguntar({ usuario: mayra, conversacionId: conv(), texto, ...mas })
    return vueltas
  }
  const CORTES = 'Me puedes indicar los cortes de todo diciembre en Aguascalientes'
  const REPORTE = 'Dame el reporte de ventas de ayer. Efectivo: tabla cruce_cortes (pv_cierre).'
  const tarea = { pasos: 5, tope: 1, parar: () => false }
  assert.ok(PREGUNTA_DE_VENTAS(CORTES))

  assert.doesNotMatch((await di(CORTES))[0].mensajes[0].texto, /PERMISO QUE LE FALTA/, 'sin la app conectada no hay permiso que pedir')
  await pedir('/api/admin/punto-venta', { llave: 'l'.repeat(30) })
  assert.match((await di(CORTES))[0].mensajes[0].texto, /PERMISO QUE LE FALTA[\s\S]*Quién lo puede consultar/)
  assert.match((await di(REPORTE, { tarea })).at(-1).mensajes[0].texto, /PERMISO QUE LE FALTA/)
  assert.doesNotMatch((await di('hola, redáctame un saludo formal'))[0].mensajes[0].texto, /PERMISO QUE LE FALTA/)

  await pedir('/api/admin/punto-venta/persona', { usuario_id: mayra.id, dar: true })
  const con = await di(CORTES)
  assert.equal(con.length, 1, 'va directo, sin clasificar')
  assert.doesNotMatch(con[0].mensajes[0].texto, /PERMISO QUE LE FALTA/)
  const deTarea = (await di(REPORTE, { tarea })).at(-1)
  assert.ok(deTarea.herramientas.some((h) => h.nombre === 'api_sumar'), 'aunque la clasificación no puso grupos')
  assert.match(deTarea.system, /cruce_cortes = \/cashsession; pv_cierre = closing_cash_mxn/)

  const puede = (await di('no entiendo, entonces qué más puedes hacer?'))[0].mensajes[0].texto
  assert.match(puede, /LO QUE SÍ PUEDES HACER[\s\S]*Punto de venta/)
  assert.doesNotMatch(puede, /tickets de la empresa|documentos que le compartieron/)
  fs.writeFileSync(path.join(tickets, 'uno.txt'), 'x')
  assert.match((await di('en qué me ayudas entonces?'))[0].mensajes[0].texto, /Revisar los tickets/)
  assert.match(PUNTO_VENTA.documentacion, /Hitch = enganche/)
})
