// El día del negocio (1.36). La base guarda las horas en UTC: con `date('now')` el «día» cambiaba a las 6 p. m. de
// México, y el tope diario se reiniciaba a esa hora. Aquí el día empieza a medianoche de ZONA, sin importar en qué
// zona esté el servidor.
export const ZONA_INICIAL = 'America/Mexico_City'
let zona = ZONA_INICIAL

export function ponerZona(z) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: z || ZONA_INICIAL })
    zona = z || ZONA_INICIAL
  } catch {
    zona = ZONA_INICIAL
  }
  return zona
}

const formatos = new Map()
function partes(ms) {
  if (!formatos.has(zona)) {
    formatos.set(zona, new Intl.DateTimeFormat('en-US', { timeZone: zona, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }))
  }
  const p = Object.fromEntries(formatos.get(zona).formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]))
  return p
}
const dos = (n) => String(n).padStart(2, '0')

export const msDeSql = (t) => Date.parse(`${String(t).slice(0, 19).replace(' ', 'T')}Z`)
export const fechaSql = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ')

// Día local «2026-12-23» de un instante.
export function diaDe(ms) {
  const p = partes(ms)
  return `${p.year}-${dos(p.month)}-${dos(p.day)}`
}
// Hora local «08:30» de un instante.
export function horaDe(ms) {
  const p = partes(ms)
  return `${dos(p.hour)}:${dos(p.minute)}`
}
// Instante (ms) en que empieza un día local.
export function inicioDeDia(dia) {
  const [a, m, d] = dia.split('-').map(Number)
  const buscado = Date.UTC(a, m - 1, d)
  let t = buscado
  for (let i = 0; i < 2; i++) { // dos vueltas por si ese día cambia el horario
    const p = partes(t)
    t += buscado - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  }
  return t
}
export function sumarDias(dia, n) {
  const [a, m, d] = dia.split('-').map(Number)
  return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10)
}
// Desde cuándo cuenta «hoy», como lo guarda SQLite (UTC).
export const inicioHoySql = (ahora = Date.now()) => fechaSql(inicioDeDia(diaDe(ahora)))
