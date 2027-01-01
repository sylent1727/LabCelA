// Juntar pedazos de una plática de WhatsApp sin revolver ni repetir (1.59.1). Lo usan la pantalla y el servidor.
// Se empatan por mensajes de verdad: los avisos no tienen identificador y se repiten.
export const conId = (m) => !!m.id && m.tipo !== 'aviso' && !String(m.id).includes('|')
export const claveDe = (m) => m.clave ?? m.id

const minutos = (h) => { const r = /(\d{1,2}):(\d{2})\s?([ap])?/i.exec(h || ''); return r ? (r[3] ? (r[1] % 12) + (/p/i.test(r[3]) ? 12 : 0) : Number(r[1])) * 60 + Number(r[2]) : -1 }
// Cuándo fue, para comparar. 0 = no se sabe.
export function cuandoFue(m) {
  const pre = m.fecha ? null : /^\[([^,\]]+),\s*([^\]]+)\]/.exec(m.texto || '')
  const d = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(m.fecha || pre?.[2] || '').trim())
  const t = minutos(m.fecha ? m.hora : pre?.[1])
  return d && t >= 0 ? (Number(d[3]) * 372 + Number(d[2]) * 31 + Number(d[1])) * 1440 + t : 0
}

// Cuatro o más fotos seguidas: WhatsApp las enseña sueltas mientras no tiene todas cargadas y luego las vuelve un grupo, que se
// llama «album-primera-última-cuántas». ¿Esa foto es la primera o la última de este grupo?
const grupoDe = (m) => (m.album && /^album-/.test(m.id) ? m.id.replace(/^album-/, '').replace(/-\d+$/, '') : '')
export const esDeAlbum = (m, id) => { const g = grupoDe(m); return !!g && !!id && (g.startsWith(`${id}-`) ? 1 : g.endsWith(`-${id}`) ? 2 : 0) }
// Quita las sueltas que ya están en un grupo. frescos = lo que se acaba de leer: si la primera y la última vienen sueltas, el
// grupo se deshizo (borraron alguna) y es él quien sobra.
export function sinSueltas(l, frescos = new Set()) {
  const fuera = new Set()
  const suelta = (m) => !!m && m.tipo === 'foto' && !m.album && !m.texto
  l.forEach((a) => {
    if (!grupoDe(a) || fuera.has(a)) return
    const [f, u] = [1, 2].map((q) => l.find((m) => esDeAlbum(a, m.id) === q))
    if (f && u && !frescos.has(a.id) && frescos.has(f.id) && frescos.has(u.id)) return fuera.add(a)
    const suya = (m) => suelta(m) && m.mio === a.mio && (!m.autor || !a.autor || m.autor === a.autor) && Math.abs(minutos(m.hora) - minutos(a.hora)) <= 2
    for (const [de, paso] of [[f, 1], [u, -1]]) if (de) for (let k = l.indexOf(de), n = 0; n < (a.total || 4) && (n === 0 || suya(l[k])); k += paso, n++) fuera.add(l[k])
    // El mismo grupo cuando todavía le faltaban fotos.
    for (const m of l) {
      const [x, y] = [grupoDe(m).split('-'), grupoDe(a).split('-')]
      if (m !== a && x.length === 2 && y.length === 2 && (x[0] === y[0] || x[1] === y[1]) && (m.total || 0) <= (a.total || 0)) fuera.add(m)
    }
  })
  return fuera.size ? l.filter((m) => !fuera.has(m)) : l
}

// Junta en orden un pedazo con lo ya leído. m.junto = en WhatsApp va pegado al de arriba. WhatsApp a veces solo tiene dibujados
// dos pedazos con un hueco en medio: ahí cada mensaje se acomoda por su hora y no donde caiga. m.ya = ya se tenía, sin releerlo.
export function juntarTramo(todos, tramo) {
  const r = [...todos]
  const lugar = (m) => r.findIndex((x) => claveDe(x) === claveDe(m))
  let i = 0
  let unido = false
  tramo.forEach((m, t) => {
    const j = lugar(m)
    if (t && !m.junto) unido = false
    if (j >= 0) {
      const fecha = m.fecha || r[j].fecha
      r[j] = { ...(m.ya ? r[j] : m), ...(fecha !== undefined && { fecha }) }
      i = j + 1
      unido = true
      return
    }
    const tm = cuandoFue(m)
    if (!unido && (tm || !t)) {
      const otro = tramo.slice(t + 1).find((x) => lugar(x) >= 0)
      const tope = otro ? Math.max(i, lugar(otro)) : r.length
      const k = tm ? r.slice(i, tope).findIndex((x) => cuandoFue(x) >= tm) : -1
      if (k >= 0) i += k
      else if (otro || tm) i = tope
    }
    r.splice(i++, 0, m)
  })
  return sinSueltas(r, new Set(tramo.map((m) => m.id)))
}

// Los pedazos de una lectura que van de corrido, sin hueco en medio (1.59.4).
export function pedazos(tramo) {
  const r = []
  tramo.forEach((m, i) => (i && m.junto !== false ? r.at(-1).push(m) : r.push([m])))
  return r
}
export const esReal = (m) => m.clave !== undefined || conId(m) // un aviso se repite: no sirve para saber si dos pedazos se tocan
export const seTocan = (a, b) => { const c = new Set(a.filter(esReal).map(claveDe)); return b.some((m) => esReal(m) && c.has(claveDe(m))) }
// Agrega de una lectura SOLO lo que va de corrido con lo que ya se tiene. Lo demás se deja: hay un hueco y hay que bajar por él.
export function pegar(todos, tramo) {
  let r = todos
  let faltan = pedazos(tramo)
  for (let hubo = true; hubo; ) {
    hubo = false
    faltan = faltan.filter((b) => { if (!seTocan(r, b)) return true; r = juntarTramo(r, b); hubo = true; return false })
  }
  return r
}

// Lo que ya se tenía con lo más reciente que acaba de llegar: desde el primero en común manda lo nuevo.
export function unirMensajes(antes, nuevos) {
  if (!antes.length || !nuevos.length) return nuevos.length ? nuevos : antes
  const donde = new Map(antes.map((m, i) => [m.id, i]))
  const ids = new Set(nuevos.map((m) => m.id))
  const comun = nuevos.find((m) => conId(m) && donde.has(m.id)) || nuevos.find((m) => donde.has(m.id))
  if (!comun) return nuevos
  const arriba = antes.slice(0, donde.get(comun.id)).filter((m) => !ids.has(m.id))
  if (arriba.length || comun === nuevos[0]) return sinSueltas([...arriba, ...nuevos], ids)
  const fin = donde.get(nuevos.at(-1).id)
  return fin === undefined ? nuevos : sinSueltas([...nuevos, ...antes.slice(fin + 1)], ids)
}

// Mensajes anteriores: van arriba de lo que ya se tenía, que no se toca.
export function anteponer(antes, previos) {
  const donde = new Map(previos.map((m, i) => [m.id, i]))
  const k = antes.findIndex((m) => conId(m) && donde.has(m.id))
  if (k < 0) return antes
  const arriba = previos.slice(0, donde.get(antes[k].id))
  const ya = new Set(arriba.map((m) => m.id))
  return sinSueltas([...arriba, ...antes.filter((m, i) => !ya.has(m.id) && (i >= k || conId(m)))])
}
