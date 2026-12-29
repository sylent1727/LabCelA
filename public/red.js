// Mientras el servidor se reinicia para actualizarse, el proxy contesta 502 a todo (1.50). Aquí lo que se pidió espera a que
// vuelva y se manda otra vez, con un aviso, en vez de enseñar el error. Repetir es seguro: el servidor termina lo que ya había
// recibido antes de apagarse (src/iniciar.js), así que ese 502 es de algo que nunca le llegó. Los errores propios de LabCel
// traen JSON y no se tocan. Sin internet (el navegador ni sale) tampoco se espera: cada pantalla ya lo dice.
const real = window.fetch.bind(window)
const esperar = (ms) => new Promise((r) => setTimeout(r, ms))
export const sinServidor = (r) => [502, 503, 504].includes(r.status) && !(r.headers.get('content-type') || '').includes('json')

let volviendo = null
export function aQueVuelva({ maxMs = 120000 } = {}) {
  return (volviendo ||= (async () => {
    const aviso = document.createElement('div')
    aviso.className = 'aviso-actualizando'
    aviso.setAttribute('role', 'status')
    aviso.textContent = 'LabCel se está actualizando. En un momento sigue solo; no se pierde lo que estás haciendo.'
    document.body.append(aviso)
    const fin = Date.now() + maxMs
    try {
      while (Date.now() < fin) {
        await esperar(700)
        try { if ((await real('/api/version', { cache: 'no-store', signal: AbortSignal.timeout(4000) })).ok) return true } catch {}
      }
      return false
    } finally {
      aviso.remove()
      volviendo = null
    }
  })())
}

window.fetch = async (que, opciones) => {
  let r = await real(que, opciones)
  if (typeof que !== 'string' || !que.startsWith('/api/')) return r
  for (let i = 0; i < 3 && sinServidor(r) && !opciones?.signal?.aborted; i++) {
    if (!(await aQueVuelva())) break
    r = await real(que, opciones)
  }
  return r
}
