// Conexiones de Claude con llave propia (Administración → Conocimiento → Claude):
//  · 'code' (cc_…): el gancho de Claude Code manda cada sesión → se guarda en su paquete, con las llaves tapadas.
//  · 'ai'   (ca_…): el conector de claude.ai (MCP) → buscar en el conocimiento y guardar lo que se le pida.
// Actúan como quien las creó (admin o dev). Se guarda solo el hash de la llave; la llave se ve una sola vez.
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { tokenNuevo } from './auth.js'
import { agregarDocumento, sesionDeJsonl } from './conocimiento.js'

export const TIPOS = { code: 'cc_', ai: 'ca_' }
const sha256 = (t) => crypto.createHash('sha256').update(String(t)).digest('hex')
const MAX_DESCOMPRIMIDO = 300 * 1024 * 1024

export function crearConexion(db, { tipo, nombre, usuarioId, paqueteId, proyectos = '' }) {
  if (!TIPOS[tipo]) throw Object.assign(new Error('Tipo inválido'), { codigo: 400 })
  if (!String(nombre || '').trim()) throw Object.assign(new Error('Ponle un nombre (p. ej. «Mac de Juan»)'), { codigo: 400 })
  if (!db.prepare('SELECT 1 FROM paquetes WHERE id = ?').get(paqueteId)) throw Object.assign(new Error('Elige un paquete'), { codigo: 400 })
  const token = TIPOS[tipo] + tokenNuevo()
  const limpios = String(proyectos || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n')
  const id = Number(
    db
      .prepare('INSERT INTO conexiones_claude (tipo, nombre, token_hash, usuario_id, paquete_id, proyectos) VALUES (?, ?, ?, ?, ?, ?)')
      .run(tipo, String(nombre).trim().slice(0, 80), sha256(token), usuarioId, paqueteId, tipo === 'code' ? limpios : '').lastInsertRowid,
  )
  return { id, token }
}

export function listarConexiones(db) {
  return db
    .prepare(
      `SELECT c.id, c.tipo, c.nombre, c.paquete_id, p.nombre AS paquete, c.proyectos, c.usos, c.ultimo_uso, c.creado, u.nombre AS de
       FROM conexiones_claude c JOIN paquetes p ON p.id = c.paquete_id JOIN usuarios u ON u.id = c.usuario_id ORDER BY c.id`,
    )
    .all()
}

export const borrarConexion = (db, id) => db.prepare('DELETE FROM conexiones_claude WHERE id = ?').run(id).changes > 0

// La conexión de esa llave, con su usuario. Solo sirve mientras quien la creó siga siendo admin o dev.
export function conexionDeToken(db, token, tipo) {
  token = String(token || '').trim()
  if (!TIPOS[tipo] || !token.startsWith(TIPOS[tipo])) return null
  const c = db.prepare('SELECT * FROM conexiones_claude WHERE token_hash = ? AND tipo = ?').get(sha256(token), tipo)
  if (!c) return null
  const usuario = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(c.usuario_id)
  if (!usuario || !['admin', 'dev'].includes(usuario.rol)) return null
  return { ...c, usuario: { ...usuario } }
}

export const marcarUso = (db, id) => db.prepare("UPDATE conexiones_claude SET usos = usos + 1, ultimo_uso = datetime('now') WHERE id = ?").run(id)

// Lo que manda el gancho: la sesión (.jsonl, normalmente comprimida) + session_id y cwd en cabeceras.
export function recibirSesion(db, con, { cuerpo, sesion = '', cwd64 = '' }) {
  let datos = Buffer.isBuffer(cuerpo) ? cuerpo : Buffer.from(cuerpo || '')
  if (datos[0] === 0x1f && datos[1] === 0x8b) datos = zlib.gunzipSync(datos, { maxOutputLength: MAX_DESCOMPRIMIDO })
  let cwd = ''
  try {
    cwd = cwd64 ? Buffer.from(String(cwd64), 'base64').toString('utf8') : ''
  } catch {}
  const doc = sesionDeJsonl(datos.toString('utf8'), { sesion: String(sesion), cwd })
  // Solo los proyectos elegidos (si se eligieron): lo demás nunca se guarda.
  const filtros = con.proyectos.split('\n').filter(Boolean)
  if (filtros.length && !filtros.some((f) => doc.cwd.toLowerCase().includes(f.toLowerCase())))
    return { guardada: false, motivo: 'proyecto no elegido' }
  if (!doc.texto.trim()) return { guardada: false, motivo: 'sesión sin texto' }
  const r = agregarDocumento(db, con.paquete_id, doc)
  marcarUso(db, con.id)
  return { guardada: true, proyecto: doc.proyecto, trozos: r.trozos }
}
