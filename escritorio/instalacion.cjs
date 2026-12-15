// ¿Se instaló la versión nueva? (1.31.1)
// En Windows la app se cierra y el instalador corre solo. Si Windows lo bloquea (p. ej. el «Control inteligente de
// aplicaciones» con instaladores sin firma digital), la app vuelve a abrir en la versión de antes y, sin esto, pedía
// «Reiniciar y actualizar» una y otra vez. Ahora se anota el intento, se nota al volver a abrir y se avisa UNA vez.
'use strict'
const { execFile } = require('node:child_process')

// Antes de cerrar para instalar.
function anotarIntento(conf, de, a, ahora = Date.now()) {
  conf.actualizando = { de, a, cuando: ahora }
  return conf
}

// Al abrir: { resultado: 'ninguno' | 'actualizada' | 'fallida', version }. Cambia conf (guárdala después).
function revisarIntento(conf, versionActual, ahora = Date.now()) {
  const i = conf.actualizando
  if (!i || !i.a) return { resultado: 'ninguno' }
  delete conf.actualizando
  if (versionActual === i.a) {
    if (conf.bloqueada?.version === i.a) delete conf.bloqueada
    return { resultado: 'actualizada', version: i.a }
  }
  // Un intento de hace más de un día ya no dice nada de esta vez.
  if (ahora - Number(i.cuando || 0) > 24 * 3600e3) return { resultado: 'ninguno' }
  const veces = conf.bloqueada?.version === i.a ? (conf.bloqueada.veces || 1) + 1 : 1
  conf.bloqueada = { version: i.a, veces, cuando: ahora }
  return { resultado: 'fallida', version: i.a, veces }
}

// Sin pedirlo la persona, no se vuelve a ofrecer una versión que ya no se pudo instalar.
const callarAviso = (conf, version) => conf.bloqueada?.version === version

// Control inteligente de aplicaciones de Windows: 1 = encendido (bloquea lo que no tiene firma ni reputación).
function controlInteligenteActivo() {
  if (process.platform !== 'win32') return Promise.resolve(false)
  return new Promise((ok) =>
    execFile('reg', ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\CI\\Policy', '/v', 'VerifiedAndReputablePolicyState'], { timeout: 5000, windowsHide: true }, (e, salida) =>
      ok(!e && /VerifiedAndReputablePolicyState\s+REG_DWORD\s+0x1\b/i.test(String(salida)))
    )
  )
}

function textoFallida({ version, actual, controlInteligente, sistema = 'win32' }) {
  if (sistema === 'darwin')
    return {
      message: `No se pudo instalar LabCel IA ${version}`,
      detail:
        `La app no se pudo cambiar sola (puede que esta cuenta de la Mac no tenga permiso sobre Aplicaciones). Sigues en la ${actual} y todo funciona: la pantalla, el chat y la IA vienen del servidor del equipo.\n\n` +
        'Para instalarla a mano: cierra LabCel IA (Cmd+Q), abre el instalador que quedó en Descargas, arrastra LabCel IA a Aplicaciones y elige «Reemplazar».',
      buttons: ['Entendido', 'Abrir la página de descarga'],
    }
  return {
    message: `No se pudo instalar LabCel IA ${version}`,
    detail:
      (controlInteligente
        ? 'Windows lo bloqueó: su «Control inteligente de aplicaciones» no deja abrir instaladores sin firma digital, y el de LabCel IA todavía no la tiene. '
        : 'El instalador no terminó (pudo bloquearlo Windows o el antivirus). ') +
      `Sigues en la ${actual} y todo funciona: la pantalla, el chat y la IA vienen del servidor del equipo, que ya está al día; solo lo nuevo de la app de escritorio (por ejemplo, el aviso naranja al usar tu PC) espera a la versión nueva.\n\n` +
      'Ya no te lo vuelvo a pedir para esta versión. Cuando quieras intentarlo otra vez: menú LabCel IA → «Buscar actualizaciones…».',
    buttons: ['Entendido', 'Abrir la página de descarga'],
  }
}

module.exports = { anotarIntento, revisarIntento, callarAviso, controlInteligenteActivo, textoFallida }
