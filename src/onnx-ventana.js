// Recorta la ventana de Whisper (1.35): el codificador siempre procesa 30 s de audio (1500 posiciones) aunque la frase
// dure 4 s. Quedándose con las primeras posiciones (lo mismo que `audio_ctx` de whisper.cpp) usa mucha menos memoria
// y procesador. Un archivo ONNX es protobuf: ModelProto.graph (7) → GraphProto.initializer (5) → TensorProto
// (dims = 1, data_type = 2, raw_data = 9). Solo se toca el tensor de posiciones [1500, ancho].
const FLOTANTE = 1

function varint(buf, pos) {
  let n = 0
  let mult = 1
  for (;;) {
    const b = buf[pos++]
    if (b === undefined) throw new Error('El archivo del modelo está incompleto')
    n += (b & 0x7f) * mult
    if (b < 0x80) return [n, pos]
    mult *= 128
  }
}

function escribirVarint(n) {
  const r = []
  do { const b = n % 128; n = Math.floor(n / 128); r.push(n ? b | 0x80 : b) } while (n)
  return Buffer.from(r)
}

// Campos de un mensaje: [{ campo, tipo, inicio, fin (del campo completo), datos, valor }]
function campos(buf) {
  const r = []
  let pos = 0
  while (pos < buf.length) {
    const inicio = pos
    let etiqueta
    ;[etiqueta, pos] = varint(buf, pos)
    const tipo = etiqueta & 7
    const c = { campo: Math.floor(etiqueta / 8), tipo, inicio }
    if (tipo === 0) [c.valor, pos] = varint(buf, pos)
    else if (tipo === 1) pos += 8
    else if (tipo === 5) pos += 4
    else if (tipo === 2) {
      let largo
      ;[largo, pos] = varint(buf, pos)
      c.datos = buf.subarray(pos, pos + largo)
      if (c.datos.length !== largo) throw new Error('El archivo del modelo está incompleto')
      pos += largo
    } else throw new Error('El archivo del modelo no se entiende')
    c.fin = pos
    r.push(c)
  }
  return r
}

const conLargo = (campo, datos) => [escribirVarint(campo * 8 + 2), escribirVarint(datos.length), datos]

export function recortarVentana(onnx, posiciones, total = 1500) {
  let cambiados = 0
  const partes = []
  for (const g of campos(onnx)) {
    if (g.campo !== 7) { partes.push(onnx.subarray(g.inicio, g.fin)); continue }
    const grafo = []
    for (const c of campos(g.datos)) {
      if (c.campo === 13) continue // tamaños intermedios anotados: el motor los vuelve a calcular
      if (c.campo === 12) { grafo.push(...conLargo(12, sinTamano(c.datos))); continue }
      const t = c.campo === 5 ? campos(c.datos) : null
      const dims = t?.filter((x) => x.campo === 1).flatMap((x) => (x.tipo === 0 ? [x.valor] : campos0(x.datos)))
      const crudo = t?.find((x) => x.campo === 9)
      const esPosiciones = dims?.length === 2 && dims[0] === total && t.find((x) => x.campo === 2)?.valor === FLOTANTE && crudo?.datos.length === total * dims[1] * 4
      if (!esPosiciones) { grafo.push(g.datos.subarray(c.inicio, c.fin)); continue }
      cambiados++
      const tensor = [escribirVarint(8), escribirVarint(posiciones), escribirVarint(8), escribirVarint(dims[1])]
      for (const x of t) if (x.campo !== 1 && x.campo !== 9) tensor.push(c.datos.subarray(x.inicio, x.fin))
      tensor.push(...conLargo(9, crudo.datos.subarray(0, posiciones * dims[1] * 4)))
      grafo.push(...conLargo(5, Buffer.concat(tensor)))
    }
    partes.push(...conLargo(7, Buffer.concat(grafo)))
  }
  if (cambiados !== 1) throw new Error(`El modelo no trae las posiciones esperadas (${cambiados})`)
  return Buffer.concat(partes)
}

// ValueInfoProto (salidas del grafo) sin el tamaño declarado: type (2) → tensor_type (1) → shape (2).
function sinTamano(salida) {
  const rehacer = (buf, ruta) => Buffer.concat(campos(buf).flatMap((c) => {
    if (c.campo !== ruta[0]) return [buf.subarray(c.inicio, c.fin)]
    return ruta.length === 1 ? [] : conLargo(c.campo, rehacer(c.datos, ruta.slice(1)))
  }))
  return rehacer(salida, [2, 1, 2])
}

function campos0(datos) {
  const r = []
  for (let p = 0; p < datos.length;) { let n; [n, p] = varint(datos, p); r.push(n) }
  return r
}
