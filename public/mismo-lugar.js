// Audio combinado (1.38): dos o más personas de la llamada en el mismo cuarto, cada quien con su computadora.
// Sin esto cada micrófono manda la misma voz y cada bocina la repite: eco y chillido. Con esto:
//  - Una sola bocina: suena la de una persona del grupo; las demás se callan.
//  - Un solo micrófono a la vez: el que oye más fuerte a quien habla. Lo decide la computadora que suena y lo avisa
//    por un canal directo entre ellas (sin pasar por el servidor).
//  - Mientras habla alguien de fuera solo queda abierto el de la computadora que suena: es la única que sabe qué está
//    saliendo por su bocina y lo puede quitar de su micrófono.
export const PASO_MS = 50
const VOZ_SOBRE_RUIDO = 10 // dB arriba del ruido del cuarto para contar como voz
const VOZ_MINIMA = -50 // dB
const VENTAJA = 5 // dB que otro micrófono debe ganarle al abierto (si no, brincaría de uno a otro)
const MANTENER_MS = 300
const COLA_FUERA_MS = 500 // lo que tarda en apagarse en el cuarto la voz de quien está fuera
const VIEJO_MS = 400
const SIN_AVISO_MS = 1500

// Volumen de un micrófono comparado con el ruido de su cuarto (cada micrófono trae distinta sensibilidad).
export function crearNivel() {
  let piso = -50
  let sube = -100
  let antes = null
  return {
    medir(db, t) {
      const dt = antes === null ? PASO_MS : Math.min(500, Math.max(0, t - antes))
      antes = t
      sube = Math.max(db, sube - 0.12 * dt)
      piso = Math.min(-35, Math.max(-65, db < piso ? db : piso + 0.002 * dt))
      return sube > VOZ_MINIMA ? Math.max(0, sube - piso) : 0
    },
  }
}

// Qué micrófono queda abierto. `niveles`: id → dB sobre su ruido; `encendidos`: quienes no se silenciaron.
export function crearDecisor() {
  let abre = null
  let desde = -Infinity
  let retador = null
  let veces = 0
  let fueraHasta = -Infinity
  const cambiar = (id, t) => { abre = id; desde = t; retador = null; veces = 0 }
  return {
    decidir(t, { lider, niveles, encendidos, fuera = false, callar = false }) {
      if (callar) return null // la IA está hablando por la bocina: nadie la manda de regreso
      if (fuera) fueraHasta = t + COLA_FUERA_MS
      if (t < fueraHasta) {
        if (abre !== lider) cambiar(lider, t)
        return encendidos.has(lider) ? lider : null
      }
      if (!encendidos.has(abre)) cambiar(encendidos.has(lider) ? lider : [...encendidos][0] ?? null, t)
      if (abre === null) return null
      let mejor = null
      for (const id of encendidos) if (mejor === null || (niveles.get(id) || 0) > (niveles.get(mejor) || 0)) mejor = id
      const gana = mejor !== abre && (niveles.get(mejor) || 0) >= VOZ_SOBRE_RUIDO && (niveles.get(mejor) || 0) > (niveles.get(abre) || 0) + VENTAJA
      if (!gana) { retador = null; veces = 0; return abre }
      veces = retador === mejor ? veces + 1 : 1
      retador = mejor
      if (veces >= 2 && t - desde >= MANTENER_MS) cambiar(mejor, t)
      return abre
    },
  }
}

// `pares()`: Map id → { stream, estado, canal }. `mic()`: pista del micrófono. `encendido()`: no me silencié.
export function crearMismoLugar({ yo, pares, mic, encendido, callar = () => false, silenciar, alCambiar = () => {} }) {
  let grupo = null // { bocina, personas }
  let ctx = null
  let reloj = null
  let copia = null // lo que se manda: se abre y se cierra sin apagar el micrófono, que se sigue midiendo
  let origen = null
  let propio = null
  let abierto = true
  let ultimoAviso = 0
  let decisor = crearDecisor()
  const niveles = new Map() // id → { n, t }
  const fuentes = new Map() // id de fuera → { pista, an, nivel }
  const ahora = () => performance.now()
  const lidero = () => !!grupo && grupo.bocina === yo()

  function oido(pista) {
    const fuente = ctx.createMediaStreamSource(new MediaStream([pista]))
    const an = ctx.createAnalyser()
    an.fftSize = 2048
    fuente.connect(an)
    return { pista, fuente, an, datos: new Float32Array(an.fftSize), nivel: crearNivel() }
  }
  function oir(o, t) {
    o.an.getFloatTimeDomainData(o.datos)
    let suma = 0
    for (const v of o.datos) suma += v * v
    return o.nivel.medir(10 * Math.log10(suma / o.datos.length + 1e-10), t)
  }

  function prepararMic() {
    const m = mic()
    if (m === origen) return
    copia?.stop()
    propio?.fuente.disconnect()
    origen = m
    copia = m ? m.clone() : null
    propio = m ? oido(m) : null
    abrir(abierto)
  }
  function abrir(si) {
    abierto = si
    if (copia && copia.enabled !== si) copia.enabled = si
  }

  function hablanFuera(t) {
    let alguno = false
    for (const [id, p] of pares()) {
      if (grupo.personas.includes(id)) continue
      const pista = p.stream.getAudioTracks()[0]
      if (!pista) continue
      let o = fuentes.get(id)
      if (o?.pista !== pista) {
        o?.fuente.disconnect()
        o = oido(pista)
        fuentes.set(id, o)
      }
      if (oir(o, t) >= VOZ_SOBRE_RUIDO) alguno = true
    }
    return alguno
  }

  const mandar = (id, d) => { const c = pares().get(id)?.canal; if (c?.readyState === 'open') try { c.send(JSON.stringify(d)) } catch {} }

  function paso() {
    if (!grupo) return
    const t = ahora()
    if (ctx.state === 'suspended') ctx.resume().catch(() => {})
    prepararMic()
    const n = propio && encendido() ? Math.round(oir(propio, t)) : null
    if (!lidero()) {
      mandar(grupo.bocina, { n })
      // Sin avisos de la computadora que suena: su micrófono oye el cuarto; solo se abre este si el de ella está apagado.
      if (t - ultimoAviso > SIN_AVISO_MS) abrir(pares().get(grupo.bocina)?.estado?.micro === false)
      return
    }
    niveles.set(yo(), { n, t })
    const vivos = [...niveles].filter(([id, x]) => x.n !== null && t - x.t < VIEJO_MS && grupo.personas.includes(id))
    const abre = decisor.decidir(t, { lider: yo(), niveles: new Map(vivos.map(([id, x]) => [id, x.n])), encendidos: new Set(vivos.map(([id]) => id)), fuera: hablanFuera(t), callar: callar() })
    for (const id of grupo.personas) if (id !== yo()) mandar(id, { a: abre })
    abrir(abre === yo())
  }

  function parar() {
    reloj?.()
    reloj = null
    copia?.stop()
    ctx?.close().catch(() => {})
    ctx = copia = origen = propio = null
    niveles.clear()
    fuentes.clear()
    abierto = true
  }

  function empezar() {
    ctx = new AudioContext()
    decisor = crearDecisor()
    ultimoAviso = ahora()
    try {
      const w = new Worker('/reloj.js')
      w.onmessage = paso
      w.postMessage(PASO_MS)
      reloj = () => w.terminate()
    } catch {
      const t = setInterval(paso, PASO_MS)
      reloj = () => clearInterval(t)
    }
    prepararMic()
  }

  // Quién se oye en esta computadora: en el grupo solo suena la de `bocina`, y nunca a quien tiene al lado.
  function acomodar() {
    for (const id of pares().keys()) silenciar(id, !!grupo && (!lidero() || grupo.personas.includes(id)))
  }

  return {
    // `lugares`: todos los grupos de la llamada, como los manda el servidor.
    poner(lugares) {
      const nuevo = (lugares || []).find((g) => g.personas.includes(yo())) || null
      const cambio = JSON.stringify(nuevo) !== JSON.stringify(grupo)
      const habia = !!grupo
      grupo = nuevo
      if (cambio && habia !== !!nuevo) nuevo ? empezar() : parar()
      if (cambio && habia && nuevo) { decisor = crearDecisor(); ultimoAviso = ahora() }
      acomodar()
      if (cambio) alCambiar(grupo)
    },
    // Canal directo con esa persona, igual en los dos lados (sin negociarlo aparte).
    abrirCanal(pc, de) {
      try {
        const c = pc.createDataChannel('lugar', { negotiated: true, id: 0, ordered: false, maxRetransmits: 0 })
        c.onmessage = (e) => {
          if (!grupo?.personas.includes(de)) return
          let d
          try { d = JSON.parse(e.data) } catch { return }
          if (lidero()) niveles.set(de, { n: Number.isFinite(d.n) ? Math.min(90, d.n) : null, t: ahora() })
          else if (de === grupo.bocina && 'a' in d) { ultimoAviso = ahora(); abrir(d.a === yo()) }
        }
        return c
      } catch { return null }
    },
    acomodar,
    pista() { if (!grupo) return mic(); prepararMic(); return copia },
    abierto: () => !grupo || abierto,
    lidero,
    grupo: () => grupo,
    cerrar() { grupo = null; parar() },
  }
}
