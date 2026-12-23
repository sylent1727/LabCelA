// Crédito mensual de API que ya viene incluido en los planes de Claude (Max, Ultra, Team) y ChatGPT (Pro, Business) (1.40).
// Se usa con la llave de API de la organización ligada al plan, se renueva cada mes y lo que no se gasta se pierde. LabCel
// lleva su propia cuenta y se detiene en el tope: pasado el crédito, esas mismas llaves podrían cobrar.
import { costoUsd } from './llm.js'
import { diaDe, fechaSql, inicioDeDia, sumarDias } from './zona.js'

export const CREDITOS = {
  claude: { nombre: 'Claude', llave: 'anthropic' },
  openai: { nombre: 'OpenAI', llave: 'openai' },
}
const SIN_SALDO = /credit balance is too low|credit_balance_exhausted|insufficient_quota|tope_diario|exceeded your current quota/i
// De quién es una llave pegada (1.40.1): así la persona no tiene que elegir nada.
export function duenoDeLlave(llave) {
  if (/^sk-ant-api/.test(llave)) return 'claude'
  if (/^sk-ant-/.test(llave)) throw new Error('Esa llave de Claude es de otro tipo (de administrador o de sesión). Crea una normal en «API keys».')
  if (/^sk-or-/.test(llave)) throw new Error('Esa llave es de OpenRouter: va arriba, en «Llaves».')
  if (/^sk-admin-/.test(llave)) throw new Error('Esa llave de OpenAI es de administrador. Crea una normal en «API keys».')
  if (/^sk-[\w-]{16,}$/.test(llave)) return 'openai'
  throw new Error('Eso no parece una llave completa de Claude ni de OpenAI: empiezan con «sk-».')
}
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

export function crearCreditos({ ajustes, db, construir, gestor = null, ahora = () => Date.now() }) {
  const pausas = new Map() // quien → { hasta, error }
  const conf = () => ajustes.general().creditos
  // Con llave propia (claude, openai) o por el gestor del VPS (claude-api-1…, src/gestor.js).
  const propio = (quien) => Object.hasOwn(CREDITOS, quien)
  const datos = (quien) => (propio(quien) ? conf()[quien] : gestor?.fuente(quien) || { usd: 0, dia: 0 })
  const quienes = () => [...(conf().gestor ? gestor?.fuentes() || [] : []), ...Object.keys(CREDITOS)]

  function gastado(quien) {
    // Sin día (0): lo de los últimos 31 días. Así nunca pasa de un mes de crédito, se renueve cuando se renueve.
    const { dia } = datos(quien)
    const desde = dia ? periodo(dia, ahora()).desde : sumarDias(diaDe(ahora()), -30)
    return db.prepare('SELECT COALESCE(SUM(usd), 0) AS t FROM creditos_uso WHERE quien = ? AND creado >= ?').get(quien, fechaSql(inicioDeDia(desde))).t
  }
  const pausa = (quien) => (pausas.get(quien)?.hasta > ahora() ? pausas.get(quien) : null)
  const encendido = (quien) => (propio(quien) ? conf().uso !== 'no' && !!ajustes.llave(CREDITOS[quien].llave) : conf().gestor)
  const sirve = (quien) => encendido(quien) && !pausa(quien) && gastado(quien) < datos(quien).usd

  // Anota lo que costó cada llamada hecha con esa llave.
  const anotar = (quien, usd) => db.prepare('INSERT INTO creditos_uso (quien, usd, creado) VALUES (?, ?, ?)').run(quien, usd, fechaSql(ahora()))
  function anotando(quien, p) {
    return {
      ...p,
      async chat(x) {
        let r
        try {
          r = await p.chat(x)
        } catch (e) {
          if (e.usd) anotar(quien, e.usd)
          throw e
        }
        const usd = typeof r.usd === 'number' ? r.usd : costoUsd(r.modelo, r.uso)
        anotar(quien, usd)
        return { ...r, usd }
      },
    }
  }
  function uno(quien, auto) {
    const c = datos(quien)
    const p = anotando(quien, propio(quien) ? construir({ proveedor: quien, modelo: auto ? c.modelo_auto : c.modelo, esfuerzo: 'low' }, 'credito') : gestor.proveedor(quien, auto))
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
          pausas.set(quien, { hasta: ahora() + (SIN_SALDO.test(e.message) ? PAUSA_SIN_SALDO : PAUSA_FALLA), error: String(e.message).slice(0, 300), sinSaldo: SIN_SALDO.test(e.message) })
          throw e
        }
      },
    }
  }

  // Pegar la llave y ya (1.40.1): se prueba antes de guardarla y se enciende sola. Si la llave sirve pero la cuenta aún no
  // tiene crédito, se guarda igual: LabCel vuelve a intentar cada 6 horas y empieza en cuanto llegue.
  async function activar(texto) {
    const llave = String(texto || '').trim()
    const quien = duenoDeLlave(llave)
    const { nombre, llave: guardada } = CREDITOS[quien]
    let falta = null
    try {
      await anotando(quien, construir({ proveedor: quien, modelo: conf()[quien].modelo, esfuerzo: 'low', llave }, 'credito')).chat({ system: 'Contesta solo: OK', mensajes: [{ rol: 'user', texto: 'Prueba de conexión' }], maxTokens: 20 })
    } catch (e) {
      if (!SIN_SALDO.test(e.message)) throw new Error(/\b401\b|invalid.{0,3}(x-)?api.?key|incorrect api key/i.test(e.message) ? `${nombre} no reconoce esa llave. Cópiala completa o crea otra.` : `No se pudo probar la llave: ${String(e.message).slice(0, 200)}`)
      falta = String(e.message).slice(0, 300)
    }
    ajustes.guardarLlave(guardada, llave)
    // La primera vez, todo en automático.
    if (conf().uso === 'no') ajustes.guardarGeneral({ creditos: { uso: 'primero', claude: { dia: 0 }, openai: { dia: 0 } } })
    if (falta) pausas.set(quien, { hasta: ahora() + PAUSA_SIN_SALDO, error: falta, sinSaldo: true })
    return { quien, nombre, conCredito: !falta }
  }

  return {
    anotando,
    activar,
    sirve,
    uno,
    uso: () => (conf().uso === 'no' ? 'primero' : conf().uso), // «no» es solo para las llaves propias; el gestor tiene su casilla
    gestor: () => gestor?.estado() || { hay: false, error: null },
    refrescarGestor: async () => { await gestor?.refrescar() },
    limpiar: () => pausas.clear(),
    // Los que tienen saldo; primero el que va más atrasado, para aprovechar los dos antes de que se renueven.
    disponibles(auto) {
      return quienes().filter(sirve).map((q) => ({ q, parte: gastado(q) / datos(q).usd })).sort((a, b) => a.parte - b.parte).map(({ q }) => uno(q, auto))
    },
    estado() {
      return quienes().filter((q) => !propio(q) || ajustes.llave(CREDITOS[q].llave)).map((quien) => {
        const g = gastado(quien)
        return { quien, nombre: propio(quien) ? CREDITOS[quien].nombre : gestor.fuente(quien).nombre, gestor: !propio(quien), encendido: encendido(quien), gastado: Number(g.toFixed(4)), usd: datos(quien).usd, renueva: datos(quien).dia ? periodo(datos(quien).dia, ahora()).renueva : null, sirve: sirve(quien), sin_saldo: !!pausa(quien)?.sinSaldo, error: pausa(quien)?.error || null }
      })
    },
  }
}
