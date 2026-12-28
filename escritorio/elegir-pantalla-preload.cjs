// Puente del selector de «Compartir pantalla» (1.43). El proceso principal revisa que quien llama sea esa ventana.
'use strict'
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('selector', {
  fuentes: (tipo, conFoto) => ipcRenderer.invoke('pantalla:fuentes', String(tipo), !!conFoto),
  elegir: (id) => ipcRenderer.invoke('pantalla:elegir', id ? String(id) : null),
})
