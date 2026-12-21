// Actualizaciones sin hacer nada (1.32.26). Antes la app buscaba al abrir y luego cada 6 horas, y al bajar la versión
// preguntaba «Reiniciar y actualizar / Después»: para tenerla pronto había que ir a «Buscar actualizaciones…».
// Ahora busca cada 15 minutos (y al volver a la ventana si pasaron 5), la baja sola y la instala sola cuando la
// computadora lleva unos minutos sin usarse (ni la persona ni la IA en «Mi PC»), o al cerrar la app.
// La pregunta solo sale con «Buscar actualizaciones…» del menú, en la computadora que es el servidor (esa se instala de
// madrugada) o si en la Mac la cuenta no puede cambiar la app sola.
'use strict'

const CADA_BUSCAR_MS = 15 * 60e3
const AL_VOLVER_MS = 5 * 60e3
const INACTIVA_S = 5 * 60 // segundos sin tocar teclado ni ratón
const PC_QUIETA_MS = 5 * 60e3 // la IA no ha usado la PC en este tiempo
const DETALLE_SOLA = 'Se instala sola cuando dejes la computadora unos minutos, o al cerrar la app. Tu sesión se queda.'

// ¿Toca buscar al volver a la ventana?
const tocaBuscarAlVolver = (ahora, ultima) => ahora - (Number(ultima) || 0) >= AL_VOLVER_MS

// ¿Se instala sola esta vez, sin preguntar?
const instalaSola = ({ manual, local, puedeSola = true }) => !manual && !local && !!puedeSola

// ¿Ya se puede instalar la que está lista?
function tocaInstalar({ lista, local, inactivoS, ahora, ultimaPc }) {
  if (!lista || local) return false
  if (!(Number(inactivoS) >= INACTIVA_S)) return false
  return ahora - (Number(ultimaPc) || 0) >= PC_QUIETA_MS
}

module.exports = { CADA_BUSCAR_MS, AL_VOLVER_MS, INACTIVA_S, PC_QUIETA_MS, DETALLE_SOLA, tocaBuscarAlVolver, instalaSola, tocaInstalar }
