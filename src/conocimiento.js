// Conocimiento compartido: el admin importa conversaciones de Claude (Claude Code .jsonl o export de claude.ai)
// y documentos (.md/.txt) en «paquetes». Cada persona solo busca en los paquetes que se le dieron.
//
// CLAVE DEL AHORRO: nunca se manda la conversación entera. Se parte en trozos con índice FTS5 (BM25, sin costo
// de embeddings) y en cada pregunta se mandan solo los 3-6 trozos que más se parecen, con tope de caracteres.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const PARADAS = new Set(
  ('que qué de la el en y a los las con por para una uno unos unas del al lo se su sus es como cómo mas más pero le ya o fue este esta ' +
    'esto ese esa eso ha si sí porque son entre cuando muy sin sobre ser tiene tambien también me mi hasta hay donde quien desde todo ' +
    'nos les ni otro otra otros otras ante ellos ella e yo tu tú te estos estas algo nada cual cuál dime oye quiero puedes hacer hace ' +
    'the and for with this that what how').split(/\s+/),
)

// ---------- Lectores ----------

// Conversación de Claude Code (~/.claude/projects/<proyecto>/<sesion>.jsonl): solo texto humano y respuestas,
// sin herramientas, sin thinking y sin <system-reminder> (es ruido que costaba tokens).
export function leerJsonlClaudeCode(ruta) {
  return textoDeJsonl(fs.readFileSync(ruta, 'utf8'))
}

export function textoDeJsonl(contenido) {
  const lineas = String(contenido).split('\n')
  const partes = []
  for (const linea of lineas) {
    if (!linea.trim()) continue
    let e
    try {
      e = JSON.parse(linea)
    } catch {
      continue
    }
    if (e.type !== 'user' && e.type !== 'assistant') continue
    if (e.isMeta || e.isSidechain) continue
    const c = e.message?.content
    let texto = ''
    if (typeof c === 'string') texto = c
    else if (Array.isArray(c)) texto = c.filter((b) => b?.type === 'text').map((b) => b.text).join('\n')
    texto = limpiar(texto)
    if (!texto) continue
    partes.push(`${e.type === 'user' ? 'Usuario' : 'Claude'}: ${texto}`)
  }
  return partes.join('\n\n')
}

// Export de claude.ai (conversations.json): [{name, chat_messages:[{sender, text}]}]
export function leerExportClaudeAi(ruta) {
  const datos = JSON.parse(fs.readFileSync(ruta, 'utf8'))
  return (Array.isArray(datos) ? datos : [datos]).map((conv) => ({
    titulo: conv.name || conv.uuid || 'conversación',
    texto: (conv.chat_messages || [])
      .map((m) => {
        const t = m.text || (m.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n')
        return `${m.sender === 'human' ? 'Usuario' : 'Claude'}: ${limpiar(t)}`
      })
      .join('\n\n'),
  }))
}

function limpiar(t) {
  return String(t || '')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/<(command-[a-z-]+|local-command-stdout)>[\s\S]*?<\/\1>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// ---------- Trozos ----------
export function trocear(texto, largo = 1200, solape = 150) {
  const parrafos = String(texto).split(/\n{2,}/)
  const trozos = []
  let actual = ''
  for (const p of parrafos) {
    if ((actual + '\n\n' + p).length > largo && actual) {
      trozos.push(actual.trim())
      actual = actual.slice(-solape) + '\n\n' + p
    } else actual = actual ? actual + '\n\n' + p : p
    while (actual.length > largo * 1.5) {
      trozos.push(actual.slice(0, largo).trim())
      actual = actual.slice(largo - solape)
    }
  }
  if (actual.trim()) trozos.push(actual.trim())
  return trozos
}

// ---------- Paquetes ----------
export function crearPaquete(db, nombre, descripcion = '') {
  const existe = db.prepare('SELECT id FROM paquetes WHERE nombre = ?').get(nombre)
  if (existe) return existe.id
  return Number(db.prepare('INSERT INTO paquetes (nombre, descripcion) VALUES (?, ?)').run(nombre, descripcion).lastInsertRowid)
}

// Llaves, tokens y contraseñas que aparezcan en un chat o documento se tapan antes de guardarlos:
// el conocimiento lo leen otras personas (y sus asistentes).
const OCULTO = '[dato oculto]'
const SECRETOS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\bsk-[A-Za-z0-9_-]{20,}/g, // OpenAI, OpenRouter (sk-or-v1-…), Anthropic (sk-ant-…), DeepSeek
  /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}/g,
  /\bxox[abpr]-[A-Za-z0-9-]{10,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, // JWT
  /\bpc_[\w-]{20,}/g, // llaves de «Mi PC»
]
// «clave: …», «token=…», «Authorization: Bearer …», «X-API-Key: …», «contraseña es …»
const CON_NOMBRE =
  /((?:api[_ -]?key|x-api-key|apikey|access[_ -]?token|token|secret|password|passwd|pwd|contraseña|clave|llave|authorization)["']?\s*(?:[:=]|es|is)\s*["']?(?:Bearer\s+)?)([^\s"'`,;]{8,})/gi
// Cualquier palabra larga (32+) de letras y números mezclados que no sea un identificador normal (UUID).
const LARGO = /\b(?=[A-Za-z0-9_-]{32,}\b)(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}\b/g
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Solo llaves y contraseñas reconocibles. Lo usan las instrucciones de «Mis tareas»: la dirección de una hoja de Google
// lleva un código largo que sí se necesita.
export function taparClaves(texto) {
  let t = String(texto || '')
  for (const rx of SECRETOS) t = t.replace(rx, OCULTO)
  // Solo si el valor parece llave (lleva números o símbolos): «la clave es importante» se queda igual.
  return t.replace(CON_NOMBRE, (todo, antes, valor) => (/^\[dato/.test(valor) || !/[\d_\-+/=.!@#$%&*]/.test(valor) ? todo : antes + OCULTO))
}
export function taparSecretos(texto) {
  return taparClaves(texto).replace(LARGO, (m) => (UUID.test(m) ? m : OCULTO))
}

export function agregarDocumento(db, paqueteId, { origen, titulo, texto }) {
  // Reimportar el mismo origen reemplaza el anterior (no se duplica).
  db.prepare('DELETE FROM documentos WHERE paquete_id = ? AND origen = ?').run(paqueteId, origen)
  titulo = taparSecretos(titulo)
  const limpio = taparSecretos(texto)
  // El texto completo también se guarda (ya tapado) para poder leer la sesión o el documento entero.
  const docId = Number(
    db.prepare('INSERT INTO documentos (paquete_id, origen, titulo, texto) VALUES (?, ?, ?, ?)').run(paqueteId, origen, titulo, limpio).lastInsertRowid,
  )
  const ins = db.prepare('INSERT INTO trozos (documento_id, paquete_id, texto) VALUES (?, ?, ?)')
  const trozos = trocear(limpio)
  for (const t of trozos) ins.run(docId, paqueteId, `[${titulo}] ${t}`)
  return { documentoId: docId, trozos: trozos.length }
}

// Texto completo de un documento. Los guardados antes de la 1.16 no lo tienen: se arma con sus trozos (quitando
// la etiqueta [título] y lo que se repite entre un trozo y el siguiente).
export function textoDocumento(db, id) {
  const d = db.prepare('SELECT titulo, texto FROM documentos WHERE id = ?').get(id)
  if (!d) return null
  if (d.texto) return d.texto
  const etiqueta = `[${d.titulo}] `
  let todo = ''
  for (const { texto } of db.prepare('SELECT texto FROM trozos WHERE documento_id = ? ORDER BY id').all(id)) {
    const t = texto.startsWith(etiqueta) ? texto.slice(etiqueta.length) : texto
    let solape = 0
    for (let n = Math.min(200, todo.length, t.length); n > 20; n--) {
      if (todo.endsWith(t.slice(0, n))) {
        solape = n
        break
      }
    }
    todo = todo ? todo + (solape ? t.slice(solape) : '\n\n' + t) : t
  }
  return todo
}

// Un documento que esta persona puede ver (por sus paquetes), con su texto completo.
export function leerDocumento(db, usuario, id) {
  const d = db.prepare('SELECT d.id, d.titulo, d.origen, d.importado, d.paquete_id, p.nombre AS paquete FROM documentos d JOIN paquetes p ON p.id = d.paquete_id WHERE d.id = ?').get(Number(id))
  if (!d || !paquetesDe(db, usuario).some((p) => p.id === d.paquete_id)) return null
  return { ...d, texto: textoDocumento(db, d.id) }
}

// Las sesiones de Claude Code más recientes que esta persona puede ver (las sube el gancho de cada computadora o VPS).
export function sesionesRecientes(db, usuario, { proyecto = '', limite = 20 } = {}) {
  const ids = paquetesDe(db, usuario).map((p) => p.id)
  if (!ids.length) return []
  return db
    .prepare(
      `SELECT d.id, d.titulo, d.importado, p.nombre AS paquete, length(d.texto) AS largo FROM documentos d JOIN paquetes p ON p.id = d.paquete_id
       WHERE d.origen LIKE 'claude-code/%' AND d.paquete_id IN (${ids.map(() => '?').join(',')}) AND d.titulo LIKE ?
       ORDER BY d.importado DESC, d.id DESC LIMIT ?`,
    )
    .all(...ids, `%${String(proyecto).replace(/[%_]/g, '')}%`, Math.min(Math.max(Number(limite) || 20, 1), 100))
}

// Importa una ruta: .jsonl (Claude Code), conversations.json (claude.ai), .md/.txt, o una carpeta de esos.
export function importarRuta(db, paqueteId, ruta) {
  const st = fs.statSync(ruta)
  if (st.isDirectory()) {
    let total = { documentos: 0, trozos: 0 }
    for (const f of fs.readdirSync(ruta)) {
      if (/\.(jsonl|md|txt|json)$/i.test(f)) {
        const r = importarRuta(db, paqueteId, path.join(ruta, f))
        total.documentos += r.documentos
        total.trozos += r.trozos
      }
    }
    return total
  }
  const nombre = path.basename(ruta)
  if (/\.jsonl$/i.test(ruta)) {
    const r = agregarDocumento(db, paqueteId, { origen: ruta, titulo: nombre.replace(/\.jsonl$/i, ''), texto: leerJsonlClaudeCode(ruta) })
    return { documentos: 1, trozos: r.trozos }
  }
  if (/\.json$/i.test(ruta)) {
    let total = { documentos: 0, trozos: 0 }
    for (const conv of leerExportClaudeAi(ruta)) {
      const r = agregarDocumento(db, paqueteId, { origen: `${ruta}#${conv.titulo}`, titulo: conv.titulo, texto: conv.texto })
      total.documentos++
      total.trozos += r.trozos
    }
    return total
  }
  const r = agregarDocumento(db, paqueteId, { origen: ruta, titulo: nombre, texto: fs.readFileSync(ruta, 'utf8') })
  return { documentos: 1, trozos: r.trozos }
}

export function darPaquete(db, usuarioId, paqueteId) {
  db.prepare('INSERT OR IGNORE INTO permisos_paquete (usuario_id, paquete_id) VALUES (?, ?)').run(usuarioId, paqueteId)
}
export function quitarPaquete(db, usuarioId, paqueteId) {
  db.prepare('DELETE FROM permisos_paquete WHERE usuario_id = ? AND paquete_id = ?').run(usuarioId, paqueteId)
}

export function paquetesDe(db, usuario) {
  if (usuario.rol === 'admin' || usuario.rol === 'dev') return db.prepare('SELECT id, nombre, descripcion, resumen FROM paquetes ORDER BY nombre').all()
  return db
    .prepare(
      // Los suyos y los de sus puestos.
      `SELECT p.id, p.nombre, p.descripcion, p.resumen FROM paquetes p
       WHERE p.id IN (SELECT paquete_id FROM permisos_paquete WHERE usuario_id = ?)
          OR p.id IN (SELECT pp.paquete_id FROM puesto_paquetes pp JOIN puesto_miembros pm ON pm.puesto_id = pp.puesto_id WHERE pm.usuario_id = ?)
       ORDER BY p.nombre`,
    )
    .all(usuario.id, usuario.id)
}

// ---------- Búsqueda ----------
export function consultaFts(texto) {
  const palabras = String(texto)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .match(/[a-z0-9ñ]{3,}/g)
  if (!palabras) return null
  const utiles = [...new Set(palabras.filter((p) => !PARADAS.has(p)))].slice(0, 12)
  if (!utiles.length) return null
  return utiles.map((p) => `"${p}"*`).join(' OR ')
}

// Devuelve los trozos más relevantes de los paquetes permitidos, sin pasarse de `maxCaracteres`.
export function buscar(db, usuario, texto, { k = 5, maxCaracteres = 5000, paquetes = null } = {}) {
  const q = consultaFts(texto)
  if (!q) return []
  let ids = paquetesDe(db, usuario).map((p) => p.id)
  if (paquetes) ids = ids.filter((id) => paquetes.includes(id))
  if (!ids.length) return []
  const filas = db
    .prepare(
      `SELECT t.id, t.texto, t.paquete_id, bm25(trozos_fts) AS puntaje
       FROM trozos_fts JOIN trozos t ON t.id = trozos_fts.rowid
       WHERE trozos_fts MATCH ? AND t.paquete_id IN (${ids.map(() => '?').join(',')})
       ORDER BY puntaje LIMIT ?`,
    )
    .all(q, ...ids, k * 2)
  const salida = []
  let usados = 0
  for (const f of filas) {
    if (salida.length >= k) break
    const resto = maxCaracteres - usados
    if (resto < 200) break
    const t = f.texto.length > resto ? f.texto.slice(0, resto) + '…' : f.texto
    salida.push({ id: f.id, paquete: f.paquete_id, texto: t })
    usados += t.length
  }
  return salida
}

// Resumen barato de un paquete (lo hace el obrero, no la cabeza). Se guarda y se reutiliza siempre.
export async function resumirPaquete(db, paqueteId, obrero, { maxEntrada = 60000 } = {}) {
  const trozos = db.prepare('SELECT texto FROM trozos WHERE paquete_id = ? ORDER BY id').all(paqueteId)
  const texto = trozos.map((t) => t.texto).join('\n\n').slice(0, maxEntrada)
  const r = await obrero.chat({
    system:
      'Resume conocimiento de trabajo en español. Máximo 25 viñetas: decisiones vigentes, datos clave (nombres, cifras, fechas), pendientes y reglas. Sin relleno.',
    mensajes: [{ rol: 'user', texto }],
    maxTokens: 1500,
  })
  db.prepare('UPDATE paquetes SET resumen = ? WHERE id = ?').run(r.texto.trim(), paqueteId)
  return r
}

// Lista las conversaciones de Claude Code de una computadora (las más recientes primero) para elegir cuáles compartir.
export function listarSesionesClaude(base = path.join(os.homedir(), '.claude', 'projects'), max = 150) {
  const lista = []
  if (fs.existsSync(base)) {
    for (const proyecto of fs.readdirSync(base)) {
      const dir = path.join(base, proyecto)
      if (!fs.statSync(dir).isDirectory()) continue
      for (const f of fs.readdirSync(dir)) {
        if (!f.endsWith('.jsonl')) continue
        const ruta = path.join(dir, f)
        const st = fs.statSync(ruta)
        lista.push({ ruta, proyecto, fecha: st.mtime.toISOString(), kb: Math.round(st.size / 1024) })
      }
    }
  }
  lista.sort((a, b) => b.fecha.localeCompare(a.fecha))
  const r = lista.slice(0, max)
  for (const s of r) s.inicio = primerMensaje(s.ruta)
  return r
}

// Una sesión lista para importar: { origen, titulo, texto } (texto vacío si no tenía nada que valga).
export function docSesionClaude(ruta) {
  const proyecto = path.basename(path.dirname(ruta))
  return {
    origen: `claude-code/${path.basename(ruta, '.jsonl')}`,
    titulo: `${primerMensaje(ruta) || 'Sesión'} (${proyecto})`.slice(0, 200),
    texto: taparSecretos(leerJsonlClaudeCode(ruta)),
  }
}

function primerMensaje(ruta) {
  try {
    const fd = fs.openSync(ruta, 'r')
    const buf = Buffer.alloc(64 * 1024)
    const n = fs.readSync(fd, buf, 0, buf.length, 0)
    fs.closeSync(fd)
    return primerMensajeDeJsonl(buf.slice(0, n).toString('utf8'))
  } catch {
    return ''
  }
}

// El primer mensaje de la persona (para el título), sin etiquetas y con las llaves tapadas.
export function primerMensajeDeJsonl(contenido) {
  for (const linea of String(contenido).split('\n')) {
    try {
      const e = JSON.parse(linea)
      if (e.type !== 'user' || e.isMeta) continue
      const c = e.message?.content
      const t = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b.type === 'text').map((b) => b.text).join(' ') : ''
      const limpio = t.replace(/<[^>]+>[\s\S]*?<\/[^>]+>/g, '').replace(/\s+/g, ' ').trim()
      if (limpio) return taparSecretos(limpio).slice(0, 160)
    } catch {}
  }
  return ''
}

// Una sesión que llegó como texto (la manda el gancho de Claude Code de otra computadora).
// El gancho manda session_id y cwd; si faltan, se buscan en las líneas de la sesión.
export function sesionDeJsonl(contenido, { sesion = '', cwd = '' } = {}) {
  for (const linea of String(contenido).split('\n')) {
    if (sesion && cwd) break
    try {
      const e = JSON.parse(linea)
      sesion ||= typeof e.sessionId === 'string' ? e.sessionId : ''
      cwd ||= typeof e.cwd === 'string' ? e.cwd : ''
    } catch {}
  }
  const proyecto = cwd.split(/[\\/]/).filter(Boolean).pop() || 'Claude Code'
  return {
    sesion,
    cwd,
    proyecto,
    origen: `claude-code/${String(sesion).replace(/[^\w-]/g, '').slice(0, 80) || 'sin-id'}`,
    titulo: `${primerMensajeDeJsonl(contenido) || 'Sesión'} (${proyecto})`.slice(0, 200),
    texto: taparSecretos(textoDeJsonl(contenido)),
  }
}
