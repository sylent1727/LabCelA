// Lectura de tickets desde una carpeta local configurable. Todas las rutas se
// resuelven dentro de esa carpeta y esta API no ofrece operaciones de escritura.
import fs from 'node:fs'
import path from 'node:path'
import { MAX_BYTES } from './archivos.js'

function rutaDentro(base, relativa = '.') {
  const raiz = path.resolve(base)
  const ruta = path.resolve(raiz, relativa || '.')
  if (ruta !== raiz && !ruta.startsWith(raiz + path.sep)) throw new Error('Ruta fuera de la carpeta de tickets.')
  return { raiz, ruta }
}

function realDentro(raiz, ruta) {
  const realRaiz = fs.realpathSync(raiz)
  const realRuta = fs.realpathSync(ruta)
  if (realRuta !== realRaiz && !realRuta.startsWith(realRaiz + path.sep)) throw new Error('El ticket apunta fuera de la carpeta configurada.')
  return realRuta
}

export function listarTickets(carpeta, relativa = '.') {
  const { raiz, ruta } = rutaDentro(carpeta, relativa)
  if (!fs.existsSync(ruta)) return []
  const realDir = realDentro(raiz, ruta)
  if (!fs.statSync(realDir).isDirectory()) throw new Error('La ruta de tickets no es una carpeta.')
  // Se recorre la carpeta REAL; las rutas se cuentan desde la raíz real (en Mac /var es /private/var y, sin esto,
  // salían como «../../private/var/…»).
  const realRaiz = fs.realpathSync(raiz)
  const salida = []
  const visitar = (dir, nivel) => {
    for (const entrada of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const archivo = path.join(dir, entrada.name)
      if (entrada.isDirectory()) {
        if (nivel < 3) visitar(archivo, nivel + 1)
      } else if (entrada.isFile() || entrada.isSymbolicLink()) {
        try {
          const real = realDentro(raiz, archivo)
          // Siempre con «/» (en Windows path.relative usa «\»), igual en Mac, Windows y Linux.
          if (fs.statSync(real).isFile()) salida.push(path.relative(realRaiz, archivo).split(path.sep).join('/'))
        } catch {}
      }
      if (salida.length >= 500) return
    }
  }
  visitar(realDir, 0)
  return salida.slice(0, 500)
}

export async function leerTicket(carpeta, relativa, lector, usuario) {
  const { raiz, ruta } = rutaDentro(carpeta, relativa)
  const archivo = realDentro(raiz, ruta)
  if (!fs.statSync(archivo).isFile()) throw new Error('El ticket indicado no es un archivo.')
  const stat = fs.statSync(archivo)
  if (stat.size > MAX_BYTES) throw new Error('El ticket supera el límite de 25 MB.')
  const datos = fs.readFileSync(archivo)
  if (lector) return (await lector.leer(usuario, path.basename(archivo), datos)).texto
  return datos.toString('utf8')
}
