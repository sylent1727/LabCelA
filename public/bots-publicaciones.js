// Bots → Publicaciones (1.37, src/bots-publicaciones.js): cuál trae más clics y cuál más personas, de todos los perfiles.
const POR_TANDA = 30
const ORDENES = {
  clics: ['Más clics', (a, b) => b.clics - a.clics || b.personas - a.personas],
  personas: ['Más personas que escribieron', (a, b) => b.personas - a.personas || b.clics - a.clics],
  por_cien: ['Más personas por cada 100 clics', (a, b) => (b.por_cien ?? -1) - (a.por_cien ?? -1) || b.clics - a.clics],
}

export function ordenar(lista, orden) { return [...lista].sort((ORDENES[orden] || ORDENES.clics)[1]) }

export function iniciarPublicaciones({ api, $, esc, horaLocal }) {
  const e = { d: null, orden: 'clics', cuenta: '', buscar: '', cuantas: POR_TANDA }
  const n = (x) => Number(x || 0).toLocaleString('es-MX')
  const cien = (x) => (x === null ? '—' : `${x}%`)
  const personas = (x) => `${n(x)} ${x === 1 ? 'persona' : 'personas'}`

  async function pintar() {
    const caja = $('#bots-publicaciones')
    try {
      e.d = await api('GET', '/api/bots/publicaciones')
    } catch (err) {
      caja.innerHTML = `<p class="tenue">${esc(err.message)}</p>`
      return
    }
    const { total, perfiles, faltan, actualizado } = e.d
    if (!e.d.publicaciones.length) {
      caja.innerHTML = `<div class="tarjeta"><strong>Todavía no llegan los clics</strong><p class="tenue">Cada perfil abre «Tus publicaciones» en Facebook una vez al día y de ahí se toman los clics. La primera vez llega cuando la PC de los bots instala el último cambio y le toca su turno a cada perfil.</p></div>`
      return
    }
    if (e.cuenta && !perfiles.some((p) => p.cuenta === e.cuenta)) e.cuenta = ''
    caja.innerHTML = `
      <div class="mosaicos">
        <div class="mosaico"><span class="tenue">Clics en total</span><strong>${n(total.clics)}</strong><small class="tenue">${n(total.publicaciones)} publicaciones de ${perfiles.length} ${perfiles.length === 1 ? 'perfil' : 'perfiles'}</small></div>
        <div class="mosaico"><span class="tenue">Personas que escribieron</span><strong>${n(total.personas)}</strong><small class="tenue">por el título de su publicación</small></div>
        <div class="mosaico"><span class="tenue">De cada 100 clics, escriben</span><strong>${total.por_cien === null ? '—' : total.por_cien}</strong><small class="tenue">promedio de todos los perfiles</small></div>
      </div>
      ${faltan.length ? `<p class="tenue">Faltan los clics de ${faltan.length} ${faltan.length === 1 ? 'perfil' : 'perfiles'}: ${esc(faltan.join(', '))}. Llegan cuando les toque su turno.</p>` : ''}
      <div class="fila pub-filtros"><label>Ordenar por <select id="pub-orden">${Object.entries(ORDENES).map(([k, [t]]) => `<option value="${k}"${k === e.orden ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
        <label>Perfil <select id="pub-cuenta"><option value="">Todos</option>${[...perfiles].sort((a, b) => a.cuenta.localeCompare(b.cuenta)).map((p) => `<option value="${esc(p.cuenta)}"${p.cuenta === e.cuenta ? ' selected' : ''}>${esc(p.cuenta)}</option>`).join('')}</select></label>
        <input id="pub-buscar" placeholder="Buscar un título" aria-label="Buscar un título" autocomplete="off" value="${esc(e.buscar)}"></div>
      <div id="pub-listas"></div>
      <p class="tenue">Los clics son los que Facebook muestra en «Tus publicaciones» y se leen una vez al día${actualizado ? ` (último envío: ${esc(horaLocal(actualizado))})` : ''}. Incluye las publicaciones puestas a mano. Si se publicó varias veces con el mismo título, van juntas. Con menos de 20 clics no se calcula el porcentaje.</p>`
    listas()
  }

  function listas() {
    const { perfiles, titulos } = e.d
    const q = e.buscar.trim().toLowerCase()
    const pubs = ordenar(e.d.publicaciones.filter((p) => (!e.cuenta || p.cuenta === e.cuenta) && (!q || p.titulo.toLowerCase().includes(q))), e.orden)
    const medida = (p) => p[e.orden] ?? 0
    const valor = (p) => (e.orden === 'por_cien' ? cien(p.por_cien) : n(p[e.orden]))
    const arriba = pubs.filter((p) => medida(p) > 0).slice(0, 10)
    const max = Math.max(...arriba.map(medida), 1)
    const tabla = (filas, primera, columnas) => `<div class="tabla-ancha"><table class="bot-tabla"><thead><tr><th>${primera}</th>${columnas.map((c) => `<th class="num">${c}</th>`).join('')}</tr></thead><tbody>${filas.join('')}</tbody></table></div>`
    const orden = ordenar(perfiles, e.orden), tits = ordenar(titulos.filter((t) => !q || t.titulo.toLowerCase().includes(q)), e.orden)
    $('#pub-listas').innerHTML = `
      <div class="tarjeta"><strong>Las 10 mejores: ${ORDENES[e.orden][0].toLowerCase()}${e.cuenta ? `, de ${esc(e.cuenta)}` : ''}</strong>
        ${arriba.length ? `<ol class="pub-barras">${arriba.map((p) => `<li title="${esc(`${p.titulo} · ${p.cuenta}: ${n(p.clics)} clics, ${personas(p.personas)}`)}"><div class="pub-nombre"><span>${esc(p.titulo)}</span><small class="tenue">${esc(p.cuenta)}</small></div><span class="g-riel"><span style="width:${Math.max(1, (medida(p) / max) * 100)}%"></span></span><strong>${valor(p)}</strong></li>`).join('')}</ol>` : '<p class="tenue">Nada que mostrar con ese filtro.</p>'}</div>
      ${e.cuenta ? '' : `<div class="hoja-dos"><div class="tarjeta"><strong>Por perfil</strong>${tabla(orden.map((p) => `<tr><td>${esc(p.cuenta)}</td><td class="num">${n(p.publicaciones)}</td><td class="num">${n(p.clics)}</td><td class="num">${n(p.personas)}</td><td class="num">${cien(p.por_cien)}</td></tr>`), 'Perfil', ['Publicaciones', 'Clics', 'Personas', 'Escriben'])}</div>
      <div class="tarjeta"><strong>Por título, en todos los perfiles</strong>${tabla(tits.slice(0, 15).map((t) => `<tr><td>${esc(t.titulo)}<small class="tenue pub-de" title="${esc(t.perfiles.join(', '))}">${t.perfiles.length === 1 ? esc(t.perfiles[0]) : `${t.perfiles.length} perfiles`}</small></td><td class="num">${n(t.clics)}</td><td class="num">${n(t.personas)}</td><td class="num">${cien(t.por_cien)}</td></tr>`), 'Título', ['Clics', 'Personas', 'Escriben'])}</div></div>`}
      <div class="tarjeta"><strong>Todas las publicaciones (${n(pubs.length)})</strong>
        ${tabla(pubs.slice(0, e.cuantas).map((p) => `<tr><td>${esc(p.titulo)}<small class="tenue pub-de">${esc([p.cuenta, p.precio, p.fecha && `publicada ${p.fecha}`, p.anuncios > 1 && `${p.anuncios} veces`, p.promocion && 'con promoción pagada', !p.del_bot && 'puesta a mano'].filter(Boolean).join(' · '))}</small></td><td class="num">${n(p.clics)}</td><td class="num">${n(p.personas)}</td><td class="num">${cien(p.por_cien)}</td></tr>`), 'Publicación', ['Clics', 'Personas', 'Escriben'])}
        ${pubs.length > e.cuantas ? `<button type="button" id="pub-mas">Ver ${Math.min(POR_TANDA, pubs.length - e.cuantas)} más</button>` : ''}</div>`
  }

  $('#bots-publicaciones').addEventListener('change', (ev) => {
    if (ev.target.id === 'pub-orden') e.orden = ev.target.value
    else if (ev.target.id === 'pub-cuenta') e.cuenta = ev.target.value
    else return
    e.cuantas = POR_TANDA
    listas()
  })
  $('#bots-publicaciones').addEventListener('input', (ev) => { if (ev.target.id === 'pub-buscar') { e.buscar = ev.target.value; e.cuantas = POR_TANDA; listas() } })
  $('#bots-publicaciones').addEventListener('click', (ev) => { if (ev.target.id === 'pub-mas') { e.cuantas += POR_TANDA; listas() } })
  return { pintar }
}
