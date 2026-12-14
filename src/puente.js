// Puente servidor <-> PC de la persona (estilo «cowork»): el agente de la PC LLAMA hacia fuera con espera larga
// (long-poll), así no hay que abrir puertos en la PC. Las órdenes llegan en ~1 s.
import crypto from 'node:crypto'

export function crearPuente({ esperaMs = 25000, limiteOrdenMs = 120000 } = {}) {
  const estado = new Map()
  const de = (id) => {
    let e = estado.get(id)
    if (!e) {
      e = { pendientes: [], esperando: [], resultados: new Map(), visto: 0, info: null }
      estado.set(id, e)
    }
    return e
  }

  return {
    conectado(usuarioId) {
      const e = estado.get(usuarioId)
      return !!e && (e.esperando.length > 0 || Date.now() - e.visto < esperaMs + 15000)
    },
    info(usuarioId) {
      return estado.get(usuarioId)?.info || null
    },

    // Lado servidor: manda una orden a la PC y espera el resultado.
    enviar(usuarioId, orden, { limiteMs = limiteOrdenMs } = {}) {
      if (!this.conectado(usuarioId)) {
        return Promise.reject(new Error('Tu PC no está conectada. Abre el agente de PC (agente-pc) en tu computadora.'))
      }
      const e = de(usuarioId)
      const id = crypto.randomUUID()
      const p = new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          e.resultados.delete(id)
          reject(new Error('La PC no respondió a tiempo.'))
        }, limiteMs)
        e.resultados.set(id, { resolve, reject, timer })
      })
      const paquete = { id, ...orden }
      if (!['fin_tanda', 'aprobar', 'aprobar_cerrar'].includes(orden.tipo)) e.ultimaOrden = Date.now()
      const esperando = e.esperando.shift()
      if (esperando) esperando(paquete)
      else e.pendientes.push(paquete)
      return p
    },

    // ¿Se le mandó algo a la PC desde ese momento? (para avisarle al final que la tarea terminó)
    usadaDesde(usuarioId, desde) {
      return (estado.get(usuarioId)?.ultimaOrden || 0) >= desde
    },
    // Lado PC: espera la siguiente orden (o null si no hubo en `esperaMs`).
    esperarOrden(usuarioId, info) {
      const e = de(usuarioId)
      e.visto = Date.now()
      if (info) e.info = info
      if (e.pendientes.length) return Promise.resolve(e.pendientes.shift())
      return new Promise((resolve) => {
        const fin = (v) => {
          clearTimeout(t)
          e.esperando = e.esperando.filter((f) => f !== fin)
          e.visto = Date.now()
          resolve(v)
        }
        const t = setTimeout(() => fin(null), esperaMs)
        e.esperando.push(fin)
      })
    },

    entregarResultado(usuarioId, id, resultado) {
      const e = de(usuarioId)
      e.visto = Date.now()
      const r = e.resultados.get(id)
      if (!r) return false
      clearTimeout(r.timer)
      e.resultados.delete(id)
      r.resolve(resultado)
      return true
    },
  }
}
