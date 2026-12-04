// LabCel IA — app de escritorio (Windows y Mac).
//
// Dos formas de usarla:
//  · Conectarse al servidor del equipo (lo normal para cada persona): la app abre ese servidor en su ventana.
//  · Modo dev «este equipo es el servidor»: la app arranca el servidor aquí mismo, con los datos en la carpeta
//    de la app. Las llaves (OpenRouter, Claude) se ponen después en la pestaña «Modo dev» y quedan cifradas.
//
// Extra de escritorio (window.labcel, solo para el servidor elegido): conectar esta PC para que el asistente la use,
// y leer las sesiones de Claude Code de esta computadora para compartir solo las que se elijan.
'use strict'
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const { pathToFileURL } = require('node:url')
const { crearAgente } = require('../agente-pc/agente-pc.js')

const RAIZ = path.join(__dirname, '..')
const ARCHIVO_CONF = () => path.join(app.getPath('userData'), 'labcel.json')
const CARPETA_CLAUDE = path.join(os.homedir(), '.claude', 'projects')

let ventana = null
let conf = {}
let origenPermitido = null // origen del servidor que puede usar window.labcel
let local = null // { servidor, navegador, url }
let agente = null

const leerConf = () => {
  try {
    return JSON.parse(fs.readFileSync(ARCHIVO_CONF(), 'utf8'))
  } catch {
    return {}
  }
}
const guardarConf = (c) => {
  fs.mkdirSync(path.dirname(ARCHIVO_CONF()), { recursive: true })
  fs.writeFileSync(ARCHIVO_CONF(), JSON.stringify(c, null, 2))
}

// ---------- servidor local (modo dev) ----------
async function arrancarLocal(compartirRed) {
  const { cargarConfig } = await import(pathToFileURL(path.join(RAIZ, 'src', 'config.js')).href)
  const { armar } = await import(pathToFileURL(path.join(RAIZ, 'src', 'iniciar.js')).href)
  const datos = path.join(app.getPath('userData'), 'datos')
  fs.mkdirSync(datos, { recursive: true })
  const config = cargarConfig(path.join(datos, 'config.json'), {
    datos,
    host: compartirRed ? '0.0.0.0' : '127.0.0.1',
    navegador: { canal: process.platform === 'darwin' ? 'chrome' : 'msedge', sinVentana: true },
  })
  const { servidor, navegador, instalacion } = armar(config)
  const puerto = await new Promise((resolve, reject) => {
    const intentar = (p) => {
      servidor.once('error', (e) => (e.code === 'EADDRINUSE' && p !== 0 ? intentar(0) : reject(e)))
      servidor.listen(p, config.host, () => resolve(servidor.address().port))
    }
    intentar(Number(conf.puerto) || 8787)
  })
  const url = `http://127.0.0.1:${puerto}`
  local = { servidor, navegador, url, puerto, compartirRed }
  return instalacion.codigo ? `${url}/?instalar=${instalacion.codigo}` : url
}

function direccionesRed() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address)
}

// ---------- ventana ----------
function crearVentana() {
  ventana = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 760,
    minHeight: 520,
    title: 'LabCel IA',
    backgroundColor: '#f6f5f2',
    icon: path.join(__dirname, 'icono.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
    },
  })
  // Enlaces a otros sitios se abren en el navegador normal; la ventana solo muestra LabCel IA.
  ventana.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  ventana.webContents.on('will-navigate', (e, url) => {
    const destino = new URL(url)
    if (destino.protocol === 'file:' || (origenPermitido && destino.origin === origenPermitido)) return
    e.preventDefault()
    if (/^https?:$/.test(destino.protocol)) shell.openExternal(url)
  })
  ventana.webContents.on('did-fail-load', (_e, codigo, descripcion, url, principal) => {
    if (principal && codigo !== -3) mostrarInicio(`No se pudo abrir ${url} (${descripcion}). Revisa la dirección o tu conexión.`)
  })
  ventana.on('closed', () => (ventana = null))
  return ventana
}

function mostrarInicio(error = '') {
  origenPermitido = null
  ventana.loadFile(path.join(__dirname, 'inicio.html'), { query: { error, servidor: conf.servidor || '' } })
}

async function abrirSegunConf() {
  try {
    if (conf.modo === 'local') {
      const url = local ? local.url : await arrancarLocal(conf.compartirRed)
      origenPermitido = new URL(url).origin
      await ventana.loadURL(url)
    } else if (conf.modo === 'remoto' && conf.servidor) {
      origenPermitido = new URL(conf.servidor).origin
      await ventana.loadURL(conf.servidor)
    } else mostrarInicio()
  } catch (e) {
    mostrarInicio(e.message)
  }
}

// ---------- puente con la página ----------
// Solo la página del servidor elegido (o la pantalla de inicio local) puede usar estas funciones.
const desdeServidor = (e) => {
  try {
    return !!origenPermitido && new URL(e.senderFrame.url).origin === origenPermitido
  } catch {
    return false
  }
}
const desdeInicio = (e) => {
  try {
    return e.senderFrame.url.startsWith(pathToFileURL(path.join(__dirname, 'inicio.html')).href)
  } catch {
    return false
  }
}
const manejar = (canal, guardia, fn) =>
  ipcMain.handle(canal, async (e, ...args) => {
    if (!guardia(e)) throw new Error('No permitido')
    return fn(...args)
  })

manejar('inicio:elegir', desdeInicio, async ({ modo, servidor, compartirRed }) => {
  if (modo === 'remoto') {
    let u
    try {
      u = new URL(/^https?:\/\//i.test(servidor) ? servidor : `https://${servidor}`)
    } catch {
      throw new Error('Esa dirección no es válida.')
    }
    if (!/^https?:$/.test(u.protocol)) throw new Error('La dirección debe empezar con http:// o https://')
    conf = { modo: 'remoto', servidor: u.origin }
  } else conf = { modo: 'local', compartirRed: !!compartirRed }
  guardarConf(conf)
  setTimeout(abrirSegunConf, 50)
  return true
})

manejar('labcel:info', desdeServidor, async () => ({
  version: app.getVersion(),
  sistema: process.platform,
  local: local ? { puerto: local.puerto, compartirRed: local.compartirRed, direcciones: local.compartirRed ? direccionesRed() : [] } : null,
}))

manejar('labcel:listarSesionesClaude', desdeServidor, async () => {
  const { listarSesionesClaude } = await import(pathToFileURL(path.join(RAIZ, 'src', 'conocimiento.js')).href)
  return listarSesionesClaude(CARPETA_CLAUDE)
})

manejar('labcel:leerSesionesClaude', desdeServidor, async (rutas) => {
  const { leerJsonlClaudeCode, listarSesionesClaude } = await import(pathToFileURL(path.join(RAIZ, 'src', 'conocimiento.js')).href)
  const base = path.resolve(CARPETA_CLAUDE) + path.sep
  const titulos = new Map(listarSesionesClaude(CARPETA_CLAUDE, 1000).map((s) => [s.ruta, s.inicio]))
  return (Array.isArray(rutas) ? rutas : []).slice(0, 300).flatMap((r) => {
    const ruta = path.resolve(String(r))
    // Solo sesiones de Claude Code de esta computadora; nada fuera de esa carpeta.
    if (!ruta.startsWith(base) || !ruta.endsWith('.jsonl') || !fs.existsSync(ruta)) return []
    const texto = leerJsonlClaudeCode(ruta)
    if (!texto.trim()) return []
    const proyecto = path.basename(path.dirname(ruta))
    return [{ origen: `claude-code/${path.basename(ruta, '.jsonl')}`, titulo: `${titulos.get(ruta) || 'Sesión'} (${proyecto})`.slice(0, 200), texto }]
  })
})

manejar('labcel:conectarPC', desdeServidor, async ({ servidor, llave, confirmar }) => {
  if (new URL(servidor).origin !== origenPermitido) throw new Error('Servidor distinto al de la app')
  if (!/^pc_[\w-]{10,}$/.test(String(llave))) throw new Error('Llave inválida')
  agente?.detener()
  agente = crearAgente({
    servidor: origenPermitido,
    llave,
    confirmar: confirmar
      ? async (desc) => {
          const r = await dialog.showMessageBox(ventana, {
            type: 'question',
            buttons: ['Permitir', 'No permitir'],
            defaultId: 1,
            cancelId: 1,
            title: 'LabCel IA quiere usar esta PC',
            message: 'Tu asistente quiere hacer esto en esta computadora:',
            detail: String(desc).slice(0, 1500),
          })
          return r.response === 0
        }
      : null,
    alEstado: (t) => ventana?.webContents.send('labcel:estadoPC', t),
  })
  return true
})
manejar('labcel:desconectarPC', desdeServidor, async () => {
  agente?.detener()
  agente = null
  return true
})
manejar('labcel:estadoPC', desdeServidor, async () => (agente ? agente.estado : 'detenido'))
manejar('labcel:cambiarServidor', desdeServidor, async () => {
  await cambiarServidor()
  return true
})

async function cambiarServidor() {
  const r = await dialog.showMessageBox(ventana, {
    type: 'question',
    buttons: ['Cambiar', 'Cancelar'],
    cancelId: 1,
    message: '¿Conectar la app a otro servidor?',
    detail: local ? 'Se apagará el servidor de esta computadora (los datos se quedan guardados).' : '',
  })
  if (r.response !== 0) return
  agente?.detener()
  agente = null
  if (local) {
    local.servidor.close()
    await local.navegador.cerrarTodo?.()
    local = null
  }
  conf = {}
  guardarConf(conf)
  mostrarInicio()
}

// ---------- menú ----------
function armarMenu() {
  const mac = process.platform === 'darwin'
  const plantilla = [
    ...(mac ? [{ role: 'appMenu' }] : []),
    {
      label: 'LabCel IA',
      submenu: [
        { label: 'Cambiar de servidor…', click: () => ventana && cambiarServidor() },
        {
          label: 'Dirección para el equipo',
          click: () => {
            if (!local) return dialog.showMessageBox(ventana, { message: 'Esta app está conectada a un servidor, no es el servidor.', detail: conf.servidor || '' })
            const dirs = local.compartirRed ? direccionesRed().map((d) => `http://${d}:${local.puerto}`) : []
            dialog.showMessageBox(ventana, {
              message: dirs.length ? 'Tu equipo puede conectarse con:' : 'El servidor solo acepta esta computadora.',
              detail: dirs.length
                ? `${dirs.join('\n')}\n\nCada persona instala LabCel IA y escribe esa dirección. Para usarlo fuera de la oficina, pon el servidor en un equipo con dirección pública o túnel (ver README).`
                : 'Para que otras personas entren, usa «Cambiar de servidor…» → modo dev y marca «Permitir que mi equipo se conecte».',
            })
          },
        },
        { label: 'Carpeta de datos', click: () => shell.openPath(app.getPath('userData')) },
        { type: 'separator' },
        mac ? { role: 'close', label: 'Cerrar ventana' } : { role: 'quit', label: 'Salir' },
      ],
    },
    { role: 'editMenu', label: 'Editar' },
    {
      label: 'Ver',
      submenu: [
        { role: 'reload', label: 'Recargar' },
        { role: 'zoomIn', label: 'Acercar' },
        { role: 'zoomOut', label: 'Alejar' },
        { role: 'resetZoom', label: 'Tamaño normal' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Pantalla completa' },
        ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }]),
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(plantilla))
}

// ---------- ciclo de vida ----------
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (ventana) {
      if (ventana.isMinimized()) ventana.restore()
      ventana.focus()
    }
  })
  app.whenReady().then(async () => {
    app.setAppUserModelId('mx.labcel.ia')
    conf = leerConf()
    // Para pruebas automáticas: LABCEL_MODO=local arranca directo el servidor local.
    if (process.env.LABCEL_MODO === 'local') conf = { modo: 'local', puerto: process.env.LABCEL_PUERTO || 8787 }
    armarMenu()
    crearVentana()
    await abrirSegunConf()
    app.on('activate', () => {
      if (!ventana) {
        crearVentana()
        abrirSegunConf()
      }
    })
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  app.on('before-quit', async () => {
    agente?.detener()
    await local?.navegador.cerrarTodo?.()
  })
}
