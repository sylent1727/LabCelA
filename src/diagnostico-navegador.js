// Medición del panel del navegador (1.32.18, solo admin/dev): para saber POR QUÉ a veces va lento antes de cambiar
// nada. Separa tres causas posibles:
// - el navegador del servidor tarda en hacer los clics (Chrome lento),
// - las imágenes se pierden porque la conexión no alcanza a mandarlas (la red de quien mira),
// - el servidor está cargado (procesador o memoria).
// Todo en memoria, por persona, de los últimos VENTANA_MS. Nada se guarda en la base.
import os from 'node:os'

export const VENTANA_MS = 10_000
export const ORDENES_MS = 60_000 // los clics son pocos: se cuentan los del último minuto

export function crearDiagnostico({ ahora = () => Date.now(), sistema = datosSistema } = {}) {
  const porUsuario = new Map()
  const de = (uid) => {
    if (!porUsuario.has(uid)) porUsuario.set(uid, { cuadros: [], esperas: [], ordenes: [] })
    return porUsuario.get(uid)
  }
  const recortar = (lista) => {
    const desde = ahora() - VENTANA_MS
    while (lista.length && lista[0].t < desde) lista.shift()
  }
  return {
    // Chrome mandó una imagen; enviada = salió a la red (si no, se reemplazó por la siguiente porque la red iba atrás).
    cuadro(uid, bytes, enviada) {
      const d = de(uid)
      d.cuadros.push({ t: ahora(), bytes, enviada })
      recortar(d.cuadros)
    },
    // Tiempo que la red tardó en aceptar más datos (la conexión de quien mira no da para más).
    espera(uid, ms) {
      const d = de(uid)
      d.esperas.push({ t: ahora(), ms })
      recortar(d.esperas)
    },
    // Cuánto tardó el servidor en hacer un clic o escribir (ir a una dirección no: espera a que cargue la página).
    orden(uid, nombre, ms) {
      const d = de(uid)
      d.ordenes.push({ t: ahora(), nombre, ms })
      if (d.ordenes.length > 20) d.ordenes.shift()
      while (d.ordenes.length && d.ordenes[0].t < ahora() - ORDENES_MS) d.ordenes.shift()
    },
    datos(uid) {
      const d = de(uid)
      recortar(d.cuadros)
      recortar(d.esperas)
      const seg = VENTANA_MS / 1000
      const enviadas = d.cuadros.filter((c) => c.enviada)
      const video = {
        imagenesPorSegundo: round1(d.cuadros.length / seg),
        enviadasPorSegundo: round1(enviadas.length / seg),
        perdidas: d.cuadros.length ? Math.round((100 * (d.cuadros.length - enviadas.length)) / d.cuadros.length) : 0,
        kbPorSegundo: Math.round(enviadas.reduce((s, c) => s + c.bytes, 0) / 1024 / seg),
        esperaRedMs: Math.round(d.esperas.reduce((s, e) => s + e.ms, 0) / seg),
      }
      const ms = d.ordenes.filter((o) => o.t >= ahora() - ORDENES_MS).map((o) => o.ms)
      const ordenes = { cuantas: ms.length, promedioMs: ms.length ? Math.round(ms.reduce((s, x) => s + x, 0) / ms.length) : null, maximoMs: ms.length ? Math.max(...ms) : null }
      const servidor = sistema()
      return { video, ordenes, servidor, causa: causaProbable({ video, ordenes, servidor }) }
    },
  }
}

export function datosSistema() {
  const nucleos = os.cpus().length || 1
  return {
    nucleos,
    carga: round1(os.loadavg()[0]), // Windows siempre da 0
    memoriaLibreMB: Math.round(os.freemem() / 1048576),
    memoriaTotalMB: Math.round(os.totalmem() / 1048576),
    procesoMB: Math.round(process.memoryUsage().rss / 1048576),
    // En Mac la memoria «libre» no cuenta la que está en caché (siempre parece casi llena): no sirve para avisar.
    memoriaFiable: process.platform !== 'darwin',
  }
}

// Una frase en español sencillo con la causa más probable, o que va bien.
export function causaProbable({ video, ordenes, servidor }) {
  const cargado = servidor.carga > servidor.nucleos * 1.5
  const sinMemoria = servidor.memoriaFiable !== false && servidor.memoriaTotalMB > 0 && servidor.memoriaLibreMB / servidor.memoriaTotalMB < 0.08
  if (cargado || sinMemoria) return `El servidor está ${cargado ? 'muy ocupado' : 'casi sin memoria'}: es lo que lo hace lento.`
  if (video.perdidas >= 30 || video.esperaRedMs >= 300) return 'La conexión de esta computadora no alcanza: se pierden imágenes en el camino.'
  if (ordenes.promedioMs !== null && ordenes.promedioMs >= 1500) return 'El navegador del servidor tarda en hacer los clics y lo que se escribe.'
  return 'Va bien.'
}

const round1 = (n) => Math.round(n * 10) / 10
