// Voz y cámara en la pantalla (sin librerías).
//  - Micrófono → WAV 16 kHz mono (lo que mejor entiende el transcriptor y pesa poco: ~1.9 MB por minuto).
//  - escucharTurno: espera a que la persona hable y a que haga una pausa (modo conversación).
//  - Leer en voz alta: la voz de la computadora (speechSynthesis), gratis y sin internet.
//  - Cámara: vista previa y fotos JPG para el lector.
// Las funciones puras (bajarFrecuencia, aWav, textoParaLeer, partirFrases) también se prueban en Node.

export const FRECUENCIA = 16000

// Promedia muestras para pasar de la frecuencia del micrófono (p. ej. 48 kHz) a 16 kHz.
export function bajarFrecuencia(muestras, de, a = FRECUENCIA) {
  if (de === a) return muestras
  const razon = de / a
  const salida = new Float32Array(Math.floor(muestras.length / razon))
  for (let i = 0; i < salida.length; i++) {
    const inicio = Math.floor(i * razon)
    const fin = Math.min(muestras.length, Math.floor((i + 1) * razon))
    let suma = 0
    for (let j = inicio; j < fin; j++) suma += muestras[j]
    salida[i] = suma / Math.max(1, fin - inicio)
  }
  return salida
}

// Float32 (-1..1) → archivo WAV PCM de 16 bits, mono.
export function aWav(muestras, frecuencia = FRECUENCIA) {
  const buf = new ArrayBuffer(44 + muestras.length * 2)
  const v = new DataView(buf)
  const texto = (pos, t) => [...t].forEach((c, i) => v.setUint8(pos + i, c.charCodeAt(0)))
  texto(0, 'RIFF')
  v.setUint32(4, 36 + muestras.length * 2, true)
  texto(8, 'WAVE')
  texto(12, 'fmt ')
  v.setUint32(16, 16, true) // tamaño del bloque fmt
  v.setUint16(20, 1, true) // PCM
  v.setUint16(22, 1, true) // mono
  v.setUint32(24, frecuencia, true)
  v.setUint32(28, frecuencia * 2, true) // bytes por segundo
  v.setUint16(32, 2, true) // bytes por muestra
  v.setUint16(34, 16, true) // bits
  texto(36, 'data')
  v.setUint32(40, muestras.length * 2, true)
  for (let i = 0; i < muestras.length; i++) {
    const s = Math.max(-1, Math.min(1, muestras[i]))
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return new Uint8Array(buf)
}

// Markdown → texto para decir en voz alta (sin asteriscos, tablas ni código).
export function textoParaLeer(md) {
  return String(md || '')
    .replace(/```[\s\S]*?```/g, ' (el código está en la pantalla) ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'el enlace en pantalla')
    .replace(/^\s*\|.*\|\s*$/gm, (fila) => (/^[\s|:-]+$/.test(fila) ? '' : fila.split('|').map((c) => c.trim()).filter(Boolean).join(', ') + '.'))
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/[*_~>#]/g, '')
    .replace(/\n{2,}/g, '. ')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/\.\s*\./g, '.')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

// Frases cortas: Chrome corta las lecturas largas a los ~15 segundos.
export function partirFrases(texto, max = 220) {
  const frases = String(texto || '').match(/[^.!?¡¿;:]+[.!?;:]*|[¡¿][^.!?]*[.!?]*/g) || []
  const salida = []
  let actual = ''
  for (const f of frases.map((x) => x.trim()).filter(Boolean)) {
    if ((actual + ' ' + f).trim().length > max && actual) {
      salida.push(actual)
      actual = f
    } else actual = `${actual} ${f}`.trim()
    while (actual.length > max) {
      const corte = actual.lastIndexOf(' ', max) > 40 ? actual.lastIndexOf(' ', max) : max
      salida.push(actual.slice(0, corte).trim())
      actual = actual.slice(corte).trim()
    }
  }
  if (actual) salida.push(actual)
  return salida
}

// ¿Se puede usar micrófono/cámara aquí? (los navegadores solo lo permiten en https, localhost o la app).
export const mediosDisponibles = () => !!globalThis.navigator?.mediaDevices?.getUserMedia
export const AVISO_SIN_MEDIOS =
  'El micrófono y la cámara solo funcionan en la app de escritorio, en esta misma computadora (localhost) o con https. Abre LabCel IA desde la app.'

// Micrófono abierto: graba cuando se le pide y avisa el volumen de cada pedacito (para el medidor y las pausas).
// `pasa`: si regresa false, ese pedacito se toma como silencio (audio combinado: lo está transcribiendo la computadora de
// quien habla). Al volver a pasar se recupera lo último que se oyó, para no cortar la primera sílaba.
export async function abrirMicrofono(dispositivo = '', { pasa = null } = {}) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true, ...(dispositivo ? { deviceId: { ideal: dispositivo } } : {}) },
  })
  let ctx
  try {
    ctx = new AudioContext({ sampleRate: FRECUENCIA })
  } catch {
    ctx = new AudioContext()
  }
  await ctx.resume()
  const fuente = ctx.createMediaStreamSource(stream)
  const proc = ctx.createScriptProcessor(2048, 1, 1)
  const previos = [] // lo último que se oyó, para no cortar el inicio de la frase
  const maxPrevios = Math.ceil((0.6 * ctx.sampleRate) / 2048)
  let partes = null
  const oyentes = new Set()
  let callados = [] // lo oído con el paso cerrado (solo los últimos dos pedacitos)
  proc.onaudioprocess = (e) => {
    let d = new Float32Array(e.inputBuffer.getChannelData(0))
    if (pasa && !pasa()) {
      callados = [...callados.slice(-1), d]
      d = new Float32Array(d.length)
    } else if (callados.length) {
      const lista = partes || previos
      const n = Math.min(callados.length, lista.length)
      if (n) lista.splice(-n, n, ...callados.slice(-n))
      callados = []
    }
    let suma = 0
    for (let i = 0; i < d.length; i++) suma += d[i] * d[i]
    const nivel = Math.sqrt(suma / d.length)
    if (partes) partes.push(d)
    else {
      previos.push(d)
      if (previos.length > maxPrevios) previos.shift()
    }
    oyentes.forEach((f) => f(nivel, d.length / ctx.sampleRate))
  }
  fuente.connect(proc)
  proc.connect(ctx.destination) // (sale en silencio; Chrome lo necesita para procesar)
  return {
    frecuencia: ctx.sampleRate,
    empezar({ conPrevio = false } = {}) {
      partes = conPrevio ? previos.splice(0) : []
    },
    get grabando() {
      return !!partes
    },
    segundos: () => (partes || []).reduce((s, p) => s + p.length, 0) / ctx.sampleRate,
    // Termina y devuelve el WAV (Uint8Array), o null si no había nada.
    detener() {
      const p = partes || []
      partes = null
      const total = p.reduce((s, x) => s + x.length, 0)
      if (!total) return null
      const todo = new Float32Array(total)
      let pos = 0
      for (const x of p) {
        todo.set(x, pos)
        pos += x.length
      }
      return aWav(bajarFrecuencia(todo, ctx.sampleRate, FRECUENCIA), FRECUENCIA)
    },
    cancelar() {
      partes = null
    },
    // Olvida lo último que se oyó (p. ej. la voz de la computadora que acaba de hablar).
    limpiar() {
      previos.length = 0
    },
    alNivel(f) {
      oyentes.add(f)
      return () => oyentes.delete(f)
    },
    cerrar() {
      oyentes.clear()
      proc.disconnect()
      fuente.disconnect()
      stream.getTracks().forEach((t) => t.stop())
      ctx.close().catch(() => {})
    },
  }
}

// Espera a que la persona hable y haga una pausa. Devuelve el WAV del turno, o null si se canceló.
// alEstado('oyendo' | 'esperando', nivel) sirve para pintar el medidor.
export function escucharTurno(mic, { signal, alEstado = () => {}, pausa = 1.1, minimo = 0.35, maximo = 45, piso = 0.018 } = {}) {
  return new Promise((resolve) => {
    let ruido = 0.008
    let hablando = false
    let voz = 0
    let silencio = 0
    let arriba = 0
    const terminar = (wav) => {
      quitar()
      signal?.removeEventListener('abort', alAbortar)
      resolve(wav)
    }
    const alAbortar = () => {
      mic.cancelar()
      terminar(null)
    }
    signal?.addEventListener('abort', alAbortar)
    const quitar = mic.alNivel((nivel, dur) => {
      const umbral = Math.max(piso, ruido * 3) // `piso` más bajo: también oye a quien habla quedito o lejos del micrófono
      alEstado(hablando ? 'oyendo' : 'esperando', nivel)
      if (!hablando) {
        ruido = Math.max(0.003, ruido * 0.95 + nivel * 0.05)
        arriba = nivel > umbral ? arriba + dur : 0
        if (arriba >= 0.12) {
          hablando = true
          voz = arriba
          silencio = 0
          mic.empezar({ conPrevio: true })
        }
        return
      }
      if (nivel > umbral * 0.7) {
        voz += dur
        silencio = 0
      } else silencio += dur
      if (silencio >= pausa || mic.segundos() >= maximo) {
        if (voz < minimo) {
          // Fue un ruido (tos, golpe): se descarta y se sigue escuchando.
          mic.cancelar()
          hablando = false
          arriba = 0
          return
        }
        terminar(mic.detener())
      }
    })
    if (signal?.aborted) alAbortar()
  })
}

// Leer en voz alta con la voz de la computadora (prefiere español de México).
export function crearVozAlta() {
  const s = globalThis.speechSynthesis
  let voz = null
  const elegir = () => {
    const voces = s?.getVoices() || []
    voz = voces.find((v) => /es[-_]MX/i.test(v.lang)) || voces.find((v) => /^es/i.test(v.lang)) || null
  }
  if (s) {
    elegir()
    s.addEventListener?.('voiceschanged', elegir)
  }
  let turno = 0
  return {
    disponible: !!s,
    // Devuelve una promesa que termina cuando acaba de hablar (o si se le calla).
    hablar(md) {
      if (!s) return Promise.resolve()
      s.cancel()
      const mio = ++turno
      const frases = partirFrases(textoParaLeer(md))
      return new Promise((resolve) => {
        let i = 0
        const siguiente = () => {
          if (mio !== turno || i >= frases.length) return resolve()
          const u = new SpeechSynthesisUtterance(frases[i++])
          u.lang = voz?.lang || 'es-MX'
          if (voz) u.voice = voz
          u.rate = 1.05
          u.onend = siguiente
          u.onerror = siguiente
          s.speak(u)
        }
        siguiente()
      })
    },
    callar() {
      turno++
      s?.cancel()
    },
    // En vivo: va diciendo cada frase en cuanto está completa, mientras la respuesta se sigue escribiendo.
    //   const l = vozAlta.enVivo({ alEmpezar })
    //   l.agregar(textoHastaAhora)   (varias veces)   ·   l.reiniciar() si la respuesta se borra
    //   await l.terminar(textoFinal)  → dice lo que falte y termina cuando acaba de hablar (o si se le calla)
    enVivo({ alEmpezar = () => {} } = {}) {
      if (!s) return { agregar() {}, reiniciar() {}, terminar: () => Promise.resolve(), cancelar() {} }
      s.cancel()
      const mio = ++turno
      let gen = 0
      let cola = []
      let hablando = false
      let dicho = ''
      let empezo = false
      let cerrado = false
      let alAcabar = null
      const vigente = () => mio === turno
      const acabar = () => {
        const f = alAcabar
        alAcabar = null
        f?.()
      }
      const siguiente = (g) => {
        if (g !== gen) return // de una lectura que ya se borró
        if (!vigente()) {
          hablando = false
          return acabar()
        }
        const frase = cola.shift()
        if (!frase) {
          hablando = false
          if (cerrado) acabar()
          return
        }
        hablando = true
        if (!empezo) {
          empezo = true
          alEmpezar()
        }
        const u = new SpeechSynthesisUtterance(frase)
        u.lang = voz?.lang || 'es-MX'
        if (voz) u.voice = voz
        u.rate = 1.05
        u.onend = u.onerror = () => siguiente(g)
        s.speak(u)
      }
      const encolar = (frases) => {
        if (!frases.length || !vigente()) return
        cola.push(...frases)
        if (!hablando) siguiente(gen)
      }
      return {
        agregar(md) {
          if (!vigente()) return
          const plano = textoParaLeer(md)
          if (!plano.startsWith(dicho)) return // cambió lo de antes: se arregla al terminar
          // Hasta el último fin de frase que ya tiene algo después (la frase está completa).
          const nuevo = /^[\s\S]*[.!?;:](?=\s)/.exec(plano.slice(dicho.length))?.[0]
          if (!nuevo) return
          dicho += nuevo
          encolar(partirFrases(nuevo))
        },
        reiniciar() {
          gen++
          cola = []
          hablando = false
          dicho = ''
          s.cancel()
        },
        terminar(md) {
          if (!vigente()) return Promise.resolve()
          const plano = textoParaLeer(md)
          // Lo que falta por decir; si la respuesta final no empieza con lo ya dicho, se lee completa.
          encolar(partirFrases(plano.startsWith(dicho) ? plano.slice(dicho.length) : plano))
          cerrado = true
          if (!hablando) return Promise.resolve()
          return new Promise((ok) => (alAcabar = ok))
        },
        cancelar() {
          if (vigente()) turno++
          s.cancel()
        },
      }
    },
  }
}

// Cámara en un <video>: vista previa y fotos JPG (máx. 1280 px de ancho).
export async function abrirCamara(video) {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'environment' }, audio: false })
  video.srcObject = stream
  await video.play().catch(() => {})
  return {
    foto(calidad = 0.85) {
      const ancho = Math.min(1280, video.videoWidth || 1280)
      const alto = Math.round((ancho / (video.videoWidth || 1280)) * (video.videoHeight || 720))
      const lienzo = document.createElement('canvas')
      lienzo.width = ancho
      lienzo.height = alto
      lienzo.getContext('2d').drawImage(video, 0, 0, ancho, alto)
      return new Promise((ok) => lienzo.toBlob(ok, 'image/jpeg', calidad))
    },
    cerrar() {
      stream.getTracks().forEach((t) => t.stop())
      video.srcObject = null
    },
  }
}
