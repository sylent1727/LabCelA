// Solicitudes a la terminal (1.26). Quien puede usar un asistente con «recibe tareas» pide algo desde el Chat; la
// solicitud entra a una cola y el agente de ventanas la escribe en esa ventana SOLO cuando está libre (nunca encima de
// lo que esté haciendo). Cuando la ventana termina, el agente manda lo que contestó y llega a la conversación de quien
// la pidió. Así se usa el plan que ya paga el dueño de la terminal: LabCel no necesita llaves para esto.
import { registrar } from './db.js'
import { taparSecretos } from './conocimiento.js'

export const MAX_SOLICITUD = 8000
export const MAX_EN_COLA_PERSONA = 5
export const MAX_RESPUESTA = 12000
export const VENCE_COLA_HORAS = 48 // en cola sin que la ventana quede libre
export const VENCE_ENVIADA_HORAS = 12 // escrita en la ventana y sin respuesta
const ESTADOS_FIN = ['respondida', 'cancelada', 'error']

const quien = (u) => u.nombre || u.usuario
// Lo que se escribe en la ventana. La marca «solicitud #N]» es como el agente encuentra la respuesta en la conversación.
export const textoEnVentana = (id, nombre, texto) => `[LabCel · ${nombre} · solicitud #${id}] ${texto}`
export const marcaSolicitud = (id) => `solicitud #${id}]`

function nota(db, conversacionId, texto) {
  if (conversacionId) db.prepare('INSERT INTO mensajes (conversacion_id, rol, texto) VALUES (?, ?, ?)').run(conversacionId, 'assistant', texto)
}

// asistente: el de asistentePara (ya revisó que la persona puede usarlo).
export function crearSolicitud(db, usuario, asistente, { texto, conversacionId } = {}) {
  if (!asistente.tareas) throw Object.assign(new Error(`A «${asistente.nombre}» no se le pueden mandar solicitudes desde LabCel (lo enciende un administrador)`), { codigo: 403 })
  // Sin caracteres de control (Ctrl+C, Esc…): se escribe tal cual en una terminal.
  texto = String(texto || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '').trim()
  if (!texto) throw Object.assign(new Error('Escribe qué necesitas'), { codigo: 400 })
  if (texto.length > MAX_SOLICITUD) throw Object.assign(new Error(`La solicitud es muy larga (máx. ${MAX_SOLICITUD.toLocaleString('es-MX')} caracteres)`), { codigo: 400 })
  const enCola = db.prepare("SELECT COUNT(*) AS n FROM solicitudes WHERE usuario_id = ? AND estado IN ('en_cola', 'enviada')").get(usuario.id).n
  if (enCola >= MAX_EN_COLA_PERSONA) throw Object.assign(new Error(`Ya tienes ${enCola} solicitudes en curso. Espera a que respondan o cancela alguna.`), { codigo: 429 })
  let conv = conversacionId ? db.prepare('SELECT id, titulo FROM conversaciones WHERE id = ? AND usuario_id = ?').get(Number(conversacionId), usuario.id) : null
  if (!conv) {
    const id = Number(db.prepare('INSERT INTO conversaciones (usuario_id, titulo) VALUES (?, ?)').run(usuario.id, `Solicitud: ${texto.replace(/\s+/g, ' ').slice(0, 50)}`).lastInsertRowid)
    conv = { id, titulo: '' }
  } else if (conv.titulo === 'Nueva conversación') {
    db.prepare('UPDATE conversaciones SET titulo = ? WHERE id = ?').run(`Solicitud: ${texto.replace(/\s+/g, ' ').slice(0, 50)}`, conv.id)
  }
  const id = Number(db.prepare('INSERT INTO solicitudes (usuario_id, asistente_id, conversacion_id, texto) VALUES (?, ?, ?, ?)').run(usuario.id, asistente.id, conv.id, texto).lastInsertRowid)
  db.prepare('INSERT INTO mensajes (conversacion_id, rol, texto) VALUES (?, ?, ?)').run(conv.id, 'user', texto)
  const antes = db.prepare("SELECT COUNT(*) AS n FROM solicitudes WHERE asistente_id = ? AND estado IN ('en_cola', 'enviada') AND id < ?").get(asistente.id, id).n
  nota(db, conv.id, `Solicitud #${id} en cola para «${asistente.nombre}»${antes ? ` (hay ${antes} antes)` : ''}. Se escribe en su terminal cuando esté libre y su respuesta llega aquí.`)
  registrar(db, usuario.id, 'solicitud_creada', `#${id} › ${asistente.nombre} › ${taparSecretos(texto).slice(0, 500)}`)
  return { id, conversacion_id: conv.id, estado: 'en_cola', antes }
}

// Las que siguen abiertas de ese agente (para mandárselas en cada sync). Las viejas se cierran aquí.
export function pendientesDeAgente(db, agente) {
  const viejas = db.prepare(
    `SELECT s.id, s.usuario_id, s.conversacion_id, s.estado, a.nombre AS asistente FROM solicitudes s JOIN asistentes a ON a.id = s.asistente_id
     WHERE a.agente = ? AND ((s.estado = 'en_cola' AND s.creada < datetime('now', ?)) OR (s.estado = 'enviada' AND s.enviada < datetime('now', ?)))`,
  ).all(agente, `-${VENCE_COLA_HORAS} hours`, `-${VENCE_ENVIADA_HORAS} hours`)
  for (const s of viejas) {
    const error = s.estado === 'en_cola' ? `Venció: la terminal no quedó libre en ${VENCE_COLA_HORAS} horas.` : `Sin respuesta en ${VENCE_ENVIADA_HORAS} horas.`
    db.prepare("UPDATE solicitudes SET estado = 'error', error = ?, respondida = datetime('now') WHERE id = ?").run(error, s.id)
    nota(db, s.conversacion_id, `Solicitud #${s.id} a «${s.asistente}»: ${error}`)
    registrar(db, s.usuario_id, 'solicitud_vencida', `#${s.id} › ${error}`)
  }
  return db
    .prepare(
      `SELECT s.id, s.texto, s.estado, a.sesion, u.nombre, u.usuario FROM solicitudes s
       JOIN asistentes a ON a.id = s.asistente_id JOIN usuarios u ON u.id = s.usuario_id
       WHERE a.agente = ? AND a.tareas = 1 AND s.estado IN ('en_cola', 'enviada') ORDER BY s.id LIMIT 50`,
    )
    .all(agente)
    .map((s) => ({ id: s.id, sesion: s.sesion, estado: s.estado, texto: textoEnVentana(s.id, quien(s), s.texto) }))
}

// Lo que reporta el agente: { id: { estado: 'enviada' | 'respondida' | 'error', texto?, error? } }. Solo de SUS solicitudes.
export function aplicarReportes(db, agente, reportes) {
  if (!reportes || typeof reportes !== 'object') return
  for (const [idTexto, r] of Object.entries(reportes).slice(0, 50)) {
    if (!r || typeof r !== 'object') continue
    const s = db
      .prepare('SELECT s.*, a.nombre AS asistente FROM solicitudes s JOIN asistentes a ON a.id = s.asistente_id WHERE s.id = ? AND a.agente = ?')
      .get(Number(idTexto), agente)
    if (!s || ESTADOS_FIN.includes(s.estado)) continue
    if (r.estado === 'enviada' && s.estado === 'en_cola') {
      db.prepare("UPDATE solicitudes SET estado = 'enviada', enviada = datetime('now') WHERE id = ?").run(s.id)
      registrar(db, s.usuario_id, 'solicitud_enviada', `#${s.id} › ${s.asistente}`)
    } else if (r.estado === 'respondida') {
      const texto = taparSecretos(String(r.texto || '').trim()).slice(-MAX_RESPUESTA) || '(La terminal terminó sin escribir una respuesta.)'
      db.prepare("UPDATE solicitudes SET estado = 'respondida', respuesta = ?, enviada = COALESCE(enviada, datetime('now')), respondida = datetime('now') WHERE id = ?").run(texto, s.id)
      nota(db, s.conversacion_id, `Respuesta de «${s.asistente}» (solicitud #${s.id}):\n\n${texto}`)
      registrar(db, s.usuario_id, 'solicitud_respondida', `#${s.id} › ${s.asistente}`)
    } else if (r.estado === 'error') {
      const error = String(r.error || 'La terminal no pudo con la solicitud').slice(0, 300)
      db.prepare("UPDATE solicitudes SET estado = 'error', error = ?, respondida = datetime('now') WHERE id = ?").run(error, s.id)
      nota(db, s.conversacion_id, `Solicitud #${s.id} a «${s.asistente}»: ${error}`)
      registrar(db, s.usuario_id, 'solicitud_error', `#${s.id} › ${error}`)
    }
  }
}

// Las de una persona (las más recientes), con su lugar en la cola.
export function solicitudesDe(db, usuario, { todas = false } = {}) {
  const filas = db
    .prepare(
      `SELECT s.id, s.usuario_id, s.asistente_id, s.conversacion_id, s.texto, s.estado, s.error, s.creada, s.enviada, s.respondida,
              a.nombre AS asistente, u.nombre AS persona
       FROM solicitudes s JOIN asistentes a ON a.id = s.asistente_id JOIN usuarios u ON u.id = s.usuario_id
       ${todas ? '' : 'WHERE s.usuario_id = ?'} ORDER BY s.id DESC LIMIT 50`,
    )
    .all(...(todas ? [] : [usuario.id]))
  return filas.map((s) => ({
    ...s,
    texto: s.texto.slice(0, 300),
    antes:
      s.estado === 'en_cola'
        ? db.prepare("SELECT COUNT(*) AS n FROM solicitudes WHERE asistente_id = ? AND estado IN ('en_cola', 'enviada') AND id < ?").get(s.asistente_id, s.id).n
        : 0,
  }))
}

// Cancelar: quien la pidió o un admin/dev, y solo si todavía no se escribió en la terminal.
export function cancelarSolicitud(db, usuario, id) {
  const s = db.prepare('SELECT s.*, a.nombre AS asistente FROM solicitudes s JOIN asistentes a ON a.id = s.asistente_id WHERE s.id = ?').get(Number(id))
  const esAdmin = ['admin', 'dev'].includes(usuario.rol)
  if (!s || (s.usuario_id !== usuario.id && !esAdmin)) throw Object.assign(new Error('No encontré esa solicitud'), { codigo: 404 })
  if (s.estado !== 'en_cola') throw Object.assign(new Error(s.estado === 'enviada' ? 'Ya se escribió en la terminal: ya no se puede cancelar desde aquí' : 'Esa solicitud ya terminó'), { codigo: 409 })
  db.prepare("UPDATE solicitudes SET estado = 'cancelada', respondida = datetime('now') WHERE id = ?").run(s.id)
  nota(db, s.conversacion_id, `Solicitud #${s.id} cancelada${s.usuario_id !== usuario.id ? ` por ${quien(usuario)}` : ''}.`)
  registrar(db, usuario.id, 'solicitud_cancelada', `#${s.id} › ${s.asistente}`)
  return { ok: true }
}
