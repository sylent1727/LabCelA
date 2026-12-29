import crypto from 'node:crypto'
// Llamadas del equipo (1.34): video con cámara entre varias personas dentro de LabCel, con transcripción y la IA.
// El video y el audio van DIRECTO entre las computadoras (WebRTC, cada quien con cada quien); el servidor solo
// pasa las «señales» para conectarse (eventos en vivo por SSE) y guarda la transcripción, la guía y el resumen.
// Cada persona transcribe SOLO su micrófono (así se sabe quién dijo qué) con el oyente de voz del servidor.
import { registrar } from './db.js'
import { taparSecretos } from './conocimiento.js'
import { costoUsd } from './llm.js'
import { fechaHora, leerJson } from './orquestador.js'
import { crearCorrector, leerPalabras } from './nombres.js'

export const MAX_PARTICIPANTES = 8 // todos con todos: más allá de ~8 la red de cada computadora no alcanza
export const HORAS_ACTIVA = 12 // una llamada sin terminar deja de salir como «en curso» después de esto (si está vacía)
export const LATIDO_MS = 20000
// Sin eventos en vivo (un proxy que los retiene), la página pregunta cada momento: cada pregunta espera hasta
// SONDEO_ESPERA_MS a que haya algo, y sin preguntas en SONDEO_SUELTA_MS se da por salida.
export const SONDEO_ESPERA_MS = 20000
export const SONDEO_SUELTA_MS = 45000
// Relleno al abrir los eventos: algunos proxys juntan los primeros bytes antes de mandar algo.
const RELLENO_SSE = `: ${' '.repeat(2048)}\n\n`
export const MAX_SENAL = 64 * 1024
export const MAX_LINEA = 2000
export const MAX_CONTEXTO = 60000
// Servidores para encontrarse a través de los routers. Sin TURN, dos redes muy cerradas pueden no conectarse.
export const ICE_DE_FABRICA = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }]

export const SYSTEM_GUIA =
  'Eres el asistente de reuniones de LabCel. Con el OBJETIVO de una llamada y lo que se ha dicho (TRANSCRIPCIÓN, puede estar vacía) armas o actualizas la GUÍA: los puntos que hay que tratar, en orden, cortos y concretos (máximo 8). ' +
  'Marca hecho: true solo si la transcripción muestra que ese punto ya se trató. En "siguiente" di en una frase qué conviene tratar ahora o qué falta decidir. ' +
  'Si ya había una GUÍA, conserva sus puntos (puedes agregar alguno que salió en la plática). ' +
  'Saca también de la transcripción los PENDIENTES que alguien quedó de hacer (quién y qué) y POR VER: preguntas sin contestar, dudas o temas que quedaron abiertos. No inventes: si no hay, listas vacías. ' +
  'Devuelve SOLO JSON: {"puntos":[{"texto":"...","hecho":false}],"siguiente":"...","pendientes":[{"quien":"nombre o vacío","texto":"..."}],"por_ver":["..."]}'
export const SYSTEM_RESUMEN =
  'Eres el asistente de reuniones de LabCel. Con la TRANSCRIPCIÓN de una llamada (cada línea dice quién habló) escribe la minuta en español sencillo. ' +
  'No inventes nada que no esté en la transcripción. Devuelve SOLO JSON: {"resumen":"3 a 6 frases","decisiones":["..."],"pendientes":[{"quien":"nombre o vacío","texto":"..."}]}'
export const SYSTEM_PREGUNTA_LLAMADA =
  'Eres el asistente de reuniones de LabCel. Contestas preguntas sobre una llamada usando SOLO su OBJETIVO, GUÍA y TRANSCRIPCIÓN (cada línea dice quién habló). ' +
  'Si la respuesta no está ahí, dilo. Responde corto y en español sencillo.'

// La IA dentro de la llamada (1.34): contesta cuando le hablan, cuando alguien dice «no sé» a una pregunta, o cuando
// una pregunta se queda sin respuesta. Lo que contesta se lee en voz alta en cada computadora.
export const NOMBRE_IA = 'LabCel IA'
export const SILENCIO_PREGUNTA_MS = 15000
export const SYSTEM_IA_EN_LLAMADA =
  'Eres LabCel IA y estás DENTRO de una llamada del equipo de LabCel: lo que contestes se lee en voz alta a todos. Contesta la PREGUNTA del final. ' +
  'Usa lo que se ha dicho (TRANSCRIPCIÓN, OBJETIVO, GUÍA) y tu conocimiento general. Si es algo interno del equipo que no está en la transcripción, dilo en una frase y sugiere quién o dónde averiguarlo. ' +
  'Responde en 1 a 3 frases cortas, en español sencillo, sin listas, viñetas ni símbolos (se va a leer en voz alta).'
// Palabras completas con acentos (\b de JavaScript no cuenta «é» como letra).
const palabras = (p) => new RegExp(`(?<![\\p{L}\\d])(${p})(?![\\p{L}\\d])`, 'iu')
const RX_PARA_IA = palabras('labcel|la ia|inteligencia artificial|asistente')
const RX_PIDE = new RegExp(`\\?|^¿|${palabras('dime|dinos|expl[ií]ca(nos|me)?|ay[uú]da(nos|me)|calcula|busca|recomi[eé]nda(nos|me)?|sabes|qu[eé] opinas|resume').source}`, 'iu')
const RX_NADIE_SABE = palabras('no s[eé]|ni idea|qui[eé]n sabe|no tengo idea|no me acuerdo|no estoy segur[oa]')
const RX_PREGUNTA = new RegExp(`\\?\\s*$|^¿|^(qu[eé]|c[oó]mo|cu[aá]ndo|cu[aá]nt[oa]s?|cu[aá]l(es)?|d[oó]nde|qui[eé]n(es)?|por qu[eé]|alguien sabe)(?![\\p{L}\\d])`, 'iu')
// directa = le hablan a la IA; nadie_sabe = respuesta tipo «no sé»; pregunta = esperar a ver si alguien contesta.
export function motivoIa(texto) {
  const t = String(texto || '').trim()
  if (!t) return null
  if (RX_PARA_IA.test(t) && RX_PIDE.test(t)) return 'directa'
  if (RX_NADIE_SABE.test(t) && t.split(/\s+/).length <= 12) return 'nadie_sabe'
  if (RX_PREGUNTA.test(t) && t.split(/\s+/).length >= 4) return 'pregunta'
  return null
}

const error = (codigo, mensaje) => Object.assign(new Error(mensaje), { codigo })
// WAV de public/voz.js (PCM 16 bits, mono, 16 kHz) → muestras; null si es otra cosa.
export function muestrasDeWav(buf) {
  if (buf.length <= 44 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.readUInt16LE(20) !== 1 || buf.readUInt16LE(22) !== 1 || buf.readUInt32LE(24) !== 16000 || buf.readUInt16LE(34) !== 16) return null
  const r = new Float32Array(Math.floor((buf.length - 44) / 2))
  for (let i = 0; i < r.length; i++) r[i] = buf.readInt16LE(44 + i * 2) / 32768
  return r
}
const MAX_PALABRAS = 6000
const esAdmin = (u) => ['admin', 'dev'].includes(u?.rol)
// Hora local del servidor (la base guarda UTC) para la transcripción que lee la IA.
const horaLocal = (t) => { const d = new Date(`${String(t).replace(' ', 'T')}Z`); return isNaN(d) ? String(t).slice(11, 16) : d.toTimeString().slice(0, 5) }
const leer = (t, d) => { try { return JSON.parse(t) } catch { return d } }

// Clave temporal de TURN (la «REST API» de coturn con use-auth-secret): usuario = «vence:id», clave = HMAC-SHA1 del
// usuario con el secreto, en base64. Vence en HORAS_TURN; el secreto nunca sale del servidor.
export const HORAS_TURN = 12
export function claveTurn(secreto, usuarioId, ahoraMs = Date.now(), horas = HORAS_TURN) {
  const username = `${Math.floor(ahoraMs / 1000) + horas * 3600}:${usuarioId}`
  return { username, credential: crypto.createHmac('sha1', secreto).update(username).digest('base64') }
}

// Enlace para entrar sin cuenta ni app (1.37): quien lo abre escribe su nombre y entra desde el navegador del teléfono o
// de la PC. Solo ve y oye ESA llamada: ni transcripción, ni guía, ni nada más de LabCel. Id negativo = invitado de fuera.
export const HORAS_ENLACE = 24
export const HORAS_TURN_INVITADO = 4
export const MAX_INVITADOS_MEMORIA = 60
export const VUELVE_MS = 60 * 1000 // quien recarga la página sigue en su grupo de audio combinado; quien se fue, no
export const SUENA_MS = 45 * 1000 // lo que suena una llamada antes de darse por no contestada
const RX_VEZ = /^[\w-]{8,40}$/ // la marca de una página en la llamada (public/aguante.js)
export const SOLOS_MS = 2 * 60 * 1000 // sin nadie del equipo adentro, los de fuera salen (si no, la llamada nunca acaba)
const RX_ENLACE = /^[A-Za-z0-9_-]{20,80}$/
const sha256 = (t) => crypto.createHash('sha256').update(String(t)).digest('hex')
export function paraInvitado(ev) {
  if (ev.tipo === 'hola') return { tipo: 'hola', yo: ev.yo, otros: ev.otros, sigue: ev.sigue, ice: ev.ice, lugares: ev.lugares, llamada: { titulo: ev.llamada.titulo, transcribir: ev.llamada.transcribir } }
  if (ev.tipo === 'texto') return ev.linea.usuario_id === 0 ? { tipo: 'ia', texto: ev.linea.texto } : null // lo que contesta la IA lo oyen todos
  return ['entro', 'salio', 'senal', 'estado', 'lugares', 'transcribir', 'fin', 'reemplazada', 'sin_equipo'].includes(ev.tipo) ? ev : null
}

export function crearLlamadas({ db, obrero = null, voz = null, oido = null, precios = {}, ice = null, turn = () => null, ahora = () => Date.now(), silencioMs, solosMs = SOLOS_MS, cifrar = null, descifrar = null }) {
  // STUN (encontrarse a través del router) + el relevo TURN si está configurado (pasa el video cuando la red no deja
  // conectarse directo: oficinas, datos del celular, routers sin «hairpin»).
  const iceDe = (u) => {
    const lista = [...(ice || ICE_DE_FABRICA)]
    let t = null
    try { t = turn() } catch {}
    if (t) lista.push({ urls: t.urls, ...claveTurn(t.secreto, u.id, ahora(), u.invitado ? HORAS_TURN_INVITADO : HORAS_TURN) })
    return lista
  }
  silencioMs = silencioMs || SILENCIO_PREGUNTA_MS
  const salas = new Map() // id → Map(usuarioId → { enviar, cerrar, nombre, estado })
  const sondeos = new Map() // clave → { llamada, usuario, con } (personas conectadas preguntando cada momento)
  const finales = new Map() // clave de un sondeo cerrado → últimos eventos (p. ej. «reemplazada»)
  const esperas = new Map() // id de llamada → temporizador de una pregunta sin contestar
  const enlaces = new Map() // id de llamada → enlace (en claro solo en memoria, para poder copiarlo otra vez)
  const deFuera = new Map() // id negativo → { id, nombre, invitado: id de llamada, llave }
  const timbres = new Map() // «llamada:usuario» → cuándo empezó a sonarle (en memoria: reiniciar el servidor no vuelve a llamar)
  const solos = new Map() // id de llamada → temporizador: quedaron solo invitados de fuera
  const grupos = new Map() // id de llamada → [{ bocina, personas, fuera: Map(id → cuándo salió) }] (audio combinado, 1.38)
  // 1.50: la llamada aguanta que el servidor se reinicie (public/aguante.js). Marcas de las páginas que ya entraron desde que
  // arrancó: si una de esas se cae, a los demás se les avisó que salió y se vuelve a llamar; si no, nadie colgó nada.
  const vistos = new Map() // id de llamada → Set de marcas
  db.exec('DELETE FROM llamada_fuera WHERE llamada_id NOT IN (SELECT id FROM llamadas WHERE terminada IS NULL)')
  for (const g of db.prepare('SELECT * FROM llamada_fuera').all()) deFuera.set(g.id, { id: g.id, nombre: g.nombre, invitado: g.llamada_id, llave: g.llave })
  let ultimoDeFuera = Math.min(0, ...deFuera.keys())
  const olvidarDeFuera = (id) => { deFuera.delete(id); db.prepare('DELETE FROM llamada_fuera WHERE id = ?').run(id) }
  const guardarGrupos = (id) => db.prepare('UPDATE llamadas SET grupos = ? WHERE id = ?').run(grupos.has(id) ? JSON.stringify(grupos.get(id).map(({ bocina, personas }) => ({ bocina, personas }))) : '', id)
  const vaciarSala = (id) => { salas.delete(id); vistos.delete(id); if (grupos.delete(id)) guardarGrupos(id) }
  const pensando = new Set() // llamadas donde la IA ya está contestando (una a la vez)

  // Nombres del equipo, de los perfiles de los bots y las palabras que escribieron en Llamadas (1.48).
  let corrector = null
  let correctorEn = 0
  const textoPalabras = () => db.prepare('SELECT texto FROM llamada_palabras WHERE id = 1').get()?.texto || ''
  function corregir(texto) {
    if (!corrector || ahora() - correctorEn > 60e3) {
      const deBots = db.prepare('SELECT reporte FROM bots_pcs').all().flatMap((p) => { try { return (JSON.parse(p.reporte).cuentas || []).map((c) => c.nombre) } catch { return [] } })
      const sueltas = [...db.prepare('SELECT nombre FROM usuarios').all().map((x) => x.nombre), ...deBots]
        .flatMap((x) => String(x || '').split(/[^\p{L}]+/u)).filter((x) => x.length > 2).map((x) => x[0].toUpperCase() + x.slice(1))
      corrector = crearCorrector({ nombres: [...new Set(sueltas)], palabras: leerPalabras(textoPalabras()) })
      correctorEn = ahora()
    }
    return corrector(texto)
  }

  const fila = (id) => db.prepare('SELECT * FROM llamadas WHERE id = ?').get(Number(id))
  const invitados = (id) => db.prepare('SELECT i.usuario_id AS id, u.nombre, i.entro FROM llamada_invitados i JOIN usuarios u ON u.id = i.usuario_id WHERE i.llamada_id = ? ORDER BY u.nombre').all(id)
  const esInvitado = (id, uid) => !!db.prepare('SELECT 1 FROM llamada_invitados WHERE llamada_id = ? AND usuario_id = ?').get(id, uid)
  const conectados = (id) => salas.get(Number(id)) || new Map()

  function exigir(u, id, { entrar = false } = {}) {
    const l = fila(id)
    if (!l) throw error(404, 'Esa llamada no existe')
    if (u.invitado) { // solo llega aquí por las rutas /api/invitado, ya revisado su enlace y su llave
      if (u.invitado === l.id && entrar) return l
      throw error(403, 'No estás invitado a esta llamada')
    }
    if (!(l.creador_id === u.id || esInvitado(l.id, u.id) || (!entrar && esAdmin(u)))) throw error(403, 'No estás invitado a esta llamada')
    return l
  }

  function emitir(id, ev, { salvo = null, solo = null } = {}) {
    for (const [uid, c] of conectados(id)) {
      if (uid === salvo || (solo !== null && uid !== solo)) continue
      try { c.enviar(ev) } catch {}
    }
  }

  // «Te están llamando» (1.53): suena una vez al empezar la llamada, al invitar a alguien ya adentro o al llamarle otra vez.
  const llamarA = (id, ids) => { for (const x of ids) if (!conectados(id).has(x)) timbres.set(`${id}:${x}`, ahora()) }
  const suena = (id, uid) => { const t = timbres.get(`${id}:${uid}`); return t && ahora() - t < SUENA_MS ? t : 0 }
  const callar = (id) => { for (const k of timbres.keys()) if (k.startsWith(`${id}:`)) timbres.delete(k) }

  // Audio combinado (1.38, public/mismo-lugar.js): quiénes están en el mismo cuarto y por qué computadora se oye.
  // Solo cuentan los que siguen adentro; con menos de dos no hay nada que combinar.
  function lugares(id) {
    const sala = conectados(id)
    return (grupos.get(Number(id)) || []).map((g) => {
      const personas = g.personas.filter((x) => sala.has(x))
      return { bocina: personas.includes(g.bocina) ? g.bocina : personas[0], personas }
    }).filter((g) => g.personas.length > 1)
  }
  function sacarDeGrupo(id, uid) {
    const lista = (grupos.get(id) || []).map((g) => ({ ...g, personas: g.personas.filter((x) => x !== uid) })).filter((g) => g.personas.length > 1)
    if (lista.length) grupos.set(id, lista)
    else grupos.delete(id)
    guardarGrupos(id)
  }
  const avisarLugares = (id) => emitir(id, { tipo: 'lugares', lugares: lugares(id) })
  // Misma salida a internet = quizá el mismo cuarto: se pregunta, nunca se junta solo. La dirección no sale de aquí.
  function avisarCerca(id, uid) {
    const sala = conectados(id)
    const red = sala.get(uid)?.red
    if (!red) return
    const juntas = lugares(id)
    const cerca = [...sala].filter(([x, c]) => x !== uid && c.red === red).map(([x, c]) => ({ id: x, nombre: c.nombre }))
    if (!cerca.length || juntas.some((g) => g.personas.includes(uid))) return
    if (uid > 0) return emitir(id, { tipo: 'cerca', personas: cerca }, { solo: uid })
    const quien = cerca.find((c) => c.id > 0) // quien entró con enlace no junta a nadie: se le pregunta a alguien del equipo
    if (quien) emitir(id, { tipo: 'cerca', personas: [{ id: uid, nombre: sala.get(uid).nombre }] }, { solo: quien.id })
  }

  function revisarCupo(llamadaId, usuarioId) {
    const sala = conectados(llamadaId)
    if (!sala.has(usuarioId) && sala.size >= MAX_PARTICIPANTES) throw error(409, `La llamada ya tiene ${MAX_PARTICIPANTES} personas`)
  }

  // Lo común de entrar (eventos en vivo o sondeo): reemplaza la conexión anterior de la persona, manda «hola» con
  // quiénes están y avisa a los demás.
  // «vez» = la marca de su página; «sigue» = ya estaba adentro y se reconectó.
  function entrarSala(u, l, { enviar, cerrar, red = '', vez = '', sigue = false }) {
    vez = RX_VEZ.test(vez) ? vez : ''
    const sala = salas.get(l.id) || new Map()
    // Primera persona desde que arrancó el servidor: quiénes compartían bocina antes de reiniciarse.
    if (!sala.size && l.grupos && !grupos.has(l.id)) grupos.set(l.id, leer(l.grupos, []).map((g) => ({ ...g, fuera: new Map(g.personas.map((x) => [x, ahora()])) })))
    const ya = vistos.get(l.id) || new Set()
    vistos.set(l.id, ya)
    sigue = !!(sigue && vez && !ya.has(vez))
    if (vez) ya.add(vez)
    salas.set(l.id, sala)
    const previa = sala.get(u.id)
    if (previa) {
      sala.delete(u.id)
      try { previa.cerrar({ tipo: 'reemplazada' }) } catch {}
      emitir(l.id, { tipo: 'salio', id: u.id })
    }
    const yo = { enviar: u.invitado ? (ev) => { const x = paraInvitado(ev); if (x) enviar(x) } : enviar, cerrar, red, vez, nombre: u.nombre, estado: { camara: true, micro: true, pantalla: false, sinDecir: true } }
    timbres.delete(`${l.id}:${u.id}`)
    // El primero que entra a una llamada nueva hace sonar a los invitados; quien regresa (recargó, reinicio) no.
    if (!sala.size && !sigue && !u.invitado && !previa && !timbres.has(`${l.id}:`) && !db.prepare('SELECT 1 FROM llamada_invitados WHERE llamada_id = ? AND entro IS NOT NULL').get(l.id)) {
      timbres.set(`${l.id}:`, ahora()) // ya sonó
      llamarA(l.id, invitados(l.id).map((x) => x.id).filter((x) => x !== u.id))
    }
    const otros = [...sala].map(([oid, c]) => ({ id: oid, nombre: c.nombre, estado: c.estado, vez: c.vez }))
    sala.set(u.id, yo)
    const grupo = (grupos.get(l.id) || []).find((g) => g.personas.includes(u.id))
    if (grupo?.fuera.has(u.id)) {
      if (ahora() - grupo.fuera.get(u.id) > VUELVE_MS) sacarDeGrupo(l.id, u.id)
      else grupo.fuera.delete(u.id)
    }
    if (l.creador_id !== u.id) db.prepare("UPDATE llamada_invitados SET entro = COALESCE(entro, datetime('now')) WHERE llamada_id = ? AND usuario_id = ?").run(l.id, u.id)
    yo.enviar({ tipo: 'hola', yo: u.id, otros, sigue, llamada: publica(fila(l.id)), ice: iceDe(u), lugares: lugares(l.id) })
    emitir(l.id, { tipo: 'entro', id: u.id, nombre: u.nombre, estado: yo.estado, vez }, { salvo: u.id })
    if (grupo) avisarLugares(l.id)
    avisarCerca(l.id, u.id)
    registrar(db, u.invitado ? null : u.id, 'llamada_entro', u.invitado ? `${l.id}: ${u.nombre}, con el enlace` : String(l.id))
    revisarSolos(l.id)
    return yo
  }

  function salirSala(llamadaId, usuarioId, yo) {
    const sala = salas.get(Number(llamadaId))
    if (!sala || sala.get(usuarioId) !== yo) return // ya la reemplazó otra conexión
    sala.delete(usuarioId)
    try { yo.cerrar(null) } catch {}
    if (!sala.size) vaciarSala(Number(llamadaId))
    emitir(llamadaId, { tipo: 'salio', id: usuarioId })
    const grupo = (grupos.get(Number(llamadaId)) || []).find((g) => g.personas.includes(usuarioId))
    if (grupo) { grupo.fuera.set(usuarioId, ahora()); avisarLugares(llamadaId) }
    revisarSolos(Number(llamadaId))
  }

  const hayEquipo = (id) => [...conectados(id).keys()].some((x) => x > 0)
  // Si solo quedaron invitados de fuera, se espera un poco (alguien del equipo pudo recargar) y se les saca.
  function revisarSolos(id) {
    clearTimeout(solos.get(id))
    solos.delete(id)
    if (!conectados(id).size || hayEquipo(id)) return
    const t = setTimeout(() => { solos.delete(id); if (!hayEquipo(id)) sacarDeFuera(id, { tipo: 'sin_equipo' }) }, solosMs)
    t.unref?.()
    solos.set(id, t)
  }

  function sacarDeFuera(id, ev) {
    const habia = lugares(id).length
    for (const [uid, c] of [...conectados(id)]) {
      if (uid > 0) continue
      const sala = salas.get(id)
      sala.delete(uid)
      if (!sala.size) { salas.delete(id); vistos.delete(id) }
      try { c.cerrar(ev) } catch {}
      sacarDeGrupo(id, uid)
      emitir(id, { tipo: 'salio', id: uid })
    }
    if (habia) avisarLugares(id)
  }

  function quitarEnlaceDe(id, ev) {
    db.prepare("UPDATE llamadas SET enlace_hash = '', enlace_cifrado = '', enlace_vence = NULL WHERE id = ?").run(id)
    enlaces.delete(id)
    sacarDeFuera(id, ev)
    for (const [k, g] of deFuera) if (g.invitado === id) olvidarDeFuera(k)
  }

  function llamadaDeEnlace(enlace) {
    const no = error(404, 'Este enlace ya no sirve: la llamada terminó o lo quitaron. Pide uno nuevo.')
    if (!RX_ENLACE.test(String(enlace || ''))) throw no
    const l = db.prepare("SELECT * FROM llamadas WHERE enlace_hash = ? AND enlace_hash <> '' AND terminada IS NULL").get(sha256(enlace))
    if (!l || !(Date.parse(l.enlace_vence) > ahora())) throw no
    return l
  }

  function invitadoDe(enlace, id, llave) {
    const l = llamadaDeEnlace(enlace)
    const g = deFuera.get(Number(id))
    // 410 = la página vuelve a entrar sola con el mismo nombre (p. ej. si el servidor se reinició).
    if (!g || g.invitado !== l.id || g.llave !== sha256(llave)) throw error(410, 'Tu entrada ya no está; entra de nuevo')
    return g
  }

  const publica = (l) => ({
    id: l.id,
    titulo: l.titulo,
    objetivo: l.objetivo,
    creador_id: l.creador_id,
    creador: db.prepare('SELECT nombre FROM usuarios WHERE id = ?').get(l.creador_id)?.nombre || '',
    creada: l.creada,
    terminada: l.terminada,
    transcribir: !!l.transcribir,
    ia: !!l.ia,
    guia: leer(l.guia, null),
    resumen: leer(l.resumen, null),
    invitados: invitados(l.id),
    conectados: [...conectados(l.id)].map(([id, c]) => ({ id, nombre: c.nombre, estado: c.estado })),
  })

  const activa = (l) => !l.terminada && (conectados(l.id).size > 0 || ahora() - Date.parse(`${l.creada.replace(' ', 'T')}Z`) < HORAS_ACTIVA * 3600e3)

  function lineas(id, desde = 0) {
    return db.prepare('SELECT id, usuario_id, nombre, texto, creado FROM llamada_textos WHERE llamada_id = ? AND id > ? ORDER BY id').all(id, desde)
  }

  function textoDeLlamada(l) {
    let t = lineas(l.id).map((x) => `[${horaLocal(x.creado)}] ${x.nombre}: ${x.texto}`).join('\n')
    if (t.length > MAX_CONTEXTO) t = '…\n' + t.slice(-MAX_CONTEXTO)
    const g = leer(l.guia, null)
    return [
      `LLAMADA: ${l.titulo}`,
      `OBJETIVO: ${l.objetivo || '(sin objetivo escrito)'}`,
      g?.puntos?.length ? `GUÍA:\n${g.puntos.map((p) => `- [${p.hecho ? 'x' : ' '}] ${p.texto}`).join('\n')}` : '',
      `TRANSCRIPCIÓN:\n${t || '(todavía no hay nada transcrito)'}`,
    ].filter(Boolean).join('\n\n')
  }

  async function preguntarModelo(u, system, texto, papel) {
    if (!obrero) throw error(503, 'La IA no está disponible en este servidor')
    const r = await obrero.chat({ system, mensajes: [{ rol: 'user', texto }], maxTokens: 1500 })
    if (r.uso) {
      const usd = typeof r.usd === 'number' ? r.usd : costoUsd(r.modelo, r.uso, precios)
      db.prepare(
        `INSERT INTO consumo (usuario_id, conversacion_id, papel, modelo, entrada, salida, cache_lectura, cache_escritura, usd) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(u.id, papel, r.modelo || '', r.uso.entrada || 0, r.uso.salida || 0, r.uso.cache_lectura || 0, r.uso.cache_escritura || 0, usd)
    }
    return r.texto || ''
  }

  async function contestarIa(u, l, pregunta) {
    if (pensando.has(l.id)) return null
    pensando.add(l.id)
    emitir(l.id, { tipo: 'ia_pensando', activo: true })
    try {
      const fresca = fila(l.id)
      const respuesta = taparSecretos(String(await preguntarModelo(u, SYSTEM_IA_EN_LLAMADA, `${textoDeLlamada(fresca)}\n\n${fechaHora()}\n\nPREGUNTA (de ${pregunta.nombre}): ${pregunta.texto}`, 'llamada')).replace(/\s+/g, ' ').trim().slice(0, MAX_LINEA))
      if (!respuesta) return null
      const n = Number(db.prepare('INSERT INTO llamada_textos (llamada_id, usuario_id, nombre, texto) VALUES (?, 0, ?, ?)').run(l.id, NOMBRE_IA, respuesta).lastInsertRowid)
      const linea = db.prepare('SELECT id, usuario_id, nombre, texto, creado FROM llamada_textos WHERE id = ?').get(n)
      emitir(l.id, { tipo: 'texto', linea })
      return linea
    } catch (e) {
      emitir(l.id, { tipo: 'nota', texto: `La IA no pudo contestar: ${e.message}` })
      return null
    } finally {
      pensando.delete(l.id)
      emitir(l.id, { tipo: 'ia_pensando', activo: false })
    }
  }

  // Después de cada línea dicha con la IA encendida: ¿le toca contestar?
  function revisarIa(u, l, linea) {
    clearTimeout(esperas.get(l.id))
    esperas.delete(l.id)
    if (!l.ia || linea.usuario_id === 0) return
    const motivo = motivoIa(linea.texto)
    if (motivo === 'directa') return void contestarIa(u, l, linea)
    if (motivo === 'nadie_sabe') {
      const previa = db.prepare(
        `SELECT id, usuario_id, nombre, texto, creado FROM llamada_textos WHERE llamada_id = ? AND id < ? AND usuario_id <> 0 AND creado >= datetime('now', '-3 minutes') ORDER BY id DESC LIMIT 4`,
      ).all(l.id, linea.id).find((x) => motivoIa(x.texto) === 'pregunta' || motivoIa(x.texto) === 'directa')
      if (previa) return void contestarIa(u, l, previa)
    }
    if (motivo === 'pregunta') {
      esperas.set(l.id, setTimeout(() => {
        esperas.delete(l.id)
        const fresca = fila(l.id)
        if (fresca?.ia && !fresca.terminada) contestarIa(u, fresca, linea)
      }, silencioMs))
    }
  }

  const api = {
    salas,
    esperas,
    // Para /api/servidor/ocupado: con gente en una llamada el servidor no se reinicia para actualizarse.
    enCurso: () => [...salas.values()].reduce((s, m) => s + (m.size > 0 ? 1 : 0), 0),
    // Las que sí se cortarían si el servidor se reinicia: alguien trae una pantalla de antes de la 1.50, o la IA está contestando.
    seCortarian: () => [...salas].reduce((s, [id, m]) => s + (m.size > 0 && (pensando.has(id) || [...m.values()].some((c) => !c.vez)) ? 1 : 0), 0),

    // El enlace de una llamada: el mismo para todos los de adentro mientras no lo quiten.
    enlace(u, id) {
      const l = exigir(u, id, { entrar: true })
      if (l.terminada) throw error(409, 'La llamada ya terminó')
      let enlace = enlaces.get(l.id)
      if (!enlace && l.enlace_cifrado && descifrar) { try { enlace = descifrar(l.enlace_cifrado); enlaces.set(l.id, enlace) } catch {} }
      const sirve = enlace && l.enlace_hash === sha256(enlace) && Date.parse(l.enlace_vence) > ahora()
      if (!sirve) {
        enlace = crypto.randomBytes(24).toString('base64url')
        const vence = new Date(ahora() + HORAS_ENLACE * 3600e3).toISOString()
        db.prepare('UPDATE llamadas SET enlace_hash = ?, enlace_cifrado = ?, enlace_vence = ? WHERE id = ?').run(sha256(enlace), cifrar ? cifrar(enlace) : '', vence, l.id)
        enlaces.set(l.id, enlace)
        registrar(db, u.id, 'llamada_enlace', String(l.id))
      }
      return { enlace, vence: fila(l.id).enlace_vence }
    },

    quitarEnlace(u, id) {
      const l = exigir(u, id, { entrar: true })
      quitarEnlaceDe(l.id, { tipo: 'fin', por: u.nombre })
      registrar(db, u.id, 'llamada_enlace_quitado', String(l.id))
      return { ok: true }
    },

    // ---------- lo único que puede hacer quien entra con el enlace ----------
    invitado: {
      info(enlace) {
        const l = llamadaDeEnlace(enlace)
        return { titulo: l.titulo, de: publica(l).creador, adentro: conectados(l.id).size, abierta: hayEquipo(l.id), transcribir: !!l.transcribir }
      },
      entrar(enlace, nombre) {
        const l = llamadaDeEnlace(enlace)
        nombre = String(nombre || '').replace(/[\p{C}<>]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 40)
        if (!nombre) throw error(400, 'Escribe tu nombre')
        if (!hayEquipo(l.id)) throw error(425, 'Todavía no entra nadie del equipo')
        revisarCupo(l.id, null)
        // Entradas viejas que ya no están en la llamada: se olvidan (y nadie llena la memoria con un enlace).
        const suyas = [...deFuera.values()].filter((g) => g.invitado === l.id)
        for (const g of suyas) if (suyas.length >= MAX_INVITADOS_MEMORIA && !conectados(l.id).has(g.id)) olvidarDeFuera(g.id)
        const llave = crypto.randomBytes(18).toString('base64url')
        const g = { id: --ultimoDeFuera, nombre: `${nombre} (invitado)`, invitado: l.id, llave: sha256(llave) }
        deFuera.set(g.id, g)
        db.prepare('INSERT INTO llamada_fuera (id, llamada_id, nombre, llave) VALUES (?, ?, ?, ?)').run(g.id, l.id, g.nombre, g.llave)
        return { id: g.id, llave, nombre }
      },
      sondeo(enlace, id, llave, clave, res, red, pagina) {
        const g = invitadoDe(enlace, id, llave)
        if (!clave && !hayEquipo(g.invitado)) throw error(425, 'Todavía no entra nadie del equipo')
        return api.sondeo(g, g.invitado, clave, res, red, pagina)
      },
      senal(enlace, id, llave, cuerpo) { const g = invitadoDe(enlace, id, llave); return api.senal(g, g.invitado, cuerpo) },
      estado(enlace, id, llave, cuerpo) { const g = invitadoDe(enlace, id, llave); return api.estado(g, g.invitado, cuerpo) },
      separar(enlace, id, llave) { const g = invitadoDe(enlace, id, llave); return api.separar(g, g.invitado) },
      soltar(enlace, id, llave, clave) { const g = invitadoDe(enlace, id, llave); return api.soltar(g, clave) },
    },

    personas: () => db.prepare('SELECT id, nombre, rol FROM usuarios ORDER BY nombre').all(),

    crear(u, { titulo, objetivo, invitados: ids } = {}) {
      titulo = String(titulo || '').trim().slice(0, 120) || `Llamada de ${u.nombre}`
      objetivo = taparSecretos(String(objetivo || '').trim().slice(0, 2000))
      const lista = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter((x) => x && x !== u.id))]
      if (lista.length + 1 > MAX_PARTICIPANTES) throw error(400, `Máximo ${MAX_PARTICIPANTES} personas por llamada`)
      const id = Number(db.prepare('INSERT INTO llamadas (titulo, objetivo, creador_id) VALUES (?, ?, ?)').run(titulo, objetivo, u.id).lastInsertRowid)
      const poner = db.prepare('INSERT OR IGNORE INTO llamada_invitados (llamada_id, usuario_id) SELECT ?, id FROM usuarios WHERE id = ?')
      for (const x of lista) poner.run(id, x)
      registrar(db, u.id, 'llamada_nueva', `${id}: ${titulo}`)
      return publica(fila(id))
    },

    invitar(u, id, ids) {
      const l = exigir(u, id, { entrar: true })
      if (l.terminada) throw error(409, 'La llamada ya terminó')
      const lista = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter(Boolean))]
      if (new Set([l.creador_id, ...invitados(l.id).map((x) => x.id), ...lista]).size > MAX_PARTICIPANTES) throw error(400, `Máximo ${MAX_PARTICIPANTES} personas por llamada`)
      const poner = db.prepare('INSERT OR IGNORE INTO llamada_invitados (llamada_id, usuario_id) SELECT ?, id FROM usuarios WHERE id = ? AND id <> ?')
      for (const x of lista) poner.run(l.id, x, l.creador_id)
      const p = publica(fila(l.id))
      const quienes = [l.creador_id, ...p.invitados.map((x) => x.id)]
      llamarA(l.id, lista.filter((x) => quienes.includes(x)))
      emitir(l.id, { tipo: 'invitados', invitados: p.invitados })
      return p
    },
    // Me esperan: en curso, con alguien adentro y yo no. suena = cuándo empezó a sonarme (0 = ya no suena).
    entrantes(u) {
      return db.prepare(`SELECT l.* FROM llamadas l WHERE l.terminada IS NULL AND (l.creador_id = ? OR EXISTS (SELECT 1 FROM llamada_invitados i WHERE i.llamada_id = l.id AND i.usuario_id = ?))
          ORDER BY l.id DESC LIMIT 30`).all(u.id, u.id)
        .filter((l) => activa(l) && conectados(l.id).size > 0 && !conectados(l.id).has(u.id))
        .map((l) => ({ id: l.id, titulo: l.titulo, quien: [...conectados(l.id).values()].map((c) => c.nombre).join(', '), suena: suena(l.id, u.id) }))
    },
    // «Ahora no»: deja de sonar en todos sus aparatos y quien llama lo sabe.
    rechazar(u, id) {
      const l = exigir(u, id, { entrar: true })
      if (timbres.delete(`${l.id}:${u.id}`)) emitir(l.id, { tipo: 'no_contesta', id: u.id, nombre: u.nombre })
      return { ok: true }
    },

    // En curso (para unirse o para el aviso de «te están llamando») y las anteriores.
    lista(u) {
      const mias = esAdmin(u)
        ? db.prepare('SELECT * FROM llamadas ORDER BY id DESC LIMIT 60').all()
        : db.prepare(`SELECT l.* FROM llamadas l WHERE l.creador_id = ? OR EXISTS (SELECT 1 FROM llamada_invitados i WHERE i.llamada_id = l.id AND i.usuario_id = ?)
            ORDER BY l.id DESC LIMIT 60`).all(u.id, u.id)
      const propias = mias.filter((l) => l.creador_id === u.id || esInvitado(l.id, u.id))
      return {
        activas: propias.filter(activa).map(publica),
        entrantes: api.entrantes(u),
        anteriores: mias.filter((l) => !activa(l)).map((l) => ({ id: l.id, titulo: l.titulo, creada: l.creada, terminada: l.terminada, creador: publica(l).creador, lineas: db.prepare('SELECT COUNT(*) n FROM llamada_textos WHERE llamada_id = ?').get(l.id).n, resumen: !!leer(l.resumen, null) })),
      }
    },

    detalle(u, id) {
      const l = exigir(u, id)
      return { ...publica(l), lineas: lineas(l.id), ice: iceDe(u) }
    },

    // Entrar: abre los eventos en vivo (SSE). Una sola conexión por persona (otra pestaña la reemplaza).
    conectar(u, id, req, res, red, pagina = {}) {
      const l = exigir(u, id, { entrar: true })
      if (l.terminada) throw error(409, 'La llamada ya terminó')
      revisarCupo(l.id, u.id)
      // no-transform: que el proxy (Caddy con «encode gzip», Cloudflare…) no comprima ni retenga los eventos.
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' })
      res.write(RELLENO_SSE)
      const latido = setInterval(() => { try { res.write(': latido\n\n') } catch {} }, LATIDO_MS)
      const yo = entrarSala(u, l, {
        ...pagina,
        red,
        enviar: (ev) => res.write(`data: ${JSON.stringify(ev)}\n\n`),
        cerrar: (ev) => { clearInterval(latido); try { if (ev) res.write(`data: ${JSON.stringify(ev)}\n\n`); res.end() } catch {} },
      })
      const alCerrar = () => { clearInterval(latido); salirSala(l.id, u.id, yo) }
      res.on('close', alCerrar)
    },

    // Respaldo sin eventos en vivo: la página pregunta cada momento. Sin clave = entrar (devuelve «hola»);
    // con clave = lo que pasó desde la última pregunta (espera hasta SONDEO_ESPERA_MS si no hay nada).
    sondeo(u, id, clave, res, red, pagina = {}) {
      if (clave) {
        const x = sondeos.get(clave)
        if (!x || x.usuario !== u.id || x.llamada !== Number(id)) {
          const ultimos = finales.get(clave)
          finales.delete(clave) // se dan una vez; sin nada que decir (se soltó por no preguntar), hay que entrar de nuevo
          if (ultimos?.length) return { clave, eventos: ultimos }
          throw error(410, 'Esa conexión ya no está; entra de nuevo')
        }
        clearTimeout(x.suelta)
        x.suelta = setTimeout(() => salirSala(x.llamada, x.usuario, x.con), SONDEO_SUELTA_MS)
        if (x.cola.length) return { clave, eventos: x.cola.splice(0) }
        return new Promise((resolve) => {
          const listo = () => { clearTimeout(t); x.espera = null; resolve({ clave, eventos: x.cola.splice(0) }) }
          const t = setTimeout(listo, SONDEO_ESPERA_MS)
          x.espera = listo
          res?.on?.('close', () => { if (x.espera === listo) { clearTimeout(t); x.espera = null } })
        })
      }
      const l = exigir(u, id, { entrar: true })
      if (l.terminada) throw error(409, 'La llamada ya terminó')
      revisarCupo(l.id, u.id)
      const nueva = crypto.randomBytes(12).toString('hex')
      const x = { llamada: l.id, usuario: u.id, cola: [], espera: null, suelta: null }
      const avisar = () => x.espera?.()
      x.con = entrarSala(u, l, {
        ...pagina,
        red,
        enviar: (ev) => { x.cola.push(ev); if (x.cola.length > 500) x.cola.splice(0, x.cola.length - 500); avisar() },
        cerrar: (ev) => {
          clearTimeout(x.suelta)
          sondeos.delete(nueva)
          finales.set(nueva, [...x.cola, ...(ev ? [ev] : [])])
          setTimeout(() => finales.delete(nueva), 120000).unref?.()
          if (x.espera) { x.cola.push(...(ev ? [ev] : [])); avisar() }
        },
      })
      sondeos.set(nueva, x)
      x.suelta = setTimeout(() => salirSala(x.llamada, x.usuario, x.con), SONDEO_SUELTA_MS)
      return { clave: nueva, eventos: x.cola.splice(0) }
    },

    // Salir a propósito del modo sondeo (al colgar).
    soltar(u, clave) {
      const x = sondeos.get(clave)
      if (x && x.usuario === u.id) salirSala(x.llamada, x.usuario, x.con)
      return { ok: true }
    },

    // Señales de WebRTC (oferta, respuesta, candidatos): el servidor solo las pasa a esa persona.
    senal(u, id, { para, datos } = {}) {
      exigir(u, id, { entrar: true })
      const sala = conectados(id)
      if (!sala.has(u.id)) throw error(409, 'No estás en la llamada')
      if (!sala.has(Number(para))) throw error(404, 'Esa persona ya no está en la llamada')
      if (JSON.stringify(datos || null).length > MAX_SENAL) throw error(413, 'Señal demasiado grande')
      emitir(id, { tipo: 'senal', de: u.id, datos }, { solo: Number(para) })
      return { ok: true }
    },

    estado(u, id, e = {}) {
      exigir(u, id, { entrar: true })
      const yo = conectados(id).get(u.id)
      if (!yo) throw error(409, 'No estás en la llamada')
      for (const k of ['camara', 'micro', 'pantalla', 'hablando']) if (typeof e[k] === 'boolean') yo.estado[k] = e[k]
      emitir(id, { tipo: 'estado', id: u.id, estado: yo.estado }, { salvo: u.id })
      return { ok: true }
    },

    // Audio combinado: «estas personas están en el mismo lugar» y por la computadora de quién se oye.
    juntar(u, id, { personas, bocina } = {}) {
      const l = exigir(u, id, { entrar: true })
      const sala = conectados(l.id)
      if (!sala.has(u.id)) throw error(409, 'No estás en la llamada')
      const lista = [...new Set((Array.isArray(personas) ? personas : []).map(Number))].filter((x) => sala.has(x))
      if (lista.length < 2) throw error(400, 'Elige al menos a dos personas que estén en la llamada')
      for (const x of [...lista, u.id]) sacarDeGrupo(l.id, x)
      grupos.set(l.id, [...(grupos.get(l.id) || []), { bocina: lista.includes(Number(bocina)) ? Number(bocina) : lista[0], personas: lista, fuera: new Map() }])
      guardarGrupos(l.id)
      avisarLugares(l.id)
      return { lugares: lugares(l.id) }
    },

    // «Ya no estoy ahí»: sale solo quien lo pide.
    separar(u, id) {
      const l = exigir(u, id, { entrar: true })
      sacarDeGrupo(l.id, u.id)
      avisarLugares(l.id)
      return { lugares: lugares(l.id) }
    },

    transcribir(u, id, activo) {
      const l = exigir(u, id, { entrar: true })
      db.prepare('UPDATE llamadas SET transcribir = ? WHERE id = ?').run(activo ? 1 : 0, l.id)
      emitir(l.id, { tipo: 'transcribir', activo: !!activo, por: u.nombre })
      if (activo) oido?.preparar()
      registrar(db, u.id, activo ? 'llamada_transcribir' : 'llamada_transcribir_no', String(l.id))
      return { activo: !!activo }
    },

    palabras: () => ({ texto: textoPalabras() }),
    guardarPalabras(u, texto) {
      const t = leerPalabras(String(texto || '').slice(0, MAX_PALABRAS)).map((p) => p.palabra + (p.suena.length ? ` = ${p.suena.join(', ')}` : '')).join('\n')
      db.prepare('INSERT INTO llamada_palabras (id, texto) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET texto = excluded.texto').run(t)
      corrector = null
      registrar(db, u.id, 'llamada_palabras', String(t.split('\n').filter(Boolean).length))
      return { texto: t }
    },

    // Una frase ya en texto (la dijo esta persona).
    texto(u, id, texto) {
      const l = exigir(u, id, { entrar: true })
      const t = taparSecretos(String(texto || '').replace(/\s+/g, ' ').trim().slice(0, MAX_LINEA))
      if (!t) return null
      const n = Number(db.prepare('INSERT INTO llamada_textos (llamada_id, usuario_id, nombre, texto) VALUES (?, ?, ?, ?)').run(l.id, u.id, u.nombre, t).lastInsertRowid)
      const linea = db.prepare('SELECT id, usuario_id, nombre, texto, creado FROM llamada_textos WHERE id = ?').get(n)
      emitir(l.id, { tipo: 'texto', linea })
      revisarIa(u, l, linea)
      return linea
    },

    // Encender o apagar la IA dentro de la llamada.
    ia(u, id, activo) {
      const l = exigir(u, id, { entrar: true })
      db.prepare('UPDATE llamadas SET ia = ? WHERE id = ?').run(activo ? 1 : 0, l.id)
      if (!activo) { clearTimeout(esperas.get(l.id)); esperas.delete(l.id) }
      emitir(l.id, { tipo: 'ia', activo: !!activo, por: u.nombre })
      registrar(db, u.id, activo ? 'llamada_ia' : 'llamada_ia_no', String(l.id))
      return { activo: !!activo }
    },

    // «Que conteste la IA»: la pregunta escrita (se agrega a la transcripción) o la última pregunta dicha.
    async contestar(u, id, pregunta) {
      const l = exigir(u, id, { entrar: true })
      let p = null
      const escrita = String(pregunta || '').trim()
      if (escrita) {
        const t = taparSecretos(escrita.replace(/\s+/g, ' ').slice(0, MAX_LINEA))
        const n = Number(db.prepare('INSERT INTO llamada_textos (llamada_id, usuario_id, nombre, texto) VALUES (?, ?, ?, ?)').run(l.id, u.id, u.nombre, t).lastInsertRowid)
        p = db.prepare('SELECT id, usuario_id, nombre, texto, creado FROM llamada_textos WHERE id = ?').get(n)
        emitir(l.id, { tipo: 'texto', linea: p })
      } else {
        p = db.prepare('SELECT id, usuario_id, nombre, texto, creado FROM llamada_textos WHERE llamada_id = ? AND usuario_id <> 0 ORDER BY id DESC LIMIT 6').all(l.id)
          .find((x) => motivoIa(x.texto) === 'pregunta' || motivoIa(x.texto) === 'directa')
        if (!p) throw error(400, 'No encontré una pregunta reciente en la transcripción: escríbela')
      }
      clearTimeout(esperas.get(l.id))
      esperas.delete(l.id)
      if (pensando.has(l.id)) throw error(409, 'La IA ya está contestando')
      const linea = await contestarIa(u, l, p)
      if (!linea) throw error(502, 'La IA no pudo contestar; intenta otra vez')
      return { linea }
    },

    // Lo que transcribió Whisper (en el servidor o en la computadora de la persona, 1.35).
    // Inventa frases en silencio o ruido («Gracias por ver», «Subtítulos…»): se descartan.
    dicho(u, id, texto) {
      const limpio = String(texto || '').trim()
      if (!limpio || /^(\[.*\]|\(.*\)|gracias( por ver(lo)?)?\.?|subt[ií]tulos.*|¡?suscr[ií]bete.*|(nos vemos )?en el pr[oó]ximo v[ií]deo\W*|yeah\.?|mm-?hmm\.?|\.+)$/i.test(limpio)) return null
      return api.texto(u, id, corregir(limpio))
    },

    // Un pedazo de audio del micrófono de esta persona → texto. Lo hace el oído del servidor (1.48, gratis). Si no puede
    // ahora y la computadora de quien habló sí (`aqui`), contesta { aqui: true } para que lo haga ella; si no, el
    // oyente de paga si hay llave (cuenta en su consumo).
    async audio(u, id, buf, formato = 'wav', { aqui = false } = {}) {
      const l = exigir(u, id, { entrar: true })
      if (!l.transcribir) throw error(409, 'La transcripción está apagada en esta llamada')
      const muestras = oido && formato === 'wav' ? muestrasDeWav(buf) : null
      if (muestras) {
        try {
          return { linea: api.dicho(u, id, await oido.oir(muestras)) }
        } catch (e) {
          if (!e.ocupado) throw e
        }
      }
      if (aqui) return { linea: null, aqui: true }
      if (!voz) throw error(503, 'La transcripción no está disponible en este servidor')
      const r = await voz.transcribir(u, buf, formato)
      return { linea: api.dicho(u, id, r.texto) }
    },

    async guia(u, id, { objetivo } = {}) {
      let l = exigir(u, id, { entrar: true })
      if (typeof objetivo === 'string' && objetivo.trim()) {
        db.prepare('UPDATE llamadas SET objetivo = ? WHERE id = ?').run(taparSecretos(objetivo.trim().slice(0, 2000)), l.id)
        l = fila(l.id)
      }
      if (!l.objetivo && !lineas(l.id).length) throw error(400, 'Escribe primero el objetivo de la llamada (de qué se va a hablar)')
      let g
      try {
        g = leerJson(await preguntarModelo(u, SYSTEM_GUIA, `${textoDeLlamada(l)}\n\n${fechaHora()}`, 'llamada'))
      } catch (e) {
        if (e.codigo) throw e
        throw error(502, 'La IA no regresó una guía válida; intenta otra vez')
      }
      const guia = {
        puntos: (Array.isArray(g.puntos) ? g.puntos : []).slice(0, 12).map((p) => ({ texto: String(p.texto || p).slice(0, 300), hecho: p.hecho === true })).filter((p) => p.texto),
        siguiente: String(g.siguiente || '').slice(0, 500),
        pendientes: (Array.isArray(g.pendientes) ? g.pendientes : []).map((p) => ({ quien: String(p?.quien || '').slice(0, 80), texto: String(p?.texto || p || '').slice(0, 400) })).filter((p) => p.texto).slice(0, 20),
        por_ver: (Array.isArray(g.por_ver) ? g.por_ver : []).map((x) => String(x).slice(0, 400)).filter(Boolean).slice(0, 12),
        actualizada: new Date(ahora()).toISOString(),
      }
      db.prepare('UPDATE llamadas SET guia = ? WHERE id = ?').run(JSON.stringify(guia), l.id)
      emitir(l.id, { tipo: 'guia', guia, por: u.nombre })
      return guia
    },

    async preguntar(u, id, pregunta) {
      const l = exigir(u, id)
      const p = String(pregunta || '').trim().slice(0, 1000)
      if (!p) throw error(400, 'Escribe tu pregunta')
      const texto = await preguntarModelo(u, SYSTEM_PREGUNTA_LLAMADA, `${textoDeLlamada(l)}\n\n${fechaHora()}\n\nPREGUNTA DE ${u.nombre}: ${p}`, 'llamada')
      registrar(db, u.id, 'llamada_pregunta', `${l.id}: ${p.slice(0, 200)}`)
      return { texto }
    },

    async resumen(u, id) {
      const l = exigir(u, id)
      if (!lineas(l.id).length) throw error(400, 'Todavía no hay nada transcrito para resumir')
      let r
      try {
        r = leerJson(await preguntarModelo(u, SYSTEM_RESUMEN, `${textoDeLlamada(l)}\n\n${fechaHora()}`, 'llamada'))
      } catch (e) {
        if (e.codigo) throw e
        throw error(502, 'La IA no regresó un resumen válido; intenta otra vez')
      }
      const resumen = {
        resumen: String(r.resumen || '').slice(0, 3000),
        decisiones: (Array.isArray(r.decisiones) ? r.decisiones : []).map((d) => String(d).slice(0, 400)).filter(Boolean).slice(0, 20),
        pendientes: (Array.isArray(r.pendientes) ? r.pendientes : []).map((p) => ({ quien: String(p.quien || '').slice(0, 80), texto: String(p.texto || p).slice(0, 400) })).filter((p) => p.texto).slice(0, 30),
        hecho: new Date(ahora()).toISOString(),
      }
      db.prepare('UPDATE llamadas SET resumen = ? WHERE id = ?').run(JSON.stringify(resumen), l.id)
      emitir(l.id, { tipo: 'resumen', resumen, por: u.nombre })
      return resumen
    },

    terminar(u, id) {
      const l = exigir(u, id, { entrar: true })
      if (l.creador_id !== u.id && !esAdmin(u)) throw error(403, 'Solo quien creó la llamada (o un admin) la termina para todos')
      db.prepare("UPDATE llamadas SET terminada = COALESCE(terminada, datetime('now')) WHERE id = ?").run(l.id)
      emitir(l.id, { tipo: 'fin', por: u.nombre })
      for (const c of conectados(l.id).values()) { try { c.cerrar(null) } catch {} }
      vaciarSala(l.id)
      clearTimeout(solos.get(l.id))
      solos.delete(l.id)
      quitarEnlaceDe(l.id, null)
      clearTimeout(esperas.get(l.id))
      esperas.delete(l.id)
      callar(l.id)
      registrar(db, u.id, 'llamada_terminada', String(l.id))
      return { ok: true }
    },
  }
  return api
}
