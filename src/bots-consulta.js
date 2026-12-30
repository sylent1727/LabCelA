// Lo que la IA del Chat puede LEER de los bots (1.57): el mismo resumen que ve quien tiene la sección Bots. No cambia nada.
import { chatBots, chatsBots } from './bots-mejora.js'
import { datosPlatica } from './bots-platica.js'
import { resumenBots } from './bots-resumen.js'

export function leerBots(db, { pregunta = '', buscar = '', perfil = '', conGasto = false } = {}) {
  if (buscar || perfil) {
    const { chats } = chatsBots(db, { cuenta: perfil, buscar: String(buscar).slice(0, 100) })
    if (!chats.length) return `Ningún chat${buscar ? ` con «${buscar}»` : ''}${perfil ? ` en el perfil «${perfil}»` : ''}.`
    const lista = chats.slice(0, 25).map((c) => `- ${c.cuenta} · ${c.autor || 'sin nombre'} · ${c.ultimo}${c.vendido ? ' · vendido' : c.espera ? ' · espera respuesta' : c.interesado ? ' · interesada' : ''} · ${String(c.ultimo_texto).slice(0, 140)}`)
    const platicas = chats.slice(0, 3).map((c) => `PLÁTICA de ${c.autor || c.conv_id} con ${c.cuenta}:\n${chatBots(db, c.cuenta, c.conv_id).mensajes.slice(-15).map((m) => `[${m.ts}] ${m.direccion === 'in' ? m.autor || 'cliente' : 'nosotros'}: ${String(m.texto).slice(0, 300)}`).join('\n')}`)
    return [`${chats.length} chats${chats.length > 25 ? ' (los 25 más recientes)' : ''}:`, ...lista, '', ...platicas].join('\n')
  }
  const { gasto, ...resumen } = resumenBots(db)
  const { ajustes_de_todos, como_publican_los_mejores, ...perfiles } = datosPlatica(db, pregunta)
  return `Resumen de 7 días: ${JSON.stringify({ ...resumen, ...(conGasto && { gasto }) })}\n\nPerfiles: ${JSON.stringify(perfiles)}`
}
