// Crédito mensual de API que ya viene incluido en los planes de Claude (Max, Ultra, Team) y ChatGPT (Pro, Business) (1.40).
// Se usa con la llave de API de la organización ligada al plan, se renueva cada mes y lo que no se gasta se pierde. LabCel
// lleva su propia cuenta y se detiene en el tope: pasado el crédito, esas mismas llaves podrían cobrar.
import { costoUsd } from './llm.js'
import { diaDe, fechaSql, inicioDeDia } from './zona.js'

export const CREDITOS = {
  claude: { nombre: 'Claude', llave: 'anthropic' },
  openai: { nombre: 'OpenAI', llave: 'openai' },
}
const SIN_SALDO = /credit balance is too low|credit_balance_exhausted|insufficient_quota|exceeded your current quota/i
const PAUSA_SIN_SALDO = 6 * 3600e3
const PAUSA_FALLA = 2 * 60e3

// Periodo que corre: del último «día en que se renueva» al siguiente (días locales «2026-12-05»).
export function periodo(diaRenueva, ahora) {
  const [a, m, d] = diaDe(ahora).split('-').map(Number)
  const dia = Math.min(28, Math.max(1, Math.round(Number(diaRenueva)) || 1))
  const mes = d >= dia ? m - 1 : m - 2
  const texto = (n) => new Date(Date.UTC(a, n, dia)).toISOString().slice(0, 10)
  return { desde: texto(mes), renueva: texto(mes + 1) }
}

export function crearCreditos({ ajustes, db, construir, ahora = () => Date.now() }) {
  const pausas = new Map() // quien → { hasta, error }
  const conf = () => ajustes.general().creditos

  function gastado(quien) {
    const { desde } = periodo(conf()[quien].dia, ahora())
    return db.prepare('SELECT COALESCE(SUM(usd), 0) AS t FROM creditos_uso WHERE quien = ? AND creado >= ?').get(quien, fechaSql(inicioDeDia(desde))).t
  }
  const pausa = (quien) => (pausas.get(quien)?.hasta > ahora() ? pausas.get(quien) : null)
  const sirve = (quien) => conf().uso !== 'no' && !!ajustes.llave(CREDITOS[quien].llave) && !pausa(quien) && gastado(quien) < conf()[quien].usd

  // Anota lo que costó cada llamada hecha con esa llave.
  function anotando(quien, p) {
    return {
      ...p,
      async chat(x) {
        const r = await p.chat(x)
        const usd = costoUsd(r.modelo, r.uso)
        db.prepare('INSERT INTO creditos_uso (quien, usd, creado) VALUES (?, ?, ?)').run(quien, usd, fechaSql(ahora()))
        return { ...r, usd }
      },
    }
  }
  function uno(quien, auto) {
    const c = conf()[quien]
    const p = anotando(quien, construir({ proveedor: quien, modelo: auto ? c.modelo_auto : c.modelo, esfuerzo: 'low' }, 'credito'))
    return {
      ...p,
      nombre: quien,
      async chat(x) {
        try {
          const r = await p.chat(x)
          pausas.delete(quien)
          // Ya viene pagado: se cuenta aparte (creditos_uso) y no gasta el tope diario de la persona ni el gasto del mes.
          return { ...r, usd: 0, modelo: `credito/${r.modelo}` }
        } catch (e) {
          pausas.set(quien, { hasta: ahora() + (SIN_SALDO.test(e.message) ? PAUSA_SIN_SALDO : PAUSA_FALLA), error: String(e.message).slice(0, 300) })
          throw e
        }
      },
    }
  }

  return {
    anotando,
    sirve,
    uno,
    uso: () => conf().uso,
    limpiar: () => pausas.clear(),
    // Los que tienen saldo; primero el que va más atrasado, para aprovechar los dos antes de que se renueven.
    disponibles(auto) {
      return Object.keys(CREDITOS).filter(sirve).map((q) => ({ q, parte: gastado(q) / conf()[q].usd })).sort((a, b) => a.parte - b.parte).map(({ q }) => uno(q, auto))
    },
    estado() {
      return Object.entries(CREDITOS).filter(([, c]) => ajustes.llave(c.llave)).map(([quien, c]) => {
        const g = gastado(quien)
        return { quien, nombre: c.nombre, gastado: Number(g.toFixed(4)), usd: conf()[quien].usd, renueva: periodo(conf()[quien].dia, ahora()).renueva, sirve: sirve(quien), error: pausa(quien)?.error || null }
      })
    },
  }
}
