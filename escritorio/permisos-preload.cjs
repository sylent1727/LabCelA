// Puente de la ventana «Permisos de la Mac» (1.32.25). El proceso principal revisa que quien llama sea esa ventana.
'use strict'
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('permisosMac', {
  estado: () => ipcRenderer.invoke('permisosMac:estado'),
  pedirTodos: () => ipcRenderer.invoke('permisosMac:pedirTodos'),
  pedir: (id) => ipcRenderer.invoke('permisosMac:pedir', String(id)),
  ajustes: (id) => ipcRenderer.invoke('permisosMac:ajustes', String(id)),
  cerrar: () => ipcRenderer.invoke('permisosMac:cerrar'),
})
