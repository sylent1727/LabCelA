// 1.27: el Chat normal sabe de los proyectos (fichas, pendientes, asistentes), usa las skills de Claude Code de las
// ventanas y puede PROPONER una solicitud a la terminal (la persona la confirma con un botón).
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
import { textoProyectos, skillsDeVentanas } from '../src/proyectos.js'
import { textoSkill } from '../src/skills.js'

const { crearAgente, leerSkills } = createRequire(import.meta.url)('../agente-ventanas/ventanas.js')

const skill = (dir, nombre, descripcion, cuerpo) => {
  fs.mkdirSync(path.join(dir, '.claude', 'skills', nombre), { recursive: true })
  fs.writeFileSync(path.join(dir, '.claude', 'skills', nombre, 'SKILL.md'), `---\nname: ${nombre}\ndescription: ${descripcion}\n---\n${cuerpo}\n`)
}

test('leerSkills: nombre, descripción y texto de .claude/skills; null si no hay', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-127s-'))
  assert.equal(leerSkills(dir), null)
  skill(dir, 'pedido-semanal', 'Día de pedido (jueves)', '# Pedido\nRevisa existencias.')
  const r = leerSkills(dir)
  assert.equal(r.lista.length, 1)
  assert.deepEqual({ ...r.lista[0], texto: undefined }, { nombre: 'pedido-semanal', descripcion: 'Día de pedido (jueves)', texto: undefined })
  assert.match(r.lista[0].texto, /Revisa existencias/)
  assert.ok(r.marca)
})

test('Chat normal: contexto de los proyectos, skills de las ventanas y propuesta de solicitud', async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-127-'))
  const casa = path.join(datos, 'casa')
  const proyecto = path.join(datos, 'orquestador')
  fs.mkdirSync(path.join(casa, '.claude', 'projects'), { recursive: true })
  skill(proyecto, 'liquidacion', 'Cómo liquidar a proveedores', 'Paso 1: revisa facturas. Llave sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789')
  skill(casa, 'preguntas-opciones', 'Terminar con opciones a) b)', 'Siempre ofrece opciones.')
  const db = abrirBase(':memory:')
  const brayan = crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  const julio = crearUsuario(db, { usuario: 'julio', nombre: 'Julio', clave: 'clave-julio-1', rol: 'miembro' })
  const pedro = crearUsuario(db, { usuario: 'pedro', nombre: 'Pedro', clave: 'clave-pedro-1', rol: 'miembro' })
  const caja = Number(db.prepare("INSERT INTO puestos (nombre) VALUES ('Caja')").run().lastInsertRowid)
  db.prepare('INSERT INTO puesto_miembros (puesto_id, usuario_id) VALUES (?, ?)').run(caja, julio)

  const vistas = []
  const obrero = proveedorFalso('obrero', (p) => {
    const ultimo = p.mensajes.at(-1)
    if (p.system.startsWith('Clasifica')) {
      vistas.push({ triaje: p.system, entrada: ultimo.texto })
      return { texto: '{"ruta":"herramientas","grupos":["asistentes"],"skills":["liquidacion"]}' }
    }
    if (ultimo.rol === 'tool') return { texto: 'Te dejé el botón para mandarlo a la terminal.' }
    vistas.push({ obrero: p.system, herramientas: p.herramientas.map((h) => h.nombre) })
    return { texto: '', llamadas: [{ id: 'c1', nombre: 'proponer_solicitud', args: { asistente: 'Orquestador', texto: 'Agrega la exportación a Excel de los pendientes' } }] }
  })
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor } = armar(config, { db, cabeza: obrero, obrero, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (u) =>
    (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario: u, clave: `clave-${u}-1` }) })).headers.get('set-cookie').split(';')[0]
  const como = (cookie) => (metodo, ruta, cuerpo) => fetch(url + ruta, { method: metodo, headers: { cookie, 'content-type': 'application/json', 'x-mesa': '1' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
  const deJulio = como(await entrar('julio'))

  const tmux = async (args) => (args[0] === 'list-panes' ? ['%7', 'orquestador', 'claude', proyecto, 'claude', 120, 40].join('\t') + '\n' : '')
  const { token } = crearAgenteVentanas(db, { nombre: 'mesa@vps', usuarioId: brayan })
  const agente = crearAgente({ servidor: url, llave: token, tmux, equipo: 'vps', cuenta: 'mesa', casa, ritmo: { info: 0 } })
  try {
    await agente.ciclo()
    await agente.ciclo()
    // El servidor guardó las skills de la carpeta y de la cuenta, con las llaves tapadas.
    const filas = db.prepare('SELECT carpeta, sesion, lista FROM skills_ventanas ORDER BY carpeta').all()
    assert.deepEqual(filas.map((f) => f.carpeta).sort(), [proyecto, '~'].sort())
    assert.ok(!filas.some((f) => f.lista.includes('sk-ant-api03')))

    // Lo que sabe LabCel de esa terminal (lo escribe el lector del mapa y el tablero).
    db.prepare("INSERT INTO fichas_ventanas (agente, carpeta, sesion, proyecto, area, resumen, esperando) VALUES ('mesa@vps', ?, 'orquestador', 'Harness LabCel', 'Sistemas', 'Arma las reglas cortas del harness', ?)")
      .run(proyecto, JSON.stringify([{ quien: 'David', pregunta: '¿a o b?', opciones: [] }]))
    db.prepare("INSERT INTO tableros (agente, carpeta, sesion, lista) VALUES ('mesa@vps', ?, 'orquestador', ?)").run(
      proyecto,
      JSON.stringify([{ id: 'p1', texto: 'Probar el candado de encargos', quien: 'Julio', estado: 'en_curso' }, { id: 'p2', texto: 'Algo hecho', quien: 'Julio', estado: 'hecho' }]),
    )
    // Sin asistente ni acceso a la ventana, Julio no ve nada.
    const u = (id) => db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id)
    assert.equal(textoProyectos(db, u(julio)), '')
    assert.deepEqual(skillsDeVentanas(db, u(julio)), [])
    db.prepare("INSERT INTO asistentes (nombre, descripcion, agente, sesion, todos, tareas) VALUES ('Orquestador', 'La terminal de David', 'mesa@vps', 'orquestador', 0, 1)").run()
    db.prepare('INSERT INTO puesto_asistentes (puesto_id, asistente_id) VALUES (?, 1)').run(caja)
    const texto = textoProyectos(db, u(julio))
    assert.match(texto, /^PROYECTOS DEL EQUIPO/)
    assert.match(texto, /- Harness LabCel \(Sistemas\) · Arma las reglas cortas del harness · espera decisión de David · 1 pendiente\(s\) · asistente «Orquestador» \(acepta solicitudes\)/)
    assert.match(texto, /Pendientes de Julio en esos proyectos:\n- Probar el candado de encargos \(en curso\) \[Harness LabCel\]/)
    assert.equal(textoProyectos(db, u(pedro)), '')
    const sk = skillsDeVentanas(db, u(julio))
    assert.deepEqual(sk.map((s) => s.nombre).sort(), ['liquidacion', 'preguntas-opciones'])
    assert.match(textoSkill(sk.find((s) => s.nombre === 'liquidacion')), /^# Skill: liquidacion \(de mesa@vps › orquestador\)\nPaso 1: revisa facturas/)

    // En el Chat normal: el triaje ve los proyectos y el índice con las skills de la ventana; el obrero recibe la skill
    // y la herramienta para proponer; la respuesta trae la propuesta (no se manda nada).
    const conv = (await (await deJulio('POST', '/api/conversaciones', {})).json()).id
    const r = await deJulio('POST', `/api/conversaciones/${conv}/preguntar`, { texto: 'quiero exportar los pendientes a Excel' })
    const ev = (await r.text()).split('\n\n').filter((b) => b.startsWith('data: ')).map((b) => JSON.parse(b.slice(6)))
    const triaje = vistas.find((v) => v.triaje)
    assert.match(triaje.entrada, /PROYECTOS DEL EQUIPO[\s\S]*Harness LabCel/)
    assert.match(triaje.triaje, /- liquidacion: Cómo liquidar a proveedores/)
    const paso = vistas.find((v) => v.obrero)
    assert.match(paso.obrero, /# Skill: liquidacion/)
    assert.match(paso.obrero, /- Orquestador: La terminal de David \(acepta solicitudes\)/)
    assert.ok(paso.herramientas.includes('proponer_solicitud'))
    const prop = ev.find((e) => e.tipo === 'propuesta_solicitud')
    assert.deepEqual(prop, { tipo: 'propuesta_solicitud', asistente_id: 1, asistente: 'Orquestador', texto: 'Agrega la exportación a Excel de los pendientes' })
    assert.equal(ev.find((e) => e.tipo === 'respuesta').texto, 'Te dejé el botón para mandarlo a la terminal.')
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM solicitudes').get().n, 0, 'proponer no manda nada')
  } finally {
    servidor.closeAllConnections()
    servidor.close()
  }
})
