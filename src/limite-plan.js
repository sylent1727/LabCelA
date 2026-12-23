// El plan de Codex tiene un límite de uso (1.39.1). Cuando se acaba, Codex contesta en inglés y con una fecha. Aquí se
// entiende ese aviso, se dice en español y se deja de insistir: cada intento tarda y no sirve hasta que se renueva.
import { diaDe } from './zona.js'

export const REINTENTO_MS = 10 * 60000 // por si compran más uso antes de la fecha: una pregunta cada 10 min sí lo prueba
const MESES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

// Cuándo vuelve (ms), o 0 si el error no es por el límite. La hora viene en la zona del servidor.
export function vuelveCuando(mensaje, ahora = Date.now()) {
  const m = String(mensaje || '')
  if (!/usage limit|hit your limit|rate limit reached/i.test(m)) return 0
  const f = /try again at (?:([a-z]{3})[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?,? )?(\d{1,2}):(\d{2})\s*([ap])\.?m/i.exec(m)
  if (f) {
    const d = new Date(ahora)
    if (f[1]) {
      d.setFullYear(f[3] ? Number(f[3]) : d.getFullYear(), MESES.indexOf(f[1].toLowerCase()), Number(f[2]))
      if (!f[3] && d.getTime() < ahora - 86400e3) d.setFullYear(d.getFullYear() + 1)
    }
    d.setHours((Number(f[4]) % 12) + (f[6].toLowerCase() === 'p' ? 12 : 0), Number(f[5]), 0, 0)
    if (!f[1] && d.getTime() <= ahora) d.setDate(d.getDate() + 1)
    if (Number.isFinite(d.getTime()) && d.getTime() > ahora) return d.getTime()
  }
  const en = /try again in ([^.]*)/i.exec(m)?.[1] || ''
  const n = (rx) => Number(rx.exec(en)?.[1] || 0)
  const ms = n(/(\d+)\s*d/i) * 86400e3 + n(/(\d+)\s*h/i) * 3600e3 + n(/(\d+)\s*m/i) * 60e3
  return ahora + (ms || 3600e3)
}

export function textoVuelve(hasta, ahora = Date.now()) {
  const d = new Date(hasta)
  const hora = d.toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' })
  return diaDe(hasta) === diaDe(ahora) ? `hoy a las ${hora}` : `el ${d.toLocaleDateString('es-MX', { day: 'numeric', month: 'long' })} a las ${hora}`
}

// Envuelve al proveedor del plan. `limite()` = hasta cuándo no hay (ms) o 0.
export function conLimite(p, ahora = () => Date.now()) {
  let hasta = 0
  let ultimo = 0
  const aviso = () => Object.assign(new Error(`El plan de Codex llegó a su límite de uso y vuelve ${textoVuelve(hasta, ahora())}. Mientras, la IA de LabCel no puede contestar; lo demás sigue funcionando.`), { codigo: 429, limite: hasta })
  return {
    ...p,
    limite: () => (hasta > ahora() ? hasta : 0),
    async chat(x) {
      if (hasta > ahora() && ahora() - ultimo < REINTENTO_MS) throw aviso()
      ultimo = ahora()
      try {
        const r = await p.chat(x)
        hasta = 0
        return r
      } catch (e) {
        hasta = vuelveCuando(e.message, ahora())
        if (hasta) throw aviso()
        throw e
      }
    },
  }
}
