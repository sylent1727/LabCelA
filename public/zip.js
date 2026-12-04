// Lector mínimo de .zip en el navegador (sin librerías): para abrir la exportación de claude.ai
// directamente, sin descomprimirla a mano. Usa DecompressionStream('deflate-raw').
export async function leerZip(archivo) {
  const buf = new Uint8Array(await archivo.arrayBuffer())
  const dv = new DataView(buf.buffer)
  let fin = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      fin = i
      break
    }
  }
  if (fin < 0) throw new Error('No parece un archivo .zip válido')
  const total = dv.getUint16(fin + 10, true)
  let p = dv.getUint32(fin + 16, true)
  const entradas = []
  for (let n = 0; n < total; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break
    const metodo = dv.getUint16(p + 10, true)
    const comprimido = dv.getUint32(p + 20, true)
    const largoNombre = dv.getUint16(p + 28, true)
    const largoExtra = dv.getUint16(p + 30, true)
    const largoComent = dv.getUint16(p + 32, true)
    const local = dv.getUint32(p + 42, true)
    const nombre = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + largoNombre))
    entradas.push({ nombre, metodo, comprimido, local })
    p += 46 + largoNombre + largoExtra + largoComent
  }
  return {
    nombres: entradas.map((e) => e.nombre),
    async texto(nombre) {
      const e = entradas.find((x) => x.nombre === nombre || x.nombre.endsWith('/' + nombre))
      if (!e) return null
      const inicio = e.local + 30 + dv.getUint16(e.local + 26, true) + dv.getUint16(e.local + 28, true)
      const datos = buf.subarray(inicio, inicio + e.comprimido)
      if (e.metodo === 0) return new TextDecoder().decode(datos)
      if (e.metodo !== 8) throw new Error(`Compresión no soportada (${e.metodo})`)
      const flujo = new Blob([datos]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
      return new Response(flujo).text()
    },
  }
}

// Convierte el conversations.json de claude.ai en documentos {origen, titulo, fecha, mensajes, texto}.
export function chatsDeClaudeAi(json) {
  const datos = JSON.parse(json)
  return (Array.isArray(datos) ? datos : [datos])
    .map((c) => {
      const lineas = (c.chat_messages || [])
        .map((m) => {
          const t = (m.content || []).filter((b) => b && b.type === 'text').map((b) => b.text).join('\n') || m.text || ''
          return t.trim() ? `${m.sender === 'human' ? 'Usuario' : 'Claude'}: ${t.trim()}` : ''
        })
        .filter(Boolean)
      return {
        origen: `claude.ai/${c.uuid || c.name}`,
        titulo: c.name || 'Chat sin título',
        fecha: c.updated_at || c.created_at || '',
        mensajes: lineas.length,
        texto: lineas.join('\n\n'),
      }
    })
    .filter((c) => c.mensajes > 0)
    .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)))
}
