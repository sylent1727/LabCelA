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
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, Tray, nativeImage, session, systemPreferences, safeStorage, powerMonitor, desktopCapturer, screen, nativeTheme } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const { pathToFileURL } = require('node:url')
const { crearAgente } = require('../agente-pc/agente-pc.js')
const { crearAviso } = require('./aviso-control.cjs')
const instalacion = require('./instalacion.cjs')
const { origenTrasRedireccion } = require('./origen.cjs')
const { textoProgreso } = require('./progreso.cjs')
const macActualizar = require('./mac-actualizar.cjs')
const huella = require('./huella.cjs')
const permisosMac = require('./permisos-mac.cjs')
const { crearSelector } = require('./elegir-pantalla.cjs')
const { crearLlamadaEntrante } = require('./llamada-entrante.cjs')
const actualizarSolo = require('./actualizar-solo.cjs')
const { execFile } = require('node:child_process')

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
  const { servidor, navegador, instalacion, db, respaldos } = armar(config)
  const puerto = await new Promise((resolve, reject) => {
    const intentar = (p) => {
      servidor.once('error', (e) => (e.code === 'EADDRINUSE' && p !== 0 ? intentar(0) : reject(e)))
      servidor.listen(p, config.host, () => resolve(servidor.address().port))
    }
    intentar(Number(conf.puerto) || 8787)
  })
  const url = `http://127.0.0.1:${puerto}`
  local = { servidor, navegador, url, puerto, compartirRed, db, respaldos, datos }
  armarBandeja()
  return instalacion.codigo ? `${url}/?instalar=${instalacion.codigo}` : url
}

// Apaga el servidor de esta computadora (para cambiar de servidor, restaurar un respaldo o salir).
async function apagarLocal() {
  if (!local) return
  const l = local
  local = null
  l.respaldos?.detener()
  await new Promise((r) => {
    l.servidor.close(() => r())
    l.servidor.closeAllConnections?.()
  })
  await l.navegador.cerrarTodo?.()
  try {
    l.db.close()
  } catch {}
  bandeja?.destroy()
  bandeja = null
}

// ---------- bandeja: el servidor sigue prendido aunque se cierre la ventana ----------
let bandeja = null
let saliendo = false
let avisoBandeja = false
let llamadaEntrante = null // la ventanita «Te están llamando» (1.53)
function mostrarVentana() {
  if (!ventana) {
    crearVentana()
    abrirSegunConf()
  } else {
    ventana.show()
    ventana.focus()
  }
}
function armarBandeja() {
  if (bandeja) return
  const imagen = nativeImage.createFromPath(path.join(__dirname, 'icono.png')).resize({ width: 16, height: 16 })
  bandeja = new Tray(imagen)
  bandeja.setToolTip('LabCel IA (servidor encendido)')
  const menu = () =>
    Menu.buildFromTemplate([
      { label: 'Abrir LabCel IA', click: mostrarVentana },
      { type: 'separator' },
      { label: 'Abrir al encender la computadora', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin, click: (i) => alInicio(i.checked) },
      { type: 'separator' },
      { label: 'Salir (apaga el servidor)', click: () => app.quit() },
    ])
  bandeja.setContextMenu(menu())
  bandeja.on('click', mostrarVentana)
  bandeja.on('right-click', () => bandeja.setContextMenu(menu()))
}
function alInicio(activar) {
  app.setLoginItemSettings({ openAtLogin: !!activar, openAsHidden: true, args: ['--oculta'] })
  armarMenu()
}

// ---------- restaurar respaldo (solo cuando esta computadora es el servidor) ----------
async function restaurarDesdeMenu() {
  if (!local) return dialog.showMessageBox(ventana, { message: 'Solo se puede restaurar cuando esta computadora es el servidor (modo dev).' })
  const { canceled, filePaths } = await dialog.showOpenDialog(ventana, {
    title: 'Elige el respaldo de LabCel IA',
    filters: [{ name: 'Respaldo de LabCel IA', extensions: ['zip'] }],
    properties: ['openFile'],
  })
  if (canceled || !filePaths[0]) return
  const ok = await dialog.showMessageBox(ventana, {
    type: 'warning',
    buttons: ['Restaurar', 'Cancelar'],
    cancelId: 1,
    message: '¿Restaurar este respaldo?',
    detail: `${path.basename(filePaths[0])}\n\nSe reemplazan usuarios, conversaciones, conocimiento, skills y llaves por los del respaldo. Lo actual se guarda en la carpeta de datos («antes-de-restaurar-…») por si lo necesitas.`,
  })
  if (ok.response !== 0) return
  const datos = local.datos
  agente?.detener()
  agente = null
  await apagarLocal()
  try {
    const { restaurarRespaldo } = await import(pathToFileURL(path.join(RAIZ, 'src', 'respaldos.js')).href)
    const r = restaurarRespaldo(filePaths[0], datos)
    await dialog.showMessageBox(ventana, { message: 'Respaldo restaurado.', detail: `${r.restaurados} archivos. Inicia sesión con las cuentas del respaldo.` })
  } catch (e) {
    await dialog.showMessageBox(ventana, { type: 'error', message: 'No se pudo restaurar', detail: e.message })
  }
  await abrirSegunConf()
}

// ---------- actualizaciones ----------
// Las pide al servidor del equipo (/api/actualizaciones), que las baja de los Releases de GitHub.
// Windows: se baja sola y se instala al reiniciar. Mac (sin firma de Apple no se puede instalar sola): avisa y abre la descarga.
const masNueva = (a, b) => {
  const x = String(a).split('.').map(Number)
  const y = String(b).split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0)
  return false
}
let actualizador = null
let avisada = null
let reintentoDirecto = false // 1.32.8: si bajar por el servidor falla, se vuelve a intentar una vez directo de GitHub
let busquedaManual = false // «Buscar actualizaciones…» del menú: se ofrece aunque esa versión ya no se haya podido instalar
let descargandoMac = false
// Avance de la descarga (1.32.12): barra en la página (abajo a la izquierda) y en el ícono de la barra de tareas / Dock.
let versionBajando = ''
// 1.32.26: la versión ya bajada que se instala sola (computadora sin usarse un rato, o al cerrar la app).
let listaParaInstalar = null // { version, instalar(), alSalir?() }
let ultimaBusqueda = 0
let ultimaActividadPc = 0
function instalarSiNoSeUsa() {
  if (!actualizarSolo.tocaInstalar({ lista: listaParaInstalar, local, inactivoS: powerMonitor.getSystemIdleTime(), ahora: Date.now(), ultimaPc: ultimaActividadPc })) return
  const l = listaParaInstalar
  listaParaInstalar = null
  l.instalar()
}
let avisoProgresoEn = 0
function avisarProgreso(p) {
  const fin = p.listo || p.error
  if (!fin && Date.now() - avisoProgresoEn < 400) return
  avisoProgresoEn = Date.now()
  const datos = { version: versionBajando, ...p, texto: fin ? '' : textoProgreso(p) }
  try {
    ventana?.setProgressBar(fin ? -1 : Math.max(0.01, Math.min(1, (Number(p.porcentaje) || 0) / 100)))
    ventana?.webContents.send('labcel:progresoActualizacion', datos)
  } catch {}
}
// Baja el .dmg a Descargas y lo compara con el sha512 publicado en latest-mac.yml (si lo hay).
async function descargarDmg(base, nombre, alAvance = () => {}) {
  const crypto = require('node:crypto')
  const destino = path.join(app.getPath('downloads'), nombre)
  let esperado = null
  try {
    const yml = await (await fetch(`${base}/latest-mac.yml`, { signal: AbortSignal.timeout(15000) })).text()
    const i = yml.indexOf(`url: ${nombre}`)
    const m = i >= 0 ? /sha512:\s*(\S+)/.exec(yml.slice(i)) : null
    esperado = m ? m[1] : null
  } catch {}
  const sha = (f) => crypto.createHash('sha512').update(fs.readFileSync(f)).digest('base64')
  if (esperado && fs.existsSync(destino) && sha(destino) === esperado) return destino // ya estaba bajado
  const r = await fetch(`${base}/${encodeURIComponent(nombre)}`)
  if (!r.ok) throw new Error(`El servidor respondió ${r.status} al bajar ${nombre}`)
  const temporal = `${destino}.descargando`
  const { Readable } = require('node:stream')
  const { pipeline } = require('node:stream/promises')
  const total = Number(r.headers.get('content-length')) || 0
  const fuente = Readable.fromWeb(r.body)
  const inicio = Date.now()
  let bajado = 0
  fuente.on('data', (c) => {
    bajado += c.length
    const velocidad = bajado / Math.max(0.5, (Date.now() - inicio) / 1000)
    alAvance({ porcentaje: total ? (bajado / total) * 100 : 0, bajado, total, velocidad })
  })
  await pipeline(fuente, fs.createWriteStream(temporal))
  if (esperado && sha(temporal) !== esperado) {
    fs.rmSync(temporal, { force: true })
    throw new Error('El instalador descargado no coincide con el publicado (se borró). Intenta de nuevo.')
  }
  fs.renameSync(temporal, destino)
  return destino
}

// Respaldo si el servidor del equipo no puede (viejo, apagado o sin acceso a GitHub): las ligas públicas de descarga
// del último Release (sin la API de GitHub, que tiene límite por hora).
const REPO_PUBLICO = 'sylent1727/LabCelA'
async function infoDirecta() {
  const base = `https://github.com/${REPO_PUBLICO}/releases/latest/download`
  const leer = async (n) => {
    const r = await fetch(`${base}/${n}`, { signal: AbortSignal.timeout(15000) })
    return r.ok ? r.text() : ''
  }
  const [win, mac] = await Promise.all([leer('latest.yml'), leer('latest-mac.yml')])
  const version = /^version:\s*(\S+)/m.exec(win || mac)?.[1]
  if (!version) throw new Error('GitHub no respondió con la versión más nueva')
  const archivos = [...`${win}\n${mac}`.matchAll(/url:\s*([\w.-]+)/g)].map((m) => m[1])
  return { base, info: { version, archivos } }
}
async function infoActualizacion() {
  const base = `${origenPermitido}/api/actualizaciones`
  let motivo
  try {
    const r = await fetch(`${base}/info`, { signal: AbortSignal.timeout(15000) })
    if (r.ok) return { base, info: await r.json() }
    motivo = (await r.json().catch(() => ({}))).error || `El servidor respondió ${r.status}`
  } catch (e) {
    motivo = e.message
  }
  try {
    return await infoDirecta()
  } catch {
    throw new Error(motivo)
  }
}

// ---------- actualización nocturna (cuando esta computadora es el servidor del equipo) ----------
// La versión nueva ya bajada se instala sola de madrugada (2:00 a 4:59) si nadie está usando la IA, para no cortar a
// nadie, y la app se vuelve a abrir sola. El resultado se ve en Modo dev → Actualizaciones.
let pendienteNoche = null
const archivoEstadoServidor = () => (local ? path.join(local.datos, 'actualizacion-servidor.json') : null)
function anotarServidor(resultado, de, a, detalle = '') {
  const f = archivoEstadoServidor()
  if (!f) return
  try {
    fs.writeFileSync(f, JSON.stringify({ cuando: new Date().toISOString(), resultado, de, a, detalle }))
  } catch {}
}
async function instalarDeNocheSiToca() {
  if (!pendienteNoche || !actualizador || !local) return
  const hora = new Date().getHours()
  if (hora < 2 || hora >= 5) return
  try {
    const r = await fetch(`${local.url}/api/servidor/ocupado`, { signal: AbortSignal.timeout(5000) })
    if (!r.ok || Number((await r.json()).ocupado) > 0) return // alguien la usa: se intenta en 10 minutos
  } catch {
    return
  }
  anotarServidor('instalando', app.getVersion(), pendienteNoche)
  guardarConf(instalacion.anotarIntento(conf, app.getVersion(), pendienteNoche))
  saliendo = true
  actualizador.quitAndInstall(true, true)
}
// Al volver a abrir: si se intentó instalar y sigue la versión de antes, se explica UNA vez y no se vuelve a pedir sola.
async function revisarInstalacion() {
  const r = instalacion.revisarIntento(conf, app.getVersion())
  if (r.resultado === 'ninguno') return
  guardarConf(conf)
  if (r.resultado !== 'fallida' || !ventana) return
  const t = instalacion.textoFallida({ version: r.version, actual: app.getVersion(), sistema: process.platform, controlInteligente: process.platform === 'win32' && (await instalacion.controlInteligenteActivo()) })
  const d = await dialog.showMessageBox(ventana, { type: 'warning', cancelId: 0, defaultId: 0, ...t }).catch(() => ({ response: 0 }))
  if (d.response === 1) shell.openExternal(`https://github.com/${REPO_PUBLICO}/releases/latest`)
}
// Al volver a abrir: confirma que quedó la versión nueva.
function confirmarActualizacionServidor() {
  const f = archivoEstadoServidor()
  if (!f) return
  try {
    const e = JSON.parse(fs.readFileSync(f, 'utf8'))
    if (e.resultado !== 'instalando') return
    if (e.a === app.getVersion()) anotarServidor('actualizada', e.de, e.a)
    else anotarServidor('falló', e.de, e.a, `Al volver a abrir seguía la ${app.getVersion()}.`)
  } catch {}
}

async function buscarActualizacion(manual = false) {
  if (!origenPermitido) return
  ultimaBusqueda = Date.now()
  try {
    if (!app.isPackaged) throw new Error('Las actualizaciones solo funcionan en la app instalada.')
    const { base, info } = await infoActualizacion()
    if (!masNueva(info.version, app.getVersion())) {
      if (manual) dialog.showMessageBox(ventana, { message: `Tienes la versión más nueva (${app.getVersion()}).` })
      return
    }
    // 1.32.15: si la versión nueva no cambia nada de la app (solo el servidor, que ya la trae), no se baja el instalador.
    // En modo local esta computadora ES el servidor: ahí sí se actualiza siempre.
    if (!local && !huella.necesitaApp(info, huella.huellaPropia())) {
      if (manual)
        dialog.showMessageBox(ventana, {
          message: 'Tu app está al día',
          detail: `Tienes la app ${app.getVersion()}. La ${info.version} solo trae cambios del servidor del equipo y ya te llegaron (la pantalla, el chat y la IA vienen de ahí). No hay nada que instalar.`,
        })
      return
    }
    // Ya bajada y esperando a que no se use la computadora: no se vuelve a bajar ni a avisar cada 15 minutos.
    if (!manual && listaParaInstalar?.version === info.version) return
    if (process.platform === 'win32') {
      if (!actualizador) {
        actualizador = require('electron-updater').autoUpdater
        actualizador.autoDownload = true
        actualizador.autoInstallOnAppQuit = true
        actualizador.on('download-progress', (p) =>
          avisarProgreso({ porcentaje: p.percent, bajado: p.transferred, total: p.total, velocidad: p.bytesPerSecond }),
        )
        actualizador.on('update-downloaded', async (i) => {
          const sola = actualizarSolo.instalaSola({ manual: busquedaManual, local })
          // Ya se intentó y Windows no la dejó instalar: no se vuelve a pedir ni a instalar sola (ver instalacion.cjs).
          const callar = !busquedaManual && !local && instalacion.callarAviso(conf, i.version)
          avisarProgreso({ listo: true, version: i.version, ...(sola && !callar ? { detalle: actualizarSolo.DETALLE_SOLA } : {}) })
          if (avisada === i.version || callar) return
          avisada = i.version
          const instalar = () => {
            anotarServidor('instalando', app.getVersion(), i.version)
            guardarConf(instalacion.anotarIntento(conf, app.getVersion(), i.version))
            saliendo = true
            // En silencio (sin el asistente de instalación) y vuelve a abrir la app al terminar.
            actualizador.quitAndInstall(true, true)
          }
          // 1.32.26: sin preguntar. Al cerrar la app también se instala (autoInstallOnAppQuit).
          if (sola) {
            listaParaInstalar = { version: i.version, instalar }
            return
          }
          // Si esta computadora es el servidor, queda apartada para instalarse sola de madrugada (aunque nadie conteste).
          if (local) pendienteNoche = i.version
          const d = await dialog.showMessageBox(ventana, {
            type: 'info',
            buttons: ['Reiniciar y actualizar', local ? 'Esta noche' : 'Después'],
            cancelId: 1,
            message: `LabCel IA ${i.version} está lista`,
            detail: local
              ? 'Esta computadora es el servidor del equipo. Con «Esta noche» se instala sola de madrugada (entre 2 y 5) cuando nadie esté usando la IA, y se vuelve a abrir sola: déjala prendida.'
              : 'La app se cierra, se actualiza sola (sin ventanas de instalación) y se vuelve a abrir en unos segundos. Tu sesión se queda.',
          })
          if (d.response === 0) instalar()
        })
        actualizador.on('error', (e) => {
          // La descarga por el servidor del equipo se cortó o llegó mal (p. ej. «sha512 checksum mismatch» porque el
          // servidor se reinició a media descarga): una vez más, directo de GitHub, sin molestar a la persona.
          if (!reintentoDirecto) {
            reintentoDirecto = true
            actualizador.setFeedURL({ provider: 'generic', url: `https://github.com/${REPO_PUBLICO}/releases/latest/download` })
            actualizador.checkForUpdates().catch(() => {})
            avisarProgreso({ porcentaje: 0, reintento: true })
            return
          }
          avisarProgreso({ error: String(e.message || e).slice(0, 200) })
          if (busquedaManual) dialog.showMessageBox(ventana, { type: 'error', message: 'No se pudo actualizar', detail: e.message })
        })
      }
      reintentoDirecto = false
      actualizador.setFeedURL({ provider: 'generic', url: base })
      busquedaManual = manual
      if (manual) avisada = null
      versionBajando = info.version
      await actualizador.checkForUpdates()
      // Sin aviso que haya que cerrar: la barra de abajo a la izquierda dice cuánto falta.
      if (manual) avisarProgreso({ porcentaje: 0 })
    } else {
      // Mac: sin firma de Apple la app no puede reemplazarse sola. Se descarga SOLA el instalador a «Descargas»
      // (verificado con el sha512 del Release) y al terminar se ofrece abrirlo: solo hay que arrastrar la app.
      const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
      const dmg = info.archivos.find((n) => n.endsWith(`-${arch}.dmg`))
      if (!dmg || (avisada === info.version && !manual)) return
      if (manual && listaParaInstalar?.version === info.version) {
        const d = await dialog.showMessageBox(ventana, { type: 'info', buttons: ['Reiniciar y actualizar', 'Después'], cancelId: 1, message: `LabCel IA ${info.version} está lista`, detail: actualizarSolo.DETALLE_SOLA })
        if (d.response === 0) {
          const l = listaParaInstalar
          listaParaInstalar = null
          l.instalar()
        }
        return
      }
      if (descargandoMac) {
        if (manual) dialog.showMessageBox(ventana, { message: `Ya se está descargando la versión ${info.version}…` })
        return
      }
      descargandoMac = true
      try {
        versionBajando = info.version
        avisarProgreso({ porcentaje: 0 })
        let archivo
        try {
          archivo = await descargarDmg(base, dmg, (p) => avisarProgreso(p))
        } catch (e) {
          avisarProgreso({ error: String(e.message || e).slice(0, 200) })
          throw e
        }
        avisada = info.version
        // 1.32.13: si esta cuenta puede cambiar la app, se reemplaza sola (sin arrastrar nada); si no, a mano.
        const appMac = macActualizar.rutaApp(app.getPath('exe'))
        const sola = macActualizar.puedeReemplazar(appMac)
        const correr = (reabrir) => {
          const script = macActualizar.escribirScript(path.join(app.getPath('temp'), 'labcel-actualizar'))
          const bitacora = path.join(app.getPath('userData'), 'actualizar-mac.log')
          guardarConf(instalacion.anotarIntento(conf, app.getVersion(), info.version))
          require('node:child_process').spawn('/bin/bash', [script, archivo, appMac, String(process.pid), bitacora, reabrir ? 'si' : 'no'], { detached: true, stdio: 'ignore' }).unref()
        }
        // 1.32.26: sin preguntar; se cambia cuando la Mac no se usa un rato, o al salir de la app (sin volver a abrirla).
        if (actualizarSolo.instalaSola({ manual, local, puedeSola: sola })) {
          avisarProgreso({ listo: true, version: info.version, detalle: actualizarSolo.DETALLE_SOLA })
          listaParaInstalar = {
            version: info.version,
            instalar: () => {
              correr(true)
              saliendo = true
              app.quit()
            },
            alSalir: () => correr(false),
          }
          return
        }
        avisarProgreso({ listo: true, version: info.version })
        const d = await dialog.showMessageBox(ventana, {
          type: 'info',
          buttons: sola ? ['Reiniciar y actualizar', 'Después'] : ['Abrir instalador', 'Después'],
          cancelId: 1,
          message: `LabCel IA ${info.version} está lista`,
          detail: sola
            ? 'La app se cierra, se cambia sola por la nueva y se vuelve a abrir en unos segundos. No tienes que arrastrar nada. Tu sesión se queda.'
            : `Esta cuenta de la Mac no puede cambiar la app sola. El instalador está en Descargas (${path.basename(archivo)}): primero cierra LabCel IA (Cmd+Q), luego ábrelo, arrastra LabCel IA a Aplicaciones y elige «Reemplazar».`,
        })
        if (d.response === 0 && sola) {
          listaParaInstalar = null
          correr(true)
          saliendo = true
          app.quit()
        } else if (d.response === 0) shell.openPath(archivo)
      } finally {
        descargandoMac = false
      }
    }
  } catch (e) {
    if (manual) dialog.showMessageBox(ventana, { type: 'warning', message: 'No se pudo buscar actualizaciones', detail: e.message })
  }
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
  ventana.on('focus', () => {
    if (actualizarSolo.tocaBuscarAlVolver(Date.now(), ultimaBusqueda)) buscarActualizacion(false)
  })
  ventana.webContents.on('did-fail-load', (_e, codigo, descripcion, url, principal) => {
    if (principal && codigo !== -3) mostrarInicio(`No se pudo abrir ${url} (${descripcion}). Revisa la dirección o tu conexión.`)
  })
  ventana.on('close', () => {
    // La primera vez que se cierra siendo servidor, avisa que sigue encendido en la bandeja.
    if (local && !saliendo && !avisoBandeja && bandeja && process.platform === 'win32') {
      avisoBandeja = true
      bandeja.displayBalloon({
        iconType: 'info',
        title: 'LabCel IA sigue encendida',
        content: 'El servidor sigue funcionando para tu equipo. Para apagarlo: clic derecho en este ícono → Salir.',
      })
    }
  })
  ventana.on('focus', () => ventana?.flashFrame(false)) // ya vio que lo llamaban
  ventana.on('closed', () => {
    ventana = null
    llamadaEntrante?.cerrar() // sin la página nadie puede contestar
  })
  return ventana
}

// La pantalla y casi todas las funciones vienen del SERVIDOR del equipo, no de esta app: si el servidor va en una
// versión anterior, actualizar la app no cambia nada. Se avisa una vez por sesión, con la versión de cada uno.
let avisoServidorDado = false
async function avisarSiServidorViejo(servidor) {
  if (avisoServidorDado) return
  let suya = ''
  try {
    const r = await fetch(new URL('/api/version', servidor), { signal: AbortSignal.timeout(5000) })
    if (r.ok) suya = String((await r.json()).version || '')
    else if (r.status !== 404) return // otro problema (red, caído): no es asunto de versiones
  } catch {
    return
  }
  const mia = app.getVersion()
  // Sin /api/version (404) el servidor es anterior a la 1.11.0.
  if (suya && !masNueva(mia.split('.').slice(0, 2).join('.'), suya.split('.').slice(0, 2).join('.'))) return
  avisoServidorDado = true
  if (!ventana) return
  dialog.showMessageBox(ventana, {
    type: 'info',
    message: 'El servidor del equipo tiene una versión anterior',
    detail:
      `Tu app: ${mia}. Servidor del equipo: ${suya || 'anterior a 1.11'}.\n\n` +
      'La pantalla y las funciones (navegador, uso de tu PC, respuestas) vienen del servidor, así que verás lo de antes hasta que se actualice. ' +
      'Pídele a quien lo administra que actualice LabCel IA en la computadora del servidor (o, si es un VPS, que haga git pull y reinicie).',
  }).catch(() => {})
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
      reconectarPC()
    } else if (conf.modo === 'remoto' && conf.servidor) {
      origenPermitido = new URL(conf.servidor).origin
      await ventana.loadURL(conf.servidor)
      // http:// que el servidor mandó a https:// (mismo dominio): ese es el bueno, y se guarda.
      const real = origenTrasRedireccion(conf.servidor, ventana.webContents.getURL())
      if (real !== origenPermitido) {
        origenPermitido = real
        conf = { ...conf, servidor: real }
        guardarConf(conf)
      }
      reconectarPC()
      avisarSiServidorViejo(conf.servidor)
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
    if (!guardia(e)) {
      let de = ''
      try {
        de = new URL(e.senderFrame.url).origin
      } catch {}
      throw new Error(`No permitido: la página viene de ${de || 'otro lado'} y la app está configurada para ${origenPermitido || 'ningún servidor'}`)
    }
    return fn(...args)
  })

manejar('labcel:llamadaEntrante', desdeServidor, (datos) => llamadaEntrante?.mostrar(datos))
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
  // Un servidor http nuevo necesita reiniciar la app para que el micrófono y la cámara funcionen (ver origenInseguro).
  if (conf.modo === 'remoto' && necesitaMarcarSeguro(conf.servidor) && conf.servidor !== origenInseguro) {
    setTimeout(() => {
      app.relaunch()
      app.exit(0)
    }, 50)
    return true
  }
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

const conocimiento = () => import(pathToFileURL(path.join(RAIZ, 'src', 'conocimiento.js')).href)
// Solo sesiones de Claude Code de esta computadora; nada fuera de esa carpeta.
const sesionValida = (r) => {
  const ruta = path.resolve(String(r))
  return ruta.startsWith(path.resolve(CARPETA_CLAUDE) + path.sep) && ruta.endsWith('.jsonl') && fs.existsSync(ruta) ? ruta : null
}

manejar('labcel:leerSesionesClaude', desdeServidor, async (rutas) => {
  const { docSesionClaude } = await conocimiento()
  return (Array.isArray(rutas) ? rutas : []).slice(0, 300).flatMap((r) => {
    const ruta = sesionValida(r)
    if (!ruta) return []
    const doc = docSesionClaude(ruta)
    return doc.texto.trim() ? [doc] : []
  })
})

// ---------- gancho de Claude Code: cada sesión se sube sola al servidor (aunque esta app esté cerrada) ----------
const CARPETA_LABCEL = path.join(os.homedir(), '.labcel')
const SETTINGS_CLAUDE = path.join(os.homedir(), '.claude', 'settings.json')
const gancho = () => import(pathToFileURL(path.join(RAIZ, 'src', 'gancho-claude.js')).href)
const leerSettingsClaude = () => {
  if (!fs.existsSync(SETTINGS_CLAUDE)) return {}
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_CLAUDE, 'utf8'))
  } catch {
    throw new Error(`No pude leer ${SETTINGS_CLAUDE} (¿tiene un error?). No lo toqué.`)
  }
}
const guardarSettingsClaude = (s) => {
  fs.mkdirSync(path.dirname(SETTINGS_CLAUDE), { recursive: true })
  // Copia de cómo estaba antes de la primera vez que LabCel lo tocó.
  const copia = SETTINGS_CLAUDE + '.antes-de-labcel'
  if (fs.existsSync(SETTINGS_CLAUDE) && !fs.existsSync(copia)) fs.copyFileSync(SETTINGS_CLAUDE, copia)
  fs.writeFileSync(SETTINGS_CLAUDE, JSON.stringify(s, null, 2) + '\n')
}

manejar('labcel:estadoClaudeCode', desdeServidor, async () => {
  const { tieneGancho } = await gancho()
  let instalado = false
  try {
    instalado = tieneGancho(leerSettingsClaude())
  } catch {}
  let ultima = ''
  try {
    ultima = fs.readFileSync(path.join(CARPETA_LABCEL, 'ultima-subida.log'), 'utf8').trim().slice(0, 300)
  } catch {}
  return { instalado, ultima, claudeCode: fs.existsSync(path.join(os.homedir(), '.claude')) }
})

manejar('labcel:instalarClaudeCode', desdeServidor, async (token) => {
  if (!/^cc_[\w-]{20,}$/.test(String(token))) throw new Error('Llave inválida')
  const { scriptSh, scriptPs, entradaGancho, ajustarSettings, MARCA } = await gancho()
  const settings = leerSettingsClaude()
  fs.mkdirSync(CARPETA_LABCEL, { recursive: true })
  const windows = process.platform === 'win32'
  const ruta = path.join(CARPETA_LABCEL, `${MARCA}.${windows ? 'ps1' : 'sh'}`)
  // El script lleva la llave: solo lo puede leer esta cuenta de la computadora.
  fs.writeFileSync(ruta, (windows ? scriptPs : scriptSh)({ servidor: origenPermitido, token }), { mode: 0o700 })
  guardarSettingsClaude(ajustarSettings(settings, entradaGancho({ sistema: process.platform, ruta })))
  return { ok: true, ruta }
})

manejar('labcel:quitarClaudeCode', desdeServidor, async () => {
  const { ajustarSettings, MARCA } = await gancho()
  guardarSettingsClaude(ajustarSettings(leerSettingsClaude(), null))
  for (const ext of ['sh', 'ps1']) fs.rmSync(path.join(CARPETA_LABCEL, `${MARCA}.${ext}`), { force: true })
  return { ok: true }
})

// «Mi PC» queda conectada aunque se cierre la app, se apague la computadora o se actualice: la llave se guarda cifrada
// con la protección del sistema (Windows: DPAPI de esta cuenta; Mac: Llavero) y se reconecta sola al abrir.
function guardarPC(llave, confirmar) {
  if (!safeStorage.isEncryptionAvailable()) return
  conf.pc = { origen: origenPermitido, llave: safeStorage.encryptString(llave).toString('base64'), confirmar: !!confirmar }
  guardarConf(conf)
}
function olvidarPC() {
  if (!conf.pc) return
  delete conf.pc
  guardarConf(conf)
}
function reconectarPC() {
  if (agente || !conf.pc || conf.pc.origen !== origenPermitido) return
  try {
    if (!safeStorage.isEncryptionAvailable()) return
    iniciarAgentePC(safeStorage.decryptString(Buffer.from(conf.pc.llave, 'base64')), conf.pc.confirmar)
  } catch {
    olvidarPC() // no se pudo leer (otra cuenta de Windows, llavero cambiado): se vuelve a conectar a mano
  }
}

manejar('labcel:conectarPC', desdeServidor, async ({ servidor, llave, confirmar }) => {
  if (new URL(servidor).origin !== origenPermitido) throw new Error('Servidor distinto al de la app')
  if (!/^pc_[\w-]{10,}$/.test(String(llave))) throw new Error('Llave inválida')
  iniciarAgentePC(llave, confirmar)
  guardarPC(llave, confirmar)
  return true
})
// Borde naranja + «Detener» mientras el asistente usa esta PC (se arma la primera vez que hace falta).
let aviso = null
const elAviso = () =>
  (aviso ||= crearAviso({
    alDetener: () => {
      agente?.detener()
      agente = null
      ventana?.webContents.send('labcel:estadoPC', 'Detenido desde el aviso naranja. Pulsa «Conectar esta PC» para volver a dejarlo usarla.')
    },
  }))
function iniciarAgentePC(llave, confirmar) {
  agente?.detener()
  agente = crearAgente({
    alActividad: (activo, texto) => {
      ultimaActividadPc = Date.now()
      try {
        if (activo) elAviso().mostrar(texto)
        else aviso?.ocultar()
      } catch {}
    },
    // Autorizaciones de LabCel en la pantalla (aunque la persona tenga otra app al frente).
    alAprobar: (texto) => elAviso().pedirPermiso(texto),
    alCerrarAprobacion: () => aviso?.cerrarPermiso(),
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
}
manejar('labcel:desconectarPC', desdeServidor, async () => {
  agente?.detener()
  agente = null
  olvidarPC()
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
  await apagarLocal()
  conf = {}
  guardarConf(conf)
  mostrarInicio()
}

// ---------- permisos de la Mac (1.32.25) ----------
// macOS pedía cada permiso a media tarea. Esta ventana los pide todos juntos: sale la primera vez que se abre la app y
// cuando una actualización hizo que macOS olvidara alguno (la app no tiene firma de Apple). También en el menú.
let ventanaPermisos = null
let ultimosPermisos = {}
const depsPermisos = () => ({
  systemPreferences,
  ejecutar: (cmd, args) => new Promise((ok, mal) => execFile(cmd, args, { timeout: 120000 }, (e) => (e ? mal(e) : ok()))),
  leerCarpeta: (ruta) => fs.promises.readdir(ruta),
  borrar: (ruta) => fs.promises.rm(ruta, { force: true }),
  abrir: (url) => shell.openExternal(url),
  casa: os.homedir(),
  temporal: os.tmpdir(),
  appId: 'mx.labcel.ia', // el appId de package.json (build.appId)
})
const desdePermisos = (e) => !!ventanaPermisos && !ventanaPermisos.isDestroyed() && e.sender === ventanaPermisos.webContents
function guardarPermisos(estados, pedidos) {
  ultimosPermisos = { ...ultimosPermisos, ...estados }
  conf.permisosMac = { ...permisosMac.recordar(conf.permisosMac, ultimosPermisos), pedidos: !!(pedidos || conf.permisosMac?.pedidos) }
  guardarConf(conf)
}
function abrirPermisosMac() {
  if (process.platform !== 'darwin') return
  if (ventanaPermisos && !ventanaPermisos.isDestroyed()) return ventanaPermisos.focus()
  ventanaPermisos = new BrowserWindow({
    width: 620,
    height: 640,
    title: 'Permisos de la Mac',
    backgroundColor: '#f6f5f2',
    webPreferences: { preload: path.join(__dirname, 'permisos-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  ventanaPermisos.setMenuBarVisibility(false)
  ventanaPermisos.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  ventanaPermisos.webContents.on('will-navigate', (e) => e.preventDefault())
  ventanaPermisos.loadFile(path.join(__dirname, 'permisos-mac.html'))
  // Cerrarla (con «Ahora no» o la X) cuenta como vista: no vuelve a salir sola salvo que se pierda un permiso.
  ventanaPermisos.on('closed', () => {
    ventanaPermisos = null
    guardarPermisos({})
  })
}
async function revisarPermisosAlAbrir() {
  if (process.platform !== 'darwin') return
  const estados = await permisosMac.revisar(depsPermisos(), { aFondo: !!conf.permisosMac?.pedidos })
  ultimosPermisos = estados
  if (permisosMac.debeMostrar(conf.permisosMac, estados)) abrirPermisosMac()
  else guardarPermisos(estados)
}
ipcMain.handle('permisosMac:estado', async (e) => {
  if (!desdePermisos(e)) throw new Error('No permitido')
  const estados = await permisosMac.revisar(depsPermisos(), { aFondo: !!conf.permisosMac?.pedidos })
  const perdidos = permisosMac.perdidos(conf.permisosMac, estados)
  ultimosPermisos = estados
  return { lista: permisosMac.PERMISOS, estados, perdidos }
})
ipcMain.handle('permisosMac:pedirTodos', async (e) => {
  if (!desdePermisos(e)) throw new Error('No permitido')
  const estados = await permisosMac.pedirTodos(depsPermisos(), ultimosPermisos)
  guardarPermisos(estados, true)
  return estados
})
ipcMain.handle('permisosMac:pedir', async (e, id) => {
  if (!desdePermisos(e)) throw new Error('No permitido')
  const estado = await permisosMac.pedir(id, depsPermisos())
  guardarPermisos({ [id]: estado }, true)
  return estado
})
ipcMain.handle('permisosMac:ajustes', async (e, id) => {
  if (!desdePermisos(e)) throw new Error('No permitido')
  const p = permisosMac.PERMISOS.find((x) => x.id === id)
  if (p) await shell.openExternal(permisosMac.AJUSTES + p.ajustes)
})
ipcMain.handle('permisosMac:cerrar', async (e) => {
  if (!desdePermisos(e)) throw new Error('No permitido')
  ventanaPermisos?.close()
})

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
                ? `${dirs.join('\n')}\n\nCada persona instala LabCel IA y escribe esa dirección. Para usarlo fuera de la oficina, ver «Servidor siempre prendido» en el README.`
                : 'Para que otras personas entren, usa «Cambiar de servidor…» → modo dev y marca «Permitir que mi equipo se conecte».',
            })
          },
        },
        { type: 'separator' },
        { label: 'Buscar actualizaciones…', click: () => buscarActualizacion(true) },
        ...(mac ? [{ label: 'Permisos de la Mac…', click: () => abrirPermisosMac() }] : []),
        { label: 'Restaurar respaldo…', enabled: conf.modo === 'local', click: () => restaurarDesdeMenu() },
        {
          label: 'Abrir al encender la computadora',
          type: 'checkbox',
          checked: app.getLoginItemSettings().openAtLogin,
          click: (i) => alInicio(i.checked),
        },
        { label: 'Carpeta de datos', click: () => shell.openPath(app.getPath('userData')) },
        { type: 'separator' },
        mac ? { role: 'close', label: 'Cerrar ventana' } : { label: conf.modo === 'local' ? 'Salir (apaga el servidor)' : 'Salir', click: () => app.quit() },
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

// ---------- micrófono y cámara ----------
// Chromium solo da micrófono y cámara en https o localhost. Si el servidor del equipo es http (red de la oficina,
// Tailscale), se marca ese origen como seguro antes de arrancar. Si se cambia de servidor, la app se reinicia sola.
const necesitaMarcarSeguro = (servidor) => {
  try {
    const u = new URL(servidor)
    return u.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
  } catch {
    return false
  }
}
let origenInseguro = null
try {
  const c = leerConf()
  if (c.modo === 'remoto' && necesitaMarcarSeguro(c.servidor)) {
    origenInseguro = new URL(c.servidor).origin
    app.commandLine.appendSwitch('unsafely-treat-insecure-origin-as-secure', origenInseguro)
  }
} catch {}

// Permisos de la página: micrófono/cámara solo para el servidor elegido (en Mac, además, el permiso del sistema).
const PERMISOS_SERVIDOR = new Set(['media', 'clipboard-sanitized-write', 'fullscreen', 'notifications', 'display-capture'])
function configurarPermisos() {
  const origenDe = (url) => {
    try {
      return new URL(url).origin
    } catch {
      return ''
    }
  }
  session.defaultSession.setPermissionRequestHandler((wc, permiso, responder, detalles) => {
    const origen = origenDe(detalles?.requestingUrl || wc.getURL())
    if (!origenPermitido || origen !== origenPermitido || !PERMISOS_SERVIDOR.has(permiso)) return responder(false)
    if (permiso === 'media' && process.platform === 'darwin') {
      const tipos = detalles?.mediaTypes?.length ? detalles.mediaTypes : ['audio']
      Promise.all(tipos.map((t) => systemPreferences.askForMediaAccess(t === 'video' ? 'camera' : 'microphone')))
        .then((r) => responder(r.every(Boolean)))
        .catch(() => responder(false))
      return
    }
    responder(true)
  })
  session.defaultSession.setPermissionCheckHandler((wc, permiso, origen) => !!origenPermitido && origenDe(origen) === origenPermitido && PERMISOS_SERVIDOR.has(permiso))
  // Compartir pantalla en las llamadas (1.34): sin esto getDisplayMedia falla en Electron. Solo el servidor de LabCel.
  // Donde el sistema tiene su propio selector (macOS 15+) lo usa; si no, sale el nuestro (1.43, elegir-pantalla.cjs) para
  // elegir una app o una pantalla. Sin el audio de la computadora: se oiría la misma llamada otra vez.
  const responder = (id, contestar) => ventana?.webContents.send('labcel:respuestaLlamada', { id, contestar })
  llamadaEntrante = crearLlamadaEntrante({
    BrowserWindow, ipcMain, screen, nativeTheme,
    alSonar: () => { if (ventana && !ventana.isFocused()) process.platform === 'darwin' ? app.dock?.bounce('critical') : ventana.flashFrame(true) },
    alContestar(id) {
      if (ventana?.isMinimized()) ventana.restore()
      mostrarVentana()
      responder(id, true)
    },
    alRechazar: (id) => responder(id, false),
  })
  const elegirPantalla = crearSelector({ BrowserWindow, ipcMain, desktopCapturer, screen, nativeTheme })
  session.defaultSession.setDisplayMediaRequestHandler((peticion, responder) => {
    const origen = origenDe(peticion.securityOrigin || peticion.frame?.url || '')
    // Sin elegir nada, la página recibe un «no» (y Electron además avisa con un error que aquí no importa).
    const contestar = (fuente) => {
      try {
        fuente ? responder({ video: { id: fuente.id, name: fuente.name } }) : responder(null)
      } catch {}
    }
    if (!origenPermitido || origen !== origenPermitido || !ventana || ventana.isDestroyed()) return contestar(null)
    elegirPantalla(ventana).then(contestar, () => contestar(null))
  }, { useSystemPicker: true })
}

// ---------- ciclo de vida ----------
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    mostrarVentana()
    if (ventana?.isMinimized()) ventana.restore()
  })
  app.whenReady().then(async () => {
    app.setAppUserModelId('mx.labcel.ia')
    configurarPermisos()
    conf = leerConf()
    // Para pruebas automáticas: LABCEL_MODO=local arranca directo el servidor local.
    if (process.env.LABCEL_MODO === 'local') conf = { modo: 'local', puerto: process.env.LABCEL_PUERTO || 8787 }
    armarMenu()
    crearVentana()
    // Abierta al encender la computadora: si es el servidor, arranca escondida en la bandeja.
    const oculta = conf.modo === 'local' && (process.argv.includes('--oculta') || app.getLoginItemSettings().wasOpenedAsHidden)
    if (oculta) ventana.hide()
    await abrirSegunConf()
    armarMenu()
    confirmarActualizacionServidor()
    revisarInstalacion().catch(() => {})
    // Mac: los permisos de una vez al abrir (no a media tarea). Unos segundos después, ya con la ventana lista.
    setTimeout(() => revisarPermisosAlAbrir().catch(() => {}), 3000)
    // Buscar actualizaciones al rato de abrir y luego cada 15 minutos (1.32.26; antes 6 horas). Se instalan solas cuando
    // la computadora no se usa un rato; si es el servidor, de madrugada.
    setTimeout(() => buscarActualizacion(false), 30e3)
    setInterval(() => buscarActualizacion(false), actualizarSolo.CADA_BUSCAR_MS)
    setInterval(instalarSiNoSeUsa, 60e3)
    setInterval(() => instalarDeNocheSiToca().catch(() => {}), 10 * 60e3)
    app.on('activate', mostrarVentana)
  })
  app.on('window-all-closed', () => {
    // Si esta computadora es el servidor, sigue en la bandeja; si no, se cierra (en Mac se queda en el Dock).
    if (local && !saliendo) return
    if (process.platform !== 'darwin') app.quit()
  })
  let apagado = false
  app.on('before-quit', async (e) => {
    // Mac: la versión ya bajada se cambia al salir (sin volver a abrir la app). Windows lo hace solo (autoInstallOnAppQuit).
    if (listaParaInstalar?.alSalir) {
      const l = listaParaInstalar
      listaParaInstalar = null
      try {
        l.alSalir()
      } catch {}
    }
    saliendo = true
    agente?.detener()
    if (local && !apagado) {
      e.preventDefault()
      apagado = true
      await apagarLocal().catch(() => {})
      app.quit()
    }
  })
}
