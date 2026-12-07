// Proveedores de modelo con UNA interfaz común:
//   chat({ system, mensajes, herramientas, maxTokens, esquemaJson }) ->
//     { texto, llamadas: [{id, nombre, args}], uso: {entrada, salida, cache_lectura, cache_escritura}, modelo, fin }
// Mensajes neutrales: {rol:'user'|'assistant', texto, llamadas?} y {rol:'tool', id, texto, error?}
// Un mensaje de usuario puede llevar `partes`: [{tipo:'imagen', media:'image/png', datos:<base64>}, {tipo:'pdf', nombre, datos}]
// (solo para modelos que ven imágenes/PDF, p. ej. Claude; DeepSeek no).
//
// - Claude (cabeza): SDK oficial de Anthropic, con caché del system prompt.
// - DeepSeek / OpenRouter (obreros): API compatible con OpenAI (/chat/completions).
// - Falso: para pruebas sin gastar.
import Anthropic from '@anthropic-ai/sdk'

// ---------- Claude ----------
export function proveedorClaude({ modelo = 'claude-opus-5-5', esfuerzo = 'low', apiKey, fallbacks = true } = {}) {
  const cliente = new Anthropic(apiKey ? { apiKey } : {})

  function aAnthropic(mensajes) {
    const salida = []
    for (const m of mensajes) {
      if (m.rol === 'tool') {
        const bloque = { type: 'tool_result', tool_use_id: m.id, content: m.texto, ...(m.error ? { is_error: true } : {}) }
        const ultimo = salida[salida.length - 1]
        // Todos los resultados de una ronda van en UN solo mensaje de usuario.
        if (ultimo && ultimo.role === 'user' && Array.isArray(ultimo.content) && ultimo.content[0]?.type === 'tool_result') {
          ultimo.content.push(bloque)
        } else {
          salida.push({ role: 'user', content: [bloque] })
        }
      } else if (m.rol === 'assistant' && m.bloques) {
        salida.push({ role: 'assistant', content: m.bloques }) // contenido original (incluye thinking) sin tocar
      } else if (m.partes?.length) {
        const bloques = m.partes.map((pa) =>
          pa.tipo === 'pdf'
            ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: pa.datos } }
            : { type: 'image', source: { type: 'base64', media_type: pa.media, data: pa.datos } },
        )
        salida.push({ role: m.rol, content: [...bloques, { type: 'text', text: m.texto }] })
      } else {
        salida.push({ role: m.rol, content: m.texto })
      }
    }
    return salida
  }

  return {
    nombre: 'claude',
    modelo,
    async chat({ system, mensajes, herramientas = [], maxTokens = 16000, esquemaJson }) {
      const peticion = {
        model: modelo,
        max_tokens: maxTokens,
        // El system es fijo por despliegue: se cachea y las siguientes preguntas lo leen a ~5% del precio.
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        messages: aAnthropic(mensajes),
        output_config: { effort: esfuerzo, ...(esquemaJson ? { format: { type: 'json_schema', schema: esquemaJson } } : {}) },
      }
      if (herramientas.length) {
        peticion.tools = herramientas.map((h) => ({ name: h.nombre, description: h.descripcion, input_schema: h.parametros }))
      }
      let r
      try {
        if (fallbacks) {
          r = await cliente.beta.messages.create({ ...peticion, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
        } else {
          r = await cliente.messages.create(peticion)
        }
      } catch (e) {
        if (e instanceof Anthropic.AuthenticationError) throw new Error('La llave de Claude (ANTHROPIC_API_KEY) no es válida.')
        if (e instanceof Anthropic.RateLimitError) throw new Error('Claude está saturado o se acabó el crédito; intenta en un momento.')
        if (e instanceof Anthropic.APIError) throw new Error(`Claude respondió ${e.status}: ${e.message}`)
        if (/authentication method|apiKey|authToken/i.test(e.message)) throw new Error('Falta configurar ANTHROPIC_API_KEY en el servidor.')
        throw e
      }
      if (r.stop_reason === 'refusal') {
        return { texto: 'El modelo no quiso responder esta petición.', llamadas: [], uso: usoAnthropic(r.usage), modelo: r.model, fin: 'refusal' }
      }
      const texto = r.content.filter((b) => b.type === 'text').map((b) => b.text).join('')
      const llamadas = r.content
        .filter((b) => b.type === 'tool_use')
        .map((b) => ({ id: b.id, nombre: b.name, args: b.input }))
      return { texto, llamadas, bloques: r.content, uso: usoAnthropic(r.usage), modelo: r.model, fin: r.stop_reason }
    },
  }
}

function usoAnthropic(u = {}) {
  return {
    entrada: u.input_tokens || 0,
    salida: u.output_tokens || 0,
    cache_lectura: u.cache_read_input_tokens || 0,
    cache_escritura: u.cache_creation_input_tokens || 0,
  }
}

// ---------- DeepSeek / OpenRouter (formato OpenAI) ----------
export function proveedorCompatibleOpenAI({ base = 'https://api.deepseek.com', modelo = 'deepseek-chat', apiKey, nombre = 'deepseek', timeoutMs = 120000 } = {}) {
  function aOpenAI(system, mensajes) {
    const salida = [{ role: 'system', content: system }]
    for (const m of mensajes) {
      if (m.rol === 'tool') salida.push({ role: 'tool', tool_call_id: m.id, content: m.texto })
      else if (m.rol === 'assistant' && m.llamadas?.length) {
        salida.push({
          role: 'assistant',
          content: m.texto || '',
          tool_calls: m.llamadas.map((c) => ({ id: c.id, type: 'function', function: { name: c.nombre, arguments: JSON.stringify(c.args ?? {}) } })),
        })
      } else if (m.partes?.length) {
        const bloques = m.partes.map((pa) =>
          pa.tipo === 'pdf'
            ? { type: 'file', file: { filename: pa.nombre || 'documento.pdf', file_data: `data:application/pdf;base64,${pa.datos}` } }
            : { type: 'image_url', image_url: { url: `data:${pa.media};base64,${pa.datos}` } },
        )
        salida.push({ role: m.rol, content: [{ type: 'text', text: m.texto }, ...bloques] })
      } else salida.push({ role: m.rol, content: m.texto })
    }
    return salida
  }

  return {
    nombre,
    modelo,
    async chat({ system, mensajes, herramientas = [], maxTokens = 4000, esquemaJson }) {
      if (!apiKey) throw new Error(`Falta la llave de ${nombre} (Modo dev → Llaves).`)
      // Si piden un esquema (p. ej. cuando DeepSeek hace de cabeza), se describe en el system: el modo JSON no valida esquemas.
      const sys = esquemaJson && typeof esquemaJson === 'object' ? `${system}\n\nResponde SOLO con un objeto JSON válido que cumpla este esquema:\n${JSON.stringify(esquemaJson)}` : system
      const cuerpo = { model: modelo, max_tokens: maxTokens, messages: aOpenAI(sys, mensajes) }
      if (herramientas.length) {
        cuerpo.tools = herramientas.map((h) => ({ type: 'function', function: { name: h.nombre, description: h.descripcion, parameters: h.parametros } }))
      }
      if (esquemaJson) cuerpo.response_format = { type: 'json_object' }
      if (nombre === 'openrouter') cuerpo.usage = { include: true } // OpenRouter devuelve el costo real de la llamada
      const ctrl = AbortSignal.timeout(timeoutMs)
      const res = await fetch(`${base.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
          ...(nombre === 'openrouter' ? { 'X-Title': 'LabCel IA' } : {}),
        },
        body: JSON.stringify(cuerpo),
        signal: ctrl,
      })
      if (!res.ok) throw new Error(`${nombre} respondió ${res.status}: ${(await res.text()).slice(0, 300)}`)
      const j = await res.json()
      const msg = j.choices?.[0]?.message || {}
      const llamadas = (msg.tool_calls || []).map((c) => ({ id: c.id, nombre: c.function?.name, args: parsearArgs(c.function?.arguments) }))
      const u = j.usage || {}
      const hit = u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0
      return {
        texto: msg.content || '',
        llamadas,
        uso: { entrada: Math.max(0, (u.prompt_tokens || 0) - hit), salida: u.completion_tokens || 0, cache_lectura: hit, cache_escritura: 0 },
        usd: typeof u.cost === 'number' ? u.cost : undefined,
        modelo: j.model || modelo,
        fin: j.choices?.[0]?.finish_reason || 'stop',
      }
    },
  }
}

// ---------- Voz a texto (endpoint de transcripción de OpenRouter) ----------
// POST /audio/transcriptions con { model, input_audio: { data: base64, format } }. Devuelve { texto, segundos, usd, modelo }.
export function transcriptorOpenRouter({ modelo = 'openai/whisper-large-v3-turbo', apiKey, base = 'https://openrouter.ai/api/v1', idioma = 'es', timeoutMs = 90000 } = {}) {
  return {
    nombre: 'openrouter',
    modelo,
    async transcribir({ datos, formato = 'wav' }) {
      if (!apiKey) throw new Error('Falta la llave de OpenRouter (Modo dev → Llaves).')
      const cuerpo = { model: modelo, input_audio: { data: datos, format: formato } }
      if (idioma) cuerpo.language = idioma
      const res = await fetch(`${base.replace(/\/+$/, '')}/audio/transcriptions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}`, 'X-Title': 'LabCel IA' },
        body: JSON.stringify(cuerpo),
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!res.ok) throw new Error(`La transcripción respondió ${res.status}: ${(await res.text()).slice(0, 300)}`)
      const j = await res.json()
      const u = j.usage || {}
      return { texto: String(j.text || '').trim(), segundos: Number(u.seconds) || 0, usd: typeof u.cost === 'number' ? u.cost : undefined, modelo }
    },
  }
}

function parsearArgs(s) {
  if (s && typeof s === 'object') return s
  try {
    return JSON.parse(s || '{}')
  } catch {
    return { _error: 'argumentos JSON inválidos', _crudo: String(s).slice(0, 500) }
  }
}

// ---------- Falso (pruebas) ----------
// `guion` es una función (peticion) => respuesta parcial; así cada prueba decide qué contesta el «modelo».
export function proveedorFalso(nombre, guion) {
  const llamadas = []
  return {
    nombre,
    modelo: `falso-${nombre}`,
    llamadas,
    async chat(peticion) {
      llamadas.push(peticion)
      const r = (await guion(peticion, llamadas.length)) || {}
      const tokens = Math.ceil((peticion.system.length + JSON.stringify(peticion.mensajes).length) / 4)
      return {
        texto: r.texto || '',
        llamadas: r.llamadas || [],
        uso: { entrada: tokens, salida: Math.ceil((r.texto || '').length / 4), cache_lectura: 0, cache_escritura: 0 },
        modelo: `falso-${nombre}`,
        fin: r.llamadas?.length ? 'tool_use' : 'end_turn',
      }
    },
  }
}

// Precio en USD por millón de tokens. Revisa los de DeepSeek/OpenRouter en su página: cambian seguido.
export const PRECIOS = {
  'claude-opus-5-5': { entrada: 4, salida: 20, cache_lectura: 0.2, cache_escritura: 5 },
  'claude-sonnet-5-5': { entrada: 2, salida: 10, cache_lectura: 0.1, cache_escritura: 2.5 },
  'claude-haiku-5-5': { entrada: 0.1, salida: 0.5, cache_lectura: 0.01, cache_escritura: 0.125 },
  'deepseek-chat': { entrada: 0.28, salida: 0.42, cache_lectura: 0.028, cache_escritura: 0 },
  // OpenRouter normalmente manda el costo real (usage.cost); esto es solo respaldo.
  'deepseek/': { entrada: 0.3, salida: 0.9, cache_lectura: 0.03, cache_escritura: 0 },
  prueba: { entrada: 0, salida: 0, cache_lectura: 0, cache_escritura: 0 },
}

export function costoUsd(modelo, uso, precios = PRECIOS) {
  const clave = Object.keys(precios).find((k) => String(modelo).startsWith(k))
  const p = clave ? precios[clave] : { entrada: 0, salida: 0, cache_lectura: 0, cache_escritura: 0 }
  return (
    (uso.entrada * p.entrada + uso.salida * p.salida + uso.cache_lectura * p.cache_lectura + uso.cache_escritura * p.cache_escritura) / 1e6
  )
}
