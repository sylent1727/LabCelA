// Aviso de que LabCel IA está usando la PC (1.31): borde naranja en cada pantalla y una pastilla arriba
// con lo que está haciendo y el botón «Detener».
// · El borde no estorba: los clics pasan a lo de abajo (setIgnoreMouseEvents) y nunca toma el foco.
// · No sale en las capturas que toma el agente (setContentProtection), para que el modelo vea la pantalla limpia.
// · «Detener» cambia el título de la página a «detener»; aquí se escucha sin preload ni permisos extra.
'use strict'
const { BrowserWindow, screen } = require('electron')

const NARANJA = '#e8743b'

const htmlBorde = () => `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden}
.borde{position:fixed;inset:0;border:4px solid ${NARANJA};box-shadow:inset 0 0 18px rgba(232,116,59,.55);border-radius:6px;pointer-events:none}
</style></head><body><div class="borde"></div></body></html>`

const htmlPastilla = () => `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden;font:13px/1.2 "Segoe UI",system-ui,-apple-system,sans-serif}
.p{display:flex;align-items:center;gap:10px;height:100%;box-sizing:border-box;padding:0 6px 0 14px;background:#1d1d1d;color:#f3f3f3;border:1px solid ${NARANJA};border-radius:999px}
.punto{width:8px;height:8px;border-radius:50%;background:${NARANJA};flex:none;animation:l 1.2s ease-in-out infinite}
@keyframes l{50%{opacity:.35}}
.t{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.t b{font-weight:600}
button{flex:none;font:inherit;color:#fff;background:${NARANJA};border:0;border-radius:999px;padding:5px 12px;cursor:pointer}
button:hover{filter:brightness(1.1)}
</style></head><body><div class="p"><span class="punto"></span><span class="t"><b>LabCel IA usa tu PC</b> · <span id="que">Trabajando</span></span><button id="d">Detener</button></div>
<script>document.getElementById('d').onclick=()=>{document.title='detener'}</script></body></html>`

const url = (html) => 'data:text/html;charset=utf-8,' + encodeURIComponent(html)

function crearAviso({ alDetener }) {
  let bordes = []
  let pastilla = null
  let visible = false
  let texto = 'Trabajando'

  const comunes = {
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true },
  }
  const encima = (v) => {
    v.setAlwaysOnTop(true, 'screen-saver')
    v.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true })
    try {
      v.setContentProtection(true) // fuera de las capturas de pantalla
    } catch {}
  }

  function armar() {
    for (const d of screen.getAllDisplays()) {
      const v = new BrowserWindow({ ...comunes, ...d.bounds, focusable: false })
      v.setIgnoreMouseEvents(true)
      encima(v)
      v.loadURL(url(htmlBorde()))
      bordes.push(v)
    }
    const p = screen.getPrimaryDisplay().workArea
    const ancho = 420
    pastilla = new BrowserWindow({ ...comunes, width: ancho, height: 36, x: Math.round(p.x + (p.width - ancho) / 2), y: p.y + 10, focusable: false })
    encima(pastilla)
    pastilla.webContents.on('page-title-updated', (e, titulo) => {
      e.preventDefault()
      if (titulo !== 'detener') return
      pastilla.webContents.executeJavaScript("document.title=''").catch(() => {})
      ocultar()
      alDetener?.()
    })
    pastilla.webContents.on('will-navigate', (e) => e.preventDefault())
    pastilla.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    pastilla.webContents.on('did-finish-load', () => ponerTexto())
    pastilla.loadURL(url(htmlPastilla()))
  }
  function ponerTexto() {
    if (!pastilla || pastilla.isDestroyed()) return
    pastilla.webContents.executeJavaScript(`document.getElementById('que').textContent=${JSON.stringify(texto)}`).catch(() => {})
  }
  function quitar() {
    for (const v of [...bordes, pastilla]) if (v && !v.isDestroyed()) v.destroy()
    bordes = []
    pastilla = null
  }

  function mostrar(t) {
    if (t) texto = String(t).slice(0, 120)
    if (!visible) {
      visible = true
      if (!pastilla || pastilla.isDestroyed()) armar()
      for (const v of [...bordes, pastilla]) v.showInactive()
    }
    ponerTexto()
  }
  function ocultar() {
    if (!visible) return
    visible = false
    for (const v of [...bordes, pastilla]) if (v && !v.isDestroyed()) v.hide()
  }
  // Si cambian las pantallas (se conecta o quita un monitor), se vuelve a armar la próxima vez.
  const rearmar = () => {
    const estaba = visible
    ocultar()
    quitar()
    if (estaba) mostrar()
  }
  screen.on('display-added', rearmar)
  screen.on('display-removed', rearmar)
  screen.on('display-metrics-changed', rearmar)

  return {
    mostrar,
    ocultar,
    get visible() {
      return visible
    },
    cerrar() {
      screen.off('display-added', rearmar)
      screen.off('display-removed', rearmar)
      screen.off('display-metrics-changed', rearmar)
      quitar()
      visible = false
    },
  }
}

module.exports = { crearAviso, htmlBorde, htmlPastilla }
