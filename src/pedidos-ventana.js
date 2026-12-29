// Pedidos de una ventana (1.42): de toda la conversación, solo lo que pidió una PERSONA, en qué va y qué se le contestó.
// Los avisos que otras ventanas dejan en el buzón se mezclan en el chat y despiertan a Claude; aquí no salen.
// No usa ningún modelo: sale del historial guardado (chat_ventanas), así que consultarlo no gasta.
import { taparSecretos } from './conocimiento.js'

export const MAX_PEDIDOS = 30
const FILA_MS = 12 * 3600e3 // un mensaje mandado que todavía no aparece en la conversación
const PARADO_MS = 2 * 60e3
export const RX_BUZON = /^\s*\[buz[oó]n\]/i
const RX_AUTOMATICO = /^\s*(\[LabCel · (relevo|página)\]|<task-notification>)/i
const RX_INTERRUMPIDO = /^\s*\[Request interrupted/i
export const RX_PROYECTO = /^\[Proyecto ([^\]·]+) · ([^\]]+)\]\s*/
const junto = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 300)

export const esPedido = (m) =>
  m.quien === 'persona' && !RX_BUZON.test(m.texto) && !RX_AUTOMATICO.test(m.texto) && !RX_INTERRUMPIDO.test(m.texto) && !/^\s*\/[a-z][\w:-]*(\s|$)/i.test(m.texto)

// filas: mensajes en orden { n, clave, quien, texto, hora, autor, fin }. Para cada pedido busca su respuesta: el mensaje
// con el que Claude terminó su turno (fin = 1); los demás son avances (fin = 2). Si no se sabe (0, conversaciones viejas):
// el último que ya no va seguido de más pasos. Si otro mensaje entra a media vuelta, se sigue buscando.
export function seguirPedidos(filas, { trabajando = false, ahora = Date.now() } = {}) {
  const pedidos = []
  const ultima = filas.at(-1)
  filas.forEach((m, i) => {
    if (!esPedido(m)) return
    let texto = null
    let final = false
    let seguro = false // Claude dijo que ahí terminó
    let pasos = 0
    let paso = ''
    let cerrado = false
    let interrumpido = false
    for (let j = i + 1; j < filas.length; j++) {
      const x = filas[j]
      if (x.quien === 'claude') {
        if (x.fin === 1) [texto, final, seguro] = [x, true, true]
        else if (!seguro) [texto, final] = [x, x.fin !== 2]
      } else if (x.quien === 'herramienta') {
        if (seguro) continue
        final = false
        pasos++
        paso = x.texto
      } else if (x.quien === 'persona') {
        if (RX_INTERRUMPIDO.test(x.texto)) interrumpido = true
        if (final || interrumpido) {
          cerrado = true
          break
        }
      }
    }
    let estado
    if (cerrado || seguro) estado = final ? 'contestado' : 'detenido'
    else if (trabajando) estado = 'trabajando'
    else if (final) estado = 'contestado'
    else estado = ahora - (Date.parse(ultima.hora) || 0) > PARADO_MS ? 'detenido' : 'trabajando'
    const pr = m.texto.match(RX_PROYECTO)
    const mensaje = texto && { n: texto.n, texto: texto.texto, hora: texto.hora }
    pedidos.push({
      n: m.n, clave: m.clave, autor: m.autor, hora: m.hora, estado, pasos,
      texto: pr ? m.texto.slice(pr[0].length) : m.texto,
      proyecto: pr ? pr[1].trim() : '',
      ...(estado === 'contestado' ? { respuesta: mensaje } : { avance: mensaje, paso: String(paso).slice(0, 200) }),
    })
  })
  return pedidos
}

// Lo mandado desde el Chat de LabCel que Claude todavía no lee (está ocupado con otra cosa).
export function enFila(enviados, filas, ahora = Date.now()) {
  const vistos = filas.filter((m) => m.quien === 'persona').map((m) => ({ t: junto(m.texto), cuando: Date.parse(m.hora) || 0 }))
  return enviados
    .filter((x) => x.cuando && ahora - x.cuando < FILA_MS && !vistos.some((v) => v.t === junto(taparSecretos(x.texto)) && v.cuando > x.cuando - 60e3))
    .map((x) => {
      const texto = taparSecretos(x.texto)
      const pr = texto.match(RX_PROYECTO)
      return { n: 0, clave: `fila:${x.cuando}`, autor: x.autor, hora: new Date(x.cuando).toISOString(), estado: 'fila', pasos: 0, texto: pr ? texto.slice(pr[0].length) : texto, proyecto: pr ? pr[1].trim() : '' }
    })
    .filter((p) => esPedido({ quien: 'persona', texto: p.texto }))
}

// Los últimos pedidos de una ventana, lo más nuevo primero.
export function pedidosDe(db, { agente, sesion, pane, solo, cuenta, enviados = [], trabajando = false, ahora = Date.now() }) {
  const donde = 'agente = ? AND sesion = ? AND (? OR pane = ?)'
  const quien = [agente, sesion, solo ? 1 : 0, pane]
  const personas = db.prepare(`SELECT id, hora, substr(texto, 1, 200) AS texto FROM chat_ventanas WHERE ${donde} AND quien = 'persona' ORDER BY hora DESC, id DESC LIMIT 2000`).all(...quien)
  const primeros = personas.filter((m) => esPedido({ quien: 'persona', texto: m.texto })).slice(0, MAX_PEDIDOS)
  const desde = primeros.at(-1)
  const filas = desde
    ? db
        .prepare(`SELECT id AS n, clave, quien, hora, autor, fin, CASE WHEN quien = 'herramienta' THEN substr(texto, 1, 200) ELSE substr(texto, 1, 20000) END AS texto FROM chat_ventanas WHERE ${donde} AND (hora, id) >= (?, ?) ORDER BY hora, id`)
        .all(...quien, desde.hora, desde.id)
        .map((m) => ({ ...m, autor: m.autor || cuenta || 'en la ventana' }))
    : []
  const listos = new Map(db.prepare('SELECT clave, por FROM pedidos_listos WHERE agente = ? AND sesion = ?').all(agente, sesion).map((x) => [x.clave, x.por]))
  return [...enFila(enviados, filas, ahora), ...seguirPedidos(filas, { trabajando, ahora })]
    .sort((a, b) => b.hora.localeCompare(a.hora) || b.n - a.n)
    .map((p) => ({ ...p, listo: listos.has(p.clave), listoPor: listos.get(p.clave) || '' }))
}

export function marcarPedido(db, { agente, sesion, clave, listo, por }) {
  clave = String(clave || '').slice(0, 100)
  if (!db.prepare("SELECT 1 FROM chat_ventanas WHERE agente = ? AND sesion = ? AND clave = ? AND quien = 'persona'").get(agente, sesion, clave)) throw Object.assign(new Error('Ese pedido ya no existe'), { codigo: 404 })
  if (listo) db.prepare('INSERT OR REPLACE INTO pedidos_listos (agente, sesion, clave, por) VALUES (?, ?, ?, ?)').run(agente, sesion, clave, por)
  else db.prepare('DELETE FROM pedidos_listos WHERE agente = ? AND sesion = ? AND clave = ?').run(agente, sesion, clave)
}

// Las carpetas que se conocen de ese servidor (también las de ventanas ya cerradas), para pedir algo «de» una de ellas
// desde una sola ventana.
export function proyectosDe(db, agente, abiertas = []) {
  const rutas = new Set(abiertas)
  for (const t of ['consumo_carpetas', 'fichas_ventanas', 'memorias', 'tableros', 'paginas', 'repos_ventanas'])
    for (const f of db.prepare(`SELECT DISTINCT carpeta FROM ${t} WHERE agente = ?`).all(agente)) rutas.add(f.carpeta)
  return [...rutas]
    .filter((r) => /^\/.+\/.+\/./.test(r) && !/[\]\n]/.test(r)) // ni la raíz ni la carpeta personal
    .map((ruta) => ({ nombre: ruta.split('/').pop().replace(/·/g, '-'), ruta }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es') || a.ruta.localeCompare(b.ruta))
    .slice(0, 300)
}
