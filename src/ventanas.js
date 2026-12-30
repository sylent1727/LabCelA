// Ventanas compartidas: ver en vivo y escribir en las ventanas de terminal (tmux) de otra cuenta o máquina, p. ej. las
// de Claude Code y sus agentes en el VPS, desde la pestaña «Ventanas» de la app.
//
// El agente (agente-ventanas/ventanas.js) corre con la cuenta dueña de las ventanas y LLAMA al servidor (no abre
// puertos): cada ~0.3 s si alguien está mirando (cada 2 s si no) manda la lista de ventanas y la pantalla de las que se
// miran, y recoge lo que se tecleó. Todo vive en memoria: aquí no se guarda lo que sale en las ventanas.
// Solo admin/dev ven y escriben; cada cosa escrita queda en la bitácora (con llaves y contraseñas tapadas).
import crypto from 'node:crypto'
import { tokenNuevo } from './auth.js'
import { registrar } from './db.js'
import { taparSecretos } from './conocimiento.js'
import { limpiarGasto, quienGasta } from './gasto-ventanas.js'
import { guardarConsumo, resumenConsumo, detalleConsumo } from './consumo.js'
import { pendientesDeAgente, aplicarReportes } from './solicitudes.js'
import { pedidosDe, marcarPedido, proyectosDe } from './pedidos-ventana.js'

const sha256 = (t) => crypto.createHash('sha256').update(String(t)).digest('hex')
export const PREFIJO = 'vt_'
const MIRANDO_MS = 6000 // una ventana se sigue mandando hasta 6 s después de la última vez que alguien la pidió
const VIVO_MS = 15000 // agente sin llamar en 15 s = desconectado
const MAX_PANTALLA = 400 * 1024
const MAX_TEXTO = 8000
// La ventana tiene la terminal sola (Claude Code se cerró): el chat sigue mostrando la última conversación guardada,
// pero lo que se mande se teclearía en la terminal y cada renglón se correría como comando (1.32.22).
export const ES_TERMINAL_SOLA = /^-?(bash|zsh|sh|fish|dash|ksh|tcsh|csh)$/
// Un mensaje largo llega a Claude Code como texto pegado y lo guarda envuelto en <pasted_content id="…">…</pasted_content>.
// Sin quitar esa marca no coincidía con lo que se mandó desde LabCel: se veía dos veces («enviando…») y sin autor (1.32.24).
export const sinPegado = (t) => String(t ?? '').replace(/<\/?pasted_content\b[^>]*>/g, '').trim()
export const NOTAS = ['contexto', 'decisiones', 'pendientes', 'reglas']
const MAX_NOTA = 20000
export const UMBRAL_RELEVO = { min: 30000, normal: 100000, max: 180000 } // tokens de la conversación
export const MAX_PAGINA = 1.5 * 1024 * 1024
const escapar = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
// Markdown sencillo → HTML (títulos, negritas, listas, código y párrafos). Todo escapado antes.
export function mdAHtml(md) {
  const enLinea = (t) => escapar(t).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>')
  const out = []
  let lista = false
  let codigo = null
  for (const l of String(md).split(/\r?\n/)) {
    if (codigo !== null) {
      if (/^```/.test(l)) {
        out.push(`<pre>${escapar(codigo.join('\n'))}</pre>`)
        codigo = null
      } else codigo.push(l)
      continue
    }
    if (/^```/.test(l)) {
      codigo = []
      continue
    }
    const item = /^\s*(?:[-*]|\d+\.)\s+(.*)$/.exec(l)
    if (item && !lista) {
      out.push('<ul>')
      lista = true
    }
    if (!item && lista) {
      out.push('</ul>')
      lista = false
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(l)
    if (h) out.push(`<h${Math.min(h[1].length, 3)}>${enLinea(h[2])}</h${Math.min(h[1].length, 3)}>`)
    else if (item) out.push(`<li>${enLinea(item[1])}</li>`)
    else if (l.trim()) out.push(`<p>${enLinea(l)}</p>`)
  }
  if (lista) out.push('</ul>')
  if (codigo) out.push(`<pre>${escapar(codigo.join('\n'))}</pre>`)
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font:15px/1.5 system-ui,sans-serif;max-width:860px;margin:0 auto;padding:16px;color:#1f2328}pre{background:#f4f4f5;padding:10px;border-radius:8px;overflow:auto}code{background:#f4f4f5;padding:1px 4px;border-radius:4px}@media (prefers-color-scheme:dark){body{color:#e6e6e6;background:#1b1b1f}pre,code{background:#2a2a30}}</style>${out.join('\n')}`
}
// La página va aislada: origen propio (sandbox sin allow-same-origin), sin pedir nada a ningún servidor (ni a LabCel)
// y sin poder cambiar la pantalla de LabCel. Sus enlaces se abren aparte.
export const CSP_PAGINA = "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: https:; font-src data:; media-src data:; form-action 'none'; base-uri 'none'"
// ---------- pendientes del equipo (1.21) ----------
export const ESTADOS_PENDIENTE = ['pendiente', 'en_curso', 'hecho']
const MAX_TABLERO = 300
const normal = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
// ¿Ese pendiente es de esta persona? «quien» = su usuario de LabCel, su nombre o su primer nombre.
export function esDeUsuario(quien, usuario) {
  const q = normal(quien)
  if (!q || !usuario) return false
  const n = normal(usuario.nombre)
  return q === normal(usuario.usuario) || q === n || q === n.split(/\s+/)[0]
}
const limpiarPendiente = (p) => ({
  id: String(p.id || '').slice(0, 40),
  texto: taparSecretos(String(p.texto || '').trim().slice(0, 500)),
  quien: String(p.quien || '').trim().slice(0, 60),
  estado: ESTADOS_PENDIENTE.includes(p.estado) ? p.estado : 'pendiente',
  actualizado: String(p.actualizado || '').slice(0, 40),
  por: String(p.por || '').slice(0, 60),
})
// «Sobre el pendiente «texto»: respuesta» (lo que deja escrito «Ir»): el texto del pendiente si trae respuesta; si no, ''.
export function pendienteContestado(mensaje) {
  const m = String(mensaje || '').match(/^\s*Sobre el pendiente «([\s\S]+?)»:\s*(\S[\s\S]*)$/)
  return m && m[2].trim().length > 1 ? m[1].trim() : ''
}
// Lo mismo que hace el agente en el archivo (agente-ventanas: aplicarCambio), para que LabCel lo muestre al momento.
export function aplicarCambioTablero(lista, c, ahora = new Date().toISOString()) {
  const nueva = lista.map((p) => ({ ...p }))
  const falta = () => Object.assign(new Error('Ese pendiente ya no está en el tablero'), { codigo: 404 })
  if (c.accion === 'agregar') {
    if (nueva.length >= MAX_TABLERO) throw Object.assign(new Error(`El tablero ya tiene ${MAX_TABLERO} pendientes`), { codigo: 400 })
    nueva.push(limpiarPendiente({ ...c, actualizado: ahora }))
  } else if (c.accion === 'estado') {
    const p = nueva.find((x) => x.id === c.id)
    if (!p) throw falta()
    Object.assign(p, { estado: c.estado, actualizado: ahora, por: c.por })
  } else if (c.accion === 'borrar') {
    const i = nueva.findIndex((x) => x.id === c.id)
    if (i < 0) throw falta()
    nueva.splice(i, 1)
  }
  return nueva
}
// Revisa lo que manda la pantalla: { accion, id, texto, quien, estado }.
function validarCambio(c = {}) {
  const accion = String(c.accion || '')
  if (!['agregar', 'estado', 'borrar'].includes(accion)) throw Object.assign(new Error('Cambio no válido'), { codigo: 400 })
  if (accion === 'agregar') {
    const texto = String(c.texto || '').trim()
    if (!texto) throw Object.assign(new Error('Escribe el pendiente'), { codigo: 400 })
    return { accion, id: 'l' + crypto.randomBytes(4).toString('hex'), texto: texto.slice(0, 500), quien: String(c.quien || '').trim().slice(0, 60), estado: 'pendiente' }
  }
  const id = String(c.id || '').slice(0, 40)
  if (!id) throw Object.assign(new Error('Falta cuál pendiente'), { codigo: 400 })
  if (accion === 'estado' && !ESTADOS_PENDIENTE.includes(c.estado)) throw Object.assign(new Error('Estado no válido'), { codigo: 400 })
  return { accion, id, estado: c.estado }
}

// Solo direcciones http(s) normales para el enlace de una página que ya existe.
export function limpiarUrl(url) {
  const t = String(url ?? '').trim()
  if (!t) return ''
  let u
  try {
    u = new URL(t)
  } catch {
    throw Object.assign(new Error('Esa dirección no es válida (debe empezar con https://)'), { codigo: 400 })
  }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || t.length > 500) throw Object.assign(new Error('Solo direcciones http(s) sin usuario ni contraseña'), { codigo: 400 })
  return u.href
}
// Teclas especiales que se pueden mandar (nombres de tmux send-keys). Nada más.
export const TECLAS = new Set([
  'Enter', 'Escape', 'Tab', 'BTab', 'BSpace', 'DC', 'Up', 'Down', 'Left', 'Right', 'Home', 'End', 'PPage', 'NPage',
  'C-c', 'C-d', 'C-l', 'C-r', 'C-o', 'C-t', 'C-u', 'C-a', 'C-e', 'C-k', 'C-w', 'C-z', 'C-b', 'C-f', 'C-p', 'C-n', 'C-j', 'C-_',
  'M-Enter', 'S-Enter',
])
const NOMBRE_VENTANA = /^[\w.-]{1,40}$/
// «Cobranza de Gestorpro» → «Cobranza-de-Gestorpro»: el nombre de la ventana en tmux (1.49).
export const nombreDeTitulo = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9_]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36).replace(/-+$/, '')
const MAX_TEXTO_CHAT = 100001 // un mensaje completo de la conversación (el agente manda hasta 100000)
const QUIEN = new Set(['persona', 'claude', 'herramienta'])
// Historial guardado (1.32.27).
export const POR_PAGINA_CHAT = 200
export const DIAS_CHAT_VENTANAS = 30 // solo se borra el de ventanas que ya no existen
// Las versiones empiezan distinto en cada arranque: si no, una pantalla abierta podía creer que ya tenía lo último.
const INICIO_VERSION = Date.now() % 1e9
const REINTENTO_CHAT_MS = 10000 // si no se pudo guardar, cada cuánto se vuelve a pedir
// El resumen que Claude Code escribe al compactar llega como si lo hubiera escrito la persona: se muestra como aviso corto.
export const RX_RESUMEN_COMPACTADO = /This session is being continued from a previous conversation|The summarized conversation included|Summary:\s*\n\s*1\. Primary Request/
export const TEXTO_COMPACTADO = 'Claude resumió la conversación para seguir trabajando (se le llenó la memoria). Lo de antes sigue aquí arriba.'

// Lo que se ve al final de la pantalla de Claude Code: ¿está trabajando? ¿pregunta algo con opciones (permiso, elegir)?
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][\w]|\x1b[=>]/g
const BORDES = /[│┃|╭╮╰╯─━┌┐└┘]/g
const OPCION = /^\s*(❯|›|>)?\s*(\d)\.\s+(.+)$/
// Lo que hay escrito en la caja de Claude Code (null = no se ve la caja). Lo tenue es sugerencia suya, no texto de alguien.
export function escritoEnCaja(texto) {
  const lineas = String(texto || '').replace(/\x1b\[(?:\d+;)*2m[^\x1b\n]*/g, '').replace(ANSI, '').split('\n').map((l) => l.replace(/[│┃|]/g, ' ').trimEnd()).filter((l) => l.trim())
  const caja = lineas.slice(-12).reverse().find((l) => /^\s*[>❯](\s|$)/.test(l))
  if (!caja) return null
  const escrito = caja.replace(/^\s*[>❯]\s?/, '').trim()
  return escrito.length < 2 || /^Try "/.test(escrito) ? '' : escrito
}
// Lo último que dijo una terminal, sin la línea donde espera órdenes.
export function loQueDijo(texto) {
  const lineas = String(texto || '').replace(ANSI, '').split('\n').map((l) => l.trim()).filter(Boolean)
  if (lineas.length && /[$#%>]$/.test(lineas.at(-1))) lineas.pop()
  else return '' // todavía no termina
  return lineas.slice(-4).join(' ').slice(0, 300)
}
export function estadoDePantalla(texto) {
  const lineas = String(texto || '')
    .replace(ANSI, '')
    .split('\n')
    .map((l) => l.replace(BORDES, ' ').replace(/\s+$/, ''))
    .filter((l) => l.trim())
    .slice(-30)
  const trabajando = lineas.slice(-8).some((l) => /esc to interrupt|esc para interrumpir/i.test(l))
  // Opciones «1. …», «2. …» seguidas cerca del final.
  let fin = -1
  for (let i = lineas.length - 1; i >= Math.max(0, lineas.length - 8); i--) if (OPCION.test(lineas[i])) {
    fin = i
    break
  }
  let pregunta = null
  if (!trabajando && fin >= 0) {
    const opciones = []
    let i = fin
    while (i >= 0 && OPCION.test(lineas[i])) {
      const [, marca, n, t] = lineas[i].match(OPCION)
      opciones.unshift({ n: Number(n), texto: t.trim().slice(0, 200), elegida: !!marca })
      i--
    }
    const seguidas = opciones.length >= 2 && opciones.every((o, k) => o.n === k + 1)
    if (seguidas) {
      const arriba = lineas.slice(Math.max(0, i - 3), i + 1).map((l) => l.trim()).filter((l) => !/^[-=_.\s]*$/.test(l))
      if (!opciones.some((o) => o.elegida)) opciones[0].elegida = true
      pregunta = { texto: arriba.join('\n').slice(-600), opciones }
    }
  }
  return { trabajando, pregunta }
}

// ---------- llaves de los agentes ----------
export function crearAgenteVentanas(db, { nombre, usuarioId }) {
  nombre = String(nombre || '').trim().slice(0, 60)
  if (!nombre) throw Object.assign(new Error('Ponle un nombre al agente (p. ej. «VPS mesa»)'), { codigo: 400 })
  const token = PREFIJO + tokenNuevo()
  // Un agente por nombre: crearlo otra vez cambia la llave (la anterior deja de servir).
  db.prepare('DELETE FROM agentes_ventanas WHERE nombre = ?').run(nombre)
  const id = Number(db.prepare('INSERT INTO agentes_ventanas (nombre, token_hash, usuario_id) VALUES (?, ?, ?)').run(nombre, sha256(token), usuarioId).lastInsertRowid)
  registrar(db, usuarioId, 'ventanas_agente_nuevo', nombre)
  return { id, token }
}

export const borrarAgenteVentanas = (db, nombre) => db.prepare('DELETE FROM agentes_ventanas WHERE nombre = ?').run(String(nombre)).changes > 0

// El agente de esa llave; solo sirve mientras quien lo creó siga siendo admin o dev.
export function agenteDeToken(db, token) {
  token = String(token || '').trim()
  if (!token.startsWith(PREFIJO)) return null
  const a = db.prepare('SELECT * FROM agentes_ventanas WHERE token_hash = ?').get(sha256(token))
  if (!a) return null
  const u = db.prepare('SELECT rol FROM usuarios WHERE id = ?').get(a.usuario_id)
  return u && ['admin', 'dev'].includes(u.rol) ? a : null
}

// Escribir en una ventana es teclear con el poder de esa cuenta (Claude Code, comandos…). Por eso:
// - dev: todas, siempre (es quien instala y administra el servidor);
// - admin: todas, hasta que se le pongan reglas (entonces solo las que tenga abiertas);
// - cualquier otra persona: NINGUNA, nunca (1.41). Los accesos que se le hubieran abierto antes ya no cuentan.
export const esDuenoVentanas = (usuario) => usuario?.rol === 'dev'
const esAdminVentanas = (usuario) => ['admin', 'dev'].includes(usuario?.rol)

// Se consulta SQLite en cada petición: un cambio de permiso se aplica sin reiniciar el servidor.
export function tieneAccesoVentana(db, usuario, agenteId, sesion) {
  if (esDuenoVentanas(usuario)) return true
  if (!esAdminVentanas(usuario)) return false
  const tieneReglas = db.prepare('SELECT 1 FROM ventanas_accesos WHERE usuario_id = ? LIMIT 1').get(usuario.id)
  if (!tieneReglas) return true
  return !!db.prepare('SELECT permitido FROM ventanas_accesos WHERE usuario_id = ? AND agente_id = ? AND sesion = ?').get(
    usuario.id, Number(agenteId), String(sesion),
  )?.permitido
}

// ¿Se le muestra la pestaña?
export const usaVentanas = (db, usuario) => esAdminVentanas(usuario)

export function exigirAccesoVentana(db, usuario, agenteId, sesion) {
  if (!tieneAccesoVentana(db, usuario, agenteId, sesion)) {
    throw Object.assign(new Error('No tienes acceso a esta ventana'), { codigo: 403 })
  }
}

// ---------- estado en vivo ----------
// Decisión que manda el agente (1.32.7): texto con secretos tapados y tamaños topados. null si no sirve.
function limpiarDecision(d) {
  if (!d || typeof d !== 'object') return null
  const pregunta = taparSecretos(String(d.pregunta || '').replace(/\s+/g, ' ').trim().slice(0, 400))
  if (!pregunta) return null
  const opciones = (Array.isArray(d.opciones) ? d.opciones : [])
    .slice(0, 5)
    .map((o) => ({ letra: String(o?.letra || '').trim().slice(0, 3), texto: taparSecretos(String(o?.texto || '').replace(/\s+/g, ' ').trim().slice(0, 200)) }))
    .filter((o) => /^[a-e]$/i.test(o.letra) && o.texto)
  return { quien: String(d.quien || '').replace(/\s+/g, ' ').trim().slice(0, 40), pregunta, opciones, cuando: Math.max(0, Math.round(Number(d.cuando) || 0)) }
}

export function crearVentanas({ db, ahora = () => Date.now() }) {
  const agentes = new Map() // id → { id, nombre, equipo, cuenta, visto, ventanas: [], pantallas: Map, mirando: Map, cola: [] }
  const de = (a) => {
    let e = agentes.get(a.id)
    if (!e) {
      e = { id: a.id, nombre: a.nombre, equipo: '', cuenta: '', visto: 0, ventanas: [], pantallas: new Map(), mirando: new Map(), cola: [], chats: new Map(), chatFallo: new Map(), versiones: new Map(), mirandoChat: new Map(), enviados: new Map(), esperando: new Map(), fondo: false, codex: false }
      agentes.set(a.id, e)
    }
    e.nombre = a.nombre
    return e
  }
  const vivo = (e) => ahora() - e.visto < VIVO_MS
  // ---------- historial del chat (1.32.27) ----------
  let limpiezaChat = 0
  function guardarChat(e, pane, mensajes) {
    const v = e.ventanas.find((x) => x.pane === String(pane))
    if (!v || !mensajes.length) return 0
    // Repetido: solo se cambia si ahora viene más completo (antes se cortaban) o si la ventana cambió de número.
    const poner = db.prepare(
      `INSERT INTO chat_ventanas (agente, sesion, pane, clave, quien, texto, hora, autor, fin) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (agente, sesion, clave) DO UPDATE SET fin = excluded.fin, texto = CASE WHEN length(excluded.texto) > length(texto) THEN excluded.texto ELSE texto END, pane = excluded.pane
       WHERE length(excluded.texto) > length(texto) OR pane <> excluded.pane OR fin <> excluded.fin`,
    )
    let cambios = 0
    // Un mensaje sin hora va justo después del anterior.
    let previa = ''
    const ultimaHora = () => db.prepare('SELECT MAX(hora) AS h FROM chat_ventanas WHERE agente = ? AND sesion = ?').get(e.nombre, v.sesion)?.h || new Date(ahora()).toISOString()
    const limpio = (t) => String(t || '').replace(/\s+/g, ' ').trim()
    db.exec('BEGIN')
    try {
      for (const m of mensajes) {
        let { quien, texto } = m
        // Sin id propio de Claude Code (líneas sin uuid): una huella del contenido para no confundirlos entre sí.
        const clave = m.id && !m.id.startsWith(':') ? m.id : `h:${crypto.createHash('sha1').update(`${m.hora}|${quien}|${texto}|${m.id}`).digest('hex').slice(0, 20)}`
        let autor = ''
        previa = m.hora || previa || ultimaHora()
        if (quien === 'persona') {
          if (RX_RESUMEN_COMPACTADO.test(texto.slice(0, 1500))) [quien, texto] = ['aviso', TEXTO_COMPACTADO]
          else {
            texto = sinPegado(texto)
            const sol = texto.match(/^\[LabCel · ([^·\]]+?) · solicitud/)
            autor = sol ? sol[1].trim() : (e.enviados.get(String(pane)) || []).find((x) => x.texto === limpio(texto))?.autor || ''
          }
        }
        cambios += Number(poner.run(e.nombre, v.sesion, String(pane), clave, quien, taparSecretos(texto), previa, autor, m.fin || 0).changes)
      }
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
    if (ahora() - limpiezaChat > 3600e3) {
      limpiezaChat = ahora()
      // El de las ventanas abiertas se guarda completo; el de las que ya no existen, 30 días.
      const abiertas = JSON.stringify(e.ventanas.map((x) => x.sesion))
      for (const [tabla, fecha] of [['chat_ventanas', 'creado'], ['chat_historial', 'actualizado']])
        db.prepare(`DELETE FROM ${tabla} WHERE agente = ? AND ${fecha} < datetime('now', ?) AND sesion NOT IN (SELECT value FROM json_each(?))`).run(e.nombre, `-${DIAS_CHAT_VENTANAS} days`, abiertas)
    }
    return cambios
  }
  const limpiarMensajes = (lista) => lista.map((m) => ({
    id: String(m?.id || '').slice(0, 80),
    quien: QUIEN.has(m?.quien) ? m.quien : 'claude',
    texto: String(m?.texto || '').slice(0, MAX_TEXTO_CHAT),
    hora: String(m?.hora || '').slice(0, 40),
    fin: m?.fin === 1 || m?.fin === 2 ? m.fin : 0,
  }))
  // ---------- historial completo (1.41.1) ----------
  // Cada conversación se lee entera una vez, por partes y del principio al final; aquí se lleva la cuenta. Cuando el
  // agente vuelve a empezar (reinicio) se retoma desde ahí: así también se rellena lo que se hubiera perdido.
  const filaHistorial = (e, v, archivo) => db.prepare('SELECT hasta, completo FROM chat_historial WHERE agente = ? AND sesion = ? AND pane = ? AND archivo = ?').get(e.nombre, v.sesion, v.pane, archivo)
  const anotarHistorial = (e, v, archivo, hasta, completo) =>
    db.prepare(
      `INSERT INTO chat_historial (agente, sesion, pane, archivo, hasta, completo) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (agente, sesion, pane, archivo) DO UPDATE SET hasta = excluded.hasta, completo = excluded.completo, actualizado = datetime('now')`,
    ).run(e.nombre, v.sesion, v.pane, archivo, hasta, completo)
  function historialPendiente(e) {
    const r = []
    for (const v of e.ventanas) {
      const archivo = e.chats.get(v.pane)?.archivo
      if (!archivo || falloReciente(e, v.pane)) continue
      const f = filaHistorial(e, v, archivo)
      if (!f?.completo) r.push({ pane: v.pane, archivo, desde: f?.hasta || 0 })
    }
    // Primero la que alguien está viendo.
    return r.sort((a, b) => (e.mirandoChat.get(b.pane) || 0) - (e.mirandoChat.get(a.pane) || 0)).slice(0, 5)
  }
  const falloReciente = (e, pane) => (e.chatFallo.get(pane) || -Infinity) > ahora() - REINTENTO_CHAT_MS
  function falloChat(e, pane, err) {
    if (!e.chatFallo.has(pane)) console.error(`[ventanas] no se pudo guardar la conversación de ${e.nombre} %${pane}: ${err.message}`)
    e.chatFallo.set(pane, ahora())
  }
  // Mensajes guardados de esa ventana, por su hora: los últimos POR_PAGINA_CHAT, o los anteriores al id «antes». Si la sesión de tmux
  // tiene varias ventanas/paneles, solo los de ese panel.
  function historial(e, v, { antes = 0, limite = POR_PAGINA_CHAT } = {}) {
    const solo = e.ventanas.filter((x) => x.sesion === v.sesion).length <= 1
    const limiteHora = antes ? db.prepare('SELECT hora FROM chat_ventanas WHERE id = ?').get(Number(antes))?.hora : null
    if (antes && limiteHora == null) return { mensajes: [], mas: false }
    const filas = db
      .prepare(
        `SELECT id, clave, quien, texto, hora, autor FROM chat_ventanas WHERE agente = ? AND sesion = ? AND (? OR pane = ?) AND (? = 0 OR (hora, id) < (?, ?))
         ORDER BY hora DESC, id DESC LIMIT ?`,
      )
      .all(e.nombre, v.sesion, solo ? 1 : 0, v.pane, Number(antes) || 0, limiteHora, Number(antes) || 0, limite + 1)
    const mas = filas.length > limite
    const mensajes = filas
      .slice(0, limite)
      .reverse()
      .map((f) => ({ n: f.id, id: f.clave, quien: f.quien, texto: f.texto, hora: f.hora, ...(f.quien === 'persona' ? { autor: f.autor || e.cuenta || 'en la ventana' } : {}) }))
    const primera = db.prepare('SELECT id FROM chat_ventanas WHERE agente = ? AND sesion = ? AND (? OR pane = ?) ORDER BY hora, id LIMIT 1').get(e.nombre, v.sesion, solo ? 1 : 0, v.pane)?.id || 0
    return { mensajes, mas, primera }
  }

  // Conversación nueva (1.46): el primer mensaje espera a que Claude ya esté abierto y libre. Si en minuto y medio no se
  // pudo (p. ej. pregunta algo al abrir), se regresa a la caja de quien lo escribió, para no perderlo.
  function soltarPrimeros(e) {
    for (const [pane, n] of e.primeros || []) {
      const v = e.ventanas.find((x) => x.pane === pane)
      if (!v || ahora() - n.desde > 5 * 60000) { e.primeros.delete(pane); continue }
      if (n.regresa) continue
      e.mirando.set(pane, ahora())
      const pantalla = e.pantallas.get(pane)?.texto
      const { trabajando, pregunta } = estadoDePantalla(pantalla)
      const libre = !ES_TERMINAL_SOLA.test(v.programa || '') && !trabajando && !pregunta && escritoEnCaja(pantalla) !== null
      n.libre = libre ? n.libre || ahora() : 0
      if (n.libre && ahora() - n.libre >= (n.cerrado ? 5000 : 3000)) {
        e.primeros.delete(pane)
        try {
          api.teclear(n.usuario, e.id, pane, { texto: n.texto, chat: true })
          api.teclear(n.usuario, e.id, pane, { tecla: 'Enter', chat: true })
        } catch {}
      } else if (ahora() - n.desde > 90000 || (v.labcel && ahora() - n.desde > 15000 && ES_TERMINAL_SOLA.test(v.programa || '') && loQueDijo(pantalla))) n.regresa = true // no abrió: ya no tiene caso esperar
      if (e.chats.get(pane)) e.chats.get(pane).version++
    }
  }

  const buscar = (agenteId, pane) => {
    const e = agentes.get(Number(agenteId))
    if (!e || !vivo(e)) throw Object.assign(new Error('Ese agente de ventanas no está conectado'), { codigo: 404 })
    const v = e.ventanas.find((x) => x.pane === String(pane))
    if (pane !== undefined && !v) throw Object.assign(new Error('Esa ventana ya no existe'), { codigo: 404 })
    return { e, v }
  }
  // tmux vuelve a contar desde 0 al reiniciarse: el número que tiene la pantalla puede ser ya el de otra ventana (1.54.4).
  const misma = (v, sesion) => {
    if (sesion && sesion !== v.sesion) throw Object.assign(new Error('Esa ventana ya no existe'), { codigo: 404 })
  }

  const api = {
    // Lado agente: entrega lo que ve y recoge lo pendiente.
    sync(agente, cuerpo = {}) {
      const e = de(agente)
      e.visto = ahora()
      e.equipo = String(cuerpo.equipo || '').slice(0, 80)
      e.cuenta = String(cuerpo.cuenta || '').slice(0, 40)
      e.fondo = cuerpo.fondo === true // el servidor permite preguntas «a fondo» (copia de la sesión de Claude Code)
      e.codex = cuerpo.codex === true // su dueño dejó que LabCel le pregunte a Codex con su cuenta (1.26)
      // Solicitudes a la terminal: lo que el agente ya escribió o ya le contestaron.
      aplicarReportes(db, e.nombre, cuerpo.solicitudes)
      // Respuestas a lo que se le pidió (contexto de un asistente, pregunta a fondo).
      for (const [id, r] of Object.entries(cuerpo.respuestas || {})) {
        const p = e.esperando.get(id)
        if (!p) continue
        e.esperando.delete(id)
        clearTimeout(p.timer)
        if (r && r.ok) p.resolve(r)
        else p.reject(Object.assign(new Error(String(r?.error || 'El servidor no pudo contestar').slice(0, 500)), { codigo: 502 }))
      }
      // Las que tenían Claude abierto cuando se reinició la máquina (1.54.3).
      e.cerradas = (Array.isArray(cuerpo.cerradas) ? cuerpo.cerradas : []).slice(0, 40).map((c) => ({ sesion: String(c?.sesion || '').slice(0, 80), carpeta: String(c?.carpeta || '').slice(0, 300), cuando: Number(c?.cuando) || 0, sola: c?.sola === true })).filter((c) => c.sesion)
      if (cuerpo.aviso) e.aviso = { texto: String(cuerpo.aviso).slice(0, 300), cuando: ahora() }
      if (Array.isArray(cuerpo.ventanas)) {
        e.ventanas = cuerpo.ventanas.slice(0, 200).map((v) => ({
          pane: String(v.pane || '').replace(/[^\d]/g, '').slice(0, 10),
          sesion: String(v.sesion || '').slice(0, 80),
          ventana: String(v.ventana || '').slice(0, 80),
          carpeta: String(v.carpeta || '').slice(0, 300),
          programa: String(v.programa || '').slice(0, 40),
          ancho: Number(v.ancho) || 0,
          alto: Number(v.alto) || 0,
          contexto: Math.max(0, Math.round(Number(v.contexto) || 0)), // tokens de su conversación de Claude Code (0 = no se sabe)
          labcel: v.labcel === true, // la abrió LabCel: se puede cerrar desde aquí (1.49)
          de: String(v.de || '').slice(0, 80), // la ventana de la que salió («en otra ventana», 1.50.1)
          memoria: v.memoria === true, // tiene .labcel/memoria
          relevo: String(v.relevo || '').slice(0, 20), // fase del relevo en curso ('' = ninguna)
          actividad: Math.max(0, Math.round(Number(v.actividad) || 0)), // última vez que se movió su conversación (ms, reloj del agente)
          // Último mensaje de una persona (1.32, para saber quién mueve cada ventana). Texto con secretos tapados.
          conversacion: /^[\w-]{1,80}$/.test(String(v.conversacion || '')) ? String(v.conversacion) : '', // id de la conversación de Claude
          // Decisión que espera (1.32.7, del último mensaje de Claude). undefined = agente viejo (el mapa usa la ficha).
          decision: !('decision' in v) ? undefined : limpiarDecision(v.decision),
          persona: v.persona && typeof v.persona === 'object' && Number(v.persona.cuando) > 0
            ? { cuando: Math.round(Number(v.persona.cuando)), texto: taparSecretos(String(v.persona.texto || '').replace(/\s+/g, ' ').trim().slice(0, 300)) }
            : null,
        })).filter((v) => v.pane)
      }
      // Notas de memoria que cambiaron (por carpeta).
      for (const [carpeta, m] of Object.entries(cuerpo.memorias || {}).slice(0, 50)) {
        if (!m || typeof m !== 'object') continue
        const t = NOTAS.map((n) => taparSecretos(String(m[n] || '').slice(0, MAX_NOTA)))
        db.prepare(
          `INSERT INTO memorias (agente, carpeta, contexto, decisiones, pendientes, reglas) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(agente, carpeta) DO UPDATE SET contexto = excluded.contexto, decisiones = excluded.decisiones,
             pendientes = excluded.pendientes, reglas = excluded.reglas, actualizado = datetime('now')`,
        ).run(e.nombre, String(carpeta).slice(0, 300), ...t)
      }
      // Git de las carpetas que cambiaron (null = no es repositorio).
      for (const [carpeta, r] of Object.entries(cuerpo.repos || {}).slice(0, 50)) {
        const c = String(carpeta).slice(0, 300)
        if (!r || typeof r !== 'object') {
          db.prepare('DELETE FROM repos_ventanas WHERE agente = ? AND carpeta = ?').run(e.nombre, c)
          continue
        }
        const datos = taparSecretos(JSON.stringify(r)).slice(0, 30000)
        db.prepare(
          `INSERT INTO repos_ventanas (agente, carpeta, datos) VALUES (?, ?, ?)
           ON CONFLICT(agente, carpeta) DO UPDATE SET datos = excluded.datos, actualizado = datetime('now')`,
        ).run(e.nombre, c, datos)
      }
      // Consumo (usage) de las carpetas que cambiaron.
      if (cuerpo.consumo) guardarConsumo(db, e.nombre, cuerpo.consumo, (c) => (e.ventanas.find((v) => v.carpeta === c && !v.labcel) || e.ventanas.find((v) => v.carpeta === c))?.sesion || '')
      const gasto = limpiarGasto(cuerpo.gasto)
      if (gasto) db.prepare('INSERT OR REPLACE INTO gasto_ventanas (agente, datos) VALUES (?, ?)').run(e.nombre, JSON.stringify(gasto))
      // Tableros de pendientes que cambiaron (por carpeta): { lista } | { error } | { borrado: true }.
      for (const [carpeta, t] of Object.entries(cuerpo.tableros || {}).slice(0, 50)) {
        if (!t || typeof t !== 'object') continue
        const c = String(carpeta).slice(0, 300)
        if (t.borrado === true) {
          db.prepare('DELETE FROM tableros WHERE agente = ? AND carpeta = ?').run(e.nombre, c)
          continue
        }
        const sesion = e.ventanas.find((v) => v.carpeta === c)?.sesion || ''
        const lista = Array.isArray(t.lista) ? t.lista.filter((p) => p && typeof p === 'object').slice(0, MAX_TABLERO).map(limpiarPendiente) : []
        db.prepare(
          `INSERT INTO tableros (agente, carpeta, sesion, lista, error) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(agente, carpeta) DO UPDATE SET sesion = CASE WHEN excluded.sesion = '' THEN tableros.sesion ELSE excluded.sesion END,
             lista = excluded.lista, error = excluded.error, actualizado = datetime('now')`,
        ).run(e.nombre, c, sesion, JSON.stringify(lista), String(t.error || '').slice(0, 300))
      }
      // Skills que cambiaron (por carpeta; «~» = las de la cuenta): { lista } o { borrado: true }.
      for (const [carpeta, sk] of Object.entries(cuerpo.skills || {}).slice(0, 60)) {
        if (!sk || typeof sk !== 'object') continue
        const c = String(carpeta).slice(0, 300)
        if (sk.borrado === true || !Array.isArray(sk.lista)) {
          db.prepare('DELETE FROM skills_ventanas WHERE agente = ? AND carpeta = ?').run(e.nombre, c)
          continue
        }
        const lista = sk.lista.filter((x) => x && typeof x === 'object' && x.nombre).slice(0, 40).map((x) => ({
          nombre: String(x.nombre).replace(/[^\w.-]/g, '-').slice(0, 60),
          descripcion: taparSecretos(String(x.descripcion || '').slice(0, 500)),
          texto: taparSecretos(String(x.texto || '').slice(0, 12000)),
        }))
        const sesion = e.ventanas.find((v) => v.carpeta === c)?.sesion || ''
        db.prepare(
          `INSERT INTO skills_ventanas (agente, carpeta, sesion, lista) VALUES (?, ?, ?, ?)
           ON CONFLICT(agente, carpeta) DO UPDATE SET sesion = CASE WHEN excluded.sesion = '' THEN skills_ventanas.sesion ELSE excluded.sesion END,
             lista = excluded.lista, actualizado = datetime('now')`,
        ).run(e.nombre, c, sesion, JSON.stringify(lista))
      }
      // Páginas que cambiaron (por carpeta): { tipo, contenido, error } o { borrada: true }.
      for (const [carpeta, pg] of Object.entries(cuerpo.paginas || {}).slice(0, 20)) {
        if (!pg || typeof pg !== 'object') continue
        const c = String(carpeta).slice(0, 300)
        if (pg.borrada === true) {
          db.prepare('DELETE FROM paginas WHERE agente = ? AND carpeta = ?').run(e.nombre, c)
          continue
        }
        const sesion = e.ventanas.find((v) => v.carpeta === c)?.sesion || ''
        const contenido = String(pg.contenido || '')
        const error = String(pg.error || '').slice(0, 300) || (contenido.length > MAX_PAGINA ? 'La página es demasiado grande' : '')
        db.prepare(
          `INSERT INTO paginas (agente, carpeta, sesion, tipo, contenido, error) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(agente, carpeta) DO UPDATE SET sesion = CASE WHEN excluded.sesion = '' THEN paginas.sesion ELSE excluded.sesion END,
             tipo = excluded.tipo, contenido = excluded.contenido, error = excluded.error, actualizado = datetime('now')`,
        ).run(e.nombre, c, sesion, pg.tipo === 'md' ? 'md' : 'html', error ? '' : taparSecretos(contenido), error)
      }
      for (const [pane, p] of Object.entries(cuerpo.pantallas || {})) {
        if (!p || typeof p.texto !== 'string') continue
        const previa = e.pantallas.get(pane)
        const texto = p.texto.slice(-MAX_PANTALLA)
        if (previa?.texto === texto) continue
        e.pantallas.set(pane, { texto, version: (previa?.version || 0) + 1, cuando: ahora() })
      }
      // La conversación de Claude Code de las ventanas que se ven como chat: «reinicio» = todo de nuevo; si no, lo nuevo.
      for (const [pane, c] of Object.entries(cuerpo.chats || {})) {
        if (!c || !Array.isArray(c.mensajes)) continue
        const previo = e.chats.get(pane)
        if (!c.reinicio && !previo) continue // se perdió (servidor reiniciado): se pide todo abajo
        const archivo = c.reinicio ? String(c.archivo || '').slice(0, 100) : previo.archivo
        try {
          guardarChat(e, pane, limpiarMensajes(c.mensajes))
          // Volvió a empezar por el final: lo que haya quedado en medio se rellena desde donde iba el historial.
          const v = c.reinicio && archivo && e.ventanas.find((x) => x.pane === pane)
          if (v) anotarHistorial(e, v, archivo, filaHistorial(e, v, archivo)?.hasta || 0, 0)
          e.chatFallo.delete(pane)
        } catch (err) {
          // No se guardó: se olvida lo que se tenía para volver a pedirla (sin perder esos mensajes).
          falloChat(e, pane, err)
          e.versiones.set(pane, Math.max(e.versiones.get(pane) || 0, previo?.version || 0))
          e.chats.delete(pane)
          continue
        }
        e.chats.set(pane, { archivo, version: (previo?.version || e.versiones.get(pane) || INICIO_VERSION) + 1 })
      }
      // Un tramo del historial que se había pedido (si no es el que sigue, se ignora y se pide otra vez).
      for (const [pane, h] of Object.entries(cuerpo.historial || {})) {
        const ch = e.chats.get(pane)
        const v = e.ventanas.find((x) => x.pane === pane)
        if (!ch || !v || !h || h.archivo !== ch.archivo || !Array.isArray(h.mensajes)) continue
        const f = filaHistorial(e, v, ch.archivo)
        const hasta = Math.max(0, Math.round(Number(h.hasta) || 0))
        if (f?.completo || (f?.hasta || 0) !== h.desde) continue
        try {
          const cambios = guardarChat(e, pane, limpiarMensajes(h.mensajes))
          anotarHistorial(e, v, ch.archivo, hasta, h.fin === true ? 1 : 0)
          if (cambios || h.fin === true) ch.version++
        } catch (err) {
          falloChat(e, pane, err)
        }
      }
      // Ventanas que ya no existen: fuera.
      const existen = new Set(e.ventanas.map((v) => v.pane))
      for (const mapa of [e.pantallas, e.chats, e.enviados]) for (const pane of mapa.keys()) if (!existen.has(pane)) mapa.delete(pane)
      const limite = ahora() - MIRANDO_MS
      const mirar = [...e.mirando].filter(([pane, t]) => t > limite && existen.has(pane)).map(([pane]) => pane)
      // 1.32.27: la conversación de TODAS las ventanas se sigue leyendo aunque nadie la vea (antes se soltaba y al volver
      // solo se releía el final): así el historial guardado no tiene huecos. Solo llega lo nuevo de cada una.
      const chat = [...existen]
      const reiniciarChat = chat.filter((pane) => !e.chats.has(pane) && !falloReciente(e, pane))
      // Ventanas abiertas aparte (1.49): en cuanto aparecen, su primer mensaje espera a que Claude esté listo.
      for (const [nombre, n] of e.porAbrir || []) {
        const v = e.ventanas.find((x) => x.sesion === nombre)
        if (v) (e.primeros ||= new Map()).set(v.pane, { ...n, desde: ahora(), cerrado: true, libre: 0 })
        if (v || ahora() - n.desde > 60000) e.porAbrir.delete(nombre)
      }
      soltarPrimeros(e)
      const ordenes = e.cola.splice(0)
      // Ventanas con relevo automático encendido (por sesión de tmux).
      const reglas = new Map(db.prepare('SELECT sesion, umbral FROM relevos WHERE agente = ? AND activo = 1').all(e.nombre).map((r) => [r.sesion, r.umbral]))
      const relevo = e.ventanas.filter((v) => reglas.has(v.sesion)).map((v) => ({ pane: v.pane, umbral: reglas.get(v.sesion) }))
      return { mirar, chat, reiniciarChat, historial: historialPendiente(e), ordenes, relevo, solicitudes: pendientesDeAgente(db, e.nombre) }
    },

    // Lado app: ¿qué agentes y ventanas hay?
    lista() {
      return [...agentes.values()]
        .filter(vivo)
        .map((e) => ({
          id: e.id,
          nombre: e.nombre,
          equipo: e.equipo,
          cuenta: e.cuenta,
          ventanas: e.ventanas.map((v) => {
            const r = db.prepare('SELECT umbral, activo FROM relevos WHERE agente = ? AND sesion = ?').get(e.nombre, v.sesion)
            return { ...v, sinClaude: ES_TERMINAL_SOLA.test(v.programa || ''), relevoActivo: !!r?.activo, umbral: r?.umbral || UMBRAL_RELEVO.normal }
          }),
          aviso: e.aviso && ahora() - e.aviso.cuando < 60000 ? e.aviso.texto : '',
          fondo: e.fondo,
          codex: e.codex,
        }))
    },

    // ---------- memoria y relevo (1.19) ----------
    // Notas guardadas de la carpeta de esa ventana (o null si todavía no tiene).
    memoria(agenteId, pane) {
      const { e, v } = buscar(agenteId, pane)
      const m = db.prepare('SELECT * FROM memorias WHERE agente = ? AND carpeta = ?').get(e.nombre, v.carpeta)
      const r = db.prepare('SELECT umbral, activo FROM relevos WHERE agente = ? AND sesion = ?').get(e.nombre, v.sesion)
      return { relevoActivo: !!r?.activo, umbral: r?.umbral || UMBRAL_RELEVO.normal, carpeta: v.carpeta, activa: v.memoria, contexto: v.contexto, relevo: v.relevo, notas: m ? Object.fromEntries(NOTAS.map((n) => [n, m[n]])) : null, actualizado: m?.actualizado || null }
    },
    // Crear .labcel/memoria en la carpeta de la ventana y enlazarla para que Claude Code la lea al empezar.
    iniciarMemoria(usuario, agenteId, pane) {
      const { e, v } = buscar(agenteId, pane)
      e.cola.push({ tipo: 'memoria_iniciar', pane: v.pane })
      registrar(db, usuario.id, 'memoria_iniciar', `${e.nombre} › ${v.sesion} › ${v.carpeta}`)
      return { ok: true }
    },
    // Relevo automático por sesión: { activo, umbral } y/o { ahora: true } para hacerlo ya.
    ponerRelevo(usuario, agenteId, pane, { activo, umbral, ahora: ya } = {}) {
      const { e, v } = buscar(agenteId, pane)
      if (activo !== undefined || umbral !== undefined) {
        const previo = db.prepare('SELECT umbral, activo FROM relevos WHERE agente = ? AND sesion = ?').get(e.nombre, v.sesion)
        const u = Math.min(UMBRAL_RELEVO.max, Math.max(UMBRAL_RELEVO.min, Math.round(Number(umbral ?? previo?.umbral ?? UMBRAL_RELEVO.normal)) || UMBRAL_RELEVO.normal))
        const a = activo === undefined ? (previo?.activo ?? 0) : activo ? 1 : 0 // cambiar solo el tope no lo enciende
        db.prepare(
          `INSERT INTO relevos (agente, sesion, umbral, activo, actualizado_por) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(agente, sesion) DO UPDATE SET umbral = excluded.umbral, activo = excluded.activo, actualizado_por = excluded.actualizado_por`,
        ).run(e.nombre, v.sesion, u, a, usuario.usuario)
        registrar(db, usuario.id, 'relevo_ajuste', `${e.nombre} › ${v.sesion} › ${a ? `encendido (${u} tokens)` : 'apagado'}`)
      }
      if (ya) {
        e.cola.push({ tipo: 'relevo', pane: v.pane })
        registrar(db, usuario.id, 'relevo_ahora', `${e.nombre} › ${v.sesion}`)
      }
      return { ok: true }
    },

    // ---------- página de la ventana (1.20) ----------
    // La página de una carpeta + el enlace de la sesión. Sin la ventana viva se busca la última de esa sesión.
    paginaPorSesion(agente, sesion, carpeta) {
      const fila = carpeta
        ? db.prepare('SELECT * FROM paginas WHERE agente = ? AND carpeta = ?').get(agente, carpeta)
        : db.prepare('SELECT * FROM paginas WHERE agente = ? AND sesion = ? ORDER BY actualizado DESC LIMIT 1').get(agente, sesion)
      const enlace = db.prepare('SELECT url FROM paginas_enlaces WHERE agente = ? AND sesion = ?').get(agente, sesion)?.url || ''
      return {
        tiene: !!fila && !fila.error,
        tipo: fila?.tipo || '',
        error: fila?.error || '',
        actualizado: fila?.actualizado || null,
        url: enlace,
        html: fila && !fila.error ? (fila.tipo === 'md' ? mdAHtml(fila.contenido) : fila.contenido) : '',
      }
    },
    pagina(agenteId, pane) {
      const { e, v } = buscar(agenteId, pane)
      return { ...this.paginaPorSesion(e.nombre, v.sesion, v.carpeta), carpeta: v.carpeta }
    },
    // La de un asistente (agente y sesión por nombre); funciona aunque su servidor no esté conectado.
    paginaAsistente(agente, sesion) {
      const e = [...agentes.values()].find((x) => x.nombre === agente && vivo(x))
      const v = e?.ventanas.find((x) => x.sesion === sesion)
      return this.paginaPorSesion(agente, sesion, v?.carpeta)
    },
    // Pedirle a Claude Code que arme o actualice la página (se escribe en su ventana).
    pedirPagina(usuario, agenteId, pane) {
      const { e, v } = buscar(agenteId, pane)
      e.cola.push({ tipo: 'pagina_pedir', pane: v.pane })
      registrar(db, usuario.id, 'pagina_pedir', `${e.nombre} › ${v.sesion} › ${v.carpeta}`)
      return { ok: true }
    },
    ponerEnlace(usuario, agenteId, pane, url) {
      const { e, v } = buscar(agenteId, pane)
      const u = limpiarUrl(url)
      if (u) db.prepare('INSERT INTO paginas_enlaces (agente, sesion, url, actualizado_por) VALUES (?, ?, ?, ?) ON CONFLICT(agente, sesion) DO UPDATE SET url = excluded.url, actualizado_por = excluded.actualizado_por').run(e.nombre, v.sesion, u, usuario.usuario)
      else db.prepare('DELETE FROM paginas_enlaces WHERE agente = ? AND sesion = ?').run(e.nombre, v.sesion)
      registrar(db, usuario.id, 'pagina_enlace', `${e.nombre} › ${v.sesion} › ${u || 'quitado'}`)
      return { ok: true, url: u }
    },

    // ---------- consumo (1.22) ----------
    // Todas las ventanas (de agentes de este servidor), con el id del agente para abrirlas.
    consumo(dias = 7) {
      const r = resumenConsumo(db, dias)
      for (const x of r.ventanas) {
        const e = [...agentes.values()].find((a) => a.nombre === x.agente && vivo(a))
        const v = e?.ventanas.find((w) => w.carpeta === x.carpeta && !w.labcel) || e?.ventanas.find((w) => w.carpeta === x.carpeta)
        Object.assign(x, { agenteId: e?.id ?? null, pane: v?.pane ?? null, sesion: v?.sesion || x.sesion })
      }
      return r
    },
    // Quién está gastando en las últimas 24 horas (1.55): por conversación, con lo que se disparó solo aparte.
    quienGasta() {
      const filas = [...agentes.values()].filter(vivo).flatMap((e) => {
        const d = db.prepare('SELECT datos FROM gasto_ventanas WHERE agente = ?').get(e.nombre)
        if (!d) return []
        const nombre = db.prepare('SELECT sesion FROM chat_historial WHERE agente = ? AND archivo IN (?, ?) ORDER BY actualizado DESC LIMIT 1')
        const vs = e.ventanas.map((v) => ({ ...v, sinClaude: ES_TERMINAL_SOLA.test(v.programa || '') }))
        return quienGasta(JSON.parse(d.datos), vs, { ahora: ahora(), nombreDe: (id) => nombre.get(e.nombre, id, `${id}.jsonl`)?.sesion || '' }).map((f) => ({ ...f, agente: e.nombre, agenteId: e.id }))
      })
      return { ventanas: filas, total: filas.reduce((s, f) => s + f.usd, 0), solo: filas.reduce((s, f) => s + f.solo, 0), veces: filas.reduce((s, f) => s + f.veces, 0) }
    },
    consumoVentana(agenteId, pane, dias = 7) {
      const { e, v } = buscar(agenteId, pane)
      return { ...detalleConsumo(db, e.nombre, v.carpeta, dias), carpeta: v.carpeta, sesion: v.sesion }
    },

    // ---------- pendientes del equipo (1.21) ----------
    tableroPorSesion(agente, sesion, carpeta) {
      const fila = carpeta
        ? db.prepare('SELECT * FROM tableros WHERE agente = ? AND carpeta = ?').get(agente, carpeta)
        : db.prepare('SELECT * FROM tableros WHERE agente = ? AND sesion = ? ORDER BY actualizado DESC LIMIT 1').get(agente, sesion)
      return { lista: fila ? JSON.parse(fila.lista) : [], error: fila?.error || '', actualizado: fila?.actualizado || null }
    },
    // Quién trabaja en esa ventana: quienes tienen acceso a esa sesión + admins.
    equipoDe(agenteId, sesion) {
      return db
        .prepare(
          `SELECT usuario, nombre FROM usuarios WHERE rol IN ('admin', 'dev')
             OR id IN (SELECT usuario_id FROM ventanas_accesos WHERE agente_id = ? AND sesion = ? AND permitido = 1)
           ORDER BY nombre`,
        )
        .all(Number(agenteId), String(sesion))
    },
    tablero(agenteId, pane) {
      const { e, v } = buscar(agenteId, pane)
      return { ...this.tableroPorSesion(e.nombre, v.sesion, v.carpeta), equipo: this.equipoDe(e.id, v.sesion), carpeta: v.carpeta }
    },
    tableroAsistente(agente, sesion) {
      const e = [...agentes.values()].find((x) => x.nombre === agente && vivo(x))
      const v = e?.ventanas.find((x) => x.sesion === sesion)
      return { ...this.tableroPorSesion(agente, sesion, v?.carpeta), equipo: e ? this.equipoDe(e.id, sesion) : [], conectado: !!v }
    },
    // Cambia el tablero: al momento en LabCel y en el archivo (lo escribe el agente). puede(p) = ¿esta persona puede con ese pendiente?
    _cambiarTablero(usuario, e, v, cambio, puede = () => true) {
      const c = validarCambio(cambio)
      const fila = db.prepare('SELECT lista, error FROM tableros WHERE agente = ? AND carpeta = ?').get(e.nombre, v.carpeta)
      if (fila?.error) throw Object.assign(new Error(`El tablero de esa ventana tiene un error: ${fila.error}`), { codigo: 409 })
      const lista = fila ? JSON.parse(fila.lista) : []
      if (c.accion !== 'agregar') {
        const p = lista.find((x) => x.id === c.id)
        if (!p) throw Object.assign(new Error('Ese pendiente ya no está en el tablero'), { codigo: 404 })
        if (!puede(p, c)) throw Object.assign(new Error('Solo puedes cambiar tus propios pendientes'), { codigo: 403 })
        c.texto = p.texto
      }
      c.por = usuario.usuario
      const nueva = aplicarCambioTablero(lista, c)
      db.prepare(
        `INSERT INTO tableros (agente, carpeta, sesion, lista) VALUES (?, ?, ?, ?)
         ON CONFLICT(agente, carpeta) DO UPDATE SET lista = excluded.lista, actualizado = datetime('now')`,
      ).run(e.nombre, v.carpeta, v.sesion, JSON.stringify(nueva))
      const { texto, ...resto } = c
      e.cola.push({ tipo: 'tablero', pane: v.pane, cambio: c.accion === 'agregar' ? c : resto })
      registrar(db, usuario.id, `pendiente_${usuario.bitacora === 'auto' ? 'auto_' : ''}${c.accion}`, `${e.nombre} › ${v.sesion} › ${c.accion === 'estado' ? `[${c.estado}] ` : ''}${taparSecretos(texto || '')}${c.quien ? ` → ${c.quien}` : ''}`)
      return { ok: true, id: c.id }
    },
    // Llenado automático (1.23): lo que el obrero sacó de la conversación (sin revisar permisos de persona).
    cambioAutomatico(usuario, e, v, cambio) {
      return this._cambiarTablero(usuario, e, v, cambio)
    },
    // Todas las ventanas de los agentes conectados.
    vivas() {
      return [...agentes.values()].filter(vivo).flatMap((e) => e.ventanas.map((v) => ({ e, v })))
    },
    buscarVentana: (agenteId, pane) => buscar(agenteId, pane),
    // Desde la ventana (quien tiene acceso). Borrar: solo admin/dev.
    cambiarTablero(usuario, agenteId, pane, cambio) {
      const { e, v } = buscar(agenteId, pane)
      return this._cambiarTablero(usuario, e, v, cambio, (p, c) => c.accion !== 'borrar' || esAdminVentanas(usuario))
    },
    // Desde un asistente: agregar sí; cambiar el estado solo de lo suyo; borrar solo admin/dev.
    cambiarTableroAsistente(usuario, agente, sesion, cambio) {
      const { e, v } = this.sesionViva(agente, sesion)
      return this._cambiarTablero(usuario, e, v, cambio, (p, c) => esAdminVentanas(usuario) || (c.accion === 'estado' && esDeUsuario(p.quien, usuario)))
    },
    // Lo que le toca a esta persona en todas las ventanas (sin lo hecho).
    misPendientes(usuario) {
      const r = []
      for (const t of db.prepare("SELECT agente, carpeta, sesion, lista FROM tableros WHERE error = ''").all()) {
        // Para el botón «Ir»: la ventana viva de ese pendiente (si su servidor está conectado y la persona tiene acceso).
        const e = [...agentes.values()].find((x) => x.nombre === t.agente && vivo(x))
        const v = e?.ventanas.find((x) => x.carpeta === t.carpeta && x.sesion === t.sesion) || e?.ventanas.find((x) => x.carpeta === t.carpeta)
        const ir = v && tieneAccesoVentana(db, usuario, e.id, v.sesion) ? { agenteId: e.id, pane: v.pane, titulo: `${e.nombre} › ${v.sesion}:${v.ventana}` } : null
        for (const p of JSON.parse(t.lista)) {
          if (p.estado !== 'hecho' && esDeUsuario(p.quien, usuario)) r.push({ ...p, agente: t.agente, sesion: t.sesion, carpeta: t.carpeta, ir })
        }
      }
      return r.sort((a, b) => (a.estado === b.estado ? String(b.actualizado).localeCompare(String(a.actualizado)) : a.estado === 'en_curso' ? -1 : 1))
    },
    // ¿Quién escribió ese mensaje? Alguien desde LabCel (lo recuerda al mandarlo) o la terminal (la cuenta dueña).
    autorDe(agenteId, pane, texto) {
      const e = agentes.get(agenteId)
      const limpio = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 200)
      const m = String(texto || '').match(/^\[LabCel · ([^·\]]+?) · solicitud/)
      if (m) return { quien: m[1].trim(), via: 'solicitud' }
      const x = (e?.enviados.get(pane) || []).find((y) => limpio(y.texto) && limpio(y.texto) === limpio(sinPegado(texto)))
      if (x) return { quien: x.autor, via: 'labcel' }
      return { quien: e?.cuenta || e?.nombre || 'la terminal', via: 'terminal' }
    },
    cambiarMio(usuario, { agente, carpeta, id, estado } = {}) {
      const e = [...agentes.values()].find((x) => x.nombre === agente && vivo(x))
      const v = e?.ventanas.find((x) => x.carpeta === carpeta)
      if (!v) throw Object.assign(new Error('El servidor de esa ventana no está conectado ahorita'), { codigo: 503 })
      return this._cambiarTablero(usuario, e, v, { accion: 'estado', id, estado }, (p) => esDeUsuario(p.quien, usuario) || esAdminVentanas(usuario))
    },

    // ---------- para los asistentes (por nombre de agente y de sesión de tmux) ----------
    // ¿Está conectado ese agente y tiene esa sesión? Devuelve { e, v } o lanza un error claro.
    sesionViva(agente, sesion) {
      const e = [...agentes.values()].find((x) => x.nombre === agente && vivo(x))
      if (!e) throw Object.assign(new Error(`El servidor del asistente («${agente}») no está conectado ahorita`), { codigo: 503 })
      const v = e.ventanas.find((x) => x.sesion === sesion)
      if (!v) throw Object.assign(new Error(`La ventana «${sesion}» del asistente no está abierta ahorita`), { codigo: 503 })
      return { e, v }
    },
    fondoDisponible(agente) {
      return [...agentes.values()].some((x) => x.nombre === agente && vivo(x) && x.fondo)
    },
    // Le pide algo al agente y espera su respuesta (llega en un «sync»). orden: { tipo: 'contexto' | 'consulta', … }
    pedir(agente, sesion, orden, ms = 20000) {
      const { e } = this.sesionViva(agente, sesion)
      const id = crypto.randomBytes(8).toString('hex')
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          e.esperando.delete(id)
          reject(Object.assign(new Error('El servidor del asistente tardó demasiado en contestar'), { codigo: 504 }))
        }, ms)
        e.esperando.set(id, { resolve, reject, timer })
        e.cola.push({ ...orden, id, sesion })
      })
    },
    // Codex con la cuenta del dueño del agente (1.26): nombres de los agentes conectados que lo permiten.
    agentesConCodex() {
      return [...agentes.values()].filter((x) => vivo(x) && x.codex).map((x) => x.nombre)
    },
    // Le pide algo a un agente (sin ventana de por medio), p. ej. { tipo: 'codex', prompt }.
    pedirAgente(agente, orden, ms = 20000) {
      const e = [...agentes.values()].find((x) => x.nombre === agente && vivo(x))
      if (!e) throw Object.assign(new Error(`El servidor «${agente}» no está conectado ahorita`), { codigo: 503 })
      if (orden.tipo === 'codex' && !e.codex) throw Object.assign(new Error(`En «${agente}» no está encendido Codex para LabCel (se enciende con «cli.js ventanas … --codex»)`), { codigo: 503 })
      const id = crypto.randomBytes(8).toString('hex')
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          e.esperando.delete(id)
          reject(Object.assign(new Error('El servidor tardó demasiado en contestar'), { codigo: 504 }))
        }, ms)
        e.esperando.set(id, { resolve, reject, timer })
        e.cola.push({ ...orden, id })
      })
    },
    // «Pasárselo al asistente»: escribe la tarea en su ventana (con quién la manda) y Enter. Queda en la bitácora.
    mandarASesion(usuario, agente, sesion, texto) {
      const { e, v } = this.sesionViva(agente, sesion)
      texto = String(texto || '').trim().slice(0, MAX_TEXTO)
      if (!texto) throw Object.assign(new Error('Escribe la tarea'), { codigo: 400 })
      const valor = `[LabCel · ${usuario.nombre || usuario.usuario}] ${texto}`
      e.cola.push({ tipo: 'texto', pane: v.pane, valor }, { tipo: 'tecla', pane: v.pane, valor: 'Enter' })
      const lista = e.enviados.get(v.pane) || []
      lista.unshift({ texto: valor.replace(/\s+/g, ' ').trim(), autor: usuario.nombre || usuario.usuario, cuando: ahora() })
      e.enviados.set(v.pane, lista.slice(0, 40))
      registrar(db, usuario.id, 'asistente_tarea', `${agente} › ${sesion} › ${taparSecretos(texto)}`)
      return { ok: true }
    },

    // Nombre de sesión del panel. El servidor lo consulta antes de cada operación protegida.
    sesion(agenteId, pane) {
      return buscar(agenteId, pane).v.sesion
    },

    // Lado app: la pantalla de una ventana (null si no cambió desde «desde»). Pedirla la marca como «mirando».
    pantalla(agenteId, pane, desde = 0) {
      const { e } = buscar(agenteId, pane)
      e.mirando.set(String(pane), ahora())
      const p = e.pantallas.get(String(pane))
      if (!p) return { version: 0, cargando: true }
      if (Number(desde) === p.version) return null
      return { version: p.version, texto: p.texto }
    },

    // Lado app: la ventana como chat. c = versión del chat que ya se tiene, p = versión de la pantalla (de ella sale si
    // Claude está trabajando o pregunta algo). null si nada cambió. Pedirla la marca como «mirando» (pantalla y chat).
    chat(agenteId, pane, { c = 0, p = 0, usuarioId = 0 } = {}) {
      const { e, v } = buscar(agenteId, pane)
      pane = String(pane)
      e.mirando.set(pane, ahora())
      e.mirandoChat.set(pane, ahora())
      const ch = e.chats.get(pane)
      const pa = e.pantallas.get(pane)
      if (!ch) return { c: 0, p: 0, cargando: true }
      const pv = pa?.version || 0
      if (Number(c) === ch.version && Number(p) === pv) return null
      const r = { c: ch.version, p: pv, ...estadoDePantalla(pa?.texto), programa: v.programa || '', sinClaude: ES_TERMINAL_SOLA.test(v.programa || ''), cerrable: v.labcel, sesion: v.sesion }
      // La abrió LabCel y Claude no arrancó: lo que dijo la terminal (p. ej. que en ese servidor solo se permite una ventana).
      if (r.sinClaude && v.labcel) r.dijo = loQueDijo(pa?.texto)
      const n = e.primeros?.get(pane)
      if (n && !n.regresa) r.empezando = true
      if (n?.regresa && n.usuario.id === usuarioId) { r.regresa = n.texto; e.primeros.delete(pane) }
      if (Number(c) !== ch.version) {
        // 1.32.27: del historial guardado (con el autor de cada mensaje ya anotado al guardarlo).
        const h = historial(e, v)
        r.sinChat = !ch.archivo && !h.mensajes.length
        r.mensajes = h.mensajes
        r.mas = h.mas
        r.primera = h.primera
        r.trayendo = !!ch.archivo && !filaHistorial(e, v, ch.archivo)?.completo // todavía faltan mensajes de antes
      }
      return r
    },

    // Pedidos (1.42): lo que pidieron las personas en esa ventana, en qué va y su respuesta. null si nada cambió.
    pedidos(agenteId, pane, v0 = '') {
      const { e, v } = buscar(agenteId, pane)
      pane = v.pane
      e.mirando.set(pane, ahora())
      e.mirandoChat.set(pane, ahora())
      const texto = e.pantallas.get(pane)?.texto
      const { trabajando, pregunta } = estadoDePantalla(texto)
      const decision = trabajando ? null : v.decision || null
      const marca = [e.chats.get(pane)?.version || 0, trabajando, pregunta ? pregunta.opciones.length + pregunta.texto.length : 0, e.numEnviados || 0, e.pedidosCambios || 0, v.decision?.cuando || 0, v.programa, e.ventanas.length, Math.floor(ahora() / 60e3)].join('.')
      if (v0 === marca) return null
      return {
        v: marca,
        trabajando,
        pregunta,
        programa: v.programa || '',
        sinClaude: ES_TERMINAL_SOLA.test(v.programa || ''),
        decision,
        proyectos: proyectosDe(db, e.nombre, e.ventanas.map((x) => x.carpeta)),
        pedidos: pedidosDe(db, {
          agente: e.nombre, sesion: v.sesion, pane, solo: e.ventanas.filter((x) => x.sesion === v.sesion).length <= 1, cuenta: e.cuenta,
          enviados: e.enviados.get(pane) || [], trabajando, ahora: ahora(),
        }),
      }
    },
    marcarPedido(usuario, agenteId, pane, { clave, listo } = {}) {
      const { e, v } = buscar(agenteId, pane)
      marcarPedido(db, { agente: e.nombre, sesion: v.sesion, clave, listo: listo === true, por: usuario.nombre || usuario.usuario })
      e.pedidosCambios = (e.pedidosCambios || 0) + 1
      return { ok: true }
    },

    // Lo último que se platicó en esa ventana, para resumirlo (sin avisos de otras ventanas ni pasos de herramientas).
    recienteDe(agenteId, pane, max = 16000) {
      const { e, v } = buscar(agenteId, pane)
      const lineas = []
      let largo = 0
      for (const m of historial(e, v, { limite: 150 }).mensajes.reverse()) {
        if (!['persona', 'claude'].includes(m.quien) || /^\s*\[(Buzon|LabCel · relevo)/i.test(m.texto)) continue
        const l = `${m.quien === 'persona' ? m.autor : 'Claude'}: ${m.texto.slice(0, 2500)}`
        if ((largo += l.length) > max) break
        lineas.unshift(l)
      }
      const ficha = db.prepare('SELECT resumen FROM fichas_ventanas WHERE agente = ? AND carpeta = ? AND sesion = ?').get(e.nombre, v.carpeta, v.sesion)?.resumen || ''
      return { texto: lineas.join('\n\n'), ficha, ultimo: lineas.filter((l) => l.startsWith('Claude: ')).at(-1)?.slice(8) || '' }
    },
    // Abre una conversación limpia en la misma ventana y carpeta: con Claude cerrado lo abre; abierto y libre, /clear.
    conversacionNueva(usuario, agenteId, pane, { resumen = '', pedido = '', sesion } = {}) {
      misma(buscar(agenteId, pane).v, sesion)
      const { e, v } = buscar(agenteId, pane)
      const cerrado = ES_TERMINAL_SOLA.test(v.programa || '')
      if (e.primeros?.has(v.pane)) throw Object.assign(new Error('Ya se está abriendo una conversación nueva aquí'), { codigo: 409 })
      if (!cerrado) {
        const pantalla = e.pantallas.get(v.pane)?.texto
        const { trabajando, pregunta } = estadoDePantalla(pantalla)
        if (!pantalla) throw Object.assign(new Error('Todavía no veo la pantalla de esa ventana. Intenta en unos segundos.'), { codigo: 409 })
        if (trabajando) throw Object.assign(new Error('Claude está trabajando. Espera a que termine o detenlo, y luego empieza la nueva.'), { codigo: 409 })
        if (pregunta) throw Object.assign(new Error('Claude está preguntando algo. Contéstale o cancela, y luego empieza la nueva.'), { codigo: 409 })
        if (escritoEnCaja(pantalla)) throw Object.assign(new Error('Alguien dejó algo escrito sin mandar en esa ventana. Mándalo o bórralo en «Pantalla», y luego empieza la nueva.'), { codigo: 409 })
      }
      resumen = String(resumen).trim().slice(0, 6000)
      pedido = String(pedido).trim().slice(0, 12000)
      const texto = [
        resumen && `Conversación nueva. De la anterior solo necesitas saber esto:\n${resumen}`,
        pedido ? (resumen ? `Lo que quiero ahora:\n${pedido}` : pedido) : resumen && 'Todavía no hagas nada: contesta solo «Listo» y espera mi siguiente mensaje.',
      ].filter(Boolean).join('\n\n')
      this.teclear(usuario, agenteId, pane, { texto: cerrado ? 'claude' : '/clear' })
      this.teclear(usuario, agenteId, pane, { tecla: 'Enter' })
      if (texto) (e.primeros ||= new Map()).set(v.pane, { usuario, texto, desde: ahora(), cerrado, libre: 0 })
      guardarChat(e, v.pane, [{ id: `nueva:${ahora()}`, quien: 'aviso', texto: `${usuario.nombre || usuario.usuario} empezó una conversación nueva. Claude ya no lee lo de arriba.`, hora: new Date(ahora()).toISOString() }])
      if (e.chats.get(v.pane)) e.chats.get(v.pane).version++
      registrar(db, usuario.id, 'ventana_conversacion_nueva', `${e.nombre} › ${v.sesion}:${v.ventana}`)
      return { ok: true }
    },

    // Lo mismo, pero en OTRA ventana con su propio título (1.49): la de antes no se toca y puede seguir trabajando.
    conversacionAparte(usuario, agenteId, pane, { titulo = '', resumen = '', pedido = '', sesion } = {}) {
      misma(buscar(agenteId, pane).v, sesion)
      const { e, v } = buscar(agenteId, pane)
      const base = nombreDeTitulo(titulo)
      if (!base) throw Object.assign(new Error('Ponle un título a la conversación, para distinguirla en la lista.'), { codigo: 400 })
      // Ni el de una ventana abierta ni el de una ya cerrada (se mezclarían sus mensajes).
      const usado = (n) => e.ventanas.some((x) => x.sesion.toLowerCase() === n.toLowerCase()) || [...(e.porAbrir?.keys() || [])].some((x) => x.toLowerCase() === n.toLowerCase())
        || !!db.prepare('SELECT 1 FROM chat_ventanas WHERE agente = ? AND sesion = ? COLLATE NOCASE LIMIT 1').get(e.nombre, n)
      let nombre = base
      for (let i = 2; usado(nombre); i++) nombre = `${base}-${i}`
      resumen = String(resumen).trim().slice(0, 6000)
      pedido = String(pedido).trim().slice(0, 12000)
      const texto = [
        `Esta es una ventana aparte, «${nombre}», en la misma carpeta que «${v.sesion}», que puede seguir trabajando en la suya. No tomes sus pendientes ni lo que las notas digan que está «EN CURSO», no cambies archivos que ella esté cambiando (revisa antes qué hay sin guardar en git) y avísame si tu trabajo choca con el suyo.`,
        resumen && `De la conversación de «${v.sesion}» solo necesitas saber esto:\n${resumen}`,
        pedido ? `Lo que quiero ahora:\n${pedido}` : 'Todavía no hagas nada: contesta solo «Listo» y espera mi siguiente mensaje.',
      ].filter(Boolean).join('\n\n')
      e.cola.push({ tipo: 'nueva', nombre, carpeta: v.carpeta, de: v.sesion }) // la carpeta la dio el agente: vale tal cual (con espacios o acentos)
      registrar(db, usuario.id, 'ventana_nueva', `${e.nombre} › ${nombre} en ${v.carpeta} (aparte de ${v.sesion})`)
      ;(e.porAbrir ||= new Map()).set(nombre, { usuario, texto, desde: ahora() })
      return { ok: true, nombre }
    },

    // Mensajes que esperan a que su ventana abra (solo en memoria): la actualización del servidor se espera.
    abriendo: () => [...agentes.values()].reduce((s, e) => s + (e.porAbrir?.size || 0) + [...(e.primeros?.values() || [])].filter((n) => !n.regresa).length, 0),

    // Cerrar una ventana que se abrió desde LabCel (las demás se cierran en su terminal).
    cerrarVentana(usuario, agenteId, pane) {
      const { e, v } = buscar(agenteId, pane)
      if (!v.labcel) throw Object.assign(new Error('Esa ventana no se abrió desde LabCel: ciérrala desde su terminal.'), { codigo: 409 })
      e.primeros?.delete(v.pane)
      e.cola.push({ tipo: 'cerrar', pane: v.pane })
      registrar(db, usuario.id, 'ventana_cerrar', `${e.nombre} › ${v.sesion}`)
      return { ok: true }
    },

    // Las que cerró un reinicio de la máquina y no se han vuelto a abrir (1.54.3).
    cerradas(usuario) {
      return [...agentes.values()].filter(vivo).flatMap((e) => (e.cerradas || []).filter((c) => tieneAccesoVentana(db, usuario, e.id, c.sesion)).map((c) => ({ ...c, agenteId: e.id, abriendo: ahora() - (e.reabriendo?.get(c.sesion) || 0) < 30000 })))
    },
    // Abrirlas (siguen su conversación) o quitarlas de la lista.
    reabrir(usuario, agenteId, { sesiones, olvidar = false } = {}) {
      const { e } = buscar(agenteId)
      const l = (e.cerradas || []).filter((c) => Array.isArray(sesiones) && sesiones.includes(c.sesion) && tieneAccesoVentana(db, usuario, e.id, c.sesion))
      if (!l.length) throw Object.assign(new Error('Esa ventana ya está abierta o ya no está en la lista.'), { codigo: 404 })
      for (const c of l) {
        if (!olvidar) (e.reabriendo ||= new Map()).set(c.sesion, ahora())
        e.cola.push({ tipo: olvidar ? 'olvidar' : 'reabrir', sesion: c.sesion })
        registrar(db, usuario.id, olvidar ? 'ventana_olvidar' : 'ventana_reabrir', `${e.nombre} › ${c.sesion}`)
      }
      return { ok: true, cuantas: l.length }
    },

    // Mensajes anteriores del chat de una ventana (botón «Ver mensajes anteriores»).
    anteriores(agenteId, pane, antes) {
      const { e, v } = buscar(agenteId, pane)
      return historial(e, v, { antes: Number(antes) || 0 })
    },

    // Lado app: escribir texto o mandar una tecla especial. Queda en la bitácora.
    teclear(usuario, agenteId, pane, { texto, tecla, chat, sesion } = {}) {
      const { e, v } = buscar(agenteId, pane)
      misma(v, sesion)
      // Desde el Chat solo se le escribe a Claude: con la terminal sola se rechaza (en «Pantalla» sí se teclea directo).
      if (chat && ES_TERMINAL_SOLA.test(v.programa || ''))
        throw Object.assign(new Error(`Claude Code no está abierto en esta ventana (está la terminal sola, «${v.programa}»): el mensaje no se mandó. Ábrelo con «Abrir Claude» o escribe directo en «Pantalla».`), { codigo: 409 })
      let orden
      if (typeof texto === 'string' && texto) orden = { tipo: 'texto', pane: v.pane, valor: texto.slice(0, MAX_TEXTO) }
      else if (TECLAS.has(String(tecla)) || /^C-[a-z]$/.test(String(tecla))) orden = { tipo: 'tecla', pane: v.pane, valor: String(tecla) }
      else throw Object.assign(new Error('Nada que mandar (o tecla no permitida)'), { codigo: 400 })
      e.cola.push(orden)
      e.mirando.set(v.pane, ahora())
      if (orden.tipo === 'texto' && orden.valor.trim().length > 1) {
        const lista = e.enviados.get(v.pane) || []
        // cuando: solo lo mandado a Claude (en «Pantalla» se teclea por pedazos y no son pedidos).
        lista.unshift({ texto: orden.valor.replace(/\s+/g, ' ').trim(), autor: usuario.nombre || usuario.usuario, ...(chat ? { cuando: ahora() } : {}) })
        e.numEnviados = (e.numEnviados || 0) + 1
        e.enviados.set(v.pane, lista.slice(0, 40))
      }
      registrar(db, usuario.id, 'ventana_escribir', `${e.nombre} › ${v.sesion}:${v.ventana} › ${orden.tipo === 'tecla' ? `[${orden.valor}]` : taparSecretos(orden.valor)}`)
      // Contestó un pendiente suyo con «Ir» (1.32.10): se marca hecho al momento (antes esperaba al lector automático,
      // que tarda 10-20 min y a veces no lo marcaba). Solo los de esa persona; si falla, el mensaje igual se mandó.
      const hecho = orden.tipo === 'texto' ? pendienteContestado(orden.valor) : ''
      if (hecho) {
        try {
          const fila = db.prepare("SELECT lista FROM tableros WHERE agente = ? AND carpeta = ? AND error = ''").get(e.nombre, v.carpeta)
          const p = fila && JSON.parse(fila.lista).find((x) => x.estado !== 'hecho' && x.texto.trim() === hecho && esDeUsuario(x.quien, usuario))
          if (p) this._cambiarTablero(usuario, e, v, { accion: 'estado', id: p.id, estado: 'hecho' })
        } catch {}
      }
      return { ok: true }
    },

    // Imagen pegada en el chat de una ventana (1.32.1): el agente la guarda en la carpeta de la ventana y regresa la ruta,
    // que la persona manda en su mensaje para que Claude la lea.
    async imagen(usuario, agenteId, pane, { media, datos } = {}) {
      const { e, v } = buscar(agenteId, pane)
      if (!/^image\/(png|jpeg|webp|gif)$/.test(String(media || ''))) throw Object.assign(new Error('Solo imágenes PNG, JPG, WEBP o GIF'), { codigo: 400 })
      if (typeof datos !== 'string' || !datos || datos.length > 14_000_000) throw Object.assign(new Error('La imagen está vacía o pesa más de 10 MB'), { codigo: 400 })
      const r = await this.pedir(e.nombre, v.sesion, { tipo: 'imagen', pane: v.pane, media, datos }, 30000)
      registrar(db, usuario.id, 'ventana_imagen', `${e.nombre} › ${v.sesion}:${v.ventana} › ${r.ruta}`)
      return { ok: true, ruta: String(r.ruta || '') }
    },

    // Lado app: abrir una ventana nueva con Claude Code en una carpeta de esa cuenta.
    nueva(usuario, agenteId, { nombre, carpeta = '' } = {}) {
      const { e } = buscar(agenteId)
      if (!NOMBRE_VENTANA.test(String(nombre || ''))) throw Object.assign(new Error('Nombre: solo letras, números, punto, guion y guion bajo (hasta 40)'), { codigo: 400 })
      carpeta = String(carpeta || '').trim()
      if (carpeta && (!/^[~\/][\w.\/~-]*$/.test(carpeta) || carpeta.includes('..'))) throw Object.assign(new Error('Carpeta inválida (ruta completa, p. ej. ~/proyectos/gestorpro)'), { codigo: 400 })
      e.cola.push({ tipo: 'nueva', nombre: String(nombre), carpeta })
      registrar(db, usuario.id, 'ventana_nueva', `${e.nombre} › ${nombre} en ${carpeta || '~'}`)
      return { ok: true }
    },
  }
  return api
}
