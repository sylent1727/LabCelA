// Voz → texto en el servidor (1.48): lo que rodea al modelo Parakeet TDT 0.6B v3 (NVIDIA, CC-BY-4.0). Aquí solo hay
// cuentas: el audio pasa a su «dibujo» de 128 bandas (como lo hace NeMo) y las salidas del modelo pasan a texto.
// Lo corre src/oido-obrero.js; `ort` llega por fuera para poder probar esto sin el modelo.
const N = 512 // tamaño de la transformada
const VENTANA = 400 // 25 ms
const SALTO = 160 // 10 ms
const BANDAS = 128
const ESTADO = [2, 1, 640]
const MAX_POR_PASO = 10

const aMel = (f) => (f < 1000 ? f / (200 / 3) : 15 + Math.log(f / 1000) / (Math.log(6.4) / 27))
const deMel = (m) => (m < 15 ? (m * 200) / 3 : 1000 * Math.exp(((m - 15) * Math.log(6.4)) / 27))
const FILTROS = (() => {
  const tope = aMel(8000)
  const puntos = Array.from({ length: BANDAS + 2 }, (_, i) => deMel((tope * i) / (BANDAS + 1)))
  return Array.from({ length: BANDAS }, (_, m) => {
    const [a, b, c] = puntos.slice(m, m + 3)
    let inicio = -1
    const pesos = []
    for (let k = 0; k <= N / 2; k++) {
      const f = (k * 16000) / N
      const v = (Math.max(0, Math.min((f - a) / (b - a), (c - f) / (c - b))) * 2) / (c - a)
      if (v <= 0) continue
      if (inicio < 0) inicio = k
      pesos.push(v)
    }
    return { inicio: Math.max(inicio, 0), pesos: Float64Array.from(pesos) }
  })
})()
const HANN = Float64Array.from({ length: VENTANA }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (VENTANA - 1)))
const COS = Float64Array.from({ length: N / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / N))
const SEN = Float64Array.from({ length: N / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / N))
const VUELTA = Uint16Array.from({ length: N }, (_, i) => {
  let r = 0
  for (let b = 0; b < 9; b++) r |= ((i >> b) & 1) << (8 - b)
  return r
})

function transformar(re, im) {
  for (let s = 1; s < N; s *= 2) {
    const paso = N / (2 * s)
    for (let i = 0; i < N; i += 2 * s) {
      for (let j = 0; j < s; j++) {
        const [c, d, a, b] = [COS[j * paso], SEN[j * paso], i + j, i + j + s]
        const x = re[b] * c - im[b] * d
        const y = re[b] * d + im[b] * c
        re[b] = re[a] - x
        im[b] = im[a] - y
        re[a] += x
        im[a] += y
      }
    }
  }
}

// Muestras a 16 kHz (-1..1) → { datos: BANDAS × cuadros, cuadros, utiles }
export function dibujar(muestras) {
  const cuadros = Math.floor(muestras.length / SALTO) + 1
  const datos = new Float32Array(BANDAS * cuadros)
  const y = new Float64Array(muestras.length + N)
  y[N / 2] = muestras[0] || 0
  for (let i = 1; i < muestras.length; i++) y[i + N / 2] = muestras[i] - 0.97 * muestras[i - 1]
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  const orilla = (N - VENTANA) / 2
  for (let t = 0; t < cuadros; t++) {
    for (let i = 0; i < N; i++) {
      const k = VUELTA[i] - orilla
      re[i] = k >= 0 && k < VENTANA ? y[t * SALTO + VUELTA[i]] * HANN[k] : 0
      im[i] = 0
    }
    transformar(re, im)
    for (let m = 0; m < BANDAS; m++) {
      const { inicio, pesos } = FILTROS[m]
      let s = 0
      for (let k = 0; k < pesos.length; k++) s += pesos[k] * (re[inicio + k] ** 2 + im[inicio + k] ** 2)
      datos[m * cuadros + t] = Math.log(s + 2 ** -24)
    }
  }
  const utiles = Math.max(1, cuadros - 1)
  for (let m = 0; m < BANDAS; m++) {
    const fila = datos.subarray(m * cuadros, (m + 1) * cuadros)
    let suma = 0
    for (let t = 0; t < utiles; t++) suma += fila[t]
    const media = suma / utiles
    let var2 = 0
    for (let t = 0; t < utiles; t++) var2 += (fila[t] - media) ** 2
    const desvio = Math.sqrt(var2 / Math.max(1, utiles - 1)) + 1e-5
    for (let t = 0; t < cuadros; t++) fila[t] = t < utiles ? (fila[t] - media) / desvio : 0
  }
  return { datos, cuadros, utiles }
}

const mayor = (v, desde, hasta) => {
  let k = desde
  for (let i = desde + 1; i < hasta; i++) if (v[i] > v[k]) k = i
  return k - desde
}

// «<pedacito> <número>» por renglón; el último es «nada que decir».
export const leerVocabulario = (texto) => texto.trim().split('\n').map((l) => l.slice(0, l.lastIndexOf(' ')))

export async function transcribirCon({ ort, codificador, decodificador, vocabulario }, muestras) {
  const { datos, cuadros, utiles } = dibujar(muestras)
  const c = await codificador.run({
    audio_signal: new ort.Tensor('float32', datos, [1, BANDAS, cuadros]),
    length: new ort.Tensor('int64', BigInt64Array.of(BigInt(utiles)), [1]),
  })
  const [, ancho, total] = c.outputs.dims
  const pasos = Number(c.encoded_lengths.data[0])
  const n = vocabulario.length
  const nada = n - 1
  const ceros = () => new ort.Tensor('float32', new Float32Array(1280), ESTADO)
  let [e1, e2, ultimo, t, seguidos] = [ceros(), ceros(), nada, 0, 0]
  const cuadro = new Float32Array(ancho)
  const dicho = []
  while (t < pasos) {
    for (let i = 0; i < ancho; i++) cuadro[i] = c.outputs.data[i * total + t]
    const o = await decodificador.run({
      encoder_outputs: new ort.Tensor('float32', cuadro, [1, ancho, 1]),
      targets: new ort.Tensor('int32', Int32Array.of(ultimo), [1, 1]),
      target_length: new ort.Tensor('int32', Int32Array.of(1), [1]),
      input_states_1: e1,
      input_states_2: e2,
    })
    const v = o.outputs.data
    const k = mayor(v, 0, n)
    const avance = mayor(v, n, v.length) // cuántos cuadros brincar
    if (k !== nada) {
      dicho.push(k)
      ultimo = k
      e1 = o.output_states_1
      e2 = o.output_states_2
      seguidos++
    }
    if (avance > 0) { t += avance; seguidos = 0 } else if (k === nada || seguidos >= MAX_POR_PASO) { t++; seguidos = 0 }
  }
  return dicho.map((i) => vocabulario[i]).filter((p) => !/^<.*>$/.test(p)).join('').replace(/▁/g, ' ').trim()
}
