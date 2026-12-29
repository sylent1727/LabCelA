// Que una llamada aguante que el servidor se reinicie (1.50). El video y la voz van directo entre las computadoras (o por
// el relevo), no por LabCel: si el servidor se va unos segundos, no hay por qué colgar. Cada página se identifica con una
// marca al azar («vez»); al reconectarse, quien trae la misma marca es la misma página y su conexión se conserva.
// Lo usan la llamada (llamadas.js) y la página de invitados (unirse.js).
export const nuevaVez = () => [...crypto.getRandomValues(new Uint8Array(12))].map((x) => x.toString(16).padStart(2, '0')).join('')

const viva = (p) => ['connected', 'disconnected'].includes(p?.pc.connectionState)

// pares(): Map(id → { pc, vez, … }) · crear(persona, llamo): conexión nueva · quitar(id) · lugares(lista): audio combinado.
export function crearAguante({ pares, crear, quitar, lugares, esperaMs = 30000, ofertaMs = 5000 }) {
  const esperando = new Map() // id → temporizador: su conexión sigue viva, falta que vuelva a entrar al servidor
  const relojes = new Set()
  let guardados = null // lugares que llegaron cuando todavía faltaba gente por volver
  const volvio = (id) => {
    if (!esperando.has(id)) return
    clearTimeout(esperando.get(id))
    esperando.delete(id)
    if (!esperando.size && guardados) { const l = guardados; guardados = null; lugares(l) }
  }
  const api = {
    // Entré (o volví a entrar): se conserva a quien sigue; a los demás se les llama.
    hola(ev) {
      const faltan = new Map(ev.otros.map((o) => [o.id, o]))
      for (const [id, p] of [...pares()]) {
        const o = faltan.get(id)
        if (ev.sigue && p.vez && viva(p)) {
          if (o?.vez === p.vez) { faltan.delete(id); if (!o.estado?.sinDecir) p.estado = o.estado; volvio(id); continue }
          if (!o) {
            clearTimeout(esperando.get(id))
            esperando.set(id, setTimeout(() => { quitar(id); volvio(id) }, esperaMs))
            continue
          }
        }
        quitar(id)
        volvio(id)
      }
      for (const o of faltan.values()) crear(o, true)
      api.lugares(ev.lugares || [])
    },
    // Entró alguien. Regresa true si es la misma página de antes y su conexión se conservó.
    entro(o) {
      const p = pares().get(o.id)
      if (p?.vez && p.vez === o.vez && viva(p)) { volvio(o.id); return true }
      if (p) quitar(o.id)
      const nuevo = crear(o, false)
      volvio(o.id)
      // Quien entra es quien llama; si creyó que nuestra conexión seguía viva no llama nunca: entonces llamamos nosotros.
      const t = setTimeout(() => {
        relojes.delete(t)
        if (pares().get(o.id) !== nuevo || nuevo.pc.remoteDescription) return
        quitar(o.id)
        crear(o, true)
      }, ofertaMs)
      relojes.add(t)
      return false
    },
    salio(id) { quitar(id); volvio(id) },
    lugares(l) { if (esperando.size) guardados = l; else lugares(l) },
    cerrar() {
      for (const t of [...esperando.values(), ...relojes]) clearTimeout(t)
      esperando.clear()
      relojes.clear()
      guardados = null
    },
  }
  return api
}

// Señales entre dos páginas. Una oferta de una conexión nueva reemplaza la que se había conservado, y sus candidatos
// pueden llegar antes que ella: cada conexión lleva su número y esos se guardan para cuando llegue.
let serie = 0
export const marcar = (par) => { par.serie = `${Date.now().toString(36)}${++serie}`; par.futuros = []; return par }
export function esDeOtra(par, d) {
  return !!(d.serie && par.remota && d.serie !== par.remota)
}
