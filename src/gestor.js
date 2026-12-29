// Gestor de IAs del VPS (1.40.1): un servicio de la oficina que solo escucha en la misma máquina (127.0.0.1:8777), guarda
// las llaves de David, reparte turnos entre sus proyectos y lleva sus propios topes. LabCel le pregunta igual que ellos y
// nunca ve esas llaves. Solo se piden las fuentes del crédito mensual (Claude y, cuando estén, OpenAI) y sin sustituto
// («respaldo: false»): si esa no puede, LabCel sigue con lo suyo en vez de gastar en un proveedor de paga.
import { costoUsd, proveedorCodex, tienePrecio } from './llm.js'

const CADA_MS = 10 * 60e3
const FUENTES = [
  // Lo que incluye al mes cada llave: Claude Max 100 USD; OpenAI lo que dijo David. El gestor tiene además su tope por día.
  { rx: /^claude-api[\w-]*$/, nombre: 'Claude', usd: 100, modelo: /sonnet/, auto: /haiku/ },
  { rx: /^openai[\w-]*$/, nombre: 'OpenAI', usd: 70, modelo: /-sol$/, auto: /-luna$/ },
]

export function crearGestor({ url = null, llave = () => null, fetch: f = (...a) => fetch(...a) } = {}) {
  let estado = { hay: false, error: null, fuentes: new Map() }
  let rechazada // la llave (o su falta) que ya contestó 401 al preguntar: no se insiste hasta que cambie
  const cabeceras = () => ({ 'content-type': 'application/json', ...(llave() ? { authorization: `Bearer ${llave()}` } : {}) })

  async function refrescar() {
    if (!url) return estado
    const nuevo = { hay: false, error: null, fuentes: new Map() }
    try {
      // Que de verdad sea el gestor: en otra máquina ese puerto puede ser cualquier cosa (y no se le manda la llave).
      const salud = await f(`${url}/salud`, { signal: AbortSignal.timeout(4000) })
      const quien = await salud.json().catch(() => null)
      if (salud.status !== 401 && !quien?.gestor) throw new Error('no es el gestor')
      nuevo.hay = true
      const r = await f(`${url}/v1/models`, { headers: cabeceras(), signal: AbortSignal.timeout(8000) })
      if (r.status === 401 || r.status === 403 || (rechazada !== undefined && rechazada === (llave() || null))) nuevo.error = 'llave'
      else if (!r.ok) nuevo.error = `contestó ${r.status}`
      else {
        const ids = ((await r.json()).data || []).map((m) => String(m.id))
        for (const dueno of new Set(ids.filter((i) => i.includes('/')).map((i) => i.split('/')[0]))) {
          const tipo = FUENTES.find((x) => x.rx.test(dueno))
          if (!tipo) continue
          const suyos = ids.filter((i) => i.startsWith(`${dueno}/`)).sort().reverse()
          const modelo = suyos.find((i) => tipo.modelo.test(i)) || suyos[0]
          const numero = /(\d+)$/.exec(dueno)?.[1]
          nuevo.fuentes.set(dueno, { nombre: tipo.nombre + (numero ? `, llave ${numero}` : ''), usd: tipo.usd, dia: 0, modelo, modelo_auto: suyos.find((i) => tipo.auto.test(i)) || modelo })
        }
        if (!nuevo.fuentes.size) nuevo.error = 'sin crédito'
      }
    } catch {
      nuevo.hay = false
    }
    estado = nuevo
    return estado
  }

  // Las herramientas van como texto (igual que con Codex): el gestor no dice si pasa las herramientas nativas.
  function proveedor(quien, auto) {
    const fuente = estado.fuentes.get(quien)
    if (!fuente) throw new Error('El gestor del VPS ya no ofrece esa IA.')
    const id = auto ? fuente.modelo_auto : fuente.modelo
    const modelo = id.slice(id.indexOf('/') + 1)
    return {
      nombre: quien,
      modelo,
      async chat(p) {
        let gasto = null
        const p2 = proveedorCodex({
          ejecutar: async (_c, args, { imagenes = [] }) => {
            const texto = args.at(-1)
            const content = imagenes.length ? [{ type: 'text', text: texto }, ...imagenes.map((im) => ({ type: 'image_url', image_url: { url: `data:${im.media};base64,${im.datos}` } }))] : texto
            const espera = p.auto ? 120 : 20
            const r = await f(`${url}/v1/chat/completions`, {
              method: 'POST',
              headers: cabeceras(),
              body: JSON.stringify({ model: id, messages: [{ role: 'user', content }], max_tokens: Math.max(p.maxTokens || 0, 8000), prioridad: p.auto ? 'fondo' : 'interactiva', quien: 'labcel-ia', espera_max_s: espera, timeout_s: 180, respaldo: false }),
              signal: AbortSignal.timeout((espera + 200) * 1000),
            })
            // Sigue lo demás (Codex) y no se vuelve a intentar con esta llave (1.52.2).
            if (r.status === 401 || r.status === 403) {
              rechazada = llave() || null
              estado = { hay: true, error: 'llave', fuentes: new Map() }
            }
            const crudo = await r.text()
            let j = null
            try { j = JSON.parse(crudo) } catch { /* se avisa abajo */ }
            if (!r.ok || !j) throw new Error(`El gestor del VPS respondió ${r.status}: ${[j?.error?.type, j?.error?.message || crudo].filter(Boolean).join(' ').slice(0, 300)}`)
            const g = j.gestor || {}
            const u = j.usage || {}
            const uso = { entrada: u.prompt_tokens || g.tokens_prompt || 0, salida: u.completion_tokens || 0, cache_lectura: 0, cache_escritura: 0 }
            // Sin costo ni precio conocido se cuenta caro: el tope nunca debe quedarse corto.
            gasto = { uso, usd: Number.isFinite(g.costo_usd) ? g.costo_usd : costoUsd(tienePrecio(modelo) ? modelo : 'claude-opus-5-5', uso) }
            const dicho = String(j.choices?.[0]?.message?.content || '').trim()
            if (!dicho) throw new Error('El gestor del VPS contestó vacío.')
            return { stdout: soloJson(dicho) }
          },
        })
        let r
        try {
          r = await p2.chat(p)
        } catch (e) {
          if (gasto) e.usd = gasto.usd // contestó mal, pero ya costó
          e.message = e.message.replace(/^Codex /, 'La IA del gestor ')
          throw e
        }
        if (p.alTexto && r.texto && !r.llamadas.length) p.alTexto(r.texto)
        return { ...r, uso: gasto.uso, usd: gasto.usd, modelo }
      },
    }
  }

  let reloj = null
  return {
    refrescar,
    proveedor,
    fuente: (quien) => estado.fuentes.get(quien) || null,
    fuentes: () => [...estado.fuentes.keys()],
    estado: () => ({ hay: estado.hay, error: estado.error }),
    iniciar() {
      if (!url || reloj) return
      refrescar()
      reloj = setInterval(refrescar, CADA_MS)
      reloj.unref?.()
    },
  }
}

// Claude a veces envuelve el JSON en ```json o escribe una línea antes; si no hay JSON, todo es la respuesta.
export function soloJson(t) {
  for (const x of [t, /```(?:json)?\s*([\s\S]*?)```/.exec(t)?.[1], t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)]) {
    try {
      const j = JSON.parse(x)
      if (j && typeof j === 'object' && !Array.isArray(j)) return JSON.stringify(j)
    } catch { /* se prueba lo siguiente */ }
  }
  return JSON.stringify({ texto: t, llamadas: [] })
}
