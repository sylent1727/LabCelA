// Quién está gastando (1.55): el consumo de cada CONVERSACIÓN en los últimos dos días, separando lo que pidió una persona de
// lo que se disparó solo (avisos del buzón, despertadores, tareas de fondo). Varias ventanas comparten carpeta: por carpeta no
// se sabía cuál gastaba. Aquí solo hay cuentas: nada de lo que se platica.
const HORAS = 48
const MAX = 60
const RX_SOLO = /^\s*(<task-notification|\[buz[oó]n\]|\[LabCel · relevo)/i
const RX_NO_ES = /^\s*(<(local-command|command-|bash-|user-memory|system-reminder)|\[Request interrupted)/i

// ¿Con esta línea empezó un turno? 'p' = lo pidió una persona, 's' = se disparó solo, '' = no es un turno.
function quienPidio(o) {
  if (o.isSidechain) return ''
  const cola = o.type === 'attachment' && o.attachment?.type === 'queued_command' ? o.attachment : null
  if (!cola && (o.type !== 'user' || o.isMeta || o.isCompactSummary)) return ''
  const c = cola ? cola.prompt : o.message?.content
  if (Array.isArray(c) && c.some((b) => b?.type === 'tool_result')) return ''
  const texto = typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => b?.text || (b?.type === 'image' ? '[imagen]' : '')).join('') : ''
  if (!texto.trim() || RX_NO_ES.test(texto)) return ''
  const tipo = (cola || o).origin?.kind
  return RX_SOLO.test(texto) || (tipo && tipo !== 'human') || (cola && (cola.commandMode || 'prompt') !== 'prompt') ? 's' : 'p'
}

function crearGasto(guardado) {
  const todas = new Map(Array.isArray(guardado) ? guardado : []) // conversación → { carpeta, ult, turnos: [[ms, 'p'|'s']], horas }
  const de = (id, carpeta) => {
    if (!todas.has(id)) todas.set(id, { carpeta, ult: 0, turnos: [], horas: {} })
    return todas.get(id)
  }
  return {
    // Una línea de la conversación principal (los ayudantes no tienen turnos propios: valen los de quien los mandó).
    turno(id, carpeta, linea) {
      if (linea.includes('"tool_result"') || !/"type":\s*"(user|queued_command)"/.test(linea)) return
      let o
      try {
        o = JSON.parse(linea)
      } catch {
        return
      }
      const t = Date.parse(o.timestamp)
      const q = Number.isFinite(t) && quienPidio(o)
      if (q) de(id, carpeta).turnos.push([t, q])
    },
    // Una respuesta ya contada: { t, hora, modelo, campos }.
    sumar(id, carpeta, { t, hora, modelo, campos }, ahora = Date.now()) {
      if (t < ahora - HORAS * 3600e3) return
      const c = de(id, carpeta)
      c.ult = Math.max(c.ult, t)
      let q = 'p' // si no se sabe, no se le echa la culpa a nadie
      for (let i = c.turnos.length - 1; i >= 0; i--) if (c.turnos[i][0] <= t) { q = c.turnos[i][1]; break }
      const v = (((c.horas[hora] ||= {})[q] ||= {})[modelo] ||= [0, 0, 0, 0, 0, 0])
      campos.forEach((n, i) => (v[i] += n))
    },
    // Lo que se manda y se guarda: sin lo viejo, las de movimiento más reciente.
    lista(ahora = Date.now()) {
      const corte = ahora - HORAS * 3600e3
      const hora = new Date(corte).toISOString().slice(0, 13)
      for (const [id, c] of todas) {
        for (const h of Object.keys(c.horas)) if (h < hora) delete c.horas[h]
        c.turnos.sort((a, b) => a[0] - b[0])
        const primero = c.turnos.findIndex(([t]) => t >= corte)
        c.turnos = c.turnos.slice(primero < 0 ? -1 : Math.max(0, primero - 1)).slice(-2000) // con el que venía de antes
        if (!Object.keys(c.horas).length && c.ult < corte && !(c.turnos.at(-1)?.[0] >= corte)) todas.delete(id)
      }
      return [...todas].filter(([, c]) => c.ult).sort((a, b) => b[1].ult - a[1].ult).slice(0, MAX)
    },
    guardar: () => [...todas],
    // Para el servidor: los turnos van como cuentas por hora.
    paraServidor(ahora) {
      return this.lista(ahora).map(([id, c]) => {
        const veces = {}
        for (const [t, q] of c.turnos) (veces[new Date(t).toISOString().slice(0, 13)] ||= { p: 0, s: 0 })[q]++
        return { id, carpeta: c.carpeta, ult: c.ult, persona: c.turnos.findLast(([, q]) => q === 'p')?.[0] || 0, veces, horas: c.horas }
      })
    },
  }
}

module.exports = { crearGasto, quienPidio }
