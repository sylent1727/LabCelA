// 1.18: Asistentes. El equipo le pregunta desde el Chat a una ventana de Claude Code del servidor sin escribir en su
// terminal: primero con su conversación reciente (obrero), y si no alcanza, con una copia de solo lectura («a fondo»).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearAgenteVentanas } from '../src/ventanas.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'
import { SYSTEM_ASISTENTE } from '../src/orquestador.js'
import { herramientasPara } from '../src/herramientas.js'

const { crearAgente, textoDeLinea } = createRequire(import.meta.url)('../agente-ventanas/ventanas.js')

const linea = (o) => JSON.stringify({ uuid: `u${Math.random().toString(36).slice(2, 8)}`, timestamp: '2026-12-09T18:00:00.000Z', ...o }) + '\n'
const usuario = (contenido, extra = {}) => linea({ type: 'user', message: { role: 'user', content: contenido }, ...extra })
const claude = (bloques) => linea({ type: 'assistant', message: { role: 'assistant', content: bloques } })
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms))

test('la conversación de un asistente como texto: lo que le piden, lo que contesta, herramientas y resultados', () => {
  assert.equal(textoDeLinea(usuario('¿cómo va el corte?').trim()), '[2026-12-09T18:00] LE ESCRIBEN: ¿cómo va el corte?')
  assert.equal(
    textoDeLinea(claude([{ type: 'thinking', thinking: 'x' }, { type: 'text', text: 'Va bien.' }, { type: 'tool_use', name: 'Read', input: { file_path: 'pendientes.md' } }]).trim()),
    '[2026-12-09T18:00] RESPONDE: Va bien.\n[2026-12-09T18:00] USA Read: {"file_path":"pendientes.md"}',
  )
  assert.equal(textoDeLinea(usuario([{ type: 'tool_result', content: [{ type: 'text', text: '- pagar luz<system-reminder>interno</system-reminder>' }] }]).trim()), '[2026-12-09T18:00] RESULTADO: - pagar luz')
  assert.equal(textoDeLinea(usuario('de un subagente', { isSidechain: true }).trim()), '')
  assert.equal(textoDeLinea('{roto'), '')
  // Solo con asistentes a la vista llega la herramienta (y nunca escribe en su ventana).
  const yo = { puede_navegador: 1, puede_pc: 1 }
  assert.equal(herramientasPara(yo, ['asistentes'], {}).length, 0)
  assert.deepEqual(herramientasPara(yo, ['asistentes'], { asistentes: 1 }).map((h) => h.nombre), ['consultar_asistente'])
})

test('asistentes: quién los ve, respuesta con su conversación, «a fondo» con copia de solo lectura y tareas', async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-asis-'))
  const casa = path.join(datos, 'casa')
  const proyecto = path.join(casa, '.claude', 'projects', '-home-mesa-asistente')
  fs.mkdirSync(proyecto, { recursive: true })
  const original = path.join(proyecto, 'sesion-1.jsonl')
  fs.writeFileSync(original, usuario('anota: falta pagar la luz y cerrar el corte de caja') + claude([{ type: 'text', text: 'Anotado: 2 pendientes.' }]))

  const db = abrirBase(':memory:')
  const brayan = crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  const julio = crearUsuario(db, { usuario: 'julio', nombre: 'Julio', clave: 'clave-julio-1', rol: 'miembro' })
  crearUsuario(db, { usuario: 'pedro', nombre: 'Pedro', clave: 'clave-pedro-1', rol: 'miembro' })
  const caja = Number(db.prepare("INSERT INTO puestos (nombre) VALUES ('Caja')").run().lastInsertRowid)
  db.prepare('INSERT INTO puesto_miembros (puesto_id, usuario_id) VALUES (?, ?)').run(caja, julio)

  // Obrero falso: como portavoz contesta con lo que trae la conversación; «¿cuánto debemos?» no está ahí (NO_SE).
  const obrero = proveedorFalso('obrero', (p) => {
    if (p.system !== SYSTEM_ASISTENTE) return { texto: 'ok' }
    const m = p.mensajes.at(-1).texto
    assert.match(m, /CONVERSACIÓN DE TRABAJO DE «Asistente»/)
    if (/cuánto debemos/.test(m)) return { texto: 'NO_SE\nfalta el monto' }
    assert.match(m, /falta pagar la luz/)
    return { texto: 'Hay 2 pendientes: pagar la luz y cerrar el corte de caja.' }
  })
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor } = armar(config, { db, cabeza: obrero, obrero, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (u) =>
    (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario: u, clave: `clave-${u}-1` }) })).headers.get('set-cookie').split(';')[0]
  const como = (cookie) => (metodo, ruta, cuerpo) => fetch(url + ruta, { method: metodo, headers: { cookie, 'content-type': 'application/json', 'x-mesa': '1' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
  const admin = como(await entrar('brayan'))
  const deJulio = como(await entrar('julio'))
  const dePedro = como(await entrar('pedro'))

  // Agente de ventanas con tmux y Claude Code falsos.
  const tecleado = []
  const tmux = async (args) => {
    if (args[0] === 'list-panes') return ['%3', 'asistente', 'claude', '/home/mesa/asistente', 'claude', 120, 40].join('\t') + '\n'
    if (args[0] === 'send-keys') tecleado.push(args.slice(1).join(' '))
    return ''
  }
  const llamadasClaude = []
  let claudeHace = async ({ entrada }) => {
    // La copia (--fork-session) queda guardada aunque se pida que no: el agente debe tirarla.
    fs.writeFileSync(path.join(proyecto, 'copia-9.jsonl'), usuario(entrada))
    return { codigo: 0, salida: JSON.stringify({ result: 'Deben 1,250 pesos de luz.', session_id: 'copia-9', total_cost_usd: 0.031 }), errores: '' }
  }
  const claudeFalso = async (o) => (llamadasClaude.push(o), claudeHace(o))
  const { token } = crearAgenteVentanas(db, { nombre: 'mesa@vps', usuarioId: brayan })
  const agente = crearAgente({ servidor: url, llave: token, tmux, equipo: 'vps', cuenta: 'mesa', casa, fondo: true, claude: claudeFalso })
  // Mientras se espera una respuesta, el agente sigue sincronizando (como cada 0.3 s en el servidor).
  const conAgente = async (promesa) => {
    let listo = false
    const p = promesa.finally(() => (listo = true))
    while (!listo) {
      await agente.ciclo()
      await dormir(15)
    }
    return p
  }
  const preguntar = async (quien, convId, texto, extra = {}) => {
    const r = await quien('POST', `/api/conversaciones/${convId}/preguntar`, { texto, ...extra })
    return (await r.text()).split('\n\n').filter((b) => b.startsWith('data: ')).map((b) => JSON.parse(b.slice(6)))
  }

  try {
    await agente.ciclo()
    const asis = { nombre: 'Asistente', descripcion: 'Pendientes de la oficina', agente: 'mesa@vps', sesion: 'asistente', puestos: [caja], fondo: true }
    assert.equal((await deJulio('POST', '/api/admin/asistentes', asis)).status, 403)
    const { id } = await (await admin('POST', '/api/admin/asistentes', asis)).json()
    const panel = await (await admin('GET', '/api/admin/asistentes')).json()
    assert.deepEqual(panel.ventanas, [{ agente: 'mesa@vps', cuenta: 'mesa', fondo: true, sesiones: ['asistente'] }])
    assert.deepEqual(panel.asistentes[0].puestos, [caja])

    // Julio (puesto Caja) lo ve; Pedro no.
    assert.deepEqual((await (await deJulio('GET', '/api/yo')).json()).asistentes.map((a) => a.nombre), ['Asistente'])
    assert.deepEqual((await (await dePedro('GET', '/api/yo')).json()).asistentes, [])
    assert.equal((await dePedro('POST', '/api/conversaciones', { asistente_id: id })).status, 403)
    const lista = await (await deJulio('GET', '/api/asistentes')).json()
    assert.deepEqual(lista, [{ id, nombre: 'Asistente', descripcion: 'Pendientes de la oficina', conectado: true, fondo: true, tareas: false, pagina: false }])

    // 1) Barato: con su conversación reciente. No toca su ventana ni a Claude Code.
    const conv = (await (await deJulio('POST', '/api/conversaciones', { asistente_id: id })).json()).id
    let ev = await conAgente(preguntar(deJulio, conv, '¿qué pendientes hay?'))
    let resp = ev.find((e) => e.tipo === 'respuesta')
    assert.equal(resp.texto, 'Hay 2 pendientes: pagar la luz y cerrar el corte de caja.')
    assert.equal(resp.asistente.fuente, 'conversacion')
    assert.equal(resp.asistente.fondo, true) // se ofrece «Preguntar a fondo»
    assert.equal(llamadasClaude.length, 0)
    assert.deepEqual(tecleado, [])
    const convs = await (await deJulio('GET', '/api/conversaciones')).json()
    assert.equal(convs[0].asistente_id, id)
    assert.match(convs[0].titulo, /^Asistente: ¿qué pendientes hay\?/)

    // 2) No está en su conversación → a fondo: copia de solo lectura, que se tira; la original no se toca.
    const tamOriginal = fs.statSync(original).size
    ev = await conAgente(preguntar(deJulio, conv, '¿cuánto debemos de luz?'))
    resp = ev.find((e) => e.tipo === 'respuesta')
    assert.equal(resp.texto, 'Deben 1,250 pesos de luz.')
    assert.equal(resp.asistente.fuente, 'fondo')
    assert.ok(ev.some((e) => e.tipo === 'estado' && /a fondo/.test(e.texto)))
    assert.equal(llamadasClaude.length, 1)
    const { args, entrada, cwd } = llamadasClaude[0]
    assert.equal(cwd, '/home/mesa/asistente')
    assert.deepEqual(args.slice(0, 4), ['-p', '--resume', 'sesion-1', '--fork-session'])
    assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk')
    assert.equal(args[args.indexOf('--allowedTools') + 1], 'Read,Grep,Glob')
    assert.match(args[args.indexOf('--disallowedTools') + 1], /^Bash,Edit,Write/)
    assert.ok(args.includes('--no-session-persistence'))
    assert.match(entrada, /Pregunta de Julio desde LabCel IA\. Es SOLO una consulta/)
    assert.match(entrada, /¿qué pendientes hay\?/) // lleva lo que venían platicando
    assert.ok(!fs.existsSync(path.join(proyecto, 'copia-9.jsonl')), 'la copia se tiró')
    assert.equal(fs.statSync(original).size, tamOriginal)
    const bit = db.prepare("SELECT accion, detalle FROM bitacora WHERE accion LIKE 'asistente_fondo%' ORDER BY id").all()
    assert.deepEqual(bit.map((b) => b.accion), ['asistente_fondo', 'asistente_fondo_costo'])
    assert.match(bit[1].detalle, /0\.0310 USD/)

    // 3) Si la copia llegara a escribir en la conversación original, «a fondo» se apaga solo.
    claudeHace = async ({ entrada }) => {
      fs.appendFileSync(original, usuario(entrada))
      return { codigo: 0, salida: JSON.stringify({ result: 'x', total_cost_usd: 0 }), errores: '' }
    }
    ev = await conAgente(preguntar(deJulio, conv, '¿y el agua?', { fondo: true }))
    assert.match(ev.find((e) => e.tipo === 'error').texto, /tocó la conversación original/)
    await agente.ciclo()
    assert.equal((await (await deJulio('GET', '/api/asistentes')).json())[0].fondo, false)
    ev = await conAgente(preguntar(deJulio, conv, '¿cuánto debemos de luz?'))
    assert.match(ev.find((e) => e.tipo === 'respuesta').texto, /No encontré eso en lo más reciente/)
    assert.equal(llamadasClaude.length, 2)

    // 4) Tareas: apagadas por defecto; con permiso se escriben en su ventana con el nombre de quien la manda.
    assert.equal((await deJulio('POST', `/api/asistentes/${id}/tarea`, { texto: 'agenda la junta' })).status, 403)
    await admin('POST', '/api/admin/asistentes', { ...asis, id, tareas: true })
    assert.equal((await deJulio('POST', `/api/asistentes/${id}/tarea`, { texto: 'agenda la junta' })).status, 200)
    await agente.ciclo()
    assert.ok(tecleado.some((t) => t.includes('[LabCel · Julio] agenda la junta')), JSON.stringify(tecleado))
    assert.ok(db.prepare("SELECT 1 FROM bitacora WHERE accion = 'asistente_tarea'").get())

    // Sin el agente conectado: aviso claro, no se cuelga.
    assert.equal((await dePedro('POST', `/api/asistentes/${id}/tarea`, { texto: 'x' })).status, 403)
    assert.equal((await admin('DELETE', `/api/admin/asistentes/${id}`)).status, 200)
    assert.deepEqual((await (await deJulio('GET', '/api/yo')).json()).asistentes, [])
  } finally {
    servidor.closeAllConnections()
    servidor.close()
  }
})

test('LabCel IA usa la herramienta consultar_asistente desde una tarea normal', async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-asis2-'))
  const casa = path.join(datos, 'casa')
  const proyecto = path.join(casa, '.claude', 'projects', '-home-mesa-asistente')
  fs.mkdirSync(proyecto, { recursive: true })
  fs.writeFileSync(path.join(proyecto, 's.jsonl'), usuario('pendiente: llamar al proveedor'))
  const db = abrirBase(':memory:')
  const brayan = crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  const obrero = proveedorFalso('obrero', (p) => {
    if (p.system === SYSTEM_ASISTENTE) return { texto: 'Pendiente: llamar al proveedor.' }
    const ultimo = p.mensajes.at(-1)
    if (ultimo.rol === 'tool') return { texto: `Según el asistente: ${ultimo.texto}` }
    assert.ok(p.herramientas.some((h) => h.nombre === 'consultar_asistente'))
    assert.match(p.system, /- Asistente: Pendientes/)
    return { llamadas: [{ id: 'c1', nombre: 'consultar_asistente', args: { asistente: 'asistente', pregunta: '¿qué pendientes hay?' } }] }
  })
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor, orquestador } = armar(config, { db, cabeza: obrero, obrero, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const tmux = async (args) => (args[0] === 'list-panes' ? ['%3', 'asistente', 'claude', '/home/mesa/asistente', 'claude', 120, 40].join('\t') + '\n' : '')
  const { token } = crearAgenteVentanas(db, { nombre: 'mesa@vps', usuarioId: brayan })
  const agente = crearAgente({ servidor: url, llave: token, tmux, equipo: 'vps', cuenta: 'mesa', casa })
  try {
    await agente.ciclo()
    db.prepare("INSERT INTO asistentes (nombre, descripcion, agente, sesion, todos) VALUES ('Asistente', 'Pendientes', 'mesa@vps', 'asistente', 1)").run()
    const u = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(brayan)
    const conv = Number(db.prepare('INSERT INTO conversaciones (usuario_id) VALUES (?)').run(brayan).lastInsertRowid)
    let listo = false
    const p = orquestador
      .correrObrero({ usuario: u, conversacionId: conv, tarea: { objetivo: 'dime los pendientes', grupos: ['asistentes'] }, emitir: () => {}, pedirAprobacion: async () => false, etiqueta: '1' })
      .finally(() => (listo = true))
    while (!listo) {
      await agente.ciclo()
      await dormir(15)
    }
    const r = await p
    assert.equal(r.texto, 'Según el asistente: [de su conversación] Pendiente: llamar al proveedor.')
  } finally {
    servidor.closeAllConnections()
    servidor.close()
  }
})
