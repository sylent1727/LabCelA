// Permisos de la Mac (1.32.25): antes macOS los pedía uno por uno conforme la IA los iba necesitando (a media tarea).
// Ahora la ventana «Permisos de la Mac» los pide todos juntos la primera vez que se abre la app, y vuelve a salir si
// macOS «olvidó» alguno: la app no tiene firma de Apple, así que tras actualizarla macOS puede dejar el permiso
// activado en Ajustes pero sin que sirva (hay que quitar LabCel IA de la lista y volver a darlo).
// Todo lo de Electron y del sistema llega inyectado (pruebas sin Mac).
'use strict'
const path = require('path')

const AJUSTES = 'x-apple.systempreferences:com.apple.preference.security?'

const PERMISOS = [
  { id: 'accesibilidad', nombre: 'Accesibilidad', para: 'Ver y controlar ventanas, ratón y teclado cuando le pides algo en tu Mac.', ajustes: 'Privacy_Accessibility' },
  { id: 'pantalla', nombre: 'Grabación de pantalla', para: 'Tomar capturas para ver lo que tienes abierto.', ajustes: 'Privacy_ScreenCapture', reiniciar: true },
  { id: 'automatizacion', nombre: 'Controlar «System Events»', para: 'Saber qué app está al frente y escribir en ella.', ajustes: 'Privacy_Automation' },
  { id: 'carpetas', nombre: 'Escritorio, Documentos y Descargas', para: 'Leer y buscar tus archivos cuando se lo pides.', ajustes: 'Privacy_FilesAndFolders' },
  { id: 'microfono', nombre: 'Micrófono', para: 'Hablarle al asistente.', ajustes: 'Privacy_Microphone' },
  { id: 'camara', nombre: 'Cámara', para: 'Mostrarle fotos de equipos, tickets o documentos.', ajustes: 'Privacy_Camera' },
]
// Los que se pueden perder al actualizar la app (los que más se usan para trabajar en la Mac).
const SE_PIERDEN = ['accesibilidad', 'pantalla']
const CARPETAS = ['Desktop', 'Documents', 'Downloads']
// 1.32.26: nombre del permiso para tccutil. Sin firma de Apple, cada versión nueva es «otra app» para macOS: en Ajustes
// LabCel IA sigue activado, pero ese permiso era de la versión anterior y ya no sirve. Hay que borrar el registro viejo
// (solo el de LabCel IA) para que macOS vuelva a preguntar por esta versión.
const TCC = { accesibilidad: 'Accessibility', pantalla: 'ScreenCapture' }
const SYSTEM_EVENTS = 'Application("System Events").processes.length'

const deMedio = (s) => (s === 'granted' ? 'si' : s === 'not-determined' ? '?' : 'no')

// Lo que se puede saber SIN que macOS pregunte nada. Automatización y carpetas solo se revisan (con `aFondo`) cuando
// ya se pidieron una vez: si ya se decidieron, revisarlas no saca ninguna pregunta.
async function revisar(d, { aFondo = false } = {}) {
  const sp = d.systemPreferences
  const r = {
    accesibilidad: sp.isTrustedAccessibilityClient(false) ? 'si' : 'no',
    pantalla: sp.getMediaAccessStatus('screen') === 'granted' ? 'si' : 'no',
    automatizacion: '?',
    carpetas: '?',
    microfono: deMedio(sp.getMediaAccessStatus('microphone')),
    camara: deMedio(sp.getMediaAccessStatus('camera')),
  }
  if (aFondo) {
    r.automatizacion = await systemEvents(d)
    r.carpetas = await carpetas(d)
  }
  return r
}

async function systemEvents(d) {
  try {
    await d.ejecutar('osascript', ['-l', 'JavaScript', '-e', SYSTEM_EVENTS])
    return 'si'
  } catch {
    return 'no' // -1743 = no permitido
  }
}
async function carpetas(d) {
  let todas = 'si'
  for (const c of CARPETAS) {
    try {
      await d.leerCarpeta(path.join(d.casa, c)) // async: si macOS pregunta, no congela la app
    } catch (e) {
      if (e && (e.code === 'EPERM' || e.code === 'EACCES')) todas = 'no'
    }
  }
  return todas
}

// Pide uno: saca la pregunta de macOS y, si macOS no pregunta (ya se negó antes o así es ese permiso), abre Ajustes en
// el lugar exacto. Devuelve el estado después de pedirlo.
async function pedir(id, d) {
  const sp = d.systemPreferences
  const p = PERMISOS.find((x) => x.id === id)
  if (!p) throw new Error('Permiso desconocido')
  let estado = '?'
  if (TCC[id] && d.appId && !yaDado(id, sp)) await d.ejecutar('tccutil', ['reset', TCC[id], d.appId]).catch(() => {})
  if (id === 'accesibilidad') {
    estado = sp.isTrustedAccessibilityClient(true) ? 'si' : 'no' // con true macOS muestra su aviso
  } else if (id === 'pantalla') {
    if (sp.getMediaAccessStatus('screen') !== 'granted') {
      // La misma captura que usa la IA: así macOS registra a LabCel IA en la lista y pregunta.
      const archivo = path.join(d.temporal, `labcel-permiso-${Date.now()}.jpg`)
      await d.ejecutar('screencapture', ['-x', '-t', 'jpg', archivo]).catch(() => {})
      await d.borrar(archivo).catch(() => {})
    }
    estado = sp.getMediaAccessStatus('screen') === 'granted' ? 'si' : 'no'
  } else if (id === 'automatizacion') {
    estado = await systemEvents(d)
  } else if (id === 'carpetas') {
    estado = await carpetas(d)
  } else {
    const medio = id === 'microfono' ? 'microphone' : 'camera'
    if (sp.getMediaAccessStatus(medio) === 'not-determined') await sp.askForMediaAccess(medio).catch(() => false)
    estado = deMedio(sp.getMediaAccessStatus(medio))
  }
  if (estado !== 'si') await d.abrir(AJUSTES + p.ajustes).catch(() => {})
  return estado
}

const yaDado = (id, sp) => (id === 'accesibilidad' ? sp.isTrustedAccessibilityClient(false) : sp.getMediaAccessStatus('screen') === 'granted')

// Todos, uno tras otro (cada pregunta de macOS sale cuando se contesta la anterior).
async function pedirTodos(d, faltan) {
  const r = {}
  for (const p of PERMISOS) {
    if (faltan && faltan[p.id] === 'si') {
      r[p.id] = 'si'
      continue
    }
    r[p.id] = await pedir(p.id, { ...d, abrir: async () => {} }) // Ajustes se abre al final, en el primero que falte
  }
  const primero = PERMISOS.find((p) => r[p.id] !== 'si')
  if (primero) await d.abrir(AJUSTES + primero.ajustes).catch(() => {})
  return r
}

// ¿Se muestra la ventana al abrir? La primera vez siempre; después, solo si se perdió algo que ya estaba (actualización).
function debeMostrar(guardado, estados) {
  if (!guardado || !guardado.visto) return true
  return SE_PIERDEN.some((id) => guardado.tenia?.[id] === 'si' && estados[id] !== 'si')
}
function perdidos(guardado, estados) {
  return SE_PIERDEN.filter((id) => guardado?.tenia?.[id] === 'si' && estados[id] !== 'si')
}
// Lo que se guarda en labcel.json: que ya se vio y qué estaba dado (para notar si una actualización lo quita).
function recordar(guardado, estados) {
  const tenia = { ...(guardado?.tenia || {}) }
  for (const id of Object.keys(estados)) if (estados[id] === 'si' || estados[id] === 'no') tenia[id] = estados[id]
  return { visto: true, pedidos: !!guardado?.pedidos, tenia }
}

module.exports = { PERMISOS, SE_PIERDEN, CARPETAS, AJUSTES, TCC, revisar, pedir, pedirTodos, debeMostrar, perdidos, recordar }
