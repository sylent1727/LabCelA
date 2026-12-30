// Lo que LabCel necesita saber de la página de WhatsApp Web sin depender del nombre de sus iconos (1.54.1): WhatsApp los quitó.

// Se ejecuta en la página: deja a mano window.__labcel.paloma(elemento) = '' | espera | enviado | entregado | leido.
export const AYUDAS = () => {
  if (window.__labcel) return
  const plano = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()
  const DICE = { leido: 'leido', read: 'leido', visto: 'leido', reproducido: 'leido', entregado: 'entregado', delivered: 'entregado', enviado: 'enviado', sent: 'enviado', pendiente: 'espera', pending: 'espera' }
  const huella = (t) => { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0; return h.toString(36) }
  window.__labcel = {
    // Con qué distinguir dos chats que se llaman igual (1.54.2): su foto ('f…') o, si no tiene, el dibujo que WhatsApp pone en su
    // lugar ('s…', distinto en un grupo y en una persona). '' = ahí no hay foto ni dibujo. e = la fila de la lista o la cabecera.
    marca(e) {
      const lado = e.getBoundingClientRect()
      const a = [...e.querySelectorAll('img, svg')].find((x) => {
        const r = x.getBoundingClientRect()
        return r.width >= 26 && r.width <= 90 && Math.abs(r.width - r.height) < 6 && r.left - lado.left < 90
      })
      if (!a) return ''
      const src = a.nodeName === 'IMG' ? a.src : ''
      if (/^https:\/\/[\w.-]+\.whatsapp\.net\//.test(src)) return 'f' + huella(new URL(src).pathname.split('/').pop())
      return 's' + huella(src.startsWith('blob:') ? '' : src || a.querySelector('path')?.getAttribute('d') || '')
    },
    // Miniatura puesta de fondo (así pone WhatsApp la de los videos, 1.54.5): { e, src } o null.
    fondo(f, salta = () => false) {
      const r = [...f.querySelectorAll('div, span, button')].flatMap((e) => {
        if (salta(e) || e.clientWidth < 60 || e.clientHeight < 60) return []
        const src = /url\(["']?((?:blob|data):[^"')]+)/.exec(getComputedStyle(e).backgroundImage)?.[1]
        return src ? [{ e, src }] : []
      })
      return r.sort((a, b) => b.src.startsWith('blob:') - a.src.startsWith('blob:'))[0] || null
    },
    // ¿Alguno de sus iconos se llama así? (data-icon o el título del dibujo)
    dibujo: (f, rx, salta = () => false) => [...f.querySelectorAll('[data-icon], svg title')].some((x) => !salta(x) && rx.test(x.dataset?.icon || x.textContent)),
    paloma(f, salta = () => false) {
      const todos = [...f.querySelectorAll('[data-icon], [aria-label], svg title')].filter((x) => !salta(x))
      for (const x of todos) {
        const d = DICE[plano(x.getAttribute('aria-label'))]
        if (d) return d
      }
      for (const x of todos) {
        const n = x.dataset?.icon || (x.nodeName.toLowerCase() === 'title' ? x.textContent : '')
        if (/(^|[-_])(time|pending|clock)$/.test(n) && /msg|status|ic-/.test(n)) return 'espera'
        if (!/check(-ack|-light)?$/.test(n) || /circle|box/.test(n)) continue
        if (!/dbl|double|all|read/.test(n)) return 'enviado'
        const [r, , b] = (getComputedStyle(x.closest('svg, span') || x).color.match(/\d+/g) || []).map(Number)
        return /ack|read/.test(n) || b > r + 70 ? 'leido' : 'entregado'
      }
      return ''
    },
  }
}

// Se ejecuta en la página: anota los archivos que WhatsApp entrega (1.56). A veces el navegador no avisa de la descarga, pero
// los bytes ya están aquí. Solo guarda los últimos tres y los suelta al minuto.
export const VIGIA = () => {
  if (window.__labcelBaja) return
  const g = (window.__labcelBaja = { n: 0, l: [] })
  const blobs = new Map()
  const crear = URL.createObjectURL
  URL.createObjectURL = function (o) {
    const u = crear.apply(this, arguments)
    if (o instanceof Blob) {
      blobs.set(u, new WeakRef(o))
      if (blobs.size > 60) blobs.delete(blobs.keys().next().value)
    }
    return u
  }
  const anotar = (a) => {
    if (!a?.hasAttribute?.('download') || !/^blob:/.test(a.href) || g.l.some((x) => x.u === a.href)) return
    const x = { n: ++g.n, u: a.href, nombre: a.download || '', cuando: Date.now(), blob: blobs.get(a.href)?.deref() || null }
    g.l.push(x)
    if (g.l.length > 3) g.l.shift()
    if (!x.blob) fetch(x.u).then((r) => r.blob()).then((b) => (x.blob = b), () => {})
    setTimeout(() => (g.l = g.l.filter((y) => y !== x)), 60000)
  }
  // Suele ser un enlace que nunca se pone en la página: se mira al darle clic.
  const clic = HTMLElement.prototype.click
  HTMLAnchorElement.prototype.click = function () { anotar(this); return clic.apply(this, arguments) }
  const mandar = EventTarget.prototype.dispatchEvent
  HTMLAnchorElement.prototype.dispatchEvent = function (ev) { if (ev?.type === 'click') anotar(this); return mandar.apply(this, arguments) }
  window.addEventListener('click', (ev) => anotar(ev.target?.closest?.('a[download]')), true)
  // Preguntar dónde guardarlo abre una ventana del sistema, y en el servidor no hay quién la conteste.
  try { window.showSaveFilePicker = undefined } catch {}
}

// La forma de un pedazo de la página SIN nada de lo que dice (ni nombres, ni textos, ni archivos): para la bitácora, cuando
// WhatsApp cambia algo y hay que saber cómo quedó.
export const ESQUELETO = (n) => {
  const CONOCIDAS = /^(descargar|download|leido|entregado|enviado|pendiente|read|delivered|sent|pending|reaccionar|react|menu|reenviar|sticker|stickers|emojis|emoji|gif|abrir|open|reproducir|play|cancelar|cerrar|close|guardar|favoritos|recientes|enviar|mensaje|selector|buscar|adjuntar|video|foto|imagen)$/
  const palabra = (t) => {
    const w = String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().split(/[^a-z]+/)[0]
    return CONOCIDAS.test(w) ? w : '?'
  }
  const forma = (e, h) => {
    const t = e.nodeName.toLowerCase()
    if (t === 'path' || h > 14) return ''
    if (t === 'title') return `<${/^[\w-]{1,40}$/.test(e.textContent) ? e.textContent : '?'}>`
    let s = ''
    for (const k of ['role', 'data-icon', 'data-testid']) if (/^[\w -]{1,40}$/.test(e.getAttribute(k) || '')) s += `[${k}=${e.getAttribute(k)}]`
    for (const k of ['aria-label', 'title']) if (e.getAttribute(k)) s += `[${k}~${palabra(e.getAttribute(k))}]`
    if (/^(img|video|canvas)$/.test(t)) s += `(${String(e.src || '').split(/[:/]+/).slice(0, 2).join(':').replace(/^data:.*/, 'data').replace(/^blob:.*/, 'blob')} ${e.clientWidth}x${e.clientHeight})`
    const hijos = [...e.children].map((x) => forma(x, h + 1)).filter(Boolean)
    if (!s && !/^(button|svg|a)$/.test(t)) return hijos.length > 1 ? `{${hijos.join(' ')}}` : hijos[0] || ''
    return `${t}${s}${hijos.length ? `{${hijos.join(' ')}}` : ''}`
  }
  return n ? forma(n, 0).slice(0, 800) : ''
}
