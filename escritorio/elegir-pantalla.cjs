// Selector de «Compartir pantalla» (1.43): una pantalla completa o una sola app. Vive en la app de escritorio y no en la
// página: el servidor nunca ve las miniaturas ni los nombres de lo que la persona tiene abierto, solo recibe lo que eligió.
// (El navegador normal y macOS 15+ ya traen el suyo.)
'use strict'
const path = require('node:path')

const TAM = { width: 320, height: 180 }
const mismaVentana = (a, b) => String(a).split(':').slice(0, 2).join(':') === String(b).split(':').slice(0, 2).join(':')
const imagen = (n) => (n && !n.isEmpty() ? n.toDataURL() : '')

// Lo que se pinta: pantallas con nombre en español (Windows dice «Screen 1») y las apps, sin el propio selector.
function prepararFuentes(fuentes, { pantallas = [], principal = null, propia = '' } = {}) {
  const lista = fuentes.filter((f) => !propia || !mismaVentana(f.id, propia))
  const deTipo = (t) => lista.filter((f) => String(f.id).startsWith(t + ':'))
  const completas = deTipo('screen')
  return {
    pantallas: completas.map((f, i) => {
      const p = pantallas.find((x) => String(x.id) === String(f.display_id))
      const detalle = p ? [`${Math.round(p.size.width * (p.scaleFactor || 1))} × ${Math.round(p.size.height * (p.scaleFactor || 1))}`, completas.length > 1 && p.id === principal ? 'principal' : ''].filter(Boolean).join(' · ') : ''
      return { id: f.id, nombre: completas.length > 1 ? `Pantalla ${i + 1}` : 'Toda la pantalla', detalle, imagen: imagen(f.thumbnail), icono: '' }
    }),
    apps: deTipo('window').filter((f) => String(f.name || '').trim()).map((f) => ({ id: f.id, nombre: String(f.name).trim().slice(0, 200), detalle: '', imagen: imagen(f.thumbnail), icono: imagen(f.appIcon) })),
  }
}

// Abre el selector sobre la ventana de LabCel. Devuelve la fuente elegida o null (canceló o la cerró).
function crearSelector({ BrowserWindow, ipcMain, desktopCapturer, screen, nativeTheme }) {
  let abierto = null // { ventana, terminar, fuentes: id → fuente }
  const desde = (e) => !!abierto && !abierto.ventana.isDestroyed() && e.sender === abierto.ventana.webContents
  // Por partes: con muchas apps abiertas las miniaturas tardan varios segundos, los nombres no llegan a uno.
  ipcMain.handle('pantalla:fuentes', async (e, tipo, conFoto) => {
    if (!desde(e)) throw new Error('No permitido')
    const este = abierto
    const apps = tipo === 'apps'
    const fuentes = await desktopCapturer.getSources({ types: [apps ? 'window' : 'screen'], thumbnailSize: conFoto ? TAM : { width: 0, height: 0 }, fetchWindowIcons: apps && !!conFoto })
    if (abierto !== este) return []
    for (const f of fuentes) este.fuentes.set(f.id, f)
    return prepararFuentes(fuentes, { pantallas: screen.getAllDisplays(), principal: screen.getPrimaryDisplay().id, propia: este.ventana.getMediaSourceId() })[apps ? 'apps' : 'pantallas']
  })
  ipcMain.handle('pantalla:elegir', async (e, id) => {
    if (!desde(e)) throw new Error('No permitido')
    abierto.terminar(abierto.fuentes.get(id) || null)
  })

  return function elegir(padre) {
    if (abierto) {
      abierto.ventana.focus()
      return Promise.resolve(null)
    }
    return new Promise((resolve) => {
      const area = screen.getDisplayMatching(padre.getBounds()).workAreaSize
      const ventana = new BrowserWindow({
        parent: padre,
        modal: true,
        width: Math.min(820, area.width),
        height: Math.min(620, area.height),
        minWidth: 360,
        minHeight: 320,
        minimizable: false,
        maximizable: false,
        title: 'Compartir pantalla',
        backgroundColor: nativeTheme.shouldUseDarkColors ? '#171614' : '#f6f5f2',
        webPreferences: { preload: path.join(__dirname, 'elegir-pantalla-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
      })
      let elegida = null
      abierto = {
        ventana,
        fuentes: new Map(),
        terminar(f) {
          elegida = f
          ventana.close()
        },
      }
      ventana.setMenuBarVisibility(false)
      ventana.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      ventana.webContents.on('will-navigate', (e) => e.preventDefault())
      ventana.on('closed', () => {
        abierto = null
        resolve(elegida)
      })
      ventana.loadFile(path.join(__dirname, 'elegir-pantalla.html')).catch(() => !ventana.isDestroyed() && ventana.close())
    })
  }
}

module.exports = { prepararFuentes, crearSelector }
