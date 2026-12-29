// La pestaña WhatsApp como un WhatsApp normal (1.52): lista a la izquierda, plática en globos y la caja abajo.
// Vincular, elegir el puesto y compartir grupos siguen en app.js.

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

const dibujo = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`
const TOCAR = dibujo('<path d="M8 5l11 7-11 7z" fill="currentColor"/>')
const HOJA = dibujo('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>')
const BAJAR = dibujo('<path d="M12 4v11m-5-5 5 5 5-5M5 20h14"/>')

// Lo que lleva un mensaje además del texto (1.53.2). listo = { url, tipo, nombre } si ya se trajo, { cargando } o { error }.
export function medioWa(m, src, listo, esc) {
  if (!m.tipo) return ''
  const id = `data-medio="${esc(m.id)}"`
  const falla = listo?.error ? `<em class="wa-falla">${esc(listo.error)}</em>` : ''
  const espera = listo?.cargando ? '<span class="wa-cargando" role="status">Cargando…</span>' : ''
  if (m.tipo === 'foto' || m.tipo === 'sticker') {
    const cual = listo?.url || src
    if (!cual) return listo ? espera + falla : `<button type="button" class="wa-ficha" ${id}>${BAJAR}<span>${SIN_VER[m.tipo]}</span></button>`
    return `<button type="button" class="wa-foto-chat${m.tipo === 'sticker' ? ' sticker' : ''}${m.borrosa && !listo?.url ? ' borrosa' : ''}" ${id} aria-label="Ver ${m.tipo === 'sticker' ? 'el sticker' : 'la foto'} en grande"><img src="${esc(cual)}" alt="${SIN_VER[m.tipo]}">${espera}</button>${falla}`
  }
  if (m.tipo === 'video') {
    if (listo?.url && /^video/.test(listo.tipo)) return `<video class="wa-video" data-vivo="${esc(m.id)}" src="${esc(listo.url)}" controls playsinline></video>`
    return `<button type="button" class="wa-foto-chat video" ${id} aria-label="Reproducir el video"${listo?.cargando ? ' disabled' : ''}>${src ? `<img src="${esc(src)}" alt="Video">` : '<span class="wa-sin-poster"></span>'}${espera || `<span class="wa-tocar">${TOCAR}</span>`}${m.dura ? `<small>${esc(m.dura)}</small>` : ''}</button>${falla}`
  }
  if (m.tipo === 'audio') {
    if (listo?.url && /^(audio|video)/.test(listo.tipo)) return `<audio class="wa-audio" data-vivo="${esc(m.id)}" src="${esc(listo.url)}" controls></audio>`
    return `<button type="button" class="wa-ficha" ${id}${listo?.cargando ? ' disabled' : ''}>${TOCAR}<span>Mensaje de voz${m.dura ? ` · ${esc(m.dura)}` : ''}</span>${espera}</button>${falla}`
  }
  if (m.tipo === 'archivo') {
    const nombre = m.texto || listo?.nombre || 'Archivo'
    return `<button type="button" class="wa-ficha archivo" ${id}${listo?.cargando ? ' disabled' : ''} aria-label="Descargar ${esc(nombre)}">${HOJA}<span><b>${esc(nombre)}</b>${m.peso ? `<small>${esc(m.peso)}</small>` : ''}</span>${espera || BAJAR}</button>${falla}`
  }
  return `<em>${SIN_VER[m.tipo] || ''}</em>`
}

export function globosWa(mensajes, { esc, fotos, grupo, medios = new Map() }) {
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
      const medio = medioWa(m, src, medios.get(m.id), esc)
      return `${r}<div class="wa-globo${m.mio ? ' mio' : ''}${nuevo ? ' nuevo' : ''}">${nuevo && quien && grupo !== false ? `<strong style="--tono:${tonoWa(quien)}">${esc(quien)}</strong>` : ''}${medio}${m.texto && m.tipo !== 'archivo' ? `<span>${conLigas(esc(m.texto))}</span>` : ''}<time>${esc(m.estado || m.hora)}</time></div>`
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
  const e = { lista: [], fin: false, trayendo: false, vistos: [], chat: null, mensajes: [], fotos: new Map(), medios: new Map(), vistas: new Map(), grupo: null, turno: 0, salen: [], pintado: '' }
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
      if (!callada) {
        const antes = await api('GET', ruta('chats?guardados=1')).catch(() => [])
        if (id !== idWa()) return
        if (antes.length) (e.lista = antes), pintarLista(antes)
      }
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
    const html = globosWa([...e.mensajes, ...e.salen.filter((m) => m.chat === e.chat)], { esc, fotos: e.fotos, grupo: e.grupo, medios: e.medios })
    if (html === e.pintado) return
    e.pintado = html
    const abajo = alFinal || caja.scrollHeight - caja.scrollTop - caja.clientHeight < 80
    // Un video o audio que se está oyendo sigue donde iba aunque llegue un mensaje.
    const vivos = new Map([...caja.querySelectorAll('[data-vivo]')].map((x) => [x.dataset.vivo, { x, sonaba: !x.paused }]))
    caja.innerHTML = `<button type="button" class="wa-antes" id="wa-antes">Ver mensajes anteriores</button>${html || '<p class="wa-dia">Sin mensajes.</p>'}`
    for (const n of caja.querySelectorAll('[data-vivo]')) {
      const v = vivos.get(n.dataset.vivo)
      if (!v) continue
      n.replaceWith(v.x)
      if (v.sonaba) v.x.play().catch(() => {})
    }
    for (const b of caja.querySelectorAll('.borrosa')) vigia.observe(b)
    if (!abajo) return
    const bajar = () => (caja.scrollTop = caja.scrollHeight)
    bajar()
    for (const i of caja.querySelectorAll('img')) i.addEventListener('load', bajar, { once: true })
  }
  // ---------- fotos, videos, audios y archivos ----------
  // Se piden de uno en uno: la página de WhatsApp es una sola para todo el puesto.
  let filaMedios = Promise.resolve()
  function traerMedio(m, { solo = false } = {}) {
    const ya = e.medios.get(m.id)
    if (ya?.url || ya?.cargando) return ya.promesa || Promise.resolve(ya)
    const [chat, medios] = [e.chat, e.medios]
    const poner = (x) => {
      medios.set(m.id, x)
      if (e.medios === medios) pintar()
      return x
    }
    const promesa = filaMedios.then(async () => {
      if (e.chat !== chat) return medios.delete(m.id), null // ya se fue a otro chat
      try {
        return poner(await api('POST', ruta('medio'), { chat, mensaje: m.id, tipo: m.tipo }))
      } catch (er) {
        return poner({ error: solo ? '' : er.message, fallo: true })
      }
    })
    filaMedios = promesa.catch(() => {})
    poner({ cargando: true, promesa })
    return promesa
  }
  // Las fotos que WhatsApp todavía enseña borrosas se piden solas al quedar a la vista.
  const vigia = new IntersectionObserver((l) => {
    for (const x of l) {
      if (!x.isIntersecting) continue
      vigia.unobserve(x.target)
      const m = e.mensajes.find((y) => y.id === x.target.dataset.medio)
      if (m && !e.medios.has(m.id)) traerMedio(m, { solo: true })
    }
  }, { root: caja })
  const descargar = (r) => {
    const a = Object.assign(document.createElement('a'), { href: `${r.url}?bajar=1`, download: r.nombre })
    document.body.append(a)
    a.click()
    a.remove()
  }
  const visor = $('#wa-visor')
  function verEnGrande(m, chica) {
    const img = visor.querySelector('img')
    img.src = e.medios.get(m.id)?.url || chica
    visor.showModal()
    visor.dataset.id = m.id
    const bajar = visor.querySelector('[data-bajar]')
    bajar.disabled = true
    traerMedio(m).then((r) => {
      if (visor.dataset.id !== m.id || !visor.open) return
      if (r?.url) (img.src = r.url), (bajar.disabled = false), (bajar.onclick = () => descargar(r))
    })
  }
  visor.addEventListener('click', (ev) => (ev.target === visor || ev.target.closest('[data-cerrar]')) && visor.close())
  async function tocarMedio(b) {
    const m = e.mensajes.find((x) => x.id === b.dataset.medio)
    if (!m) return
    if (e.medios.get(m.id)?.fallo) e.medios.delete(m.id)
    const img = b.querySelector('img')
    if ((m.tipo === 'foto' || m.tipo === 'sticker') && img) return verEnGrande(m, img.src)
    const chat = e.chat
    const r = await traerMedio(m)
    if (!r?.url || e.chat !== chat) return
    const vivo = [...caja.querySelectorAll('[data-vivo]')].find((x) => x.dataset.vivo === m.id)
    if (vivo) vivo.play().catch(() => {})
    else if (m.tipo !== 'foto' && m.tipo !== 'sticker') descargar(r) // un archivo, o un formato que aquí no se reproduce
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
    e.vistas.set(e.chat, { mensajes: e.mensajes.slice(-120), grupo: e.grupo, fotos: e.fotos, medios: e.medios })
    if (e.vistas.size > 12) e.vistas.delete(e.vistas.keys().next().value)
  }
  async function abrirChat(nombre) {
    const turno = ++e.turno
    const otro = e.chat !== nombre
    ronda++
    if (otro) guardarVisto()
    e.chat = nombre
    if (otro) {
      const v = e.vistas.get(nombre)
      Object.assign(e, { mensajes: v?.mensajes || [], grupo: v?.grupo ?? null, fotos: v?.fotos || new Map(), medios: v?.medios || new Map(), pintado: '' })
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
      seguir() // la primera vuelta trae lo que WhatsApp todavía no tenía cargado al abrir
    } catch (er) {
      if (turno !== e.turno) return
      if (e.mensajes.length) nota(er.message)
      else caja.innerHTML = `<p class="wa-dia">${esc(er.message)}</p>`
    }
  }
  // Lo nuevo llega solo (1.53.2): el servidor avisa en cuanto cambia algo, en vez de preguntar cada 6 segundos. Si alguien más
  // del puesto (o la IA) abrió otro chat, no se lo quita: lo dice.
  let ronda = 0
  const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
  async function seguir() {
    const mia = ++ronda
    const id = idWa()
    let [chat, lista] = ['', '']
    while (mia === ronda && id === idWa()) {
      if (!aLaVista()) {
        await dormir(800)
        continue
      }
      try {
        const { ahora } = await api('GET', ruta(`cambios?desde=${chat && `${chat}.${lista}`}`))
        if (mia !== ronda) return
        const [c, l] = String(ahora || '.').split('.')
        if (c !== chat && e.chat) await leerAbierto(mia)
        if (l !== lista && lista && !buscado()) await cargarLista(true)
        ;[chat, lista] = [c, l]
      } catch {
        await dormir(3000)
      }
    }
  }
  async function leerAbierto(mia) {
    const r = await pedir({ abierto: true })
    if (mia !== ronda) return
    if (r) {
      recibir(r)
      pintar()
      if ($('#wa-res').dataset.otro) (delete $('#wa-res').dataset.otro, nota())
    } else {
      $('#wa-res').dataset.otro = '1'
      $('#wa-res').innerHTML = 'Este WhatsApp está abierto en otro chat. <button type="button" class="enlace" data-volver>Volver a este</button>'
    }
  }
  $('#wa-res').addEventListener('click', (ev) => ev.target.closest('[data-volver]') && abrirChat(e.chat))
  $('#wa-atras').addEventListener('click', () => $('#wa-trabajo').classList.remove('con-chat'))

  caja.addEventListener('click', async (ev) => {
    const f = ev.target.closest('[data-medio]')
    if (f) return tocarMedio(f)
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
  // Sale en la plática al momento, con «Enviando…», y se puede seguir escribiendo: se mandan en orden, de uno en uno (1.53.2).
  let filaEnvios = Promise.resolve()
  $('#wa-escribir').addEventListener('submit', (ev) => {
    ev.preventDefault()
    const t = texto.value.trim()
    const chat = e.chat
    if (!t || !chat) return
    const hoy = new Date()
    const suyo = { id: `sale-${Date.now()}-${Math.random()}`, chat, texto: t, mio: true, tipo: '', autor: '', foto: null, estado: 'Enviando…', hora: '', fecha: `${hoy.getDate()}/${hoy.getMonth() + 1}/${hoy.getFullYear()}` }
    const donde = ruta('enviar')
    e.salen.push(suyo)
    texto.value = ''
    crecer()
    nota()
    pintar(true)
    texto.focus()
    filaEnvios = filaEnvios.then(async () => {
      try {
        await api('POST', donde, { chat, texto: t })
        const turno = e.turno
        const r = e.chat === chat ? await pedir({ abierto: true }).catch(() => null) : null
        if (r && turno === e.turno) recibir(r)
        e.salen = e.salen.filter((x) => x !== suyo)
      } catch (er) {
        suyo.estado = 'No se envió'
        if (e.chat === chat) {
          nota(`No se envió: ${er.message}`)
          if (!texto.value.trim()) (texto.value = t), (e.salen = e.salen.filter((x) => x !== suyo)), crecer() // de vuelta a la caja, para corregir o reintentar
        }
      }
      if (e.chat === chat) pintar(true)
    })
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
    ronda++
    e.salen = []
    e.vez = (e.vez || 0) + 1
    Object.assign(e, { lista: [], fin: false, trayendo: false, vistos: [], chat: null, mensajes: [], grupo: null, pintado: '', fotos: new Map(), medios: new Map() })
    if (visor.open) visor.close()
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
    hayLista: () => e.lista.length > 0,
    async mostrar() {
      await cargarLista(e.lista.length > 0)
      seguir()
    },
  }
}
