// Bots de Facebook, segunda parte (1.34): banco de fotos, mensajes de los perfiles y mejora entre cuentas.
// - Fotos: cada PC manda la lista de sus fotos (fotos_bank del código + las bajadas de aquí) con cuántas veces se
//   usaron; las que aquí no hay se le piden (`subir_fotos`) para poder verlas. Las subidas aquí (`origen = labcel`)
//   y las quitadas van en el control: la PC baja unas y deja de usar las otras (app/mejora.py, app/labcel.py).
// - Mensajes: la PC manda lo nuevo de su tabla `mensajes`; desde aquí se escribe una respuesta (`bots_salida`) que
//   la PC manda en la siguiente vuelta de esa cuenta (app/labcel_salida.py, misma cola del CRM) y reporta si salió.
// - Mejora: cada 30 min la PC manda su rendimiento (chats que trajo cada publicación, por cuenta y por promoción,
//   títulos que más clientes traen); aquí se juntan las PCs, se sacan los motivos de mejora y la IA sugiere ajustes.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { registrar } from './db.js'
import { taparSecretos } from './conocimiento.js'
import { costoUsd } from './llm.js'
import { fechaHora, leerJson } from './orquestador.js'
import { limpiarClics } from './bots-publicaciones.js'
import { REGLAS_NEGOCIO, ajustesConReglas, contraReglas } from './bots-reglas.js'
import { cuentasDePc } from './bots-perfiles.js'
import { estadoChats, embudoPorCuenta, pct } from './bots-resumen.js'

export const DIAS_MENSAJES = 30
export const DIAS_SALIDA = 2 // lo que no salió en 2 días se da por vencido
export const MAX_FOTO = 12 * 1024 * 1024
export const MAX_SUBIR_POR_REPORTE = 80 // la PC sube las que alcance en 40 s y sigue en el siguiente reporte
const RX_SHA = /^[0-9a-f]{64}$/
const RX_CUENTA = /^[a-z0-9_-]{1,40}$/
const FORMATOS = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }

const error = (codigo, mensaje) => Object.assign(new Error(mensaje), { codigo })
const leer = (t, d) => { try { return JSON.parse(t) } catch { return d } }
const corto = (t, n = 300) => taparSecretos(String(t ?? '').slice(0, n))
const fechaSql = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ')
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex')

// Qué imagen es por sus primeros bytes (no por el nombre).
export function tipoImagen(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg'
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp'
  return null
}

export function nombreFoto(nombre, tipo) {
  let n = path.basename(String(nombre || '')).replace(/[^\w .()-]/g, '').trim().slice(0, 90)
  if (!n) n = 'foto'
  if (!/\.(jpe?g|png|webp)$/i.test(n)) n += `.${tipo || 'jpg'}`
  return n
}

export const tipoContenido = (archivo) => FORMATOS[path.extname(archivo).slice(1).toLowerCase()] || 'application/octet-stream'

function guardarArchivoFoto(carpeta, buf, tipo) {
  if (buf.length > MAX_FOTO) throw error(413, 'La foto pesa más de 12 MB')
  const sha = sha256(buf)
  fs.mkdirSync(carpeta, { recursive: true })
  const archivo = `${sha}.${tipo}`
  const ruta = path.join(carpeta, archivo)
  if (!fs.existsSync(ruta)) fs.writeFileSync(ruta, buf)
  return { sha, archivo }
}

// ---------- lo que llega en el reporte de una PC ----------
export function syncExtra(db, pc, cuerpo = {}, { carpeta, ahora = Date.now() } = {}) {
  const r = { subir_fotos: [] }
  // Mensajes nuevos de sus perfiles.
  const poner = db.prepare(`INSERT OR IGNORE INTO bots_mensajes (pc, cuenta, conv_id, autor, texto, hash, compra, categoria, direccion, ts)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  for (const m of (Array.isArray(cuerpo.mensajes) ? cuerpo.mensajes : []).slice(0, 500)) {
    const cuenta = String(m?.cuenta || '').toLowerCase()
    const conv = String(m?.conv_id || '').trim().slice(0, 120)
    const texto = corto(m?.texto, 1000).trim()
    if (!RX_CUENTA.test(cuenta) || !conv || !texto) continue
    const ts = /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d/.test(String(m.ts)) ? String(m.ts).slice(0, 19).replace('T', ' ') : fechaSql(ahora)
    poner.run(pc.nombre, cuenta, conv, corto(m.autor, 120), texto, String(m.hash || sha256(texto).slice(0, 12)).slice(0, 40), m.compra ? 1 : 0,
      corto(m.categoria, 30), m.direccion === 'out' ? 'out' : 'in', ts)
  }
  db.prepare('DELETE FROM bots_mensajes WHERE ts < ?').run(fechaSql(ahora - DIAS_MENSAJES * 86400e3))
  // Resultado de lo que se escribió desde aquí.
  for (const x of (Array.isArray(cuerpo.salida_resultados) ? cuerpo.salida_resultados : []).slice(0, 200)) {
    if (!Number.isInteger(x?.id)) continue
    const s = db.prepare("SELECT s.*, u.nombre AS quien FROM bots_salida s LEFT JOIN usuarios u ON u.id = s.usuario_id WHERE s.id = ? AND s.estado IN ('en_cola', 'vencida')").get(x.id)
    if (!s) continue
    db.prepare("UPDATE bots_salida SET estado = ?, error = ?, actualizado = datetime('now') WHERE id = ?").run(x.ok ? 'enviado' : 'error', corto(x.error, 300), s.id)
    if (x.ok) poner.run(pc.nombre, s.cuenta, s.conv_id, `LabCel · ${s.quien || ''}`, s.texto, `labcel-${s.id}`, 0, 'labcel', 'out', fechaSql(ahora))
  }
  db.prepare("UPDATE bots_salida SET estado = 'vencida', actualizado = datetime('now') WHERE estado = 'en_cola' AND creado < ?").run(fechaSql(ahora - DIAS_SALIDA * 86400e3))
  // Fotos de esa PC (y cuáles se le piden para verlas aquí).
  if (cuerpo.fotos && typeof cuerpo.fotos === 'object') {
    const lista = (Array.isArray(cuerpo.fotos.lista) ? cuerpo.fotos.lista : [])
      .filter((f) => RX_SHA.test(f?.sha)).slice(0, 1000)
      .map((f) => ({ sha: f.sha, nombre: nombreFoto(f.nombre), tam: Number.isInteger(f.tam) ? f.tam : 0, origen: f.origen === 'labcel' ? 'labcel' : 'repo' }))
    // Sin «usos» en este reporte, se quedan los de antes.
    const previos = leer(db.prepare('SELECT fotos FROM bots_mejora WHERE pc = ?').get(pc.nombre)?.fotos, {}).usos || {}
    const usos = cuerpo.fotos.usos ? {} : previos
    for (const [k, v] of Object.entries(cuerpo.fotos.usos || {}).slice(0, 2000)) {
      if (v && typeof v === 'object') usos[nombreFoto(k)] = { n: Number(v.n) || 0, cuentas: Number(v.cuentas) || 0, ultima: corto(v.ultima, 40) }
    }
    const nueva = db.prepare('INSERT OR IGNORE INTO bots_fotos (sha, nombre, tam, origen) VALUES (?, ?, ?, ?)')
    for (const f of lista) nueva.run(f.sha, f.nombre, f.tam, 'repo')
    guardarMejora(db, pc.nombre, { fotos: JSON.stringify({ lista, usos, error: corto(cuerpo.fotos.error, 300) }) })
    if (carpeta) {
      for (const f of lista) {
        const fila = db.prepare('SELECT archivo, quitada FROM bots_fotos WHERE sha = ?').get(f.sha)
        if (fila && !fila.archivo && r.subir_fotos.length < MAX_SUBIR_POR_REPORTE) r.subir_fotos.push(f.sha)
      }
    }
  }
  if (cuerpo.rendimiento && typeof cuerpo.rendimiento === 'object') guardarMejora(db, pc.nombre, { rendimiento: JSON.stringify(limpiarRendimiento(cuerpo.rendimiento)) })
  if (Array.isArray(cuerpo.clics)) guardarMejora(db, pc.nombre, { clics: JSON.stringify(limpiarClics(cuerpo.clics)), clics_en: fechaSql(ahora) })
  return r
}

function guardarMejora(db, pc, campos) {
  db.prepare("INSERT OR IGNORE INTO bots_mejora (pc) VALUES (?)").run(pc)
  for (const [k, v] of Object.entries(campos)) db.prepare(`UPDATE bots_mejora SET ${k} = ?, actualizado = datetime('now') WHERE pc = ?`).run(v, pc)
}

function limpiarRendimiento(r) {
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0)
  const cuentas = {}
  for (const [c, v] of Object.entries(r.cuentas || {}).slice(0, 100)) {
    if (RX_CUENTA.test(c) && v) cuentas[c] = { publicaciones: num(v.publicaciones), chats: num(v.chats), chats_de_publicaciones: num(v.chats_de_publicaciones), compras: num(v.compras) }
  }
  const angulos = {}
  for (const [a, v] of Object.entries(r.angulos || {}).slice(0, 40)) angulos[corto(a, 200)] = { publicaciones: num(v?.publicaciones), chats: num(v?.chats) }
  const m = r.manual || {}
  return {
    dias: num(r.dias) || 14,
    exacto: r.exacto === true, // cada persona contada en el anuncio por el que preguntó (1.36)
    cuentas,
    angulos,
    publicaciones: (Array.isArray(r.publicaciones) ? r.publicaciones : []).slice(0, 200).map((p) => ({
      cuenta: corto(p.cuenta, 40), titulo: corto(p.titulo, 80), angulo: corto(p.angulo, 200), ciudad: corto(p.ciudad, 40), ts: corto(p.ts, 20), chats: num(p.chats),
    })),
    ranking: (Array.isArray(r.ranking) ? r.ranking : []).slice(0, 15).map((x) => [corto(x?.[0], 80), num(x?.[1])]),
    pesos: Object.fromEntries(Object.entries(r.pesos || {}).slice(0, 40).map(([k, v]) => [corto(k, 200), num(v)])),
    manual: {
      resumen: corto(m.resumen, 1500),
      cuentas: (Array.isArray(m.cuentas) ? m.cuentas : []).filter((c) => RX_CUENTA.test(c)).slice(0, 80), // de qué perfiles aprendió
      ...Object.fromEntries(['consejos', 'evitar', 'ganchos', 'titulos'].map((k) => [k, (Array.isArray(m[k]) ? m[k] : []).slice(0, 6).map((x) => corto(x, 300))])),
    },
  }
}

// Lo que va en el control para TODAS las PCs (además de pausas y ajustes).
export function controlExtra(db) {
  const fotos = db.prepare('SELECT sha, nombre, origen, archivo, quitada FROM bots_fotos').all()
  return {
    fotos: {
      activas: fotos.filter((f) => f.origen === 'labcel' && f.archivo && !f.quitada).map((f) => ({ sha: f.sha, nombre: f.nombre })),
      quitadas: fotos.filter((f) => f.quitada).map((f) => f.sha),
    },
    salida: db.prepare("SELECT id, cuenta, conv_id, texto FROM bots_salida WHERE estado = 'en_cola' ORDER BY id LIMIT 50").all(),
  }
}

// ---------- banco de fotos ----------
export function subirFotoDeBot(db, carpeta, { sha, nombre, buf }) {
  const tipo = tipoImagen(buf)
  if (!tipo) throw error(400, 'No es una foto (jpg, png o webp)')
  if (sha256(buf) !== sha) throw error(400, 'La foto no coincide con su huella')
  const g = guardarArchivoFoto(carpeta, buf, tipo)
  db.prepare('INSERT OR IGNORE INTO bots_fotos (sha, nombre, tam, origen) VALUES (?, ?, ?, ?)').run(g.sha, nombreFoto(nombre, tipo), buf.length, 'repo')
  db.prepare('UPDATE bots_fotos SET archivo = ?, tam = ? WHERE sha = ?').run(g.archivo, buf.length, g.sha)
  return { ok: true }
}

export function subirFotoBanco(db, carpeta, usuario, { nombre, datos }) {
  const buf = Buffer.from(String(datos || ''), 'base64')
  const tipo = tipoImagen(buf)
  if (!tipo) throw error(400, 'Solo fotos jpg, png o webp')
  const g = guardarArchivoFoto(carpeta, buf, tipo)
  const previa = db.prepare('SELECT * FROM bots_fotos WHERE sha = ?').get(g.sha)
  if (previa) {
    db.prepare('UPDATE bots_fotos SET archivo = ?, quitada = 0 WHERE sha = ?').run(g.archivo, g.sha)
  } else {
    db.prepare('INSERT INTO bots_fotos (sha, nombre, tam, origen, archivo, por) VALUES (?, ?, ?, ?, ?, ?)').run(g.sha, nombreFoto(nombre, tipo), buf.length, 'labcel', g.archivo, usuario.nombre || '')
  }
  registrar(db, usuario.id, 'bots_foto_nueva', nombreFoto(nombre, tipo))
  return { sha: g.sha, repetida: !!previa }
}

export function cambiarFotoBanco(db, usuario, sha, quitada) {
  if (!RX_SHA.test(sha)) throw error(400, 'Foto no válida')
  const n = db.prepare('UPDATE bots_fotos SET quitada = ? WHERE sha = ?').run(quitada ? 1 : 0, sha).changes
  if (!n) throw error(404, 'Esa foto no existe')
  registrar(db, usuario.id, quitada ? 'bots_foto_quitada' : 'bots_foto_regresada', sha.slice(0, 12))
  return { ok: true }
}

export function archivoFoto(db, carpeta, sha) {
  if (!RX_SHA.test(sha)) return null
  const f = db.prepare('SELECT archivo FROM bots_fotos WHERE sha = ?').get(sha)
  if (!f?.archivo) return null
  const ruta = path.join(carpeta, path.basename(f.archivo))
  return fs.existsSync(ruta) ? ruta : null
}

export function bancoFotos(db) {
  // Usos: cada PC manda {nombre: {n, cuentas, ultima}} y su lista nombre → sha.
  const usos = new Map()
  const pcsDe = new Map()
  const errores = []
  for (const m of db.prepare('SELECT pc, fotos FROM bots_mejora').all()) {
    const f = leer(m.fotos, {})
    if (f.error) errores.push({ pc: m.pc, error: f.error })
    const porNombre = new Map((f.lista || []).map((x) => [x.nombre, x.sha]))
    for (const x of f.lista || []) pcsDe.set(x.sha, [...(pcsDe.get(x.sha) || []), m.pc])
    for (const [nombre, u] of Object.entries(f.usos || {})) {
      const sha = porNombre.get(nombre) || [...porNombre].find(([n]) => n.endsWith(`_${nombre}`) || nombre.endsWith(n))?.[1]
      if (!sha) continue
      const a = usos.get(sha) || { n: 0, cuentas: 0, ultima: '' }
      usos.set(sha, { n: a.n + u.n, cuentas: a.cuentas + u.cuentas, ultima: u.ultima > a.ultima ? u.ultima : a.ultima })
    }
  }
  const fotos = db.prepare('SELECT sha, nombre, tam, origen, archivo, quitada, por, creado FROM bots_fotos ORDER BY quitada, creado DESC').all()
    .map((f) => ({ sha: f.sha, nombre: f.nombre, tam: f.tam, origen: f.origen, ver: !!f.archivo, quitada: !!f.quitada, por: f.por, creado: f.creado, usos: usos.get(f.sha) || { n: 0, cuentas: 0, ultima: '' }, pcs: pcsDe.get(f.sha) || [] }))
  const activas = fotos.filter((f) => !f.quitada)
  return { fotos, activas: activas.length, faltan: activas.filter((f) => !f.ver).length, errores }
}

// ---------- mensajes ----------
// Todas las cuentas que reportan, con o sin chats (1.35): qué pasó en su última lectura y cómo se leen.
function lecturaBots(db, conChats) {
  const cambios = new Map(db.prepare('SELECT cuenta, ajustes FROM bots_control').all().map((f) => [f.cuenta, leer(f.ajustes, {})]))
  const cuentas = new Map()
  for (const pc of db.prepare('SELECT nombre, visto, reporte FROM bots_pcs ORDER BY visto').all()) {
    for (const c of cuentasDePc(db, pc)) {
      const cambio = cambios.get(c.nombre) || {}
      const a = { ...(c.ajustes || {}), ...cambio }
      cuentas.set(c.nombre, {
        cuenta: c.nombre, nombre_fb: c.nombre_fb || '', pc: pc.nombre, chats: conChats.get(c.nombre) || 0,
        modo: a.modo_mensajes || (a.mensajes_bot === false ? 'lista' : 'contesta'), tope: a.max_auto_resp_dia ?? null,
        releyendo: !!cambio.releer && cambio.releer !== (c.ajustes?.releer || 0),
        version_vieja: !c.lectura, estado_perfil: c.estado || '', ...(c.lectura || { estado: 'sin_datos', motivo: 'La PC de esta cuenta todavía no usa la versión nueva de los bots.', ts: 0, filas: 0, abiertos: 0, nuevos: 0 }),
        modo_real: c.lectura?.modo || '',
      })
    }
  }
  for (const c of cuentas.values()) {
    if (c.estado === 'sin_datos' && !c.version_vieja && ESPERA_LECTURA[c.estado_perfil]) c.motivo = ESPERA_LECTURA[c.estado_perfil]
    c.modo = valorModo(cambios.get(c.cuenta)) || c.modo_real || c.modo
  }
  return [...cuentas.values()].sort((a, b) => a.cuenta.localeCompare(b.cuenta))
}
// Todavía no se lee ni una vez: por qué, según cómo está el perfil.
const ESPERA_LECTURA = {
  fuera_horario: 'Está fuera de su horario: se lee en cuanto empiece.',
  pausada: 'Está en pausa: no se leen sus mensajes hasta que lo reanudes.',
  sesion: 'Facebook cerró la sesión de este perfil: hay que volver a entrar en su PC.',
  verificacion: 'Facebook pide confirmar la identidad de este perfil: hay que hacerlo en su PC.',
  trabajando: 'Está trabajando en este momento: sus chats llegan al terminar de leerlos.',
}
const valorModo = (c) => c?.modo_mensajes || (c?.mensajes_bot === false ? 'lista' : c?.mensajes_bot === true ? 'contesta' : '')

// ver: '' | espera | seguimiento | interesados | vendidos (1.36, src/bots-resumen.js)
export function chatsBots(db, { cuenta = '', buscar = '', soloCompras = false, ver = '' } = {}, ahora = Date.now()) {
  const estado = estadoChats(db, ahora)
  const filtros = []
  const args = []
  if (cuenta) { filtros.push('cuenta = ?'); args.push(String(cuenta).toLowerCase()) }
  if (buscar) { filtros.push('(texto LIKE ? OR autor LIKE ?)'); args.push(`%${buscar}%`, `%${buscar}%`) }
  const donde = filtros.length ? `WHERE ${filtros.join(' AND ')}` : ''
  let chats = db.prepare(`SELECT cuenta, conv_id, MAX(ts) AS ultimo, COUNT(*) AS n, MAX(compra) AS compra,
      SUM(CASE WHEN direccion = 'in' THEN 1 ELSE 0 END) AS entrantes FROM bots_mensajes ${donde}
      GROUP BY cuenta, conv_id ORDER BY ultimo DESC`).all(...args)
  const de = (c) => estado.get(`${c.cuenta}\0${c.conv_id}`)
  const FILTRO = { espera: (x) => x?.espera, seguimiento: (x) => x?.seguimiento, interesados: (x) => x?.interesado, vendidos: (x) => x?.vendido }[ver]
  if (FILTRO) chats = chats.filter((c) => FILTRO(de(c)))
  if (ver === 'espera') chats.reverse() // primero quien lleva más tiempo esperando
  if (soloCompras) chats = chats.filter((c) => c.compra)
  const ultimo = db.prepare('SELECT texto, autor, direccion FROM bots_mensajes WHERE cuenta = ? AND conv_id = ? ORDER BY ts DESC, id DESC LIMIT 1')
  const autor = db.prepare("SELECT autor FROM bots_mensajes WHERE cuenta = ? AND conv_id = ? AND direccion = 'in' AND autor <> '' ORDER BY ts DESC LIMIT 1")
  const conChats = new Map(db.prepare('SELECT cuenta, COUNT(DISTINCT conv_id) AS chats FROM bots_mensajes GROUP BY cuenta').all().map((c) => [c.cuenta, c.chats]))
  return {
    cuentas: [...conChats].map(([c, n]) => ({ cuenta: c, chats: n })).sort((a, b) => a.cuenta.localeCompare(b.cuenta)),
    lectura: lecturaBots(db, conChats),
    chats: chats.slice(0, 200).map((c) => {
      const u = ultimo.get(c.cuenta, c.conv_id)
      const x = de(c)
      return { ...c, compra: !!c.compra, espera: !!x?.espera, seguimiento: !!x?.seguimiento, interesado: !!x?.interesado, vendido: !!x?.vendido, autor: autor.get(c.cuenta, c.conv_id)?.autor || u?.autor || '', ultimo_texto: u?.texto || '', ultimo_es_nuestro: u?.direccion === 'out' }
    }),
  }
}

export function chatBots(db, cuenta, conv) {
  cuenta = String(cuenta).toLowerCase()
  const mensajes = db.prepare('SELECT id, autor, texto, direccion, compra, categoria, ts FROM bots_mensajes WHERE cuenta = ? AND conv_id = ? ORDER BY ts, id LIMIT 500').all(cuenta, conv)
  const salida = db.prepare(`SELECT s.id, s.texto, s.estado, s.error, s.creado, u.nombre AS quien FROM bots_salida s LEFT JOIN usuarios u ON u.id = s.usuario_id
    WHERE s.cuenta = ? AND s.conv_id = ? AND s.estado <> 'enviado' ORDER BY s.id DESC LIMIT 20`).all(cuenta, conv)
  const x = estadoChats(db, Date.now(), [cuenta, conv]).get(`${cuenta}\0${conv}`)
  return { cuenta, conv_id: conv, mensajes, salida, solo_lista: soloVistaPrevia(conv), espera: !!x?.espera, seguimiento: !!x?.seguimiento, vendido: x?.vendido || null, vendido_por: x?.vendido_por || '' }
}

// Chats de la lista de Marketplace (modo «lista»): el bot no los abrió, así que no hay número de chat a donde escribir.
export const soloVistaPrevia = (conv) => /^lista-/.test(String(conv))

// Escribir desde LabCel: lo manda la PC de los bots en la siguiente vuelta de mensajes de esa cuenta.
export function responderChatBots(db, usuario, cuenta, conv, texto) {
  cuenta = String(cuenta).toLowerCase()
  texto = String(texto || '').trim()
  if (!RX_CUENTA.test(cuenta)) throw error(400, 'Cuenta no válida')
  if (!texto) throw error(400, 'Escribe el mensaje')
  if (soloVistaPrevia(conv)) throw error(409, 'De este chat solo se ve el último mensaje: para contestar desde aquí, cambia la cuenta a «Leer completos» o contesta en Facebook')
  if (texto.length > 2000) throw error(400, 'El mensaje es demasiado largo (máximo 2,000 caracteres)')
  if (!db.prepare('SELECT 1 FROM bots_mensajes WHERE cuenta = ? AND conv_id = ? LIMIT 1').get(cuenta, conv)) throw error(404, 'Ese chat no existe')
  const id = Number(db.prepare('INSERT INTO bots_salida (cuenta, conv_id, texto, usuario_id) VALUES (?, ?, ?, ?)').run(cuenta, conv, texto, usuario.id).lastInsertRowid)
  registrar(db, usuario.id, 'bots_mensaje', `${cuenta} · chat ${conv.slice(0, 20)}`)
  return { id }
}

export function cancelarSalidaBots(db, usuario, id) {
  const n = db.prepare("UPDATE bots_salida SET estado = 'cancelado', actualizado = datetime('now') WHERE id = ? AND estado = 'en_cola'").run(Number(id)).changes
  if (!n) throw error(409, 'Ese mensaje ya salió o ya no está en cola')
  registrar(db, usuario.id, 'bots_mensaje_cancelado', String(id))
  return { ok: true }
}

// ---------- mejora ----------
// Junta el rendimiento de todas las PCs (cada una tiene su base).
export function rendimientoBots(db) {
  const r = { cuentas: {}, angulos: {}, publicaciones: [], ranking: [], pesos: {}, manual: null, actualizado: null, dias: 14, exacto: false }
  const puntos = new Map()
  for (const m of db.prepare("SELECT pc, rendimiento, actualizado FROM bots_mejora WHERE rendimiento <> '' AND pc <> '*'").all()) {
    const x = leer(m.rendimiento, null)
    if (!x) continue
    r.dias = x.dias || r.dias
    r.exacto ||= !!x.exacto
    if (!r.actualizado || m.actualizado > r.actualizado) r.actualizado = m.actualizado
    for (const [c, v] of Object.entries(x.cuentas || {})) r.cuentas[c] = { ...v, pc: m.pc }
    for (const [a, v] of Object.entries(x.angulos || {})) {
      const s = r.angulos[a] || { publicaciones: 0, chats: 0 }
      r.angulos[a] = { publicaciones: s.publicaciones + v.publicaciones, chats: s.chats + v.chats }
    }
    r.publicaciones.push(...(x.publicaciones || []))
    for (const [t, n] of x.ranking || []) puntos.set(t, (puntos.get(t) || 0) + n)
    Object.assign(r.pesos, x.pesos || {})
    if (!r.manual && x.manual?.resumen) r.manual = x.manual
  }
  r.publicaciones.sort((a, b) => (a.ts < b.ts ? 1 : -1))
  r.publicaciones = r.publicaciones.slice(0, 200)
  r.ranking = [...puntos].sort((a, b) => b[1] - a[1]).slice(0, 15)
  for (const v of Object.values(r.cuentas)) v.por_publicacion = v.publicaciones ? Math.round((v.chats_de_publicaciones / v.publicaciones) * 10) / 10 : 0
  // De los mensajes que ya están aquí: personas (no mensajes), a cuántas se contestó y ventas marcadas.
  const embudos = embudoPorCuenta(db, r.dias)
  for (const [c, v] of Object.entries(r.cuentas)) {
    const x = embudos[c] || { personas: 0, legibles: 0, contestadas: 0, interesadas: 0, vendidas: 0 }
    delete v.compras
    Object.assign(v, x, { contestadas_pct: pct(x.contestadas, x.legibles) })
  }
  for (const v of Object.values(r.angulos)) v.por_publicacion = v.publicaciones ? Math.round((v.chats / v.publicaciones) * 10) / 10 : 0
  return r
}

// Motivos de mejora sin modelo (reglas fijas): qué cuenta va atrás y por qué, y qué promoción funciona o no.
export function motivosBots(rend, { pausadas = [], estados = {} } = {}) {
  const motivos = []
  const cuentas = Object.entries(rend.cuentas || {}).filter(([c]) => !pausadas.includes(c))
  const conPubs = cuentas.filter(([, v]) => v.publicaciones >= 3)
  const hayVentas = cuentas.some(([, v]) => v.vendidas > 0) // sin ventas marcadas en ningún perfil no se puede comparar
  const promedio = conPubs.length ? conPubs.reduce((s, [, v]) => s + v.por_publicacion, 0) / conPubs.length : 0
  for (const [c, v] of cuentas) {
    if (['sesion', 'verificacion', 'error'].includes(estados[c])) {
      motivos.push({ cuenta: c, tipo: 'mal', motivo: 'Está detenida: Facebook cerró la sesión, pide verificación o falló su última vuelta.', sugerencia: 'Revisa ese perfil en su PC; mientras, no publica ni contesta.' })
    } else if (!v.publicaciones) {
      motivos.push({ cuenta: c, tipo: 'mal', motivo: `No ha publicado en ${rend.dias} días.`, sugerencia: 'Revisa si Marketplace está en pausa por verificación o si su horario es muy corto.' })
    }
    if (v.publicaciones >= 3 && promedio > 0 && v.por_publicacion < promedio * 0.5) {
      motivos.push({ cuenta: c, tipo: 'atras', motivo: `Sus publicaciones traen menos personas que las demás (${v.por_publicacion} por publicación; el promedio es ${Math.round(promedio * 10) / 10}).`, sugerencia: 'Enciende «Copiar lo que funciona» o prueba otra ciudad u horario para esta cuenta.' })
    }
    if (v.legibles >= 10 && v.contestadas_pct < 60) {
      motivos.push({ cuenta: c, tipo: 'atras', motivo: `Solo se contestó a ${v.contestadas} de ${v.legibles} personas (${v.contestadas_pct}%).`, sugerencia: 'En «Mensajes» elige «Esperan respuesta» para ver a quién falta contestarle.' })
    }
    if (hayVentas && v.interesadas >= 15 && !v.vendidas) {
      motivos.push({ cuenta: c, tipo: 'atras', motivo: `${v.interesadas} personas preguntaron y no hay ninguna venta marcada.`, sugerencia: 'Si sí vendió, marca «Vendido» en esos chats; si no, revisa cómo contesta en «Cómo contestar mensajes».' })
    }
  }
  const angulos = Object.entries(rend.angulos || {}).filter(([, v]) => v.publicaciones >= 3)
  const mejor = angulos.sort((a, b) => b[1].por_publicacion - a[1].por_publicacion)[0]
  if (mejor && mejor[1].por_publicacion > 0) motivos.push({ cuenta: '', tipo: 'bien', motivo: `La promoción «${mejor[0]}» es la que más personas trae (${mejor[1].por_publicacion} por publicación).`, sugerencia: 'Con el modo «Aprovechar» las cuentas la usan más seguido.' })
  for (const [a, v] of angulos) if (v.publicaciones >= 4 && v.chats === 0) motivos.push({ cuenta: '', tipo: 'atras', motivo: `La promoción «${a}» no ha traído a nadie (${v.publicaciones} publicaciones).`, sugerencia: 'Quítala o cámbiala en «Promociones y mensajes».' })
  return motivos
}

export const SYSTEM_MEJORA_BOTS =
  'Eres el analista de los bots de Facebook de LabCel (venden celulares a crédito por Marketplace y contestan Messenger). Con los DATOS (rendimiento de las últimas 2 semanas por cuenta y por promoción, clics y personas de cada publicación, títulos que más clientes traen, consejos del manual, motivos detectados y AJUSTES actuales) propones cómo mejorar. ' +
  'Analiza TODOS los perfiles que vienen en «cuentas», no solo el que más vende: compara unos con otros, di qué se repite en los que van bien y dale en «motivos» una línea a cada perfil que tenga datos (qué le funciona o qué le falta, con su número). De los que vienen en «perfiles_sin_leer» o en cero no saques conclusiones: di que faltan datos. ' +
  'Muchos clics y pocas personas = el anuncio llama pero algo detiene (foto, título engañoso, descripción); pocos clics = falla el título o la primera foto. ' +
  'En los datos: «personas» son personas distintas que escribieron, «contestadas» a cuántas se les contestó, «interesadas» preguntaron precio, lugar, requisitos o modelo (no son ventas) y «vendidas» son las ventas que marcó el equipo (pueden faltar). Sé concreto y no inventes números. Los ajustes posibles: enfoque (en qué se enfocan las publicaciones, una frase), enfoque_mensajes (cómo contestar mejor, una frase), evitar (frases o ideas a no usar), modo_mejora (normal | explorar = probar promociones nuevas | aprovechar = usar más lo que funciona), copiar_exitosas (true/false: copiar entre cuentas los títulos ganadores), titulo_max (12-60 caracteres), titulo_palabras_max (2-10), descripcion_max (80-1000) y promociones_nuevas (ideas de promociones para probar). ' +
  REGLAS_NEGOCIO +
  'Pon solo los ajustes que convenga cambiar. Devuelve SOLO JSON: {"resumen":"2 a 4 frases","ajustes":{...},"promociones_nuevas":["..."],"motivos":[{"cuenta":"nombre o vacío","motivo":"...","sugerencia":"..."}]}'

export async function sugerirMejoraBots(db, { obrero, usuario, precios = {}, datos }) {
  if (!obrero) throw error(503, 'La IA no está disponible en este servidor')
  const texto = JSON.stringify(datos).slice(0, 60000)
  const r = await obrero.chat({ system: SYSTEM_MEJORA_BOTS, mensajes: [{ rol: 'user', texto: `DATOS:\n${texto}\n\n${fechaHora()}` }], maxTokens: 4000 })
  if (r.uso) {
    const usd = typeof r.usd === 'number' ? r.usd : costoUsd(r.modelo, r.uso, precios)
    db.prepare('INSERT INTO consumo (usuario_id, conversacion_id, papel, modelo, entrada, salida, cache_lectura, cache_escritura, usd) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?)')
      .run(usuario.id, 'bots', r.modelo || '', r.uso.entrada || 0, r.uso.salida || 0, r.uso.cache_lectura || 0, r.uso.cache_escritura || 0, usd)
  }
  let j
  try {
    j = leerJson(r.texto)
  } catch {
    throw error(502, 'La IA no regresó sugerencias válidas; intenta otra vez')
  }
  const sugerencia = conReglas({
    resumen: corto(j.resumen, 1500),
    ajustes: j.ajustes && typeof j.ajustes === 'object' ? j.ajustes : {},
    promociones_nuevas: (Array.isArray(j.promociones_nuevas) ? j.promociones_nuevas : []).map((x) => corto(x, 300)).filter(Boolean).slice(0, 8),
    motivos: (Array.isArray(j.motivos) ? j.motivos : []).slice(0, 60).map((m) => ({ cuenta: corto(m?.cuenta, 40), motivo: corto(m?.motivo, 400), sugerencia: corto(m?.sugerencia, 400) })).filter((m) => m.motivo),
    hecha: new Date().toISOString(),
    por: usuario.nombre || '',
  })
  guardarMejora(db, '*', { rendimiento: JSON.stringify({ sugerencia }) })
  registrar(db, usuario.id, 'bots_sugerencia', sugerencia.resumen.slice(0, 200))
  return sugerencia
}

// Lo que vaya contra las reglas del negocio no se muestra ni se puede aplicar (también limpia la que ya estaba guardada).
function conReglas(s) {
  return {
    ...s, ajustes: ajustesConReglas(s.ajustes || {}), promociones_nuevas: (s.promociones_nuevas || []).filter((x) => !contraReglas(x)),
    motivos: (s.motivos || []).map((m) => (contraReglas(m.sugerencia) ? { ...m, sugerencia: '' } : m)),
  }
}

export function ultimaSugerenciaBots(db) {
  const s = leer(db.prepare("SELECT rendimiento FROM bots_mejora WHERE pc = '*'").get()?.rendimiento, {})?.sugerencia
  return s ? conReglas(s) : null
}
