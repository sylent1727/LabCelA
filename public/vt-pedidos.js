// Pestaña «Pedidos» de una ventana (1.42): lo que pidieron las personas, en qué va cada cosa y su respuesta.
const ESTADO = {
  fila: ['En fila', 'Claude está ocupado; lo lee en cuanto termine lo que está haciendo.'],
  trabajando: ['Trabajando', ''],
  contestado: ['Contestado', ''],
  detenido: ['Sin terminar', 'Se detuvo antes de dar una respuesta.'],
}
export const RX_BUZON = /^\s*\[buz[oó]n\]\s*/i
const LARGO = 420

export function pedidoHtml(p, { esc, md, hora, abiertos }) {
  const [nombre, nota] = ESTADO[p.estado] || ['', '']
  const largo = (clave, texto, html) => {
    if (texto.length <= LARGO && texto.split('\n').length <= 8) return html
    const abierto = abiertos.has(clave)
    return `<div class="ped-largo${abierto ? ' abierto' : ''}">${html}</div><button type="button" class="enlace" data-ped-abrir="${esc(clave)}">${abierto ? 'Ver menos' : 'Ver todo'}</button>`
  }
  const pasos = p.pasos ? `${p.pasos} ${p.pasos === 1 ? 'paso' : 'pasos'}${p.paso ? ` · último: ${esc(p.paso.slice(0, 90))}` : ''}` : ''
  const respuesta = p.respuesta
    ? `<div class="ped-respuesta"><small class="tenue">Respondió · ${esc(hora(p.respuesta.hora))}</small>${largo(`r${p.clave}`, p.respuesta.texto, md(p.respuesta.texto))}</div>`
    : p.avance
      ? `<div class="ped-respuesta avance"><small class="tenue">Lo último que dijo · ${esc(hora(p.avance.hora))}</small>${largo(`r${p.clave}`, p.avance.texto, md(p.avance.texto))}</div>`
      : ''
  const c = esc(p.clave)
  return `<article class="pedido ${p.estado}">
    <div class="fila ped-cabeza"><span class="ped-estado">${nombre}</span>${p.proyecto ? `<span class="ped-proyecto">${esc(p.proyecto)}</span>` : ''}<small class="tenue">${esc(p.autor || '')} · ${esc(hora(p.hora))}</small></div>
    <div class="ped-texto">${largo(`t${p.clave}`, p.texto, `<p>${esc(p.texto).replace(/\n/g, '<br>')}</p>`)}</div>
    ${nota ? `<small class="tenue">${nota}</small>` : ''}${pasos && p.estado !== 'contestado' ? `<small class="tenue ped-pasos">${pasos}</small>` : ''}${respuesta}
    ${p.n ? `<div class="fila ped-botones">
      <button type="button" data-ped-listo="${c}" data-valor="${p.listo ? 'no' : 'si'}">${p.listo ? 'Regresarlo a la lista' : 'Ya quedó'}</button>
      <button type="button" class="enlace" data-ped-seguir="${c}">${p.estado === 'contestado' ? 'Responderle' : 'Preguntar cómo va'}</button>
      <button type="button" class="enlace" data-ped-ver="${p.n}">Ver en el chat</button></div>` : ''}
  </article>`
}

export function pedidosHtml(d, h) {
  const { esc } = h
  const lista = d.pedidos.filter((p) => !h.proyecto || p.proyecto === h.proyecto)
  const curso = lista.filter((p) => !p.listo && p.estado !== 'contestado')
  const contestados = lista.filter((p) => !p.listo && p.estado === 'contestado')
  const listos = lista.filter((p) => p.listo)
  const grupo = (titulo, l) => (l.length ? `<h4>${titulo} (${l.length})</h4>${l.map((p) => pedidoHtml(p, h)).join('')}` : '')
  const de = d.decision
  return `${de ? `<div class="ped-decision"><strong>Espera una decisión${de.quien ? ` de ${esc(de.quien)}` : ''}</strong><p>${esc(de.pregunta)}</p>${de.opciones?.length
    ? `<div class="fila">${de.opciones.map((o, i) => `<button type="button" data-ped-opcion="${i}">${esc(o.letra)}) ${esc(o.texto)}</button>`).join('')}</div>` : ''}</div>` : ''}
    ${grupo('En curso', curso)}${grupo('Contestados', contestados)}
    ${listos.length ? `<details data-ped-listos ${h.abiertos.has('listos') ? 'open' : ''}><summary>Ya quedaron (${listos.length})</summary>${listos.map((p) => pedidoHtml(p, h)).join('')}</details>` : ''}
    ${lista.length ? '' : `<p class="tenue">${h.proyecto ? 'Todavía no hay pedidos de este proyecto.' : 'Todavía no hay pedidos. Escribe abajo lo que necesitas y aquí ves en qué va.'}</p>`}`
}

export const textoSeguir = (p, hora) => {
  const que = p.texto.replace(/\s+/g, ' ').trim()
  const cita = `«${que.slice(0, 120)}${que.length > 120 ? '…' : ''}» (${hora(p.hora)})`
  return p.estado === 'contestado' ? `Sobre lo que te pedí, ${cita}: ` : `¿Cómo va lo que te pedí, ${cita}? Dime qué ya quedó, qué falta y si necesitas algo de mí.`
}
export const conProyecto = (texto, pr) => (pr ? `[Proyecto ${pr.nombre} · ${pr.ruta}] ${texto}` : texto)

export function iniciarPedidos({ $, api, esc, md, hora, vt, vtModo, irAMensaje, pintarAviso }) {
  const caja = $('#vt-pedidos')
  const abiertos = new Set()
  let datos = null
  let proyectos = ''
  const clave = () => `labcel.pedidos.${vt.agente}.${vt.pane}`
  const elegido = () => datos?.proyectos.find((x) => x.ruta === $('#vt-proyecto').value) || null
  const escribir = (t) => {
    const x = $('#vt-texto')
    x.value = t
    x.focus()
    x.setSelectionRange(t.length, t.length)
  }
  function pintar() {
    if (!datos) return
    // Los proyectos solo se vuelven a poner si cambiaron (si no, se cierra la lista mientras la persona elige).
    const nuevos = JSON.stringify(datos.proyectos)
    if (nuevos !== proyectos) {
      const antes = localStorage.getItem(clave()) || ''
      const repetido = (n) => datos.proyectos.filter((x) => x.nombre === n).length > 1
      $('#vt-proyecto').innerHTML = `<option value="">Cualquier proyecto</option>${datos.proyectos.map((x) => `<option value="${esc(x.ruta)}">${esc(repetido(x.nombre) ? x.ruta : x.nombre)}</option>`).join('')}`
      $('#vt-proyecto').value = datos.proyectos.some((x) => x.ruta === antes) ? antes : ''
      proyectos = nuevos
    }
    $('#vt-pedidos-lista').innerHTML = pedidosHtml(datos, { esc, md, hora, abiertos, proyecto: elegido()?.nombre || '' })
  }
  $('#vt-proyecto').addEventListener('change', () => {
    localStorage.setItem(clave(), $('#vt-proyecto').value)
    pintar()
  })
  caja.addEventListener('toggle', (ev) => {
    if (ev.target.matches?.('[data-ped-listos]')) ev.target.open ? abiertos.add('listos') : abiertos.delete('listos')
  }, true)
  caja.addEventListener('click', async (ev) => {
    const b = ev.target.closest('button')
    if (!b || !datos) return
    const p = (c) => datos.pedidos.find((x) => x.clave === c)
    if (b.dataset.pedAbrir) {
      const c = b.dataset.pedAbrir
      abiertos.has(c) ? abiertos.delete(c) : abiertos.add(c)
      pintar()
    } else if (b.dataset.pedSeguir) escribir(textoSeguir(p(b.dataset.pedSeguir), hora))
    else if (b.dataset.pedOpcion) escribir(`Sobre «${datos.decision.pregunta.slice(0, 200)}»: ${datos.decision.opciones[Number(b.dataset.pedOpcion)].letra}) ${datos.decision.opciones[Number(b.dataset.pedOpcion)].texto}`)
    else if (b.dataset.pedVer) {
      vtModo('chat')
      irAMensaje(Number(b.dataset.pedVer))
    } else if (b.dataset.pedListo) {
      b.disabled = true
      try {
        await api('POST', `/api/ventanas/${vt.agente}/${encodeURIComponent(vt.pane)}/pedidos`, { clave: b.dataset.pedListo, listo: b.dataset.valor === 'si' })
        p(b.dataset.pedListo).listo = b.dataset.valor === 'si'
        vt.pedidos = null
        pintar()
      } catch (e) {
        b.disabled = false
        $('#vt-estado').textContent = e.message
      }
    }
  })
  return {
    // Se llama en cada vuelta de la ventana; pregunta cada 1.5 s.
    async leer(agente, pane) {
      if (vt.pedidos && Date.now() - vt.pedidos.cuando < 1500) return
      const v = vt.pedidos?.v || ''
      vt.pedidos = { cuando: Date.now(), v }
      try {
        const r = await fetch(`/api/ventanas/${agente}/${encodeURIComponent(pane)}/pedidos?v=${encodeURIComponent(v)}`, { credentials: 'same-origin', signal: AbortSignal.timeout(20000) })
        if (r.status === 204) return ($('#vt-estado').textContent = '')
        const d = await r.json()
        if (vt.agente !== agente || vt.pane !== pane || vt.modo !== 'pedidos') return
        if (!r.ok) throw new Error(d.error || `Error ${r.status}`)
        $('#vt-estado').textContent = ''
        vt.pedidos = { cuando: Date.now(), v: d.v }
        datos = d
        pintar()
        pintarAviso(d) // «trabajando», un permiso que pide o si Claude está cerrado
      } catch (e) {
        $('#vt-estado').textContent = /fetch|abort|time/i.test(e.message) ? 'Sin conexión con el servidor…' : e.message
      }
    },
    otraVentana() {
      datos = null
      proyectos = ''
      abiertos.clear()
      $('#vt-proyecto').innerHTML = '<option value="">Cualquier proyecto</option>'
      $('#vt-pedidos-lista').innerHTML = '<p class="tenue">Cargando los pedidos…</p>'
    },
    preparar: (texto) => conProyecto(texto, vt.modo === 'pedidos' ? elegido() : null),
  }
}
