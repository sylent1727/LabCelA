// 1.28: sin llave de OpenRouter, si un servidor de ventanas tiene Codex encendido, todo usa ese plan de Codex solo.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { abrirBase } from '../src/db.js'
import { crearAjustes } from '../src/ajustes.js'
import { crearProveedores } from '../src/proveedores.js'
import { crearAutoTablero, AUTO_PLAN_DIA, ESPERA_AUTO_PLAN } from '../src/autotablero.js'
import { crearUsuario } from '../src/auth.js'
import { fechaSql } from '../src/zona.js'

function armar({ conCodex = ['mesa@vps'], llave = false } = {}) {
  const db = abrirBase(':memory:')
  const ajustes = crearAjustes(db, null)
  ajustes.guardarGeneral({ modo_prueba: false })
  if (llave) ajustes.guardarLlave('openrouter', 'sk-or-v1-prueba-no-real')
  const pedidos = []
  const ventanas = {
    agentesConCodex: () => conCodex,
    async pedirAgente(agente, orden) {
      pedidos.push({ agente, orden })
      if (/Clasifica/.test(orden.prompt)) return { texto: '{"texto":"{\\"ruta\\":\\"directa\\"}"}' }
      return { texto: JSON.stringify({ texto: 'Hecho con el plan', llamadas: pedidos.length === 1 && /"consultar_asistente"/.test(orden.prompt) ? [{ nombre: 'consultar_asistente', args: { asistente: 'Orquestador', pregunta: '¿cómo va?' } }] : [] }) }
    },
  }
  return { db, ajustes, ventanas, pedidos, p: crearProveedores({ ajustes, db, ventanas }) }
}

test('sin llave y con Codex encendido: obrero y cabeza van por el plan de Codex', async () => {
  const { p, pedidos } = armar()
  assert.equal(p.obrero.nombre, 'codex')
  assert.equal(p.obrero.modelo, 'codex-plan')
  const herramientas = [{ nombre: 'consultar_asistente', descripcion: 'x', parametros: { type: 'object', properties: {} } }]
  const r = await p.obrero.chat({ system: 'Eres el obrero', mensajes: [{ rol: 'user', texto: 'hola' }], herramientas })
  assert.deepEqual(r.llamadas.map((c) => c.nombre), ['consultar_asistente'], 'Codex ya puede usar todas las herramientas permitidas')
  assert.equal(pedidos[0].agente, 'mesa@vps')
  assert.equal(pedidos[0].orden.tipo, 'codex')
  // La segunda vuelta lleva lo que llamó y el resultado.
  const r2 = await p.obrero.chat({
    system: 'Eres el obrero',
    mensajes: [{ rol: 'user', texto: 'hola' }, { rol: 'assistant', texto: '', llamadas: r.llamadas }, { rol: 'tool', id: 'c', nombre: 'consultar_asistente', texto: 'va bien' }],
    herramientas,
  })
  assert.equal(r2.texto, 'Hecho con el plan')
  assert.match(pedidos[1].orden.prompt, /\[llamó: consultar_asistente\(\{"asistente":"Orquestador"/)
  assert.match(pedidos[1].orden.prompt, /resultado de consultar_asistente: va bien/)
  // La cabeza sin llave cae al obrero = Codex.
  assert.equal(p.motivoRespaldo(), 'no hay llave de OpenRouter')
  assert.equal(p.cabeza.nombre, 'codex')
  const c = await p.cabeza.chat({ system: 'Eres la cabeza', mensajes: [{ rol: 'user', texto: 'plan' }] })
  assert.equal(c.texto, 'Hecho con el plan')
  assert.equal(c.respaldo, 'no hay llave de OpenRouter')
})

test('con llave, o sin ningún Codex conectado, se queda como estaba', async () => {
  assert.equal(armar({ llave: true }).p.obrero.nombre, 'openrouter')
  const { p } = armar({ conCodex: [] })
  assert.equal(p.obrero.nombre, 'openrouter')
  await assert.rejects(p.obrero.chat({ system: 's', mensajes: [{ rol: 'user', texto: 'x' }] }), /Falta la llave de openrouter/)
  // Si el agente elegido en Modo dev está conectado, va ese; si no, el primero que tenga Codex.
  const dos = armar({ conCodex: ['otro', 'mesa@vps'] })
  dos.ajustes.guardarGeneral({ codex: { via: 'ventanas', agente: 'mesa@vps' } })
  await dos.p.obrero.chat({ system: 's', mensajes: [{ rol: 'user', texto: 'x' }] })
  assert.equal(dos.pedidos[0].agente, 'mesa@vps')
})

test('pendientes automáticos con el plan: espera una hora entre revisiones de la misma carpeta', () => {
  const db = abrirBase(':memory:')
  let t = 1_000_000_000
  const v = { carpeta: '/p', actividad: t, sesion: 's' }
  const ventanas = { vivas: () => [{ e: { nombre: 'mesa' }, v }] }
  const conPlan = crearAutoTablero({ db, ventanas, obrero: { nombre: 'codex' }, ahora: () => t })
  db.prepare("INSERT INTO tableros_auto (agente, carpeta, visto, ultimo) VALUES ('mesa', '/p', ?, ?)").run(t - 1, t)
  v.actividad = t + 1
  t += 15 * 60000
  assert.equal(conPlan.porRevisar().length, 0, 'a los 15 min todavía no')
  assert.equal(crearAutoTablero({ db, ventanas, obrero: { nombre: 'openrouter' }, ahora: () => t }).porRevisar().length, 1, 'con llave: cada 10 min')
  t += ESPERA_AUTO_PLAN
  assert.equal(conPlan.porRevisar().length, 1)
  // 1.40: ni con el plan en su límite, ni después de las vueltas de hoy.
  const enLimite = crearAutoTablero({ db, ventanas, obrero: { nombre: 'codex', limite: () => t + 1 }, ahora: () => t })
  assert.equal(enLimite.porRevisar().length, 0)
  crearUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'x'.repeat(12) })
  const anotar = db.prepare("INSERT INTO consumo (usuario_id, papel, modelo, usd, creado) VALUES (1, 'pendientes', 'codex-cli-exec', 0, ?)")
  for (let i = 0; i < AUTO_PLAN_DIA; i++) anotar.run(fechaSql(t))
  assert.equal(conPlan.porRevisar().length, 0)
})
