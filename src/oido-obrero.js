// Proceso aparte que pasa la voz a texto en el servidor (1.48). Lo abre y lo cierra src/oido.js: un solo núcleo, y al
// cerrarse suelta toda la memoria. No toca la base ni la red: recibe muestras y contesta texto.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { leerVocabulario, transcribirCon } from './parakeet.js'

const [motor, modelo] = process.argv.slice(2)
let partes = null

async function abrir() {
  const ort = await import(pathToFileURL(path.join(motor, 'ort.wasm.min.mjs')).href)
  ort.env.wasm.numThreads = 1
  const sesion = (archivo) => ort.InferenceSession.create(fs.readFileSync(path.join(modelo, archivo)), { executionProviders: ['wasm'] })
  const codificador = await sesion('encoder-model.int8.onnx')
  const decodificador = await sesion('decoder_joint-model.int8.onnx')
  partes = { ort, codificador, decodificador, vocabulario: leerVocabulario(fs.readFileSync(path.join(modelo, 'vocab.txt'), 'utf8')) }
}

process.on('message', async ({ id, muestras }) => {
  try {
    process.send({ id, texto: await transcribirCon(partes, muestras) })
  } catch (e) {
    process.send({ id, error: String(e?.message || e).slice(0, 300) })
  }
})
process.on('disconnect', () => process.exit(0)) // si LabCel se cierra, este también

abrir().then(() => process.send({ listo: true }), (e) => {
  process.send({ error: String(e?.message || e).slice(0, 300) }, () => process.exit(1))
})
