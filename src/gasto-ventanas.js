// Quién está gastando en las ventanas (1.55). El agente manda cuentas por conversación (agente-ventanas/gasto.js); aquí se
// ponen en dinero equivalente, se les pone nombre y se decide cuándo avisar que una gasta sin que nadie le pida nada.
import { costo } from './consumo.js'

const CAMPOS = ['entrada', 'cache_lee', 'cache_5m', 'cache_1h', 'salida', 'mensajes']
const HORA = /^\d{4}-\d{2}-\d{2}T\d{2}$/
export const AVISO_HORAS = 3 // en este rato…
export const AVISO_USD = 3 // …esto o más sin que nadie lo pidiera…
export const AVISO_SIN_NADIE = 60 * 60e3 // …y nadie le ha escrito en la última hora.

// Lo que llega del agente, revisado. undefined = no mandó nada (agente viejo o sin cambios).
export function limpiarGasto(l) {
  if (!Array.isArray(l)) return undefined
  const n = (x) => Math.max(0, Math.round(Number(x) || 0))
  return l.slice(0, 60).filter((c) => c && /^[\w-]{1,100}$/.test(c.id)).map((c) => ({
    id: c.id,
    carpeta: String(c.carpeta || '').slice(0, 300),
    ult: n(c.ult),
    persona: n(c.persona),
    veces: Object.fromEntries(Object.entries(c.veces || {}).filter(([h]) => HORA.test(h)).slice(0, 60).map(([h, v]) => [h, { p: n(v?.p), s: n(v?.s) }])),
    usd: Object.fromEntries(Object.entries(c.horas || {}).filter(([h]) => HORA.test(h)).slice(0, 60).map(([h, v]) => [h, Object.fromEntries(['p', 's'].map((q) => [q,
      Object.entries(v?.[q] || {}).slice(0, 20).reduce((s, [m, x]) => s + (Array.isArray(x) ? costo(String(m).slice(0, 80), Object.fromEntries(CAMPOS.map((k, i) => [k, n(x[i])]))) : 0), 0)]))])),
  }))
}

// Una fila por ventana abierta (aunque no gaste) y por conversación ya cerrada que gastó. nombreDe(id) = su ventana de antes.
export function quienGasta(lista, ventanas, { ahora = Date.now(), horas = 24, nombreDe = () => '' } = {}) {
  const corte = (h) => new Date(ahora - (h - 1) * 3600e3).toISOString().slice(0, 13)
  const suma = (c, h) => {
    const r = { usd: 0, solo: 0, veces: 0 }
    for (const [k, v] of Object.entries(c?.usd || {})) if (k >= corte(h)) ((r.usd += v.p + v.s), (r.solo += v.s))
    for (const [k, v] of Object.entries(c?.veces || {})) if (k >= corte(h)) r.veces += v.s
    return r
  }
  const fila = (c, v) => {
    const r = suma(c, horas)
    const cerca = suma(c, AVISO_HORAS)
    return {
      sesion: v?.sesion || nombreDe(c.id) || '', pane: v?.pane ?? null, cerrable: !!v?.labcel, abierta: !!v, sinClaude: !!v?.sinClaude, carpeta: v?.carpeta || c?.carpeta || '',
      ...r, reciente: cerca.usd, ult: c?.ult || 0, persona: c?.persona || 0,
      sola: cerca.solo >= AVISO_USD && ahora - (c?.persona || 0) > AVISO_SIN_NADIE, soloReciente: cerca.solo,
    }
  }
  const usadas = new Set()
  const filas = ventanas.map((v) => {
    const c = lista.find((x) => v.conversacion && x.id === v.conversacion && !usadas.has(x.id))
    if (c) usadas.add(c.id)
    return fila(c, v)
  })
  for (const c of lista) if (!usadas.has(c.id)) { const f = fila(c, null); if (f.usd >= 0.01) filas.push(f) }
  return filas.sort((a, b) => b.usd - a.usd || a.sesion.localeCompare(b.sesion))
}
