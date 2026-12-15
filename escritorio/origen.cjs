// Origen del servidor tras cargar la página (1.32.11). Si la app se configuró con http:// y el servidor la manda a
// https:// del MISMO dominio (Caddy lo hace), el origen bueno es el https. Antes la app seguía esperando el http y
// rechazaba todo lo que pedía la página («No permitido» al conectar la PC). Cualquier otro cambio NO se acepta.
function origenTrasRedireccion(esperado, real) {
  try {
    const a = new URL(esperado)
    const b = new URL(real)
    if (a.origin === b.origin) return a.origin
    const puertoNormal = (u) => u.port === '' || (u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443')
    if (a.protocol === 'http:' && b.protocol === 'https:' && a.hostname === b.hostname && puertoNormal(a) && puertoNormal(b)) return b.origin
    return a.origin
  } catch {
    return esperado
  }
}
module.exports = { origenTrasRedireccion }
