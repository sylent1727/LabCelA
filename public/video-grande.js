// Videos de una llamada: uno en grande y los demás en una tira (1.44). Igual en la app (llamadas.js) y para quien entra
// con enlace (unirse.js); los estilos van en video-grande.css. Quien comparte su pantalla sale en grande solo.

// Cuál va en grande. `lista` = [{ id, pantalla, propio }]. La pantalla propia nunca sale sola: se vería a sí misma.
export function crearEleccion() {
  let grande = null
  let sola = false // está en grande por lo que comparte: al dejar de compartir se quita
  let antes = new Set()
  return {
    actual: () => grande,
    elegir(id) {
      grande = id
      sola = antes.has(id) // si se agrandó por lo que comparte, también se quita al terminar
    },
    actualizar(lista) {
      const comparten = lista.filter((x) => x.pantalla && !x.propio).map((x) => x.id)
      const nueva = comparten.filter((id) => !antes.has(id)).at(-1)
      antes = new Set(comparten)
      const sigue = lista.some((x) => x.id === grande) && (!sola || comparten.includes(grande))
      if (nueva !== undefined || (grande !== null && !sigue)) {
        grande = nueva ?? comparten.at(-1) ?? null
        sola = grande !== null
      }
      return grande
    },
  }
}

// La tira va donde menos le quita al video: abajo si el hueco es más bien cuadrado o alto, a un lado si es muy ancho.
export const tiraAbajo = (ancho, alto) => ancho / Math.max(1, alto) < 1.95

const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`
const GRANDE = svg('<rect x="3" y="3" width="18" height="12" rx="2"/><path d="M3 20h4M10 20h4M17 20h4"/>')
const IGUAL = svg('<rect x="3" y="3" width="7.5" height="7.5" rx="1"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1"/>')
const COMPLETA = svg('<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>')
const SALIR = svg('<path d="M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3M16 21v-3a2 2 0 0 1 2-2h3"/>')

// caja: el elemento con los mosaicos. leer(mosaico) → { id, propio }; `pantalla` sale de su clase.
export function crearVideoGrande({ caja, leer }) {
  const eleccion = crearEleccion()
  const enCompleta = (m) => document.fullscreenElement === m || m.classList.contains('vg-completa')
  caja.classList.add('vg-caja')

  function boton(b, dibujo, texto) {
    if (b.title === texto) return
    b.innerHTML = dibujo
    b.title = texto
    b.setAttribute('aria-label', texto)
  }

  function acomodar() {
    const todos = [...caja.children]
    const datos = todos.map((m) => ({ ...leer(m), pantalla: m.classList.contains('pantalla') }))
    const grande = eleccion.actualizar(datos)
    const hay = grande !== null && todos.length > 1
    caja.classList.toggle('vg-con-grande', hay)
    caja.style.setProperty('--vg-otros', Math.max(1, todos.length - 1))
    let turno = 0
    todos.forEach((m, i) => {
      if (!m.querySelector('.vg-botones')) {
        m.insertAdjacentHTML('beforeend', '<div class="vg-botones"><button type="button" data-vg="grande"></button><button type="button" data-vg="completa"></button></div>')
      }
      const es = hay && datos[i].id === grande
      m.classList.toggle('vg-grande', es)
      if (!es) m.style.setProperty('--vg-i', turno++) // su lugar en la tira
      const b = m.querySelector('[data-vg="grande"]')
      b.hidden = todos.length < 2
      boton(b, es ? IGUAL : GRANDE, es ? 'Ver a todos del mismo tamaño' : 'Ver en grande')
      const completa = enCompleta(m)
      boton(m.querySelector('[data-vg="completa"]'), completa ? SALIR : COMPLETA, completa ? 'Salir de pantalla completa' : 'Pantalla completa')
    })
  }

  async function completa(m) {
    if (document.fullscreenElement === m) return document.exitFullscreen()
    // El iPhone no deja poner esto en pantalla completa: ahí ocupa toda la página.
    if (!m.classList.contains('vg-completa') && m.requestFullscreen) {
      try { return await m.requestFullscreen() } catch {}
    }
    m.classList.toggle('vg-completa')
    acomodar()
  }

  caja.addEventListener('click', (ev) => {
    const m = [...caja.children].find((x) => x.contains(ev.target))
    if (!m) return
    const que = ev.target.closest('[data-vg]')?.dataset.vg
    if (que === 'completa') return completa(m)
    if (enCompleta(m)) return
    // Un clic en el video lo agranda; regresarlo es solo con el botón (así el doble clic no lo mueve).
    const { id } = leer(m)
    eleccion.elegir(que === 'grande' && m.classList.contains('vg-grande') ? null : id)
    acomodar()
  })
  caja.addEventListener('dblclick', (ev) => {
    const m = [...caja.children].find((x) => x.contains(ev.target))
    if (m && !ev.target.closest('[data-vg]')) completa(m)
  })
  document.addEventListener('fullscreenchange', acomodar)
  document.addEventListener('keydown', (ev) => {
    const m = ev.key === 'Escape' && caja.querySelector('.vg-completa')
    if (m) completa(m)
  })
  new ResizeObserver(([e]) => caja.classList.toggle('vg-abajo', tiraAbajo(e.contentRect.width, e.contentRect.height))).observe(caja)
  return { acomodar }
}
