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
export const gruposMarcados = (raiz) => [...raiz.querySelectorAll('[data-grupo]:checked')].map((x) => x.value)
export const textosDe = lineas

export function camposDonde(c, a, esc) {
  const donde = a.publicar_en || 'marketplace'
  const g = c.grupos
  return `<label>Dónde publica<select name="publicar_en">${Object.entries(DONDE).map(([k, t]) => `<option value="${k}"${k === donde ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
    <fieldset class="bots-donde"${['grupos', 'ensayo_grupos'].includes(donde) ? '' : ' hidden'}><legend>Publicaciones en grupos</legend>
      ${g ? '' : '<p class="tenue">La PC de este perfil todavía no instala esta función. Lo que elijas se guarda y empieza cuando se actualice.</p>'}
      <p class="tenue">Publica una foto del banco con uno de estos textos. No repite texto en el mismo grupo y deja descansar cada grupo 3 días. Si Facebook lo limita, se detiene y te avisa.</p>
      <label>Textos aprobados<small class="tenue">Deja un renglón vacío entre uno y otro. Sin textos no publica.</small><textarea name="textos_grupos" rows="7">${esc((a.textos_grupos || []).join('\n\n'))}</textarea></label>
      <div><strong>Grupos</strong>${g?.lista.length || a.grupos_elegidos?.length ? casillasGrupos(g?.lista || [], a.grupos_elegidos || [], esc) : '<p class="tenue">Todavía no llega la lista de sus grupos. Elige «Ensayo en grupos», guarda, y en su siguiente vuelta el bot la trae.</p>'}</div>
      <label>Publicaciones al día<select name="grupos_max_dia">${[1, 2, 3].map((n) => `<option${n === (a.grupos_max_dia || 1) ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
    </fieldset>`
}
export function alCambiarDonde(form) {
  form.publicar_en?.addEventListener('change', () => { form.querySelector('.bots-donde').hidden = !['grupos', 'ensayo_grupos'].includes(form.publicar_en.value) })
}
export function leerDonde(form, a) {
  const nuevo = { publicar_en: form.publicar_en.value, textos_grupos: lineas(form.textos_grupos.value), grupos_elegidos: gruposMarcados(form), grupos_max_dia: Number(form.grupos_max_dia.value) }
  const antes = { publicar_en: a.publicar_en || 'marketplace', textos_grupos: a.textos_grupos || [], grupos_elegidos: a.grupos_elegidos || [], grupos_max_dia: a.grupos_max_dia || 1 }
  return Object.fromEntries(Object.entries(nuevo).filter(([k, v]) => !igual(v, antes[k])).map(([k, v]) => [k, Array.isArray(v) && !v.length ? null : v]))
}

export function lineaDonde(c, a, esc, hace) {
  const donde = a.publicar_en || 'marketplace'
  if (donde === 'marketplace') return ''
  const u = c.grupos?.ultimas?.[0]
  return `<p class="tenue">Publica: ${esc(DONDE[donde])}${u ? `. Última: ${esc(u.nombre)}, ${esc(RESULTADOS[u.resultado] || u.resultado)}${Date.parse(u.ts) ? ` ${esc(hace(u.ts))}` : ''}` : ''}</p>${c.grupos?.motivo ? `<p class="bot-detalle">${esc(c.grupos.motivo)}</p>` : c.grupos ? '' : '<p class="bot-detalle">Su PC todavía no instala las publicaciones en grupos.</p>'}`
}
