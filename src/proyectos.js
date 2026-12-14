// Proyectos en el Chat normal (1.27): lo que LabCel ya sabe de las terminales (ficha del mapa, pendientes, asistentes)
// va como contexto de cada pregunta, y las skills de Claude Code de esas carpetas se pueden usar desde el Chat.
// Sale de la base (no pregunta a las ventanas ni usa el modelo) y cada quien ve solo lo de las ventanas a las que tiene
// acceso o de los asistentes que puede usar.
import { tieneAccesoVentana, esDeUsuario } from './ventanas.js'
import { asistentesDe } from './asistentes.js'

const leer = (t, d) => {
  try {
    return JSON.parse(t)
  } catch {
    return d
  }
}

// Carpetas visibles: Map «agente\0carpeta» → { agente, carpeta, sesion, asistente }.
export function carpetasVisibles(db, usuario) {
  const ids = new Map(db.prepare('SELECT id, nombre FROM agentes_ventanas').all().map((a) => [a.nombre, a.id]))
  const porAsistente = new Map(asistentesDe(db, usuario).map((a) => [`${a.agente}\0${a.sesion}`, a]))
  const filas = db
    .prepare(
      `SELECT agente, carpeta, sesion FROM fichas_ventanas UNION ALL SELECT agente, carpeta, sesion FROM tableros
       UNION ALL SELECT agente, carpeta, sesion FROM skills_ventanas WHERE carpeta <> '~'`,
    )
    .all()
  const todas = new Map()
  for (const f of filas) {
    const k = `${f.agente}\0${f.carpeta}`
    const antes = todas.get(k)
    if (!antes || (!antes.sesion && f.sesion)) todas.set(k, { agente: f.agente, carpeta: f.carpeta, sesion: f.sesion || '' })
  }
  const r = new Map()
  for (const [k, c] of todas) {
    const asistente = c.sesion ? porAsistente.get(`${c.agente}\0${c.sesion}`) : null
    const id = ids.get(c.agente)
    if (asistente || (id && c.sesion && tieneAccesoVentana(db, usuario, id, c.sesion))) r.set(k, { ...c, asistente: asistente || null })
  }
  return r
}

// Texto compacto para el CONTEXTO de una pregunta ('' si no ve ningún proyecto).
export function textoProyectos(db, usuario, { max = 2500 } = {}) {
  const vis = carpetasVisibles(db, usuario)
  if (!vis.size) return ''
  const lineas = []
  const mios = []
  for (const c of vis.values()) {
    const ficha = db.prepare('SELECT proyecto, area, resumen, esperando FROM fichas_ventanas WHERE agente = ? AND carpeta = ?').get(c.agente, c.carpeta)
    const tablero = db.prepare('SELECT lista FROM tableros WHERE agente = ? AND carpeta = ?').get(c.agente, c.carpeta)
    const abiertos = (tablero ? leer(tablero.lista, []) : []).filter((p) => p.estado !== 'hecho')
    const nombre = ficha?.proyecto || c.asistente?.nombre || c.sesion || c.carpeta.split(/[\\/]/).pop()
    const partes = [`- ${nombre}${ficha?.area ? ` (${ficha.area})` : ''}`]
    if (ficha?.resumen) partes.push(ficha.resumen)
    const esperando = ficha ? leer(ficha.esperando, []) : []
    if (esperando.length) partes.push(`espera decisión de ${[...new Set(esperando.map((x) => x.quien).filter(Boolean))].join(', ') || 'alguien'}`)
    if (abiertos.length) partes.push(`${abiertos.length} pendiente(s)`)
    if (c.asistente) partes.push(`asistente «${c.asistente.nombre}»${c.asistente.tareas ? ' (acepta solicitudes)' : ''}`)
    lineas.push(partes.join(' · '))
    for (const p of abiertos) if (esDeUsuario(p.quien, usuario)) mios.push(`- ${p.texto}${p.estado === 'en_curso' ? ' (en curso)' : ''} [${nombre}]`)
  }
  let t = `PROYECTOS DEL EQUIPO (lo que se sabe de cada terminal; para algo más detallado usa consultar_asistente):\n${lineas.sort().join('\n')}`
  if (mios.length) t += `\n\nPendientes de ${usuario.nombre || usuario.usuario} en esos proyectos:\n${mios.slice(0, 12).join('\n')}`
  return t.length > max ? t.slice(0, max) + '\n…' : t
}

// Skills de Claude Code de las carpetas visibles (y las de la cuenta «~» del mismo agente). Mismo formato que las de
// LabCel ({ nombre, descripcion }) más { texto, origen }: el texto ya viene en la base (no hay archivo en este servidor).
export function skillsDeVentanas(db, usuario) {
  const vis = carpetasVisibles(db, usuario)
  if (!vis.size) return []
  const agentes = new Set([...vis.values()].map((c) => c.agente))
  const r = []
  for (const fila of db.prepare('SELECT agente, carpeta, lista FROM skills_ventanas ORDER BY agente, carpeta').all()) {
    const ve = fila.carpeta === '~' ? agentes.has(fila.agente) : vis.has(`${fila.agente}\0${fila.carpeta}`)
    if (!ve) continue
    const origen = fila.carpeta === '~' ? `${fila.agente} (su cuenta)` : `${fila.agente} › ${fila.carpeta.split(/[\\/]/).pop()}`
    for (const s of leer(fila.lista, [])) if (s?.nombre) r.push({ nombre: s.nombre, descripcion: s.descripcion || '', texto: s.texto || '', origen })
  }
  return r
}
