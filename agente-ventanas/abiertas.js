// Qué ventanas tenían Claude abierto, para volver a abrirlas si la máquina se reinicia (1.54.3).
// tmux vive en memoria: un reinicio cierra todo, pero las conversaciones siguen en el disco y `claude --resume` las sigue.
// Las que abrió LabCel se abren solas; las demás son del dueño de la cuenta (tiene sus propias reglas de cuáles van
// abiertas), así que solo se ofrecen con un botón. No se escribe ningún mensaje: abrirlas no gasta.
const fs = require('node:fs')

const AGUANTE_MS = 5 * 60000 // al apagarse la máquina las ventanas mueren antes que este programa: no se olvidan enseguida
const GUARDA_MS = 7 * 24 * 3600000 // lo que se ofrece después de un reinicio
const MAXIMO = 40
const ID = /^[\w-]{8,80}$/

// Con qué opciones estaba abierto Claude (1.54.4), para abrirlo igual: su modelo, su nombre, sus conectores. Lista CERRADA: ni
// el primer mensaje ni una llave del entorno se guardan. pid = el proceso de Claude; leer se puede cambiar (pruebas).
const CON_VALOR = new Set(['--model', '--advisor', '--name', '--remote-control', '--mcp-config', '--permission-mode'])
const ENTORNO = ['CLAUDE_NOTA_VENTANA', 'CERROJO_REAL_BIN', 'CLAUDE_CODE_AUTO_COMPACT_WINDOW']
const SEGURO = /^[\p{L}\p{N} ._\/@:+-]{1,300}$/u
function opcionesDe(pid, leer = (que) => fs.readFileSync(`/proc/${pid}/${que}`, 'utf8')) {
  try {
    const argv = leer('cmdline').split('\0').filter(Boolean)
    const args = []
    for (let i = 1; i < argv.length; i++) {
      const [k, pegado] = argv[i].split(/=(.*)/s)
      if (!CON_VALOR.has(k)) continue
      const v = pegado ?? argv[i + 1]
      if (v && !v.startsWith('-') && SEGURO.test(v)) args.push(k, v)
    }
    const pares = leer('environ').split('\0').map((x) => x.split(/=(.*)/s))
    const entorno = Object.fromEntries(pares.filter(([k, v]) => ENTORNO.includes(k) && SEGURO.test(v || '')).map(([k, v]) => [k, v]))
    return { args, entorno, sinToken: !pares.some(([k]) => k === 'CLAUDE_CODE_OAUTH_TOKEN') }
  } catch {
    return null
  }
}
const comillas = (t) => `'${String(t).replace(/'/g, `'\\''`)}'`
function ordenDe(c) {
  const o = c.opciones || {}
  const entorno = Object.entries(o.entorno || {}).filter(([k, v]) => ENTORNO.includes(k) && SEGURO.test(v)).map(([k, v]) => `${k}=${comillas(v)}`)
  const args = []
  for (let i = 0; i + 1 < (o.args || []).length; i += 2) if (CON_VALOR.has(o.args[i]) && SEGURO.test(o.args[i + 1])) args.push(o.args[i], comillas(o.args[i + 1]))
  const antes = [...(o.sinToken ? ['-u CLAUDE_CODE_OAUTH_TOKEN'] : []), ...entorno]
  return [...(antes.length ? ['env', ...antes] : []), 'claude', ...args, '--resume', c.conversacion].join(' ')
}

// Cambia cada vez que arranca la máquina. '' = no se sabe (Mac o Windows): entonces no se hace nada.
function arranqueReal() {
  try {
    return fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim()
  } catch {
    return ''
  }
}

function crearAbiertas({ archivo = '', arranque = arranqueReal, ahora = () => Date.now(), aguante = AGUANTE_MS }) {
  const este = archivo ? arranque() : ''
  let d = { arranque: '', ventanas: [], cerradas: [] }
  const buena = (v) => v && typeof v.sesion === 'string' && typeof v.carpeta === 'string' && ID.test(String(v.conversacion || ''))
  if (este) {
    try {
      const x = JSON.parse(fs.readFileSync(archivo, 'utf8'))
      d = { arranque: String(x.arranque || ''), ventanas: (x.ventanas || []).filter(buena), cerradas: (x.cerradas || []).filter(buena) }
    } catch {}
  }
  const vistas = new Map(d.ventanas.map((v) => [v.sesion, ahora()])) // sesión → última vez que se vio con Claude abierto
  function guardar() {
    try {
      const tmp = `${archivo}.nuevo`
      fs.writeFileSync(tmp, JSON.stringify(d), { mode: 0o600 })
      fs.renameSync(tmp, archivo)
    } catch {}
  }
  if (este && d.arranque !== este) {
    if (d.arranque) {
      const ya = new Set(d.ventanas.map((v) => v.sesion))
      d.cerradas = [...d.ventanas.map((v) => ({ ...v, cerrada: ahora() })), ...d.cerradas.filter((c) => !ya.has(c.sesion))].slice(0, MAXIMO)
      d.ventanas = []
      vistas.clear()
    }
    d.arranque = este
    guardar()
  }
  return {
    activo: !!este,
    // conClaude: [{ sesion, carpeta, conversacion, labcel, de }] · existen: nombres de todas las sesiones de tmux.
    ver(conClaude, existen) {
      if (!este) return
      const antes = JSON.stringify([d.ventanas, d.cerradas])
      for (const v of conClaude.filter(buena)) {
        vistas.set(v.sesion, ahora())
        const limpia = { sesion: v.sesion, carpeta: v.carpeta, conversacion: v.conversacion, labcel: !!v.labcel, de: v.de || '', ...(v.opciones && { opciones: v.opciones }) }
        const i = d.ventanas.findIndex((x) => x.sesion === v.sesion)
        if (i < 0) d.ventanas.push(limpia)
        else d.ventanas[i] = limpia
      }
      d.ventanas = d.ventanas.filter((v) => ahora() - (vistas.get(v.sesion) || 0) < aguante).slice(-MAXIMO)
      d.cerradas = d.cerradas.filter((c) => !existen.has(c.sesion) && ahora() - (c.cerrada || 0) < GUARDA_MS)
      if (JSON.stringify([d.ventanas, d.cerradas]) !== antes) guardar()
    },
    cerradas: () => d.cerradas,
    // La siguiente que se abre sola: de LabCel y sin haberlo intentado ya (si falla, queda con su botón).
    siguiente() {
      const c = d.cerradas.find((x) => x.labcel && !x.intento)
      if (!c) return null
      c.intento = ahora()
      guardar()
      return c
    },
    // La cerró una persona o ya no la quiere: no vuelve.
    olvidar(sesion) {
      d.ventanas = d.ventanas.filter((v) => v.sesion !== sesion)
      d.cerradas = d.cerradas.filter((v) => v.sesion !== sesion)
      vistas.delete(sesion)
      if (este) guardar()
    },
  }
}

module.exports = { crearAbiertas, opcionesDe, ordenDe, arranqueReal }
