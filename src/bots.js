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
import { anotarAbiertos, controlPerfiles, cuentasDePc, vistaPerfiles } from './bots-perfiles.js'

export const PREFIJO_BOTS = 'bt_'
export const PC_CAIDA_MS = 5 * 60 * 1000 // sin reporte en 5 min = la PC o el programa de los bots se cayó
export const DIAS_EVENTOS = 30
export const MALOS = ['sesion', 'verificacion', 'error', 'suspendida', 'inhabilitada']
const DIAS_SIN_PUBLICAR = 2
// Lo mismo que CAMPOS_CUENTA / CAMPOS_GENERAL de app/control_labcel.py.
export const CAMPOS_CUENTA = { contexto: 'texto', respaldo_auto: 'lista', mensajes_bot: 'si_no', hora_inicio: 'hora', hora_fin: 'hora', ciudad_marketplace: 'texto', ciudades_marketplace: 'lista', nombre_fb: 'texto',
  // Lectura de mensajes (1.35): contesta (la IA) | leer (abre los chats, no contesta) | lista (solo el último mensaje, no marca leído) | apagado
  modo_mensajes: 'opcion:contesta|leer|lista|apagado', max_auto_resp_dia: 'num:0:100', releer: 'num:0:4102444800',
  // Dónde publica (1.39): marketplace | grupos (textos aprobados, sin Marketplace) | ensayo_grupos (escribe y no publica) | nada
  publicar_en: 'opcion:marketplace|grupos|ensayo_grupos|nada', grupos_elegidos: 'lista', grupos_ciudad: 'lista', textos_grupos: 'lista', grupos_max_dia: 'num:1:3' }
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
    grupos: limpiarGrupos(c.grupos),
    ciudades: limpiarCiudades(c.ciudades),
    // Lo que Facebook dice de la cuenta y desde cuándo no publica (app/estado_fb.py). null = su PC no lo manda todavía.
    fb: c.fb && /^[a-z_]{1,20}$/.test(c.fb.clave) ? { clave: c.fb.clave, motivo: corto(c.fb.motivo, 200), ve: corto(c.fb.ve, 240), desde: corto(c.fb.desde, 40) } : null,
    publico: c.publico && typeof c.publico === 'object' ? { ultima: typeof c.publico.ultima === 'string' ? corto(c.publico.ultima, 40) : null, motivo: corto(c.publico.motivo, 300) } : null,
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

// Los grupos donde está el perfil y cómo le fue publicando en ellos (app/grupos_estado.py). null = su PC no tiene esa función.
const RX_GRUPO = /^https:\/\/www\.facebook\.com\/groups\/[A-Za-z0-9._-]{1,100}\/$/
// Entre qué ciudades rota cada lunes (app/ciudades.py). null = su PC no lo manda todavía.
function limpiarCiudades(x) {
  if (!x || !Array.isArray(x.opciones)) return null
  const opciones = x.opciones.map((t) => corto(t, 60)).filter(Boolean).slice(0, 20)
  const una = (t) => (opciones.includes(t) ? t : '')
  return { opciones, elegidas: (Array.isArray(x.elegidas) ? x.elegidas : []).filter(una), semana: Number.isInteger(x.semana) ? x.semana : 0, esta: una(x.esta), siguiente: una(x.siguiente), cambia: corto(x.cambia, 10) }
}
function limpiarGrupos(g) {
  if (!g || typeof g !== 'object') return null
  return {
    lista: (Array.isArray(g.lista) ? g.lista : []).filter((x) => RX_GRUPO.test(x?.url) && String(x.nombre || '').trim()).slice(0, 80).map((x) => ({ url: x.url, nombre: corto(x.nombre, 120).trim(), ...(typeof x.ciudad === 'string' ? { ciudad: corto(x.ciudad, 60) } : {}) })),
    // 1.40.6: textos y grupos cambian solos con la ciudad de la semana. Sin esto, su PC todavía no sabe hacerlo.
    ...(typeof g.ciudad === 'string' && g.ciudad ? { ciudad: corto(g.ciudad, 60), usa: Number.isInteger(g.usa) ? g.usa : 0, solos: g.solos === true } : {}),
    ts: corto(g.ts, 40), resultado: corto(g.resultado, 20), motivo: corto(g.motivo, 300),
    ultimas: (Array.isArray(g.ultimas) ? g.ultimas : []).slice(0, 10).map((x) => ({ ts: corto(x?.ts, 40), nombre: corto(x?.nombre || x?.grupo, 120), texto: corto(x?.texto, 200), resultado: corto(x?.resultado, 20), motivo: corto(x?.motivo, 300) })),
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
    funciones: (Array.isArray(cuerpo.funciones) ? cuerpo.funciones : []).filter((f) => /^[a-z_]{1,20}$/.test(f)).slice(0, 20),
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
    anotarAbiertos(db, pc.nombre, cuerpo.abiertos)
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
  return { ok: true, control: { ...controlPara(db), ...controlPerfiles(db, pc.nombre) }, subir_fotos: extra.subir_fotos }
}

// Ventana de Claude Code que trabaja en el código de los bots (para «Pedir un cambio»), si la persona la puede usar.
function ventanaDelCodigo(db, ventanas, usuario, tieneAcceso) {
  if (!ventanas?.vivas) return null
  for (const { e, v } of ventanas.vivas()) {
    const fila = db.prepare('SELECT datos FROM repos_ventanas WHERE agente = ? AND carpeta = ?').get(e.nombre, v.carpeta)
    const remoto = String(leer(fila?.datos, {})?.remoto || '')
    if (/[/:]btfb(\.git)?$/i.test(remoto) && tieneAcceso(db, usuario, e.id, v.sesion)) return { agenteId: e.id, agente: e.nombre, pane: v.pane, titulo: v.sesion }
  }
  return null
}

export function panelBots(db, { usuario, ventanas = null, tieneAcceso = () => false, ahora = Date.now() } = {}) {
  const control = controlPara(db)
  const pcs = []
  const cuentas = []
  const problemas = problemasBots(db, ahora)
  let general = {}
  for (const pc of db.prepare('SELECT * FROM bots_pcs ORDER BY nombre').all()) {
    const r = leer(pc.reporte, {})
    const visto = msDeSql(pc.visto)
    const caida = !visto || ahora - visto > PC_CAIDA_MS
    pcs.push({ nombre: pc.nombre, equipo: r.equipo || '', version: r.version || '', actualizacion: r.actualizacion || null, iniciado: r.iniciado || '', visto: pc.visto, caida, cuentas: cuentasDePc(db, pc, r).length, log: r.log || [], funciones: r.funciones || [] })
    if (Object.keys(r.general || {}).length) general = r.general
    for (const c of cuentasDePc(db, pc, r)) {
      cuentas.push({
        ...c,
        pc: pc.nombre,
        pc_caida: caida,
        pausada: control.pausadas.includes(c.nombre),
        cambiado: control.cuentas[c.nombre] || {},
        problemas: problemas.filter((p) => p.cuenta === c.nombre).map(({ clave, titulo, detalle }) => ({ tipo: clave.split(':')[0], titulo: titulo.split(': ').slice(1).join(': '), detalle })),
      })
    }
  }
  const eventos = db.prepare('SELECT * FROM bots_eventos ORDER BY id DESC LIMIT 60').all()
  return {
    pcs,
    cuentas: cuentas.sort((a, b) => a.nombre.localeCompare(b.nombre)),
    general: { actual: general, cambiado: control.general },
    eventos,
    alertas: problemas.length,
    ...vistaPerfiles(db, cuentas.map((c) => c.nombre)),
    campos: { cuenta: CAMPOS_CUENTA, general: CAMPOS_GENERAL },
    ventana: usuario ? ventanaDelCodigo(db, ventanas, usuario, tieneAcceso) : null,
  }
}

// Días sin publicar en Marketplace (0 = va bien o no se sabe). Terminar la vuelta sin error no quiere decir que publicó.
function sinPublicar(c, ahora) {
  const p = c.publico
  if (!p || p.ultima === null || (!p.ultima && !p.motivo)) return 0
  if (!p.ultima) return 1
  const dias = Math.floor((ahora - Date.parse(p.ultima)) / 86400e3)
  return dias >= (p.motivo ? DIAS_SIN_PUBLICAR : DIAS_SIN_PUBLICAR + 2) ? dias : 0
}

// Qué necesita que alguien haga algo. `clave` identifica el problema para no avisar dos veces de lo mismo.
export function problemasBots(db, ahora = Date.now()) {
  const control = controlPara(db)
  const pausadas = new Set(control.pausadas)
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
    for (const c of cuentasDePc(db, pc)) {
      if (pausadas.has(c.nombre)) continue
      const nombre = c.nombre_fb || c.nombre
      const donde = control.cuentas[c.nombre]?.publicar_en || c.ajustes?.publicar_en || 'marketplace'
      const enGrupos = ['grupos', 'ensayo_grupos'].includes(donde)
      const espera = c.pausa_mp && Date.parse(c.pausa_mp.hasta) > ahora
      if (enGrupos && ['limitado', 'error', 'dudoso'].includes(c.grupos?.resultado)) {
        r.push({ clave: `grupos:${c.nombre}:${c.grupos.resultado}`, tipo: 'cuenta', platicar: true, pc: pc.nombre, cuenta: c.nombre, titulo: `${nombre}: ${c.grupos.resultado === 'dudoso' ? 'revisa si salió su publicación en el grupo' : 'no pudo publicar en grupos'}`, detalle: c.grupos.motivo, avisar: c.grupos.resultado === 'limitado' })
      }
      // Con «solo grupos» ya se decidió no usar Marketplace: que pida identidad ahí no es un pendiente.
      if (c.estado === 'verificacion' && donde !== 'marketplace') continue
      if (MALOS.includes(c.estado)) {
        const [titulo, detalle] = {
          sesion: ['Facebook cerró la sesión', `Hay que volver a entrar: en «Perfiles», «Abrir en su PC». Mientras, no publica ni contesta.${c.fb?.ve ? ` En su pantalla se lee: «${c.fb.ve}»` : ''}`],
          suspendida: ['Facebook suspendió la cuenta', `${c.fb?.motivo || ''} Solo la persona puede apelar, desde su cuenta. El bot la deja descansar y revisa una vez al día si ya volvió.`.trim()],
          inhabilitada: ['Facebook dio de baja la cuenta', `${c.fb?.motivo || 'Rechazó la apelación o ya no la acepta.'} Desde aquí no se puede recuperar. La persona todavía puede entrar y usar «Descargar tu información» para guardar sus datos. Después, quita el perfil para que deje de contar.`],
          verificacion: ['Facebook pide confirmar la identidad', 'No publica hasta que se verifique en su PC. Si no se va a verificar, en «Platicar» se ve qué otra cosa puede hacer.'],
          error: ['Falló su última vuelta', 'Suele arreglarse solo en la siguiente; si sigue así, revisa su PC.'],
        }[c.estado]
        r.push({ clave: `cuenta:${c.nombre}:${c.estado}`, tipo: 'cuenta', pc: pc.nombre, cuenta: c.nombre, titulo: `${nombre}: ${titulo}`, detalle, ...(['verificacion', 'suspendida'].includes(c.estado) ? { platicar: true } : {}), ...(c.estado === 'error' ? { avisar: false } : {}) })
      } else if (donde === 'marketplace' && (c.fb?.clave === 'sin_marketplace' || (espera && c.pausa_mp.motivo === 'sin_acceso'))) {
        r.push({ clave: `sin_marketplace:${c.nombre}`, tipo: 'cuenta', platicar: true, pc: pc.nombre, cuenta: c.nombre, titulo: `${nombre}: Facebook no la deja usar Marketplace`, detalle: `${c.fb?.ve ? `En su pantalla se lee: «${c.fb.ve}». ` : ''}La persona puede pedir la revisión en Marketplace. Mientras, en «Platicar» se ve cómo publicar en grupos.` })
      } else if (espera && donde === 'marketplace') {
        r.push({ clave: `pausa_mp:${c.nombre}`, tipo: 'cuenta', platicar: true, pc: pc.nombre, cuenta: c.nombre, titulo: `${nombre}: no está publicando`, detalle: c.pausa_mp.motivo === 'manual' ? 'Su Marketplace se pausó a mano.' : 'Facebook pidió confirmar su identidad y su Marketplace está en pausa. En «Platicar» se ve qué otra cosa puede hacer.', avisar: false })
      } else if (donde === 'marketplace' && sinPublicar(c, ahora)) {
        r.push({ clave: `no_publica:${c.nombre}`, tipo: 'cuenta', platicar: true, pc: pc.nombre, cuenta: c.nombre, titulo: `${nombre}: ${c.publico.ultima ? `lleva ${sinPublicar(c, ahora)} días sin publicar` : 'no ha podido publicar'}`, detalle: c.publico.motivo ? `Lo último que dijo el bot: ${c.publico.motivo}` : 'Sus vueltas terminan sin error, pero no sale nada nuevo.', avisar: false })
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
