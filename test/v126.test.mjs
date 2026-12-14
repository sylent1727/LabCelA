// 1.26: obrero de fábrica DeepSeek V4 Flash (el viejo deepseek-chat pasa solo), caché de Claude por OpenRouter,
// solicitudes a la terminal (cola que espera a que la ventana esté libre) y Codex con la cuenta del dueño del agente.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearAgenteVentanas } from '../src/ventanas.js'
import { armar } from '../src/iniciar.js'
import { proveedorFalso } from '../src/llm.js'
import { crearAjustes, MODELO_OBRERO } from '../src/ajustes.js'
import { proveedorCompatibleOpenAI, costoUsd } from '../src/llm.js'

const { crearAgente, respuestaTras } = createRequire(import.meta.url)('../agente-ventanas/ventanas.js')
const linea = (o) => JSON.stringify({ uuid: `u${Math.random().toString(36).slice(2, 8)}`, timestamp: '2026-12-13T18:00:00.000Z', ...o }) + '\n'
const persona = (contenido, extra = {}) => linea({ type: 'user', message: { role: 'user', content: contenido }, ...extra })
const claude = (bloques) => linea({ type: 'assistant', message: { role: 'assistant', content: bloques } })
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms))

// Servidor de prueba con un agente de ventanas falso (tmux y Codex simulados).
async function montar({ obrero, conCodex = false, correrCodex } = {}) {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-126-'))
  const casa = path.join(datos, 'casa')
  const proyecto = path.join(casa, '.claude', 'projects', '-home-mesa-orquestador')
  fs.mkdirSync(proyecto, { recursive: true })
  const conversacion = path.join(proyecto, 'sesion-1.jsonl')
  fs.writeFileSync(conversacion, persona('hola') + claude([{ type: 'text', text: 'Listo para trabajar.' }]))
  const db = abrirBase(':memory:')
  const ids = {
    david: crearUsuario(db, { usuario: 'david', nombre: 'David', clave: 'clave-david-1', rol: 'dev' }),
    brayan: crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' }),
    julio: crearUsuario(db, { usuario: 'julio', nombre: 'Julio', clave: 'clave-julio-1', rol: 'miembro' }),
    pedro: crearUsuario(db, { usuario: 'pedro', nombre: 'Pedro', clave: 'clave-pedro-1', rol: 'miembro' }),
  }
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const modelos = obrero ? { cabeza: obrero, obrero } : {}
  const app = armar(config, { db, ...modelos, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => app.servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${app.servidor.address().port}`
  const entrar = async (u) =>
    (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario: u, clave: `clave-${u}-1` }) })).headers.get('set-cookie').split(';')[0]
  const como = (cookie) => async (metodo, ruta, cuerpo) => {
    const r = await fetch(url + ruta, { method: metodo, headers: { cookie, 'content-type': 'application/json', 'x-mesa': '1' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
    const texto = await r.text()
    let json = null
    try {
      json = JSON.parse(texto)
    } catch {}
    return { status: r.status, json, texto }
  }
  const tecleado = []
  const estado = { pantalla: 'Claude Code\n\n❯ \n' } // libre
  const tmux = async (args, entrada) => {
    if (args[0] === 'list-panes') return ['%7', 'orquestador', 'claude', '/home/mesa/orquestador', 'claude', 120, 40].join('\t') + '\n'
    if (args[0] === 'capture-pane') return estado.pantalla
    if (args[0] === 'send-keys') tecleado.push(args.slice(1).join(' '))
    if (args[0] === 'load-buffer') tecleado.push(`pegado: ${entrada}`)
    return ''
  }
  const { token } = crearAgenteVentanas(db, { nombre: 'mesa@vps', usuarioId: ids.brayan })
  const nuevoAgente = () => crearAgente({ servidor: url, llave: token, tmux, equipo: 'vps', cuenta: 'mesa', casa, codex: conCodex, correrCodex, ritmo: { tecla: 0, solicitud: 0, info: 0 } })
  return { app, db, ids, url, casa, conversacion, tecleado, estado, nuevoAgente, como, entrar, cerrar: () => (app.servidor.closeAllConnections(), app.servidor.close()) }
}

test('el obrero de fábrica es DeepSeek V4 Flash y el viejo guardado se cambia solo', () => {
  const db = abrirBase(':memory:')
  const a = crearAjustes(db, null)
  assert.equal(MODELO_OBRERO, 'deepseek/deepseek-v4-flash')
  assert.deepEqual(a.general().obrero, { proveedor: 'openrouter', modelo: 'deepseek/deepseek-v4-flash' })
  // Un servidor que guardó sus ajustes con el modelo viejo.
  db.prepare("INSERT INTO ajustes (clave, valor) VALUES ('general', ?)").run(JSON.stringify({ obrero: { proveedor: 'openrouter', modelo: 'deepseek/deepseek-chat' } }))
  assert.equal(a.general().obrero.modelo, 'deepseek/deepseek-v4-flash')
  // Lo que alguien eligió a propósito no se toca.
  a.guardarGeneral({ obrero: { proveedor: 'openrouter', modelo: 'anthropic/claude-haiku-5.5' } })
  assert.equal(a.general().obrero.modelo, 'anthropic/claude-haiku-5.5')
  a.guardarGeneral({ obrero: { proveedor: 'deepseek', modelo: 'deepseek-chat' } })
  assert.deepEqual(a.general().obrero, { proveedor: 'deepseek', modelo: 'deepseek-chat' }, 'la API directa de DeepSeek sigue con su nombre')
  // Precio de respaldo (si OpenRouter no manda el costo).
  const uso = { entrada: 1e6, salida: 1e6, cache_lectura: 1e6, cache_escritura: 0 }
  assert.ok(Math.abs(costoUsd('deepseek/deepseek-v4-flash', uso) - (0.09 + 0.18 + 0.018)) < 1e-9)
  assert.ok(Math.abs(costoUsd('deepseek/deepseek-chat', uso) - (0.32 + 0.89 + 0.32)) < 1e-9)
})

test('Claude por OpenRouter marca el system para caché; los demás mandan texto normal', async () => {
  const cuerpos = []
  const fetchViejo = globalThis.fetch
  globalThis.fetch = async (url, op) => {
    cuerpos.push(JSON.parse(op.body))
    return new Response(JSON.stringify({ model: 'x', choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 80 }, cost: 0.0001 } }), { status: 200 })
  }
  try {
    const mensajes = [{ rol: 'user', texto: 'hola' }]
    const claude = proveedorCompatibleOpenAI({ nombre: 'openrouter', base: 'https://openrouter.ai/api/v1', modelo: 'anthropic/claude-sonnet-5.5', apiKey: 'k' })
    const r = await claude.chat({ system: 'Reglas fijas', mensajes })
    assert.deepEqual(cuerpos[0].messages[0], { role: 'system', content: [{ type: 'text', text: 'Reglas fijas', cache_control: { type: 'ephemeral' } }] })
    assert.equal(r.uso.cache_lectura, 80)
    assert.equal(r.uso.entrada, 20)
    assert.equal(r.usd, 0.0001)
    // Con esquema JSON también va como bloque con caché (el esquema es fijo por tipo de llamada).
    await claude.chat({ system: 'Reglas fijas', mensajes, esquemaJson: { type: 'object' } })
    assert.match(cuerpos[1].messages[0].content[0].text, /^Reglas fijas\n\nResponde SOLO con un objeto JSON/)
    assert.deepEqual(cuerpos[1].messages[0].content[0].cache_control, { type: 'ephemeral' })
    // DeepSeek por OpenRouter y la API directa de DeepSeek: texto normal (cachean solos).
    await proveedorCompatibleOpenAI({ nombre: 'openrouter', base: 'https://openrouter.ai/api/v1', modelo: 'deepseek/deepseek-v4-flash', apiKey: 'k' }).chat({ system: 'Reglas fijas', mensajes })
    await proveedorCompatibleOpenAI({ nombre: 'deepseek', modelo: 'anthropic/x', apiKey: 'k' }).chat({ system: 'Reglas fijas', mensajes })
    assert.equal(cuerpos[2].messages[0].content, 'Reglas fijas')
    assert.equal(cuerpos[3].messages[0].content, 'Reglas fijas')
  } finally {
    globalThis.fetch = fetchViejo
  }
})

test('respuestaTras: lo que contestó la ventana después de la marca, hasta que alguien escribe otra cosa', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-126r-'))
  const f = path.join(dir, 's.jsonl')
  fs.writeFileSync(f, persona('otra cosa') + claude([{ type: 'text', text: 'viejo' }]))
  assert.equal(respuestaTras(f, 'solicitud #4]'), null)
  fs.appendFileSync(
    f,
    persona('[LabCel · Julio · solicitud #4] agrega el botón') +
      claude([{ type: 'text', text: 'Voy.' }, { type: 'tool_use', name: 'Edit', input: {} }]) +
      persona([{ type: 'tool_result', content: 'ok' }]) +
      linea({ type: 'assistant', isSidechain: true, message: { role: 'assistant', content: [{ type: 'text', text: 'de un subagente' }] } }) +
      claude([{ type: 'text', text: 'Listo: agregué el botón y pasan las pruebas.' }]) +
      persona('ahora otra cosa de David') +
      claude([{ type: 'text', text: 'esto ya no es de la solicitud' }]),
  )
  assert.deepEqual(respuestaTras(f, 'solicitud #4]'), { texto: 'Voy.\n\nListo: agregué el botón y pasan las pruebas.' })
  assert.equal(respuestaTras(path.join(dir, 'no-existe.jsonl'), 'x'), null)
})

test('solicitudes: cola por terminal, se escriben solo con la ventana libre y la respuesta llega al chat', async () => {
  const m = await montar({ obrero: proveedorFalso('obrero', () => ({ texto: 'ok' })) })
  const admin = m.como(await m.entrar('brayan'))
  const julio = m.como(await m.entrar('julio'))
  const pedro = m.como(await m.entrar('pedro'))
  try {
    const caja = Number(m.db.prepare("INSERT INTO puestos (nombre) VALUES ('Caja')").run().lastInsertRowid)
    m.db.prepare('INSERT INTO puesto_miembros (puesto_id, usuario_id) VALUES (?, ?)').run(caja, m.ids.julio)
    const asis = { nombre: 'Orquestador', descripcion: 'La terminal de David', agente: 'mesa@vps', sesion: 'orquestador', puestos: [caja] }
    const { id } = (await admin('POST', '/api/admin/asistentes', asis)).json
    // Sin «recibe tareas» no se puede; Pedro (sin el puesto) tampoco lo ve.
    assert.equal((await julio('POST', '/api/solicitudes', { asistente_id: id, texto: 'agrega un botón' })).status, 403)
    await admin('POST', '/api/admin/asistentes', { ...asis, id, tareas: true })
    assert.equal((await pedro('POST', '/api/solicitudes', { asistente_id: id, texto: 'x' })).status, 403)
    assert.deepEqual((await julio('GET', '/api/yo')).json.asistentes.map((a) => [a.nombre, a.tareas]), [['Orquestador', true]])

    // Julio pide dos cosas desde su chat normal.
    const conv = (await julio('POST', '/api/conversaciones', {})).json.id
    const s1 = (await julio('POST', '/api/solicitudes', { asistente_id: id, texto: 'agrega el botón de exportar', conversacion_id: conv })).json
    const s2 = (await julio('POST', '/api/solicitudes', { asistente_id: id, texto: 'línea 1\nlínea 2', conversacion_id: conv })).json
    assert.equal(s1.conversacion_id, conv)
    assert.equal(s2.antes, 1)
    let msjs = (await julio('GET', `/api/conversaciones/${conv}/mensajes`)).json
    assert.deepEqual(msjs.map((x) => x.rol), ['user', 'assistant', 'user', 'assistant'])
    assert.match(msjs[1].texto, /Solicitud #\d+ en cola para «Orquestador»/)

    // La terminal está trabajando: no se escribe nada.
    const agente = m.nuevoAgente()
    m.estado.pantalla = 'Pensando… (esc to interrupt)\n❯ \n'
    for (let i = 0; i < 4; i++) await agente.ciclo()
    assert.deepEqual(m.tecleado, [])

    // Libre dos revisiones seguidas: se escribe SOLO la primera, con el nombre de Julio y la marca.
    m.estado.pantalla = 'Claude Code\n\n❯ \n'
    for (let i = 0; i < 4; i++) await agente.ciclo()
    assert.equal(m.tecleado.length, 2, JSON.stringify(m.tecleado))
    assert.match(m.tecleado[0], new RegExp(`-l -- \\[LabCel · Julio · solicitud #${s1.id}\\] agrega el botón de exportar`))
    assert.match(m.tecleado[1], /Enter$/)
    let mias = (await julio('GET', '/api/solicitudes')).json
    assert.deepEqual(mias.map((s) => s.estado), ['en_cola', 'enviada'])
    assert.equal((await julio('DELETE', `/api/solicitudes/${s1.id}`)).status, 409) // ya se escribió

    // Trabaja y contesta; al quedar libre otra vez, la respuesta llega a la conversación de Julio.
    fs.appendFileSync(m.conversacion, persona(`[LabCel · Julio · solicitud #${s1.id}] agrega el botón de exportar`) + claude([{ type: 'text', text: 'Agregué el botón «Exportar».' }]))
    for (let i = 0; i < 4; i++) await agente.ciclo()
    mias = (await julio('GET', '/api/solicitudes')).json
    assert.equal(mias.find((s) => s.id === s1.id).estado, 'respondida')
    msjs = (await julio('GET', `/api/conversaciones/${conv}/mensajes`)).json
    assert.ok(msjs.some((x) => x.rol === 'assistant' && x.texto === `Respuesta de «Orquestador» (solicitud #${s1.id}):\n\nAgregué el botón «Exportar».`), JSON.stringify(msjs))

    // La segunda (varias líneas) va pegada, y después de la primera.
    assert.ok(m.tecleado.some((t) => t === `pegado: [LabCel · Julio · solicitud #${s2.id}] línea 1\nlínea 2`), JSON.stringify(m.tecleado))
    for (let i = 0; i < 2; i++) await agente.ciclo()
    assert.equal((await julio('GET', '/api/solicitudes')).json.find((s) => s.id === s2.id).estado, 'enviada')

    // Si el agente se reinicia, no la vuelve a escribir (la marca ya está en la conversación).
    fs.appendFileSync(m.conversacion, persona(`[LabCel · Julio · solicitud #${s2.id}] línea 1\nlínea 2`))
    const antes = m.tecleado.length
    const otro = m.nuevoAgente()
    for (let i = 0; i < 4; i++) await otro.ciclo()
    assert.equal(m.tecleado.length, antes)
    fs.appendFileSync(m.conversacion, claude([{ type: 'text', text: 'Hecho lo de las dos líneas.' }]))
    for (let i = 0; i < 4; i++) await otro.ciclo()
    assert.equal((await julio('GET', '/api/solicitudes')).json.find((s) => s.id === s2.id).estado, 'respondida')

    // Una en cola se puede cancelar (quien la pidió); el admin ve todas.
    // Sin caracteres de control (un Ctrl+C escondido no llega a la terminal).
    const s3 = (await julio('POST', '/api/solicitudes', { asistente_id: id, texto: 'otra\u0003\u001b[2J', conversacion_id: conv })).json
    assert.equal(m.db.prepare('SELECT texto FROM solicitudes WHERE id = ?').get(s3.id).texto, 'otra[2J')
    m.estado.pantalla = '(esc to interrupt)'
    assert.equal((await pedro('DELETE', `/api/solicitudes/${s3.id}`)).status, 404)
    assert.equal((await julio('DELETE', `/api/solicitudes/${s3.id}`)).status, 200)
    assert.equal((await admin('GET', '/api/admin/solicitudes')).json.find((s) => s.id === s3.id).estado, 'cancelada')
    assert.equal((await julio('GET', '/api/admin/solicitudes')).status, 403)
    const acciones = m.db.prepare("SELECT accion FROM bitacora WHERE accion LIKE 'solicitud_%' ORDER BY id").all().map((b) => b.accion)
    assert.deepEqual(acciones, ['solicitud_creada', 'solicitud_creada', 'solicitud_enviada', 'solicitud_respondida', 'solicitud_enviada', 'solicitud_respondida', 'solicitud_creada', 'solicitud_cancelada'])
  } finally {
    m.cerrar()
  }
})

test('solicitudes: las viejas vencen y un agente solo puede reportar las suyas', async () => {
  const m = await montar({ obrero: proveedorFalso('obrero', () => ({ texto: 'ok' })) })
  const julio = m.como(await m.entrar('julio'))
  try {
    m.db.prepare("INSERT INTO asistentes (nombre, agente, sesion, todos, tareas) VALUES ('Orquestador', 'mesa@vps', 'orquestador', 1, 1)").run()
    m.db.prepare("INSERT INTO asistentes (nombre, agente, sesion, todos, tareas) VALUES ('Otro', 'otro@vps', 'otra', 1, 1)").run()
    const [a1, a2] = m.db.prepare('SELECT id FROM asistentes ORDER BY id').all().map((x) => x.id)
    const vieja = (await julio('POST', '/api/solicitudes', { asistente_id: a1, texto: 'vieja' })).json
    const ajena = (await julio('POST', '/api/solicitudes', { asistente_id: a2, texto: 'de otro agente' })).json
    m.db.prepare("UPDATE solicitudes SET creada = datetime('now', '-49 hours') WHERE id = ?").run(vieja.id)
    // El agente mesa@vps reporta como respondida una solicitud de otro agente: no cuenta.
    const { token } = crearAgenteVentanas(m.db, { nombre: 'mesa@vps', usuarioId: m.ids.brayan })
    const r = await fetch(m.url + '/api/ventanas/sync', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ ventanas: [], solicitudes: { [ajena.id]: { estado: 'respondida', texto: 'falso' } } }) })
    const resp = await r.json()
    assert.deepEqual(resp.solicitudes, []) // la vieja ya venció
    const mias = (await julio('GET', '/api/solicitudes')).json
    assert.equal(mias.find((s) => s.id === ajena.id).estado, 'en_cola')
    const v = mias.find((s) => s.id === vieja.id)
    assert.equal(v.estado, 'error')
    assert.match(v.error, /Venció/)
    const msjs = (await julio('GET', `/api/conversaciones/${vieja.conversacion_id}/mensajes`)).json
    assert.match(msjs.at(-1).texto, /Venció: la terminal no quedó libre en 48 horas/)
  } finally {
    m.cerrar()
  }
})

test('Codex con la cuenta del dueño del agente: la pregunta va al agente, en solo lectura, con tope diario', async () => {
  const llamadas = []
  const correrCodex = async ({ prompt }) => {
    llamadas.push(prompt)
    if (/Clasifica la petición/.test(prompt)) return { codigo: 0, salida: JSON.stringify({ ruta: 'directa', grupos: [], skills: [], respuesta: 'Hola, soy Codex con el plan de David.' }), errores: '' }
    return { codigo: 0, salida: JSON.stringify({ texto: 'respuesta', llamadas: [] }), errores: '' }
  }
  const m = await montar({ conCodex: true, correrCodex })
  const david = m.como(await m.entrar('david'))
  const julio = m.como(await m.entrar('julio'))
  const agente = m.nuevoAgente()
  // Mientras la pregunta espera, el agente sigue sincronizando.
  const conAgente = async (promesa) => {
    let listo = false
    const p = promesa.finally(() => (listo = true))
    while (!listo) {
      await agente.ciclo()
      await dormir(10)
    }
    return p
  }
  const preguntar = async (quien, texto) => {
    const conv = (await quien('POST', '/api/conversaciones', {})).json.id
    const r = await conAgente(quien('POST', `/api/conversaciones/${conv}/preguntar`, { texto }))
    if (r.status !== 200) return { status: r.status, error: r.json?.error }
    const ev = r.texto.split('\n\n').filter((b) => b.startsWith('data: ')).map((b) => JSON.parse(b.slice(6)))
    return { status: 200, respuesta: ev.find((e) => e.tipo === 'respuesta')?.texto, error: ev.find((e) => e.tipo === 'error')?.texto }
  }
  try {
    await agente.ciclo()
    // Modo dev ve qué servidores tienen Codex encendido y lo elige.
    assert.deepEqual((await david('GET', '/api/dev/ajustes')).json.agentes_codex, ['mesa@vps'])
    assert.equal((await david('PUT', '/api/dev/ajustes', { obrero: { proveedor: 'codex', modelo: '' }, codex: { via: 'ventanas', agente: '' } })).status, 400)
    assert.equal((await david('PUT', '/api/dev/ajustes', { obrero: { proveedor: 'codex', modelo: '' }, codex: { via: 'ventanas', agente: 'mesa@vps', tope_dia: 2 } })).status, 200)

    let r = await preguntar(julio, '¿quién eres?')
    assert.equal(r.respuesta, 'Hola, soy Codex con el plan de David.')
    assert.equal(llamadas.length, 1)
    assert.match(llamadas[0], /PETICIÓN DE JULIO:\n¿quién eres\?/)
    assert.match(llamadas[0], /Devuelve SOLO JSON/)
    assert.match(llamadas[0], /^Contesta SOLO con la información de este mensaje. No leas/) // el agente lo antepone
    // Tope: 2 por persona al día; la tercera ya no llega a Codex. David (dev) no tiene tope.
    assert.equal((await preguntar(julio, 'otra')).status, 200)
    r = await preguntar(julio, 'una más')
    assert.equal(r.status, 429)
    assert.match(r.error, /Llegaste a tus 2 preguntas de hoy/)
    assert.equal(llamadas.length, 2)
    for (let i = 0; i < 3; i++) assert.equal((await preguntar(david, `pregunta ${i}`)).status, 200)
    assert.equal(llamadas.length, 5)
  } finally {
    m.cerrar()
  }
})

test('Codex por el agente: apagado o con error, un aviso claro', async () => {
  const m = await montar({ conCodex: false })
  const david = m.como(await m.entrar('david'))
  const agente = m.nuevoAgente()
  try {
    await agente.ciclo()
    assert.deepEqual((await david('GET', '/api/dev/ajustes')).json.agentes_codex, [])
    // Con el agente sin --codex: el servidor ni se lo pide.
    assert.throws(() => m.app.ventanas.pedirAgente('mesa@vps', { tipo: 'codex', prompt: 'x' }), /no está encendido Codex/)
    assert.throws(() => m.app.ventanas.pedirAgente('nadie', { tipo: 'codex', prompt: 'x' }), /no está conectado/)
  } finally {
    m.cerrar()
  }
  // Codex sin sesión iniciada en la cuenta.
  const m2 = await montar({ conCodex: true, correrCodex: async () => ({ codigo: 1, salida: '', errores: 'Error: not logged in (401)' }) })
  const agente2 = m2.nuevoAgente()
  try {
    await agente2.ciclo()
    const p = m2.app.ventanas.pedirAgente('mesa@vps', { tipo: 'codex', prompt: 'hola' }, 5000)
    let error
    p.catch((e) => (error = e))
    for (let i = 0; i < 20 && !error; i++) {
      await agente2.ciclo()
      await dormir(10)
    }
    assert.match(error?.message || '', /no tiene sesión \(«codex login»\)/)
  } finally {
    m2.cerrar()
  }
})
