// Bots → Publicaciones (1.37): clics y personas que trajo cada publicación, de TODOS los perfiles.
// Cada PC manda `clics` cada 30 min (app/clics.py): los clics de «Tus publicaciones» de Marketplace (se leen una vez
// al día por perfil; también las que puso la persona a mano) y las personas que preguntaron por ese título.
// Facebook no da más interacciones por publicación en esa página: «interacción» aquí es que alguien escribió.
import { taparSecretos } from './conocimiento.js'
import { cuentasDePc } from './bots-perfiles.js'

const RX_CUENTA = /^[a-z0-9_-]{1,40}$/
const MAX_POR_PC = 800
const leer = (t, d) => { try { return JSON.parse(t) ?? d } catch { return d } }
const corto = (t, n) => taparSecretos(String(t ?? '').slice(0, n))
const entero = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : 0)

export function limpiarClics(lista) {
  return (Array.isArray(lista) ? lista : []).slice(0, MAX_POR_PC)
    .filter((p) => p && RX_CUENTA.test(p.cuenta) && String(p.titulo || '').trim())
    .map((p) => ({
      cuenta: p.cuenta, titulo: corto(p.titulo, 120).trim(), clics: entero(p.clics), personas: entero(p.personas), anuncios: entero(p.anuncios) || 1,
      promocion: entero(p.promocion), fecha: corto(p.fecha, 12), precio: corto(p.precio, 20), del_bot: p.del_bot === true, angulo: corto(p.angulo, 200), leido: corto(p.leido, 19),
      ...(String(p.texto || '').trim() ? { texto: corto(p.texto, 500).trim() } : {}), // cómo está escrita (solo las mejores que puso el bot)
    }))
}

const base = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}\s$]/gu, ' ').replace(/\s+/g, ' ').trim()
// Con menos de 20 clics el porcentaje no dice nada, y puede haber personas que llegaron sin clic (de un grupo).
export const porCien = (personas, clics) => (clics >= 20 && personas <= clics ? Math.round((personas / clics) * 1000) / 10 : null)

function sumar(mapa, clave, p, extra) {
  const g = mapa.get(clave) || { ...extra, publicaciones: 0, clics: 0, personas: 0, perfiles: new Set() }
  g.publicaciones += 1
  g.clics += p.clics
  g.personas += p.personas
  g.perfiles.add(p.cuenta)
  mapa.set(clave, g)
}
const cerrar = (mapa) => [...mapa.values()].map((g) => ({ ...g, perfiles: [...g.perfiles].sort(), por_cien: porCien(g.personas, g.clics) })).sort((a, b) => b.clics - a.clics || b.personas - a.personas)

export function publicacionesBots(db) {
  const publicaciones = []
  let actualizado = null
  for (const f of db.prepare("SELECT clics, clics_en FROM bots_mejora WHERE clics <> '' AND pc <> '*' ORDER BY clics_en").all()) {
    publicaciones.push(...leer(f.clics, []))
    actualizado = f.clics_en
  }
  // Un perfil que cambió de PC: se queda lo de la que reportó al último.
  const unicas = [...new Map(publicaciones.map((p) => [`${p.cuenta}\0${base(p.titulo)}`, p])).values()]
    .map((p) => ({ ...p, por_cien: porCien(p.personas, p.clics) })).sort((a, b) => b.clics - a.clics || b.personas - a.personas)
  const porPerfil = new Map(), porTitulo = new Map()
  for (const p of unicas) {
    sumar(porPerfil, p.cuenta, p, { cuenta: p.cuenta })
    sumar(porTitulo, base(p.titulo), p, { titulo: p.titulo })
  }
  const perfiles = cerrar(porPerfil)
  const con = new Set(perfiles.map((p) => p.cuenta))
  const todos = new Set(db.prepare('SELECT nombre, reporte FROM bots_pcs').all().flatMap((x) => cuentasDePc(db, x).map((c) => c.nombre)))
  const total = { publicaciones: unicas.length, clics: unicas.reduce((s, p) => s + p.clics, 0), personas: unicas.reduce((s, p) => s + p.personas, 0) }
  return { publicaciones: unicas, perfiles, titulos: cerrar(porTitulo), faltan: [...todos].filter((c) => !con.has(c)).sort(), total: { ...total, por_cien: porCien(total.personas, total.clics) }, actualizado }
}

// Lo que ve la IA de «Mejora»: lo mejor y lo peor de cada perfil, no solo del que más vende.
export function resumenParaIa(d) {
  const fila = (p) => ({ perfil: p.cuenta, titulo: p.titulo.slice(0, 70), clics: p.clics, personas: p.personas })
  const deCada = d.perfiles.flatMap(({ cuenta }) => {
    const suyas = d.publicaciones.filter((p) => p.cuenta === cuenta)
    return [suyas[0], suyas.length > 2 ? suyas.at(-1) : null].filter(Boolean)
  })
  return {
    total: d.total,
    por_perfil: d.perfiles.map((p) => ({ perfil: p.cuenta, publicaciones: p.publicaciones, clics: p.clics, personas: p.personas, personas_por_100_clics: p.por_cien })),
    mas_clics: d.publicaciones.slice(0, 12).map(fila),
    mas_personas: [...d.publicaciones].filter((p) => p.personas).sort((a, b) => b.personas - a.personas).slice(0, 12).map(fila),
    la_mejor_y_la_peor_de_cada_perfil: deCada.map(fila),
    perfiles_sin_leer: d.faltan,
  }
}

export function motivosClics(d) {
  const r = []
  const mejor = d.publicaciones[0]
  if (mejor?.clics >= 20) r.push({ cuenta: '', tipo: 'bien', motivo: `La publicación con más clics es «${mejor.titulo}», de ${mejor.cuenta}: ${mejor.clics} clics y ${mejor.personas} ${mejor.personas === 1 ? 'persona' : 'personas'}.`, sugerencia: 'Con «Copiar lo que funciona» los demás perfiles toman ese título de base.' })
  const comparables = d.perfiles.filter((p) => p.clics >= 100 && p.por_cien !== null)
  const media = comparables.length >= 3 ? comparables.reduce((s, p) => s + p.por_cien, 0) / comparables.length : 0
  for (const p of comparables) {
    // Con 0 personas puede ser que sus mensajes todavía no se lean: de eso no se saca una conclusión.
    if (media && p.personas && p.por_cien < media * 0.4) r.push({ cuenta: p.cuenta, tipo: 'atras', motivo: `Le dan clic pero casi no le escriben: ${p.personas} de cada ${p.clics} clics (${p.por_cien}%; el promedio es ${Math.round(media * 10) / 10}%).`, sugerencia: 'Revisa la primera foto, el precio y la descripción: algo los detiene después de abrir el anuncio.' })
  }
  return r
}
