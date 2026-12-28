// 1.42.1: el lector de pendientes ya no relee sin parar cuando la lista está llena, respeta los topes del plan de Codex
// aunque el crédito mensual falle, manda menos texto y usa el modelo chico.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { abrirBase } from '../src/db.js'
import { crearAjustes } from '../src/ajustes.js'
import { crearProveedores } from '../src/proveedores.js'
import { crearAutoTablero, sinTablero, tableroCorto, ESPERA_AUTO, ESPERA_AUTO_PLAN } from '../src/autotablero.js'
import { aplicarCambioTablero } from '../src/ventanas.js'

const { codexConLigero } = createRequire(import.meta.url)('../agente-ventanas/ventanas.js')
const uso = { entrada: 0, salida: 0, cache_lectura: 0, cache_escritura: 0 }
const RESPUESTA = JSON.stringify({ ficha: { proyecto: 'Infra', area: 'Infraestructura', resumen: 'x', esperando: [] }, agregar: [{ texto: 'Revisar el respaldo nocturno', quien: 'Ana' }], estados: [{ id: 'p0', estado: 'hecho' }] })

function armar({ lista, chat, nombre = () => 'codex' }) {
  const db = abrirBase(':memory:')
  const r = { t: 1_800_000_000_000, db, v: { carpeta: '/p', sesion: 's', actividad: 1_799_999_000_000, conversacion: 'c1' }, lista, vistos: [] }
  const e = { id: 1, nombre: 'mesa' }
  const ventanas = {
    vivas: () => [{ e, v: r.v }],
    tableroPorSesion: () => ({ lista: r.lista, error: '' }),
    pedir: async () => ({ texto: `NOTAS DE MEMORIA DEL PROYECTO:\nnota\n\nPENDIENTES DEL EQUIPO (tablero en LabCel):\n- copia\n\nCONVERSACIÓN RECIENTE:\n${'x'.repeat(50000)}FIN` }),
    equipoDe: () => [],
    buscarVentana: () => ({ e, v: r.v }),
    cambioAutomatico: (_u, _e, _v, c) => (r.lista = aplicarCambioTablero(r.lista, { id: `n${r.lista.length}`, estado: 'pendiente', ...c })),
  }
  const obrero = { get nombre() { return nombre() }, limite: () => 0, chat: async (p) => (r.vistos.push(p), chat ? chat(p) : { texto: RESPUESTA, uso, modelo: 'codex-cli-exec' }) }
  r.auto = crearAutoTablero({ db, ventanas, obrero, ahora: () => r.t })
  return r
}
const llena = () => Array.from({ length: 300 }, (_, i) => ({ id: `p${i}`, texto: `pendiente número ${i}`, quien: '', estado: i < 200 && i > 0 ? 'hecho' : 'pendiente', actualizado: new Date(1_700_000_000_000 + i * 1000).toISOString(), por: '' }))

test('con la lista llena se lee una sola vez, guarda lo demás y avisa', async () => {
  const r = armar({ lista: llena() })
  await r.auto.revisar()
  assert.equal(r.vistos.length, 1)
  assert.equal(r.lista.length, 300)
  assert.equal(r.lista[0].estado, 'hecho', 'los estados sí se guardan')
  assert.match(r.auto.estado('mesa', '/p').error, /300 pendientes y no caben nuevos/)
  for (let i = 0; i < 5; i++) {
    r.t += 2 * ESPERA_AUTO_PLAN
    await r.auto.revisar()
  }
  assert.equal(r.vistos.length, 1, 'la misma conversación no se vuelve a leer')
  r.v.actividad += 1000
  await r.auto.revisar()
  assert.equal(r.vistos.length, 2, 'si avanza, sí')
})

test('una respuesta que no se entiende tampoco se repite sin fin', async () => {
  const r = armar({ lista: [], chat: () => ({ texto: 'no sé', uso, modelo: 'codex-cli-exec' }) })
  await r.auto.revisar()
  r.t += 2 * ESPERA_AUTO_PLAN
  await r.auto.revisar()
  assert.equal(r.vistos.length, 1)
  assert.match(r.auto.estado('mesa', '/p').error, /JSON/)
})

test('si el modelo no contestó (falla de red), sí se intenta otra vez', async () => {
  const r = armar({ lista: [], chat: () => { throw new Error('sin conexión') } })
  await r.auto.revisar()
  r.t += 2 * ESPERA_AUTO_PLAN
  await r.auto.revisar()
  assert.equal(r.vistos.length, 2)
})

test('si falla el crédito, el plan se usa con su hora de espera y con el texto recortado', async () => {
  let pausado = false
  const r = armar({
    lista: [],
    nombre: () => (pausado ? 'codex' : 'claude-api-1'),
    chat: (p) => {
      if (p.sinPlan) { pausado = true; throw new Error('El gestor del VPS respondió 401') }
      return { texto: RESPUESTA, uso, modelo: 'codex-cli-exec' }
    },
  })
  const planes = () => r.vistos.filter((p) => !p.sinPlan).length
  await r.auto.revisar()
  assert.equal(planes(), 1)
  assert.ok(r.vistos[0].mensajes[0].texto.length > 50000, 'con crédito va completo')
  const corto = r.vistos[1].mensajes[0].texto
  assert.ok(corto.length < 21000 && corto.endsWith('FIN'))
  assert.ok(corto.includes('nota') && !corto.includes('- copia'))
  for (let i = 0; i < 5; i++) {
    pausado = false // la pausa del crédito dura 2 minutos
    r.t += ESPERA_AUTO + 1000
    r.v.actividad += 1000
    await r.auto.revisar()
  }
  assert.equal(planes(), 1, 'en esa hora no se gasta más plan')
  pausado = false
  r.t += ESPERA_AUTO_PLAN
  await r.auto.revisar()
  assert.equal(planes(), 2)
})

test('proveedores: sinPlan no cae al plan; sin él, sí; lo automático viaja como ligero', async () => {
  const db = abrirBase(':memory:')
  const ajustes = crearAjustes(db, null)
  ajustes.guardarGeneral({ modo_prueba: false })
  const pedidos = []
  const ventanas = { agentesConCodex: () => ['mesa@vps'], pedirAgente: async (_a, orden) => (pedidos.push(orden), { texto: '{"texto":"ok"}' }) }
  const gestor = { fuentes: () => ['claude-api-1'], fuente: () => ({ nombre: 'Claude', usd: 100, dia: 0 }), estado: () => ({}), proveedor: () => ({ nombre: 'claude-api-1', modelo: 'x', chat: async () => { throw new Error('401') } }) }
  const p = crearProveedores({ ajustes, db, ventanas, gestor })
  const pregunta = { system: 's', mensajes: [{ rol: 'user', texto: 'x' }] }
  assert.equal(p.obrero.nombre, 'claude-api-1')
  await assert.rejects(p.obrero.chat({ ...pregunta, auto: true, sinPlan: true }), /401/)
  assert.equal(pedidos.length, 0)
  assert.equal(p.obrero.nombre, 'codex', 'el crédito queda en pausa')
  await p.obrero.chat({ ...pregunta, auto: true })
  await p.obrero.chat(pregunta)
  assert.deepEqual(pedidos.map((o) => o.ligero), [true, undefined], 'lo que pregunta la gente sigue con el modelo de siempre')
})

test('el modelo lee lo abierto y solo lo último terminado; las notas van sin la copia de los pendientes', () => {
  const corto = tableroCorto(llena())
  assert.equal(corto.filter((p) => p.estado !== 'hecho').length, 101)
  assert.deepEqual(corto.filter((p) => p.estado === 'hecho').map((p) => p.id).sort().slice(-1), ['p199'])
  assert.equal(corto.filter((p) => p.estado === 'hecho').length, 25)
  const charla = 'user: mira PENDIENTES DEL EQUIPO (tablero en LabCel):\n- algo que dijo la gente'
  assert.equal(sinTablero(charla), charla, 'la conversación no se toca')
  assert.equal(sinTablero(`NOTAS DE MEMORIA DEL PROYECTO:\nn\n\nCONVERSACIÓN RECIENTE:\n${charla}`), `NOTAS DE MEMORIA DEL PROYECTO:\nn\n\nCONVERSACIÓN RECIENTE:\n${charla}`)
})

test('Codex ligero: modelo chico; si la cuenta no lo tiene, el de siempre y ya no insiste', async () => {
  const extras = []
  const bien = async (o) => (extras.push(o.extra), { codigo: 0, salida: 'ok', errores: '' })
  await codexConLigero({ prompt: 'x' }, bien)
  await codexConLigero({ prompt: 'x', ligero: true }, bien)
  assert.deepEqual(extras[0], [])
  assert.deepEqual(extras[1].slice(0, 2), ['-m', 'gpt-6-luna'])
  // Otra falla (sin sesión, límite) no cambia de modelo ni se repite.
  let n = 0
  assert.equal((await codexConLigero({ ligero: true }, async () => (n++, { codigo: 1, salida: '', errores: 'usage limit' }))).codigo, 1)
  assert.equal(n, 1)
  const sin = async (o) => (extras.push(o.extra), o.extra.length ? { codigo: 1, salida: '', errores: "The 'gpt-6-luna' model is not supported when using Codex with a ChatGPT account." } : { codigo: 0, salida: 'ok', errores: '' })
  assert.equal((await codexConLigero({ ligero: true }, sin)).salida, 'ok')
  extras.length = 0
  await codexConLigero({ ligero: true }, sin)
  assert.deepEqual(extras, [[]])
})
