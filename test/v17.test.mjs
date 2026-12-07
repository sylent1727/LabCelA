// v1.7: ver la respuesta mientras se escribe (eventos «parcial» por SSE).
// Modelos falsos: no gasta.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearOrquestador } from '../src/orquestador.js'
import { proveedorFalso, juntarFlujo } from '../src/llm.js'
import { crearPuente } from '../src/puente.js'
import { armar } from '../src/iniciar.js'
import { campoEnVivo } from '../src/vivo.js'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-'))

// Lo que la pantalla iría mostrando con los eventos «parcial» (reiniciar = se borra el borrador).
function pantalla(eventos) {
  let texto = ''
  let reinicios = 0
  for (const e of eventos) {
    if (e.tipo !== 'parcial') continue
    if (e.reiniciar) {
      texto = ''
      reinicios++
    } else texto += e.texto
  }
  return { texto, reinicios, trozos: eventos.filter((e) => e.tipo === 'parcial' && !e.reiniciar).length }
}

function preparar({ ahorro = true, triaje, obrero, cabeza } = {}) {
  const db = abrirBase(':memory:')
  const id = crearUsuario(db, { usuario: 'luis', nombre: 'Luis Pérez', clave: 'clave-luis-123', tope: 5 })
  const usuario = { ...db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id) }
  const obreroF = proveedorFalso('obrero', async (p, n) => {
    if (p.system.startsWith('Clasifica')) return { texto: JSON.stringify(triaje) }
    return obrero ? obrero(p, n) : { texto: 'respuesta del obrero' }
  })
  const cabezaF = proveedorFalso('cabeza', cabeza || (() => ({ texto: '{"respuesta":"respuesta de Claude","tareas":[],"revisar":false}' })))
  const orq = crearOrquestador({
    db,
    cabeza: cabezaF,
    obrero: obreroF,
    obtenerSkills: () => new Map(),
    carpetasSkills: [],
    navegador: null,
    puente: crearPuente(),
    espacioDe: () => tmp(),
    config: { ahorro },
  })
  const conv = () => Number(db.prepare('INSERT INTO conversaciones (usuario_id) VALUES (?)').run(usuario.id).lastInsertRowid)
  return { usuario, orq, obreroF, cabezaF, conv }
}

// Un cuerpo de respuesta SSE partido en trozos arbitrarios (como llega por la red).
function cuerpoSse(texto, tam = 7) {
  const bytes = new TextEncoder().encode(texto)
  return (async function* () {
    for (let i = 0; i < bytes.length; i += tam) yield bytes.slice(i, i + tam)
  })()
}

test('juntarFlujo: junta texto, herramientas y consumo de un flujo SSE (aunque lleguen cortados)', async () => {
  const lineas = [
    ': OPENROUTER PROCESSING',
    'data: {"model":"deepseek/deepseek-chat","choices":[{"delta":{"content":"Hola, "}}]}',
    'data: {"choices":[{"delta":{"content":"¿qué tal?"}}]}',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"buscar_","arguments":"{\\"q\\":"}}]}}]}',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"conocimiento","arguments":"\\"precio\\"}"}}]},"finish_reason":"tool_calls"}]}',
    'data: {"choices":[],"usage":{"prompt_tokens":120,"completion_tokens":9}}',
    'data: [DONE]',
  ]
  const deltas = []
  const j = await juntarFlujo(cuerpoSse(lineas.join('\r\n') + '\n'), (d) => deltas.push(d))
  assert.deepEqual(deltas, ['Hola, ', '¿qué tal?'], 'los acentos partidos entre trozos no se rompen')
  assert.equal(j.model, 'deepseek/deepseek-chat')
  assert.equal(j.choices[0].message.content, 'Hola, ¿qué tal?')
  assert.deepEqual(j.choices[0].message.tool_calls, [{ id: 'c1', type: 'function', function: { name: 'buscar_conocimiento', arguments: '{"q":"precio"}' } }])
  assert.equal(j.choices[0].finish_reason, 'tool_calls')
  assert.deepEqual(j.usage, { prompt_tokens: 120, completion_tokens: 9 })

  // Un error a media respuesta se avisa (no se queda con media respuesta callada).
  await assert.rejects(juntarFlujo(cuerpoSse('data: {"choices":[{"delta":{"content":"a"}}]}\ndata: {"error":{"message":"sin saldo"}}\n'), () => {}, 'obrero'), /obrero falló a media respuesta: sin saldo/)
})

test('campoEnVivo: saca solo el campo pedido del JSON mientras llega, con escapes', () => {
  const salida = []
  const alimentar = campoEnVivo('respuesta', (t) => salida.push(t))
  const json = JSON.stringify({ ruta: 'directa', respuesta: 'Línea 1\nDijo "sí" \\ ok ñ', grupos: ['x'] })
  // Trozos de 3 caracteres: el \n, las comillas y la barra quedan partidos a la mitad.
  for (let i = 0; i < json.length; i += 3) alimentar(json.slice(i, i + 3))
  assert.equal(salida.join(''), 'Línea 1\nDijo "sí" \\ ok ñ')

  // \uXXXX partido entre trozos.
  const u = []
  const f = campoEnVivo('respuesta', (t) => u.push(t))
  for (const t of ['{"respuesta":"caf', '\\u00', 'e9 listo"}']) f(t)
  assert.equal(u.join(''), 'café listo')

  // null = empezar de nuevo (y lo avisa).
  const r = []
  const g = campoEnVivo('respuesta', (t) => r.push(t))
  g('{"respuesta":"primero')
  g(null)
  g('{"respuesta":"segundo"}')
  assert.deepEqual(r, ['primero', null, 'segundo'])

  // Sin el campo no manda nada.
  const nada = []
  campoEnVivo('respuesta', (t) => nada.push(t))('{"ruta":"herramientas","grupos":[]}')
  assert.deepEqual(nada, [])
})

test('en vivo: ahorro, lo simple sale del campo «respuesta» del triaje mientras se escribe', async () => {
  const largo = 'La pantalla del A54 cuesta $1,850 con instalación. Tarda una hora.'
  const { usuario, orq, conv } = preparar({ triaje: { ruta: 'directa', grupos: [], skills: [], respuesta: largo } })
  const eventos = []
  const r = await orq.preguntar({ usuario, conversacionId: conv(), texto: '¿cuánto cuesta la pantalla del A54?', emitir: (e) => eventos.push(e) })
  const p = pantalla(eventos)
  assert.equal(r.texto, largo)
  assert.equal(p.texto, largo, 'se vio completa mientras se escribía, sin el JSON')
  assert.ok(p.trozos > 3, 'llegó en varios trozos')
  assert.equal(p.reinicios, 0)
  const iParcial = eventos.findIndex((e) => e.tipo === 'parcial')
  const iRespuesta = eventos.findIndex((e) => e.tipo === 'respuesta')
  assert.ok(iParcial >= 0 && iParcial < iRespuesta, 'los trozos llegan antes de la respuesta final')
})

test('en vivo: sin ahorro, la ruta directa se ve mientras se escribe; el JSON del triaje nunca se ve', async () => {
  const { usuario, orq, conv } = preparar({ ahorro: false, triaje: { ruta: 'directa', grupos: [], skills: [] }, obrero: () => ({ texto: 'Un IMEI es el número de serie del teléfono.' }) })
  const eventos = []
  const r = await orq.preguntar({ usuario, conversacionId: conv(), texto: '¿qué es un IMEI?', emitir: (e) => eventos.push(e) })
  const p = pantalla(eventos)
  assert.equal(p.texto, r.texto)
  assert.doesNotMatch(eventos.filter((e) => e.tipo === 'parcial').map((e) => e.texto || '').join(''), /"ruta"/)
})

test('en vivo: con herramientas, lo que dice antes de usar una herramienta se borra y queda la respuesta final', async () => {
  let pasos = 0
  const { usuario, orq, conv } = preparar({
    triaje: { ruta: 'herramientas', grupos: ['archivos'], skills: [], respuesta: '' },
    // Primer paso: dice algo y pide una herramienta. Segundo: la respuesta final.
    obrero: () => (pasos++ === 0 ? { texto: 'Déjame revisar tus archivos...', llamadas: [{ id: 'a1', nombre: 'archivo_listar', args: {} }] } : { texto: 'No tienes archivos todavía.' }),
  })
  const eventos = []
  const r = await orq.preguntar({ usuario, conversacionId: conv(), texto: 'qué archivos tengo', emitir: (e) => eventos.push(e) })
  const p = pantalla(eventos)
  assert.equal(r.texto, 'No tienes archivos todavía.')
  assert.ok(p.reinicios >= 1, 'el «Déjame revisar» se borró')
  assert.equal(p.texto, r.texto)
})

test('en vivo: «A fondo» muestra solo la respuesta del plan de Claude, no el JSON', async () => {
  const { usuario, orq, conv } = preparar({
    cabeza: () => ({ texto: JSON.stringify({ respuesta: 'Te recomiendo cambiar la batería: está al 71 %.', tareas: [], revisar: false }) }),
  })
  const eventos = []
  const r = await orq.preguntar({ usuario, conversacionId: conv(), texto: 'analiza este equipo', fondo: true, emitir: (e) => eventos.push(e) })
  const p = pantalla(eventos)
  assert.equal(r.texto, 'Te recomiendo cambiar la batería: está al 71 %.')
  assert.equal(p.texto, r.texto)
  assert.doesNotMatch(p.texto, /tareas/)
})

test('servidor: el SSE de /preguntar trae los eventos «parcial» antes de la respuesta', async () => {
  const db = abrirBase(':memory:')
  const obrero = proveedorFalso('obrero', async (p) => (p.system.startsWith('Clasifica') ? { texto: '{"ruta":"directa","respuesta":"Abrimos de 10 a 20 h, de lunes a sábado."}' } : { texto: 'obrero' }))
  const cabeza = proveedorFalso('cabeza', async () => ({ texto: '{"respuesta":"cabeza","tareas":[],"revisar":false}' }))
  const config = { puerto: 0, host: '127.0.0.1', datos: tmp(), navegador: {}, precios: {}, instrucciones: '', ahorro: true }
  const r = armar(config, { db, navegador: {}, whatsapp: null, obrero, cabeza })
  await new Promise((ok) => r.servidor.listen(0, '127.0.0.1', ok))
  const url = `http://127.0.0.1:${r.servidor.address().port}`
  const pedir = (metodo, ruta, cuerpo, cookie) =>
    fetch(url + ruta, {
      method: metodo,
      headers: { 'content-type': 'application/json', 'x-mesa': '1', ...(cookie ? { cookie } : {}) },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    })
  try {
    await pedir('POST', '/api/instalacion', { codigo: r.instalacion.codigo, usuario: 'dev', nombre: 'Dev', clave: 'clave-dev-123' })
    const cookie = (await pedir('POST', '/api/login', { usuario: 'dev', clave: 'clave-dev-123' })).headers.get('set-cookie').split(';')[0]
    const conv = await (await pedir('POST', '/api/conversaciones', {}, cookie)).json()
    const sse = await (await pedir('POST', `/api/conversaciones/${conv.id}/preguntar`, { texto: '¿a qué hora abren?' }, cookie)).text()
    const eventos = sse
      .split('\n\n')
      .filter((b) => b.startsWith('data: '))
      .map((b) => JSON.parse(b.slice(6)))
    const p = pantalla(eventos)
    assert.equal(p.texto, 'Abrimos de 10 a 20 h, de lunes a sábado.')
    assert.ok(eventos.findIndex((e) => e.tipo === 'parcial') < eventos.findIndex((e) => e.tipo === 'respuesta'))
  } finally {
    r.servidor.close()
  }
})
