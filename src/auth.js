// Cuentas y sesiones. Contraseñas con scrypt; tokens aleatorios que solo se guardan como hash.
import crypto from 'node:crypto'
import { registrar } from './db.js'

export const DIAS_SESION = 14 // sin usar LabCel; con uso se renueva sola (renovarSesion)

export function hashClave(clave) {
  const sal = crypto.randomBytes(16)
  const h = crypto.scryptSync(clave, sal, 64)
  return `scrypt$${sal.toString('hex')}$${h.toString('hex')}`
}

export function verificarClave(clave, guardado) {
  const [tipo, salHex, hHex] = String(guardado).split('$')
  if (tipo !== 'scrypt' || !salHex || !hHex) return false
  const h = crypto.scryptSync(clave, Buffer.from(salHex, 'hex'), 64)
  const esperado = Buffer.from(hHex, 'hex')
  return esperado.length === h.length && crypto.timingSafeEqual(h, esperado)
}

export const sha256 = (t) => crypto.createHash('sha256').update(t).digest('hex')
export const tokenNuevo = () => crypto.randomBytes(32).toString('base64url')

export function crearUsuario(db, { usuario, nombre, clave, rol = 'miembro', tope = 2, pc = false, navegador = true, puedeAutorizar = rol !== 'miembro' }) {
  if (!/^[a-z0-9._-]{3,32}$/i.test(usuario || '')) throw new Error('usuario inválido (3-32 letras, números, . _ -)')
  if (!clave || clave.length < 8) throw new Error('la contraseña debe tener al menos 8 caracteres')
  if (!['dev', 'admin', 'miembro'].includes(rol)) throw new Error('rol inválido')
  const r = db
    .prepare(
      `INSERT INTO usuarios (usuario, nombre, clave_hash, rol, tope_diario_usd, puede_pc, puede_navegador, puede_autorizar)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(usuario.toLowerCase(), nombre || usuario, hashClave(clave), rol, Number(tope), pc ? 1 : 0, navegador ? 1 : 0, puedeAutorizar ? 1 : 0)
  registrar(db, null, 'usuario_creado', usuario)
  return Number(r.lastInsertRowid)
}

export function iniciarSesion(db, usuario, clave) {
  const u = db.prepare('SELECT * FROM usuarios WHERE usuario = ?').get(String(usuario || '').toLowerCase())
  if (!u || !verificarClave(String(clave || ''), u.clave_hash)) return null
  const token = tokenNuevo()
  db.prepare(`INSERT INTO sesiones (token_hash, usuario_id, expira) VALUES (?, ?, datetime('now', ?))`).run(
    sha256(token),
    u.id,
    `+${DIAS_SESION} days`,
  )
  registrar(db, u.id, 'login')
  return { token, usuario: publico(u) }
}

export function usuarioDeToken(db, token) {
  if (!token) return null
  const u = db
    .prepare(
      `SELECT u.* FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id
       WHERE s.token_hash = ? AND s.expira > datetime('now')`,
    )
    .get(sha256(token))
  return u || null
}

// Los días cuentan desde el último uso (1.40.2). Se anota como mucho una vez al día. true = hay que renovar la cookie.
// Una sesión vencida o cerrada nunca revive.
export function renovarSesion(db, token) {
  if (!token) return false
  return db.prepare(`UPDATE sesiones SET expira = datetime('now', ?) WHERE token_hash = ? AND expira > datetime('now') AND expira < datetime('now', ?)`)
    .run(`+${DIAS_SESION} days`, sha256(token), `+${DIAS_SESION - 1} days`).changes > 0
}

// Contraseña nueva: cierra todas las sesiones de esa persona (menos la de `token`, si la cambió ella misma).
export function ponerClave(db, usuarioId, clave, token = null) {
  if (String(clave || '').length < 8) throw Object.assign(new Error('La contraseña debe tener al menos 8 caracteres'), { codigo: 400 })
  db.prepare('UPDATE usuarios SET clave_hash = ? WHERE id = ?').run(hashClave(String(clave)), usuarioId)
  db.prepare('DELETE FROM sesiones WHERE usuario_id = ? AND token_hash <> ?').run(usuarioId, token ? sha256(token) : '')
}

export function cerrarSesion(db, token) {
  if (token) db.prepare('DELETE FROM sesiones WHERE token_hash = ?').run(sha256(token))
}

// Llave para el agente de la PC de la persona: se muestra una sola vez. Solo sirve si el admin le dio permiso de PC.
export function nuevoTokenPuente(db, usuarioId) {
  const token = 'pc_' + tokenNuevo()
  db.prepare('UPDATE usuarios SET token_puente_hash = ? WHERE id = ?').run(sha256(token), usuarioId)
  registrar(db, usuarioId, 'token_puente_nuevo')
  return token
}

export function usuarioDePuente(db, token) {
  if (!token || !token.startsWith('pc_')) return null
  return db.prepare('SELECT * FROM usuarios WHERE token_puente_hash = ? AND puede_pc = 1').get(sha256(token)) || null
}

export function publico(u) {
  return {
    id: u.id,
    usuario: u.usuario,
    nombre: u.nombre,
    rol: u.rol,
    tope_diario_usd: u.tope_diario_usd,
    puede_pc: !!u.puede_pc,
    puede_navegador: !!u.puede_navegador,
    puede_autorizar: !!u.puede_autorizar,
    whatsapp: u.whatsapp || '',
    pc_automatico: !!u.pc_automatico,
  }
}
