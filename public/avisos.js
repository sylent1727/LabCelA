// Avisos para administradores (1.36): un perfil que se cae, una PC que no reporta o el gasto del mes. Se ven arriba en
// cualquier pestaña y, si la persona lo permitió, también como notificación de su computadora.
const CADA_MS = 60_000
const REPETIR_MS = 6 * 3600e3 // el mismo problema sigue: otra vez hasta dentro de 6 h
const REGRESO_MS = 30 * 60e3 // se arregló y volvió a pasar: avisa pronto, sin repetir si va y viene

// Cuáles toca avisar ahora y cómo queda la memoria de lo avisado.
export function nuevosAvisos(avisos, vistos, ahora) {
  const claves = new Set(avisos.map((a) => a.clave))
  const memoria = {}
  for (const [k, v] of Object.entries(vistos)) if (ahora - v.t < REPETIR_MS) memoria[k] = claves.has(k) ? v : { ...v, fue: true }
  const nuevos = avisos.filter((a) => {
    if (a.avisar === false) return false
    const v = memoria[a.clave]
    return !v || (v.fue && ahora - v.t > REGRESO_MS)
  })
  for (const a of nuevos) memoria[a.clave] = { t: ahora }
  return { nuevos, vistos: memoria }
}

export function iniciarAvisos({ api, $, esc, esAdmin, ir }) {
  const guardado = () => { try { return JSON.parse(localStorage.getItem('avisos-vistos') || '{}') } catch { return {} } }
  let abiertos = []

  function pintar() {
    const caja = $('#avisos')
    caja.hidden = !abiertos.length
    if (!abiertos.length) return
    const [a] = abiertos
    caja.innerHTML = `<div class="av-texto"><strong>${esc(a.titulo)}</strong> <span class="tenue">${esc(a.detalle || '')}${abiertos.length > 1 ? ` Y ${abiertos.length - 1} más.` : ''}</span></div>
      <div class="av-botones"><button type="button" class="primario" data-aviso="ver">Ver</button><button type="button" data-aviso="cerrar">Cerrar</button></div>`
  }

  async function revisar() {
    if (!esAdmin()) { abiertos = []; return pintar() }
    let avisos
    try {
      ;({ avisos } = await api('GET', '/api/admin/avisos'))
    } catch {
      return
    }
    const r = nuevosAvisos(avisos, guardado(), Date.now())
    try { localStorage.setItem('avisos-vistos', JSON.stringify(r.vistos)) } catch {}
    const claves = new Set(avisos.map((a) => a.clave))
    abiertos = [...r.nuevos, ...abiertos.filter((a) => claves.has(a.clave) && !r.nuevos.some((n) => n.clave === a.clave))]
    pintar()
    if (r.nuevos.length && globalThis.Notification?.permission === 'granted') {
      const n = new Notification(r.nuevos.length === 1 ? r.nuevos[0].titulo : `${r.nuevos.length} cosas necesitan atención`, {
        body: r.nuevos.length === 1 ? r.nuevos[0].detalle || '' : r.nuevos.map((a) => a.titulo).join('\n'), icon: '/icono.png', tag: 'labcel-avisos' })
      n.onclick = () => { window.focus(); ir(r.nuevos[0].ir); cerrar() }
    }
  }
  function cerrar() { abiertos = []; pintar() }
  $('#avisos').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-aviso]')
    if (!b) return
    const a = abiertos[0]
    cerrar()
    if (b.dataset.aviso === 'ver' && a) ir(a.ir)
  })
  setInterval(revisar, CADA_MS)
  return { revisar, cerrar }
}
