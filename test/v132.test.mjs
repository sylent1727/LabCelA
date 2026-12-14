// 1.32: el mapa dice quién mueve cada ventana (LabCel o la terminal), quién trabaja en qué y avisa de choques;
// los pendientes tienen «Ir» a su ventana en el Chat, y la pestaña Ventanas es solo el mapa.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearAgenteVentanas } from '../src/ventanas.js'
import { SYSTEM_AUTOTABLERO } from '../src/autotablero.js'
import { choques, equipoAhora } from '../src/mapa.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'

const { crearAgente, ultimaPersona } = createRequire(import.meta.url)('../agente-ventanas/ventanas.js')
const linea = (rol, texto, hora = new Date().toISOString()) =>
  JSON.stringify({ type: rol, timestamp: hora, message: { role: rol, content: rol === 'user' ? texto : [{ type: 'text', text: texto }] } }) + '\n'
const resultado = () => JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: [{ type: 'tool_result', content: 'salida' }] } }) + '\n'
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

test('ultimaPersona: el último mensaje de una persona (no resultados de herramientas)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-132u-'))
  const f = path.join(dir, 's.jsonl')
  fs.writeFileSync(f, linea('user', 'primero', '2026-12-14T10:00:00.000Z') + linea('assistant', 'ok') + linea('user', 'revisa   los\navisos', '2026-12-14T11:00:00.000Z') + linea('assistant', 'voy') + resultado())
  assert.deepEqual(ultimaPersona(f), { cuando: Date.parse('2026-12-14T11:00:00.000Z'), texto: 'revisa los avisos' })
  fs.writeFileSync(f, linea('assistant', 'solo Claude'))
  assert.equal(ultimaPersona(f), null)
  assert.equal(ultimaPersona(path.join(dir, 'no-existe.jsonl')), null)
})

test('choques y equipo: dos personas en una ventana, dos ventanas en el mismo código', () => {
  const ahora = Date.now()
  const ts = [
    { agenteId: 1, pane: '2', sesion: 'financiera', proyecto: 'Avisos', actividad: ahora - 60000, repo: { remoto: 'github.com/org/fin', totalCambios: 3, rama: 'main' }, personas: [{ quien: 'Brayan', via: 'labcel', cuando: ahora - 120000 }, { quien: 'mesa', via: 'terminal', cuando: ahora - 60000 }] },
    { agenteId: 1, pane: '3', sesion: 'financiera-2', proyecto: 'Pagos', actividad: ahora - 30000, repo: { remoto: 'github.com/org/fin', totalCambios: 1 }, personas: [{ quien: 'mesa', via: 'terminal', cuando: ahora - 30000 }] },
    { agenteId: 1, pane: '4', sesion: 'vieja', actividad: ahora - 5 * 3600e3, repo: { remoto: 'github.com/org/fin' }, personas: [] },
  ]
  const a = choques(ts, ahora)
  assert.equal(a.length, 2)
  assert.match(a[0].texto, /En «financiera» escribieron Brayan y mesa/)
  assert.deepEqual(a[1].sesiones, ['financiera', 'financiera-2'], 'la ventana sin movimiento no cuenta')
  assert.match(a[1].texto, /mismo código/)
  const e = equipoAhora(ts)
  assert.deepEqual(e.map((x) => [x.quien, x.via, x.ventanas.map((v) => v.sesion)]), [
    ['mesa', 'terminal', ['financiera-2', 'financiera']],
    ['Brayan', 'labcel', ['financiera']],
  ])
})

test('mapa: quién movió cada ventana, quién trabaja en qué, y «Ir» desde Mis pendientes', async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-132-'))
  const casa = path.join(datos, 'casa')
  const fin = path.join(datos, 'proyectos', 'financiera')
  const infra = path.join(datos, 'proyectos', 'infra')
  for (const c of [fin, infra]) fs.mkdirSync(c, { recursive: true })
  const conv = (c) => {
    const d = path.join(casa, '.claude', 'projects', c.replace(/[^a-zA-Z0-9]/g, '-'))
    fs.mkdirSync(d, { recursive: true })
    return path.join(d, 's.jsonl')
  }
  fs.writeFileSync(conv(fin), linea('user', 'arma la hoja') + linea('assistant', 'listo'))
  fs.writeFileSync(conv(infra), linea('user', 'reinicia el bot') + linea('assistant', 'hecho'))
  // Pendientes del tablero (el archivo manda).
  fs.mkdirSync(path.join(fin, '.labcel'), { recursive: true })
  fs.writeFileSync(path.join(fin, '.labcel', 'tablero.json'), JSON.stringify({ pendientes: [{ id: 'p1', texto: 'Revisar la hoja de renovaciones', quien: 'Brayan', estado: 'pendiente' }, { id: 'p2', texto: 'Subir el arreglo', quien: 'claude', estado: 'en_curso' }] }))

  const db = abrirBase(':memory:')
  const brayan = crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  const obrero = proveedorFalso('obrero', (p) => (p.system === SYSTEM_AUTOTABLERO ? { texto: JSON.stringify({ ficha: { proyecto: 'Hoja de renovaciones', area: 'Financiera', resumen: 'Arma la hoja', esperando: [] }, agregar: [], estados: [] }) } : { texto: 'ok' }))
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor } = armar(config, { db, cabeza: obrero, obrero, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const cookie = (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario: 'brayan', clave: 'clave-brayan-1' }) })).headers.get('set-cookie').split(';')[0]
  const api = async (metodo, ruta, cuerpo) => {
    const r = await fetch(url + ruta, { method: metodo, headers: { cookie, 'content-type': 'application/json', 'x-mesa': '1' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
    return { status: r.status, datos: await r.json().catch(() => null) }
  }
  const tmux = async (args) =>
    args[0] === 'list-panes' ? [['%2', 'financiera', 'claude', fin, 'claude', 120, 40].join('\t'), ['%3', 'infra', 'claude', infra, 'claude', 120, 40].join('\t')].join('\n') + '\n' : ''
  const { token } = crearAgenteVentanas(db, { nombre: 'mesa@vps', usuarioId: brayan })
  const agente = crearAgente({ servidor: url, llave: token, tmux, git: async () => { throw new Error('not a git repository') }, equipo: 'vps', cuenta: 'mesa', casa, ritmo: { info: 0, relevo: 0, consumo: 0, repo: 0, tecla: 0 } })
  let sigue = true
  const vueltas = (async () => {
    while (sigue) {
      await agente.ciclo().catch(() => {})
      await dormir(30)
    }
  })()
  try {
    await dormir(400)
    const id = (await api('GET', '/api/ventanas')).datos[0].id
    // Brayan le escribe a «financiera» desde LabCel y ese mensaje llega a su conversación.
    assert.equal((await api('POST', `/api/ventanas/${id}/2/teclas`, { texto: 'revisa los avisos de hoy' })).status, 200)
    fs.appendFileSync(conv(fin), linea('user', 'revisa los avisos de hoy'))
    await dormir(400)
    const m = (await api('GET', '/api/ventanas/mapa')).datos
    const t = (s) => m.areas.flatMap((a) => a.ventanas).find((x) => x.sesion === s)
    assert.equal(t('financiera').persona.quien, 'Brayan')
    assert.equal(t('financiera').persona.via, 'labcel')
    assert.equal(t('financiera').persona.texto, 'revisa los avisos de hoy')
    assert.equal(t('infra').persona.quien, 'mesa', 'lo que nadie mandó desde LabCel se escribió en la terminal (la cuenta)')
    assert.equal(t('infra').persona.via, 'terminal')
    assert.deepEqual(t('financiera').pendientes.lista.map((p) => p.id), ['p2', 'p1'], 'lo en curso primero')
    assert.deepEqual(m.equipo.map((x) => x.quien).sort(), ['Brayan', 'mesa'])
    assert.ok(Array.isArray(m.avisos))
    // Mis pendientes trae a dónde ir.
    const mios = (await api('GET', '/api/pendientes/mios')).datos
    assert.equal(mios.length, 1)
    assert.deepEqual(mios[0].ir, { agenteId: id, pane: '2', titulo: 'mesa@vps › financiera:claude' })
  } finally {
    sigue = false
    await vueltas
    servidor.closeAllConnections()
    servidor.close()
  }
})

test('pantalla: Ventanas es el mapa (abrir lleva al Chat), con quién trabaja en qué, filtros e «Ir»', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
  assert.match(app, /function irAVentanaEnChat\(\{ agenteId, pane, titulo \}, texto = '', resaltar = ''\)/)
  assert.match(app, /function abrirDesdeMapa\(t, texto = ''\) \{\n  irAVentanaEnChat\(/)
  assert.match(app, /Quién trabaja en qué/)
  assert.match(app, /Para no pisarse/)
  assert.match(app, /data-ir-pend=/)
  assert.match(app, /irAVentanaEnChat\(p\.ir, textoPendiente\(p\.texto\)\)/)
  assert.doesNotMatch(app, /data-vt-pane="\$\{esc\(v\.pane\)\}"/, 'la lista de la pestaña Ventanas ya no abre ventanas')
  assert.match(app, /while \(ciclo === vt\.ciclo && !\$\('#p-ventanas'\)\.hidden\)/)
  // El lector cierra pendientes por su cuenta.
  return import('../src/autotablero.js').then(({ SYSTEM_AUTOTABLERO: s }) => assert.match(s, /el equipo no quiere cerrarlos a mano/))
})
