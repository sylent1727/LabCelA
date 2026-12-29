// Transcribir en esta computadora (1.35): maneja el hilo de public/voz-local-obrero.js cuidando memoria y procesador.
//  - un solo núcleo y una frase a la vez; solo trabaja cuando alguien habló;
//  - si nadie habla en 2 minutos se cierra y suelta la memoria (vuelve a abrir en ~2 s con lo ya descargado);
//  - si la computadora no alcanza a transcribir al ritmo de la voz, se apaga y avisa.
// Las funciones puras (muestrasDeWav, limpiarTexto, crearTranscriptor con un obrero de mentiras) se prueban en Node.

export const MAX_SEGUNDOS = 13 // la ventana del modelo es de 15 s
const OCIO_MS = 2 * 60 * 1000
const MAX_COLA = 4
const LENTAS = 3

export function muestrasDeWav(wav) {
  const v = new DataView(wav.buffer, wav.byteOffset + 44, wav.byteLength - 44)
  const r = new Float32Array(Math.floor(v.byteLength / 2))
  for (let i = 0; i < r.length; i++) r[i] = v.getInt16(i * 2, true) / 32768
  return r
}

// Whisper repite («de la aplicación de la aplicación…») o inventa cuando no entiende: se queda una vez, y las
// muletillas sueltas de un ruido («y», «.») se descartan.
export function limpiarTexto(t) {
  const s = String(t || '').replace(/\s+/g, ' ').trim().replace(/(\S.{0,78}?)(?:[\s,.]+\1){3,}/giu, '$1').trim()
  return /^[\s\p{P}]*(y|e|o|a|de|la|el|\[.*\]|\(.*\))?[\s\p{P}]*$/iu.test(s) ? '' : s
}

// Una frase más larga que la ventana del modelo se parte donde hay menos voz, no a media palabra.
export function partirMuestras(m, max = MAX_SEGUNDOS * 16000) {
  if (m.length <= max) return [m]
  const paso = 1600
  let [mejor, menos] = [max, Infinity]
  for (let i = Math.floor(max / 2); i + paso <= max; i += paso / 2) {
    let e = 0
    for (let j = i; j < i + paso; j++) e += m[j] * m[j]
    if (e <= menos) [mejor, menos] = [i + paso / 2, e]
  }
  return [m.slice(0, mejor), ...partirMuestras(m.slice(mejor), max)]
}

export function crearTranscriptor({
  estado, // async () => {listo, por, error, modelo, motor} del servidor
  alTexto,
  alAviso = () => {},
  alFallar = () => {},
  crearObrero = () => new Worker('/voz-local-obrero.js', { type: 'module' }),
  esperar = (ms) => new Promise((r) => setTimeout(r, ms)),
  ocioMs = OCIO_MS,
}) {
  let obrero = null
  let cargando = null
  let enCurso = null
  let cerrado = false
  let ocio = null
  let lentas = 0
  let avisoBajando = false
  let n = 0
  const cola = []

  const soltar = () => {
    clearTimeout(ocio)
    obrero?.terminate()
    obrero = null
    cargando = null
    enCurso = null
  }
  const fallar = (motivo) => {
    if (cerrado) return
    cerrado = true
    cola.length = 0
    soltar()
    alFallar(motivo)
  }

  function cargar() {
    cargando ||= (async () => {
      let e = await estado()
      while (!e.listo) {
        if (cerrado) return
        if (e.error) throw new Error(`el servidor no pudo bajar el modelo de voz: ${e.error}`)
        if (!avisoBajando) alAviso('El servidor está bajando el modelo de voz (solo la primera vez); la transcripción empieza en cuanto termine.')
        avisoBajando = true
        await esperar(3000)
        e = await estado()
      }
      if (cerrado) return
      const o = crearObrero()
      obrero = o
      await new Promise((ok, mal) => {
        o.onerror = (x) => mal(new Error(x.message || 'no abrió el transcriptor'))
        o.onmessage = ({ data }) => (data.tipo === 'listo' ? ok() : data.tipo === 'error' ? mal(new Error(data.error)) : null)
        o.postMessage({ tipo: 'cargar', modelo: e.modelo, motor: e.motor })
      })
      o.onerror = (x) => fallar(x.message || 'se cerró el transcriptor')
      o.onmessage = alMensaje
    })()
    return cargando
  }

  function alMensaje({ data }) {
    const p = enCurso
    if (!p || data.id !== p.id) return
    enCurso = null
    if (data.tipo === 'texto') {
      lentas = data.ms > p.segundos * 1000 * 1.2 && p.segundos > 3 ? lentas + 1 : 0
      const t = limpiarTexto(data.texto)
      if (t) alTexto(t)
      if (lentas >= LENTAS) return fallar('esta computadora va lenta para transcribir y se apagó para no trabarla')
    } else if (data.tipo === 'error') return fallar(data.error)
    seguir()
  }

  async function seguir() {
    if (cerrado || enCurso) return
    clearTimeout(ocio)
    if (!cola.length) {
      if (obrero) ocio = setTimeout(() => { if (!enCurso && !cola.length) soltar() }, ocioMs)
      return
    }
    try {
      await cargar()
    } catch (e) {
      return fallar(e.message)
    }
    if (cerrado || enCurso || !cola.length) return
    enCurso = cola.shift()
    const { id, muestras } = enCurso
    obrero.postMessage({ tipo: 'audio', id, muestras }, [muestras.buffer])
  }

  return {
    oir(wav) {
      if (cerrado) return
      for (const muestras of partirMuestras(muestrasDeWav(wav))) cola.push({ id: ++n, muestras, segundos: muestras.length / 16000 })
      while (cola.length > MAX_COLA) cola.shift() // lo más viejo: mejor perder una frase que ir minutos atrás
      seguir()
    },
    // Al encender la transcripción: deja todo listo antes de la primera frase.
    preparar: () => cargar().then(seguir, (e) => fallar(e.message)),
    cerrar() {
      cerrado = true
      cola.length = 0
      soltar()
    },
    get abierto() { return !!obrero },
  }
}

export const puedeAqui = () => typeof Worker !== 'undefined' && typeof WebAssembly === 'object' && !(navigator.deviceMemory && navigator.deviceMemory < 4)
