// «Te están llamando» (1.53): ventanita de la app, encima de todo aunque LabCel esté minimizada, con Contestar y Ahora no.
// El sonido y el tiempo que suena los lleva la página (public/llamadas.js): aquí solo se muestra y se regresa la respuesta.
'use strict'
const path = require('node:path')

const TAM = { width: 380, height: 176 }
const MAXIMO_MS = 70 * 1000 // si la página se cierra o se traba, no se queda sonando a la vista
const corto = (t, n) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

// Lo único que se acepta de la página: número de llamada y dos textos cortos.
function limpiarLlamada(d) {
  const id = Number(d?.id)
  if (!Number.isInteger(id) || id <= 0) return null
  return { id, quien: corto(d.quien, 80) || 'Alguien del equipo', titulo: corto(d.titulo, 120) }
}

function crearLlamadaEntrante({ BrowserWindow, ipcMain, screen, nativeTheme, alContestar, alRechazar = () => {}, alSonar = () => {} }) {
  let abierta = null // { ventana, datos, reloj }
  const desde = (e) => !!abierta && !abierta.ventana.isDestroyed() && e.sender === abierta.ventana.webContents
  function cerrar() {
    if (!abierta) return
    const { ventana, reloj } = abierta
    abierta = null
    clearTimeout(reloj)
    if (!ventana.isDestroyed()) ventana.destroy()
  }
  ipcMain.handle('llamada:datos', (e) => {
    if (!desde(e)) throw new Error('No permitido')
    return abierta.datos
  })
  ipcMain.handle('llamada:responder', (e, contestar) => {
    if (!desde(e)) throw new Error('No permitido')
    const { id } = abierta.datos
    cerrar()
    ;(contestar ? alContestar : alRechazar)(id)
  })

  return {
    cerrar,
    mostrar(crudo) {
      const datos = limpiarLlamada(crudo)
      if (!datos) return cerrar()
      if (abierta?.datos.id === datos.id) return
      cerrar()
      const a = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
      const ventana = new BrowserWindow({
        ...TAM,
        x: Math.round(a.x + a.width - TAM.width - 16),
        y: Math.round(a.y + a.height - TAM.height - 16),
        show: false,
        frame: false,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        title: 'Llamada de LabCel IA',
        backgroundColor: nativeTheme.shouldUseDarkColors ? '#201f1c' : '#ffffff',
        webPreferences: { preload: path.join(__dirname, 'llamada-entrante-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
      })
      ventana.setAlwaysOnTop(true, 'screen-saver')
      ventana.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true })
      ventana.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      ventana.webContents.on('will-navigate', (e) => e.preventDefault())
      const esta = { ventana, datos, reloj: setTimeout(() => abierta === esta && cerrar(), MAXIMO_MS) }
      abierta = esta
      ventana.on('closed', () => { if (abierta === esta) { clearTimeout(esta.reloj); abierta = null } })
      ventana.once('ready-to-show', () => { if (abierta === esta) ventana.showInactive() }) // sin quitarle el teclado a lo que esté haciendo
      ventana.loadFile(path.join(__dirname, 'llamada-entrante.html')).catch(() => abierta === esta && cerrar())
      alSonar()
    },
  }
}

module.exports = { crearLlamadaEntrante, limpiarLlamada }
