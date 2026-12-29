// El Chat más limpio y rápido (1.54.1): un renglón de avance, y las preguntas de ventas van directo a su app con lo que ya se sabe de ella.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import test from 'node:test'
import { armar } from '../src/iniciar.js'
import { crearUsuario } from '../src/auth.js'
import { abrirBase } from '../src/db.js'
import { PREGUNTA_DE_VENTAS } from '../src/punto-venta.js'
import { fraseDeAvance } from '../public/avance-chat.js'

test('el avance se dice en palabras, sin nombres de herramientas ni datos', () => {
  const api = { tipo: 'herramienta', tarea: 1, nombre: 'api_sumar', args: '{"conector":"Punto de venta","ruta":"/sale?desde=2026-12-28"}' }
  assert.equal(fraseDeAvance(api), 'Consultando «Punto de venta»…')
  assert.equal(fraseDeAvance({ tipo: 'herramienta', nombre: 'algo_raro', args: '{}' }), 'Trabajando en eso…')
  for (const x of [{ tipo: 'ruta', ruta: 'herramientas' }, { tipo: 'estado', texto: 'Trabajando…' }, { tipo: 'estado', texto: 'Modo ahorro: lo resuelve Codex.' }]) assert.equal(fraseDeAvance(x), '')
  assert.equal(fraseDeAvance({ tipo: 'estado', texto: 'Buscando en internet… (como medio minuto)' }), 'Buscando en internet… (como medio minuto)')
})

test('qué preguntas van directo al punto de venta', () => {
  for (const t of ['cuantas ventas hubo en total el dia de ayer en ags?', 'y de villas el 27/12 de cuanto fue el corte?', 'cuánto vendió Tepic hoy', 'qué hay en inventario de Ixtlán']) assert.ok(PREGUNTA_DE_VENTAS(t), t)
  for (const t of ['mándale a Karina el corte de ayer', 'hazme un excel con las ventas', 'cuántas horas extras tiene Caro', 'qué dijeron del corte en el grupo', 'hola', 'cómo van los bots de ventas, cuántos escribieron']) assert.ok(!PREGUNTA_DE_VENTAS(t), t)
})

test('una pregunta de ventas: sin clasificar, con las sucursales y los campos ya puestos', async (t) => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'chat1541-'))
  const db = abrirBase(':memory:')
  const clave = crypto.randomBytes(9).toString('hex')
  crearUsuario(db, { usuario: 'jefa', nombre: 'Jefa', clave, rol: 'admin' })
  const vueltas = []
  const obrero = {
    nombre: 'x', modelo: 'x',
    chat: async (o) => {
      vueltas.push(o)
      const uso = { entrada: 0, salida: 0, cache_lectura: 0, cache_escritura: 0 }
      if (vueltas.length === 1) return { texto: '', llamadas: [{ id: '1', nombre: 'api_sumar', args: { conector: 'Punto de venta', ruta: '/sale?desde=2026-12-28&hasta=2026-12-28', filtro: '{"franchiseLocation":"s1"}' } }], uso, modelo: 'x', fin: 'tool' }
      return { texto: 'Hubo 1 venta.', llamadas: [], uso, modelo: 'x', fin: 'stop' }
    },
  }
  const rutas = []
  const responde = async (url) => {
    const u = new URL(url)
    rutas.push(u.pathname.split('/').pop())
    const j = { franchiselocation: { data: [{ _id: 's1', name: 'CCF Aguascalientes', telefono: '449000' }] }, sale: { data: [{ _id: 'v1', franchiseLocation: 's1', total: 150 }] }, cashsession: { data: [{ _id: 'c1', cashTotal: 1000 }] }, indice: { ok: 1 } }[u.pathname.split('/').pop()]
    return new Response(JSON.stringify(j), { status: 200 })
  }
  const { servidor } = armar({ puerto: 0, host: '127.0.0.1', datos, modo: 'auto', ahorro: true, carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }, { db, cabeza: obrero, obrero, fetch: responde })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  t.after(() => servidor.close())
  const base = `http://127.0.0.1:${servidor.address().port}`
  const cookie = (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'x-mesa': '1' }, body: JSON.stringify({ usuario: 'jefa', clave }) })).headers.get('set-cookie').split(';')[0]
  const pedir = (ruta, cuerpo) => fetch(`${base}${ruta}`, { method: 'POST', headers: { cookie, 'x-mesa': '1', 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) })
  assert.equal((await pedir('/api/admin/punto-venta', { llave: 'l'.repeat(30) })).status, 200)
  const { id } = await (await pedir('/api/conversaciones', {})).json()
  const salida = await (await pedir(`/api/conversaciones/${id}/preguntar`, { texto: 'cuantas ventas hubo ayer en ags?' })).text()
  assert.match(salida, /Hubo 1 venta/)
  assert.equal(vueltas.length, 2, 'ni una vuelta para clasificar ni para averiguar nombres')
  assert.equal(vueltas[0].pronto, true)
  assert.match(vueltas[0].system, /SUCURSALES \(nombre = id\): CCF Aguascalientes = s1/)
  assert.match(vueltas[0].system, /CAMPOS de \/sale: .*franchiseLocation, total/)
  assert.ok(!vueltas[0].system.includes('449000') && !vueltas[0].system.includes('150'), 'solo nombres de campos, ningún dato')
  assert.deepEqual(rutas.filter((r) => r === 'franchiselocation').length, 1)
})

test('el agente: «pronto» es el modelo de siempre pensando poco', async () => {
  const { codexConLigero } = createRequire(import.meta.url)('../agente-ventanas/ventanas.js')
  const con = []
  await codexConLigero({ prompt: 'x', pronto: true }, async (o) => (con.push(o.extra), { codigo: 0, salida: 'ok' }))
  assert.ok(con[0].includes('model_reasoning_effort="low"') && !con[0].includes('-m'))
})
