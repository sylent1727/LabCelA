// La pestaña WhatsApp como un WhatsApp normal (1.52): lista a la izquierda, plática en globos y la caja abajo.
// Vincular, elegir el puesto y compartir grupos siguen en app.js.

const CADA = 6000 // ms entre una lectura del chat abierto y la siguiente (en cadena, nunca dos a la vez)

export const inicialesWa = (nombre) => {
  const n = String(nombre || '').trim()
  if (/^\+?[\d\s()-]+$/.test(n)) return n.replace(/\D/g, '').slice(-2)
  const palabras = n.match(/[\p{L}\p{N}]+/gu) || []
  return ((palabras[0]?.[0] || '#') + (palabras[1]?.[0] || '')).toUpperCase()
}
export const tonoWa = (nombre) => [...String(nombre || '')].reduce((a, c) => (a * 31 + c.codePointAt(0)) % 360, 7)

// Junta lo que ya se tenía con lo que acaba de llegar (WhatsApp solo tiene cargado un pedazo de la plática).
export function unirMensajes(antes, nuevos) {
  if (!antes.length || !nuevos.length) return nuevos.length ? nuevos : antes
  const donde = new Map(antes.map((m, i) => [m.id, i]))
  const inicio = donde.get(nuevos[0].id)
  if (inicio !== undefined) return [...antes.slice(0, inicio), ...nuevos]
  const fin = donde.get(nuevos.at(-1).id)
  if (fin !== undefined) return [...nuevos, ...antes.slice(fin + 1)]
  return nuevos
}

// La lista fresca va primero; debajo siguen los que ya se habían traído al bajar.
export const juntarChats = (frescos, antes) => {
  const ya = new Set(frescos.map((c) => c.nombre))
  return [...frescos, ...antes.filter((c) => !ya.has(c.nombre))]
}

export function diaWa(fecha, hoy = new Date()) {
  const texto = (d) => `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`
  if (fecha === texto(hoy)) return 'Hoy'
  if (fecha === texto(new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - 1))) return 'Ayer'
  return fecha
}

const SIN_VER = { audio: 'Mensaje de voz', video: 'Video', foto: 'Foto', sticker: 'Sticker', archivo: 'Archivo', otro: 'Este mensaje solo se ve en el teléfono' }
const conLigas = (t) => t.replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`)

export function globosWa(mensajes, { esc, fotos, grupo }) {
  let dia = ''
  let autor = null
  return mensajes
    .map((m) => {
      let r = ''
      if (m.fecha && m.fecha !== dia) {
        dia = m.fecha
        autor = null
        r += `<div class="wa-dia">${esc(diaWa(m.fecha))}</div>`
      }
      if (m.tipo === 'aviso') return `${r}<div class="wa-dia">${esc(m.texto)}</div>`
      const quien = m.mio ? '' : m.autor || ''
      const nuevo = autor !== (m.mio ? 'yo' : quien)
      autor = m.mio ? 'yo' : quien
      const src = m.foto && fotos.get(m.foto.clave)
      const medio = src
        ? `<button type="button" class="wa-foto-chat${m.tipo === 'sticker' ? ' sticker' : ''}" data-foto="${esc(m.foto.clave)}" aria-label="Ver la foto en grande"><img src="${esc(src)}" alt="${SIN_VER[m.tipo] || 'Foto'}"></button>${m.tipo === 'video' ? '<em>Video: se reproduce en el teléfono</em>' : ''}`
        : m.tipo ? `<em>${SIN_VER[m.tipo]}</em>` : ''
      return `${r}<div class="wa-globo${m.mio ? ' mio' : ''}${nuevo ? ' nuevo' : ''}">${nuevo && quien && grupo !== false ? `<strong style="--tono:${tonoWa(quien)}">${esc(quien)}</strong>` : ''}${medio}${m.texto ? `<span>${conLigas(esc(m.texto))}</span>` : ''}<time>${esc(m.hora)}</time></div>`
    })
    .join('')
}

export function filasWa(chats, elegido, esc) {
  return chats
    .map(
      (c, i) => `<li><button type="button" data-i="${i}" class="wa-fila${c.nombre === elegido ? ' activa' : ''}"${c.nombre === elegido ? ' aria-current="true"' : ''}>
        <span class="wa-foto" style="--tono:${tonoWa(c.nombre)}" aria-hidden="true">${esc(inicialesWa(c.nombre))}</span>
        <span class="wa-datos"><span><strong>${esc(c.nombre)}</strong><small${c.noLeidos ? ' class="con"' : ''}>${esc(c.hora)}</small></span>
        <span><small>${esc(c.ultimo)}</small>${c.noLeidos ? `<b aria-label="${c.noLeidos} sin leer">${c.noLeidos}</b>` : ''}</span></span></button></li>`,
    )
    .join('')
}

const normal = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

export function iniciarVistaWa({ $, api, esc, md, idWa, ocupado, elegido }) {
  const caja = $('#wa-mensajes')
  const e = { lista: [], fin: false, trayendo: false, vistos: [], chat: null, mensajes: [], fotos: new Map(), vistas: new Map(), grupo: null, turno: 0, reloj: null, vuelta: 0, pintado: '' }
  const ruta = (r) => `/api/whatsapp/${idWa()}/${r}`
  const aLaVista = () => !$('#p-whatsapp').hidden && !$('#wa-trabajo').hidden && !document.hidden
  const nota = (t = '') => ($('#wa-res').textContent = t)

  // ---------- lista ----------
  function pintarLista(chats, vacio = 'Sin chats visibles.') {
    e.vistos = chats
    const mas = !buscado() && chats.length && !e.fin ? `<li><button type="button" class="wa-mas" id="wa-mas"${e.trayendo ? ' disabled' : ''}>${e.trayendo ? 'Trayendo más chats…' : 'Ver más chats'}</button></li>` : ''
    $('#wa-chats').innerHTML = chats.length ? filasWa(chats, e.chat, esc) + mas : `<li class="tenue wa-nada">${vacio}</li>`
  }
  // Baja por la lista del teléfono (WhatsApp solo tiene cargados los de arriba). También solo, al llegar al final.
  async function traerMas() {
    if (e.trayendo || e.fin || buscado() || !e.lista.length) return
    const id = idWa()
    const turno = e.vez
    e.trayendo = true
    pintarLista(e.lista)
    try {
      const r = await api('GET', ruta(`chats?cuantos=${e.lista.length + 60}`))
      if (id === idWa() && turno === e.vez) {
        e.fin = r.fin || r.chats.length <= e.lista.length
        e.lista = juntarChats(r.chats, e.lista)
      }
    } catch (er) {
      nota(er.message)
    }
    e.trayendo = false
    if (id === idWa() && !buscado()) pintarLista(e.lista)
  }
  $('#wa-chats').addEventListener('scroll', (ev) => {
    const l = ev.currentTarget
    if (l.scrollTop > 0 && l.scrollHeight - l.scrollTop - l.clientHeight < 60) traerMas()
  })
  const buscado = () => $('#wa-buscar').value.trim()
  const filtrar = (t) => e.lista.filter((c) => normal(c.nombre).includes(normal(t)))
  async function cargarLista(callada = false) {
    const id = idWa()
    if (!callada) $('#wa-chats').innerHTML = '<li class="tenue wa-nada">Cargando chats…</li>'
    try {
      const chats = await api('GET', ruta('chats'))
      if (id !== idWa()) return
      e.lista = juntarChats(chats, e.lista)
      if (!buscado() && !e.trayendo) pintarLista(e.lista)
    } catch (er) {
      if (!callada) $('#wa-chats').innerHTML = `<li class="error wa-nada">${esc(er.message)}</li>`
    }
  }
  let relojBuscar = null
  $('#wa-buscar').addEventListener('input', () => {
    clearTimeout(relojBuscar)
    const t = buscado()
    if (!t) return pintarLista(e.lista)
    pintarLista(filtrar(t), t.length > 2 ? 'Buscando…' : 'Escribe al menos 3 letras.')
    if (t.length < 3) return
    relojBuscar = setTimeout(async () => {
      try {
        const r = await api('GET', ruta(`chats?buscar=${encodeURIComponent(t)}`))
        if (t === buscado()) pintarLista(r.length ? r : filtrar(t), 'No hay chats con ese nombre.')
      } catch (er) {
        if (t === buscado()) pintarLista(filtrar(t), esc(er.message))
      }
    }, 700)
  })
  $('#wa-chats').addEventListener('click', (ev) => {
    if (ev.target.closest('#wa-mas')) return traerMas()
    const b = ev.target.closest('[data-i]')
    if (b) abrirChat(e.vistos[b.dataset.i].nombre)
  })

  // ---------- plática ----------
  function pintar(alFinal = false) {
    const html = globosWa(e.mensajes, { esc, fotos: e.fotos, grupo: e.grupo })
    if (html === e.pintado) return
    e.pintado = html
    const abajo = alFinal || caja.scrollHeight - caja.scrollTop - caja.clientHeight < 80
    caja.innerHTML = `<button type="button" class="wa-antes" id="wa-antes">Ver mensajes anteriores</button>${html || '<p class="wa-dia">Sin mensajes.</p>'}`
    if (!abajo) return
    const bajar = () => (caja.scrollTop = caja.scrollHeight)
    bajar()
    for (const i of caja.querySelectorAll('img')) i.addEventListener('load', bajar, { once: true })
  }
  function recibir(r) {
    for (const m of r.mensajes) if (m.foto?.datos) (e.fotos.set(m.foto.clave, m.foto.datos), delete m.foto.datos)
    e.mensajes = unirMensajes(e.mensajes, r.mensajes)
    if (r.grupo !== null && r.grupo !== undefined) e.grupo = r.grupo
  }
  const pedir = (x) => api('POST', ruta('ver'), { chat: e.chat, tengo: [...e.fotos.keys()].slice(-150), ...x })

  // Los últimos chats vistos, solo en la memoria de esta página.
  function guardarVisto() {
    if (!e.chat || !e.mensajes.length) return
    e.vistas.delete(e.chat)
    e.vistas.set(e.chat, { mensajes: e.mensajes.slice(-120), grupo: e.grupo, fotos: e.fotos })
    if (e.vistas.size > 12) e.vistas.delete(e.vistas.keys().next().value)
  }
  async function abrirChat(nombre) {
    const turno = ++e.turno
    const otro = e.chat !== nombre
    clearTimeout(e.reloj)
    if (otro) guardarVisto()
    e.chat = nombre
    if (otro) {
      const v = e.vistas.get(nombre)
      Object.assign(e, { mensajes: v?.mensajes || [], grupo: v?.grupo ?? null, fotos: v?.fotos || new Map(), pintado: '' })
      $('#wa-borrador').value = ''
      $('#wa-ind').value = ''
      $('#wa-resumen').innerHTML = ''
      $('#wa-ia').hidden = true
    }
    $('#wa-trabajo').classList.add('con-chat')
    for (const s of ['#wa-cabeza', '#wa-escribir']) $(s).hidden = false
    $('#wa-vacio').hidden = true
    crecer() // ya a la vista: escondida mide cero y salía aplastada
    $('#wa-titulo').textContent = nombre
    $('#wa-foto').textContent = inicialesWa(nombre)
    $('#wa-foto').style.setProperty('--tono', tonoWa(nombre))
    pintarLista(e.vistos)
    elegido(nombre)
    nota()
    // Si ya se había visto, sale al momento y lo nuevo se le agrega cuando llega.
    if (otro) e.mensajes.length ? (pintar(true), nota('Buscando mensajes nuevos…')) : (caja.innerHTML = '<p class="wa-dia">Abriendo…</p>')
    try {
      const r = await pedir({})
      if (turno !== e.turno) return
      // Pasaron tantos mensajes que no se juntan con lo de antes: se empieza de nuevo, sin dejar un hueco escondido.
      if (r.mensajes.length && !r.mensajes.some((m) => e.mensajes.some((x) => x.id === m.id))) e.mensajes = []
      recibir(r)
      nota()
      pintar(true)
      const c = e.lista.find((x) => x.nombre === nombre)
      if (c?.noLeidos) (c.noLeidos = 0), pintarLista(e.vistos)
      seguir()
    } catch (er) {
      if (turno !== e.turno) return
      if (e.mensajes.length) nota(er.message)
      else caja.innerHTML = `<p class="wa-dia">${esc(er.message)}</p>`
    }
  }
  // Lo nuevo llega solo. Si alguien más del puesto (o la IA) abrió otro chat, no se lo quita: lo dice.
  function seguir() {
    clearTimeout(e.reloj)
    const turno = e.turno
    e.reloj = setTimeout(async () => {
      if (turno !== e.turno) return
      if (aLaVista()) {
        try {
          const r = await pedir({ abierto: true })
          if (turno !== e.turno) return
          if (r) {
            recibir(r)
            pintar()
            if ($('#wa-res').dataset.otro) (delete $('#wa-res').dataset.otro, nota())
          } else {
            $('#wa-res').dataset.otro = '1'
            $('#wa-res').innerHTML = 'Este WhatsApp está abierto en otro chat. <button type="button" class="enlace" data-volver>Volver a este</button>'
          }
          if (++e.vuelta % 4 === 0 && !buscado()) await cargarLista(true)
        } catch {}
      }
      if (turno === e.turno) seguir()
    }, CADA)
  }
  $('#wa-res').addEventListener('click', (ev) => ev.target.closest('[data-volver]') && abrirChat(e.chat))
  $('#wa-atras').addEventListener('click', () => $('#wa-trabajo').classList.remove('con-chat'))

  caja.addEventListener('click', async (ev) => {
    const f = ev.target.closest('[data-foto]')
    if (f) return f.classList.toggle('grande')
    const b = ev.target.closest('#wa-antes')
    if (!b) return
    const turno = e.turno
    b.disabled = true
    b.textContent = 'Buscando…'
    const alto = caja.scrollHeight - caja.scrollTop
    const cuantos = e.mensajes.length
    try {
      const r = await pedir({ antes: true, abierto: true, primero: e.mensajes.find((m) => m.id && m.tipo !== 'aviso')?.id || '' })
      if (turno !== e.turno) return
      if (r) recibir(r)
      e.pintado = ''
      pintar()
      caja.scrollTop = caja.scrollHeight - alto
      if (e.mensajes.length === cuantos) $('#wa-antes').textContent = 'No hay más por ahora'
    } catch (er) {
      nota(er.message)
      b.disabled = false
    }
  })

  // ---------- escribir ----------
  const texto = $('#wa-borrador')
  function crecer() {
    texto.style.height = 'auto'
    texto.style.height = `${Math.min(texto.scrollHeight + 2, 180)}px`
  }
  texto.addEventListener('input', crecer)
  texto.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' || ev.shiftKey || ev.isComposing || !matchMedia('(pointer: fine)').matches) return
    ev.preventDefault()
    $('#wa-escribir').requestSubmit()
  })
  // Enviar lo decide siempre la persona: con el botón o con Enter, nunca la IA.
  let enviando = false
  $('#wa-escribir').addEventListener('submit', async (ev) => {
    ev.preventDefault()
    const t = texto.value.trim()
    const chat = e.chat
    if (!t || !chat || enviando) return
    enviando = true
    texto.disabled = $('#wa-enviar').disabled = true
    nota('Enviando…')
    try {
      await api('POST', ruta('enviar'), { chat, texto: t })
      if (e.chat === chat) {
        texto.value = ''
        crecer()
        nota()
        const turno = e.turno
        const r = await pedir({ abierto: true }).catch(() => null)
        if (r && turno === e.turno) (recibir(r), pintar(true))
      }
    } catch (er) {
      nota(`No se envió: ${er.message}`)
    }
    enviando = false
    texto.disabled = $('#wa-enviar').disabled = false
    texto.focus()
  })

  // ---------- ayuda de la IA ----------
  $('#wa-ayuda').addEventListener('click', () => {
    $('#wa-ia').hidden = !$('#wa-ia').hidden
    $('#wa-ayuda').setAttribute('aria-expanded', !$('#wa-ia').hidden)
    if (!$('#wa-ia').hidden) $('#wa-ind').focus()
  })
  $('#wa-ia').addEventListener('submit', (ev) => {
    ev.preventDefault()
    const chat = e.chat
    ocupado($('#wa-redactar'), 'Redactando…', async () => {
      const r = await api('POST', ruta('redactar'), { chat, indicaciones: $('#wa-ind').value })
      if (e.chat !== chat) return
      texto.value = r.borrador
      crecer()
      nota('Revísalo y corrígelo antes de enviar.')
      texto.focus()
    })
  })
  $('#wa-resumir').addEventListener('click', (ev) => {
    const chat = e.chat
    ocupado(ev.currentTarget, 'Resumiendo…', async () => {
      const r = await api('POST', ruta('resumir'), { chat })
      if (e.chat !== chat) return
      const fotos = r.imagenes?.length ? `<details><summary class="tenue">${r.imagenes.length} foto(s) del chat leídas</summary>${r.imagenes.map((t) => `<pre>${esc(t)}</pre>`).join('')}</details>` : ''
      $('#wa-resumen').innerHTML = `<div class="aviso"><button type="button" class="enlace" data-quitar>Cerrar resumen</button>${md(r.resumen)}${fotos}</div>`
    })
  })
  $('#wa-resumen').addEventListener('click', (ev) => ev.target.closest('[data-quitar]') && ($('#wa-resumen').innerHTML = ''))

  function limpiar() {
    e.turno++
    clearTimeout(e.reloj)
    e.vez = (e.vez || 0) + 1
    Object.assign(e, { lista: [], fin: false, trayendo: false, vistos: [], chat: null, mensajes: [], grupo: null, pintado: '', fotos: new Map() })
    e.vistas.clear()
    for (const s of ['#wa-chats', '#wa-mensajes', '#wa-resumen']) $(s).innerHTML = ''
    for (const s of ['#wa-cabeza', '#wa-escribir', '#wa-ia']) $(s).hidden = true
    $('#wa-vacio').hidden = false
    $('#wa-buscar').value = texto.value = ''
    $('#wa-trabajo').classList.remove('con-chat')
    nota()
    elegido(null)
  }
  return {
    limpiar,
    async mostrar() {
      await cargarLista(e.lista.length > 0)
      if (e.chat) seguir()
    },
  }
}
