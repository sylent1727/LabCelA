// Asistentes: ventanas de Claude Code del servidor (p. ej. «Asistente», «Financiera») a las que el equipo le PREGUNTA
// desde el Chat sin escribir en su terminal (no se le llena de mensajes ni se le interrumpe).
//
// Cómo se contesta (la mezcla, ver orquestador.responderAsistente):
//   1) barato: la IA de LabCel lee lo más reciente de SU conversación de trabajo (la pide el agente de ventanas) y
//      contesta con eso;
//   2) si ahí no está, o la persona pide «a fondo»: el agente hace una COPIA de su sesión de Claude Code (solo lectura:
//      sin comandos ni cambios), le pregunta y la tira. Gasta el plan de Claude de esa cuenta: se enciende por asistente
//      (aquí) y en el servidor (cli.js ventanas … --fondo).
// Quién puede: admin/dev, todos; los demás, si el asistente es de «todo el equipo» o de alguno de sus puestos.
import { inicioHoySql } from './zona.js'
import { registrar } from './db.js'
import { tieneAccesoVentana } from './ventanas.js'

const esAdmin = (u) => u?.rol === 'admin' || u?.rol === 'dev'
const NOMBRE = /^[\p{L}\p{N} ._-]{1,40}$/u
export const MAX_FONDO_DIA = 30 // preguntas «a fondo» por persona al día (cada una usa el plan de Claude del servidor)

const publico = (a, puestos = []) => ({
  id: a.id,
  nombre: a.nombre,
  descripcion: a.descripcion,
  agente: a.agente,
  sesion: a.sesion,
  todos: !!a.todos,
  fondo: !!a.fondo,
  tareas: !!a.tareas,
  puestos,
})

export function listarAsistentes(db) {
  return db.prepare('SELECT * FROM asistentes WHERE auto = 0 ORDER BY nombre').all().map((a) =>
    publico(a, db.prepare('SELECT puesto_id FROM puesto_asistentes WHERE asistente_id = ?').all(a.id).map((r) => r.puesto_id)),
  )
}

// Los asistentes que esta persona puede usar.
export function asistentesDe(db, usuario) {
  if (!usuario) return []
  const filas = esAdmin(usuario)
    ? db.prepare('SELECT * FROM asistentes WHERE auto = 0 ORDER BY nombre').all()
    : db
        .prepare(
          `SELECT DISTINCT a.* FROM asistentes a
           LEFT JOIN puesto_asistentes pa ON pa.asistente_id = a.id
           LEFT JOIN puesto_miembros pm ON pm.puesto_id = pa.puesto_id AND pm.usuario_id = ?
           WHERE a.auto = 0 AND (a.todos = 1 OR pm.usuario_id IS NOT NULL) ORDER BY a.nombre`,
        )
        .all(usuario.id)
  return filas.map((a) => publico(a))
}

// El asistente (por id o nombre, sin importar mayúsculas) si esta persona lo puede usar; si no, error 403/404.
export function asistentePara(db, usuario, idONombre) {
  const clave = String(idONombre ?? '').trim()
  const todos = asistentesDe(db, usuario)
  const a = todos.find((x) => String(x.id) === clave) || todos.find((x) => x.nombre.toLowerCase() === clave.toLowerCase())
  if (a) return a
  // Una ventana que ya se consultó desde el Chat (auto): vale para quien tenga acceso a esa ventana.
  const auto = /^\d+$/.test(clave) ? db.prepare('SELECT * FROM asistentes WHERE auto = 1 AND id = ?').get(Number(clave)) : db.prepare('SELECT * FROM asistentes WHERE auto = 1 AND lower(nombre) = lower(?)').get(clave)
  if (auto && accesoAVentana(db, usuario, auto.agente, auto.sesion)) return publico(auto)
  const existe = /^\d+$/.test(clave) ? db.prepare('SELECT 1 FROM asistentes WHERE id = ?').get(Number(clave)) : db.prepare('SELECT 1 FROM asistentes WHERE lower(nombre) = lower(?)').get(clave)
  throw Object.assign(new Error(existe ? 'No tienes acceso a ese asistente' : `No hay un asistente «${clave}»`), { codigo: existe ? 403 : 404 })
}

// ---------- ventanas desde el Chat (1.32.26) ----------
// Antes el Chat normal solo podía preguntarle a las ventanas dadas de alta como asistente en Administración. Ahora
// también a cualquier ventana a la que la persona tiene acceso (las mismas que ve en «Hablar con una ventana»):
// lee su conversación y, si no alcanza, propone mandarle la pregunta a su terminal (con el clic de la persona). Para eso
// se guarda solita una fila «auto» por ventana (no sale en Administración ni en la lista de asistentes).
function accesoAVentana(db, usuario, agente, sesion) {
  const ag = db.prepare('SELECT id FROM agentes_ventanas WHERE nombre = ?').get(String(agente))
  return !!ag && tieneAccesoVentana(db, usuario, ag.id, sesion)
}

// Ventanas (una por sesión de tmux) que esta persona puede consultar y que no son ya uno de sus asistentes.
// lista = ventanas.lista() (agentes conectados).
export function ventanasConsultables(db, usuario, lista = []) {
  if (!usuario) return []
  const ya = new Set(asistentesDe(db, usuario).map((a) => `${a.agente}\0${a.sesion}`))
  const r = new Map()
  for (const ag of lista)
    for (const v of ag.ventanas || []) {
      const k = `${ag.nombre}\0${v.sesion}`
      if (!v.sesion || ya.has(k) || r.has(k) || !tieneAccesoVentana(db, usuario, ag.id, v.sesion)) continue
      r.set(k, { agente: ag.nombre, sesion: v.sesion, carpeta: String(v.carpeta || '').split(/[\\/]/).filter(Boolean).pop() || '' })
    }
  return [...r.values()]
}

// El asistente para consultar esa ventana: el de Administración si la persona lo puede usar, si no la fila «auto».
export function asistenteDeVentana(db, usuario, agente, sesion) {
  if (!accesoAVentana(db, usuario, agente, sesion)) throw Object.assign(new Error('No tienes acceso a esa ventana'), { codigo: 403 })
  const propio = asistentesDe(db, usuario).find((a) => a.agente === agente && a.sesion === sesion)
  if (propio) return propio
  let fila = db.prepare('SELECT * FROM asistentes WHERE auto = 1 AND agente = ? AND sesion = ?').get(agente, sesion)
  if (!fila) {
    const libre = (n) => !db.prepare('SELECT 1 FROM asistentes WHERE lower(nombre) = lower(?)').get(n)
    const base = String(sesion).slice(0, 40)
    const nombre = libre(base) ? base : [2, 3, 4, 5, 6, 7, 8, 9].map((i) => `${base.slice(0, 36)} (${i})`).find(libre) || `${base.slice(0, 30)} ${Date.now()}`
    const id = db.prepare("INSERT INTO asistentes (nombre, descripcion, agente, sesion, todos, fondo, tareas, auto) VALUES (?, 'Ventana consultada desde el Chat', ?, ?, 0, 1, 1, 1)").run(nombre, agente, sesion).lastInsertRowid
    fila = db.prepare('SELECT * FROM asistentes WHERE id = ?').get(Number(id))
  }
  return publico(fila)
}

// Por nombre: primero los asistentes; si no, una ventana con ese nombre de sesión (sin importar mayúsculas).
export function asistenteOVentana(db, usuario, nombre, lista = []) {
  try {
    return asistentePara(db, usuario, nombre)
  } catch (e) {
    const clave = String(nombre ?? '').trim().toLowerCase()
    const v = ventanasConsultables(db, usuario, lista).find((x) => x.sesion.toLowerCase() === clave)
    if (v) return asistenteDeVentana(db, usuario, v.agente, v.sesion)
    throw e
  }
}

export function guardarAsistente(db, usuario, datos = {}) {
  const nombre = String(datos.nombre || '').trim()
  if (!NOMBRE.test(nombre)) throw Object.assign(new Error('Nombre: letras, números, espacios, punto o guion (hasta 40)'), { codigo: 400 })
  const agente = String(datos.agente || '').trim().slice(0, 60)
  const sesion = String(datos.sesion || '').trim().slice(0, 80)
  if (!agente || !sesion) throw Object.assign(new Error('Elige la ventana del asistente'), { codigo: 400 })
  const valores = [nombre, String(datos.descripcion || '').trim().slice(0, 300), agente, sesion, datos.todos ? 1 : 0, datos.fondo ? 1 : 0, datos.tareas ? 1 : 0]
  let id = Number(datos.id) || 0
  try {
    if (id) {
      if (!db.prepare('UPDATE asistentes SET nombre = ?, descripcion = ?, agente = ?, sesion = ?, todos = ?, fondo = ?, tareas = ? WHERE id = ?').run(...valores, id).changes)
        throw Object.assign(new Error('No existe ese asistente'), { codigo: 404 })
    } else id = Number(db.prepare('INSERT INTO asistentes (nombre, descripcion, agente, sesion, todos, fondo, tareas) VALUES (?, ?, ?, ?, ?, ?, ?)').run(...valores).lastInsertRowid)
  } catch (e) {
    if (/UNIQUE/.test(e.message)) throw Object.assign(new Error('Ya hay un asistente con ese nombre'), { codigo: 400 })
    throw e
  }
  if (Array.isArray(datos.puestos)) {
    db.prepare('DELETE FROM puesto_asistentes WHERE asistente_id = ?').run(id)
    for (const p of datos.puestos.map(Number).filter(Boolean)) db.prepare('INSERT OR IGNORE INTO puesto_asistentes (puesto_id, asistente_id) SELECT id, ? FROM puestos WHERE id = ?').run(id, p)
  }
  registrar(db, usuario.id, 'asistente_guardar', `${nombre} → ${agente} › ${sesion}${datos.fondo ? ' (a fondo)' : ''}`)
  return id
}

export function borrarAsistente(db, usuario, id) {
  const a = db.prepare('SELECT nombre FROM asistentes WHERE id = ?').get(Number(id))
  if (!a) return false
  db.prepare('DELETE FROM asistentes WHERE id = ?').run(Number(id))
  db.prepare('UPDATE conversaciones SET asistente_id = NULL WHERE asistente_id = ?').run(Number(id))
  registrar(db, usuario.id, 'asistente_borrar', a.nombre)
  return true
}

// ¿Cuántas preguntas «a fondo» lleva hoy esta persona?
export const fondoHoy = (db, usuarioId) =>
  db.prepare("SELECT COUNT(*) AS n FROM bitacora WHERE usuario_id = ? AND accion = 'asistente_fondo' AND creado >= ?").get(usuarioId, inicioHoySql()).n
