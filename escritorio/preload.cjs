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
    sincroClaude: () => ipcRenderer.invoke('labcel:sincroClaude'),
    guardarSincroClaude: (reglas) => ipcRenderer.invoke('labcel:guardarSincroClaude', reglas),
    pendientesClaude: () => ipcRenderer.invoke('labcel:pendientesClaude'),
    marcarSincroClaude: (datos) => ipcRenderer.invoke('labcel:marcarSincroClaude', datos),
    conectarPC: (opciones) => ipcRenderer.invoke('labcel:conectarPC', opciones),
    desconectarPC: () => ipcRenderer.invoke('labcel:desconectarPC'),
    estadoPC: () => ipcRenderer.invoke('labcel:estadoPC'),
    alCambiarPC: (fn) => ipcRenderer.on('labcel:estadoPC', (_e, texto) => fn(String(texto))),
    cambiarServidor: () => ipcRenderer.invoke('labcel:cambiarServidor'),
  })
}
