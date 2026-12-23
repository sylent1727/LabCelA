// Bots de Facebook (1.33, repo sylent1727/btfb): cada PC que los corre manda cada minuto cómo va cada perfil
// (`POST /api/bots/sync` con su llave `bt_`, app/labcel.py del bot) y recibe lo que se cambió aquí: pausas y
// mensajes (app/control_labcel.py). Solo admin/dev. Nada de contraseñas ni proxy: el bot no los manda y aquí
// tampoco se pueden cambiar.
import crypto from 'node:crypto'
import { tokenNuevo } from './auth.js'
import { registrar } from './db.js'
import { taparSecretos } from './conocimiento.js'
import { syncExtra, controlExtra } from './bots-mejora.js'
import { guardarConsumoBots } from './gastos.js'

export const PREFIJO_BOTS = 'bt_'
export const PC_CAIDA_MS = 5 * 60 * 1000 // sin reporte en 5 min = la PC o el programa de los bots se cayó
export const DIAS_EVENTOS = 30
export const MALOS = ['sesion', 'verificacion', 'error']
// Lo mismo que CAMPOS_CUENTA / CAMPOS_GENERAL de app/control_labcel.py.
export const CAMPOS_CUENTA = { contexto: 'texto', respaldo_auto: 'lista', mensajes_bot: 'si_no', hora_inicio: 'hora', hora_fin: 'hora', ciudad_marketplace: 'texto',
  // Lectura de mensajes (1.35): contesta (la IA) | leer (abre los chats, no contesta) | lista (solo el último mensaje, no marca leído) | apagado
  modo_mensajes: 'opcion:contesta|leer|lista|apagado', max_auto_resp_dia: 'num:0:100', releer: 'num:0:4102444800' }
export const CAMPOS_GENERAL = {
  angulos: 'lista', bienvenida: 'lista', bienvenida_mp: 'lista',
  // Mejora (1.34, pestaña Bots → Mejora; el bot los aplica en app/mejora.py)
  enfoque: 'texto', enfoque_mensajes: 'texto', evitar: 'lista',
  titulo_max: 'num:12:60', titulo_palabras_max: 'num:2:10', descripcion_max: 'num:80:1000',
  modo_mejora: 'opcion:normal|explorar|aprovechar', copiar_exitosas: 'si_no',
  chats_por_vuelta: 'num:5:40', dias_chat_viejo: 'num:1:30',
}
const MAX_TEXTO = 4000
const MAX_LISTA = 30
const MAX_CUENTAS = 80
const RX_CUENTA = /^[a-z0-9_-]{1,40}$/
const GENERAL = '*'

const sha256 = (t) => crypto.createHash('sha256').update(String(t)).digest('hex')
const error = (codigo, mensaje) => Object.assign(new Error(mensaje), { codigo })
const leer = (t, defecto) => { try { return JSON.parse(t) } catch { return defecto } }
const corto = (t, n = 300) => taparSecretos(String(t ?? '').slice(0, n))
const fechaSql = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ')
const msDeSql = (t) => (t ? Date.parse(`${String(t).replace(' ', 'T')}Z`) : 0)

function valor(tipo, v) {
  if (tipo === 'texto') return typeof v === 'string' && v.trim() ? v.trim().slice(0, MAX_TEXTO) : undefined
  if (tipo === 'si_no') return typeof v === 'boolean' ? v : undefined
  if (tipo === 'hora') return Number.isInteger(v) && v >= 0 && v <= 24 ? v : undefined
  if (tipo.startsWith('num:')) {
    const [, min, max] = tipo.split(':').map(Number)
    return Number.isInteger(v) && v >= min && v <= max ? v : undefined
  }
  if (tipo.startsWith('opcion:')) return tipo.slice(7).split('|').includes(v) ? v : undefined
  if (tipo === 'lista') {
    if (!Array.isArray(v)) return undefined
    const l = v.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, MAX_TEXTO)).slice(0, MAX_LISTA)
    return l.length ? l : undefined
  }
}

export function limpiarAjustes(campos, d) {
  const r = {}
  for (const [k, tipo] of Object.entries(campos)) {
    if (d && Object.hasOwn(d, k)) {
      const v = valor(tipo, d[k])
      if (v !== undefined) r[k] = v
    }
  }
  return r
}

export const nombreCuenta = (n) => {
  const c = String(n || '').trim().toLowerCase()
  if (!RX_CUENTA.test(c)) throw error(400, 'Nombre de cuenta no válido')
  return c
}

export function crearLlaveBots(db, { nombre, usuarioId }) {
  nombre = String(nombre || '').trim().slice(0, 60)
  if (!nombre) throw error(400, 'Ponle un nombre a la PC (p. ej. «PC bots oficina»)')
  const token = PREFIJO_BOTS + tokenNuevo()
  // Un nombre = una PC: crearla otra vez cambia la llave (la anterior deja de servir).
  db.prepare('DELETE FROM bots_pcs WHERE nombre = ?').run(nombre)
  db.prepare('INSERT INTO bots_pcs (nombre, token_hash, usuario_id) VALUES (?, ?, ?)').run(nombre, sha256(token), usuarioId)
  registrar(db, usuarioId, 'bots_pc_nueva', nombre)
  return { nombre, token }
}

export function pcDeToken(db, token) {
  token = String(token || '').trim()
  if (!token.startsWith(PREFIJO_BOTS)) return null
  const pc = db.prepare('SELECT * FROM bots_pcs WHERE token_hash = ?').get(sha256(token))
  if (!pc) return null
  const u = db.prepare('SELECT rol FROM usuarios WHERE id = ?').get(pc.usuario_id)
  return u && ['admin', 'dev'].includes(u.rol) ? pc : null
}

export function borrarPcBots(db, usuarioId, nombre) {
  const n = db.prepare('DELETE FROM bots_pcs WHERE nombre = ?').run(String(nombre)).changes
  if (n) registrar(db, usuarioId, 'bots_pc_quitada', String(nombre))
  return n > 0
}

function limpiarCuenta(c) {
  const hoy = {}
  for (const [k, v] of Object.entries(c.hoy || {})) if (Number.isFinite(v)) hoy[k.slice(0, 20)] = v
  return {
    nombre: nombreCuenta(c.nombre),
    nombre_fb: corto(c.nombre_fb, 80),
    ciudad: corto(c.ciudad, 80),
    zona: corto(c.zona, 60),
    en_horario: c.en_horario === true,
    pausada: c.pausada === true,
    pausa_mp: c.pausa_mp && typeof c.pausa_mp === 'object' ? { hasta: corto(c.pausa_mp.hasta, 40), motivo: corto(c.pausa_mp.motivo, 80) } : null,
    estado: /^[a-z_]{1,20}$/.test(c.estado) ? c.estado : 'sin_datos',
    detalle: corto(c.detalle, 400),
    desde: corto(c.desde, 30),
    ultima: corto(c.ultima, 30),
    lineas: (Array.isArray(c.lineas) ? c.lineas : []).slice(-12).map((l) => corto(l, 400)),
    hoy,
    ajustes: limpiarAjustes(CAMPOS_CUENTA, c.ajustes || {}),
    lectura: limpiarLectura(c.lectura),
    error_cuenta: c.error_cuenta ? corto(c.error_cuenta, 200) : undefined,
  }
}

// Cómo le fue a la cuenta la última vez que se leyeron sus mensajes (app/lectura.py del bot).
function limpiarLectura(l) {
  if (!l || typeof l !== 'object') return null
  const n = (v) => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0)
  return {
    modo: valor(CAMPOS_CUENTA.modo_mensajes, l.modo) || '',
    estado: ['bien', 'aviso', 'mal', 'sin_datos', 'apagado'].includes(l.estado) ? l.estado : 'sin_datos',
    motivo: corto(l.motivo, 300), ts: n(l.ts), filas: n(l.filas), abiertos: n(l.abiertos), nuevos: n(l.nuevos),
  }
}

// Cómo quedó la última actualización del programa en esa PC (app/actualizar.py).
function limpiarActualizacion(a) {
  if (!a || !['actualizado', 'revertido', 'cambios locales'].includes(a.resultado)) return null
  return { resultado: a.resultado, commit: corto(a.commit, 12), detalle: corto(a.detalle, 300), ts: corto(a.ts, 40) }
}

export function controlPara(db) {
  const filas = db.prepare('SELECT * FROM bots_control').all()
  const r = { pausadas: [], general: {}, cuentas: {} }
  for (const f of filas) {
    if (f.cuenta === GENERAL) { r.general = limpiarAjustes(CAMPOS_GENERAL, leer(f.ajustes, {})); continue }
    if (f.pausada) r.pausadas.push(f.cuenta)
    const a = limpiarAjustes(CAMPOS_CUENTA, leer(f.ajustes, {}))
    if (Object.keys(a).length) r.cuentas[f.cuenta] = a
  }
  r.pausadas.sort()
  // 1.34: banco de fotos y mensajes escritos aquí (src/bots-mejora.js).
  return { ...r, ...controlExtra(db) }
}

// Reporte de una PC → se guarda tal cual (limpio) y se anotan los cambios de estado de cada cuenta.
export function syncBots(db, pc, cuerpo = {}, { carpeta = null, precios = {} } = {}) {
  const antes = leer(pc.reporte, {})
  const estadoAntes = new Map((antes.cuentas || []).map((c) => [c.nombre, c.estado]))
  const cuentas = []
  for (const c of (Array.isArray(cuerpo.cuentas) ? cuerpo.cuentas : []).slice(0, MAX_CUENTAS)) {
    try { cuentas.push(limpiarCuenta(c)) } catch {}
  }
  const reporte = {
    equipo: corto(cuerpo.pc, 80),
    version: corto(cuerpo.version, 120),
    iniciado: corto(cuerpo.iniciado, 40),
    actualizacion: limpiarActualizacion(cuerpo.actualizacion),
    cuentas,
    general: limpiarAjustes(CAMPOS_GENERAL, cuerpo.general || {}),
    log: (Array.isArray(cuerpo.log) ? cuerpo.log : []).slice(-100).map((l) => corto(l, 400)),
  }
  const anotar = db.prepare('INSERT INTO bots_eventos (pc, cuenta, estado, detalle) VALUES (?, ?, ?, ?)')
  let extra = { subir_fotos: [] }
  db.exec('BEGIN')
  try {
    extra = syncExtra(db, pc, cuerpo, { carpeta })
    guardarConsumoBots(db, pc.nombre, cuerpo.consumo_ia, { precios })
    for (const c of cuentas) {
      const previo = estadoAntes.get(c.nombre)
      const cambio = previo !== c.estado && (MALOS.includes(c.estado) || (previo && MALOS.includes(previo)))
      if (cambio) anotar.run(pc.nombre, c.nombre, c.estado, c.detalle)
    }
    db.prepare("UPDATE bots_pcs SET reporte = ?, visto = datetime('now') WHERE id = ?").run(JSON.stringify(reporte), pc.id)
    db.prepare('DELETE FROM bots_eventos WHERE creado < ?').run(fechaSql(Date.now() - DIAS_EVENTOS * 86400e3))
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
  return { ok: true, control: controlPara(db), subir_fotos: extra.subir_fotos }
}

// Ventana de Claude Code que trabaja en el código de los bots (para «Pedir un cambio»), si la persona la puede usar.
function ventanaDelCodigo(db, ventanas, usuario, tieneAcceso) {
  if (!ventanas?.vivas) return null
  for (const { e, v } of ventanas.vivas()) {
    const fila = db.prepare('SELECT datos FROM repos_ventanas WHERE agente = ? AND carpeta = ?').get(e.nombre, v.carpeta)
    const remoto = String(leer(fila?.datos, {})?.remoto || '')
    if (/[/:]btfb(\.git)?$/i.test(remoto) && tieneAcceso(db, usuario, e.id, v.sesion)) return { agenteId: e.id, pane: v.pane, titulo: v.sesion }
  }
  return null
}

export function panelBots(db, { usuario, ventanas = null, tieneAcceso = () => false, ahora = Date.now() } = {}) {
  const control = controlPara(db)
  const pcs = []
  const cuentas = []
  let general = {}
  for (const pc of db.prepare('SELECT * FROM bots_pcs ORDER BY nombre').all()) {
    const r = leer(pc.reporte, {})
    const visto = msDeSql(pc.visto)
    const caida = !visto || ahora - visto > PC_CAIDA_MS
    pcs.push({ nombre: pc.nombre, equipo: r.equipo || '', version: r.version || '', actualizacion: r.actualizacion || null, iniciado: r.iniciado || '', visto: pc.visto, caida, cuentas: (r.cuentas || []).length, log: r.log || [] })
    if (Object.keys(r.general || {}).length) general = r.general
    for (const c of r.cuentas || []) {
      cuentas.push({
        ...c,
        pc: pc.nombre,
        pc_caida: caida,
        pausada: control.pausadas.includes(c.nombre),
        cambiado: control.cuentas[c.nombre] || {},
      })
    }
  }
  const eventos = db.prepare('SELECT * FROM bots_eventos ORDER BY id DESC LIMIT 60').all()
  return {
    pcs,
    cuentas: cuentas.sort((a, b) => a.nombre.localeCompare(b.nombre)),
    general: { actual: general, cambiado: control.general },
    eventos,
    alertas: alertasBots(db, ahora),
    campos: { cuenta: CAMPOS_CUENTA, general: CAMPOS_GENERAL },
    ventana: usuario ? ventanaDelCodigo(db, ventanas, usuario, tieneAcceso) : null,
  }
}

// Qué necesita que alguien haga algo. `clave` identifica el problema para no avisar dos veces de lo mismo.
export function problemasBots(db, ahora = Date.now()) {
  const pausadas = new Set(controlPara(db).pausadas)
  const r = []
  for (const pc of db.prepare('SELECT nombre, visto, reporte FROM bots_pcs ORDER BY nombre').all()) {
    const visto = pc.visto ? msDeSql(pc.visto) : 0
    if (!visto || ahora - visto > PC_CAIDA_MS) {
      r.push({ clave: `pc:${pc.nombre}`, tipo: 'pc', pc: pc.nombre, cuenta: '', titulo: `La PC «${pc.nombre}» no reporta`, detalle: visto ? 'Está apagada, sin internet o se cerró el programa de los bots.' : 'Todavía no se ha conectado: falta poner su llave.' })
      continue
    }
    const act = leer(pc.reporte, {}).actualizacion
    if (act && act.resultado !== 'actualizado') {
      r.push({ clave: `version:${pc.nombre}:${act.commit}`, tipo: 'pc', pc: pc.nombre, cuenta: '', titulo: `La PC «${pc.nombre}» no pudo instalar el último cambio de los bots`,
        detalle: act.resultado === 'revertido' ? 'Fallaron sus pruebas y siguió con la versión anterior: los bots trabajan, pero sin lo nuevo. Pide que lo revisen en el código.' : 'En esa PC hay archivos del programa cambiados a mano y no se tocaron. Pide que lo revisen en el código.' })
    }
    for (const c of leer(pc.reporte, {}).cuentas || []) {
      if (pausadas.has(c.nombre)) continue
      const nombre = c.nombre_fb || c.nombre
      if (MALOS.includes(c.estado)) {
        const [titulo, detalle] = {
          sesion: ['Facebook cerró la sesión', 'Hay que volver a entrar en ese perfil, en su PC. Mientras, no publica ni contesta.'],
          verificacion: ['Facebook pide confirmar la identidad', 'Hay que hacer la verificación en ese perfil, en su PC.'],
          error: ['Falló su última vuelta', 'Suele arreglarse solo en la siguiente; si sigue así, revisa su PC.'],
        }[c.estado]
        r.push({ clave: `cuenta:${c.nombre}:${c.estado}`, tipo: 'cuenta', pc: pc.nombre, cuenta: c.nombre, titulo: `${nombre}: ${titulo}`, detalle, ...(c.estado === 'error' ? { avisar: false } : {}) })
      } else if (c.lectura?.estado === 'mal') {
        r.push({ clave: `lectura:${c.nombre}`, tipo: 'lectura', pc: pc.nombre, cuenta: c.nombre, titulo: `${nombre}: no se leen sus mensajes`, detalle: c.lectura.motivo || '' })
      }
    }
  }
  return r
}

export const alertasBots = (db, ahora = Date.now()) => problemasBots(db, ahora).length

function guardarControl(db, cuenta, cambios) {
  const fila = db.prepare('SELECT * FROM bots_control WHERE cuenta = ?').get(cuenta)
  const ajustes = leer(fila?.ajustes, {})
  for (const [k, v] of Object.entries(cambios.ajustes || {})) {
    if (v === null) delete ajustes[k] // regresar a lo del archivo de la cuenta
    else ajustes[k] = v
  }
  const pausada = cambios.pausada === undefined ? (fila?.pausada || 0) : cambios.pausada ? 1 : 0
  db.prepare(`INSERT INTO bots_control (cuenta, pausada, ajustes, actualizado, por) VALUES (?, ?, ?, datetime('now'), ?)
    ON CONFLICT (cuenta) DO UPDATE SET pausada = excluded.pausada, ajustes = excluded.ajustes, actualizado = excluded.actualizado, por = excluded.por`)
    .run(cuenta, pausada, JSON.stringify(ajustes), cambios.por || '')
}

function cambiosValidos(campos, ajustes = {}) {
  const r = {}
  for (const [k, v] of Object.entries(ajustes || {})) {
    if (!Object.hasOwn(campos, k)) throw error(400, `No se puede cambiar «${k}» desde aquí`)
    if (v === null) { r[k] = null; continue }
    const limpio = valor(campos[k], v)
    if (limpio === undefined) throw error(400, `Valor no válido para «${k}»`)
    r[k] = limpio
  }
  return r
}

export function cambiarCuentaBots(db, usuario, cuenta, { pausada, ajustes } = {}) {
  cuenta = nombreCuenta(cuenta)
  const cambios = { ajustes: cambiosValidos(CAMPOS_CUENTA, ajustes), por: usuario.nombre || usuario.usuario || '' }
  if (pausada !== undefined) cambios.pausada = pausada === true
  guardarControl(db, cuenta, cambios)
  if (pausada !== undefined) registrar(db, usuario.id, pausada ? 'bots_pausar' : 'bots_reanudar', cuenta)
  if (Object.keys(cambios.ajustes).length) registrar(db, usuario.id, 'bots_ajustes', `${cuenta}: ${Object.keys(cambios.ajustes).join(', ')}`)
  return controlPara(db)
}

export function cambiarGeneralBots(db, usuario, ajustes = {}) {
  const cambios = { ajustes: cambiosValidos(CAMPOS_GENERAL, ajustes), por: usuario.nombre || usuario.usuario || '' }
  guardarControl(db, GENERAL, cambios)
  registrar(db, usuario.id, 'bots_ajustes', `todas: ${Object.keys(cambios.ajustes).join(', ')}`)
  return controlPara(db)
}
