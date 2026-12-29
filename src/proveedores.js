// Arma la cabeza y el obrero a partir de los ajustes del modo dev (se rehacen solos cuando cambian).
//
// «Nunca se queda sin contestar»: la cabeza es Claude solo si hay llave y no se pasó el tope mensual.
// Si no hay llave, se llegó al tope, o Claude falla (crédito, saturación, caída), decide DeepSeek (el obrero).
import { taparSecretos } from './conocimiento.js'
import { crearCreditos } from './creditos.js'
import { conLimite } from './limite-plan.js'
import { proveedorClaude, proveedorCompatibleOpenAI, proveedorCodex, proveedorOpenAI, transcriptorOpenRouter } from './llm.js'

export function proveedorPrueba(papel) {
  return {
    nombre: 'prueba',
    modelo: 'prueba',
    async chat({ system, mensajes, esquemaJson, alTexto }) {
      const ultimo = [...mensajes].reverse().find((m) => m.rol === 'user')?.texto || ''
      const uso = { entrada: 0, salida: 0, cache_lectura: 0, cache_escritura: 0 }
      if (system.startsWith('Clasifica')) return { texto: '{"ruta":"directa","grupos":[],"skills":[]}', llamadas: [], uso, modelo: 'prueba', fin: 'end_turn' }
      // Portavoz de un asistente: repite lo último que respondió en su conversación (para ver el flujo sin gastar).
      if (system.startsWith('Eres el portavoz')) {
        const respondio = [...ultimo.matchAll(/RESPONDE: ([\s\S]*?)(?=\n\[\d{4}-|$)/g)].pop()?.[1]
        const texto = respondio ? `[Modo prueba] Lo último que respondió el asistente: ${respondio.slice(0, 600)}` : 'NO_SE\n[Modo prueba] su conversación no tiene respuestas todavía'
        return { texto, llamadas: [], uso, modelo: 'prueba', fin: 'end_turn' }
      }
      const contexto = /Fragmentos relevantes del conocimiento compartido:\n([\s\S]*?)(\n\nFECHA:|\n\nPETICIÓN|$)/.exec(ultimo)?.[1] || ''
      const cuerpo =
        `[Modo prueba: no se gastó nada] Recibí tu mensaje (${papel}). Así se ve la respuesta mientras se escribe: va saliendo poco a poco, como cuando contesta el modelo de verdad.\n\n` +
        (contexto ? `Fragmentos que encontré en el conocimiento:\n${contexto.slice(0, 600)}` : 'No encontré fragmentos relacionados en el conocimiento que tienes asignado.')
      const texto = esquemaJson ? JSON.stringify({ respuesta: cuerpo, tareas: [], revisar: false }) : cuerpo
      // En vivo: trozos chicos con una pausa corta, para ver cómo se va escribiendo.
      if (alTexto) {
        for (const t of texto.match(/[\s\S]{1,6}/g)) {
          alTexto(t)
          await new Promise((ok) => setTimeout(ok, 25))
        }
      }
      return {
        texto,
        llamadas: [],
        uso,
        modelo: 'prueba',
        fin: 'end_turn',
      }
    },
  }
}

// Codex con la cuenta del dueño de un agente de ventanas (1.26): la pregunta va al agente y él corre «codex exec».
// El agente arma el comando (aquí solo viaja el texto), así que el servidor no puede pedirle que corra otra cosa.
export function proveedorCodexVentanas({ ventanas, agente, timeoutMs = 180000 }) {
  const p = proveedorCodex({
    modo: 'exec',
    timeoutMs,
    ejecutar: async (_comando, args, { timeout, imagenes = [], auto, pronto }) => {
      if (!ventanas) throw new Error('No hay servidor de ventanas para Codex')
      const orden = { tipo: 'codex', prompt: args.at(-1), ...(imagenes.length ? { imagenes } : {}), ...(auto ? { ligero: true } : pronto ? { pronto: true } : {}) } // ligero: tarea sin nadie esperando, con el modelo chico
      const r = await ventanas.pedirAgente(agente, orden, (timeout || timeoutMs) + 15000)
      return { stdout: taparSecretos(String(r.texto || '')) } // por si leyó algo con llaves o contraseñas
    },
  })
  return { ...p, nombre: 'codex', modelo: 'codex-plan' }
}

export function crearProveedores({ ajustes, db, fabrica, fabricaVoz, ventanas = null, gestor = null, esperaAgente = 25000 }) {
  let cache = null
  const planes = new Map() // agente → su plan de Codex (recuerda si llegó al límite)
  const planDe = (agente) => {
    if (!planes.has(agente)) planes.set(agente, conLimite(proveedorCodexVentanas({ ventanas, agente })))
    return planes.get(agente)
  }

  ajustes.alCambiar(() => {
    cache = null
    planes.clear()
    creditos.limpiar()
  })
  const creditos = crearCreditos({ ajustes, db, construir, gestor })

  function construir(p, papel) {
    const g = ajustes.general()
    if (g.modo_prueba) return proveedorPrueba(papel)
    if (fabrica) return fabrica(p, papel)
    if (p.proveedor === 'codex') {
      const c = ajustes.general().codex || {}
      if (c.via === 'ventanas') return planDe(c.agente)
      return conLimite(proveedorCodex({ comando: c.comando || 'codex', modo: c.modo || 'exec' }))
    }
    if (p.proveedor === 'claude') {
      const directo = proveedorClaude({ modelo: p.modelo, esfuerzo: p.esfuerzo || 'low', apiKey: p.llave || ajustes.llave('anthropic') || undefined, fallbacks: p.fallbacks !== false })
      return papel === 'credito' ? directo : creditos.anotando('claude', directo) // la cabeza y el lector gastan de la misma llave
    }
    if (p.proveedor === 'openai') return proveedorOpenAI({ modelo: p.modelo, esfuerzo: p.esfuerzo || 'low', apiKey: p.llave || ajustes.llave('openai') })
    if (p.proveedor === 'openrouter') {
      return proveedorCompatibleOpenAI({ nombre: 'openrouter', base: 'https://openrouter.ai/api/v1', modelo: p.modelo, apiKey: ajustes.llave('openrouter') })
    }
    if (p.proveedor === 'deepseek') {
      return proveedorCompatibleOpenAI({ nombre: 'deepseek', base: 'https://api.deepseek.com', modelo: p.modelo || 'deepseek-chat', apiKey: ajustes.llave('deepseek') })
    }
    throw new Error(`Proveedor desconocido: ${p.proveedor}`)
  }

  function armar() {
    if (!cache) {
      const g = ajustes.general()
      cache = { obrero: construir(g.obrero, 'obrero'), cabeza: construir(g.cabeza, 'cabeza'), lector: construir(g.lector, 'lector'), g }
    }
    return cache
  }

  // Sin llave para el obrero elegido, pero con un servidor de ventanas que tiene Codex encendido: todo (chat, pendientes
  // automáticos, mapa, asistentes) va con el plan de Codex de ese servidor, sin configurar nada (1.28).
  const LLAVE_DE = { openrouter: 'openrouter', deepseek: 'deepseek', claude: 'anthropic' }
  function agenteCodex() {
    const vivos = ventanas?.agentesConCodex?.() || []
    if (!vivos.length) return null
    const elegido = ajustes.general().codex?.agente
    return vivos.includes(elegido) ? elegido : vivos[0]
  }
  function sinCredito() {
    const { g } = armar()
    if (g.modo_prueba || fabrica || g.obrero.proveedor === 'codex' || ajustes.llave(LLAVE_DE[g.obrero.proveedor])) return armar().obrero
    const agente = agenteCodex()
    if (!agente) return armar().obrero // sin Codex a la mano: el error de siempre («Falta la llave…»)
    return planDe(agente)
  }
  const tieneSinCredito = () => {
    const { g } = armar()
    return !!(g.modo_prueba || g.obrero.proveedor === 'codex' || ajustes.llave(LLAVE_DE[g.obrero.proveedor]) || agenteCodex())
  }
  // En qué orden se intenta: el crédito mensual (1.40) va antes o después de lo demás según el ajuste. Si el plan de Codex
  // llegó a su límite, el crédito va primero de todos modos.
  function fila(auto) {
    const otro = sinCredito()
    const con = armar().g.modo_prueba ? [] : creditos.disponibles(auto)
    if (!con.length) return [otro]
    if (!tieneSinCredito()) return con
    return creditos.uso() === 'primero' || otro.limite?.() ? [...con, otro] : [otro, ...con]
  }
  const obreroActual = () => fila()[0]
  const hayAgentes = () => !!ventanas && !!db.prepare('SELECT 1 FROM agentes_ventanas LIMIT 1').get()
  // Al llegar una versión nueva, el Codex del servidor de ventanas se reinicia unos segundos: mejor esperar que fallar (1.52.2).
  async function esperarPlan(p) {
    if (p.auto || fabrica || tieneSinCredito() || !hayAgentes()) return
    for (const fin = Date.now() + esperaAgente; Date.now() < fin && !tieneSinCredito(); ) await new Promise((r) => setTimeout(r, 500))
  }
  async function preguntar(p) {
    if (!creditos.disponibles(p.auto).length) await esperarPlan(p)
    let lista = fila(p.auto)
    // sinPlan (1.42.1): si lo demás falla, quien llama decide si vale la pena gastar el plan de Codex.
    if (p.sinPlan && lista.some((x) => x.nombre !== 'codex')) lista = lista.filter((x) => x.nombre !== 'codex')
    // A media tarea con herramientas sigue el mismo modelo: solo él entiende lo que ya razonó.
    const previo = p.mensajes.findLast((m) => m.bloques)?.bloques
    const mismo = previo && (Array.isArray(previo) ? 'claude' : previo.de)
    if (mismo) lista.sort((a, b) => (b.nombre === mismo) - (a.nombre === mismo))
    let falla
    for (const [i, uno] of lista.entries()) {
      try {
        return await uno.chat(p)
      } catch (e) {
        if (!falla || e.limite || /^El gestor del VPS respondió 40[13]/.test(falla.message)) falla = e
        if (i < lista.length - 1) p.alTexto?.(null)
      }
    }
    // Sin llaves propias se contesta con el Codex del servidor de ventanas, que se reinicia un momento en cada versión nueva.
    if (/^Falta la llave/.test(falla?.message || '') && hayAgentes())
      throw Object.assign(new Error('La IA del servidor no está conectada ahorita (pasa un momento cuando llega una versión nueva). Intenta en unos 3 minutos.'), { codigo: 503 })
    // El gestor sin llave no es el problema de la persona: si era lo único, se espera al Codex y se intenta con él.
    if (/^El gestor del VPS respondió 40[13]/.test(falla?.message || '') && lista.every((x) => x.nombre !== 'codex')) {
      await esperarPlan(p)
      if (tieneSinCredito()) return sinCredito().chat(p)
      if (hayAgentes()) throw Object.assign(new Error('La IA del servidor no está conectada ahorita (pasa un momento cuando llega una versión nueva). Intenta en unos 3 minutos.'), { codigo: 503 })
    }
    throw falla
  }
  // Igual para el lector (fotos y capturas de pantalla): sin llave, el plan de Codex las ve (PDF no).
  const LLAVE_LECTOR = (g) => (g.lector.proveedor === 'claude' ? 'anthropic' : 'openrouter')
  function lectorConPlan() {
    const { g } = armar()
    if (g.modo_prueba || fabrica || ajustes.llave(LLAVE_LECTOR(g))) return null
    if (creditos.sirve('claude')) return creditos.uno('claude', true) // ve fotos y también PDF
    const agente = agenteCodex()
    if (!agente) return null
    return planDe(agente)
  }

  const gastoClaudeMes = () =>
    db.prepare(`SELECT COALESCE(SUM(usd),0) AS t FROM consumo WHERE modelo LIKE '%claude%' AND strftime('%Y-%m', creado) = strftime('%Y-%m', 'now')`).get().t

  // Por qué la cabeza de hoy no es Claude (o null si sí lo es).
  function motivoRespaldo() {
    const { g } = armar()
    if (g.modo_prueba) return null
    if (g.modo === 'sin_claude') return 'modo sin Claude'
    const llaveCabeza = { claude: 'anthropic', openrouter: 'openrouter', deepseek: 'deepseek' }[g.cabeza.proveedor]
    if (!ajustes.llave(llaveCabeza)) return g.cabeza.proveedor === 'claude' ? 'no hay llave de Claude' : `no hay llave de ${g.cabeza.proveedor === 'openrouter' ? 'OpenRouter' : 'DeepSeek'}`
    if (g.tope_claude_mes_usd > 0 && gastoClaudeMes() >= g.tope_claude_mes_usd) return `se llegó al tope de Claude del mes (${g.tope_claude_mes_usd} USD)`
    return null
  }

  const obrero = {
    get nombre() {
      return obreroActual().nombre
    },
    get modelo() {
      return obreroActual().modelo
    },
    chat: preguntar,
    limite: () => obreroActual().limite?.() || 0, // hasta cuándo no hay plan (ms); 0 = sí hay
  }

  const cabeza = {
    get nombre() {
      return motivoRespaldo() ? obrero.nombre : armar().cabeza.nombre
    },
    get modelo() {
      return motivoRespaldo() ? obrero.modelo : armar().cabeza.modelo
    },
    async chat(p) {
      const motivo = motivoRespaldo()
      if (motivo) return { ...(await obrero.chat(p)), respaldo: motivo }
      try {
        return await armar().cabeza.chat(p)
      } catch (e) {
        // Claude falló: contesta DeepSeek para no dejar a la persona sin respuesta.
        // Si ya iba escribiendo en vivo, se borra lo que alcanzó a salir (alTexto(null) = empezar de nuevo).
        p.alTexto?.(null)
        const r = await obrero.chat(p)
        return { ...r, respaldo: `Claude no respondió (${e.message.slice(0, 120)})` }
      }
    },
  }

  // Lector de imágenes/PDF escaneados. Si es Claude, respeta el tope mensual (no hay respaldo: DeepSeek no ve imágenes).
  const lector = {
    get modelo() {
      return (lectorConPlan() || armar().lector).modelo
    },
    // Por qué no se puede leer una imagen ahora (o null si sí se puede).
    motivoNo() {
      const { g } = armar()
      if (g.modo_prueba || lectorConPlan()) return null
      const llave = g.lector.proveedor === 'claude' ? 'anthropic' : 'openrouter'
      if (!ajustes.llave(llave)) return `falta la llave de ${llave === 'anthropic' ? 'Claude' : 'OpenRouter'} para leer imágenes`
      if (/claude/.test(g.lector.modelo) && g.tope_claude_mes_usd > 0 && gastoClaudeMes() >= g.tope_claude_mes_usd)
        return `se llegó al tope de Claude del mes (${g.tope_claude_mes_usd} USD); súbelo en Modo dev para leer imágenes`
      return null
    },
    chat: (p) => (lectorConPlan() || armar().lector).chat(p),
  }

  // Oyente: voz → texto. En modo prueba devuelve una frase fija (no gasta).
  const oyente = {
    get modelo() {
      return armar().g.voz.modelo
    },
    motivoNo() {
      const { g } = armar()
      if (g.modo_prueba) return null
      if (!ajustes.llave('openrouter')) return 'falta la llave de OpenRouter para entender la voz'
      return null
    },
    transcribir(p) {
      const { g } = armar()
      if (g.modo_prueba) return Promise.resolve({ texto: '[Modo prueba] Hola, esto es lo que dijiste por el micrófono.', segundos: 0, usd: 0, modelo: 'prueba' })
      const t = fabricaVoz ? fabricaVoz(g.voz) : transcriptorOpenRouter({ modelo: g.voz.modelo, apiKey: ajustes.llave('openrouter'), idioma: g.voz.idioma })
      return t.transcribir(p)
    },
  }

  return { obrero, cabeza, lector, oyente, creditos, gastoClaudeMes, motivoRespaldo, modo: () => armar().g.modo, construir }
}
