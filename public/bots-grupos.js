// Dónde publica cada perfil (1.39): Marketplace o solo grupos con textos aprobados. Lo usan «Editar perfil» y «Platicar».
export const DONDE = {
  marketplace: 'Marketplace (como siempre)',
  ensayo_grupos: 'Ensayo en grupos: escribe todo, pero no publica',
  grupos: 'Solo en grupos, sin Marketplace',
  nada: 'No publica',
}
export const RESULTADOS = { publicado: 'publicado', en_revision: 'espera al administrador del grupo', dudoso: 'revisa si salió', ensayo: 'ensayo bien', error: 'no se pudo', limitado: 'Facebook lo limitó' }
const lineas = (t) => String(t || '').split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean)
const igual = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

export function casillasGrupos(lista, elegidos, esc) {
  // Uno elegido que ya no viene en la lista se sigue viendo: si no, al guardar se perdería sin avisar.
  const todos = [...lista, ...elegidos.filter((u) => !lista.some((g) => g.url === u)).map((url) => ({ url, nombre: url.replace(/^.*\/groups\//, '').replace(/\/$/, '') }))]
  return `<div class="grupos-lista">${todos.map((g) => `<label class="bot-casilla"><input type="checkbox" data-grupo value="${esc(g.url)}"${elegidos.includes(g.url) ? ' checked' : ''}><span>${esc(g.nombre)}</span></label>`).join('')}</div>`
}
// 1.40.6: cada grupo con su ciudad. Los que no la dicen en su nombre llevan una lista para decirla.
function gruposPorCiudad(c, a, esc) {
  const g = c.grupos, x = c.ciudades, elegidos = a.grupos_elegidos || []
  const dicha = new Map((a.grupos_ciudad || []).map((t) => { const i = t.indexOf('|'); return [t.slice(i + 1), t.slice(0, i)] }))
  const todos = [...g.lista, ...elegidos.filter((u) => !g.lista.some((y) => y.url === u)).map((url) => ({ url, nombre: url.replace(/^.*\/groups\//, '').replace(/\/$/, ''), ciudad: '' }))]
  const orden = [...new Set([x.esta || g.ciudad, x.siguiente, ...x.elegidas, ...x.opciones].filter(Boolean))]
  const sinCiudad = todos.filter((y) => !orden.includes(y.ciudad))
  const cuando = (t) => (t === (x.esta || g.ciudad) ? ', esta semana' : t === x.siguiente ? ', desde el lunes' : !x.elegidas.includes(t) ? ', no está entre sus ciudades' : '')
  const una = x.elegidas.length === 1 ? x.elegidas[0] : ''
  return `<p class="tenue">Cada lunes usa solo los de la ciudad que toca. Si en una ciudad no marcas ninguno, el bot usa hasta 8 grupos de venta de ahí donde el perfil ya está.</p>
    ${orden.map((t) => { const suyos = todos.filter((y) => y.ciudad === t); return !suyos.length && !x.elegidas.includes(t) ? '' : `<div class="grupos-ciudad"><strong>${esc(t)}</strong><span class="tenue">${esc(cuando(t))}</span>${suyos.length ? casillasGrupos(suyos, elegidos.filter((u) => suyos.some((y) => y.url === u)), esc) : '<p class="tenue">El perfil no está en ningún grupo que diga esta ciudad en su nombre.</p>'}</div>` }).join('')}
    ${sinCiudad.length ? `<div class="grupos-ciudad"><strong>Su nombre no dice la ciudad</strong><span class="tenue">, di de cuál es para usarlo</span><div class="grupos-lista">${sinCiudad.map((y) => {
      const v = dicha.get(y.url) || (elegidos.includes(y.url) ? una || 'falta' : '')
      return `<label class="grupo-sin-ciudad"><span>${esc(y.nombre)}</span><select data-grupo-ciudad="${esc(y.url)}">${[['', 'No usarlo'], ...(v === 'falta' ? [['falta', 'Falta decir su ciudad']] : []), ...x.opciones.map((t) => [t, t]), ['*', 'Todas las ciudades']].map(([k, t]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`
    }).join('')}</div></div>` : ''}`
}
export const gruposMarcados = (raiz) => [...raiz.querySelectorAll('[data-grupo]:checked')].map((x) => x.value)
export const textosDe = lineas

export function camposDonde(c, a, esc) {
  const donde = a.publicar_en || 'marketplace'
  const g = c.grupos
  const solos = !!(g?.ciudad && c.ciudades)
  return `<label>Dónde publica<select name="publicar_en">${Object.entries(DONDE).map(([k, t]) => `<option value="${k}"${k === donde ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
    <fieldset class="bots-donde"${['grupos', 'ensayo_grupos'].includes(donde) ? '' : ' hidden'}><legend>Publicaciones en grupos</legend>
      ${g ? '' : '<p class="tenue">La PC de este perfil todavía no instala esta función. Lo que elijas se guarda y empieza cuando se actualice.</p>'}
      <p class="tenue">Publica una foto del banco con uno de estos textos. No repite texto en el mismo grupo y deja descansar cada grupo 3 días. Si Facebook lo limita, se detiene y te avisa.</p>
      <label>Textos aprobados<small class="tenue">Deja un renglón vacío entre uno y otro.${solos ? ' El nombre de la ciudad cambia solo cada lunes: escribe el de cualquiera.' : ''} Sin textos no publica.</small><textarea name="textos_grupos" rows="7">${esc((a.textos_grupos || []).join('\n\n'))}</textarea></label>
      <div><strong>Grupos</strong>${g?.lista.length || a.grupos_elegidos?.length ? solos ? gruposPorCiudad(c, a, esc) : casillasGrupos(g?.lista || [], a.grupos_elegidos || [], esc) : '<p class="tenue">Todavía no llega la lista de sus grupos. Elige «Ensayo en grupos», guarda, y en su siguiente vuelta el bot la trae.</p>'}</div>
      <label>Publicaciones al día<select name="grupos_max_dia">${[1, 2, 3].map((n) => `<option${n === (a.grupos_max_dia || 1) ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
    </fieldset>`
}
export function alCambiarDonde(form) {
  form.publicar_en?.addEventListener('change', () => { form.querySelector('.bots-donde').hidden = !['grupos', 'ensayo_grupos'].includes(form.publicar_en.value) })
}
export function leerDonde(form, a) {
  const dichos = [...form.querySelectorAll('[data-grupo-ciudad]')].filter((s) => s.value).map((s) => [s.value, s.dataset.grupoCiudad])
  // Mismos grupos en otro orden no es un cambio.
  const orden = (nuevos, viejos) => (igual([...nuevos].sort(), [...viejos].sort()) ? viejos : nuevos)
  const elegidos = [...gruposMarcados(form), ...dichos.map(([, u]) => u)]
  if (elegidos.length > 30) throw new Error(`Marcaste ${elegidos.length} grupos y caben 30. Quita algunos.`)
  const nuevo = { publicar_en: form.publicar_en.value, textos_grupos: lineas(form.textos_grupos.value), grupos_elegidos: orden(elegidos, a.grupos_elegidos || []), grupos_ciudad: orden(dichos.filter(([c]) => c !== 'falta').map((x) => x.join('|')), a.grupos_ciudad || []), grupos_max_dia: Number(form.grupos_max_dia.value) }
  const antes = { publicar_en: a.publicar_en || 'marketplace', textos_grupos: a.textos_grupos || [], grupos_elegidos: a.grupos_elegidos || [], grupos_ciudad: a.grupos_ciudad || [], grupos_max_dia: a.grupos_max_dia || 1 }
  return Object.fromEntries(Object.entries(nuevo).filter(([k, v]) => !igual(v, antes[k])).map(([k, v]) => [k, Array.isArray(v) && !v.length ? null : v]))
}

export function lineaDonde(c, a, esc, hace) {
  const donde = a.publicar_en || 'marketplace'
  if (donde === 'marketplace') return ''
  const u = c.grupos?.ultimas?.[0]
  const g = ['grupos', 'ensayo_grupos'].includes(donde) && c.grupos?.usa ? `Esta semana usa ${c.grupos.usa} ${c.grupos.usa === 1 ? 'grupo' : 'grupos'} de ${c.grupos.ciudad}${c.grupos.solos ? ', elegidos por el bot' : ''}` : ''
  return `<p class="tenue">Publica: ${esc(DONDE[donde])}${u ? `. Última: ${esc(u.nombre)}, ${esc(RESULTADOS[u.resultado] || u.resultado)}${Date.parse(u.ts) ? ` ${esc(hace(u.ts))}` : ''}` : ''}${g ? `. ${esc(g)}` : ''}</p>${c.grupos?.motivo ? `<p class="bot-detalle">${esc(c.grupos.motivo)}</p>` : c.grupos ? '' : '<p class="bot-detalle">Su PC todavía no instala las publicaciones en grupos.</p>'}`
}
