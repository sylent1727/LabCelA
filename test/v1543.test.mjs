// Tras un reinicio de la máquina las ventanas vuelven con su conversación (1.54.3): las de LabCel solas, las demás con un botón.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import test from 'node:test'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { armar } from '../src/iniciar.js'
import { proveedorFalso } from '../src/llm.js'
import { crearAgenteVentanas } from '../src/ventanas.js'

const pedirCjs = createRequire(import.meta.url)
const { crearAgente } = pedirCjs('../agente-ventanas/ventanas.js')
const { crearAbiertas } = pedirCjs('../agente-ventanas/abiertas.js')
const temporal = () => fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-1543-'))

test('qué se recuerda: aguanta el apagado, olvida lo cerrado a propósito y solo cuenta un reinicio de verdad', () => {
  const archivo = path.join(temporal(), 'a.json')
  let t = 1e12
  let arranque = 'uno'
  const abrir = () => crearAbiertas({ archivo, arranque: () => arranque, ahora: () => t })
  const v = (sesion, labcel) => ({ sesion, carpeta: '/x', conversacion: `${sesion}-12345678`, labcel, de: '' })
  let a = abrir()
  a.ver([v('infra', false), v('tema', true), v('cerrada', true), v('vieja', false)], new Set(['infra', 'tema', 'cerrada', 'vieja']))
  a.olvidar('cerrada')
  t += 4 * 60000
  a.ver([v('infra', false), v('tema', true)], new Set(['infra', 'tema']))
  t += 2 * 60000 // «vieja» lleva 6 minutos sin Claude: ya no estaba abierta
  a.ver([], new Set()) // la máquina se está apagando: tmux murió antes que el agente
  a = abrir()
  assert.deepEqual(a.cerradas(), [], 'reiniciar solo el agente no es un reinicio')
  arranque = 'dos'
  a = abrir()
  assert.deepEqual(a.cerradas().map((c) => c.sesion), ['infra', 'tema'])
  assert.equal(a.siguiente().sesion, 'tema')
  assert.equal(a.siguiente(), null, 'la de otro no se abre sola, y la de LabCel se intenta una vez')
  a.ver([], new Set(['tema']))
  assert.deepEqual(abrir().cerradas().map((c) => c.sesion), ['infra'])
  t += 8 * 24 * 3600000
  a = abrir()
  a.ver([], new Set())
  assert.deepEqual(a.cerradas(), [])
  assert.equal(crearAbiertas({ archivo, arranque: () => '' }).activo, false)
})

test('del reinicio a la pantalla: una se abre sola con su conversación y la otra con el botón', async (t) => {
  const casa = temporal()
  const carpeta = path.join(casa, 'trabajo')
  const proyecto = path.join(casa, '.claude', 'projects', carpeta.replace(/[^a-zA-Z0-9]/g, '-'))
  for (const d of [carpeta, proyecto, path.join(casa, '.claude', 'sessions')]) fs.mkdirSync(d, { recursive: true })
  const conversacion = (pid, id) => {
    fs.writeFileSync(path.join(casa, '.claude', 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId: id, cwd: carpeta }))
    fs.writeFileSync(path.join(proyecto, `${id}.jsonl`), JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: 'hola' } }) + '\n')
  }
  conversacion(100, 'aaaa-1111-infra')
  conversacion(200, 'bbbb-2222-tema')
  let panes = [{ id: 1, sesion: 't-infra', pid: 50 }, { id: 2, sesion: 'tema', pid: 60, labcel: '1', de: 't-infra' }, { id: 3, sesion: 'sola', pid: 70, programa: 'bash' }]
  const abiertas = []
  const tmux = async (args) => {
    if (args[0] === 'list-panes') return panes.map((p) => [`%${p.id}`, p.sesion, 'x', carpeta, p.programa || 'claude', 200, 50, p.pid, p.labcel || '', p.de || ''].join('\t')).join('\n')
    if (args[0] === 'capture-pane') return '❯ '
    if (args[0] !== 'new-session') throw new Error(`tmux falso: ${args[0]}`)
    abiertas.push(args)
    panes.push({ id: 10 + panes.length, sesion: args[args.indexOf('-s') + 1], pid: 900 + panes.length, labcel: args.includes('@labcel') ? '1' : '' })
    return ''
  }
  const db = abrirBase(':memory:')
  const david = crearUsuario(db, { usuario: 'david', nombre: 'David', clave: 'clave-david-12', rol: 'admin' })
  crearUsuario(db, { usuario: 'luz', nombre: 'Luz', clave: 'clave-luz-123' })
  const falso = proveedorFalso('x', () => ({ texto: 'ok' }))
  const { servidor } = armar({ puerto: 0, host: '127.0.0.1', datos: casa, modo: 'auto', carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }, { db, cabeza: falso, obrero: falso, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  t.after(() => (servidor.closeAllConnections(), servidor.close()))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (usuario, clave) => (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario, clave }) })).headers.get('set-cookie').split(';')[0]
  const pedir = async (cookie, metodo, ruta, cuerpo) => {
    const r = await fetch(url + ruta, { method: metodo, headers: { cookie, 'content-type': 'application/json', 'x-mesa': '1' }, body: cuerpo && JSON.stringify(cuerpo) })
    return { status: r.status, cuerpo: await r.json().catch(() => null) }
  }
  const { token } = crearAgenteVentanas(db, { nombre: 'mesa', usuarioId: david })
  let arranque = 'uno'
  const padres = new Map([[100, 50], [200, 60], [50, 1], [60, 1]])
  const agente = () => crearAgente({ servidor: url, llave: token, tmux, git: async () => { throw new Error('no') }, equipo: 'vps', cuenta: 'mesa', casa, procesos: () => padres, vivo: (p) => padres.has(p), ritmo: { info: 0, reabrir: 0 }, abiertasEn: path.join(casa, 'abiertas.json'), arranque: () => arranque })
  await agente().ciclo()
  // Se reinicia la máquina.
  panes = []
  padres.clear()
  arranque = 'dos'
  const nuevo = agente()
  await nuevo.ciclo()
  assert.equal(abiertas.length, 1)
  assert.ok(abiertas[0].includes('tema') && abiertas[0].some((x) => x.includes('claude --resume bbbb-2222-tema;')))
  assert.deepEqual(abiertas[0].slice(-3), ['tema', '@labcel_de', 't-infra'])
  await nuevo.ciclo()
  assert.equal(abiertas.length, 1, 'la que no es de LabCel no se abre sola')

  const jefe = await entrar('david', 'clave-david-12')
  const luz = await entrar('luz', 'clave-luz-123')
  const cerradas = async () => (await pedir(jefe, 'GET', '/api/ventanas/mapa')).cuerpo.cerradas
  const [c, ...mas] = await cerradas()
  assert.equal(mas.length, 0, 'ni la terminal sin Claude ni la que ya abrió')
  assert.deepEqual([c.sesion, c.sola, c.abriendo], ['t-infra', false, false])
  const ruta = `/api/ventanas/${c.agenteId}/reabrir`
  assert.equal((await pedir(luz, 'POST', ruta, { sesiones: ['t-infra'] })).status, 403)
  assert.equal((await pedir(jefe, 'POST', ruta, { sesiones: ['otra'] })).status, 404)
  assert.equal((await pedir(jefe, 'POST', ruta, { sesiones: ['t-infra'] })).status, 200)
  assert.equal((await cerradas())[0].abriendo, true)
  await nuevo.ciclo()
  assert.ok(abiertas[1].some((x) => x.includes('claude --resume aaaa-1111-infra;')))
  assert.ok(!abiertas[1].includes('@labcel'), 'no se hace pasar por una de LabCel')
  await nuevo.ciclo()
  assert.deepEqual(await cerradas(), [])
})
