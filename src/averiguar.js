// Averiguar algo antes de decir «no sé» (1.47), del más barato al más caro:
//  1) lo que ya se habló en las ventanas del equipo: índice de texto en la base, sin usar ningún modelo;
//  2) internet, con el Codex del servidor (plan ya pagado, sin llaves). Corre sin terminal: no puede leer archivos de ahí.
// Las imágenes salen del mismo Codex. Cada quien ve solo lo de las ventanas a las que tiene acceso o de sus asistentes.
import fs from 'node:fs'
import path from 'node:path'
import { consultaFts, taparClaves } from './conocimiento.js'
import { registrar } from './db.js'
import { asistentesDe } from './asistentes.js'
import { tieneAccesoVentana } from './ventanas.js'
import { diaDe, inicioHoySql } from './zona.js'

export const TOPES = { imagenes: 6, imagenesEquipo: 20, web: 30 } // al día; una imagen gasta del plan como 3 a 5 preguntas
const POR_TANDA = 400
const PALABRAS = 5 // solo las menos comunes: las demás no ayudan a encontrar y hacen lenta la búsqueda
const PARECIDO = 0.55 // qué tanto de la pregunta (por palabras raras) tiene que salir en el mensaje
const RX_AVISO = /^\s*\[(buz[oó]n|labcel · relevo|labcel · respuesta)/i

const plano = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
// «péptidos» → «peptid»: basta el principio para que coincidan plurales y conjugaciones.
const raiz = (p) => (/\d/.test(p) || p.length < 5 ? p : p.length > 7 ? p.slice(0, Math.max(6, p.length - 4)) : p.replace(/(es|s|a|o)$/, ''))

// ---------- índice ----------
// Llena de lo más nuevo a lo más viejo, por tandas, para no detener el servidor con meses de conversación.
export function indexarTanda(db, n = POR_TANDA) {
  const desde = db.prepare('SELECT desde FROM ventanas_fts_avance').get()?.desde ?? null
  const filas = db.prepare("SELECT id, quien, texto FROM chat_ventanas WHERE id < ? ORDER BY id DESC LIMIT ?").all(desde ?? Number.MAX_SAFE_INTEGER, n)
  if (!filas.length) return 0
  const poner = db.prepare('INSERT INTO ventanas_fts (rowid, texto) SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM ventanas_fts WHERE rowid = ?)')
  db.exec('BEGIN')
  try {
    for (const f of filas) if (f.quien === 'persona' || f.quien === 'claude') poner.run(f.id, f.texto, f.id)
    db.prepare('INSERT INTO ventanas_fts_avance (id, desde) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET desde = excluded.desde').run(filas.at(-1).id)
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
  return filas.length
}

// Sesiones que esta persona puede leer: las ventanas a las que tiene acceso y las de sus asistentes.
export function sesionesVisibles(db, usuario) {
  const r = new Set(asistentesDe(db, usuario).map((a) => `${a.agente}\0${a.sesion}`))
  if (usuario.rol === 'admin' || usuario.rol === 'dev') {
    const ids = new Map(db.prepare('SELECT id, nombre FROM agentes_ventanas').all().map((a) => [a.nombre, a.id]))
    for (const f of db.prepare('SELECT DISTINCT agente, sesion FROM chat_ventanas').all())
      if (ids.has(f.agente) && tieneAccesoVentana(db, usuario, ids.get(f.agente), f.sesion)) r.add(`${f.agente}\0${f.sesion}`)
  }
  return r
}

// Lo que se habló en las ventanas que se parece a la pregunta. No usa ningún modelo. minimo: qué tan parecido (0 a 1).
export function buscarEnVentanas(db, usuario, texto, { k = 4, largo = 700, minimo = PARECIDO } = {}) {
  const palabras = [...new Set((consultaFts(texto) || '').match(/[a-z0-9ñ]{3,}/g) || [])].map(raiz)
  if (!palabras.length) return []
  const visibles = sesionesVisibles(db, usuario)
  if (!visibles.size) return []
  const total = db.prepare('SELECT COUNT(*) AS n FROM ventanas_fts').get().n
  if (!total) return []
  const cuantas = db.prepare('SELECT COALESCE(SUM(doc), 0) AS n FROM ventanas_vocab WHERE term >= ? AND term < ?')
  const pesos = [...new Set(palabras)]
    .map((p) => ({ p, n: cuantas.get(p, `${p}\u{10ffff}`).n }))
    .map((x) => ({ ...x, peso: Math.log(1 + total / (1 + x.n)) }))
    .sort((a, b) => b.peso - a.peso)
  const suma = pesos.reduce((s, x) => s + x.peso, 0)
  const buscables = pesos.filter((x) => x.n).slice(0, PALABRAS)
  if (!buscables.length) return []
  const filas = db
    .prepare(
      `SELECT c.agente, c.sesion, c.quien, c.texto, c.hora, c.autor FROM ventanas_fts f JOIN chat_ventanas c ON c.id = f.rowid
       WHERE ventanas_fts MATCH ? AND c.agente || char(0) || c.sesion IN (SELECT value FROM json_each(?)) ORDER BY rank LIMIT 40`,
    )
    .all(buscables.map((x) => `"${x.p}"*`).join(' OR '), JSON.stringify([...visibles]))
  const r = []
  for (const f of filas) {
    if (RX_AVISO.test(f.texto)) continue
    const t = plano(f.texto)
    const lugares = pesos.map((x) => ({ ...x, en: t.search(new RegExp(`(^|[^a-z0-9ñ])${x.p}`)) })).filter((x) => x.en >= 0)
    const parecido = lugares.reduce((s, x) => s + x.peso, 0) / suma
    if (parecido < minimo) continue
    const centro = lugares[0]?.en ?? 0
    const desde = Math.max(0, f.texto.length <= largo ? 0 : Math.min(centro - 150, f.texto.length - largo))
    r.push({
      ventana: f.sesion, agente: f.agente, quien: f.quien === 'claude' ? 'Claude' : f.autor || 'la terminal', dia: f.hora ? diaDe(Date.parse(f.hora)) : '', parecido,
      texto: `${desde ? '…' : ''}${f.texto.slice(desde, desde + largo).replace(/\s+/g, ' ').trim()}${desde + largo < f.texto.length ? '…' : ''}`,
    })
  }
  // Lo más parecido primero y, a igual parecido, lo más nuevo. El mismo texto repetido entre ventanas va una vez.
  const vistos = new Set()
  return r
    .sort((a, b) => Math.round(b.parecido * 10) - Math.round(a.parecido * 10) || b.dia.localeCompare(a.dia))
    .filter((x) => !vistos.has(x.texto.slice(0, 120)) && vistos.add(x.texto.slice(0, 120)))
    .slice(0, k)
}
export const textoHallazgos = (lista) => lista.map((x) => `- [${x.ventana}, ${x.dia}, ${x.quien}] ${x.texto}`).join('\n')

// ---------- internet e imágenes ----------
const error = (codigo, mensaje) => Object.assign(new Error(mensaje), { codigo })
const TIPOS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }

export function crearAveriguador({ db, ventanas, espacioDe, agentePreferido = () => '', topes = {} }) {
  const tope = { ...TOPES, ...topes }
  const agente = () => {
    const con = ventanas?.agentesConCodex?.() || []
    return con.includes(agentePreferido()) ? agentePreferido() : con[0] || ''
  }
  const hoy = (accion, usuarioId) =>
    db.prepare(`SELECT COUNT(*) AS n FROM bitacora WHERE accion = ? AND creado >= ? ${usuarioId ? 'AND usuario_id = ?' : ''}`).get(accion, inicioHoySql(), ...(usuarioId ? [usuarioId] : [])).n
  async function pedir(orden, ms) {
    const a = agente()
    if (!a) throw error(503, 'el servidor que lo hace no está conectado ahorita')
    const r = await ventanas.pedirAgente(a, { tipo: 'codex', ...orden }, ms)
    if (r.modo !== orden.modo) throw error(503, 'el servidor de las ventanas todavía no tiene esta función (falta que se actualice)')
    return r
  }

  return {
    disponible: () => !!agente(),
    // Contesta con lo que encontró y las ligas de donde salió.
    async web(usuario, pregunta) {
      pregunta = String(pregunta || '').trim().slice(0, 1500)
      if (!pregunta) throw error(400, 'falta qué buscar')
      if (usuario.rol !== 'dev' && hoy('busqueda_web', usuario.id) >= tope.web) throw error(429, `ya llegaste a tus ${tope.web} búsquedas de hoy`)
      registrar(db, usuario.id, 'busqueda_web', pregunta.slice(0, 200)) // se cuenta antes: dos a la vez no se pasan del tope
      const r = await pedir({ modo: 'web', prompt: pregunta }, 200000)
      return taparClaves(String(r.texto || '')).slice(0, 3500)
    },
    // Hace la imagen, la guarda en el espacio de la persona y regresa su dirección. referencias: [{ media, datos }]
    async imagen(usuario, pedido, { conversacionId = null, referencias = [] } = {}) {
      pedido = String(pedido || '').trim().slice(0, 3000)
      if (!pedido) throw error(400, 'falta qué imagen quieres')
      if (usuario.rol !== 'dev' && hoy('imagen_creada', usuario.id) >= tope.imagenes) throw error(429, `ya llegaste a tus ${tope.imagenes} imágenes de hoy (gastan mucho del plan)`)
      if (hoy('imagen_creada') >= tope.imagenesEquipo) throw error(429, `el equipo ya llegó a las ${tope.imagenesEquipo} imágenes de hoy (gastan mucho del plan)`)
      registrar(db, usuario.id, 'imagen_creada', pedido.slice(0, 200))
      const r = await pedir({ modo: 'imagen', prompt: pedido, ...(referencias.length ? { imagenes: referencias.slice(0, 2) } : {}) }, 320000)
      const ext = TIPOS[r.media]
      const buf = Buffer.from(String(r.datos || ''), 'base64')
      if (!ext || buf.length < 100) throw error(502, String(r.texto || 'no salió ninguna imagen').slice(0, 300))
      const id = Number(db.prepare("INSERT INTO adjuntos (usuario_id, conversacion_id, nombre, tipo, bytes, ruta, texto) VALUES (?, ?, ?, 'imagen', ?, '', ?)")
        .run(usuario.id, conversacionId, `imagen-creada.${ext}`, buf.length, `Imagen hecha por la IA. Se pidió: ${pedido}`).lastInsertRowid)
      const ruta = `adjuntos/${id}-imagen-creada.${ext}`
      fs.mkdirSync(path.join(espacioDe(usuario), 'adjuntos'), { recursive: true })
      fs.writeFileSync(path.join(espacioDe(usuario), ruta), buf)
      fs.writeFileSync(path.join(espacioDe(usuario), `${ruta}.txt`), `Imagen hecha por la IA. Se pidió: ${pedido}`)
      db.prepare('UPDATE adjuntos SET ruta = ? WHERE id = ?').run(ruta, id)
      return `![Imagen](/api/adjuntos/${id}/imagen)`
    },
    // La última imagen de esa plática, para «hazla azul» (o [] si no hay).
    ultimaImagen(usuario, conversacionId) {
      const a = db.prepare("SELECT ruta FROM adjuntos WHERE conversacion_id = ? AND usuario_id = ? AND nombre LIKE 'imagen-creada.%' ORDER BY id DESC LIMIT 1").get(conversacionId, usuario.id)
      return a ? this.deArchivos(usuario, [a]) : []
    },
    deArchivos(usuario, adjuntos) {
      return adjuntos.flatMap((a) => {
        const media = Object.keys(TIPOS).find((m) => new RegExp(`\\.${TIPOS[m] === 'jpg' ? 'jpe?g' : TIPOS[m]}$`, 'i').test(a.ruta))
        try {
          return media ? [{ media, datos: fs.readFileSync(path.join(espacioDe(usuario), a.ruta)).toString('base64') }] : []
        } catch {
          return []
        }
      })
    },
    // Llena el índice poco a poco al arrancar; después lo mantienen los disparadores de la base.
    iniciar(cada = 60) {
      const r = setInterval(() => {
        try {
          if (!indexarTanda(db)) clearInterval(r)
        } catch {}
      }, cada)
      r.unref?.()
      return r
    },
  }
}
