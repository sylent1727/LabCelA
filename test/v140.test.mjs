// 1.40: crédito mensual de los planes, límite del plan de Codex y ciudades de los bots.
import test from 'node:test'
import assert from 'node:assert/strict'
import { crearAjustes } from '../src/ajustes.js'
import { abrirBase } from '../src/db.js'
import { crearCreditos, periodo } from '../src/creditos.js'
import { conLimite, textoVuelve, vuelveCuando } from '../src/limite-plan.js'
import { proveedorClaude, proveedorOpenAI } from '../src/llm.js'
import { crearProveedores } from '../src/proveedores.js'
import { fechaSql } from '../src/zona.js'
import { limpiarPropuestas } from '../src/bots-platica.js'
import { campoCiudades, leerCiudades, lineaCiudad } from '../public/bots-perfiles.js'

const AVISO = "Codex no pudo contestar: ERROR: You've hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at Dec 26th, 2026 3:58 PM."
const uso = { entrada: 1e6, salida: 0, cache_lectura: 0, cache_escritura: 0 }

test('el aviso del límite de Codex se entiende con fecha, con hora y con «in»', () => {
  const ahora = new Date(2026, 11, 23, 16, 0).getTime()
  assert.equal(vuelveCuando(AVISO, ahora), new Date(2026, 11, 26, 15, 58).getTime())
  assert.equal(vuelveCuando('usage limit… try again at 3:58 PM.', ahora), new Date(2026, 11, 24, 15, 58).getTime())
  assert.equal(vuelveCuando('usage limit… try again at 5:00 PM.', ahora), new Date(2026, 11, 23, 17, 0).getTime())
  assert.equal(vuelveCuando('usage limit. Try again in 2 days 3 hours 5 minutes.', ahora), ahora + 2 * 86400e3 + 3 * 3600e3 + 5 * 60e3)
  assert.equal(vuelveCuando('usage limit, try again at Jan 2nd, 9:00 AM', ahora), new Date(2027, 0, 2, 9, 0).getTime())
  assert.equal(vuelveCuando('usage limit', ahora), ahora + 3600e3)
  assert.equal(vuelveCuando('Codex no devolvió el JSON esperado.', ahora), 0)
  assert.match(textoVuelve(new Date(2026, 11, 26, 15, 58).getTime(), ahora), /26 de diciembre a las 3:58/)
})

test('con el plan al límite se avisa en español y no se insiste; otra pregunta cada 10 minutos sí prueba', async () => {
  let t = new Date(2026, 11, 23, 16, 0).getTime()
  let veces = 0
  let falla = AVISO
  const p = conLimite({ nombre: 'codex', modelo: 'codex-plan', chat: async () => { veces++; if (falla) throw new Error(falla); return { texto: 'ok' } } }, () => t)
  await assert.rejects(p.chat({}), /llegó a su límite de uso y vuelve el 26 de diciembre/)
  assert.ok(p.limite() > t)
  await assert.rejects(p.chat({}), /límite/)
  assert.equal(veces, 1)
  t += 11 * 60e3
  falla = null
  assert.equal((await p.chat({})).texto, 'ok')
  assert.equal(p.limite(), 0)
  falla = 'otra cosa'
  await assert.rejects(p.chat({}), /^Error: otra cosa$/)
})

test('periodo del crédito según el día en que se renueva', () => {
  const en = (d) => Date.parse(`${d}T18:00:00Z`)
  assert.deepEqual(periodo(5, en('2026-12-23')), { desde: '2026-12-05', renueva: '2027-01-05' })
  assert.deepEqual(periodo(28, en('2026-12-23')), { desde: '2026-11-28', renueva: '2026-12-28' })
  assert.deepEqual(periodo(10, en('2027-01-03')), { desde: '2026-12-10', renueva: '2027-01-10' })
})

function montar(uso, contesta, conCodex = true) {
  const db = abrirBase(':memory:')
  const ajustes = crearAjustes(db)
  const hechas = []
  const fabrica = (p, papel) => ({ nombre: p.proveedor, modelo: p.modelo, chat: async (x) => { hechas.push(`${p.proveedor}:${p.modelo}`); return contesta(p, papel, x) } })
  ajustes.guardarLlave('anthropic', 'sk-ant-prueba-000000')
  ajustes.guardarLlave('openai', 'sk-prueba-0000000000')
  ajustes.guardarGeneral({ creditos: { uso, claude: { usd: 10 }, openai: { usd: 10 } }, ...(conCodex ? { obrero: { proveedor: 'codex', modelo: 'plan' } } : {}) })
  return { db, ajustes, hechas, p: crearProveedores({ ajustes, db, fabrica }) }
}
const pregunta = { system: 's', mensajes: [{ rol: 'user', texto: 'hola' }] }

test('crédito primero: usa los dos, respeta el tope y al acabarse sigue con Codex', async () => {
  const m = montar('primero', (p) => ({ texto: p.proveedor, llamadas: [], uso: p.proveedor === 'codex' ? { entrada: 0, salida: 0, cache_lectura: 0, cache_escritura: 0 } : { ...uso, entrada: 4e6 }, modelo: p.modelo }))
  const r = await m.p.obrero.chat(pregunta)
  assert.deepEqual([r.usd, r.modelo], [0, 'credito/claude-sonnet-5-6'], 'no gasta el tope diario de la persona')
  for (let i = 0; i < 3; i++) await m.p.obrero.chat(pregunta)
  // Claude Sonnet: 8 dólares por pregunta; OpenAI: 10. Va el más atrasado hasta que los dos llegan a su tope.
  assert.deepEqual(m.hechas, ['claude:claude-sonnet-5-6', 'openai:gpt-6.2-sol', 'claude:claude-sonnet-5-6', 'codex:plan'])
  const e = m.p.creditos.estado()
  assert.deepEqual(e.map((x) => [x.quien, x.gastado, x.sirve]), [['claude', 16, false], ['openai', 10, false]])
  assert.equal(m.p.obrero.nombre, 'codex')
})

test('sin elegirlo no se gasta nada; como respaldo solo entra si lo demás falla; lo automático va al modelo barato', async () => {
  const codexFalla = (p) => { if (p.proveedor === 'codex') throw new Error('se cayó'); return { texto: 'ok', llamadas: [], uso, modelo: p.modelo } }
  const no = montar('no', codexFalla)
  await assert.rejects(no.p.obrero.chat(pregunta), /se cayó/)
  assert.deepEqual(no.hechas, ['codex:plan'])
  const r = montar('respaldo', codexFalla)
  await r.p.obrero.chat({ ...pregunta, auto: true })
  assert.deepEqual(r.hechas, ['codex:plan', 'claude:claude-haiku-5-5'])
})

test('sin saldo se deja en pausa y sigue el otro; a media tarea con herramientas no cambia de modelo', async () => {
  const m = montar('primero', (p) => { if (p.proveedor === 'claude') throw new Error('Claude respondió 400: Your credit balance is too low to access the Anthropic API.'); return { texto: 'ok', llamadas: [], uso, modelo: p.modelo } })
  await m.p.obrero.chat(pregunta)
  await m.p.obrero.chat(pregunta)
  assert.deepEqual(m.hechas, ['claude:claude-sonnet-5-6', 'openai:gpt-6.2-sol', 'openai:gpt-6.2-sol'])
  assert.match(m.p.creditos.estado()[0].error, /balance is too low/)
  const s = montar('primero', (p) => ({ texto: 'ok', llamadas: [], uso, modelo: p.modelo }))
  await s.p.obrero.chat({ system: 's', mensajes: [{ rol: 'user', texto: 'x' }, { rol: 'assistant', texto: '', llamadas: [], bloques: { de: 'openai', items: [] } }] })
  assert.deepEqual(s.hechas, ['openai:gpt-6.2-sol'])
})

test('un modelo sin precio conocido no se acepta: el tope no serviría', () => {
  const { ajustes } = montar('primero', () => ({}))
  assert.throws(() => ajustes.guardarGeneral({ creditos: { openai: { modelo: 'gpt-inventado' } } }), /no conoce el precio/)
  assert.throws(() => ajustes.guardarGeneral({ creditos: { claude: { dia: 31 } } }), /1 al 28/)
  assert.throws(() => ajustes.guardarGeneral({ creditos: { uso: 'siempre' } }), /Cuándo usar/)
})

test('OpenAI: pide y entiende la API Responses, con herramientas de ida y vuelta', async () => {
  const pedidos = []
  const razon = { type: 'reasoning', id: 'rs_1', encrypted_content: 'x' }
  const salidas = [
    { model: 'gpt-6.2-sol', status: 'completed', output: [razon, { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'buscar', arguments: '{"q":"a16"}' }], usage: { input_tokens: 100, output_tokens: 20, input_tokens_details: { cached_tokens: 40 } } },
    { model: 'gpt-6.2-sol', status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Listo' }] }], usage: { input_tokens: 1, output_tokens: 1 } },
  ]
  const p = proveedorOpenAI({ apiKey: 'k', fetch: async (url, o) => { pedidos.push({ url, ...JSON.parse(o.body) }); return Response.json(salidas[pedidos.length - 1]) } })
  const herramientas = [{ nombre: 'buscar', descripcion: 'd', parametros: { type: 'object', properties: {} } }]
  const r = await p.chat({ system: 'sis', mensajes: [{ rol: 'user', texto: 'hola' }], herramientas })
  assert.deepEqual(r.llamadas, [{ id: 'call_1', nombre: 'buscar', args: { q: 'a16' } }])
  assert.deepEqual([r.uso.entrada, r.uso.cache_lectura, r.uso.salida], [60, 40, 20])
  const vivo = []
  const fin = await p.chat({ system: 'sis', herramientas, sinHerramientas: true, alTexto: (t) => vivo.push(t), mensajes: [{ rol: 'user', texto: 'hola' }, { rol: 'assistant', texto: '', llamadas: r.llamadas, bloques: r.bloques }, { rol: 'tool', id: 'call_1', texto: '$2,000' }] })
  assert.equal(fin.texto, 'Listo')
  assert.deepEqual(vivo, ['Listo'])
  assert.equal(pedidos[0].url, 'https://api.openai.com/v1/responses')
  assert.equal(pedidos[1].tool_choice, 'none')
  assert.deepEqual(pedidos[1].input.slice(1), [...salidas[0].output, { type: 'function_call_output', call_id: 'call_1', output: '$2,000' }])
  const mal = proveedorOpenAI({ apiKey: 'k', fetch: async () => new Response('{"error":{"code":"credit_balance_exhausted"}}', { status: 429 }) })
  await assert.rejects(mal.chat(pregunta), /429.*credit_balance_exhausted/)
})

test('Claude: sigue una tarea que empezó otro modelo sin repetir ids y sin quitar las herramientas', async () => {
  const pedidos = []
  const antes = globalThis.fetch
  globalThis.fetch = async (_url, o) => { pedidos.push(JSON.parse(o.body)); return Response.json({ id: 'm', type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: 1 } }) }
  try {
    const herramientas = [{ nombre: 'buscar', descripcion: 'd', parametros: { type: 'object', properties: {} } }]
    const vuelta = [{ rol: 'assistant', texto: '', llamadas: [{ id: 'codex-0', nombre: 'buscar', args: {} }] }, { rol: 'tool', id: 'codex-0', texto: 'r' }]
    await proveedorClaude({ modelo: 'claude-sonnet-5-6', apiKey: 'k' }).chat({ system: 's', esquemaJson: true, herramientas, sinHerramientas: true, maxTokens: 300, mensajes: [{ rol: 'user', texto: 'x' }, ...vuelta, ...vuelta] })
    await proveedorClaude({ modelo: 'claude-haiku-5-5', apiKey: 'k' }).chat(pregunta)
  } finally {
    globalThis.fetch = antes
  }
  const [a, b] = pedidos
  const usos = a.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((x) => x.type === 'tool_use').map((x) => x.id)
  const res = a.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((x) => x.type === 'tool_result').map((x) => x.tool_use_id)
  assert.equal(new Set(usos).size, 2)
  assert.deepEqual(usos, res)
  assert.deepEqual(a.tool_choice, { type: 'none' })
  assert.equal(a.output_config.format, undefined)
  assert.ok(a.max_tokens >= 8000)
  assert.equal(a.fallbacks, 'default')
  assert.equal(b.fallbacks, undefined)
})

test('ciudades: la elegida para esta semana se convierte en con cuál empezó la rotación', () => {
  const opciones = ['Nuevo Laredo', 'Aguascalientes', 'Tepic']
  const c = { ciudades: { opciones, elegidas: opciones, semana: 3, esta: 'Tepic', siguiente: 'Nuevo Laredo', cambia: '2026-12-28' } }
  const f = (marcadas, esta) => ({ querySelectorAll: () => marcadas.map((value) => ({ value })), ciudad_semana: { value: esta } })
  assert.equal(lineaCiudad(c), 'esta semana en Tepic, el lunes en Nuevo Laredo')
  assert.deepEqual(leerCiudades(f(opciones, 'Tepic'), c, {}), {})
  assert.deepEqual(leerCiudades(f(['Tepic'], 'Tepic'), c, {}), { ciudades_marketplace: ['Tepic'], ciudad_marketplace: 'Tepic' })
  // Semana 3 con dos ciudades: (0 + 3) % 2 = la segunda, así que empieza en Aguascalientes para que hoy toque Nuevo Laredo.
  assert.deepEqual(leerCiudades(f(['Nuevo Laredo', 'Aguascalientes'], 'Nuevo Laredo'), c, {}), { ciudades_marketplace: ['Nuevo Laredo', 'Aguascalientes'], ciudad_marketplace: 'Aguascalientes' })
  assert.throws(() => leerCiudades(f(['Tepic'], 'Nuevo Laredo'), c, {}), /no está marcada/)
  assert.throws(() => leerCiudades(f([], 'Tepic'), c, {}), /por lo menos una/)
  assert.match(campoCiudades(c, {}, String), /data-ciudad value="Tepic" checked/)
  assert.match(campoCiudades({}, { ciudad_marketplace: 'Tepic' }, String), /name="ciudad_marketplace" value="Tepic"/)
})

test('1.40.1: pegar la llave basta; se prueba antes de guardarla y se enciende sola', async () => {
  const db = abrirBase(':memory:')
  const ajustes = crearAjustes(db)
  let falla = null
  const usadas = []
  const fabrica = (p) => ({ nombre: p.proveedor, modelo: p.modelo, chat: async () => { usadas.push(p.llave); if (falla) throw new Error(falla); return { texto: 'OK', llamadas: [], uso, modelo: p.modelo } } })
  const { creditos, obrero } = crearProveedores({ ajustes, db, fabrica })
  const claude = 'sk-ant-api03-deprueba00000000'
  falla = '401 invalid x-api-key'
  await assert.rejects(creditos.activar(claude), /no reconoce esa llave/)
  assert.equal(ajustes.llave('anthropic') || '', '')
  assert.equal(ajustes.general().creditos.uso, 'no')
  falla = null
  assert.deepEqual(await creditos.activar(`  ${claude}\n`), { quien: 'claude', nombre: 'Claude', conCredito: true })
  assert.equal(usadas.at(-1), claude)
  assert.equal(ajustes.llave('anthropic'), claude)
  assert.equal(ajustes.general().creditos.uso, 'primero')
  assert.equal(obrero.nombre, 'claude')
  // La llave sirve pero todavía no hay crédito: se guarda y espera.
  falla = 'OpenAI respondió 429: credit_balance_exhausted'
  assert.equal((await creditos.activar('sk-proj-deprueba0000000000')).conCredito, false)
  assert.deepEqual(creditos.estado().map((x) => [x.quien, x.sirve, x.sin_saldo, x.renueva]), [['claude', true, false, null], ['openai', false, true, null]])
  for (const mala of ['hola', 'sk-or-v1-deprueba000000000', 'sk-ant-admin01-deprueba000', 'sk-admin-deprueba000000000']) await assert.rejects(creditos.activar(mala), /llave/)
})

test('1.40.1: en automático nunca pasa de un mes de crédito en 31 días', () => {
  let t = Date.parse('2026-12-23T18:00:00Z')
  const db = abrirBase(':memory:')
  const ajustes = crearAjustes(db)
  ajustes.guardarLlave('anthropic', 'sk-ant-api03-deprueba00000000')
  ajustes.guardarGeneral({ creditos: { uso: 'primero', claude: { usd: 10 } } })
  const c = crearCreditos({ ajustes, db, construir: () => ({}), ahora: () => t })
  db.prepare("INSERT INTO creditos_uso (quien, usd, creado) VALUES ('claude', 10, ?)").run(fechaSql(t))
  assert.equal(c.sirve('claude'), false)
  t += 15 * 86400e3
  assert.equal(c.sirve('claude'), false)
  t += 17 * 86400e3
  assert.equal(c.sirve('claude'), true)
})
