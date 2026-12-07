#!/usr/bin/env node
// Agente de PC de LabCel IA (estilo «cowork»): deja que el asistente de la persona use SU computadora:
// comandos, archivos y abrir programas/URLs. Normalmente lo arranca la app de escritorio («Mi PC» →
// «Conectar esta PC»). También corre solo, sin la app (Node 18+, sin dependencias):
//
//   node agente-pc.js --servidor https://mi-servidor --llave pc_XXXX   (la primera vez)
//   node agente-pc.js                                                  (después; se guarda en ~/.labcel-pc.json)
// Opciones:  --confirmar     pregunta aquí (s/n) antes de cada comando, escritura o apertura
//            --solo-lectura  solo deja leer y listar
//
// Seguridad: la PC llama al servidor (no abre puertos). El servidor ya pide el «sí» en la app antes de acciones
// peligrosas; «confirmar» agrega un segundo candado local. Todo queda en ~/.labcel-pc.log.
// Nunca entrega archivos de llaves/secretos (.env, *.pem, id_rsa, credenciales…).
'use strict'
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn } = require('child_process')

const CONFIG = path.join(os.homedir(), '.labcel-pc.json')
const BITACORA = path.join(os.homedir(), '.labcel-pc.log')
const MAX_SALIDA = 200 * 1024
const RX_SECRETO = /(^|[\\/])(\.env(\..*)?|id_rsa|id_ed25519|.*\.pem|.*\.key|.*\.p12|credentials?(\.json)?|\.npmrc|\.labcel-pc\.json|secreto\.key)$/i

const anotar = (t) => {
  try {
    fs.appendFileSync(BITACORA, `${new Date().toISOString()} ${t}\n`)
  } catch {}
}

function correr(comando) {
  return new Promise((resolve) => {
    const win = process.platform === 'win32'
    const hijo = win
      ? spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${comando}`], { windowsHide: true })
      : spawn(process.env.SHELL || '/bin/bash', ['-lc', comando])
    let salida = ''
    const juntar = (d) => {
      if (salida.length < MAX_SALIDA) salida += d.toString('utf8')
    }
    hijo.stdout.on('data', juntar)
    hijo.stderr.on('data', juntar)
    const t = setTimeout(() => hijo.kill(), 90000)
    hijo.on('close', (codigo) => {
      clearTimeout(t)
      resolve({ salida: `${salida.slice(0, MAX_SALIDA)}${codigo ? `\n(código de salida ${codigo})` : ''}` })
    })
    hijo.on('error', (e) => resolve({ error: e.message }))
  })
}

function esRutaDeCodigo(ruta) {
  let resuelta = path.resolve(ruta)
  const sufijos = []
  while (!fs.existsSync(resuelta)) {
    const padre = path.dirname(resuelta)
    if (padre === resuelta) return false
    sufijos.unshift(path.basename(resuelta))
    resuelta = padre
  }
  try {
    resuelta = path.resolve(fs.realpathSync(resuelta), ...sufijos)
  } catch {
    return false
  }
  let actual = resuelta
  while (true) {
    if (esHarness(actual)) return true
    for (const gitdir of directoriosGit(actual)) {
      for (const config of [path.join(gitdir, 'config'), path.join(gitdir, 'config.worktree')]) {
        try {
          if (configPermitido(config) && fs.statSync(config).isFile() && (remotoGithub(fs.readFileSync(config, 'utf8')) || rutasIncluidas(config))) return true
        } catch {}
      }
    }
    const padre = path.dirname(actual)
    if (padre === actual) return false
    actual = padre
  }
}

function esHarness(actual) {
  try {
    const paquete = JSON.parse(fs.readFileSync(path.join(actual, 'package.json'), 'utf8'))
    return paquete.name === 'labcel-ia' || paquete.labcelHarness === true
  } catch { return false }
}

function gitConfigEntradas(configuraciones) {
  const remotos = []
  const reescrituras = []
  for (const contenido of configuraciones) {
    let seccion = ''
    for (const linea of contenido.split(/\r?\n/)) {
      const cabecera = /^\s*\[([^\]]+)\]/.exec(linea)
      if (cabecera) { seccion = cabecera[1].trim(); continue }
      const asignacion = /^\s*([\w.-]+)\s*=\s*(.*?)\s*(?:[#;].*)?$/.exec(linea)
      if (!asignacion) continue
      const clave = asignacion[1].toLowerCase()
      const remoto = /^remote\s+"((?:\\.|[^"])*)"$/i.exec(seccion)
      const url = /^url\s+"((?:\\.|[^"])*)"$/i.exec(seccion)
      if (remoto && clave === 'url') remotos.push(asignacion[2].trim())
      if (url && (clave === 'insteadof' || clave === 'pushinsteadof')) {
        const base = url[1].replace(/\\([\\"])/g, '$1')
        for (const prefijo of asignacion[2].split(/\s+/).filter(Boolean)) reescrituras.push({ base, prefijo })
      }
    }
  }
  return { remotos, reescrituras }
}

function remotoGithub(configuraciones) {
  const { remotos, reescrituras } = gitConfigEntradas(Array.isArray(configuraciones) ? configuraciones : [configuraciones])
  return remotos.some((remoto) => {
    let url = remoto
    // Git aplica la regla cuyo prefijo sea más largo; solo se necesita comprobar el destino,
    // nunca registrar ni devolver el URL, que puede contener credenciales.
    const regla = reescrituras.filter((r) => url.startsWith(r.prefijo)).sort((a, b) => b.prefijo.length - a.prefijo.length)[0]
    if (regla) url = regla.base + url.slice(regla.prefijo.length)
    return /(?:^|[@/:])github\.com(?:[/:]|$)/i.test(url)
  })
}

const RUTAS_CONFIG_PROHIBIDAS = /(^|[\\/])(secretos?|\.env[^\\/]*|\.ssh|\.gnupg|\.aws|\.azure|\.kube|\.docker|\.claude[\\/]settings|credentials[^\\/]*|[^\\/]*(token|llave|key)[^\\/]*|[^\\/]*\.(pem|p12|pfx|key)|\.password-store|\.config[\\/](gcloud|gh|1password|bitwarden|keepassxc)|keyrings|[^\\/]*vault[^\\/]*|[^\\/]*keychain[^\\/]*|inferno|whatsapp|telegram|session|sesion)($|[\\/])/i

function configPermitido(ruta) {
  return !RUTAS_CONFIG_PROHIBIDAS.test(path.resolve(ruta))
}

function rutasIncluidas(configPath) {
  const resultado = leerConfiguracionIncluida(configPath)
  return resultado.forzada || remotoGithub(resultado.configuraciones)
}

function leerConfiguracionIncluida(configPath, activos = new Set(), profundidad = 0) {
  if (profundidad >= 10) return { configuraciones: [], forzada: true }
  let real
  try {
    real = fs.realpathSync(configPath)
    if (!configPermitido(real)) return { configuraciones: [], forzada: false }
    if (activos.has(real)) return { configuraciones: [], forzada: true }
    activos.add(real)
  } catch { return { configuraciones: [], forzada: false } }
  let contenido
  try { contenido = fs.readFileSync(real, 'utf8') } catch { activos.delete(real); return { configuraciones: [], forzada: false } }
  const configuraciones = [contenido]
  let seccion = ''
  for (const linea of contenido.split(/\r?\n/)) {
    const cabecera = /^\s*\[([^\]]+)\]/.exec(linea)
    if (cabecera) { seccion = cabecera[1].trim().toLowerCase(); continue }
    if (!/^include(?:if\s+"[^"]*")?\s*$/i.test(seccion)) continue
    const asignacion = /^\s*path\s*=\s*(.*?)\s*(?:[#;].*)?$/i.exec(linea)
    if (!asignacion) continue
    let valor = asignacion[1].trim()
    if (valor.startsWith('"') && valor.endsWith('"')) valor = valor.slice(1, -1).replace(/\\(["\\])/g, '$1')
    if (!valor) continue
    const incluido = path.resolve(path.dirname(real), valor.replace(/^~/, os.homedir()))
    if (!configPermitido(incluido)) continue
    const resultado = leerConfiguracionIncluida(incluido, activos, profundidad + 1)
    configuraciones.push(...resultado.configuraciones)
    if (resultado.forzada) { activos.delete(real); return { configuraciones, forzada: true } }
  }
  activos.delete(real)
  return { configuraciones, forzada: false }
}

function directoriosGit(raiz) {
  const git = path.join(raiz, '.git')
  try {
    if (fs.statSync(git).isDirectory()) return [fs.realpathSync(git)]
    if (!fs.statSync(git).isFile()) return []
    const m = /^gitdir:\s*(.+)$/i.exec(fs.readFileSync(git, 'utf8').trim())
    if (!m) return []
    const gitdir = path.resolve(raiz, m[1])
    let comun = gitdir
    try { comun = path.resolve(gitdir, fs.readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim()) } catch {}
    return [...new Set([gitdir, comun])]
  } catch {
    return []
  }
}

const describir = (o) =>
  o.tipo === 'comando' ? `Ejecutar comando:\n${o.comando}` : o.tipo === 'escribir' ? `Escribir el archivo:\n${o.ruta}` : `Abrir:\n${o.objetivo}`

// opciones: { soloLectura, confirmar: async (descripcion) => boolean }
async function ejecutar(o, opciones = {}) {
  const ruta = o.ruta ? path.resolve(o.ruta) : null
  if (ruta && RX_SECRETO.test(ruta)) return { error: 'Ese archivo parece de llaves o secretos: el agente no lo toca.' }
  const escribe = ['comando', 'escribir', 'abrir'].includes(o.tipo)
  if (escribe && opciones.soloLectura) return { error: 'Este agente está en modo solo lectura.' }
  if (escribe && opciones.confirmar && !(await opciones.confirmar(describir(o)))) return { error: 'La persona no lo permitió en su PC.' }
  switch (o.tipo) {
    case 'comando':
      return correr(String(o.comando))
    case 'leer': {
      const st = fs.statSync(ruta)
      if (st.size > 2 * 1024 * 1024) return { error: 'Archivo de más de 2 MB.' }
      return { salida: fs.readFileSync(ruta, 'utf8') }
    }
    case 'listar':
      return {
        salida: fs
          .readdirSync(ruta, { withFileTypes: true })
          .slice(0, 500)
          .map((e) => {
            if (e.isDirectory()) return e.name + '/'
            try {
              return `${e.name}  (${Math.round(fs.statSync(path.join(ruta, e.name)).size / 1024)} KB)`
            } catch {
              return e.name
            }
          })
          .join('\n'),
      }
    case 'escribir':
      fs.mkdirSync(path.dirname(ruta), { recursive: true })
      fs.writeFileSync(ruta, String(o.contenido ?? ''))
      return { salida: `Guardado ${ruta}` }
    case 'comprobar_codigo':
      // Solo consulta .git/config en ancestros; no ejecuta comandos ni devuelve su contenido.
      return { salida: String(esRutaDeCodigo(ruta)) }
    case 'abrir': {
      const obj = String(o.objetivo)
      if (process.platform === 'win32') spawn('cmd.exe', ['/c', 'start', '""', obj], { detached: true, windowsHide: true }).unref()
      else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [obj], { detached: true }).unref()
      return { salida: `Abierto: ${obj}` }
    }
    default:
      return { error: `Orden desconocida: ${o.tipo}` }
  }
}

// Ciclo de escucha: pide órdenes al servidor (long-poll), las hace y devuelve el resultado.
// alEstado(texto) recibe avisos para mostrar; detener() lo para.
function crearAgente({ servidor, llave, soloLectura = false, confirmar = null, alEstado = () => {} }) {
  const BASE = String(servidor).replace(/\/+$/, '')
  let vivo = true
  let control = null
  let estado = 'conectando'
  const avisar = (e, texto) => {
    estado = e
    alEstado(texto)
  }

  async function ciclo() {
    let espera = 1000
    avisar('conectado', `Conectado a ${BASE}`)
    while (vivo) {
      try {
        control = new AbortController()
        const t = setTimeout(() => control.abort(), 60000)
        const r = await fetch(`${BASE}/api/puente/orden`, {
          headers: { authorization: `Bearer ${llave}`, 'x-sistema': `${process.platform} ${os.release()}`, 'x-equipo': os.hostname() },
          signal: control.signal,
        }).finally(() => clearTimeout(t))
        if (r.status === 401) {
          avisar('llave', 'La llave ya no sirve: vuelve a pulsar «Conectar esta PC».')
          vivo = false
          break
        }
        if (estado !== 'conectado') avisar('conectado', `Conectado a ${BASE}`)
        espera = 1000
        if (r.status === 204) continue
        if (!r.ok) throw new Error(`servidor ${r.status}`)
        const orden = await r.json()
        anotar(`orden ${orden.tipo} ${orden.comando || orden.ruta || orden.objetivo || ''}`)
        alEstado(`→ ${orden.tipo}: ${orden.comando || orden.ruta || orden.objetivo || ''}`)
        let resultado
        try {
          resultado = await ejecutar(orden, { soloLectura, confirmar })
        } catch (e) {
          resultado = { error: e.message }
        }
        anotar(`resultado ${orden.id} ${resultado.error ? 'ERROR ' + resultado.error : 'ok'}`)
        await fetch(`${BASE}/api/puente/resultado`, {
          method: 'POST',
          headers: { authorization: `Bearer ${llave}`, 'content-type': 'application/json' },
          body: JSON.stringify({ id: orden.id, resultado }),
        })
      } catch (e) {
        if (!vivo) break
        if (e.name === 'AbortError') continue
        avisar('sin_conexion', `Sin conexión (${e.message}); reintento en ${Math.round(espera / 1000)} s`)
        await new Promise((r) => setTimeout(r, espera))
        espera = Math.min(espera * 2, 30000)
      }
    }
    if (estado !== 'llave') avisar('detenido', 'Desconectado')
  }

  ciclo()
  return {
    detener() {
      vivo = false
      control?.abort()
    },
    get estado() {
      return estado
    },
  }
}

module.exports = { ejecutar, crearAgente, RX_SECRETO, esRutaDeCodigo }

// ---------- uso por línea de comandos ----------
if (require.main === module) {
  const args = process.argv.slice(2)
  const valor = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined)
  let conf = {}
  try {
    conf = JSON.parse(fs.readFileSync(CONFIG, 'utf8'))
  } catch {}
  if (valor('--servidor')) conf.servidor = valor('--servidor')
  if (valor('--llave')) conf.llave = valor('--llave')
  if (!conf.servidor || !conf.llave) {
    console.error('Falta --servidor y --llave (la llave se genera en la app, pestaña «Mi PC»).')
    process.exit(2)
  }
  fs.writeFileSync(CONFIG, JSON.stringify(conf, null, 2), { mode: 0o600 })
  const readline = require('readline')
  const preguntar = (texto) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
    return new Promise((r) => rl.question(`${texto}\n¿Permitir? (s/n) `, (x) => (rl.close(), r(/^s/i.test(x.trim())))))
  }
  console.log('Agente de PC de LabCel IA. Deja esta ventana abierta (Ctrl+C para salir).')
  crearAgente({
    servidor: conf.servidor,
    llave: conf.llave,
    soloLectura: args.includes('--solo-lectura'),
    confirmar: args.includes('--confirmar') ? preguntar : null,
    alEstado: (t) => console.log(t),
  })
}
