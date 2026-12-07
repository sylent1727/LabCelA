// Voz → texto. La pantalla graba el micrófono (WAV 16 kHz mono, ver public/voz.js) y lo manda aquí;
// el oyente (endpoint de transcripción de OpenRouter, Whisper turbo) lo pasa a texto. Leer en voz alta
// lo hace la computadora de cada persona (gratis), no pasa por aquí.
export const FORMATOS_VOZ = ['wav', 'mp3', 'ogg', 'webm', 'm4a', 'flac']
export const MAX_VOZ_BYTES = 12 * 1024 * 1024 // ≈ 6 minutos de WAV 16 kHz mono

export function crearVoz({ db, oyente, gastoHoy }) {
  return {
    async transcribir(usuario, buf, formato = 'wav') {
      if (!oyente) throw new Error('La voz no está disponible en este servidor.')
      if (!FORMATOS_VOZ.includes(formato)) throw new Error('Formato de audio no válido')
      if (!buf?.length) throw new Error('No se grabó nada.')
      if (buf.length > MAX_VOZ_BYTES) throw new Error('La grabación es muy larga (máx. unos 6 minutos).')
      const tope = usuario.tope_diario_usd
      if (tope > 0 && gastoHoy && gastoHoy(usuario.id) >= tope) throw new Error(`Llegaste a tu tope de hoy (${tope} USD).`)
      const no = oyente.motivoNo?.()
      if (no) throw new Error(`No puedo escucharte: ${no}.`)
      const r = await oyente.transcribir({ datos: buf.toString('base64'), formato })
      db.prepare(
        `INSERT INTO consumo (usuario_id, papel, modelo, entrada, salida, cache_lectura, cache_escritura, usd) VALUES (?, 'voz', ?, ?, 0, 0, 0, ?)`,
      ).run(usuario.id, r.modelo || '', Math.round(r.segundos || 0), r.usd || 0)
      return { texto: r.texto, segundos: r.segundos }
    },
  }
}
