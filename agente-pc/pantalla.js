// Pantalla de la PC para el agente («cowork»): ver la ventana que se está usando, dar clic, escribir y teclas.
// En Windows: lector de ventanas de solo lectura (ventanas-win.ps1, accesibilidad de Windows) + el componente nut.js
// para ratón, teclado y captura. En Mac: osascript (JavaScript for Automation: System Events + CoreGraphics) y screencapture.
//
// «Ver» devuelve los elementos de la ventana (botones, campos, menús) con su centro en coordenadas de pantalla: la IA
// trabaja con esa lista de texto (barato). La captura (imagen) solo se toma si se pide.
// Nunca se lee lo escrito en campos de contraseña.
'use strict'
const { spawn, execFile } = require('child_process')
const { StringDecoder } = require('string_decoder')
const fs = require('fs')
const os = require('os')
const path = require('path')
const zlib = require('zlib')

// Procesos que no cuentan como «la app que se está usando» (la propia app de LabCel IA o su terminal).
const EXCLUIR = [...new Set([process.pid, process.ppid].filter(Boolean))]

// ---------------------------------------------------------------------------------------------------------------
// Windows. Dos piezas a la vista, sin scripts escondidos:
//  - ventanas-win.ps1: SOLO LECTURA. Con la accesibilidad de Windows lista las ventanas y los botones/campos.
//  - nut.js (@nut-tree-fork/libnut-win32, código abierto, va dentro de la app): ratón, teclado y captura.
let nut = null
function nutWin() {
  if (!nut) {
    try {
      nut = require('@nut-tree-fork/libnut-win32')
    } catch {
      throw new Error('Falta el componente de ratón y teclado; actualiza la app LabCel IA.')
    }
    nut.setMouseDelay(0)
    nut.setKeyboardDelay(10)
  }
  return nut
}
const esperar = (ms) => new Promise((r) => setTimeout(r, ms))

// El archivo .ps1 va «desempacado» junto a la app (PowerShell no lee dentro de app.asar).
const SCRIPT_VENTANAS = path.join(__dirname, 'ventanas-win.ps1').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')

let ayudante = null
function ayudanteWin() {
  if (ayudante) return ayudante
  const hijo = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT_VENTANAS], { windowsHide: true })
  const estado = { hijo, esperando: [], resto: '', err: '', dec: new StringDecoder('utf8') }
  hijo.stdout.on('data', (d) => {
    estado.resto += estado.dec.write(d)
    let i
    while ((i = estado.resto.indexOf('\n')) >= 0) {
      const linea = estado.resto.slice(0, i).trim()
      estado.resto = estado.resto.slice(i + 1)
      if (linea.startsWith('{')) estado.esperando.shift()?.(linea)
    }
  })
  hijo.stderr.on('data', (d) => (estado.err = (estado.err + d).slice(-2000)))
  const fin = () => {
    // Si Windows no lo dejó arrancar (p. ej. el antivirus), se dice tal cual: no se intenta esquivar.
    const bloqueo = /malintencionad|malicious|antivirus/i.test(estado.err)
    const error = bloqueo
      ? 'Windows bloqueó la lectura de ventanas (antivirus). No se puede ver la pantalla en esta PC.'
      : 'Se cerró el lector de ventanas; vuelve a intentar.'
    for (const r of estado.esperando.splice(0)) r(JSON.stringify({ ok: false, error }))
    if (ayudante === estado) ayudante = null
  }
  hijo.on('exit', fin)
  hijo.on('error', fin)
  ayudante = estado
  return estado
}
let filaWin = Promise.resolve()
function pedirWin(orden, ms = 45000) {
  const tarea = filaWin.then(
    () =>
      new Promise((resolve, reject) => {
        const a = ayudanteWin()
        const t = setTimeout(() => {
          a.hijo.kill()
          reject(new Error('La pantalla tardó demasiado en responder.'))
        }, ms)
        a.esperando.push((linea) => {
          clearTimeout(t)
          try {
            const r = JSON.parse(linea)
            if (r.ok) resolve(r.r)
            else reject(new Error(r.error))
          } catch (e) {
            reject(e)
          }
        })
        a.hijo.stdin.write(JSON.stringify(orden) + '\n')
      })
  )
  filaWin = tarea.catch(() => {})
  return tarea
}

let ventanaWin = 0 // ventana con la que se trabaja (la última que se vio)
// Lo que la persona tenía antes de que LabCel tomara el control: al terminar se le regresa (devolverFoco).
let persona = null
async function verWin(filtro, alFrente = true) {
  const n = nutWin()
  const r = await pedirWin({ tipo: 'ver', ventana: filtro, activa: n.getActiveWindow(), excluir: EXCLUIR })
  ventanaWin = Number(r.hwnd) || 0
  // Leer una ventana por su nombre no la trae al frente: la persona sigue trabajando en lo suyo.
  if (alFrente) await alFrenteWin()
  // Si Windows escala la pantalla distinto para la accesibilidad y para el ratón, se ajustan las posiciones.
  const p = n.getScreenSize()
  const f = r.ancho ? p.width / r.ancho : 1
  const elementos = (Array.isArray(r.elementos) ? r.elementos : r.elementos ? [r.elementos] : []).map((e) =>
    Math.abs(f - 1) > 0.01 ? { ...e, x: Math.round(e.x * f), y: Math.round(e.y * f) } : e
  )
  return { ventana: r.ventana, app: r.app, ancho: p.width, alto: p.height, elementos }
}
async function alFrenteWin() {
  if (!ventanaWin) return
  const n = nutWin()
  const activa = n.getActiveWindow()
  if (activa === ventanaWin) return
  if (!persona) persona = { ventana: activa, raton: n.getMousePos() }
  try {
    n.focusWindow(ventanaWin)
  } catch {
    ventanaWin = 0 // ya se cerró
    return
  }
  await esperar(250)
}

// Mover el ratón a la vista (no de golpe), para que la persona vea a dónde va.
async function moverWin(n, x, y) {
  let desde
  try {
    desde = n.getMousePos()
  } catch {}
  const d = desde ? Math.hypot(x - desde.x, y - desde.y) : 0
  if (d > 4) {
    const pasos = Math.min(30, Math.max(8, Math.round(d / 40)))
    for (let i = 1; i < pasos; i++) {
      const t = i / pasos
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2 // empieza y termina suave
      n.moveMouse(Math.round(desde.x + (x - desde.x) * e), Math.round(desde.y + (y - desde.y) * e))
      await esperar(12)
    }
  }
  n.moveMouse(x, y)
}

// Teclas al formato del componente («Control+a» → tecla «a» con «control»).
const TECLAS_WIN = {
  Enter: 'enter', Tab: 'tab', Escape: 'escape', Backspace: 'backspace', Delete: 'delete', Insert: 'insert',
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Home: 'home', End: 'end',
  PageUp: 'pageup', PageDown: 'pagedown', Space: 'space',
}
const MODS_WIN = { control: 'control', ctrl: 'control', controlormeta: 'control', meta: 'control', alt: 'alt', shift: 'shift' }
function teclaWin(tecla) {
  const partes = String(tecla).split('+')
  const base = partes.pop()
  const mods = partes.map((m) => {
    const s = MODS_WIN[m.toLowerCase()]
    if (!s) throw new Error(`Modificador no válido: ${m}`)
    return s
  })
  let k = TECLAS_WIN[base]
  if (!k && /^F([1-9]|1[0-2])$/.test(base)) k = base.toLowerCase()
  if (!k && base.length === 1) k = base.toLowerCase()
  if (!k) throw new Error(`Tecla no válida: ${base}`)
  return { tecla: k, mods }
}
// Portapapeles: dentro de la app, el de Electron; si el agente corre suelto, Get/Set-Clipboard de PowerShell
// (el texto va en una variable de entorno, nunca pegado dentro del comando).
function portapapelesWin() {
  if (process.versions.electron) {
    try {
      const { clipboard } = require('electron')
      if (clipboard?.readText) {
        return {
          guardar: async () => {
            const texto = clipboard.readText()
            const imagen = texto ? null : clipboard.readImage()
            return { texto, imagen: imagen && !imagen.isEmpty() ? imagen : null }
          },
          poner: async (t) => clipboard.writeText(t),
          devolver: async (g) => (g.imagen ? clipboard.writeImage(g.imagen) : g.texto ? clipboard.writeText(g.texto) : clipboard.clear()),
        }
      }
    } catch {}
  }
  const ps = (cmd, env = {}) =>
    new Promise((ok, mal) =>
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true, timeout: 15000, env: { ...process.env, ...env } }, (e, salida) =>
        e ? mal(e) : ok(String(salida))
      )
    )
  return {
    guardar: async () => ({ texto: (await ps('[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-Clipboard -Raw').catch(() => '')).replace(/\r?\n$/, '') }),
    poner: (t) => ps('Set-Clipboard -Value $env:LABCEL_TEXTO', { LABCEL_TEXTO: t }),
    devolver: (g) => (g.texto ? ps('Set-Clipboard -Value $env:LABCEL_TEXTO', { LABCEL_TEXTO: g.texto }) : Promise.resolve()),
  }
}
// Escribe con el teclado; las líneas con acentos u otros símbolos que el teclado no tiene directo (á, ü, €…) se pegan
// con el portapapeles y luego se deja lo que había. Cada salto de línea es un Enter.
async function textoWin(t) {
  const n = nutWin()
  await alFrenteWin()
  const lineas = String(t).replace(/\r/g, '').split('\n')
  const pp = lineas.some((l) => /[^\x20-\x7e]/.test(l)) ? portapapelesWin() : null
  const guardado = pp ? await pp.guardar() : null
  try {
    for (let i = 0; i < lineas.length; i++) {
      const l = lineas[i]
      if (l && pp && /[^\x20-\x7e]/.test(l)) {
        await pp.poner(l)
        n.keyTap('v', ['control'])
        await esperar(200)
      } else if (l) n.typeString(l)
      if (i < lineas.length - 1) n.keyTap('enter')
    }
  } finally {
    if (pp) await pp.devolver(guardado).catch(() => {})
  }
  await esperar(150)
  return { ok: true }
}

// Captura: el componente da la pantalla en BGRA; se reduce (promedio por bloques) y se guarda como PNG con zlib.
const TABLA_CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = TABLA_CRC[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function trozoPng(tipo, datos) {
  const largo = Buffer.alloc(4)
  largo.writeUInt32BE(datos.length)
  const cuerpo = Buffer.concat([Buffer.from(tipo, 'ascii'), datos])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(cuerpo))
  return Buffer.concat([largo, cuerpo, crc])
}
// bgra: Buffer con 4 bytes por punto (azul, verde, rojo, alfa), «paso» bytes por fila. Devuelve { png, ancho, alto, escala }.
function pngReducido(bgra, ancho, alto, paso, max = 1366) {
  const escala = Math.max(1, ancho / max)
  const w = Math.max(1, Math.round(ancho / escala))
  const h = Math.max(1, Math.round(alto / escala))
  const filas = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * escala)
    const y1 = Math.max(y0 + 1, Math.min(alto, Math.floor((y + 1) * escala)))
    const base = y * (w * 3 + 1)
    filas[base] = 0 // sin filtro
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * escala)
      const x1 = Math.max(x0 + 1, Math.min(ancho, Math.floor((x + 1) * escala)))
      let r = 0, g = 0, b = 0, n = 0
      for (let yy = y0; yy < y1; yy++) {
        let i = yy * paso + x0 * 4
        for (let xx = x0; xx < x1; xx++, i += 4) {
          b += bgra[i]
          g += bgra[i + 1]
          r += bgra[i + 2]
          n++
        }
      }
      const o = base + 1 + x * 3
      filas[o] = Math.round(r / n)
      filas[o + 1] = Math.round(g / n)
      filas[o + 2] = Math.round(b / n)
    }
  }
  const cabeza = Buffer.alloc(13)
  cabeza.writeUInt32BE(w, 0)
  cabeza.writeUInt32BE(h, 4)
  cabeza[8] = 8 // bits por canal
  cabeza[9] = 2 // RGB
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    trozoPng('IHDR', cabeza),
    trozoPng('IDAT', zlib.deflateSync(filas, { level: 6 })),
    trozoPng('IEND', Buffer.alloc(0)),
  ])
  return { png, ancho: w, alto: h, escala: Math.round(escala * 1000) / 1000 }
}
async function capturaWin() {
  const n = nutWin()
  await alFrenteWin()
  const c = n.screen.capture()
  const p = n.getScreenSize()
  const r = pngReducido(c.image, c.width, c.height, c.byteWidth)
  // Si la captura salió en otra escala que el ratón, la «escala» lleva de la imagen a la posición del ratón.
  const escala = Math.round((p.width / r.ancho) * 1000) / 1000
  return { imagen: r.png.toString('base64'), formato: 'png', ancho: r.ancho, alto: r.alto, escala }
}

// ---------------------------------------------------------------------------------------------------------------
// Mac: osascript -l JavaScript. Necesita permisos de Accesibilidad (ver y controlar) y Grabación de pantalla (captura).
const PERMISO_MAC =
  'macOS no dio permiso. En la app LabCel IA abre el menú «LabCel IA → Permisos de la Mac…» y da los que falten (o en Ajustes del Sistema → Privacidad y seguridad → Accesibilidad y Grabación de pantalla, activa LabCel IA); luego vuelve a intentar.'
function jxa(cuerpo, args = {}) {
  const script = `function run(argv) { const a = JSON.parse(argv[0]); ${cuerpo} }`
  return new Promise((resolve, reject) => {
    execFile('osascript', ['-l', 'JavaScript', '-e', script, JSON.stringify(args)], { timeout: 45000, maxBuffer: 8 * 1024 * 1024 }, (e, salida, err) => {
      if (e) {
        const texto = String(err || e.message)
        return reject(new Error(/-1719|-25211|assistive|asistencia|not allowed|no tiene permiso/i.test(texto) ? PERMISO_MAC : texto.trim().slice(0, 300)))
      }
      try {
        resolve(JSON.parse(String(salida).trim() || '{}'))
      } catch {
        resolve({})
      }
    })
  })
}
let pidMac = null // app con la que se trabaja (la última que se vio)
const AL_FRENTE_MAC = `
  if (a.pid) { try { const p = Application('System Events').applicationProcesses.whose({ unixId: a.pid })[0]; if (!p.frontmost()) { p.frontmost = true; delay(0.25) } } catch (e) {} }`
const JXA_VER = `
  ObjC.import('CoreGraphics'); ObjC.import('AppKit')
  const ventanas = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1 | 16, 0))) || []
  let pid = null, app = '', titulo = ''
  for (const w of ventanas) {
    if (w.kCGWindowLayer !== 0 || a.excluir.includes(w.kCGWindowOwnerPID)) continue
    const b = w.kCGWindowBounds || {}
    if ((b.Width || 0) < 80 || (b.Height || 0) < 60) continue
    if (a.ventana && !((w.kCGWindowOwnerName || '') + ' ' + (w.kCGWindowName || '')).toLowerCase().includes(a.ventana)) continue
    pid = w.kCGWindowOwnerPID; app = w.kCGWindowOwnerName || ''; titulo = w.kCGWindowName || ''
    break
  }
  if (pid === null) throw new Error(a.ventana ? 'No encontré una ventana abierta que diga: ' + a.ventana : 'No encontré ninguna ventana abierta en la Mac.')
  const se = Application('System Events')
  const proc = se.applicationProcesses.whose({ unixId: pid })[0]
  try { if (!proc.frontmost()) { proc.frontmost = true; delay(0.25) } } catch (e) {}
  const elementos = []
  let ventana = null
  try { ventana = proc.windows[0]; titulo = ventana.name() || titulo } catch (e) {}
  if (ventana) {
    const cola = [ventana]
    let vistos = 0
    while (cola.length && vistos < 350 && elementos.length < 150) {
      const el = cola.shift(); vistos++
      let hijos = []
      try { hijos = el.uiElements() } catch (e) {}
      for (const h of hijos.slice(0, 80)) cola.push(h)
      if (vistos === 1) continue
      try {
        const rol = String(el.role() || '')
        let nombre = ''
        try { nombre = el.name() || '' } catch (e) {}
        if (!nombre) { try { nombre = el.description() || '' } catch (e) {} }
        nombre = String(nombre).replace(/\\s+/g, ' ').trim().slice(0, 80)
        const pos = el.position(), tam = el.size()
        if (tam[0] > 2 && tam[1] > 2 && (nombre || /Button|TextField|TextArea|CheckBox|RadioButton|MenuItem|PopUpButton|ComboBox|Link|Tab|Slider/.test(rol))) {
          let sub = ''
          try { sub = el.subrole() || '' } catch (e) {}
          elementos.push({ t: rol.replace(/^AX/, ''), n: nombre, x: Math.round(pos[0] + tam[0] / 2), y: Math.round(pos[1] + tam[1] / 2), p: /Secure/.test(sub) })
        }
      } catch (e) {}
    }
  }
  const marco = $.NSScreen.mainScreen.frame
  return JSON.stringify({ ventana: titulo, app, pid, ancho: Math.round(marco.size.width), alto: Math.round(marco.size.height), elementos })`
const JXA_CLIC = `${AL_FRENTE_MAC}
  ObjC.import('CoreGraphics')
  const p = $.CGPointMake(a.x, a.y)
  const derecho = a.boton === 'right'
  const tipos = derecho ? [3, 4] : [1, 2]
  const mov = $.CGEventCreateMouseEvent(null, 5, p, 0); $.CGEventPost(0, mov); delay(0.04)
  for (let i = 1; i <= Math.max(1, a.veces || 1); i++) {
    for (const t of tipos) { const e = $.CGEventCreateMouseEvent(null, t, p, derecho ? 1 : 0); $.CGEventSetIntegerValueField(e, 1, i); $.CGEventPost(0, e) }
    delay(0.06)
  }
  delay(0.25)
  return '{"ok":true}'`
const JXA_RUEDA = `${AL_FRENTE_MAC}
  ObjC.import('CoreGraphics')
  $.CGEventPost(0, $.CGEventCreateMouseEvent(null, 5, $.CGPointMake(a.x, a.y), 0)); delay(0.04)
  try { $.CGEventPost(0, $.CGEventCreateScrollWheelEvent2(null, 1, 1, -3 * a.muescas, 0, 0)) }
  catch (e) { const se = Application('System Events'); for (let i = 0; i < Math.abs(a.muescas); i++) se.keyCode(a.muescas > 0 ? 125 : 126) }
  delay(0.2)
  return '{"ok":true}'`
const JXA_TECLAS = `${AL_FRENTE_MAC}
  const se = Application('System Events')
  if (a.texto !== undefined) {
    const lineas = String(a.texto).split('\\n')
    lineas.forEach((l, i) => { if (l) se.keystroke(l); if (i < lineas.length - 1) se.keyCode(36) })
  } else if (a.codigo !== undefined) se.keyCode(a.codigo, { using: a.mods })
  else se.keystroke(a.letra, { using: a.mods })
  delay(0.15)
  return '{"ok":true}'`
const CODIGOS_MAC = {
  Enter: 36, Tab: 48, Escape: 53, Backspace: 51, Delete: 117, ArrowLeft: 123, ArrowRight: 124, ArrowDown: 125, ArrowUp: 126,
  Home: 115, End: 119, PageUp: 116, PageDown: 121, Space: 49,
  F1: 122, F2: 120, F3: 99, F4: 118, F5: 96, F6: 97, F7: 98, F8: 100, F9: 101, F10: 109, F11: 103, F12: 111,
}
const MODS_MAC = { control: 'control down', ctrl: 'control down', meta: 'command down', command: 'command down', cmd: 'command down', controlormeta: 'command down', alt: 'option down', option: 'option down', shift: 'shift down' }
function teclaMac(tecla) {
  const partes = String(tecla).split('+')
  const base = partes.pop()
  const mods = partes.map((m) => {
    const s = MODS_MAC[m.toLowerCase()]
    if (!s) throw new Error(`Modificador no válido: ${m}`)
    return s
  })
  if (CODIGOS_MAC[base] !== undefined) return { codigo: CODIGOS_MAC[base], mods }
  if (base.length === 1) return { letra: base.toLowerCase(), mods }
  throw new Error(`Tecla no válida: ${base}`)
}
function capturaMac() {
  const archivo = path.join(os.tmpdir(), `labcel-pantalla-${process.pid}-${Date.now()}.jpg`)
  const correr = (cmd, args) => new Promise((ok, mal) => execFile(cmd, args, { timeout: 30000 }, (e, _s, err) => (e ? mal(new Error(String(err || e.message).trim() || PERMISO_MAC)) : ok())))
  return (async () => {
    try {
      await correr('screencapture', ['-x', '-t', 'jpg', archivo])
      const original = await jxa(`ObjC.import('AppKit'); const r = $.NSImageRep.imageRepWithContentsOfFile(a.f); return JSON.stringify({ w: r.pixelsWide, h: r.pixelsHigh })`, { f: archivo })
      await correr('sips', ['-Z', '1366', '-s', 'formatOptions', '60', archivo])
      const chica = await jxa(`ObjC.import('AppKit'); const r = $.NSImageRep.imageRepWithContentsOfFile(a.f); return JSON.stringify({ w: r.pixelsWide, h: r.pixelsHigh })`, { f: archivo })
      const puntos = await jxa(`ObjC.import('AppKit'); const m = $.NSScreen.mainScreen.frame; return JSON.stringify({ w: m.size.width })`)
      return { imagen: fs.readFileSync(archivo).toString('base64'), formato: 'jpg', ancho: chica.w, alto: chica.h, escala: Math.round(((puntos.w || original.w) / (chica.w || 1)) * 1000) / 1000 }
    } finally {
      fs.rmSync(archivo, { force: true })
    }
  })()
}

// ---------------------------------------------------------------------------------------------------------------
const win = process.platform === 'win32'
const mac = process.platform === 'darwin'
const noDisponible = () => {
  throw new Error('Ver y controlar la pantalla funciona en Windows y Mac.')
}
const num = (v, nombre) => {
  const n = Number(v)
  if (!Number.isFinite(n)) throw new Error(`Falta ${nombre}`)
  return Math.round(n)
}

module.exports = {
  // { ventana, app, ancho, alto, elementos: [{ t, n, x, y, p }] }
  // ventana (opcional): parte del título o del nombre de la app a usar; si no, la que está al frente.
  async ver({ ventana = '', alFrente = true } = {}) {
    const filtro = String(ventana || '').trim().slice(0, 80)
    if (win) return verWin(filtro, alFrente || !filtro)
    if (mac) {
      const r = await jxa(JXA_VER, { excluir: EXCLUIR, ventana: filtro.toLowerCase() })
      pidMac = r.pid || null
      return r
    }
    return noDisponible()
  },
  // { imagen (base64), formato (png o jpg), ancho, alto, escala (pantalla / imagen) }
  async captura() {
    if (win) return capturaWin()
    if (mac) return capturaMac()
    return noDisponible()
  },
  async clic({ x, y, boton = 'left', veces = 1 }) {
    const o = { x: num(x, 'x'), y: num(y, 'y'), boton: boton === 'right' ? 'right' : 'left', veces: Math.min(3, Math.max(1, Number(veces) || 1)) }
    if (win) {
      const n = nutWin()
      await alFrenteWin()
      await moverWin(n, o.x, o.y)
      await esperar(60)
      if (o.veces === 2) n.mouseClick(o.boton, true)
      else for (let i = 0; i < o.veces; i++) n.mouseClick(o.boton, false)
      await esperar(250)
      return { ok: true }
    }
    if (mac) return jxa(JXA_CLIC, { ...o, pid: pidMac })
    return noDisponible()
  },
  async rueda({ x, y, muescas = 3 }) {
    const o = { x: num(x, 'x'), y: num(y, 'y'), muescas: Math.max(-30, Math.min(30, Math.round(Number(muescas) || 0))) }
    if (win) {
      const n = nutWin()
      await alFrenteWin()
      await moverWin(n, o.x, o.y)
      n.scrollMouse(0, -120 * o.muescas)
      await esperar(200)
      return { ok: true }
    }
    if (mac) return jxa(JXA_RUEDA, { ...o, pid: pidMac })
    return noDisponible()
  },
  async texto(texto) {
    const t = String(texto ?? '').slice(0, 5000)
    if (win) return textoWin(t)
    if (mac) return jxa(JXA_TECLAS, { texto: t, pid: pidMac })
    return noDisponible()
  },
  async tecla(tecla) {
    if (!/^([A-Za-z]+\+){0,3}([A-Za-z0-9]+|[^\sA-Za-z0-9])$/.test(String(tecla)) || String(tecla).length > 40) throw new Error('Tecla no válida')
    if (win) {
      const { tecla: k, mods } = teclaWin(tecla)
      await alFrenteWin()
      nutWin().keyTap(k, mods)
      await esperar(150)
      return { ok: true }
    }
    if (mac) return jxa(JXA_TECLAS, { ...teclaMac(tecla), pid: pidMac })
    return noDisponible()
  },
  // Al terminar una tanda de acciones: regresa la ventana (y el ratón) que la persona tenía, si no cambió ella misma.
  devolverFoco() {
    const p = persona
    persona = null
    if (!win || !p || !nut) return false
    try {
      if (nut.getActiveWindow() !== ventanaWin || !p.ventana) return false
      nut.focusWindow(p.ventana)
      if (p.raton) nut.moveMouse(p.raton.x, p.raton.y)
      return true
    } catch {
      return false
    }
  },
  cerrar() {
    ayudante?.hijo.kill()
    ayudante = null
  },
  // Para pruebas.
  _teclaWin: teclaWin,
  _teclaMac: teclaMac,
  _pngReducido: pngReducido,
}
