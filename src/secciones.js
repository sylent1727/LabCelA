// Qué secciones del menú ve cada persona (1.41). Se eligen por puesto en Administración → Puestos y se exigen aquí, en
// el servidor: esconder el botón no basta. Chat lo ve todo el equipo; Ventanas y Administración, nunca alguien que no
// sea admin o dev (por eso no están en la lista). WhatsApp sigue siendo la casilla propia del puesto (puestos.whatsapp).
export const SECCIONES = ['bots', 'bots_cambiar', 'llamadas', 'gastos', 'navegador', 'pc']
// Lo que veía todo el equipo antes de esto: puestos de antes, puestos nuevos y personas sin puesto.
export const POR_DEFECTO = ['llamadas', 'navegador', 'pc']

const esAdmin = (u) => ['admin', 'dev'].includes(u?.rol)
const error = (codigo, mensaje) => Object.assign(new Error(mensaje), { codigo })

// Solo las que existen y en orden; cambiar cosas en Bots no sirve sin ver Bots.
export function limpiarSecciones(lista) {
  const r = SECCIONES.filter((s) => Array.isArray(lista) && lista.includes(s))
  return r.includes('bots') ? r : r.filter((s) => s !== 'bots_cambiar')
}
export function seccionesDePuesto(texto) {
  try { return limpiarSecciones(JSON.parse(texto)) } catch { return [] }
}

// Se consulta en cada petición: un cambio aplica sin volver a entrar. Con varios puestos se suman.
export function seccionesDe(db, usuario) {
  if (esAdmin(usuario)) return [...SECCIONES]
  const filas = db.prepare('SELECT p.secciones FROM puestos p JOIN puesto_miembros m ON m.puesto_id = p.id WHERE m.usuario_id = ?').all(usuario?.id ?? 0)
  return filas.length ? limpiarSecciones(filas.flatMap((f) => seccionesDePuesto(f.secciones))) : [...POR_DEFECTO]
}
export const puedeSeccion = (db, usuario, seccion) => seccionesDe(db, usuario).includes(seccion)

export function exigirSeccion(db, usuario, seccion) {
  if (puedeSeccion(db, usuario, seccion)) return
  throw error(403, seccion === 'bots_cambiar' && puedeSeccion(db, usuario, 'bots') ? 'Tu puesto puede ver los bots, pero no contestar ni cambiar cosas' : 'Tu puesto no tiene esta sección')
}

// Prender o apagar una en un puesto. Regresa cómo quedó.
export function ponerSeccion(db, puestoId, seccion, dar) {
  const p = db.prepare('SELECT id, whatsapp, secciones FROM puestos WHERE id = ?').get(Number(puestoId))
  if (!p) throw error(404, 'No existe')
  if (seccion === 'whatsapp') db.prepare('UPDATE puestos SET whatsapp = ? WHERE id = ?').run(dar ? 1 : 0, p.id)
  else {
    if (!SECCIONES.includes(seccion)) throw error(400, 'Esa sección no se puede dar a un puesto')
    const antes = seccionesDePuesto(p.secciones)
    const lista = dar ? [...antes, seccion, ...(seccion === 'bots_cambiar' ? ['bots'] : [])] : antes.filter((s) => s !== seccion)
    db.prepare('UPDATE puestos SET secciones = ? WHERE id = ?').run(JSON.stringify(limpiarSecciones(lista)), p.id)
  }
  const q = db.prepare('SELECT whatsapp, secciones FROM puestos WHERE id = ?').get(p.id)
  return { whatsapp: !!q.whatsapp, secciones: seccionesDePuesto(q.secciones) }
}
