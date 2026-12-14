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

// Ventana de permiso: encima de todo, se puede dar clic (no toma el foco: no interrumpe lo que escribes). Sí / No cambian
// el título de la página ('si' / 'no').
const escHtml = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const htmlPermiso = (texto) => `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden;font:14px/1.35 "Segoe UI",system-ui,-apple-system,sans-serif}
.c{box-sizing:border-box;height:100%;display:flex;flex-direction:column;gap:10px;padding:14px 16px;background:#1d1d1d;color:#f3f3f3;border:2px solid ${NARANJA};border-radius:12px}
.t{font-weight:600;color:${NARANJA}}
.d{flex:1;overflow:auto;white-space:pre-wrap;word-break:break-word}
.b{display:flex;gap:8px;justify-content:flex-end}
button{font:inherit;color:#fff;background:#333;border:1px solid #555;border-radius:8px;padding:7px 16px;cursor:pointer}
button.si{background:${NARANJA};border-color:${NARANJA};font-weight:600}
button:hover{filter:brightness(1.15)}
</style></head><body><div class="c"><div class="t">LabCel IA te pide permiso</div><div class="d">${escHtml(texto)}</div>
<div class="b"><button id="no">No</button><button id="si" class="si">Permitir</button></div></div>
<script>document.getElementById('si').onclick=()=>{document.title='si'};document.getElementById('no').onclick=()=>{document.title='no'}</script></body></html>`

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
  // Autorización en pantalla. Una a la vez: si llega otra, la anterior se cierra sin contestar (null).
  let permiso = null // { ventana, terminar }
  function cerrarPermiso(valor = null) {
    const p = permiso
    if (!p) return
    permiso = null
    if (!p.ventana.isDestroyed()) p.ventana.destroy()
    p.terminar(valor)
  }
  function pedirPermiso(textoPermiso) {
    cerrarPermiso(null)
    return new Promise((terminar) => {
      const a = screen.getPrimaryDisplay().workArea
      const ancho = 460
      const alto = 170
      const v = new BrowserWindow({ ...comunes, width: ancho, height: alto, x: Math.round(a.x + (a.width - ancho) / 2), y: a.y + 54, focusable: true })
      encima(v)
      permiso = { ventana: v, terminar }
      v.webContents.on('page-title-updated', (e, titulo) => {
        e.preventDefault()
        if (titulo === 'si' || titulo === 'no') cerrarPermiso(titulo === 'si')
      })
      v.webContents.on('will-navigate', (e) => e.preventDefault())
      v.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      v.on('closed', () => permiso?.ventana === v && cerrarPermiso(null))
      v.webContents.once('did-finish-load', () => !v.isDestroyed() && v.showInactive())
      v.loadURL(url(htmlPermiso(textoPermiso)))
    })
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
    pedirPermiso,
    cerrarPermiso: () => cerrarPermiso(null),
    cerrar() {
      cerrarPermiso(null)
      screen.off('display-added', rearmar)
      screen.off('display-removed', rearmar)
      screen.off('display-metrics-changed', rearmar)
      quitar()
      visible = false
    },
  }
}

module.exports = { crearAviso, htmlBorde, htmlPastilla, htmlPermiso }
