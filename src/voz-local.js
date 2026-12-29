// Transcripción en la computadora de cada quien (1.35): el servidor solo baja una vez el modelo de voz (Whisper base,
// Apache-2.0), la librería (transformers.js, Apache-2.0) y el motor (onnxruntime-web, MIT) a `<datos>/voz-local` y se los
// da a las páginas con sesión. No van en el repo: pesan, y GitHub confunde un nombre de clase de la librería con una llave. El audio
// no sale de la computadora. Todo va fijo por versión y huella: si algo no coincide, no se usa.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { recortarVentana } from './onnx-ventana.js'

export const SEGUNDOS = 15 // ventana del modelo (de fábrica 30: el doble de memoria y procesador)
export const MODELO = `whisper-base-${SEGUNDOS}s`
export const MOTOR = 'motor-4.3.2'
const HF = 'https://huggingface.co/Xenova/whisper-base/resolve/64da57285918e20ea79ea5c88eed7197933abaa8/'
const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/'
const TRANSFORMERS = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/'
// La librería pide el motor con WebGPU por su nombre de npm; aquí usa el de procesador, que está en la misma carpeta.
const conMotorDeProcesador = (buf) => {
  const s = buf.toString('utf8')
  const r = s.replace('from"onnxruntime-web/webgpu"', 'from"./ort.wasm.min.mjs"').replace('from"onnxruntime-common"', 'from"./ort.wasm.min.mjs"')
  if (r.split('from"./ort.wasm.min.mjs"').length !== 3) throw new Error('la librería de voz no trae lo esperado')
  return Buffer.from(r)
}
const json = (cambio) => (buf) => Buffer.from(JSON.stringify(cambio(JSON.parse(buf.toString('utf8')))))

// ruta que pide la página → de dónde sale, su huella y (si aplica) lo que se le cambia después de revisarla
export const ARCHIVOS = {
  [`${MODELO}/config.json`]: { url: `${HF}config.json`, bytes: 2248, sha: 'd1d347fdb422e6347c2f843a90d375aa67ea3f4b3e20d2c3075f9a9f6243685b', cambio: json((c) => ({ ...c, max_source_positions: SEGUNDOS * 50 })) },
  [`${MODELO}/generation_config.json`]: { url: `${HF}generation_config.json`, bytes: 3776, sha: '3bba359e33fdd6dc1c10f71846a477d339b0242f462f70ea1dd73274caa38d05' },
  [`${MODELO}/preprocessor_config.json`]: { url: `${HF}preprocessor_config.json`, bytes: 339, sha: 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d', cambio: json((c) => ({ ...c, chunk_length: SEGUNDOS, n_samples: SEGUNDOS * 16000, nb_max_frames: SEGUNDOS * 100 })) },
  [`${MODELO}/tokenizer.json`]: { url: `${HF}tokenizer.json`, bytes: 2480466, sha: '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566' },
  [`${MODELO}/tokenizer_config.json`]: { url: `${HF}tokenizer_config.json`, bytes: 282683, sha: '2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce' },
  [`${MODELO}/onnx/encoder_model_quantized.onnx`]: { url: `${HF}onnx/encoder_model_quantized.onnx`, bytes: 23200850, sha: '3e345e977b55620a37c0c2b2af0644e019afdfad562dcf71eb929bb7274285f9', cambio: (buf) => recortarVentana(buf, SEGUNDOS * 50) },
  [`${MODELO}/onnx/decoder_model_merged_quantized.onnx`]: { url: `${HF}onnx/decoder_model_merged_quantized.onnx`, bytes: 53707539, sha: 'a6beb6baabb66f00b6a686d828c95ffca6146d51900cbad0266cad38f64cf861' },
  [`${MOTOR}/transformers.mjs`]: { url: `${TRANSFORMERS}transformers.web.min.js`, bytes: 456110, sha: 'ecaf2c7dce4bcbe882d1ec6e67c2f537720e0e47169e5f7e60f2c019fba91682', cambio: conMotorDeProcesador },
  [`${MOTOR}/ort.wasm.min.mjs`]: { url: `${ORT}ort.wasm.min.mjs`, bytes: 50195, sha: '1617c813ada08592706d29a9963ab6258864dce4299bd402d2196bd648b63bfe' },
  [`${MOTOR}/ort-wasm-simd-threaded.mjs`]: { url: `${ORT}ort-wasm-simd-threaded.mjs`, bytes: 24381, sha: 'c57ca56328877353a575e51bbca6f18450027d6c9bf2307a2cb2c41363b4de9f' },
  [`${MOTOR}/ort-wasm-simd-threaded.wasm`]: { url: `${ORT}ort-wasm-simd-threaded.wasm`, bytes: 14264838, sha: '06ba057753da3847e4c24f02d91ab133455b0817c69a44993a9a53a2146df9e3' },
}
const TIPOS = { '.json': 'application/json', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream' }
const REINTENTO_MS = 60 * 1000

// `sub`: carpeta donde quedan (el oído del servidor, src/oido.js, usa la suya).
export function crearVozLocal({ carpeta, archivos = ARCHIVOS, sub = 'voz-local', traer = fetch, ahora = () => Date.now() }) {
  const base = path.join(carpeta, sub)
  const total = Object.values(archivos).reduce((s, a) => s + a.bytes, 0)
  let bajando = null
  let llevamos = 0
  let falla = ''
  let fallaEn = 0
  const enDisco = (r) => path.join(base, ...r.split('/'))
  const faltan = () => Object.keys(archivos).filter((r) => !fs.existsSync(enDisco(r)))

  async function bajarUno(ruta) {
    const a = archivos[ruta]
    const r = await traer(a.url, { signal: AbortSignal.timeout(30 * 60 * 1000) })
    if (!r.ok) throw new Error(`no se pudo bajar ${path.basename(ruta)} (${r.status})`)
    // Directo a disco: hay archivos de más de 600 MB.
    const destino = enDisco(ruta)
    const tmp = `${destino}.tmp`
    fs.mkdirSync(path.dirname(destino), { recursive: true })
    const huella = crypto.createHash('sha256')
    const f = await fs.promises.open(tmp, 'w')
    try {
      let bytes = 0
      for await (const p of r.body) {
        bytes += p.length
        if (bytes > a.bytes) throw new Error(`${path.basename(ruta)} no pesa lo esperado`)
        llevamos += p.length
        huella.update(p)
        await f.writeFile(p)
      }
      if (huella.digest('hex') !== a.sha) throw new Error(`${path.basename(ruta)} no es el archivo esperado`)
      await f.close()
      if (a.cambio) fs.writeFileSync(tmp, a.cambio(fs.readFileSync(tmp)))
      fs.renameSync(tmp, destino)
    } catch (e) {
      await f.close().catch(() => {})
      fs.rmSync(tmp, { force: true })
      throw e
    }
  }

  // Baja lo que falte (una sola vez aunque lo pidan varias personas).
  function preparar() {
    const lista = faltan()
    if (!lista.length || bajando || (falla && ahora() - fallaEn < REINTENTO_MS)) return bajando
    falla = ''
    llevamos = Object.entries(archivos).filter(([r]) => !lista.includes(r)).reduce((s, [, a]) => s + a.bytes, 0)
    bajando = (async () => {
      try {
        for (const r of lista) await bajarUno(r)
      } catch (e) {
        falla = String(e.message || e).slice(0, 200)
        fallaEn = ahora()
      } finally {
        bajando = null
      }
    })()
    return bajando
  }

  return {
    preparar,
    estado() {
      const listo = !faltan().length
      if (!listo) preparar()
      return { listo, por: listo ? 100 : Math.min(99, Math.floor((llevamos / total) * 100)), error: listo ? '' : falla, modelo: MODELO, motor: MOTOR }
    },
    // Solo lo de la lista: nunca una ruta armada con lo que pide la página.
    archivo(ruta) {
      if (!Object.hasOwn(archivos, ruta) || !fs.existsSync(enDisco(ruta))) return null
      return { ruta: enDisco(ruta), bytes: fs.statSync(enDisco(ruta)).size, tipo: TIPOS[path.extname(ruta)] }
    },
  }
}
