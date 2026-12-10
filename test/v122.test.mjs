// 1.22: consumo de cada ventana de Claude Code (costo equivalente en la API), por día y modelo.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearAgenteVentanas } from '../src/ventanas.js'
import { precioDe, costo, hoyLocal } from '../src/consumo.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'

const { crearAgente, crearContador } = createRequire(import.meta.url)('../agente-ventanas/ventanas.js')

const cerca = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`)
// Una respuesta de Claude Code: varias líneas con el MISMO id y el mismo usage (una por bloque).
const respuesta = (id, modelo, usage, cuando = new Date()) =>
  ['thinking', 'text'].map((t) => JSON.stringify({ type: 'assistant', timestamp: cuando.toISOString(), requestId: `r-${id}`, message: { id, model: modelo, role: 'assistant', content: [{ type: t }], usage } })).join('\n') + '\n'

test('precios por modelo y costo de una respuesta', () => {
  assert.equal(precioDe('claude-opus-5-5').entrada, 4)
  assert.equal(precioDe('claude-opus-5-5-20261101').salida, 20)
  assert.equal(precioDe('claude-sonnet-5-5[1m]').cache_lee, 0.1)
  assert.equal(precioDe('claude-fable-5-2').cache_1h, 16)
  assert.equal(precioDe('claude-opus-5').estimado, false)
  assert.equal(precioDe('claude-haiku-5-5 (>100K)').entrada, 0.5)
  const raro = precioDe('claude-opus-9-1')
  assert.equal(raro.estimado, true)
  assert.equal(raro.entrada, 5)
  // Opus 5.5: 1M de entrada $4 + 100k caché leída $0.02 + 10k escritura 5 min $0.05 + 50k salida $1.
  cerca(costo('claude-opus-5-5', { entrada: 1e6, cache_lee: 1e5, cache_5m: 1e4, cache_1h: 0, salida: 5e4 }), 4 + 0.02 + 0.05 + 1)
})

test('contador: cada respuesta una vez, subagentes, días viejos fuera y solo lo nuevo', () => {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-cons-'))
  const carpeta = path.join(casa, 'proyectos', 'cobranza')
  const dir = path.join(casa, '.claude', 'projects', carpeta.replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(path.join(dir, 'sesion-1', 'subagents'), { recursive: true })
  const u = { input_tokens: 10, cache_read_input_tokens: 50000, cache_creation_input_tokens: 2000, cache_creation: { ephemeral_5m_input_tokens: 1500, ephemeral_1h_input_tokens: 500 }, output_tokens: 300 }
  const viejo = new Date(Date.now() - 20 * 86400000)
  fs.writeFileSync(
    path.join(dir, 'sesion-1.jsonl'),
    JSON.stringify({ type: 'user', message: { role: 'user', content: 'hola' } }) + '\n' +
      respuesta('m1', 'claude-opus-5-5', u) +
      respuesta('m0', 'claude-opus-5-5', u, viejo) +
      JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { id: 'x', model: '<synthetic>', usage: { input_tokens: 0, output_tokens: 0 } } }) + '\n' +
      '{"type":"assistant","roto',
  )
  fs.writeFileSync(path.join(dir, 'sesion-1', 'subagents', 'agent-a.jsonl'), respuesta('s1', 'claude-haiku-5-5', { input_tokens: 20000, cache_read_input_tokens: 90000, output_tokens: 100 }))
  const c = crearContador({ casa })
  assert.deepEqual([...c.leer([carpeta])], [carpeta])
  const hora = new Date().toISOString().slice(0, 13)
  assert.deepEqual(c.horas(carpeta)[hora], { 'claude-opus-5-5': [10, 50000, 1500, 500, 300, 1], 'claude-haiku-5-5 (>100K)': [20000, 90000, 0, 0, 100, 1] })
  assert.equal(Object.keys(c.horas(carpeta)).length, 1, 'lo de hace 20 días no cuenta')
  // Sin cambios: nada que leer. Se completa la línea rota (era otra respuesta) y llega una nueva: solo eso se suma.
  assert.equal(c.leer([carpeta]).size, 0)
  fs.appendFileSync(path.join(dir, 'sesion-1.jsonl'), '"}\n' + respuesta('m2', 'claude-opus-5-5', { input_tokens: 5, cache_read_input_tokens: 1000, output_tokens: 50 }))
  c.leer([carpeta])
  assert.deepEqual(c.horas(carpeta)[hora]['claude-opus-5-5'], [15, 51000, 1500, 500, 350, 2])
})

test('consumo en LabCel: por ventana y resumen, solo admin/dev', async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-consumo-'))
  const casa = path.join(datos, 'casa')
  const carpeta = path.join(datos, 'proyectos', 'financiera')
  fs.mkdirSync(carpeta, { recursive: true })
  const dir = path.join(casa, '.claude', 'projects', carpeta.replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(dir, { recursive: true })
  const ayer = new Date(Date.now() - 86400000)
  fs.writeFileSync(
    path.join(dir, 's.jsonl'),
    respuesta('a1', 'claude-opus-5-5', { input_tokens: 1000000, output_tokens: 0 }) +
      respuesta('a2', 'claude-opus-5-5', { input_tokens: 0, output_tokens: 100000 }) +
      respuesta('a3', 'claude-sonnet-5-5', { input_tokens: 0, cache_read_input_tokens: 1000000, output_tokens: 0 }, ayer),
  )
  const db = abrirBase(':memory:')
  const brayan = crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  crearUsuario(db, { usuario: 'julio', nombre: 'Julio', clave: 'clave-julio-1', rol: 'miembro' })
  const obrero = proveedorFalso('obrero', () => ({ texto: 'ok' }))
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor } = armar(config, { db, cabeza: obrero, obrero, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (u) =>
    (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario: u, clave: `clave-${u}-1` }) })).headers.get('set-cookie').split(';')[0]
  const como = (cookie) => async (ruta) => {
    const r = await fetch(url + ruta, { headers: { cookie } })
    return { status: r.status, datos: await r.json().catch(() => null) }
  }
  const admin = como(await entrar('brayan'))
  const deJulio = como(await entrar('julio'))
  const tmux = async (args) => (args[0] === 'list-panes' ? ['%2', 'financiera', 'claude', carpeta, 'claude', 120, 40].join('\t') + '\n' : '')
  const { token } = crearAgenteVentanas(db, { nombre: 'mesa@vps', usuarioId: brayan })
  const agente = crearAgente({ servidor: url, llave: token, tmux, equipo: 'vps', cuenta: 'mesa', casa, ritmo: { info: 0, consumo: 0 } })
  try {
    await agente.ciclo()
    await agente.ciclo()
    const id = (await admin('/api/ventanas')).datos[0].id
    assert.equal((await deJulio('/api/ventanas/consumo')).status, 403)
    const r = (await admin('/api/ventanas/consumo')).datos
    assert.equal(r.dias.length, 7)
    assert.equal(r.ventanas.length, 1)
    const v = r.ventanas[0]
    assert.equal(v.sesion, 'financiera')
    assert.equal(v.agenteId, id)
    cerca(v.hoy, 4 + 2) // Opus 5.5: 1M entrada $4 + 100k salida $2
    cerca(v.total, 6 + 0.1) // + ayer: Sonnet 5.5, 1M de caché leída $0.10
    cerca(r.porDia[hoyLocal()], 6)
    assert.equal(v.mensajes, 3)

    const d = (await admin(`/api/ventanas/${id}/2/consumo`)).datos
    assert.equal(d.dias.at(-1).dia, hoyLocal())
    assert.equal(d.hoy.entrada, 1000000)
    assert.equal(d.hoy.salida, 100000)
    assert.equal(d.dias.at(-2).cache_lee, 1000000)
    cerca(d.modelos['claude-sonnet-5-5'], 0.1)
    assert.equal((await deJulio(`/api/ventanas/${id}/2/consumo`)).status, 403)

    // Otra respuesta más tarde: se reemplaza lo de los últimos días (no se duplica).
    fs.appendFileSync(path.join(dir, 's.jsonl'), respuesta('a4', 'claude-opus-5-5', { input_tokens: 0, output_tokens: 50000 }))
    await agente.ciclo()
    cerca((await admin('/api/ventanas/consumo')).datos.ventanas[0].hoy, 7)
    await agente.ciclo()
    cerca((await admin('/api/ventanas/consumo')).datos.ventanas[0].hoy, 7)
  } finally {
    await new Promise((r) => servidor.close(r))
  }
})
