// Ajustes del modo dev guardados en la base: modelos, modo y LLAVES (cifradas con AES-256-GCM).
// La clave de cifrado vive en <datos>/secreto.key (se crea sola, solo la lee el servidor).
// Así las llaves son del desarrollador que instala el servidor, no de nadie más, y nunca salen completas por la API.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { tienePrecio } from './llm.js'

export const LLAVES = ['anthropic', 'openai', 'gestor', 'openrouter', 'deepseek', 'github']

// Obrero de fábrica (1.26): DeepSeek V4 Flash por OpenRouter (dic 2026: 0.09/0.18 USD por MTok y caché a 0.018).
// El viejo «deepseek/deepseek-chat» quedó en 0.32/0.89 sin caché: quien lo tenga guardado pasa solo al nuevo.
export const MODELO_OBRERO = 'deepseek/deepseek-v4-flash'
const MODELOS_OBRERO_VIEJOS = ['deepseek/deepseek-chat']

export const AJUSTES_INICIALES = {
  // OpenRouter por defecto: una sola llave para DeepSeek (y otros modelos si se quiere).
  obrero: { proveedor: 'openrouter', modelo: MODELO_OBRERO },
  // Claude solo para lo que lo necesita. Por defecto a través de OpenRouter (la misma llave que DeepSeek, sin cuenta
  // de API de Anthropic). Con llave propia de Anthropic: proveedor 'claude', modelo 'claude-opus-5-5'.
  // Si no hay llave o se llega al tope, decide DeepSeek.
  cabeza: { proveedor: 'openrouter', modelo: 'anthropic/claude-sonnet-5.5', esfuerzo: 'low' },
  // Lector: el modelo que VE imágenes y PDF escaneados (DeepSeek no puede). Lee cada archivo una vez y lo pasa a
  // texto para los obreros. Haiku por OpenRouter es lo más barato. Con llave de Anthropic: proveedor 'claude', 'claude-haiku-5-5'.
  lector: { proveedor: 'openrouter', modelo: 'anthropic/claude-haiku-5.5' },
  // Voz: pasa a texto lo que se dice al micrófono (endpoint de transcripción de OpenRouter, misma llave).
  // Whisper turbo ≈ 0.0002 USD por minuto. Leer en voz alta usa la voz de la computadora (gratis).
  voz: { proveedor: 'openrouter', modelo: 'openai/whisper-large-v3-turbo', idioma: 'es' },
  tope_claude_mes_usd: 5,
  modo: 'auto', // 'auto' | 'siempre_cabeza' | 'sin_claude'
  modo_prueba: false, // true = modelos falsos, no gasta nada (para probar pantallas y flujos)
  // Modo ahorro: respuestas cortas, una sola llamada para lo simple, menos contexto y Claude solo con «A fondo».
  ahorro: true,
  solo_consulta: true,
  carpeta_tickets: path.join(os.homedir(), 'tickets-equipo'),
  // Codex: en este servidor (via «servidor») o con la cuenta del dueño de un agente de ventanas (via «ventanas», 1.26).
  // tope_dia = preguntas por persona al día mientras el obrero sea Codex por un agente (0 = sin tope; dev no tiene tope).
  codex: { comando: 'codex', modo: 'exec', via: 'servidor', agente: '', tope_dia: 40 },
  // Crédito mensual de API incluido en los planes (creditos.js, 1.40). uso: no | primero (antes que lo demás) | respaldo
  // (solo si lo demás no puede). dia = cuándo se renueva (0 = automático). modelo_auto = para lo que LabCel lee solo (más barato).
  creditos: {
    uso: 'no',
    gestor: true, // usar el gestor de IAs del VPS si está (gestor.js); trae sus propias llaves y topes
    claude: { usd: 200, dia: 0, modelo: 'claude-sonnet-5-6', modelo_auto: 'claude-haiku-5-5' },
    openai: { usd: 70, dia: 0, modelo: 'gpt-6.2-sol', modelo_auto: 'gpt-6-luna' },
  },
  // Respuestas guardadas (Administración): apagadas por defecto; se prenden en Modo dev.
  respuestas_guardadas: false,
  carpeta_respaldo: '', // carpeta extra para copiar cada respaldo (p. ej. una de OneDrive / Google Drive / disco externo)
  repo_actualizaciones: 'sylent1727/LabCelA', // repo de GitHub con los Releases de la app (para actualizar sola)
}

export function crearAjustes(db, carpetaDatos) {
  db.exec('CREATE TABLE IF NOT EXISTS ajustes (clave TEXT PRIMARY KEY, valor TEXT NOT NULL)')
  let secreto
  if (carpetaDatos) {
    const archivo = path.join(carpetaDatos, 'secreto.key')
    if (!fs.existsSync(archivo)) {
      fs.mkdirSync(carpetaDatos, { recursive: true })
      fs.writeFileSync(archivo, crypto.randomBytes(32).toString('hex'), { mode: 0o600 })
    }
    secreto = Buffer.from(fs.readFileSync(archivo, 'utf8').trim(), 'hex')
  } else {
    secreto = crypto.randomBytes(32) // pruebas en memoria
  }

  const cifrar = (texto) => {
    const iv = crypto.randomBytes(12)
    const c = crypto.createCipheriv('aes-256-gcm', secreto, iv)
    const datos = Buffer.concat([c.update(texto, 'utf8'), c.final()])
    return `${iv.toString('hex')}:${c.getAuthTag().toString('hex')}:${datos.toString('hex')}`
  }
  const descifrar = (v) => {
    const [iv, tag, datos] = v.split(':')
    const d = crypto.createDecipheriv('aes-256-gcm', secreto, Buffer.from(iv, 'hex'))
    d.setAuthTag(Buffer.from(tag, 'hex'))
    return Buffer.concat([d.update(Buffer.from(datos, 'hex')), d.final()]).toString('utf8')
  }

  const leer = (clave) => db.prepare('SELECT valor FROM ajustes WHERE clave = ?').get(clave)?.valor
  const escribir = (clave, valor) =>
    db.prepare('INSERT INTO ajustes (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor').run(clave, valor)
  const borrar = (clave) => db.prepare('DELETE FROM ajustes WHERE clave = ?').run(clave)

  const oyentes = new Set()
  const avisar = () => oyentes.forEach((f) => f())

  return {
    alCambiar(f) {
      oyentes.add(f)
    },
    general() {
      const g = { ...AJUSTES_INICIALES }
      const guardado = leer('general')
      if (guardado) Object.assign(g, JSON.parse(guardado))
      g.codex = { ...AJUSTES_INICIALES.codex, ...(g.codex || {}) } // ajustes viejos sin los campos nuevos
      const c = g.creditos || {}
      const inicial = AJUSTES_INICIALES.creditos
      g.creditos = { ...inicial, ...c, claude: { ...inicial.claude, ...c.claude }, openai: { ...inicial.openai, ...c.openai } }
      if (g.obrero?.proveedor === 'openrouter' && MODELOS_OBRERO_VIEJOS.includes(g.obrero.modelo)) g.obrero = { ...g.obrero, modelo: MODELO_OBRERO }
      return g
    },
    guardarGeneral(cambios) {
      const actual = this.general()
      const nuevo = { ...actual }
      if (cambios.cabeza) nuevo.cabeza = { ...actual.cabeza, ...cambios.cabeza }
      if (cambios.obrero) nuevo.obrero = { ...actual.obrero, ...cambios.obrero }
      if (cambios.lector) nuevo.lector = { ...actual.lector, ...cambios.lector }
      if (cambios.voz) nuevo.voz = { ...actual.voz, ...cambios.voz }
      if (cambios.codex) nuevo.codex = { ...actual.codex, ...cambios.codex }
      nuevo.codex = { ...AJUSTES_INICIALES.codex, ...nuevo.codex }
      if (cambios.creditos) {
        const c = cambios.creditos
        nuevo.creditos = { uso: c.uso ?? actual.creditos.uso, gestor: (c.gestor ?? actual.creditos.gestor) !== false }
        if (!['no', 'primero', 'respaldo'].includes(nuevo.creditos.uso)) throw new Error('Cuándo usar el crédito mensual: no, primero o respaldo')
        for (const [q, prefijo] of [['claude', 'claude-'], ['openai', 'gpt-']]) {
          const x = { ...actual.creditos[q], ...c[q] }
          x.usd = Number(x.usd)
          x.dia = Math.round(Number(x.dia))
          if (!Number.isFinite(x.usd) || x.usd < 0 || x.usd > 1000) throw new Error('El crédito mensual va de 0 a 1000 dólares')
          if (!(x.dia >= 0 && x.dia <= 28)) throw new Error('El día en que se renueva el crédito va del 1 al 28 (o vacío: automático)')
          for (const k of ['modelo', 'modelo_auto']) {
            x[k] = String(x[k] || '').trim()
            // Sin precio conocido no se podría contar el gasto y el tope no serviría.
            if (!x[k].startsWith(prefijo) || !tienePrecio(x[k])) throw new Error(`LabCel no conoce el precio de «${x[k]}»: elige uno de la lista`)
          }
          nuevo.creditos[q] = { usd: x.usd, dia: x.dia, modelo: x.modelo, modelo_auto: x.modelo_auto }
        }
      }
      nuevo.voz.idioma = String(nuevo.voz.idioma || '').trim().toLowerCase()
      if (nuevo.voz.idioma && !/^[a-z]{2}$/.test(nuevo.voz.idioma)) throw new Error('El idioma de la voz va en 2 letras (es, en…) o vacío para detectarlo')
      if (nuevo.voz.proveedor !== 'openrouter') throw new Error('La voz se transcribe por OpenRouter')
      if (!String(nuevo.voz.modelo || '').trim()) throw new Error('Falta el modelo de voz')
      for (const k of ['tope_claude_mes_usd', 'modo', 'modo_prueba', 'ahorro', 'respuestas_guardadas', 'solo_consulta', 'carpeta_respaldo', 'carpeta_tickets', 'repo_actualizaciones']) if (cambios[k] !== undefined) nuevo[k] = cambios[k]
      nuevo.carpeta_respaldo = String(nuevo.carpeta_respaldo || '').trim()
      if (nuevo.carpeta_respaldo && (!path.isAbsolute(nuevo.carpeta_respaldo) || !fs.existsSync(nuevo.carpeta_respaldo)))
        throw new Error('La carpeta de respaldo debe ser una ruta completa que ya exista en el servidor')
      nuevo.carpeta_tickets = String(nuevo.carpeta_tickets || path.join(os.homedir(), 'tickets-equipo')).trim().replace(/^~(?=$|[\\/])/, os.homedir())
      if (!path.isAbsolute(nuevo.carpeta_tickets)) throw new Error('La carpeta de tickets debe ser una ruta completa en el servidor')
      nuevo.repo_actualizaciones = String(nuevo.repo_actualizaciones || '').trim()
      if (nuevo.repo_actualizaciones && !/^[\w.-]+\/[\w.-]+$/.test(nuevo.repo_actualizaciones)) throw new Error('El repo debe ser usuario/nombre')
      if (!['auto', 'siempre_cabeza', 'sin_claude'].includes(nuevo.modo)) throw new Error('modo inválido')
      if (!['claude', 'openrouter', 'deepseek'].includes(nuevo.cabeza.proveedor)) throw new Error('proveedor de cabeza inválido')
      if (!['openrouter', 'deepseek', 'claude', 'codex'].includes(nuevo.obrero.proveedor)) throw new Error('proveedor de obrero inválido')
      if (!['exec', 'exec-json'].includes(nuevo.codex.modo)) throw new Error('modo de Codex inválido')
      if (!['servidor', 'ventanas'].includes(nuevo.codex.via)) throw new Error('Dónde corre Codex: servidor o ventanas')
      nuevo.codex.agente = String(nuevo.codex.agente || '').trim().slice(0, 60)
      if (nuevo.codex.via === 'ventanas' && !nuevo.codex.agente) throw new Error('Elige con qué servidor de ventanas corre Codex')
      nuevo.codex.tope_dia = Math.round(Number(nuevo.codex.tope_dia))
      if (!Number.isFinite(nuevo.codex.tope_dia) || nuevo.codex.tope_dia < 0 || nuevo.codex.tope_dia > 1000) throw new Error('El tope de preguntas a Codex va de 0 a 1000')
      nuevo.codex.comando = String(nuevo.codex.comando || '').trim()
      if (!nuevo.codex.comando || /[\r\n\0]/.test(nuevo.codex.comando)) throw new Error('Comando de Codex inválido')
      if (!['openrouter', 'claude'].includes(nuevo.lector.proveedor)) throw new Error('El lector de imágenes debe ser por OpenRouter o Claude directo (DeepSeek no ve imágenes)')
      nuevo.tope_claude_mes_usd = Math.max(0, Number(nuevo.tope_claude_mes_usd) || 0)
      nuevo.modo_prueba = !!nuevo.modo_prueba
      nuevo.solo_consulta = nuevo.solo_consulta !== false
      nuevo.ahorro = nuevo.ahorro !== false
      nuevo.respuestas_guardadas = !!nuevo.respuestas_guardadas
      escribir('general', JSON.stringify(nuevo))
      avisar()
      return nuevo
    },
    // Llave en claro (solo para crear proveedores dentro del servidor). Variables de entorno como respaldo.
    llave(nombre) {
      const v = leer(`llave_${nombre}`)
      if (v) return descifrar(v)
      return process.env[{ anthropic: 'ANTHROPIC_API_KEY', openai: 'OPENAI_API_KEY', gestor: 'GESTOR_LLAVE', openrouter: 'OPENROUTER_API_KEY', deepseek: 'DEEPSEEK_API_KEY', github: 'LABCEL_GITHUB_TOKEN' }[nombre]] || null
    },
    guardarLlave(nombre, valor) {
      if (!LLAVES.includes(nombre)) throw new Error('llave desconocida')
      const v = String(valor || '').trim()
      if (!v) borrar(`llave_${nombre}`)
      else {
        if (v.length < 10 || /\s/.test(v)) throw new Error('la llave no parece válida')
        escribir(`llave_${nombre}`, cifrar(v))
      }
      avisar()
    },
    // Servidor de relevo para las llamadas (TURN, coturn con «use-auth-secret»): direcciones y el secreto compartido,
    // cifrado. LabCel nunca manda el secreto: con él saca claves que vencen (llamadas.js → iceDe).
    turn() {
      const v = leer('turn')
      if (!v) return null
      try {
        const t = JSON.parse(descifrar(v))
        return Array.isArray(t.urls) && t.urls.length && t.secreto ? t : null
      } catch {
        return null
      }
    },
    guardarTurn(t) {
      if (!t) return borrar('turn')
      const urls = (Array.isArray(t.urls) ? t.urls : []).map((u) => String(u).trim()).filter((u) => /^turns?:[^\s]+$/.test(u))
      const secreto = String(t.secreto || '').trim()
      if (!urls.length) throw new Error('faltan las direcciones turn:…')
      if (secreto.length < 16 || /\s/.test(secreto)) throw new Error('el secreto no parece válido')
      escribir('turn', cifrar(JSON.stringify({ urls, secreto })))
    },
    // Cifrado para otros secretos (p. ej. credenciales de las apps conectadas).
    cifrarTexto: (t) => cifrar(String(t)),
    descifrarTexto: (v) => (v ? descifrar(v) : ''),
    // Valores internos (p. ej. fecha del último respaldo).
    dato: (clave) => leer(`dato_${clave}`) ?? null,
    guardarDato: (clave, valor) => escribir(`dato_${clave}`, String(valor)),
    // Para mostrar en pantalla: solo los últimos 4 caracteres.
    llavesVisibles() {
      return Object.fromEntries(
        LLAVES.map((n) => {
          const v = this.llave(n)
          const deEntorno = !leer(`llave_${n}`) && !!v
          return [n, v ? { termina: v.slice(-4), origen: deEntorno ? 'variable de entorno' : 'guardada' } : null]
        }),
      )
    },
  }
}
