// Qué secciones del menú ve cada persona (1.41). Se eligen por puesto en Administración → Puestos o para una sola
// persona en Administración → Usuarios (1.46: lo elegido para ella manda sobre sus puestos) y se exigen aquí, en
// el servidor: esconder el botón no basta. Chat lo ve todo el equipo; Ventanas y Administración, nunca alguien que no
// sea admin o dev (por eso no están en la lista). WhatsApp sigue siendo la casilla propia del puesto (puestos.whatsapp).
export const SECCIONES = ['bots', 'bots_cambiar', 'llamadas', 'tareas', 'gastos', 'navegador', 'pc']
// Lo que veía todo el equipo antes de esto: puestos de antes, puestos nuevos y personas sin puesto.
export const POR_DEFECTO = ['llamadas', 'tareas', 'navegador', 'pc']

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
  const propias = db.prepare('SELECT secciones FROM usuarios WHERE id = ?').get(usuario?.id ?? 0)?.secciones
  if (propias) return seccionesDePuesto(propias)
  const filas = db.prepare('SELECT p.secciones FROM puestos p JOIN puesto_miembros m ON m.puesto_id = p.id WHERE m.usuario_id = ?').all(usuario?.id ?? 0)
  return filas.length ? limpiarSecciones(filas.flatMap((f) => seccionesDePuesto(f.secciones))) : [...POR_DEFECTO]
}
export const puedeSeccion = (db, usuario, seccion) => seccionesDe(db, usuario).includes(seccion)

export function exigirSeccion(db, usuario, seccion) {
  if (puedeSeccion(db, usuario, seccion)) return
  throw error(403, seccion === 'bots_cambiar' && puedeSeccion(db, usuario, 'bots') ? 'Tu cuenta puede ver los bots, pero no contestar ni cambiar cosas' : 'No tienes esta sección. Te la puede dar un administrador.')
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

// Lo que ve UNA persona (1.46). Navegador y PC son además su casilla: basta con ella si su puesto ya da la sección, y así
// no se queda «suelta» de su puesto por prenderla. Lo demás se guarda para ella y desde ahí ya no sigue a su puesto.
const CASILLA = { navegador: 'puede_navegador', pc: 'puede_pc' }
export function vistaPersona(db, usuarioId) {
  const u = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(Number(usuarioId))
  if (!u) throw error(404, 'No existe')
  return {
    secciones: seccionesDe(db, u).filter((s) => !CASILLA[s] || u[CASILLA[s]]),
    propias: !!u.secciones,
    puestos: db.prepare('SELECT p.nombre FROM puestos p JOIN puesto_miembros m ON m.puesto_id = p.id WHERE m.usuario_id = ? ORDER BY p.nombre').all(u.id).map((p) => p.nombre),
  }
}
export function ponerSeccionPersona(db, usuarioId, seccion, dar) {
  const u = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(Number(usuarioId))
  if (!u) throw error(404, 'No existe')
  if (seccion === null) {
    db.prepare("UPDATE usuarios SET secciones = '' WHERE id = ?").run(u.id) // otra vez lo de su puesto
    return vistaPersona(db, u.id)
  }
  if (!SECCIONES.includes(seccion)) throw error(400, 'Esa sección no se puede dar')
  const col = CASILLA[seccion]
  if (esAdmin(u) && !col) throw error(400, 'Un administrador ya ve todo')
  if (col) db.prepare(`UPDATE usuarios SET ${col} = ? WHERE id = ?`).run(dar ? 1 : 0, u.id)
  const antes = seccionesDe(db, u)
  if (!esAdmin(u) && (col ? (dar ? !antes.includes(seccion) : !!u.secciones) : true)) {
    const lista = dar ? [...antes, seccion, ...(seccion === 'bots_cambiar' ? ['bots'] : [])] : antes.filter((s) => s !== seccion)
    db.prepare('UPDATE usuarios SET secciones = ? WHERE id = ?').run(JSON.stringify(limpiarSecciones(lista)), u.id)
  }
  return vistaPersona(db, u.id)
}
