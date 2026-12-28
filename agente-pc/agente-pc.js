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
// Ver y controlar la pantalla (se carga la primera vez que se usa).
let modPantalla = null
const pantalla = () => (modPantalla ||= require('./pantalla.js'))
let abridor = null
const abrirEnPc = (o) => (abridor ||= require('./abrir.js').crearAbridor()).abrir(o)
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
    try {
      const paquete = JSON.parse(fs.readFileSync(path.join(actual, 'package.json'), 'utf8'))
      if (paquete.name === 'labcel-ia' || paquete.labcelHarness === true) return true
    } catch {}
    for (const gitdir of directoriosGit(actual)) {
      let base = gitdir
      try { base = fs.realpathSync(gitdir) } catch {}
      for (const config of [path.join(gitdir, 'config'), path.join(gitdir, 'config.worktree')]) {
        for (const candidato of [config, ...rutasIncluidas(config, base)]) {
          try {
            if (fs.statSync(candidato).isFile() && remotoGithub(fs.readFileSync(candidato, 'utf8'))) return true
          } catch {}
        }
      }
    }
    const padre = path.dirname(actual)
    if (padre === actual) return false
    actual = padre
  }
}

const RUTAS_CONFIG_PROHIBIDAS = /(^|[\\/])(secretos?|\.env[^\\/]*|\.ssh|\.gnupg|\.aws|\.azure|\.kube|\.docker|\.claude[\\/]settings|credentials[^\\/]*|[^\\/]*(token|llave|key)[^\\/]*|[^\\/]*\.(pem|p12|pfx|key)|\.password-store|\.config[\\/](gcloud|gh|1password|bitwarden|keepassxc)|keyrings|[^\\/]*vault[^\\/]*|[^\\/]*keychain[^\\/]*|inferno|whatsapp|telegram|session|sesion|auth)($|[\\/])/i

// Se mira a dónde lleva desde la configuración del repo, no la ruta completa (1.43.1): con un proyecto en «monkey» o la
// cuenta «Keyla», «key» en la carpeta de arriba hacía que el repo no se reconociera como código.
function configPermitido(ruta, base) {
  return !RUTAS_CONFIG_PROHIBIDAS.test(path.relative(base, path.resolve(ruta)))
}

function remotoGithub(config) {
  return /(?:^|\s)url\s*=\s*[^\r\n]*github\.com(?:[/:]|\s|$)/im.test(config)
}

function rutasIncluidas(configPath, base, vistos = new Set()) {
  const encontrados = []
  let real
  try {
    real = fs.realpathSync(configPath)
    if (!configPermitido(real, base) || vistos.has(real)) return encontrados
    vistos.add(real)
  } catch {
    return encontrados
  }
  let contenido
  try { contenido = fs.readFileSync(real, 'utf8') } catch { return encontrados }
  let seccion = ''
  for (const linea of contenido.split(/\r?\n/)) {
    const cabecera = /^\s*\[([^\]]+)\]/.exec(linea)
    if (cabecera) {
      seccion = cabecera[1].trim().toLowerCase()
      continue
    }
    if (!/^include(?:if\s+"[^"]*")?\s*$/i.test(seccion)) continue
    const asignacion = /^\s*path\s*=\s*(.*?)\s*(?:[#;].*)?$/.exec(linea)
    if (!asignacion) continue
    let valor = asignacion[1].trim()
    if (valor.startsWith('"') && valor.endsWith('"')) valor = valor.slice(1, -1).replace(/\\(["\\])/g, '$1')
    if (!valor) continue
    const incluido = path.resolve(path.dirname(real), valor.replace(/^~/, os.homedir()))
    if (!configPermitido(incluido, base)) continue
    encontrados.push(incluido, ...rutasIncluidas(incluido, base, vistos))
  }
  return encontrados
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
  o.tipo === 'comando'
    ? `Ejecutar comando:\n${o.comando}`
    : o.tipo === 'escribir'
      ? `Escribir el archivo:\n${o.ruta}`
      : o.tipo === 'clic'
        ? `Dar ${o.veces > 1 ? 'doble ' : ''}clic${o.boton === 'right' ? ' derecho' : ''} en tu pantalla${o.nombre ? ` sobre «${o.nombre}»` : ''} (${o.x}, ${o.y})`
        : o.tipo === 'teclear'
          ? `Escribir en la app abierta:\n${String(o.texto).slice(0, 300)}`
          : o.tipo === 'tecla'
            ? `Presionar la tecla ${o.tecla}`
            : `Abrir:\n${o.objetivo}${o.con ? ` con ${o.con}` : ""}`

// opciones: { soloLectura, confirmar: async (descripcion) => boolean }
async function ejecutar(o, opciones = {}) {
  const ruta = o.ruta ? path.resolve(o.ruta) : null
  if (ruta && RX_SECRETO.test(ruta)) return { error: 'Ese archivo parece de llaves o secretos: el agente no lo toca.' }
  // Ver la pantalla es leer; clic, escribir y teclas son actuar.
  const escribe = ['comando', 'escribir', 'abrir', 'clic', 'teclear', 'tecla'].includes(o.tipo)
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
    case 'abrir':
      // Busca el programa de verdad y avisa si no está (antes era un «start» a ciegas).
      return abrirEnPc({ objetivo: o.objetivo, con: o.con })
    // --- pantalla (estilo cowork): ver la ventana al frente, clic, escribir y teclas ---
    case 'pantalla': {
      // Con el nombre de la ventana se lee sin traerla al frente (salvo que se pida la captura).
      const r = await pantalla().ver({ ventana: o.ventana, alFrente: !!o.imagen })
      if (o.imagen) {
        try {
          const c = await pantalla().captura()
          Object.assign(r, { imagen: c.imagen, formato: c.formato, escala: c.escala })
        } catch (e) {
          r.errorImagen = e.message
        }
      }
      return r
    }
    case 'clic':
      await pantalla().clic(o)
      return { salida: 'ok' }
    case 'rueda':
      await pantalla().rueda(o)
      return { salida: 'ok' }
    case 'teclear':
      await pantalla().texto(o.texto)
      return { salida: 'ok' }
    case 'tecla':
      await pantalla().tecla(o.tecla)
      return { salida: 'ok' }
    default:
      return { error: `Orden desconocida: ${o.tipo}` }
  }
}

// Ciclo de escucha: pide órdenes al servidor (long-poll), las hace y devuelve el resultado.
// alEstado(texto) recibe avisos para mostrar; detener() lo para.
// Una línea corta para el aviso naranja de la app (qué está haciendo ahora).
function textoAviso(o) {
  const corto = (t, n = 60) => { const v = String(t ?? '').replace(/\s+/g, ' ').trim(); return v.length > n ? v.slice(0, n - 1) + '…' : v }
  switch (o.tipo) {
    case 'aprobar': return 'Esperando tu permiso'
    case 'pantalla': return o.ventana ? `Revisando «${corto(o.ventana, 40)}»` : 'Revisando la pantalla'
    case 'clic': return o.nombre ? `Clic en «${corto(o.nombre, 40)}»` : 'Dando clic'
    case 'rueda': return 'Desplazando'
    case 'teclear': return 'Escribiendo'
    case 'tecla': return `Tecla ${corto(o.tecla, 30)}`
    case 'abrir': return `Abriendo ${corto(o.objetivo, 50)}`
    case 'comando': return 'Ejecutando un comando'
    case 'leer': case 'listar': return 'Revisando archivos'
    case 'escribir': return 'Guardando un archivo'
    default: return 'Trabajando'
  }
}

// alActividad(true, texto) al empezar cada orden; alActividad(false) cuando el servidor avisa que terminó la tarea
// (orden «fin_tanda») o, por si no avisa, tras ESPERA_LIBRE sin órdenes (la app quita el borde naranja y regresa la
// ventana y el ratón de la persona). Entre dos pasos la IA puede tardar varios segundos pensando: no se suelta antes.
const ESPERA_LIBRE = 45000
// alAprobar(texto) → Promise<true | false | null>: la app muestra la autorización encima de todo (null = se cerró sin
// contestar); alCerrarAprobacion() la quita si se contestó en otro lado. Mientras está abierta no se dan clics ni teclas
// (para que nada la conteste por la persona).
const ACCIONES_PANTALLA = ['clic', 'teclear', 'tecla', 'rueda']
function crearAgente({ servidor, llave, soloLectura = false, confirmar = null, alEstado = () => {}, alActividad = () => {}, esperaLibre = ESPERA_LIBRE, alAprobar = null, alCerrarAprobacion = () => {} }) {
  const BASE = String(servidor).replace(/\/+$/, '')
  let vivo = true
  let control = null
  let estado = 'conectando'
  let libre = null
  let aprobando = 0 // autorización abierta en pantalla (id) o 0
  // Sin órdenes un momento: se quita el aviso y se regresa la ventana que la persona tenía.
  function terminarTanda() {
    libre = null
    try {
      modPantalla?.devolverFoco?.()
    } catch {}
    try {
      alActividad(false)
    } catch {}
  }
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
        const contestar = (id, resultado) =>
          fetch(`${BASE}/api/puente/resultado`, {
            method: 'POST',
            headers: { authorization: `Bearer ${llave}`, 'content-type': 'application/json' },
            body: JSON.stringify({ id, resultado }),
          }).catch(() => {})
        if (orden.tipo === 'aprobar') {
          // No detiene la vuelta: la respuesta se manda cuando la persona conteste.
          if (!alAprobar) {
            await contestar(orden.id, { error: 'Esta PC no puede mostrar autorizaciones' })
            continue
          }
          const id = (aprobando = Number(orden.aprobacion) || 1)
          Promise.resolve()
            .then(() => alAprobar(String(orden.texto || '')))
            .catch(() => null)
            .then((si) => {
              if (aprobando === id) aprobando = 0
              return contestar(orden.id, typeof si === 'boolean' ? { si } : { error: 'Se cerró sin contestar' })
            })
          continue
        }
        if (orden.tipo === 'aprobar_cerrar') {
          if (!orden.aprobacion || Number(orden.aprobacion) === aprobando) {
            aprobando = 0
            try {
              alCerrarAprobacion()
            } catch {}
          }
          await contestar(orden.id, { salida: 'ok' })
          continue
        }
        if (aprobando && ACCIONES_PANTALLA.includes(orden.tipo)) {
          await contestar(orden.id, { error: 'Hay una autorización en la pantalla esperando a la persona: espera su respuesta.' })
          continue
        }
        if (orden.tipo === 'fin_tanda') {
          if (libre) {
            clearTimeout(libre)
            terminarTanda()
          }
          await fetch(`${BASE}/api/puente/resultado`, {
            method: 'POST',
            headers: { authorization: `Bearer ${llave}`, 'content-type': 'application/json' },
            body: JSON.stringify({ id: orden.id, resultado: { salida: 'ok' } }),
          })
          continue
        }
        anotar(`orden ${orden.tipo} ${orden.comando || orden.ruta || orden.objetivo || ''}`)
        alEstado(`→ ${orden.tipo}: ${orden.comando || orden.ruta || orden.objetivo || ''}`)
        clearTimeout(libre)
        try {
          alActividad(true, textoAviso(orden))
        } catch {}
        let resultado
        try {
          resultado = await ejecutar(orden, { soloLectura, confirmar })
        } catch (e) {
          resultado = { error: e.message }
        }
        libre = setTimeout(terminarTanda, esperaLibre)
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
      if (libre) {
        clearTimeout(libre)
        terminarTanda()
      }
      control?.abort()
      modPantalla?.cerrar()
    },
    get estado() {
      return estado
    },
  }
}

module.exports = { ejecutar, crearAgente, textoAviso, RX_SECRETO, esRutaDeCodigo }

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
