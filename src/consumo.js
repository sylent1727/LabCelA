// Consumo de las ventanas de Claude Code (1.22): cuánto costaría en la API de Anthropic lo que usa cada ventana.
// El agente de ventanas suma el «usage» de cada respuesta por hora (UTC) y modelo; aquí se guarda y se pone precio.
// Con un plan de Claude no se paga por token: es el costo EQUIVALENTE, para comparar ventanas y decidir qué pasar a
// ayudantes más baratos (p. ej. Codex).

// Dólares por millón de tokens: entrada, salida, lectura de caché, escritura de caché 5 min y 1 h.
// Fuente: tabla de modelos de la API de Claude (2026-12). Donde la tabla no dice el precio de la caché se usa la regla
// general de la API: lectura 0.1×, escritura 1.25× (5 min) y 2× (1 h) del precio de entrada.
const P = (entrada, salida, cacheLee = entrada * 0.1) => ({ entrada, salida, cache_lee: cacheLee, cache_5m: entrada * 1.25, cache_1h: entrada * 2 })
const PRECIOS = [
  ['claude-fable-5-2', { ...P(8, 40, 0.2), cache_5m: 10, cache_1h: 16 }],
  ['claude-mythos-5-2', { ...P(8, 40, 0.2), cache_5m: 10, cache_1h: 16 }],
  ['claude-fable-5-1', P(10, 50, 0.25)],
  ['claude-mythos-5-1', P(10, 50, 0.25)],
  ['claude-fable-5', P(10, 50, 1)],
  ['claude-mythos-5', P(10, 50, 1)],
  ['claude-opus-5-6', P(4, 20, 0.2)],
  ['claude-opus-5-5', P(4, 20, 0.2)],
  ['claude-opus-5', P(5, 25)],
  ['claude-opus-4-8', P(5, 25)],
  ['claude-sonnet-5-6', P(2, 10, 0.1)],
  ['claude-sonnet-5-5', P(2, 10, 0.1)],
  ['claude-sonnet-5', P(2, 10)],
  ['claude-haiku-5-5 (>100K)', P(0.5, 2.5)], // la petición pasó de 100K tokens de entrada
  ['claude-haiku-5-5', P(0.1, 0.5)],
]
// Modelos que no están en la tabla: el de su familia (y se marca «estimado»).
const FAMILIA = [
  [/fable|mythos/, 'claude-fable-5-1'],
  [/opus/, 'claude-opus-5'],
  [/sonnet/, 'claude-sonnet-5'],
  [/haiku/, 'claude-haiku-5-5'],
]
const tabla = new Map(PRECIOS)

export function precioDe(modelo) {
  const m = String(modelo || '').toLowerCase()
  // Exacto, o el id con fecha o con «[1m]» al final (claude-opus-5-5-20261101, claude-sonnet-5[1m]).
  const exacto = PRECIOS.find(([id]) => {
    const i = id.toLowerCase()
    return m === i || m.startsWith(i + '-2') || m.startsWith(i + '[')
  })
  if (exacto) return { ...exacto[1], estimado: false }
  const fam = FAMILIA.find(([rx]) => rx.test(m))
  return { ...tabla.get(fam ? fam[1] : 'claude-opus-5'), estimado: true }
}

// Costo en dólares de una fila { entrada, cache_lee, cache_5m, cache_1h, salida }.
export function costo(modelo, f) {
  const p = precioDe(modelo)
  return ((f.entrada || 0) * p.entrada + (f.salida || 0) * p.salida + (f.cache_lee || 0) * p.cache_lee + (f.cache_5m || 0) * p.cache_5m + (f.cache_1h || 0) * p.cache_1h) / 1e6
}

// Día local (zona del servidor, como fechaHora) de una hora UTC «2026-12-10T19».
export function diaLocal(hora) {
  const d = new Date(`${hora}:00:00Z`)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
export const hoyLocal = (ahora = new Date()) => diaLocal(ahora.toISOString().slice(0, 13))
// Los últimos n días locales, del más viejo a hoy.
export function ultimosDias(n, ahora = new Date()) {
  const r = []
  for (let i = n - 1; i >= 0; i--) r.push(hoyLocal(new Date(ahora.getTime() - i * 86400000)))
  return [...new Set(r)]
}

const HORA = /^\d{4}-\d{2}-\d{2}T\d{2}$/
const CAMPOS = ['entrada', 'cache_lee', 'cache_5m', 'cache_1h', 'salida', 'mensajes']

// Guarda lo que manda el agente: { desde, carpetas: { carpeta: { hora: { modelo: [6 números] } } } }.
// Lo de «desde» en adelante se reemplaza (el agente manda siempre sus últimos días completos).
export function guardarConsumo(db, agente, consumo, sesionDe = () => '') {
  if (!consumo || typeof consumo !== 'object' || !HORA.test(String(consumo.desde || ''))) return
  const borrar = db.prepare('DELETE FROM consumo_ventanas WHERE agente = ? AND carpeta = ? AND hora >= ?')
  const poner = db.prepare(
    `INSERT OR REPLACE INTO consumo_ventanas (agente, carpeta, hora, modelo, entrada, cache_lee, cache_5m, cache_1h, salida, mensajes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const nombre = db.prepare(
    `INSERT INTO consumo_carpetas (agente, carpeta, sesion) VALUES (?, ?, ?)
     ON CONFLICT(agente, carpeta) DO UPDATE SET sesion = CASE WHEN excluded.sesion = '' THEN consumo_carpetas.sesion ELSE excluded.sesion END`,
  )
  for (const [carpeta, horas] of Object.entries(consumo.carpetas || {}).slice(0, 50)) {
    if (!horas || typeof horas !== 'object') continue
    const c = String(carpeta).slice(0, 300)
    db.exec('BEGIN')
    try {
      borrar.run(agente, c, consumo.desde)
      for (const [hora, modelos] of Object.entries(horas).slice(0, 24 * 10)) {
        if (!HORA.test(hora) || hora < consumo.desde || !modelos || typeof modelos !== 'object') continue
        for (const [modelo, v] of Object.entries(modelos).slice(0, 20)) {
          if (!Array.isArray(v)) continue
          const n = CAMPOS.map((_, i) => Math.max(0, Math.round(Number(v[i]) || 0)))
          poner.run(agente, c, hora, String(modelo).slice(0, 80), ...n)
        }
      }
      nombre.run(agente, c, sesionDe(c))
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  // Más de 90 días: fuera.
  db.prepare("DELETE FROM consumo_ventanas WHERE agente = ? AND hora < strftime('%Y-%m-%dT%H', 'now', '-90 days')").run(agente)
}

// Filas por (agente, carpeta, día local, modelo) de los últimos n días, con costo.
function filas(db, dias, donde = '', ...params) {
  const desde = new Date(Date.now() - (dias + 1) * 86400000).toISOString().slice(0, 13)
  const cuales = new Set(ultimosDias(dias))
  const r = []
  for (const f of db.prepare(`SELECT * FROM consumo_ventanas WHERE hora >= ? ${donde}`).all(desde, ...params)) {
    const dia = diaLocal(f.hora)
    if (!cuales.has(dia)) continue
    r.push({ ...f, dia, usd: costo(f.modelo, f), estimado: precioDe(f.modelo).estimado })
  }
  return r
}
const tokens = (f) => f.entrada + f.cache_lee + f.cache_5m + f.cache_1h + f.salida

// Resumen de todas las ventanas: por carpeta, costo de cada día, hoy y total. Ordenado de la que más gasta.
export function resumenConsumo(db, dias = 7) {
  const ds = ultimosDias(dias)
  const hoy = ds[ds.length - 1]
  const por = new Map()
  let estimado = false
  for (const f of filas(db, dias)) {
    const k = `${f.agente}\0${f.carpeta}`
    let x = por.get(k)
    if (!x) {
      const sesion = db.prepare('SELECT sesion FROM consumo_carpetas WHERE agente = ? AND carpeta = ?').get(f.agente, f.carpeta)?.sesion || ''
      por.set(k, (x = { agente: f.agente, carpeta: f.carpeta, sesion, porDia: Object.fromEntries(ds.map((d) => [d, 0])), hoy: 0, total: 0, tokens: 0, mensajes: 0, modelos: {} }))
    }
    x.porDia[f.dia] += f.usd
    x.total += f.usd
    if (f.dia === hoy) x.hoy += f.usd
    x.tokens += tokens(f)
    x.mensajes += f.mensajes
    x.modelos[f.modelo] = (x.modelos[f.modelo] || 0) + f.usd
    estimado ||= f.estimado
  }
  const lista = [...por.values()].sort((a, b) => b.total - a.total)
  return {
    dias: ds,
    hoy,
    ventanas: lista,
    totalHoy: lista.reduce((s, x) => s + x.hoy, 0),
    total: lista.reduce((s, x) => s + x.total, 0),
    porDia: Object.fromEntries(ds.map((d) => [d, lista.reduce((s, x) => s + x.porDia[d], 0)])),
    estimado,
  }
}

// Detalle de una carpeta: cada día con tokens por tipo y costo, y el costo por modelo.
export function detalleConsumo(db, agente, carpeta, dias = 7) {
  const ds = ultimosDias(dias)
  const porDia = Object.fromEntries(ds.map((d) => [d, { dia: d, usd: 0, entrada: 0, cache_lee: 0, cache_5m: 0, cache_1h: 0, salida: 0, mensajes: 0 }]))
  const modelos = {}
  let estimado = false
  for (const f of filas(db, dias, 'AND agente = ? AND carpeta = ?', agente, carpeta)) {
    const d = porDia[f.dia]
    for (const c of CAMPOS) d[c] += f[c]
    d.usd += f.usd
    modelos[f.modelo] = (modelos[f.modelo] || 0) + f.usd
    estimado ||= f.estimado
  }
  const lista = ds.map((d) => porDia[d])
  return { dias: lista, hoy: lista[lista.length - 1], total: lista.reduce((s, d) => s + d.usd, 0), modelos, estimado }
}
