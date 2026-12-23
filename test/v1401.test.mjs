// 1.40.1: el gestor de IAs del VPS (src/gestor.js), con un gestor simulado que contesta con el formato del de verdad.
import test from 'node:test'
import assert from 'node:assert/strict'
import { crearAjustes } from '../src/ajustes.js'
import { abrirBase } from '../src/db.js'
import { crearGestor, soloJson } from '../src/gestor.js'
import { crearProveedores } from '../src/proveedores.js'

const MODELOS = ['texto', 'grande', 'deepinfra/deepseek-ai/DeepSeek-V4.1-Flash', 'claude-api-1/claude-opus-5-5', 'claude-api-1/claude-sonnet-5-5', 'claude-api-1/claude-haiku-5-5', 'claude-api-2/claude-opus-5-5', 'claude-api-2/claude-sonnet-5-5', 'claude-api-2/claude-haiku-5-5', 'openrouter/deepseek/deepseek-v4.1-flash']
function simulado({ contesta, llaveBuena = null, modelos = MODELOS, salud = { ok: true, gestor: '2.21' } }) {
  const pedidos = []
  const f = async (url, o = {}) => {
    const ruta = new URL(url).pathname
    const llave = o.headers?.authorization?.replace('Bearer ', '') || null
    if (ruta === '/salud') return Response.json(salud)
    if (llaveBuena && llave !== llaveBuena) return Response.json({ error: { type: 'token', message: 'llave no válida' } }, { status: 401 })
    if (ruta === '/v1/models') return Response.json({ data: modelos.map((id) => ({ id })) })
    const c = JSON.parse(o.body)
    pedidos.push(c)
    const r = contesta(c)
    if (r.error) return Response.json({ error: r.error }, { status: r.estado })
    return Response.json({ choices: [{ message: { content: r.texto } }], usage: { prompt_tokens: 100, completion_tokens: 10 }, gestor: { proveedor: c.model.split('/')[0], costo_usd: r.usd } })
  }
  return { f, pedidos }
}
async function montar(opciones, llave) {
  const db = abrirBase(':memory:')
  const ajustes = crearAjustes(db)
  if (llave) ajustes.guardarLlave('gestor', llave)
  const s = simulado(opciones)
  const gestor = crearGestor({ url: 'http://127.0.0.1:8777', llave: () => ajustes.llave('gestor'), fetch: s.f })
  await gestor.refrescar()
  const codex = []
  const ventanas = { agentesConCodex: () => ['mesa'], pedirAgente: async () => { codex.push(1); return { texto: '{"texto":"desde Codex","llamadas":[]}' } } }
  return { ajustes, gestor, codex, pedidos: s.pedidos, p: crearProveedores({ ajustes, db, ventanas, gestor }) }
}
const pregunta = { system: 'Sistema', mensajes: [{ rol: 'user', texto: 'hola' }] }

test('sin pegar llaves usa el Claude del gestor, reparte entre las dos llaves y nunca pide un proveedor de paga', async () => {
  const m = await montar({ contesta: () => ({ texto: 'Claro.', usd: 0.5 }) })
  assert.equal(m.p.obrero.nombre, 'claude-api-1')
  const r = await m.p.obrero.chat(pregunta)
  assert.deepEqual([r.texto, r.usd, r.modelo], ['Claro.', 0, 'credito/claude-sonnet-5-5'])
  await m.p.obrero.chat({ ...pregunta, auto: true })
  assert.deepEqual(m.pedidos.map((x) => [x.model, x.prioridad, x.respaldo, x.quien]), [['claude-api-1/claude-sonnet-5-5', 'interactiva', false, 'labcel-ia'], ['claude-api-2/claude-haiku-5-5', 'fondo', false, 'labcel-ia']])
  assert.deepEqual(m.p.creditos.estado().map((x) => [x.quien, x.gastado, x.usd]), [['claude-api-1', 0.5, 100], ['claude-api-2', 0.5, 100]])
  assert.equal(m.codex.length, 0)
  m.ajustes.guardarGeneral({ creditos: { gestor: false } })
  await m.p.obrero.chat(pregunta)
  assert.equal(m.codex.length, 1, 'apagado: Codex, como siempre')
})

test('usa herramientas y respeta el tope que se calcula cuando el gestor no dice el costo', async () => {
  const m = await montar({ contesta: () => ({ texto: 'Voy a buscar:\n```json\n{"texto":"","llamadas":[{"nombre":"buscar","args":{"q":"a16"}}]}\n```' }) })
  const r = await m.p.obrero.chat({ ...pregunta, herramientas: [{ nombre: 'buscar', descripcion: 'd', parametros: { type: 'object' } }] })
  assert.deepEqual(r.llamadas.map((c) => [c.nombre, c.args]), [['buscar', { q: 'a16' }]])
  assert.ok(m.p.creditos.estado()[0].gastado > 0)
})

test('si las dos llaves llegan a su tope sigue Codex, sin insistir', async () => {
  const m = await montar({ contesta: () => ({ estado: 429, error: { type: 'tope_diario', message: 'se llegó al tope de hoy' } }) })
  assert.equal((await m.p.obrero.chat(pregunta)).texto, 'desde Codex')
  assert.equal((await m.p.obrero.chat(pregunta)).texto, 'desde Codex')
  assert.equal(m.pedidos.length, 2)
  assert.deepEqual(m.p.creditos.estado().map((x) => x.sin_saldo), [true, true])
})

test('si el gestor pide llave se avisa; con la llave de LabCel funciona', async () => {
  const sin = await montar({ contesta: () => ({ texto: 'ok' }), llaveBuena: 'llave-de-labcel' })
  assert.deepEqual(sin.p.creditos.gestor(), { hay: true, error: 'llave' })
  assert.equal((await sin.p.obrero.chat(pregunta)).texto, 'desde Codex')
  const con = await montar({ contesta: () => ({ texto: 'ok' }), llaveBuena: 'llave-de-labcel' }, 'llave-de-labcel')
  assert.equal((await con.p.obrero.chat(pregunta)).texto, 'ok')
})

test('otro programa en ese puerto no es el gestor; OpenAI entra solo cuando el gestor lo ofrezca', async () => {
  const otro = await montar({ contesta: () => ({}), salud: { ok: true } })
  assert.deepEqual(otro.p.creditos.gestor(), { hay: false, error: null })
  const g = await montar({ contesta: () => ({ texto: 'ok' }), modelos: [...MODELOS, 'openai-api/gpt-6.2-sol', 'openai-api/gpt-6-luna'] })
  const x = g.gestor.fuente('openai-api')
  assert.deepEqual([x.nombre, x.usd, x.modelo, x.modelo_auto], ['OpenAI', 70, 'openai-api/gpt-6.2-sol', 'openai-api/gpt-6-luna'])
})

test('soloJson: JSON limpio, con cerca, con texto antes o sin JSON', () => {
  assert.equal(soloJson('{"texto":"a"}'), '{"texto":"a"}')
  assert.equal(soloJson('Aquí va:\n{"texto":"a"} listo'), '{"texto":"a"}')
  assert.deepEqual(JSON.parse(soloJson('Hola {nombre}')), { texto: 'Hola {nombre}', llamadas: [] })
})
