// A cuál mensaje se refiere una cita (1.54.1): WhatsApp solo enseña quién lo dijo y el principio. Lo usan la pantalla y el servidor.
const plano = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[*_~\s…]+/g, ' ').replace(/\.\.\.$/, '').trim().toLowerCase()
const MEDIOS = [[/^(foto|imagen|photo|image)$/, ['foto']], [/^(sticker)$/, ['sticker']], [/^(video|gif)\b/, ['video']], [/^(audio|mensaje de voz|voice message)\b/, ['audio']], [/^(documento|archivo|document)$/, ['archivo']], [/^$/, ['foto', 'sticker', 'video', 'audio', 'archivo']]]

// antes = los mensajes que van antes del que contesta, en orden. Regresa el más cercano que cuadra, o undefined.
export function buscarCitado(antes, cita) {
  if (!cita) return undefined
  // En una tanda, WhatsApp pone el nombre solo en el primero.
  let autor = ''
  const de = antes.map((m) => (autor = m.mio ? '' : m.autor || autor))
  const suyo = (m, i) => (/^(tú|tu|you)$/i.test(cita.autor?.trim() || '') ? !!m.mio : !m.mio && plano(de[i]) === plano(cita.autor))
  const t = plano(cita.texto).slice(0, 80)
  const dice = (m) => t && (plano(m.texto).startsWith(t) || plano(m.archivo).startsWith(t))
  const tipos = MEDIOS.find(([rx]) => rx.test(plano(cita.texto).replace(/\s*\d+:\d\d$/, '')))?.[1] || []
  return antes.findLast((m, i) => dice(m) && suyo(m, i)) || antes.findLast(dice) || antes.findLast((m, i) => tipos.includes(m.tipo) && suyo(m, i))
}
