// Sincronizar solo: sube a sus paquetes las sesiones de Claude Code nuevas o que cambiaron (en esta computadora).
// Corre en la app de escritorio (window.labcel); la página solo hace de puente con el servidor.
//   escritorio.pendientesClaude() → [{ clave, paquete, doc | null }]   (máx. 20 por vuelta, llaves ya tapadas)
//   api('POST', '/api/admin/paquetes/<id>/importar', { documentos })
//   escritorio.marcarSincroClaude({ claves, resultado })
export const CADA_MS = 15 * 60e3

export async function sincronizarClaude({ escritorio, api, maxVueltas = 25 }) {
  let subidas = 0
  const fallas = new Map() // paquete → mensaje
  for (let vuelta = 0; vuelta < maxVueltas; vuelta++) {
    const pendientes = (await escritorio.pendientesClaude()).filter((p) => !fallas.has(p.paquete))
    if (!pendientes.length) break
    const listas = []
    const porPaquete = new Map()
    for (const p of pendientes) {
      if (!p.doc) listas.push(p.clave) // vacía (solo herramientas): no hay nada que subir
      else porPaquete.set(p.paquete, [...(porPaquete.get(p.paquete) || []), p])
    }
    for (const [paquete, items] of porPaquete) {
      try {
        await api('POST', `/api/admin/paquetes/${paquete}/importar`, { documentos: items.map((i) => i.doc) })
        subidas += items.length
        listas.push(...items.map((i) => i.clave))
      } catch (e) {
        fallas.set(paquete, e.message)
      }
    }
    if (!listas.length) break // todo lo que quedaba falló: se reintenta la próxima vez
    await escritorio.marcarSincroClaude({ claves: listas, resultado: '' })
  }
  const hora = new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })
  const resultado = fallas.size
    ? `${hora}: ${subidas} subidas; no se pudo con ${fallas.size} paquete(s): ${[...fallas.values()][0]}`
    : `${hora}: ${subidas ? `${subidas} sesión(es) subidas` : 'nada nuevo'}`
  await escritorio.marcarSincroClaude({ claves: [], resultado })
  return { subidas, fallas: fallas.size, resultado }
}
