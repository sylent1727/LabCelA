// Texto de terminal con colores (lo que da «tmux capture-pane -e») → HTML seguro. Solo entiende colores y estilos
// (SGR); cualquier otra secuencia de escape se quita. Todo el texto se escapa: nada de la ventana se vuelve HTML.
const BASICOS = ['#1e1e1e', '#cd3131', '#0dbc79', '#e5e510', '#2472c8', '#bc3fbc', '#11a8cd', '#e5e5e5', '#666666', '#f14c4c', '#23d18b', '#f5f543', '#3b8eea', '#d670d6', '#29b8db', '#ffffff']
const esc = (t) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

function color256(n) {
  if (n < 16) return BASICOS[n]
  if (n >= 232) {
    const g = 8 + (n - 232) * 10
    return `rgb(${g},${g},${g})`
  }
  n -= 16
  const c = (v) => (v ? 55 + v * 40 : 0)
  return `rgb(${c(Math.floor(n / 36))},${c(Math.floor(n / 6) % 6)},${c(n % 6)})`
}

function aplicar(e, codigos) {
  for (let i = 0; i < codigos.length; i++) {
    const c = codigos[i]
    if (c === 0) Object.assign(e, { fg: null, bg: null, negrita: false, tenue: false, cursiva: false, subrayado: false, inverso: false })
    else if (c === 1) e.negrita = true
    else if (c === 2) e.tenue = true
    else if (c === 3) e.cursiva = true
    else if (c === 4) e.subrayado = true
    else if (c === 7) e.inverso = true
    else if (c === 22) e.negrita = e.tenue = false
    else if (c === 23) e.cursiva = false
    else if (c === 24) e.subrayado = false
    else if (c === 27) e.inverso = false
    else if (c >= 30 && c <= 37) e.fg = BASICOS[c - 30]
    else if (c >= 90 && c <= 97) e.fg = BASICOS[c - 82]
    else if (c >= 40 && c <= 47) e.bg = BASICOS[c - 40]
    else if (c >= 100 && c <= 107) e.bg = BASICOS[c - 92]
    else if (c === 39) e.fg = null
    else if (c === 49) e.bg = null
    else if (c === 38 || c === 48) {
      let valor = null
      if (codigos[i + 1] === 5) {
        valor = color256(codigos[i + 2] || 0)
        i += 2
      } else if (codigos[i + 1] === 2) {
        valor = `rgb(${codigos[i + 2] || 0},${codigos[i + 3] || 0},${codigos[i + 4] || 0})`
        i += 4
      }
      if (c === 38) e.fg = valor
      else e.bg = valor
    }
  }
}

function estilo(e) {
  let fg = e.fg
  let bg = e.bg
  if (e.inverso) [fg, bg] = [bg || '#e5e5e5', fg || '#1e1e1e']
  const s = []
  if (fg) s.push(`color:${fg}`)
  if (bg) s.push(`background:${bg}`)
  if (e.negrita) s.push('font-weight:bold')
  if (e.tenue) s.push('opacity:.65')
  if (e.cursiva) s.push('font-style:italic')
  if (e.subrayado) s.push('text-decoration:underline')
  return s.join(';')
}

export function ansiAHtml(texto) {
  const e = { fg: null, bg: null, negrita: false, tenue: false, cursiva: false, subrayado: false, inverso: false }
  let html = ''
  // SGR («ESC [ … m»), otras CSI, OSC («ESC ] … BEL/ST») y escapes sueltos.
  const rx = /\x1b\[([\d;:]*)m|\x1b\[[\d;?]*[A-Za-z@`~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][\w]|\x1b./g
  let ultimo = 0
  let m
  const pegar = (t) => {
    if (!t) return
    const s = estilo(e)
    html += s ? `<span style="${s}">${esc(t)}</span>` : esc(t)
  }
  while ((m = rx.exec(texto))) {
    pegar(texto.slice(ultimo, m.index))
    ultimo = rx.lastIndex
    if (m[1] !== undefined) aplicar(e, m[1] === '' ? [0] : m[1].split(/[;:]/).map((n) => Number(n) || 0))
  }
  pegar(texto.slice(ultimo).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ''))
  return html
}

// Teclado del navegador → lo que se manda a la ventana: { texto } o { tecla } (nombres de tmux), o null si no aplica.
export function teclaDeEvento(ev) {
  const k = ev.key
  if (ev.ctrlKey && /^v$/i.test(k)) return null // pegar: lo maneja el evento «paste»
  if (ev.ctrlKey && !ev.altKey && !ev.metaKey && /^[a-z]$/i.test(k)) return { tecla: `C-${k.toLowerCase()}` }
  const especiales = { Enter: ev.shiftKey ? 'S-Enter' : ev.altKey ? 'M-Enter' : 'Enter', Escape: 'Escape', Tab: ev.shiftKey ? 'BTab' : 'Tab', Backspace: 'BSpace', Delete: 'DC', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Home: 'Home', End: 'End', PageUp: 'PPage', PageDown: 'NPage' }
  if (especiales[k]) return { tecla: especiales[k] }
  if (k.length === 1 && !ev.ctrlKey && !ev.metaKey) return { texto: k }
  return null
}
