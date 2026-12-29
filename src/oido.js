// El oído del servidor (1.48): pasa a texto lo que se dice en las llamadas con Parakeet (src/parakeet.js) en un proceso
// aparte (src/oido-obrero.js). Falla ~7 de cada 100 palabras; Whisper base en la computadora, ~26. Cuida al servidor:
//  - un solo núcleo, con la prioridad más baja, y una frase a la vez;
//  - si se junta más voz de la que alcanza, dice «ocupado» y esa frase la hace la computadora de quien habló;
//  - sin voz un rato se cierra y suelta la memoria (~2 GB). El audio nunca se escribe a disco.
// El modelo (~660 MB) se baja una vez a `<datos>/oido`, la primera vez que alguien enciende la transcripción.
import { fork } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ARCHIVOS as DE_VOZ_LOCAL, MOTOR, crearVozLocal } from './voz-local.js'

const PARAKEET = 'https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/14bad591109f9512ad41f964d38c55b3c5d4a67e/'
const MODELO = 'parakeet-0.6b-v3'
export const ARCHIVOS = {
  ...Object.fromEntries(Object.entries(DE_VOZ_LOCAL).filter(([r]) => r.startsWith(`${MOTOR}/ort`))),
  [`${MODELO}/vocab.txt`]: { url: `${PARAKEET}vocab.txt`, bytes: 93939, sha: 'd58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d' },
  [`${MODELO}/decoder_joint-model.int8.onnx`]: { url: `${PARAKEET}decoder_joint-model.int8.onnx`, bytes: 23543873, sha: '4a4a463225c6fb65618ce2d26b4a38e825a372a170b7dcbc1cd23a3e6d6dc5b0' },
  [`${MODELO}/encoder-model.int8.onnx`]: { url: `${PARAKEET}encoder-model.int8.onnx`, bytes: 636386400, sha: '9aae7296cc0207f48dab8f983a8a359ec21cf7bdc224d0e70af1a817681cc441' },
}
const OCIO_MS = 3 * 60 * 1000
const MAX_ESPERA_S = 30 // segundos de voz formados
const MAX_FRASE_S = 30
const TOPE_MS = 90 * 1000
const DESCANSO_MS = 10 * 60 * 1000

// En la app instalada de cada quien no: es para el servidor, y solo si le sobra máquina.
export const puedeOir = ({ electron = process.versions.electron, nucleos = os.cpus().length, memoria = os.totalmem() } = {}) => !electron && nucleos >= 6 && memoria >= 15e9

export function crearOido({
  carpeta,
  archivos = crearVozLocal({ carpeta, archivos: ARCHIVOS, sub: 'oido' }),
  crearObrero = () => {
    const base = path.join(carpeta, 'oido')
    const h = fork(fileURLToPath(new URL('./oido-obrero.js', import.meta.url)), [path.join(base, MOTOR), path.join(base, MODELO)], { serialization: 'advanced', execArgv: [], env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot || '' }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
    try { os.setPriority(h.pid, os.constants.priority.PRIORITY_LOW) } catch {}
    return h
  },
  ahora = () => Date.now(),
  ocioMs = OCIO_MS,
  topeMs = TOPE_MS,
}) {
  let obrero = null
  let listo = false
  let enCurso = null
  let reloj = null
  let descansa = 0
  let n = 0
  const cola = []
  const pendiente = () => cola.reduce((s, p) => s + p.segundos, enCurso?.segundos || 0)

  function cerrar(motivo = '') {
    clearTimeout(reloj)
    const o = obrero
    obrero = null
    listo = false
    const quedan = [enCurso, ...cola.splice(0)].filter(Boolean)
    enCurso = null
    if (motivo) descansa = ahora() + DESCANSO_MS
    o?.kill()
    for (const p of quedan) p.mal(new Error(motivo || 'se cerró la transcripción'))
  }

  function abrir() {
    if (obrero) return
    const o = crearObrero()
    obrero = o
    const fallo = (motivo) => { if (obrero === o) cerrar(motivo) }
    o.on('error', (e) => fallo(e.message))
    o.on('exit', () => fallo('se cerró el transcriptor del servidor'))
    o.on('message', (m) => {
      if (obrero !== o) return
      if (m.listo) { listo = true; return seguir() }
      if (!enCurso || m.id !== enCurso.id) return m.error ? fallo(m.error) : undefined
      const p = enCurso
      enCurso = null
      if (m.error) p.mal(new Error(m.error))
      else p.ok(m.texto)
      seguir()
    })
    clearTimeout(reloj)
    reloj = setTimeout(() => fallo('el transcriptor del servidor no abrió'), topeMs)
    reloj.unref?.()
  }

  function seguir() {
    if (!listo || enCurso) return
    clearTimeout(reloj)
    enCurso = cola.shift() || null
    reloj = enCurso ? setTimeout(() => cerrar('el transcriptor del servidor se tardó de más'), topeMs) : setTimeout(() => cerrar(), ocioMs)
    reloj.unref?.()
    if (enCurso) obrero.send({ id: enCurso.id, muestras: enCurso.muestras })
  }

  return {
    // Baja el modelo si falta y deja abierto el proceso: se llama al encender la transcripción.
    preparar() {
      if (ahora() < descansa) return false
      if (!archivos.estado().listo) return false
      abrir()
      return true
    },
    estado: () => ({ ...archivos.estado(), abierto: !!obrero, espera_s: Math.round(pendiente()), descansa: ahora() < descansa }),
    // Muestras a 16 kHz → texto. Lanza un error con `.ocupado` si no puede ahora (que lo haga la computadora).
    async oir(muestras) {
      const segundos = muestras.length / 16000
      const no = (m) => Object.assign(new Error(m), { ocupado: true })
      if (segundos > MAX_FRASE_S) throw no('la grabación es muy larga')
      if (ahora() < descansa) throw no('el transcriptor del servidor está descansando')
      if (!archivos.estado().listo) throw no('el servidor está bajando el modelo de voz')
      if (pendiente() + segundos > MAX_ESPERA_S) throw no('el servidor tiene mucha voz formada')
      return new Promise((ok, mal) => {
        cola.push({ id: ++n, muestras, segundos, ok, mal: (e) => mal(Object.assign(e, { ocupado: true })) })
        abrir()
        seguir()
      })
    },
    cerrar: () => cerrar(),
  }
}
