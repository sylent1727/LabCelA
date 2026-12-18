// Huella de la app de escritorio (1.32.15): un resumen (sha256) de lo que SOLO cambia con una app nueva: escritorio/,
// agente-pc/, build/ y las dependencias. La pantalla, el chat y la IA (src/, public/) vienen del servidor del equipo, así
// que una versión que solo cambia eso no necesita que todos bajen el instalador (~130 MB).
//
// - Al construir el instalador (GitHub Actions): `node escritorio/huella.cjs` escribe escritorio/huella-app.json, que
//   va dentro de la app.
// - El servidor calcula la misma huella con su copia del repo y la manda en /api/actualizaciones/info (solo si él ya
//   está en esa versión).
// - La app compara: si es igual, no se actualiza. Ante cualquier duda (sin huella, otra versión) se actualiza como antes.
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const CARPETAS = ['escritorio', 'agente-pc', 'build']
const FUERA = new Set(['huella-app.json'])

function archivosDe(raiz, carpeta) {
  const dir = path.join(raiz, carpeta)
  if (!fs.existsSync(dir)) return []
  const lista = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = `${carpeta}/${e.name}`
    if (e.isDirectory()) lista.push(...archivosDe(raiz, rel))
    else if (e.isFile() && !FUERA.has(e.name) && !e.name.endsWith('.map')) lista.push(rel)
  }
  return lista
}

// package.json y package-lock.json sin su número de versión (cambia en cada versión aunque la app no cambie).
function sinVersion(texto, esLock) {
  const j = JSON.parse(texto)
  delete j.version
  if (esLock && j.packages?.['']) delete j.packages[''].version
  return JSON.stringify(j)
}

function calcularHuella(raiz) {
  const h = crypto.createHash('sha256')
  const archivos = CARPETAS.flatMap((c) => archivosDe(raiz, c)).sort()
  for (const rel of archivos) {
    // Saltos de línea iguales en Windows (el checkout de GitHub los cambia a CRLF) y en el servidor (LF).
    const datos = fs.readFileSync(path.join(raiz, rel)).toString('latin1').replace(/\r\n/g, '\n')
    h.update(`${rel}\0${datos}\0`)
  }
  for (const f of ['package.json', 'package-lock.json']) {
    const ruta = path.join(raiz, f)
    h.update(`${f}\0${fs.existsSync(ruta) ? sinVersion(fs.readFileSync(ruta, 'utf8'), f === 'package-lock.json') : ''}\0`)
  }
  return h.digest('hex').slice(0, 32)
}

// La huella con la que se construyó esta app (null si no la trae: app vieja o sin instalar).
function huellaPropia(carpeta = __dirname) {
  try {
    return JSON.parse(fs.readFileSync(path.join(carpeta, 'huella-app.json'), 'utf8')).huella || null
  } catch {
    return null
  }
}

// ¿La versión nueva trae algo para la app? Solo se salta si el servidor dice la misma huella de esta app.
const necesitaApp = (info, propia) => !(info && info.huellaApp && propia && info.huellaApp === propia)

if (require.main === module) {
  const raiz = path.join(__dirname, '..')
  const huella = calcularHuella(raiz)
  const version = JSON.parse(fs.readFileSync(path.join(raiz, 'package.json'), 'utf8')).version
  fs.writeFileSync(path.join(__dirname, 'huella-app.json'), JSON.stringify({ version, huella }) + '\n')
  console.log(`huella de la app ${version}: ${huella}`)
}

module.exports = { calcularHuella, huellaPropia, necesitaApp, CARPETAS }
