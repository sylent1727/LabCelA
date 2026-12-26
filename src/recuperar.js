// Contraseña olvidada, sin administrador (1.40.3): el código sale SOLO en la pantalla de la computadora que la persona ya
// conectó en «Mi PC» (la app la reconecta al abrir, aunque no haya sesión). Quien pide desde otro lado no lo ve.
// Todo en memoria: si el servidor se reinicia, se pide otro. La respuesta es igual exista o no el usuario.
import crypto from 'node:crypto'
import { ponerClave, sha256 } from './auth.js'
import { registrar } from './db.js'

const VENCE_MS = 10 * 60e3
const INTENTOS = 5
const POR_HORA = 5 // códigos por persona
const PETICIONES_POR_MINUTO = 30 // entre todos: nadie llena la memoria

export function crearRecuperar({ db, puente, ahora = () => Date.now() }) {
  const pedidos = new Map() // id → { usuarioId, usuario, codigo (huella), vence, intentos, aviso }
  const mandados = new Map() // usuarioId → horas de sus últimos códigos
  let recientes = []
  let numero = 0
  const error = (codigo, texto) => Object.assign(new Error(texto), { codigo })

  function pedir(nombre) {
    const t = ahora()
    recientes = recientes.filter((x) => x > t - 60e3)
    if (recientes.length >= PETICIONES_POR_MINUTO) throw error(429, 'Hay demasiadas peticiones. Espera un minuto.')
    recientes.push(t)
    for (const [k, x] of pedidos) if (x.vence < t) pedidos.delete(k)
    const id = crypto.randomBytes(24).toString('base64url')
    const u = db.prepare('SELECT id, usuario FROM usuarios WHERE usuario = ? AND puede_pc = 1').get(String(nombre || '').trim().toLowerCase())
    if (!u || !puente.conectado(u.id)) return { id }
    const suyos = (mandados.get(u.id) || []).filter((x) => x > t - 3600e3)
    if (suyos.length >= POR_HORA) return { id }
    mandados.set(u.id, [...suyos, t])
    const codigo = String(crypto.randomInt(1e8)).padStart(8, '0')
    const pedido = { usuarioId: u.id, usuario: u.usuario, codigo: sha256(id + codigo), vence: t + VENCE_MS, intentos: 0, aviso: -++numero }
    pedidos.set(id, pedido)
    registrar(db, u.id, 'clave_codigo_pedido')
    // La misma ventana de los permisos: las apps ya instaladas la saben mostrar.
    puente
      .enviar(u.id, { tipo: 'aprobar', aprobacion: pedido.aviso, texto: `Código para tu contraseña nueva: ${codigo.slice(0, 4)} ${codigo.slice(4)}\nEscríbelo en LabCel, donde lo pediste. No se lo des a nadie.\nSi no lo pediste tú, pulsa «No».` }, { limiteMs: VENCE_MS })
      .then((r) => {
        if (r?.si !== false || !pedidos.delete(id)) return
        registrar(db, u.id, 'clave_codigo_rechazado')
      })
      .catch(() => {})
    return { id }
  }

  // Devuelve el usuario al que se le puso la contraseña nueva.
  function cambiar({ id, codigo, clave }) {
    if (String(clave || '').length < 8) throw error(400, 'La contraseña debe tener al menos 8 caracteres')
    const pedido = pedidos.get(String(id || ''))
    const malo = () => error(400, 'El código no es correcto o ya venció. Revísalo o pide otro.')
    if (!pedido || pedido.vence < ahora()) throw malo()
    const huella = sha256(String(id) + String(codigo || '').replace(/\D/g, ''))
    if (!crypto.timingSafeEqual(Buffer.from(huella), Buffer.from(pedido.codigo))) {
      if (++pedido.intentos >= INTENTOS) pedidos.delete(id)
      throw malo()
    }
    for (const [k, x] of pedidos) if (x.usuarioId === pedido.usuarioId) pedidos.delete(k)
    ponerClave(db, pedido.usuarioId, clave)
    registrar(db, pedido.usuarioId, 'clave_cambiada', 'con código en su PC')
    if (puente.conectado(pedido.usuarioId)) puente.enviar(pedido.usuarioId, { tipo: 'aprobar_cerrar', aprobacion: pedido.aviso }, { limiteMs: 30000 }).catch(() => {})
    return pedido.usuario
  }
  return { pedir, cambiar }
}
