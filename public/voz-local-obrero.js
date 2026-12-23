// Transcriptor en la propia computadora (1.35): Whisper corre aquí, en un hilo aparte y con un solo núcleo, gratis y
// sin mandar el audio a ningún lado. Lo maneja public/voz-local.js; el modelo, la librería y el motor los da el servidor
// (src/voz-local.js). Este archivo es el único que se sirve con permiso de WebAssembly.

let oyente = null

onmessage = async ({ data }) => {
  try {
    if (data.tipo === 'cargar') {
      const carpeta = `/api/voz-local/${data.motor}`
      const { env, pipeline } = await import(`${carpeta}/transformers.mjs`)
      env.allowRemoteModels = false
      env.allowLocalModels = true
      env.localModelPath = '/api/voz-local/'
      env.useWasmCache = false
      env.backends.onnx.wasm.numThreads = 1
      const motor = `${carpeta}/ort-wasm-simd-threaded`
      env.backends.onnx.wasm.wasmPaths = { mjs: `${motor}.mjs`, wasm: `${motor}.wasm` }
      oyente = await pipeline('automatic-speech-recognition', data.modelo, { device: 'wasm', dtype: 'q8' })
      postMessage({ tipo: 'listo' })
    } else if (data.tipo === 'audio') {
      const t0 = performance.now()
      const segundos = data.muestras.length / 16000
      // Nadie dice más de ~9 pedacitos de palabra por segundo: el tope corta las repeticiones que inventa el modelo.
      const r = await oyente(data.muestras, { language: 'spanish', task: 'transcribe', max_new_tokens: Math.min(150, 20 + Math.ceil(segundos * 9)) })
      postMessage({ tipo: 'texto', id: data.id, texto: String(r.text || '').trim(), ms: Math.round(performance.now() - t0) })
    }
  } catch (e) {
    postMessage({ tipo: 'error', id: data.id, error: String(e?.message || e).slice(0, 300) })
  }
}
