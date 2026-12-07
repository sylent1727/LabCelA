// .zip mínimo sin compresión (método «store»), sin librerías: para los respaldos.
// Se abre con cualquier descompresor (Windows, Mac) y con leerZipStore() para restaurar.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const TABLA = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buf, c = 0xffffffff) {
  for (let i = 0; i < buf.length; i++) c = TABLA[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return c
}
function crcArchivo(ruta) {
  const fd = fs.openSync(ruta, 'r')
  const buf = Buffer.alloc(1 << 20)
  let c = 0xffffffff
  let n
  while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) c = crc32(buf.subarray(0, n), c)
  fs.closeSync(fd)
  return (c ^ 0xffffffff) >>> 0
}

// entradas: [{ nombre: 'carpeta/archivo.txt', ruta: '/ruta/en/disco' }]
export function escribirZipStore(destino, entradas) {
  const fd = fs.openSync(destino, 'w')
  let pos = 0
  const central = []
  const escribir = (b) => {
    fs.writeSync(fd, b)
    pos += b.length
  }
  for (const e of entradas) {
    const nombre = Buffer.from(e.nombre.replace(/\\/g, '/'), 'utf8')
    const tam = fs.statSync(e.ruta).size
    if (tam >= 0xffffffff) throw new Error(`${e.nombre} es demasiado grande para el respaldo`)
    const crc = crcArchivo(e.ruta)
    const inicio = pos
    const h = Buffer.alloc(30)
    h.writeUInt32LE(0x04034b50, 0)
    h.writeUInt16LE(20, 4)
    h.writeUInt16LE(0x0800, 6) // nombres en UTF-8
    h.writeUInt32LE(crc, 14)
    h.writeUInt32LE(tam, 18)
    h.writeUInt32LE(tam, 22)
    h.writeUInt16LE(nombre.length, 26)
    escribir(h)
    escribir(nombre)
    const lect = fs.openSync(e.ruta, 'r')
    const buf = Buffer.alloc(1 << 20)
    let n
    while ((n = fs.readSync(lect, buf, 0, buf.length, null)) > 0) escribir(buf.subarray(0, n))
    fs.closeSync(lect)
    const c = Buffer.alloc(46)
    c.writeUInt32LE(0x02014b50, 0)
    c.writeUInt16LE(20, 4)
    c.writeUInt16LE(20, 6)
    c.writeUInt16LE(0x0800, 8)
    c.writeUInt32LE(crc, 16)
    c.writeUInt32LE(tam, 20)
    c.writeUInt32LE(tam, 24)
    c.writeUInt16LE(nombre.length, 28)
    c.writeUInt32LE(inicio, 42)
    central.push(Buffer.concat([c, nombre]))
  }
  const inicioCentral = pos
  for (const c of central) escribir(c)
  const fin = Buffer.alloc(22)
  fin.writeUInt32LE(0x06054b50, 0)
  fin.writeUInt16LE(central.length, 8)
  fin.writeUInt16LE(central.length, 10)
  fin.writeUInt32LE(pos - inicioCentral, 12)
  fin.writeUInt32LE(inicioCentral, 16)
  fs.writeSync(fd, fin)
  fs.closeSync(fd)
}

// Extrae un zip «store» (como los que hace escribirZipStore) dentro de carpeta. No deja escapar rutas.
export function extraerZipStore(archivo, carpeta) {
  const buf = fs.readFileSync(archivo)
  let fin = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      fin = i
      break
    }
  }
  if (fin < 0) throw new Error('No es un respaldo .zip válido')
  const total = buf.readUInt16LE(fin + 10)
  let p = buf.readUInt32LE(fin + 16)
  const base = path.resolve(carpeta) + path.sep
  const nombres = []
  for (let n = 0; n < total; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Respaldo dañado')
    const metodo = buf.readUInt16LE(p + 10)
    const crc = buf.readUInt32LE(p + 16)
    const tam = buf.readUInt32LE(p + 20)
    const ln = buf.readUInt16LE(p + 28)
    const lx = buf.readUInt16LE(p + 30)
    const lc = buf.readUInt16LE(p + 32)
    const local = buf.readUInt32LE(p + 42)
    const nombre = buf.subarray(p + 46, p + 46 + ln).toString('utf8')
    p += 46 + ln + lx + lc
    if (metodo !== 0) throw new Error('Este respaldo no lo hizo LabCel IA (viene comprimido)')
    const destino = path.resolve(carpeta, nombre)
    if (!destino.startsWith(base)) throw new Error(`Ruta no permitida en el respaldo: ${nombre}`)
    const ini = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const datos = buf.subarray(ini, ini + tam)
    if (((crc32(datos) ^ 0xffffffff) >>> 0) !== crc) throw new Error(`Respaldo dañado (${nombre})`)
    fs.mkdirSync(path.dirname(destino), { recursive: true })
    fs.writeFileSync(destino, datos)
    nombres.push(nombre)
  }
  return nombres
}

// Lee un .zip cualquiera en memoria (sin compresión o «deflate», como los .docx/.xlsx/.pptx).
// Devuelve { nombres, leer(nombre) -> Buffer | null }. Tope por archivo para no reventar con zips bomba.
export function leerZip(buf, maxPorArchivo = 60 * 1024 * 1024) {
  let fin = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      fin = i
      break
    }
  }
  if (fin < 0) throw new Error('El archivo no es un .zip válido (¿está dañado?)')
  const total = buf.readUInt16LE(fin + 10)
  let p = buf.readUInt32LE(fin + 16)
  const entradas = new Map()
  for (let n = 0; n < total && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break
    const metodo = buf.readUInt16LE(p + 10)
    const comprimido = buf.readUInt32LE(p + 20)
    const ln = buf.readUInt16LE(p + 28)
    const lx = buf.readUInt16LE(p + 30)
    const lc = buf.readUInt16LE(p + 32)
    const local = buf.readUInt32LE(p + 42)
    entradas.set(buf.subarray(p + 46, p + 46 + ln).toString('utf8'), { metodo, comprimido, local })
    p += 46 + ln + lx + lc
  }
  return {
    nombres: [...entradas.keys()],
    leer(nombre) {
      const e = entradas.get(nombre)
      if (!e) return null
      const ini = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28)
      const datos = buf.subarray(ini, ini + e.comprimido)
      if (e.metodo === 0) return datos
      if (e.metodo === 8) return zlib.inflateRawSync(datos, { maxOutputLength: maxPorArchivo })
      throw new Error(`Compresión no soportada en ${nombre}`)
    },
  }
}
