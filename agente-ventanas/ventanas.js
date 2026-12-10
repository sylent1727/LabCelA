#!/usr/bin/env node
// Agente de ventanas de LabCel IA: comparte las ventanas de terminal (tmux) de ESTA cuenta, p. ej. las de Claude Code y
// sus agentes, para verlas en vivo y escribir en ellas desde la pestaña «Ventanas» de la app (solo admin/dev).
// Corre con la cuenta dueña de las ventanas. Node 18+, sin dependencias. Llama al servidor; no abre puertos.
//
//   node ventanas.js --servidor http://127.0.0.1:8787 --llave vt_XXXX [--solo financiera,labcel] [--socket /ruta]
//   node ventanas.js            (después: se guarda en ~/.labcel-ventanas.json)
// En el VPS lo deja listo «sudo node src/cli.js ventanas …» y lo mantiene vivo labcel-ventanas@<cuenta>.service.
//
// Lo que se escribe desde la app llega como si se tecleara aquí. Solo a ventanas que existen (y de --solo, si se dio).
// Bitácora local: ~/.labcel-ventanas.log
'use strict'
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFile } = require('child_process')

const CONFIG = path.join(os.homedir(), '.labcel-ventanas.json')
const BITACORA = path.join(os.homedir(), '.labcel-ventanas.log')
const LINEAS_HISTORIA = 300
const MAX_LEER = 2 * 1024 * 1024 // de la conversación de Claude Code se lee como mucho lo último (2 MB)
const MAX_MENSAJES = 300
const MAX_MENSAJE = 6000

const anotar = (t) => {
  try {
    fs.appendFileSync(BITACORA, `${new Date().toISOString()} ${t}\n`)
  } catch {}
}

function tmuxReal(socket) {
  return (args, entrada) =>
    new Promise((resolve, reject) => {
      const hijo = execFile('tmux', [...(socket ? ['-S', socket] : []), ...args], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 10000 }, (err, salida, errores) => {
        if (err) return reject(Object.assign(new Error(String(errores || err.message).trim()), { salida }))
        resolve(salida)
      })
      if (entrada !== undefined) hijo.stdin.end(entrada)
    })
}

// ---------- la conversación de Claude Code de una ventana (para verla como chat) ----------
// Claude Code guarda cada sesión en ~/.claude/projects/<carpeta con todo lo que no es letra o número cambiado por «-»>/
// <sesión>.jsonl. La de la ventana = la más reciente de la carpeta donde está la ventana.
function archivoDeSesion(casa, carpeta) {
  if (!carpeta) return null
  const base = path.join(casa, '.claude', 'projects')
  for (const nombre of new Set([carpeta.replace(/[^a-zA-Z0-9]/g, '-'), carpeta.replace(/[\/.]/g, '-')])) {
    let mejor = null
    let archivos = []
    try {
      archivos = fs.readdirSync(path.join(base, nombre)).filter((a) => a.endsWith('.jsonl'))
    } catch {
      continue
    }
    for (const a of archivos) {
      try {
        const t = fs.statSync(path.join(base, nombre, a)).mtimeMs
        if (!mejor || t > mejor.t) mejor = { ruta: path.join(base, nombre, a), t }
      } catch {}
    }
    if (mejor) return mejor.ruta
  }
  return null
}

const corto = (t) => (t.length > MAX_MENSAJE ? `${t.slice(0, MAX_MENSAJE)}…` : t)
function resumenHerramienta(entrada) {
  const e = entrada && typeof entrada === 'object' ? entrada : {}
  const v = e.description || e.command || e.file_path || e.pattern || e.url || e.query || e.path || e.prompt || ''
  const t = String(v).replace(/\s+/g, ' ').trim()
  return t ? `: ${t.slice(0, 200)}` : ''
}
// Una línea del .jsonl → mensajes { id, quien: persona | claude | herramienta, texto, hora }. Sin «pensamientos», sin
// resultados de herramientas, sin avisos internos ni lo de los subagentes.
function mensajesDeLinea(linea) {
  let d
  try {
    d = JSON.parse(linea)
  } catch {
    return []
  }
  if (!d || d.isSidechain || d.isMeta || !d.message || !['user', 'assistant'].includes(d.type)) return []
  const c = d.message.content
  const bloques = typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c : []
  const hora = String(d.timestamp || '')
  const salida = []
  bloques.forEach((b, i) => {
    const id = `${d.uuid || ''}:${i}`
    if (d.type === 'user' && b.type === 'text' && typeof b.text === 'string') {
      let t = b.text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim()
      const comando = t.match(/<command-name>([^<]*)<\/command-name>/)
      if (comando) t = [comando[1], (t.match(/<command-args>([\s\S]*?)<\/command-args>/) || [])[1]].filter(Boolean).join(' ').trim()
      else if (/^<(local-command|command-|bash-|user-memory)/.test(t)) return
      if (t) salida.push({ id, quien: 'persona', texto: corto(t), hora })
    } else if (d.type === 'assistant' && b.type === 'text' && typeof b.text === 'string' && b.text.trim()) {
      salida.push({ id, quien: 'claude', texto: corto(b.text.trim()), hora })
    } else if (d.type === 'assistant' && b.type === 'tool_use') {
      salida.push({ id, quien: 'herramienta', texto: corto(`${b.name || 'herramienta'}${resumenHerramienta(b.input)}`), hora })
    }
  })
  return salida
}

const FORMATO = ['#{pane_id}', '#{session_name}', '#{window_name}', '#{pane_current_path}', '#{pane_current_command}', '#{pane_width}', '#{pane_height}'].join('\t')

// Arma el agente. tmux se puede cambiar (pruebas). Devuelve { ciclo, correr, detener }.
function crearAgente({ servidor, llave, solo = [], tmux, fetch: f = fetch, equipo = os.hostname(), cuenta = os.userInfo().username, casa = os.homedir() }) {
  servidor = String(servidor).replace(/\/+$/, '')
  let mirar = []
  let conChat = [] // ventanas de las que alguien ve el chat
  const chats = new Map() // pane → { ruta, pos } (hasta dónde se leyó)
  const reiniciar = new Set()
  let ventanas = []
  const ultimo = new Map()
  let vueltas = 0
  let aviso = ''
  let parar = false

  async function listar() {
    let salida = ''
    try {
      salida = await tmux(['list-panes', '-a', '-F', FORMATO])
    } catch (e) {
      // Sin tmux corriendo todavía = sin ventanas.
      if (/no server running|error connecting|No such file/i.test(e.message)) return []
      throw e
    }
    return salida
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [pane, sesion, ventana, carpeta, programa, ancho, alto] = l.split('\t')
        return { pane: String(pane).replace(/^%/, ''), sesion, ventana, carpeta, programa, ancho: Number(ancho), alto: Number(alto) }
      })
      .filter((v) => /^\d+$/.test(v.pane) && (!solo.length || solo.some((s) => v.sesion.toLowerCase().includes(s.toLowerCase()))))
  }

  const capturar = async (pane) => (await tmux(['capture-pane', '-p', '-e', '-S', `-${LINEAS_HISTORIA}`, '-t', `%${pane}`])).replace(/\s+$/, '')

  // Lo nuevo de la conversación de esa ventana (o todo, si es la primera vez / cambió de sesión). null = nada nuevo.
  function leerChat(pane, deNuevo) {
    const v = ventanas.find((x) => x.pane === pane)
    const ruta = v && archivoDeSesion(casa, v.carpeta)
    let c = chats.get(pane)
    if (!ruta) {
      chats.delete(pane)
      return deNuevo || c ? { archivo: '', reinicio: true, mensajes: [] } : null
    }
    let tam
    try {
      tam = fs.statSync(ruta).size
    } catch {
      return null
    }
    let reinicio = deNuevo || !c || c.ruta !== ruta || tam < c.pos
    if (reinicio) c = { ruta, pos: Math.max(0, tam - MAX_LEER) }
    else if (tam === c.pos) return null
    let desde = c.pos
    if (tam - desde > MAX_LEER) {
      desde = tam - MAX_LEER
      reinicio = true
    }
    const buf = Buffer.alloc(tam - desde)
    const fd = fs.openSync(ruta, 'r')
    try {
      fs.readSync(fd, buf, 0, buf.length, desde)
    } finally {
      fs.closeSync(fd)
    }
    const fin = buf.lastIndexOf(0x0a) // solo líneas completas: la última puede ir a medio escribir
    let lineas = fin < 0 ? [] : buf.subarray(0, fin + 1).toString('utf8').split('\n')
    if (reinicio && desde > 0) lineas = lineas.slice(1) // se empezó a media línea
    c.pos = fin < 0 ? desde : desde + fin + 1
    chats.set(pane, c)
    const mensajes = lineas.filter(Boolean).flatMap(mensajesDeLinea).slice(-MAX_MENSAJES)
    if (!reinicio && !mensajes.length) return null
    return { archivo: path.basename(ruta, '.jsonl'), reinicio, mensajes }
  }

  async function aplicar(o) {
    if (o.tipo === 'nueva') {
      const carpeta = !o.carpeta ? casa : o.carpeta.startsWith('~') ? path.join(casa, o.carpeta.slice(1)) : o.carpeta
      if (!fs.existsSync(carpeta)) throw new Error(`No existe la carpeta ${o.carpeta}`)
      // Con shell de inicio (para que encuentre «claude») y se queda abierta aunque Claude Code se cierre.
      await tmux(['new-session', '-d', '-s', o.nombre, '-c', carpeta, 'bash', '-lc', 'claude; exec bash -l'])
      anotar(`nueva ventana ${o.nombre} en ${carpeta}`)
      return
    }
    if (!ventanas.some((v) => v.pane === o.pane)) throw new Error('Esa ventana ya no existe o no está compartida')
    const destino = `%${o.pane}`
    if (o.tipo === 'tecla') await tmux(['send-keys', '-t', destino, o.valor])
    else if (o.tipo === 'texto' && /[\r\n]/.test(o.valor)) {
      // Varias líneas: como pegado (Claude Code no lo manda línea por línea).
      await tmux(['load-buffer', '-b', 'labcel', '-'], o.valor)
      await tmux(['paste-buffer', '-p', '-d', '-b', 'labcel', '-t', destino])
    } else if (o.tipo === 'texto') await tmux(['send-keys', '-t', destino, '-l', '--', o.valor])
    anotar(`${o.tipo} → ${destino}${o.tipo === 'tecla' ? ` ${o.valor}` : ` (${o.valor.length} caracteres)`}`)
  }

  async function ciclo() {
    ventanas = await listar()
    // Cada 10 vueltas manda todo de nuevo (por si el servidor se reinició y lo perdió).
    if (++vueltas % 10 === 0) ultimo.clear()
    const pantallas = {}
    for (const pane of mirar) {
      if (!ventanas.some((v) => v.pane === pane)) continue
      try {
        const texto = await capturar(pane)
        if (ultimo.get(pane) !== texto) pantallas[pane] = { texto }
        ultimo.set(pane, texto)
      } catch {}
    }
    const chatsNuevos = {}
    for (const pane of conChat) {
      if (!ventanas.some((v) => v.pane === pane)) continue
      try {
        const c = leerChat(pane, reiniciar.has(pane))
        reiniciar.delete(pane)
        if (c) chatsNuevos[pane] = c
      } catch (e) {
        anotar(`no pude leer la conversación de %${pane}: ${e.message}`)
      }
    }
    const r = await f(`${servidor}/api/ventanas/sync`, {
      method: 'POST',
      headers: { authorization: `Bearer ${llave}`, 'content-type': 'application/json' },
      body: JSON.stringify({ equipo, cuenta, ventanas, pantallas, chats: chatsNuevos, aviso }),
      signal: AbortSignal.timeout(15000),
    })
    if (r.status === 401) throw Object.assign(new Error('Llave inválida o quitada (crea otra con «node src/cli.js ventanas …»)'), { llave: true })
    if (!r.ok) throw new Error(`El servidor respondió ${r.status}`)
    const resp = await r.json()
    const nuevas = (resp.mirar || []).filter((p) => !mirar.includes(p))
    for (const p of nuevas) ultimo.delete(p)
    mirar = resp.mirar || []
    const chatNuevos = (resp.chat || []).filter((p) => !conChat.includes(p))
    for (const p of [...chatNuevos, ...(resp.reiniciarChat || [])]) reiniciar.add(p)
    conChat = resp.chat || []
    for (const p of chats.keys()) if (!conChat.includes(p)) chats.delete(p)
    aviso = ''
    for (const o of resp.ordenes || []) {
      try {
        await aplicar(o)
      } catch (e) {
        aviso = e.message
        anotar(`no se pudo: ${e.message}`)
      }
    }
    // Si alguien empezó a mirar una ventana o se tecleó algo, la siguiente vuelta va enseguida.
    return { mirando: mirar.length > 0, pronto: nuevas.length > 0 || reiniciar.size > 0 || (resp.ordenes || []).length > 0 }
  }

  async function correr() {
    anotar(`arranca: ${servidor} (${cuenta}@${equipo})`)
    while (!parar) {
      let espera = 2000
      try {
        const r = await ciclo()
        espera = r.pronto ? 30 : r.mirando ? 300 : 2000
      } catch (e) {
        anotar(`error: ${e.message}`)
        espera = e.llave ? 60000 : 3000
      }
      await new Promise((ok) => setTimeout(ok, espera))
    }
  }

  return { ciclo, correr, detener: () => (parar = true) }
}

module.exports = { crearAgente, tmuxReal, mensajesDeLinea, archivoDeSesion }

if (require.main === module) {
  const args = process.argv.slice(2)
  const valor = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined)
  let conf = {}
  try {
    conf = JSON.parse(fs.readFileSync(CONFIG, 'utf8'))
  } catch {}
  for (const [opcion, clave] of [['--servidor', 'servidor'], ['--llave', 'llave'], ['--socket', 'socket']]) if (valor(opcion)) conf[clave] = valor(opcion)
  if (valor('--solo')) conf.solo = valor('--solo').split(',').map((s) => s.trim()).filter(Boolean)
  if (!conf.servidor || !conf.llave) {
    console.error('Falta --servidor y --llave (la llave la da «node src/cli.js ventanas …» en el servidor).')
    process.exit(1)
  }
  fs.writeFileSync(CONFIG, JSON.stringify(conf, null, 2), { mode: 0o600 })
  console.log(`Compartiendo las ventanas de tmux de ${os.userInfo().username} con ${conf.servidor}${conf.solo?.length ? ` (solo: ${conf.solo.join(', ')})` : ''}.`)
  crearAgente({ ...conf, tmux: tmuxReal(conf.socket) }).correr()
}
