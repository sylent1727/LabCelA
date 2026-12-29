// Lo único que la página puede pedirle a la app de escritorio. El proceso principal vuelve a revisar
// que quien llama sea el servidor elegido (o la pantalla de inicio) antes de hacer cualquier cosa.
'use strict'
const { contextBridge, ipcRenderer } = require('electron')

if (location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('labcelInicio', {
    elegir: (opciones) => ipcRenderer.invoke('inicio:elegir', opciones),
  })
} else {
  contextBridge.exposeInMainWorld('labcel', {
    info: () => ipcRenderer.invoke('labcel:info'),
    listarSesionesClaude: () => ipcRenderer.invoke('labcel:listarSesionesClaude'),
    leerSesionesClaude: (rutas) => ipcRenderer.invoke('labcel:leerSesionesClaude', rutas),
    estadoClaudeCode: () => ipcRenderer.invoke('labcel:estadoClaudeCode'),
    instalarClaudeCode: (token) => ipcRenderer.invoke('labcel:instalarClaudeCode', token),
    quitarClaudeCode: () => ipcRenderer.invoke('labcel:quitarClaudeCode'),
    conectarPC: (opciones) => ipcRenderer.invoke('labcel:conectarPC', opciones),
    desconectarPC: () => ipcRenderer.invoke('labcel:desconectarPC'),
    estadoPC: () => ipcRenderer.invoke('labcel:estadoPC'),
    alCambiarPC: (fn) => ipcRenderer.on('labcel:estadoPC', (_e, texto) => fn(String(texto))),
    alProgresoActualizacion: (fn) => ipcRenderer.on('labcel:progresoActualizacion', (_e, p) => fn(p && typeof p === 'object' ? p : {})),
    cambiarServidor: () => ipcRenderer.invoke('labcel:cambiarServidor'),
    // «Te están llamando» encima de todo (1.53). null = ya no suena.
    llamadaEntrante: (datos) => ipcRenderer.invoke('labcel:llamadaEntrante', datos),
    alResponderLlamada: (fn) => ipcRenderer.on('labcel:respuestaLlamada', (_e, r) => fn({ id: Number(r?.id), contestar: r?.contestar === true })),
  })
}
