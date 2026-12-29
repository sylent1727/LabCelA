// Puente de la ventanita «Te están llamando» (1.53). El proceso principal revisa que quien llama sea esa ventana.
'use strict'
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('llamada', {
  datos: () => ipcRenderer.invoke('llamada:datos'),
  responder: (contestar) => ipcRenderer.invoke('llamada:responder', !!contestar),
})
