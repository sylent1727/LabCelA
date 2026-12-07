// Respuesta en vivo: algunas llamadas devuelven JSON (el triaje en modo ahorro, el plan de la cabeza) y lo que la
// persona debe ver es solo el campo "respuesta". Esto lo va sacando mientras llega, sin esperar al JSON completo.
//
//   const alimentar = campoEnVivo('respuesta', (texto) => …)
//   alimentar('{"ruta":"directa","respuesta":"Ho')   → manda «Ho»
//   alimentar('la\\nque tal"}')                       → manda «la\nque tal» y termina
//   alimentar(null)                                   → empieza de nuevo (y avisa con alTexto(null))
export function campoEnVivo(campo, alTexto) {
  const inicioCampo = new RegExp(`"${campo}"\\s*:\\s*"`)
  let buf, pos, dentro, terminado, escape, unicode
  const reiniciar = () => {
    buf = ''
    pos = 0
    dentro = false
    terminado = false
    escape = false
    unicode = false
  }
  reiniciar()
  const ESCAPES = { n: '\n', t: '\t', r: '', b: '', f: '', '"': '"', '\\': '\\', '/': '/' }

  return (delta) => {
    if (delta === null) {
      reiniciar()
      alTexto(null)
      return
    }
    if (terminado || !delta) return
    buf += delta
    if (!dentro) {
      const m = inicioCampo.exec(buf)
      if (!m) return
      dentro = true
      pos = m.index + m[0].length
    }
    let salida = ''
    while (pos < buf.length) {
      if (unicode) {
        if (buf.length - pos < 4) break // falta parte del \uXXXX: espera el siguiente trozo
        salida += String.fromCharCode(parseInt(buf.slice(pos, pos + 4), 16) || 0x20)
        pos += 4
        unicode = false
        continue
      }
      const ch = buf[pos]
      if (escape) {
        escape = false
        pos++
        if (ch === 'u') unicode = true
        else salida += ESCAPES[ch] ?? ch
        continue
      }
      if (ch === '\\') {
        escape = true
        pos++
        continue
      }
      if (ch === '"') {
        terminado = true
        break
      }
      salida += ch
      pos++
    }
    if (salida) alTexto(salida)
  }
}
