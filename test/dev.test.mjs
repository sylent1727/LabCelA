// Modo dev: llaves cifradas, respaldo de la cabeza, instalación sin terminal, modo prueba e importación de chats.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { abrirBase } from '../src/db.js'
import { crearAjustes } from '../src/ajustes.js'
import { crearProveedores } from '../src/proveedores.js'
import { armar } from '../src/iniciar.js'
import { leerExportClaudeAi } from '../src/conocimiento.js'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-'))

test('ajustes: la llave se guarda cifrada y solo se muestran 4 caracteres', () => {
  const datos = tmp()
  const db = abrirBase(':memory:')
  const a = crearAjustes(db, datos)
  a.guardarLlave('openrouter', 'sk-or-v1-abcdefghijklmnop1234')
  const crudo = db.prepare("SELECT valor FROM ajustes WHERE clave = 'llave_openrouter'").get().valor
  assert.ok(!crudo.includes('abcdefghijklmnop'), 'no se guarda en claro')
  assert.equal(a.llave('openrouter'), 'sk-or-v1-abcdefghijklmnop1234')
  assert.deepEqual(a.llavesVisibles().openrouter, { termina: '1234', origen: 'guardada' })
  assert.throws(() => a.guardarLlave('openrouter', 'corta'))
  a.guardarLlave('openrouter', '')
  assert.equal(a.llavesVisibles().openrouter, process.env.OPENROUTER_API_KEY ? a.llavesVisibles().openrouter : null)
  assert.throws(() => a.guardarGeneral({ modo: 'inventado' }))
  assert.equal(a.general().solo_consulta, true)
  assert.equal(a.general().codex.comando, 'codex')
  a.guardarGeneral({ solo_consulta: false, obrero: { proveedor: 'codex' }, codex: { comando: '/opt/codex', modo: 'exec-json' } })
  assert.equal(a.general().solo_consulta, false)
  assert.deepEqual(a.general().codex, { comando: '/opt/codex', modo: 'exec-json', via: 'servidor', agente: '', tope_dia: 40 })
  assert.throws(() => a.guardarGeneral({ codex: { modo: 'shell' } }), /modo de Codex inválido/)
})

test('cabeza: sin llave de Claude, o pasado el tope, o si Claude falla, decide DeepSeek', async () => {
  const db = abrirBase(':memory:')
  const a = crearAjustes(db, null)
  const p = crearProveedores({ ajustes: a, db })
  // Por defecto la cabeza es Claude por OpenRouter: basta la llave de OpenRouter (sin cuenta de API de Anthropic).
  assert.equal(a.general().cabeza.proveedor, 'openrouter')
  if (!process.env.OPENROUTER_API_KEY) assert.match(p.motivoRespaldo(), /no hay llave de OpenRouter/)
  a.guardarLlave('openrouter', 'sk-or-v1-prueba-00000000')
  assert.equal(p.motivoRespaldo(), null)
  assert.equal(p.cabeza.modelo, 'anthropic/claude-sonnet-5.5')
  // El tope mensual también cuenta lo gastado en Claude por OpenRouter.
  a.guardarGeneral({ tope_claude_mes_usd: 0.5 })
  db.prepare(`INSERT INTO consumo (usuario_id, papel, modelo, usd) VALUES (1, 'cabeza', 'anthropic/claude-sonnet-5.5', 0.6)`).run()
  assert.match(p.motivoRespaldo(), /tope de Claude/)
  db.prepare('DELETE FROM consumo').run()
  // Claude directo con llave de Anthropic
  a.guardarGeneral({ tope_claude_mes_usd: 5, cabeza: { proveedor: 'claude', modelo: 'claude-opus-5-5' } })
  const sinEntorno = !process.env.ANTHROPIC_API_KEY
  if (sinEntorno) assert.match(p.motivoRespaldo(), /no hay llave de Claude/)
  a.guardarLlave('anthropic', 'sk-ant-prueba-0000000000')
  assert.equal(p.motivoRespaldo(), null)
  a.guardarGeneral({ tope_claude_mes_usd: 1 })
  db.prepare(`INSERT INTO consumo (usuario_id, papel, modelo, usd) VALUES (1, 'cabeza', 'claude-opus-5-5', 1.5)`).run()
  assert.match(p.motivoRespaldo(), /tope de Claude/)
  a.guardarGeneral({ modo: 'sin_claude', tope_claude_mes_usd: 100 })
  assert.match(p.motivoRespaldo(), /sin Claude/)
  // Claude falla (llave falsa) → contesta el obrero en modo prueba... aquí forzamos el obrero falso con modo_prueba
  a.guardarGeneral({ modo: 'auto', modo_prueba: true })
  const r = await p.cabeza.chat({ system: 'x', mensajes: [{ rol: 'user', texto: 'hola' }], esquemaJson: { type: 'object' } })
  assert.match(JSON.parse(r.texto).respuesta, /Modo prueba/)
})

test('cabeza: si la llamada a Claude truena, responde el obrero y avisa el motivo', async () => {
  const db = abrirBase(':memory:')
  const a = crearAjustes(db, null)
  a.guardarLlave('anthropic', 'sk-ant-prueba-0000000000')
  a.guardarGeneral({ cabeza: { proveedor: 'claude', modelo: 'claude-opus-5-5' } })
  const fabrica = (p, papel) => ({
    nombre: papel,
    modelo: papel === 'cabeza' ? 'claude-opus-5-5' : 'deepseek/deepseek-chat',
    chat: async () => {
      if (papel === 'cabeza') throw new Error('529 saturado')
      return { texto: 'contestó DeepSeek', llamadas: [], uso: { entrada: 1, salida: 1, cache_lectura: 0, cache_escritura: 0 }, modelo: 'deepseek/deepseek-chat' }
    },
  })
  const p = crearProveedores({ ajustes: a, db, fabrica })
  const r = await p.cabeza.chat({ system: 's', mensajes: [{ rol: 'user', texto: 'x' }] })
  assert.equal(r.texto, 'contestó DeepSeek')
  assert.match(r.respaldo, /529 saturado/)
})

test('instalación sin terminal: código de un solo uso crea la cuenta dev; luego queda cerrada', async () => {
  const datos = tmp()
  const config = { puerto: 0, host: '127.0.0.1', datos, navegador: {}, precios: {}, instrucciones: '' }
  const { servidor, instalacion } = armar(config, { db: abrirBase(':memory:'), navegador: {} })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const post = (ruta, cuerpo, cookie) =>
    fetch(url + ruta, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(cuerpo) })
  try {
    assert.equal((await (await fetch(url + '/api/instalacion')).json()).necesaria, true)
    assert.equal((await post('/api/instalacion', { codigo: 'malo', usuario: 'dev', nombre: 'Dev', clave: 'clave-dev-123' })).status, 403)
    assert.equal((await post('/api/instalacion', { codigo: instalacion.codigo, usuario: 'dev', nombre: 'Dev', clave: 'clave-dev-123' })).status, 200)
    assert.equal((await post('/api/instalacion', { codigo: 'x', usuario: 'otro', nombre: 'Otro', clave: 'clave-otro-123' })).status, 409)
    const login = await post('/api/login', { usuario: 'dev', clave: 'clave-dev-123' })
    const cookie = login.headers.get('set-cookie').split(';')[0]
    // modo dev: guardar llave y activar modo prueba
    const put = await fetch(url + '/api/dev/ajustes', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'x-mesa': '1', cookie },
      body: JSON.stringify({ llaves: { openrouter: 'sk-or-v1-zzzzzzzzzzzz9999' }, modo_prueba: true }),
    })
    assert.equal(put.status, 200)
    const aj = await (await fetch(url + '/api/dev/ajustes', { headers: { cookie } })).json()
    assert.equal(aj.llaves.openrouter.termina, '9999')
    assert.ok(!JSON.stringify(aj).includes('zzzzzzzz'), 'la llave nunca sale completa')
    // un admin normal no entra al modo dev
    await post('/api/admin/usuarios', { usuario: 'ana', nombre: 'Ana', clave: 'clave-ana-1', rol: 'admin' }, cookie)
    const c2 = (await post('/api/login', { usuario: 'ana', clave: 'clave-ana-1' })).headers.get('set-cookie').split(';')[0]
    assert.equal((await fetch(url + '/api/dev/ajustes', { headers: { cookie: c2 } })).status, 403)
    assert.equal((await post('/api/admin/usuarios', { usuario: 'x2', nombre: 'X', clave: 'clave-xxx-123', rol: 'dev' }, c2)).status, 403)
    // importar chats elegidos y preguntar en modo prueba: la respuesta muestra lo encontrado sin gastar
    const paq = await (await post('/api/admin/paquetes', { nombre: 'Chats de Claude' }, cookie)).json()
    const imp = await (await post(`/api/admin/paquetes/${paq.id}/importar`, { documentos: [{ origen: 'claude.ai/abc', titulo: 'Plan Roberto', texto: 'Usuario: ¿y Roberto?\n\nClaude: Roberto renueva el lunes 7 por $4,500.' }] }, cookie)).json()
    assert.deepEqual(imp, { documentos: 1, trozos: 1 })
    const conv = await (await post('/api/conversaciones', {}, cookie)).json()
    const sse = await (await post(`/api/conversaciones/${conv.id}/preguntar`, { texto: '¿cuándo renueva Roberto?' }, cookie)).text()
    const resp = sse.split('\n\n').filter((b) => b.startsWith('data: ')).map((b) => JSON.parse(b.slice(6))).find((e) => e.tipo === 'respuesta')
    assert.match(resp.texto, /Modo prueba/)
    assert.match(resp.texto, /renueva el lunes 7/)
    // subir skills desde una carpeta (formato Claude) y que no escape de su carpeta
    const sub = await (await post('/api/admin/skills-subir', { skills: [{ nombre: 'pedido-semanal', archivos: { 'SKILL.md': '---\nname: pedido-semanal\ndescription: Día de pedido\n---\nPasos', '../../fuera.txt': 'x' } }] }, cookie)).json()
    assert.equal(sub.subidas, 1)
    assert.ok(!fs.existsSync(path.join(datos, 'fuera.txt')))
  } finally {
    servidor.close()
  }
})

test('export de claude.ai: lee el formato con content[] y sender', () => {
  const d = tmp()
  const ruta = path.join(d, 'conversations.json')
  fs.writeFileSync(ruta, JSON.stringify([{ uuid: 'u1', name: 'Precios', chat_messages: [{ sender: 'human', content: [{ type: 'text', text: '¿precio del A15?' }] }, { sender: 'assistant', text: 'El A15 queda en $3,299.' }] }]))
  const [c] = leerExportClaudeAi(ruta)
  assert.equal(c.titulo, 'Precios')
  assert.match(c.texto, /Usuario: ¿precio del A15\?/)
  assert.match(c.texto, /Claude: El A15 queda en \$3,299/)
})

test('plan de la cabeza: se lee aunque venga en ```json o con texto alrededor', async () => {
  const { leerJson } = await import('../src/orquestador.js')
  assert.equal(leerJson('{"respuesta":"a"}').respuesta, 'a')
  assert.equal(leerJson('```json\n{"respuesta":"b","tareas":[]}\n```').respuesta, 'b')
  assert.equal(leerJson('Claro, aquí va:\n{"respuesta":"c"}\nListo.').respuesta, 'c')
  assert.throws(() => leerJson('sin json'))
})
