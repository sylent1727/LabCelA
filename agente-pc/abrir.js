// Abrir programas, archivos y páginas en la PC (1.29). Antes era un «start» a ciegas: si el nombre no era un comando
// (p. ej. «Opera GX») Windows no hacía nada o mostraba un aviso, y la IA creía que ya estaba abierto.
// Ahora: busca el programa (navegadores conocidos y accesos del menú Inicio), abre una página EN el navegador que se
// pida (con), rechaza direcciones internas de navegador (opera://, chrome://…) y, si no lo encuentra, lo dice con
// nombres parecidos para que la IA corrija.
'use strict'
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn, spawnSync } = require('child_process')

const ESQUEMAS = ['http', 'https', 'mailto', 'file']
const quitarAcentos = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
const normal = (t) => quitarAcentos(String(t || '').toLowerCase()).replace(/[^a-z0-9]/g, '')

// Navegadores y dónde suelen estar en Windows (variables de entorno entre %).
const CONOCIDOS_WIN = [
  { nombres: ['operagx', 'operagxbrowser'], rutas: ['%LOCALAPPDATA%\\Programs\\Opera GX\\opera.exe', '%LOCALAPPDATA%\\Programs\\Opera GX\\launcher.exe', '%ProgramFiles%\\Opera GX\\opera.exe'] },
  { nombres: ['opera', 'operabrowser'], rutas: ['%LOCALAPPDATA%\\Programs\\Opera\\opera.exe', '%LOCALAPPDATA%\\Programs\\Opera\\launcher.exe', '%ProgramFiles%\\Opera\\opera.exe'] },
  { nombres: ['chrome', 'googlechrome'], rutas: ['%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe', '%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe', '%LOCALAPPDATA%\\Google\\Chrome\\Application\\chrome.exe'] },
  { nombres: ['edge', 'msedge', 'microsoftedge'], rutas: ['%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe', '%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe'] },
  { nombres: ['firefox', 'mozillafirefox'], rutas: ['%ProgramFiles%\\Mozilla Firefox\\firefox.exe', '%ProgramFiles(x86)%\\Mozilla Firefox\\firefox.exe'] },
  { nombres: ['brave', 'bravebrowser'], rutas: ['%ProgramFiles%\\BraveSoftware\\Brave-Browser\\Application\\brave.exe', '%LOCALAPPDATA%\\BraveSoftware\\Brave-Browser\\Application\\brave.exe'] },
]

// Qué es lo que se pide abrir.
function tipoDe(objetivo) {
  const esquema = /^([a-z][a-z0-9+.-]*):\/\//i.exec(objetivo)?.[1]?.toLowerCase() || (/^mailto:/i.test(objetivo) ? 'mailto' : null)
  if (esquema) return ESQUEMAS.includes(esquema) ? 'url' : 'interna'
  if (/^www\.|^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(objetivo) && !/\.(exe|lnk|bat|cmd|ps1|txt|pdf|docx?|xlsx?|pptx?|csv|png|jpe?g)$/i.test(objetivo)) return 'web-sin-https'
  if (/^([a-z]:[\\/]|\\\\|\/|~[\\/])/i.test(objetivo)) return 'ruta'
  return 'programa'
}

function crearAbridor({ plataforma = process.platform, entorno = process.env, sistema = fs, lanzar, existeComando, abrirMac } = {}) {
  lanzar ||= (comando, args) => spawn(comando, args, { detached: true, windowsHide: true, stdio: 'ignore' }).unref()
  existeComando ||= (nombre) => spawnSync(plataforma === 'win32' ? 'where' : 'which', [nombre], { windowsHide: true, timeout: 5000 }).status === 0
  abrirMac ||= (args) => {
    const r = spawnSync('open', args, { timeout: 15000, encoding: 'utf8' })
    if (r.status !== 0) throw new Error((r.stderr || '').trim() || 'macOS no pudo abrirlo')
  }
  // Rutas con las reglas del sistema de la PC (no del que corre el código: las pruebas corren también en Mac).
  const rutas = plataforma === 'win32' ? path.win32 : path.posix
  const expandir = (r) => r.replace(/%([^%]+)%/g, (_, v) => entorno[v] ?? entorno[Object.keys(entorno).find((k) => k.toLowerCase() === v.toLowerCase())] ?? `%${v}%`)
  const existe = (r) => {
    try {
      return sistema.statSync(r).isFile()
    } catch {
      return false
    }
  }

  // Accesos del menú Inicio (.lnk/.url), del usuario y de todos.
  function accesos() {
    const raices = [rutas.join(entorno.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'), rutas.join(entorno.ProgramData || entorno.PROGRAMDATA || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs')]
    const r = []
    const visitar = (dir, nivel) => {
      if (nivel > 3 || r.length > 2000) return
      let lista = []
      try {
        lista = sistema.readdirSync(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const e of lista) {
        const p = rutas.join(dir, e.name)
        if (e.isDirectory()) visitar(p, nivel + 1)
        else if (/\.(lnk|url)$/i.test(e.name)) r.push({ nombre: e.name.replace(/\.(lnk|url)$/i, ''), ruta: p })
      }
    }
    for (const d of raices) visitar(d, 0)
    return r
  }

  // { ruta } si encontró el programa; { parecidos } si no.
  function buscarPrograma(nombre) {
    const n = normal(nombre.replace(/\.exe$/i, ''))
    if (!n) return { parecidos: [] }
    if (plataforma === 'win32') {
      for (const c of CONOCIDOS_WIN) {
        if (!c.nombres.includes(n)) continue
        const ruta = c.rutas.map(expandir).find(existe)
        if (ruta) return { ruta }
      }
      const lista = accesos().filter((a) => !/desinstal|uninstall/i.test(a.nombre))
      const exacto = lista.find((a) => normal(a.nombre) === n) || lista.find((a) => normal(a.nombre).startsWith(n)) || lista.find((a) => normal(a.nombre).includes(n))
      if (exacto) return { ruta: exacto.ruta }
      const palabras = quitarAcentos(nombre.toLowerCase()).split(/[^a-z0-9]+/).filter((p) => p.length >= 3)
      const parecidos = [...new Set(lista.filter((a) => palabras.some((p) => normal(a.nombre).includes(p))).map((a) => a.nombre))].slice(0, 8)
      return { parecidos }
    }
    return { parecidos: [] }
  }

  const noEncontrado = (nombre, parecidos) =>
    new Error(
      `No encontré el programa «${nombre}» en esta PC.` +
        (parecidos?.length ? ` Parecidos en el menú Inicio: ${parecidos.join(', ')}.` : ' Usa el nombre como aparece en el menú Inicio.'),
    )

  // Abre en Windows: .exe directo con sus argumentos; accesos y lo demás con «start».
  function abrirWin(ruta, args = []) {
    if (/\.exe$/i.test(ruta)) lanzar(ruta, args)
    else lanzar('cmd.exe', ['/c', 'start', '""', ruta, ...args])
  }

  return {
    buscarPrograma,
    abrir({ objetivo, con }) {
      let obj = String(objetivo || '').trim()
      con = String(con || '').trim()
      if (!obj && !con) throw new Error('Falta qué abrir.')
      if (!obj) [obj, con] = [con, '']
      let tipo = tipoDe(obj)
      if (tipo === 'interna')
        throw new Error(
          `«${obj}» no es una dirección web normal (las páginas internas del navegador no se pueden abrir así). Para abrir una página en un navegador usa objetivo = la dirección https://… y con = el navegador, p. ej. objetivo «https://mail.google.com», con «Opera GX».`,
        )
      if (tipo === 'web-sin-https') {
        obj = 'https://' + obj
        tipo = 'url'
      }
      if (con && tipo === 'programa') throw new Error('«con» es para abrir una página o archivo con un programa; aquí objetivo no es ni una dirección ni una ruta.')

      if (plataforma === 'darwin') {
        if (con) abrirMac(['-a', con, obj])
        else abrirMac(tipo === 'programa' ? ['-a', obj] : [obj])
        return { salida: con ? `Abierto ${obj} con ${con}` : `Abierto: ${obj}` }
      }
      if (plataforma !== 'win32') {
        lanzar(con ? con : 'xdg-open', [obj])
        return { salida: con ? `Abierto ${obj} con ${con}` : `Abierto: ${obj}` }
      }

      if (con) {
        const p = buscarPrograma(con)
        if (!p.ruta) throw noEncontrado(con, p.parecidos)
        abrirWin(p.ruta, [obj])
        return { salida: `Abierto ${obj} con ${con} (${rutas.basename(p.ruta)}). Espera un momento a que cargue y míralo con pc_ver_pantalla.` }
      }
      if (tipo === 'url') {
        abrirWin(obj)
        return { salida: `Abierto en el navegador predeterminado: ${obj}` }
      }
      if (tipo === 'ruta') {
        const ruta = obj.replace(/^~(?=[\\/])/, os.homedir())
        if (!sistema.existsSync(ruta)) throw new Error(`No existe: ${obj}`)
        abrirWin(ruta)
        return { salida: `Abierto: ${obj}` }
      }
      // Un programa por nombre: primero lo que se conoce o está en el menú Inicio; si no, un comando (notepad, calc…).
      const p = buscarPrograma(obj)
      if (p.ruta) {
        abrirWin(p.ruta)
        return { salida: `Abierto: ${obj} (${rutas.basename(p.ruta)}). Espera un momento a que cargue y míralo con pc_ver_pantalla.` }
      }
      if (/^[\w.-]+$/.test(obj) && existeComando(obj)) {
        abrirWin(obj)
        return { salida: `Abierto: ${obj}` }
      }
      throw noEncontrado(obj, p.parecidos)
    },
  }
}

module.exports = { crearAbridor, tipoDe }
