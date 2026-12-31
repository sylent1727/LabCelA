// Buscar mensajes DENTRO de un chat (1.57), con el buscador de WhatsApp Web: encuentra lo de hace meses y brinca al mensaje sin
// subir por toda la plática. El cajón se abre, se lee y se cierra en la misma vuelta: la página la comparte todo el puesto.
import { AYUDAS } from './whatsapp-pagina.js'

export const plano = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

// La lupa del chat abierto. No todas las versiones la enseñan: también está en su menú.
const LUPA = () => {
  for (const x of document.querySelectorAll('[data-labcel-lupa]')) x.removeAttribute('data-labcel-lupa')
  const marcar = (x) => { x?.setAttribute('data-labcel-lupa', '1'); return !!x }
  const cabeza = document.querySelector('#main header')
  const nombre = (x) => `${x.getAttribute('aria-label') || ''}|${x.getAttribute('title') || ''}`
  const todos = [...(cabeza?.querySelectorAll('button, [role="button"], [aria-label], [title]') || [])]
  const lupa = todos.find((x) => /(^|\|)(buscar|search)/i.test(nombre(x))) ||
    [...(cabeza?.querySelectorAll('svg title') || [])].find((t) => /search/i.test(t.textContent)) || cabeza?.querySelector('[data-icon*="search"]')
  if (lupa) return marcar(lupa.closest('button, [role="button"]') || lupa) && 'lupa'
  const menu = todos.find((x) => /(^|\|)(m[aá]s opciones|men[uú]|menu|more options)/i.test(nombre(x)))
  return marcar(menu && (menu.closest('button, [role="button"]') || menu)) && 'menu'
}
// El cajón de la búsqueda: donde quedó un cuadro para escribir que no es ni la lista de chats ni la plática.
const CAJON = () => {
  for (const c of ['cajon', 'busca']) for (const x of document.querySelectorAll(`[data-labcel-${c}]`)) x.removeAttribute(`data-labcel-${c}`)
  const main = document.querySelector('#main')
  if (!main) return false
  // Se abre a la derecha: un cuadro a la izquierda de la plática es el buscador de chats, esté donde esté.
  const izq = main.getBoundingClientRect().left
  const caja = [...document.querySelectorAll('[contenteditable="true"], input:not([type="file"]):not([type="hidden"])')].find((x) => x.offsetWidth > 30 && x.getBoundingClientRect().left >= izq && !x.closest('#side, #main, #pane-side'))
  if (!caja) return false
  let c = caja
  while (c.parentElement && c.parentElement !== document.body && !c.parentElement.contains(main) && !c.parentElement.querySelector('#pane-side')) c = c.parentElement
  c.setAttribute('data-labcel-cajon', '1')
  caja.setAttribute('data-labcel-busca', '1')
  return true
}
// Dónde salen los resultados: en el cajón, o (WhatsApp de dic. 2026) la lupa es una barra arriba de la plática y la lista va
// aparte. Zonas = el cajón y lo que está junto a él, sin la lista de chats; de la plática, solo si ya no enseña mensajes.
// Los renglones que no traen nombre se reconocen por la forma: hermanos de dos o más líneas, casi del ancho.
const FILAS = () => {
  window.__labcelZonas = () => {
    const c = document.querySelector('[data-labcel-cajon]'), main = document.querySelector('#main')
    const l = [c]
    for (let x = c; x.parentElement && x !== document.body; x = x.parentElement) for (const h of x.parentElement.children) if (h !== x && h.offsetWidth && !h.contains(main) && !h.matches('#side, #pane-side, script, style') && !h.querySelector('#side, #pane-side') && !h.closest('#main')) l.push(h)
    if (main && !main.querySelector('[data-id]')) l.push(main)
    return l
  }
  window.__labcelFilas = () => {
    const c = document.querySelector('[data-labcel-cajon]'), caja = document.querySelector('[data-labcel-busca]')
    const plano = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    const palabras = plano(caja.value ?? caja.innerText).split(/\s+/).filter(Boolean)
    const lineas = (x) => x.innerText.split('\n').filter((l) => l.trim()).length
    const sirve = (x) => !x.contains(caja) && !x.closest('header, footer') && x.offsetHeight >= 36 && x.offsetHeight <= 220 && x.offsetWidth > caja.offsetWidth * 0.5 && lineas(x) >= 2
    for (const z of window.__labcelZonas()) {
      // Fuera del cajón hay otras cosas: ahí solo cuenta una lista que diga lo que se buscó.
      const vale = (l) => l.length && (z === c || l.some((x) => palabras.some((w) => plano(x.innerText).includes(w))))
      for (const rx of ['[role="listitem"]', '[role="row"]', '[role="option"]', '[role="button"], button']) {
        const l = [...z.querySelectorAll(rx)].filter(sirve)
        if (vale(l)) return l.filter((x) => !l.some((y) => y !== x && x.contains(y)))
      }
      let mejor = []
      for (const x of [z, ...z.querySelectorAll('*')]) {
        const l = [...x.children].filter(sirve)
        if (l.length >= mejor.length && vale(l)) mejor = l
      }
      if (mejor.length) return mejor
    }
    return []
  }
}
// Los que están a la vista, en orden: { y, fecha, texto, visto }.
const RENGLONES = () => {
  const c = document.querySelector('[data-labcel-cajon]')
  if (!c) return null
  const filas = window.__labcelFilas()
  let rueda = filas[0]?.parentElement
  while (rueda && rueda !== c && rueda !== document.body && rueda.scrollHeight <= rueda.clientHeight + 5) rueda = rueda.parentElement
  const base = rueda ? rueda.scrollTop - rueda.getBoundingClientRect().top : 0
  for (const x of document.querySelectorAll('[data-labcel-rueda]')) x.removeAttribute('data-labcel-rueda')
  rueda?.setAttribute('data-labcel-rueda', '1')
  const lista = filas.map((f) => {
    const l = f.innerText.split('\n').map((x) => x.trim()).filter(Boolean)
    const visto = window.__labcel?.paloma?.(f) || ''
    return { y: Math.round(f.getBoundingClientRect().top + base), fecha: (l[0] || '').slice(0, 40), texto: l.slice(1).join(' ').replace(/\s*:\s+/, ': ').slice(0, 600), ...(visto && { visto }) }
  }).filter((x) => x.texto).sort((a, b) => a.y - b.y)
  return { lista, nada: !lista.length && /no se encontr|sin resultados|no hay (mensajes|resultados)|ning[uú]n (mensaje|resultado)|no (messages|results)( were)? found/i.test(window.__labcelZonas().map((z) => z.innerText).join('\n')), espera: window.__labcelZonas().some((z) => z.querySelector('[role="progressbar"], progress')) }
}

async function abrirCajon(p, tocar) {
  await p.evaluate(AYUDAS)
  await p.evaluate(FILAS)
  if (await p.evaluate(CAJON)) return
  const como = await p.evaluate(LUPA)
  if (!como) throw new Error('No encontré el buscador de WhatsApp en este chat.')
  await tocar(p, p.locator('[data-labcel-lupa]').first())
  if (como === 'menu') await p.locator('li, [role="menuitem"], [role="button"]').filter({ hasText: /^\s*(buscar|search)/i }).last().click({ timeout: 3000 }).catch(() => {})
  for (let i = 0; i < 40; i++) {
    if (await p.evaluate(CAJON)) return
    await p.waitForTimeout(100)
  }
  throw new Error('WhatsApp no abrió su buscador. Inténtalo otra vez.')
}
// Se cierra con su propia X, nunca con otro botón (la barra trae también un calendario). Escape solo al final: puede cerrar el chat.
async function cerrarCajon(p) {
  for (let i = 0; i < 4 && (await p.evaluate(CAJON)); i++) {
    const hubo = await p.evaluate(() => {
      const nombre = (x) => x.getAttribute('aria-label') || x.getAttribute('title') || x.querySelector('[aria-label]')?.getAttribute('aria-label') || ''
      const icono = (x) => x.querySelector('svg title')?.textContent || x.querySelector('[data-icon]')?.getAttribute('data-icon') || ''
      const b = (window.__labcelZonas?.() || [document.querySelector('[data-labcel-cajon]')]).filter((z) => z.id !== 'main').flatMap((z) => [...z.querySelectorAll('button, [role="button"]')]).filter((x) => x.offsetWidth)
      const x = b.find((x) => /^(cerrar|close)/i.test(nombre(x))) || b.find((x) => /(^|-)(close|x)(-|$)/.test(icono(x)))
      x?.click()
      return !!x
    })
    if (!hubo) {
      await p.locator('[data-labcel-busca]').first().focus({ timeout: 1000 }).catch(() => {})
      await p.keyboard.press('Escape')
    }
    await p.waitForTimeout(250)
  }
}
async function escribir(p, texto) {
  const caja = p.locator('[data-labcel-busca]').first()
  await caja.click({ timeout: 3000 })
  await p.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A')
  await p.keyboard.insertText(texto)
}
// Hasta que la lista deje de moverse; lo viejo lo sigue trayendo del teléfono un rato.
async function quieta(p, maximoMs, calma = 600) {
  const fin = Date.now() + maximoMs
  let [antes, desde] = ['', Date.now()]
  let r = null
  while (Date.now() < fin) {
    await p.waitForTimeout(calma / 4)
    r = await p.evaluate(RENGLONES)
    if (!r) return null
    const hoy = JSON.stringify(r.lista)
    if (hoy !== antes) (antes = hoy), (desde = Date.now())
    else if (!r.espera && Date.now() - desde > (r.lista.length ? calma : r.nada ? 900 : 5000)) break
  }
  return r
}
// Va bajando por los resultados; `alVer(todos)` = true para detenerse.
async function recorrer(p, max, alVer = () => false) {
  const todos = new Map()
  let r = await quieta(p, 12000)
  for (let i = 0; i < 40 && r; i++) {
    for (const x of r.lista) if (![...todos.keys()].some((y) => Math.abs(y - x.y) < 12)) todos.set(x.y, x)
    const lista = [...todos.values()].sort((a, b) => a.y - b.y)
    if (alVer(lista)) return { lista, fin: false }
    if (lista.length >= max) return { lista: lista.slice(0, max), fin: false }
    const bajo = await p.evaluate(() => {
      const c = document.querySelector('[data-labcel-rueda]')
      if (!c) return false
      const antes = c.scrollTop
      c.scrollTop += c.clientHeight * 0.8
      return c.scrollTop !== antes
    })
    if (!bajo) return { lista, fin: true, nada: r.nada }
    r = await quieta(p, 3000, 160) // ya los tiene: solo falta que los dibuje
  }
  return { lista: [...todos.values()].sort((a, b) => a.y - b.y), fin: false }
}
// Cómo está la página cuando no se entendió la búsqueda: solo formas y medidas, ningún texto.
const FORMA = () => {
  const main = document.querySelector('#main'), c = document.querySelector('[data-labcel-cajon]'), caja = document.querySelector('[data-labcel-busca]')
  const uno = (x) => { const r = x.getBoundingClientRect(); return `${x.nodeName.toLowerCase()}${x.id ? `#${x.id}` : ''}${x.getAttribute('role') ? `.${x.getAttribute('role')}` : ''}${x.dataset.testid ? `:${x.dataset.testid.slice(0, 30)}` : ''} ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}` }
  const m = main.getBoundingClientRect()
  const ramas = []
  for (let x = c; x?.parentElement && x !== document.body && ramas.length < 14; x = x.parentElement) for (const h of x.parentElement.children) if (h !== x && h.offsetWidth) ramas.push(uno(h) + (h.contains(main) ? ' (chat)' : ''))
  const puntos = [0.25, 0.5, 0.75].map((k) => { const l = []; for (let x = document.elementFromPoint(m.left + m.width / 2, innerHeight * k); x && x !== document.body && l.length < 7; x = x.parentElement) l.push(uno(x)); return l.join(' < ') })
  return `ventana ${innerWidth}x${innerHeight}; caja ${caja ? uno(caja) : 'no'}; mensajes ${main.querySelectorAll('[data-id]').length}, marcas ${document.querySelectorAll('#main mark, #main [data-id] strong').length}; junto: ${ramas.join(' / ')}; puntos: ${puntos.join(' // ')}`.slice(0, 1500)
}
const SIN_RESPUESTA = 'WhatsApp no terminó de buscar. Inténtalo otra vez en un momento.'

// Con el chat ya abierto. Regresa { resultados: [{ fecha, texto, n, visto? }], fin }; n = cuál es, si hay dos iguales.
export async function buscarEnChat(p, texto, { tocar, max = 80 }) {
  await abrirCajon(p, tocar)
  try {
    await escribir(p, texto)
    const { lista, fin, nada } = await recorrer(p, max)
    // «No hay» solo si WhatsApp lo dice.
    if (!lista.length && !nada) throw Object.assign(new Error(SIN_RESPUESTA), { forma: await p.evaluate(FORMA).catch(() => '') })
    const van = new Map()
    return { resultados: lista.map(({ y, ...x }) => { const k = `${x.fecha}|${x.texto}`; const n = van.get(k) || 0; van.set(k, n + 1); return { ...x, n } }), fin }
  } finally {
    await cerrarCajon(p)
  }
}
// Toca ese resultado y espera a que WhatsApp enseñe el mensaje. Regresa su id. `leer` corre mientras está a la vista.
export async function irAlResultado(p, texto, cual, { tocar, leer }) {
  await abrirCajon(p, tocar)
  try {
    await escribir(p, texto)
    const mismos = (l) => l.filter((x) => x.fecha === cual.fecha && x.texto === cual.texto)
    const { lista } = await recorrer(p, 300, (l) => mismos(l).length > cual.n)
    const r = mismos(lista)[cual.n] || mismos(lista)[0]
    if (!r) throw new Error('Ese mensaje ya no sale en la búsqueda. Búscalo otra vez.')
    // WhatsApp vuelve a dibujar la lista a cada rato: si el renglón se movió justo al tocarlo, se busca otra vez.
    for (let i = 0; ; i++) {
      await p.evaluate((y) => {
        const filas = window.__labcelFilas()
        const s = document.querySelector('[data-labcel-rueda]')
        const base = s ? s.scrollTop - s.getBoundingClientRect().top : 0
        const f = filas.find((x) => Math.abs(x.getBoundingClientRect().top + base - y) < 12)
        for (const x of document.querySelectorAll('[data-labcel-res]')) x.removeAttribute('data-labcel-res')
        f?.setAttribute('data-labcel-res', '1')
      }, r.y)
      try {
        await p.locator('[data-labcel-res]').first().click({ timeout: 1500 })
        break
      } catch (e) {
        if (i > 2) throw e
        await quieta(p, 1500, 160)
      }
    }
    // El renglón puede traer antes quién lo mandó («Vanesa: Hola») y venir cortado con «…».
    const trozos = [cual.texto, cual.texto.replace(/^[^:]{1,60}: /, '')].map((t) => plano(t.replace(/^…|…$/g, '')).slice(0, 80)).filter(Boolean)
    let id = ''
    for (let i = 0; i < 60; i++) {
      await p.waitForTimeout(200)
      const hoy = await p.evaluate((trozos) => {
        const plano = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
        const m = document.querySelector('#main').getBoundingClientRect(), centro = m.top + m.height / 2
        const l = [...document.querySelectorAll('#main [data-id]')].map((x) => ({ x, r: x.getBoundingClientRect() })).filter(({ x, r }) => r.bottom > m.top && r.top < m.bottom && trozos.some((t) => plano(x.innerText).includes(t)))
        return l.sort((a, b) => Math.abs(a.r.top + a.r.height / 2 - centro) - Math.abs(b.r.top + b.r.height / 2 - centro))[0]?.x.getAttribute('data-id') || ''
      }, trozos)
      if (hoy && hoy === id) break
      id = hoy
    }
    if (!id) throw new Error('WhatsApp no enseñó ese mensaje. Puede que el teléfono todavía no lo haya pasado; inténtalo otra vez.')
    return { id, ...(await leer(id)) }
  } finally {
    await cerrarCajon(p)
  }
}
