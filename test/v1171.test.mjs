// v1.17.1: las ventanas de Claude Code se ven como chat. El agente lee la conversación que Claude Code guarda
// (~/.claude/projects/<carpeta>/<sesión>.jsonl) y el servidor la junta en memoria; de la pantalla sale si Claude está
// trabajando o pregunta algo con opciones.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearAgenteVentanas, estadoDePantalla } from '../src/ventanas.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'

const { crearAgente, mensajesDeLinea, archivoDeSesion } = createRequire(import.meta.url)('../agente-ventanas/ventanas.js')

const linea = (o) => JSON.stringify({ uuid: `u${Math.random().toString(36).slice(2, 8)}`, timestamp: '2026-12-09T18:00:00.000Z', ...o }) + '\n'
const usuario = (texto, extra = {}) => linea({ type: 'user', message: { role: 'user', content: texto }, ...extra })
const claude = (bloques, extra = {}) => linea({ type: 'assistant', message: { role: 'assistant', content: bloques }, ...extra })

test('conversación de Claude Code → mensajes de chat (sin avisos internos, pensamientos ni subagentes)', () => {
  const m = (l) => mensajesDeLinea(l.trim()).map((x) => `${x.quien}: ${x.texto}`)
  assert.deepEqual(m(usuario('revisa el corte de caja')), ['persona: revisa el corte de caja'])
  assert.deepEqual(m(usuario('hola<system-reminder>cosas internas</system-reminder>')), ['persona: hola'])
  assert.deepEqual(m(usuario('<command-name>/clear</command-name>\n<command-args></command-args>')), ['persona: /clear'])
  assert.deepEqual(m(usuario('<local-command-stdout>salida</local-command-stdout>')), [])
  assert.deepEqual(m(usuario('aviso', { isMeta: true })), [])
  assert.deepEqual(m(usuario('de un subagente', { isSidechain: true })), [])
  assert.deepEqual(m(usuario([{ type: 'tool_result', content: 'muchas líneas' }])), [])
  assert.deepEqual(
    m(claude([{ type: 'thinking', thinking: 'pienso' }, { type: 'text', text: 'Listo, ya quedó.' }, { type: 'tool_use', name: 'Bash', input: { command: 'npm test', description: 'Correr las pruebas' } }])),
    ['claude: Listo, ya quedó.', 'herramienta: Bash: Correr las pruebas'],
  )
  assert.deepEqual(m('{roto'), [])
})

test('de la pantalla: trabajando, o una pregunta con opciones (permiso) dentro de su recuadro', () => {
  assert.deepEqual(estadoDePantalla('\x1b[2m✻ Pensando… (12s · esc to interrupt)\x1b[0m\n> '), { trabajando: true, pregunta: null })
  const permiso = [
    '● Bash(rm -rf dist)',
    '╭──────────────────────────────────────╮',
    '│ Bash command                         │',
    '│   rm -rf dist                        │',
    '│ Do you want to proceed?              │',
    '│ \x1b[36m❯ 1. Yes\x1b[0m                             │',
    "│   2. Yes, and don't ask again        │",
    '│   3. No, and tell Claude what to do  │',
    '╰──────────────────────────────────────╯',
  ].join('\n')
  const e = estadoDePantalla(permiso)
  assert.equal(e.trabajando, false)
  assert.match(e.pregunta.texto, /Do you want to proceed\?/)
  assert.deepEqual(e.pregunta.opciones.map((o) => `${o.n}${o.elegida ? '*' : ''} ${o.texto}`), ['1* Yes', "2 Yes, and don't ask again", '3 No, and tell Claude what to do'])
  // Una lista numerada vieja en la conversación (no al final) no es pregunta.
  assert.equal(estadoDePantalla('1. uno\n2. dos\nmás texto\notra línea\n\n> \n? for shortcuts\na\nb\nc\nd\ne').pregunta, null)
})

test('la ventana como chat: quién escribió qué, solo lo nuevo, sesión nueva y servidor reiniciado', async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-vtc-'))
  const casa = path.join(datos, 'casa')
  const proyecto = path.join(casa, '.claude', 'projects', '-home-mesa-labcel')
  fs.mkdirSync(proyecto, { recursive: true })
  const sesion1 = path.join(proyecto, 'sesion-1.jsonl')
  fs.writeFileSync(sesion1, usuario('hola, soy mesa') + claude([{ type: 'text', text: '¡Hola! ¿En qué trabajamos?' }]))
  assert.equal(archivoDeSesion(casa, '/home/mesa/labcel'), sesion1)
  assert.equal(archivoDeSesion(casa, '/home/mesa/otra'), null)

  const db = abrirBase(':memory:')
  const brayan = crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  const falso = proveedorFalso('x', () => ({ texto: 'ok' }))
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor } = armar(config, { db, cabeza: falso, obrero: falso, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const cookie = (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario: 'brayan', clave: 'clave-brayan-1' }) })).headers.get('set-cookie').split(';')[0]
  const pedir = (metodo, ruta, cuerpo) => fetch(url + ruta, { method: metodo, headers: { cookie, 'content-type': 'application/json', 'x-mesa': '1' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })

  const pane = { texto: '> ' }
  const tmux = async (args) => {
    if (args[0] === 'list-panes') return ['%7', 'labcel', 'claude', '/home/mesa/labcel', 'claude', 120, 40].join('\t') + '\n'
    if (args[0] === 'capture-pane') return pane.texto
    return ''
  }
  const { token } = crearAgenteVentanas(db, { nombre: 'mesa@vps', usuarioId: brayan })
  const agente = crearAgente({ servidor: url, llave: token, tmux, equipo: 'vps', cuenta: 'mesa', casa })
  const chat = async (c = 0, p = 0) => {
    const r = await pedir('GET', `/api/ventanas/${id}/7/chat?c=${c}&p=${p}`)
    return r.status === 204 ? null : r.json()
  }
  let id
  try {
    await agente.ciclo()
    id = (await (await pedir('GET', '/api/ventanas')).json())[0].id
    assert.equal((await chat()).cargando, true)
    await agente.ciclo() // se entera de que la ven como chat…
    await agente.ciclo() // …y la manda
    let d = await chat()
    assert.deepEqual(d.mensajes.map((m) => `${m.quien}${m.autor ? `(${m.autor})` : ''}: ${m.texto}`), ['persona(mesa): hola, soy mesa', 'claude: ¡Hola! ¿En qué trabajamos?'])
    assert.equal(d.trabajando, false)
    assert.equal(await chat(d.c, d.p), null) // sin cambios: 204

    // Brayan escribe desde LabCel; Claude Code lo anota en su conversación (y deja una línea a medias).
    assert.equal((await pedir('POST', `/api/ventanas/${id}/7/teclas`, { texto: 'revisa el login  por favor' })).status, 200)
    fs.appendFileSync(sesion1, usuario('revisa el login por favor') + '{"type":"assistant","mess')
    pane.texto = '✻ Revisando… (3s · esc to interrupt)'
    await agente.ciclo()
    const antes = d
    d = await chat(d.c, d.p)
    assert.equal(d.trabajando, true)
    assert.equal(d.mensajes.length, 3)
    assert.equal(d.mensajes[2].autor, 'Brayan') // lo mandó él desde LabCel
    assert.equal(d.mensajes[0].id, antes.mensajes[0].id) // lo de antes no se volvió a mandar, se agregó lo nuevo
    // Se completa la línea a medias.
    fs.appendFileSync(sesion1, 'age":{"content":[{"type":"text","text":"Ya lo revisé."}]}}\n')
    pane.texto = '> '
    await agente.ciclo()
    d = await chat(d.c, d.p)
    assert.equal(d.mensajes.at(-1).texto, 'Ya lo revisé.')
    assert.equal(d.trabajando, false)

    // /clear o sesión nueva en esa carpeta: se ve la nueva DESPUÉS de lo de antes (1.32.27: el historial se guarda).
    const historial = ['hola, soy mesa', '¡Hola! ¿En qué trabajamos?', 'revisa el login por favor', 'Ya lo revisé.', 'empezamos otra']
    const sesion2 = path.join(proyecto, 'sesion-2.jsonl')
    fs.writeFileSync(sesion2, usuario('empezamos otra'))
    fs.utimesSync(sesion2, new Date(), new Date(Date.now() + 5000))
    await agente.ciclo()
    d = await chat(d.c, d.p)
    assert.deepEqual(d.mensajes.map((m) => m.texto), historial)

    // El agente se reinicia (p. ej. al actualizar): empieza sin nada y vuelve a mandar la conversación completa.
    const otro = crearAgente({ servidor: url, llave: token, tmux, equipo: 'vps', cuenta: 'mesa', casa })
    await otro.ciclo()
    await chat()
    await otro.ciclo()
    await otro.ciclo()
    assert.deepEqual((await chat()).mensajes.map((m) => m.texto), historial, 'el agente reinicia y no se repite nada')

    // Ventana que no es de Claude Code: sinChat.
    fs.rmSync(path.join(casa, '.claude'), { recursive: true })
    await agente.ciclo()
    d = await chat()
    assert.equal(d.sinChat, false, 'el historial guardado se sigue viendo')
    assert.deepEqual(d.mensajes.map((m) => m.texto), historial)
  } finally {
    servidor.closeAllConnections()
    servidor.close()
  }
})
