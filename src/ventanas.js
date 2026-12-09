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

const sha256 = (t) => crypto.createHash('sha256').update(String(t)).digest('hex')
export const PREFIJO = 'vt_'
const MIRANDO_MS = 6000 // una ventana se sigue mandando hasta 6 s después de la última vez que alguien la pidió
const VIVO_MS = 15000 // agente sin llamar en 15 s = desconectado
const MAX_PANTALLA = 400 * 1024
const MAX_TEXTO = 8000
// Teclas especiales que se pueden mandar (nombres de tmux send-keys). Nada más.
export const TECLAS = new Set([
  'Enter', 'Escape', 'Tab', 'BTab', 'BSpace', 'DC', 'Up', 'Down', 'Left', 'Right', 'Home', 'End', 'PPage', 'NPage',
  'C-c', 'C-d', 'C-l', 'C-r', 'C-o', 'C-t', 'C-u', 'C-a', 'C-e', 'C-k', 'C-w', 'C-z', 'C-b', 'C-f', 'C-p', 'C-n', 'C-j', 'C-_',
  'M-Enter', 'S-Enter',
])
const NOMBRE_VENTANA = /^[\w.-]{1,40}$/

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

// ---------- estado en vivo ----------
export function crearVentanas({ db, ahora = () => Date.now() }) {
  const agentes = new Map() // id → { id, nombre, equipo, cuenta, visto, ventanas: [], pantallas: Map, mirando: Map, cola: [] }
  const de = (a) => {
    let e = agentes.get(a.id)
    if (!e) {
      e = { id: a.id, nombre: a.nombre, equipo: '', cuenta: '', visto: 0, ventanas: [], pantallas: new Map(), mirando: new Map(), cola: [] }
      agentes.set(a.id, e)
    }
    e.nombre = a.nombre
    return e
  }
  const vivo = (e) => ahora() - e.visto < VIVO_MS
  const buscar = (agenteId, pane) => {
    const e = agentes.get(Number(agenteId))
    if (!e || !vivo(e)) throw Object.assign(new Error('Ese agente de ventanas no está conectado'), { codigo: 404 })
    const v = e.ventanas.find((x) => x.pane === String(pane))
    if (pane !== undefined && !v) throw Object.assign(new Error('Esa ventana ya no existe'), { codigo: 404 })
    return { e, v }
  }

  return {
    // Lado agente: entrega lo que ve y recoge lo pendiente.
    sync(agente, cuerpo = {}) {
      const e = de(agente)
      e.visto = ahora()
      e.equipo = String(cuerpo.equipo || '').slice(0, 80)
      e.cuenta = String(cuerpo.cuenta || '').slice(0, 40)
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
        })).filter((v) => v.pane)
      }
      for (const [pane, p] of Object.entries(cuerpo.pantallas || {})) {
        if (!p || typeof p.texto !== 'string') continue
        const previa = e.pantallas.get(pane)
        const texto = p.texto.slice(-MAX_PANTALLA)
        if (previa?.texto === texto) continue
        e.pantallas.set(pane, { texto, version: (previa?.version || 0) + 1, cuando: ahora() })
      }
      // Ventanas que ya no existen: fuera.
      const existen = new Set(e.ventanas.map((v) => v.pane))
      for (const pane of e.pantallas.keys()) if (!existen.has(pane)) e.pantallas.delete(pane)
      const limite = ahora() - MIRANDO_MS
      const mirar = [...e.mirando].filter(([pane, t]) => t > limite && existen.has(pane)).map(([pane]) => pane)
      const ordenes = e.cola.splice(0)
      return { mirar, ordenes }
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
          ventanas: e.ventanas,
          aviso: e.aviso && ahora() - e.aviso.cuando < 60000 ? e.aviso.texto : '',
        }))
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

    // Lado app: escribir texto o mandar una tecla especial. Queda en la bitácora.
    teclear(usuario, agenteId, pane, { texto, tecla } = {}) {
      const { e, v } = buscar(agenteId, pane)
      let orden
      if (typeof texto === 'string' && texto) orden = { tipo: 'texto', pane: v.pane, valor: texto.slice(0, MAX_TEXTO) }
      else if (TECLAS.has(String(tecla)) || /^C-[a-z]$/.test(String(tecla))) orden = { tipo: 'tecla', pane: v.pane, valor: String(tecla) }
      else throw Object.assign(new Error('Nada que mandar (o tecla no permitida)'), { codigo: 400 })
      e.cola.push(orden)
      e.mirando.set(v.pane, ahora())
      registrar(db, usuario.id, 'ventana_escribir', `${e.nombre} › ${v.sesion}:${v.ventana} › ${orden.tipo === 'tecla' ? `[${orden.valor}]` : taparSecretos(orden.valor)}`)
      return { ok: true }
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
}
