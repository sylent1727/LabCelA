// La pestaña WhatsApp como un WhatsApp normal (1.52): lista a la izquierda, plática en globos y la caja abajo.
// Vincular, elegir el puesto y compartir grupos siguen en app.js.

import { seEdita } from './documentos.js'
import { buscarCitado } from './citado.js'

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
// Dos que se llaman igual son dos chats: los distingue su llave (`chat`), no el nombre (1.54.2).
export const llaveWa = (c) => c.chat ?? c.nombre
export const nombreWa = (chat) => String(chat ?? '').split('\u2063')[0]
export const juntarChats = (frescos, antes) => {
  const cuantos = (l, n) => l.filter((c) => c.nombre === n).length
  const ya = new Set(frescos.map(llaveWa))
  return [...frescos, ...antes.filter((c) => !ya.has(llaveWa(c)) && cuantos(frescos, c.nombre) < (llaveWa(c) === c.nombre ? 1 : cuantos(antes, c.nombre)))]
}

export function diaWa(fecha, hoy = new Date()) {
  const texto = (d) => `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`
  if (fecha === texto(hoy)) return 'Hoy'
  if (fecha === texto(new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - 1))) return 'Ayer'
  return fecha
}

const SIN_VER = { audio: 'Mensaje de voz', video: 'Video', foto: 'Foto', sticker: 'Sticker', archivo: 'Archivo', otro: 'Este mensaje solo se ve en el teléfono' }
// *negritas*, _cursivas_ y ~tachado~, solo cuando rodean palabras completas (texto ya escapado).
const conFormato = (t) => [['\\*', 'b'], ['_', 'i'], ['~', 's']].reduce((x, [s, e]) => x.replace(new RegExp(`(^|[\\s(¡¿"*_~>])${s}([^\\s${s}](?:[^${s}\\n]*[^\\s${s}])?)${s}(?=$|[\\s).,;:!?"*_~<])`, 'g'), `$1<${e}>$2</${e}>`), t)
const conLigas = (t) => t.replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`)

const dibujo = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`
const TOCAR = dibujo('<path d="M8 5l11 7-11 7z" fill="currentColor"/>')
const HOJA = dibujo('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>')
const REIR = dibujo('<circle cx="12" cy="12" r="9"/><path d="M8.500 14.500a4.500 4.500 0 0 0 7 0M9 9.500v.01M15 9.500v.01"/>')
const RESPONDER = dibujo('<path d="M10 6 4 12l6 6"/><path d="M4 12h10a6 6 0 0 1 6 6v1"/>')
const PROHIBIDO = dibujo('<circle cx="12" cy="12" r="9"/><path d="m5.600 5.600 12.800 12.800"/>')
const VISTO = { espera: ['Enviando', '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>'], enviado: ['Enviado', '<path d="m5 13 4.500 4.500L19 7"/>'], entregado: ['Entregado', '<path d="m1.500 13 4.500 4.500L15 7M11 16l1.500 1.500L22 7"/>'], leido: ['Leído', '<path d="m1.500 13 4.500 4.500L15 7M11 16l1.500 1.500L22 7"/>'] }
export const palomitasWa = (v) => (VISTO[v] ? `<svg class="wa-visto ${v}" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="${VISTO[v][0]}">${VISTO[v][1]}</svg>` : '')
// Iniciales con la foto encima; si la foto no carga se quita y quedan las iniciales.
export const caraWa = (nombre, src, clase, esc) => `<span class="${clase}" style="--tono:${tonoWa(nombre)}" aria-hidden="true">${esc(inicialesWa(nombre))}${src ? `<img src="${esc(src)}" alt="" loading="lazy">` : ''}</span>`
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
    const nombre = m.archivo || m.texto || listo?.nombre || 'Archivo'
    return `<button type="button" class="wa-ficha archivo" ${id}${listo?.cargando ? ' disabled' : ''} aria-label="Descargar ${esc(nombre)}">${HOJA}<span><b>${esc(nombre)}</b>${m.peso ? `<small>${esc(m.peso)}</small>` : ''}</span>${espera || BAJAR}</button>${seEdita(nombre) ? `<button type="button" class="enlace wa-editar" data-editar-medio="${esc(m.id)}"${listo?.cargando ? ' disabled' : ''}>Abrir y editar</button>` : ''}${falla}`
  }
  return `<em>${SIN_VER[m.tipo] || ''}</em>`
}

export function globosWa(mensajes, { esc, fotos, grupo, medios = new Map(), cara = () => '' }) {
  let dia = ''
  let autor = null
  const caras = new Map(mensajes.filter((m) => m.cara && m.autor).map((m) => [m.autor, m.cara])) // WhatsApp la pone una vez por tanda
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
      const conNombre = nuevo && quien && grupo !== false
      const cita = m.cita ? `<button type="button" class="wa-cita" style="--tono:${tonoWa(m.cita.autor)}" data-cita="${esc(m.id)}"><b>${esc(m.cita.autor || 'Mensaje')}</b><span>${conFormato(esc(m.cita.texto || 'Foto o archivo'))}</span></button>` : ''
      const reac = m.reacciones ? `<button type="button" class="wa-reac" data-reaccionar="${esc(m.id)}" aria-label="Reacciones: ${esc(m.reacciones.cuales.join(' '))}">${esc(m.reacciones.cuales.join(''))}${m.reacciones.total > 1 ? `<small>${m.reacciones.total}</small>` : ''}</button>` : ''
      // Sin el identificador de WhatsApp (o todavía saliendo) no se le puede contestar.
      const acciones = m.borrado || !m.id || /^sale-|\|/.test(m.id) ? '' : `<span class="wa-acciones"><button type="button" data-reaccionar="${esc(m.id)}" aria-label="Reaccionar" title="Reaccionar">${REIR}</button><button type="button" data-responder="${esc(m.id)}" aria-label="Responder" title="Responder">${RESPONDER}</button></span>`
      const cuerpo = m.borrado ? `<em class="wa-borrado">${PROHIBIDO}${esc(m.texto || 'Se eliminó este mensaje.')}</em>` : m.texto && (m.tipo !== 'archivo' || (m.archivo && m.archivo !== m.texto)) ? `<span>${conFormato(conLigas(esc(m.texto)))}</span>` : ''
      const suelto = m.tipo === 'sticker' && !cita && !conNombre
      return `${r}<div class="wa-globo${m.mio ? ' mio' : ''}${nuevo ? ' nuevo' : ''}${reac ? ' con-reac' : ''}${suelto ? ' suelto' : ''}"${m.id ? ` data-m="${esc(m.id)}"` : ''}>${conNombre ? caraWa(quien, cara(caras.get(quien)), 'wa-cara', esc) + `<strong style="--tono:${tonoWa(quien)}">${esc(quien)}</strong>` : ''}${m.reenviado ? '<em class="wa-reenviado">Reenviado</em>' : ''}${cita}${m.borrado ? '' : medio}${cuerpo}<time>${m.editado ? 'Editado ' : ''}${esc(m.estado || m.hora)}${m.mio ? palomitasWa(m.visto) : ''}</time>${reac}${acciones}</div>`
    })
    .join('')
}

// Lo buscado, marcado en el resultado, sin importar acentos ni mayúsculas.
export function resaltado(texto, buscado, esc) {
  const llano = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const letras = [...texto]
  const plano = letras.map((l) => llano(l) || ' ')
  const marcas = letras.map(() => false)
  for (const w of llano(buscado).split(/\s+/).filter(Boolean)) {
    for (let i = 0; i < plano.length; i++) {
      let [k, junto] = [i, '']
      while (k < plano.length && junto.length < w.length) junto += plano[k++]
      if (junto.startsWith(w)) for (let q = i; q < k; q++) marcas[q] = true
    }
  }
  return letras.map((l, i) => `${marcas[i] && !marcas[i - 1] ? '<mark>' : ''}${esc(l)}${marcas[i] && !marcas[i + 1] ? '</mark>' : ''}`).join('')
}

// Los fijados van arriba aunque sean de otro día: se marcan, como en WhatsApp (1.56.7).
const PIN = '<svg class="wa-pin" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="Fijado"><path d="M8 4h8M9 4v6l-3 4h12l-3-4V4M12 14v6"/></svg>'
export function filasWa(chats, elegido, esc, cara = () => '') {
  return chats
    .map(
      (c, i) => `<li><button type="button" data-i="${i}" class="wa-fila${llaveWa(c) === elegido ? ' activa' : ''}"${llaveWa(c) === elegido ? ' aria-current="true"' : ''}>
        ${caraWa(c.nombre, cara(c.cara), 'wa-foto', esc)}
        <span class="wa-datos"><span><strong>${esc(c.nombre)}</strong><small${c.noLeidos ? ' class="con"' : ''}>${esc(c.hora)}</small></span>
        <span>${palomitasWa(c.visto)}<small>${esc(c.ultimo)}</small>${c.fijado ? PIN : ''}${c.noLeidos ? `<b aria-label="${c.noLeidos} sin leer">${c.noLeidos}</b>` : ''}</span></span></button></li>`,
    )
    .join('')
}

// Lo que se va escribiendo después de «@», justo antes del cursor (1.54.1). null = no está etiquetando.
export const arrobaDe = (texto, cursor) => /(?:^|\s)@([\p{L}\p{N}.'-]*(?: [\p{L}\p{N}.'-]*){0,3})$/u.exec(texto.slice(0, cursor))?.[1] ?? null
export function personasPara(lista, buscar) {
  const q = normal(buscar).trim()
  return lista.filter((n) => !q || normal(n).replace(/^\W+/, '').startsWith(q) || normal(n).includes(` ${q}`)).slice(0, 8)
}

const normal = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

export function iniciarVistaWa({ $, api, esc, md, idWa, ocupado, elegido, editar }) {
  const caja = $('#wa-mensajes')
  const e = { lista: [], fin: false, trayendo: false, vistos: [], chat: null, mensajes: [], fotos: new Map(), medios: new Map(), vistas: new Map(), grupo: null, turno: 0, salen: [], pintado: '', sinCara: new Set(), gente: '', cara: '', responde: null, stickers: [], personas: new Map(), menciones: new Set(), adjuntos: [] }
  const vista = Math.random().toString(36).slice(2) // esta pantalla: si abre otro chat, lo que pidió del anterior ya no se atiende
  const ruta = (r) => `/api/whatsapp/${idWa()}/${r}`
  const cara = (clave) => (clave && !e.sinCara.has(clave) ? ruta(`cara/${clave}`) : '')
  $('#wa-trabajo').addEventListener('error', (ev) => {
    if (!ev.target.matches?.('.wa-foto img, .wa-cara img')) return
    e.sinCara.add(ev.target.src.split('/').pop())
    ev.target.remove()
  }, true)
  const aLaVista = () => !$('#p-whatsapp').hidden && !$('#wa-trabajo').hidden && !document.hidden
  const nota = (t = '') => ($('#wa-res').textContent = t)

  // ---------- lista ----------
  function pintarLista(chats, vacio = 'Sin chats visibles.') {
    e.vistos = chats
    const mas = !buscado() && chats.length && !e.fin ? `<li><button type="button" class="wa-mas" id="wa-mas"${e.trayendo ? ' disabled' : ''}>${e.trayendo ? 'Trayendo más chats…' : 'Ver más chats'}</button></li>` : ''
    $('#wa-chats').innerHTML = chats.length ? filasWa(chats, e.chat, esc, cara) + mas : `<li class="tenue wa-nada">${vacio}</li>`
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
    if (b) abrirChat(llaveWa(e.vistos[b.dataset.i]))
  })

  // ---------- plática ----------
  function pintar(alFinal = false) {
    if (alFinal) dejarViejo()
    const html = globosWa(e.viejo || [...e.mensajes, ...e.salen.filter((m) => m.chat === e.chat)], { esc, fotos: e.fotos, grupo: e.grupo, medios: e.medios, cara })
    caja.classList.toggle('en-grupo', e.grupo !== false)
    if (html === e.pintado) return
    e.pintado = html
    const abajo = alFinal || caja.scrollHeight - caja.scrollTop - caja.clientHeight < 80
    // Un video o audio que se está oyendo sigue donde iba aunque llegue un mensaje.
    const vivos = new Map([...caja.querySelectorAll('[data-vivo]')].map((x) => [x.dataset.vivo, { x, sonaba: !x.paused }]))
    caja.innerHTML = `${e.viejo ? '' : '<button type="button" class="wa-antes" id="wa-antes">Ver mensajes anteriores</button>'}${html || '<p class="wa-dia">Sin mensajes.</p>'}`
    for (const n of caja.querySelectorAll('[data-vivo]')) {
      const v = vivos.get(n.dataset.vivo)
      if (!v) continue
      n.replaceWith(v.x)
      if (v.sonaba) v.x.play().catch(() => {})
    }
    for (const b of caja.querySelectorAll('.borrosa')) vigia.observe(b)
    if (!abajo || e.viejo) return
    const bajar = () => (caja.scrollTop = caja.scrollHeight)
    bajar()
    for (const i of caja.querySelectorAll('img')) i.addEventListener('load', bajar, { once: true })
  }
  // ---------- fotos, videos, audios y archivos ----------
  // Las que se piden solas van de una en una y le dejan el lugar a lo que alguien toque; lo que se toca se pide al momento (1.54.1).
  let filaMedios = Promise.resolve()
  function traerMedio(m, { solo = false } = {}) {
    const ya = e.medios.get(m.id)
    if (ya?.url || (ya?.cargando && (solo || !ya.solo))) return ya.promesa || Promise.resolve(ya)
    const [chat, medios] = [e.chat, e.medios]
    const poner = (x) => {
      medios.set(m.id, x)
      if (e.medios === medios) pintar()
      return x
    }
    const traer = async () => {
      try {
        for (let i = 0; ; i++) {
          if (e.chat !== chat) return medios.delete(m.id), null // ya se fue a otro chat
          const r = await api('POST', ruta('medio'), { chat, mensaje: m.id, tipo: m.tipo, solo: solo && i < 5 })
          if (!r.ocupado) return poner(r)
          await dormir(1500)
        }
      } catch (er) {
        return medios.get(m.id)?.url ? medios.get(m.id) : poner({ error: solo ? '' : er.message, fallo: true })
      }
    }
    const promesa = solo ? filaMedios.then(traer) : traer()
    if (solo) filaMedios = promesa.catch(() => {})
    poner({ cargando: true, promesa, solo })
    return promesa
  }
  // Las fotos que WhatsApp todavía enseña borrosas se piden solas al quedar a la vista.
  const vigia = new IntersectionObserver((l) => {
    for (const x of l) {
      if (!x.isIntersecting) continue
      vigia.unobserve(x.target)
      const m = mensaje(x.target.dataset.medio)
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
  // Una copia va a Documentos (1.58) y se abre ahí; la del chat no cambia.
  async function editarMedio(id) {
    const m = mensaje(id)
    const r = m && (await traerMedio(m))
    if (!r?.url) return
    const [, wa, clave] = /\/whatsapp\/([^/]+)\/medio\/([^/?]+)/.exec(r.url) || []
    try { await editar({ whatsapp: decodeURIComponent(wa), clave }) } catch (er) { nota(er.message) }
  }
  async function tocarMedio(b) {
    const m = mensaje(b.dataset.medio)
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
    if (r.gente !== undefined) e.gente = r.gente
    if (r.cara) e.cara = r.cara
    pintarCabeza()
  }
  function pintarCabeza() {
    const src = cara(e.cara || e.lista.find((x) => llaveWa(x) === e.chat)?.cara)
    const foto = $('#wa-foto')
    foto.style.setProperty('--tono', tonoWa(nombreWa(e.chat)))
    if (foto.dataset.src !== `${e.chat}|${src}`) {
      foto.dataset.src = `${e.chat}|${src}`
      foto.textContent = inicialesWa(nombreWa(e.chat))
      if (src) foto.append(Object.assign(new Image(), { src, alt: '' }))
    }
    $('#wa-gente').textContent = $('#wa-gente').title = e.gente || ''
  }
  const pedir = (x) => api('POST', ruta('ver'), { chat: e.chat, tengo: [...e.fotos.keys()].slice(-150), vista, turno: e.turno, ...x })

  // Los últimos chats vistos, solo en la memoria de esta página.
  function guardarVisto() {
    if (!e.chat || !e.mensajes.length) return
    e.vistas.delete(e.chat)
    e.vistas.set(e.chat, { mensajes: e.mensajes.slice(-120), grupo: e.grupo, fotos: e.fotos, medios: e.medios, gente: e.gente, cara: e.cara })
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
      Object.assign(e, { mensajes: v?.mensajes || [], grupo: v?.grupo ?? null, fotos: v?.fotos || new Map(), medios: v?.medios || new Map(), gente: v?.gente || '', cara: v?.cara || '', pintado: '' })
      responderA(null)
      ponerAdjuntos([])
      e.menciones.clear()
      cerrarPersonas()
      cerrarBusqueda()
      $('#wa-borrador').value = ''
      $('#wa-ind').value = ''
      $('#wa-resumen').innerHTML = ''
      $('#wa-ia').hidden = true
    }
    $('#wa-trabajo').classList.add('con-chat')
    for (const s of ['#wa-cabeza', '#wa-escribir']) $(s).hidden = false
    $('#wa-vacio').hidden = true
    crecer() // ya a la vista: escondida mide cero y salía aplastada
    $('#wa-titulo').textContent = nombreWa(nombre)
    pintarCabeza()
    pintarLista(e.vistos)
    elegido(nombre)
    nota()
    // Si ya se había visto, sale al momento y lo nuevo se le agrega cuando llega.
    let llego = false
    if (otro) e.mensajes.length ? (pintar(true), nota('Buscando mensajes nuevos…')) : (caja.innerHTML = '<p class="wa-dia">Abriendo…</p>')
    // Si el servidor ya lo había leído (para cualquiera del puesto), también sale al momento (1.54.1).
    if (otro && !e.mensajes.length)
      pedir({ rapido: true }).then((r) => {
        if (!r?.mensajes?.length || llego || turno !== e.turno) return
        recibir(r)
        nota('Buscando mensajes nuevos…')
        pintar(true)
      }, () => {})
    try {
      const r = await pedir({})
      llego = true
      if (turno !== e.turno) return
      // Pasaron tantos mensajes que no se juntan con lo de antes: se empieza de nuevo, sin dejar un hueco escondido.
      if (r.mensajes.length && !r.mensajes.some((m) => e.mensajes.some((x) => x.id === m.id))) e.mensajes = []
      recibir(r)
      nota()
      pintar(true)
      const c = e.lista.find((x) => llaveWa(x) === nombre)
      if (c?.noLeidos) (c.noLeidos = 0), pintarLista(e.vistos)
      seguir() // la primera vuelta trae lo que WhatsApp todavía no tenía cargado al abrir
    } catch (er) {
      if (turno !== e.turno) return
      if (e.mensajes.length) nota(er.message)
      else caja.innerHTML = `<p class="wa-dia">${esc(er.message)}</p>`
    }
  }
  // Lo nuevo llega solo (1.53.2): el servidor avisa en cuanto cambia algo, en vez de preguntar cada 6 segundos. Cada
  // persona del puesto ve el chat que quiera: el servidor sabe cuál mira cada quien y se turna solo (1.54).
  let ronda = 0
  const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
  async function seguir() {
    const mia = ++ronda
    const id = idWa()
    let desde = ''
    const chat = e.chat
    while (mia === ronda && id === idWa()) {
      if (!aLaVista()) {
        await dormir(800)
        continue
      }
      try {
        const r = await api('GET', ruta(`cambios?desde=${encodeURIComponent(desde)}&chat=${encodeURIComponent(chat || '')}`))
        if (mia !== ronda) return
        if (r.chat && chat) {
          const v = await pedir({ abierto: true })
          if (mia !== ronda) return
          recibir(v)
          pintar()
        }
        if (r.lista && desde && !buscado()) await cargarLista(true)
        desde = r.ahora || ''
      } catch {
        await dormir(3000)
      }
    }
  }
  $('#wa-atras').addEventListener('click', () => $('#wa-trabajo').classList.remove('con-chat'))

  caja.addEventListener('click', async (ev) => {
    const ed = ev.target.closest('[data-editar-medio]')
    if (ed) return editarMedio(ed.dataset.editarMedio)
    const f = ev.target.closest('[data-medio]')
    if (f) return tocarMedio(f)
    const r = ev.target.closest('[data-reaccionar]')
    if (r) return elegirReaccion(r, mensaje(r.dataset.reaccionar))
    const a = ev.target.closest('[data-responder]')
    if (a) return responderA(mensaje(a.dataset.responder))
    const c = ev.target.closest('[data-cita]')
    if (c) return irAlCitado(mensaje(c.dataset.cita), c)
    // En el teléfono no hay ratón: un toque al globo enseña «Reaccionar» y «Responder».
    const g = ev.target.closest('.wa-globo')
    for (const x of caja.querySelectorAll('.elegido')) if (x !== g) x.classList.remove('elegido')
    if (g && !ev.target.closest('a, button, video, audio')) g.classList.toggle('elegido')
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

  // ---------- buscar dentro del chat (1.57) ----------
  // Lo hace el buscador de WhatsApp: encuentra lo de hace meses. Un resultado enseña los mensajes de ese día (e.viejo) sin
  // perder los recientes; se regresa con el botón, al mandar algo o al abrir otro chat.
  const panel = $('#wa-busqueda')
  const cuadro = $('#wa-busqueda-texto')
  const hallados = $('#wa-busqueda-lista')
  let [relojEnChat, vezBusca, resultados] = [0, 0, []]
  function dejarViejo() {
    e.viejo = null
    $('#wa-reciente').hidden = true
  }
  function cerrarBusqueda() {
    vezBusca++
    clearTimeout(relojEnChat)
    panel.hidden = true
    $('#wa-lupa').setAttribute('aria-expanded', 'false')
    cuadro.value = hallados.innerHTML = ''
    dejarViejo()
  }
  const alReciente = () => (dejarViejo(), (e.pintado = ''), pintar(true))
  $('#wa-lupa').addEventListener('click', () => {
    if (!panel.hidden) return cerrarBusqueda(), alReciente()
    panel.hidden = false
    $('#wa-lupa').setAttribute('aria-expanded', 'true')
    cuadro.focus()
  })
  $('#wa-busqueda-cerrar').addEventListener('click', () => (cerrarBusqueda(), alReciente(), $('#wa-lupa').focus()))
  $('#wa-reciente').addEventListener('click', alReciente)
  const buscarAqui = async () => {
    const t = cuadro.value.trim()
    const mia = ++vezBusca
    clearTimeout(relojEnChat)
    if (t.length < 2) return void (hallados.innerHTML = '')
    hallados.innerHTML = '<p class="tenue">Buscando…</p>'
    try {
      const r = await api('POST', ruta('buscar-en'), { chat: e.chat, texto: t })
      if (mia !== vezBusca) return
      resultados = r.resultados
      hallados.innerHTML = resultados.length
        ? resultados.map((x, i) => `<button type="button" class="wa-hallado" data-hallado="${i}"><small>${esc(x.fecha)}</small><span>${resaltado(x.texto, t, esc)}</span></button>`).join('') + (r.fin ? '' : '<p class="tenue">Hay más. Agrega otra palabra para acercarte.</p>')
        : '<p class="tenue">No se encontraron mensajes.</p>'
    } catch (er) {
      if (mia === vezBusca) hallados.innerHTML = `<p class="tenue">${esc(er.message)}</p>`
    }
  }
  cuadro.addEventListener('input', () => {
    clearTimeout(relojEnChat)
    relojEnChat = setTimeout(buscarAqui, 700)
  })
  cuadro.addEventListener('keydown', (ev) => ev.key === 'Enter' && (ev.preventDefault(), buscarAqui()))
  panel.addEventListener('keydown', (ev) => ev.key === 'Escape' && (ev.stopPropagation(), cerrarBusqueda(), alReciente()))
  hallados.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-hallado]')
    const x = b && resultados[b.dataset.hallado]
    if (!x || hallados.classList.contains('yendo')) return
    const [turno, mia] = [e.turno, vezBusca]
    for (const o of hallados.querySelectorAll('.activo')) o.classList.remove('activo')
    b.classList.add('activo')
    hallados.classList.add('yendo')
    nota('Abriendo ese mensaje…')
    try {
      const r = await api('POST', ruta('buscar-en'), { chat: e.chat, texto: cuadro.value.trim(), ir: x })
      if (turno !== e.turno || mia !== vezBusca) return
      for (const m of r.mensajes) if (m.foto?.datos) (e.fotos.set(m.foto.clave, m.foto.datos), delete m.foto.datos)
      e.viejo = r.mensajes
      e.pintado = ''
      pintar()
      nota()
      $('#wa-reciente').textContent = `Mensajes de: ${x.fecha}. Volver a lo más reciente`
      $('#wa-reciente').hidden = false
      if (panel.offsetWidth > panel.parentElement.clientWidth * 0.8) panel.hidden = true // en el teléfono taparía el mensaje
      const g = [...caja.querySelectorAll('[data-m]')].find((o) => o.dataset.m === r.id)
      const ir = () => g?.isConnected && g.scrollIntoView({ block: 'center' })
      ir()
      setTimeout(ir, 300)
      g?.classList.add('resaltado')
      setTimeout(() => g?.classList.remove('resaltado'), 2200)
    } catch (er) {
      if (turno === e.turno) nota(er.message)
    } finally {
      hallados.classList.remove('yendo')
    }
  })

  // ---------- responder y reaccionar (1.54) ----------
  const mensaje = (id) => (e.viejo || e.mensajes).find((m) => m.id === id) || e.mensajes.find((m) => m.id === id)
  const enCorto = (m) => m.texto || SIN_VER[m.tipo] || 'Mensaje'
  function responderA(m) {
    const abajo = caja.scrollHeight - caja.scrollTop - caja.clientHeight < 80
    e.responde = m || null
    $('#wa-cita').hidden = !m
    if (abajo) caja.scrollTop = caja.scrollHeight // la cita le quita alto a la plática
    if (!m) return
    $('#wa-cita').style.setProperty('--tono', tonoWa(m.mio ? 'Tú' : m.autor || nombreWa(e.chat)))
    $('#wa-cita b').textContent = m.mio ? 'Tú' : m.autor || nombreWa(e.chat)
    $('#wa-cita span').textContent = enCorto(m)
    texto.focus()
  }
  $('#wa-cita button').addEventListener('click', () => (responderA(null), texto.focus()))
  caja.addEventListener('dblclick', (ev) => {
    const g = ev.target.closest('[data-m]')
    const m = g && !ev.target.closest('a, button, video, audio') && g.querySelector('[data-responder]') && mensaje(g.dataset.m)
    if (m) (getSelection().removeAllRanges(), responderA(m))
  })
  // Va al mensaje citado; si todavía no está aquí, sube por la plática hasta encontrarlo (1.54.1).
  async function irAlCitado(m, boton) {
    if (!m?.cita || boton.disabled) return
    if (e.viejo) (dejarViejo(), (e.pintado = ''), pintar(true))
    const suyo = () => buscarCitado(e.mensajes.slice(0, e.mensajes.findIndex((x) => x.id === m.id)), m.cita)
    let cual = suyo()
    const cerca = !!cual
    if (!cual) {
      const turno = e.turno
      boton.disabled = true
      nota('Buscando ese mensaje…')
      try {
        const r = await pedir({ antes: true, abierto: true, hasta: { id: m.id, ...m.cita } })
        if (turno !== e.turno) return
        const alto = caja.scrollHeight - caja.scrollTop
        recibir(r)
        e.pintado = ''
        pintar()
        caja.scrollTop = caja.scrollHeight - alto
        cual = suyo()
        nota(cual ? '' : 'No encontré ese mensaje: puede ser muy viejo o estar eliminado.')
      } catch (er) {
        if (turno === e.turno) nota(er.message), (boton.disabled = false)
        return
      }
    }
    const ir = (behavior) => {
      const g = cual && [...caja.querySelectorAll('[data-m]')].find((x) => x.dataset.m === cual.id)
      g?.scrollIntoView({ block: 'center', behavior })
      return g
    }
    const g = ir(cerca ? 'smooth' : 'auto')
    if (!g) return
    if (!cerca) setTimeout(() => ir('auto'), 300) // las fotos que van cargando mueven lo de abajo
    g.classList.add('resaltado')
    setTimeout(() => g.classList.remove('resaltado'), 2200)
  }
  const globito = $('#wa-emojis')
  function abrirJunto(caja2, boton) {
    caja2.showPopover()
    const [b, c] = [boton.getBoundingClientRect(), caja2.getBoundingClientRect()]
    caja2.style.left = `${Math.max(8, Math.min(b.left + b.width / 2 - c.width / 2, innerWidth - c.width - 8))}px`
    caja2.style.top = `${b.top - c.height - 8 > 8 ? b.top - c.height - 8 : Math.min(b.bottom + 8, innerHeight - c.height - 8)}px`
  }
  function elegirReaccion(boton, m) {
    if (!m) return
    globito.dataset.m = m.id
    abrirJunto(globito, boton)
  }
  globito.addEventListener('click', async (ev) => {
    const emoji = ev.target.closest('button')?.textContent
    const m = mensaje(globito.dataset.m)
    if (!emoji || !m) return
    globito.hidePopover()
    const [chat, turno, antes] = [e.chat, e.turno, m.reacciones]
    // Se ve al momento; lo que diga WhatsApp después es lo que queda.
    const cuales = [...new Set([...(antes?.cuales || []), emoji])]
    m.reacciones = { cuales, total: (antes?.total || 0) + (antes?.cuales.includes(emoji) ? 0 : 1) }
    pintar()
    try {
      await api('POST', ruta('reaccionar'), { chat, mensaje: m.id, emoji })
      const r = turno === e.turno ? await pedir({ abierto: true }).catch(() => null) : null
      if (r && turno === e.turno) (recibir(r), pintar())
    } catch (er) {
      m.reacciones = antes
      if (e.chat === chat) (nota(er.message), pintar())
    }
  })

  // ---------- stickers (1.54) ----------
  const cajaSt = $('#wa-stickers')
  const pintarSt = (aviso = '') => (cajaSt.innerHTML = `<p class="tenue">${esc(aviso || 'Recientes y favoritos de este WhatsApp')}</p><div>${e.stickers.map((s) => `<button type="button" data-st="${esc(s.clave)}" aria-label="Mandar este sticker"><img src="${esc(s.url)}" alt="Sticker"></button>`).join('')}</div>`)
  $('#wa-sticker').addEventListener('click', async (ev) => {
    if (!e.chat) return
    const id = idWa()
    if (e.stickersDe !== id) (e.stickersDe = id), (e.stickers = await api('GET', ruta('stickers?guardados=1')).catch(() => []))
    pintarSt(e.stickers.length ? '' : 'Trayendo los stickers de WhatsApp…')
    abrirJunto(cajaSt, ev.target.closest('button') || $('#wa-sticker'))
    try {
      const l = await api('GET', ruta(`stickers?chat=${encodeURIComponent(e.chat)}`))
      if (id !== idWa()) return
      e.stickers = l
      pintarSt()
    } catch (er) {
      if (id === idWa()) pintarSt(er.message)
    }
    if (cajaSt.matches(':popover-open')) abrirJunto2()
  })
  const abrirJunto2 = () => {
    const [b, c] = [$('#wa-sticker').getBoundingClientRect(), cajaSt.getBoundingClientRect()]
    cajaSt.style.top = `${Math.max(8, b.top - c.height - 8)}px`
  }
  cajaSt.addEventListener('click', (ev) => {
    const s = e.stickers.find((x) => x.clave === ev.target.closest('[data-st]')?.dataset.st)
    if (!s || !e.chat) return
    cajaSt.hidePopover()
    const clave = `st:${s.clave}`
    e.fotos.set(clave, s.url)
    mandar({ tipo: 'sticker', foto: { clave }, texto: '' }, 'sticker', { clave: s.clave })
  })

  // ---------- fotos y archivos por mandar (1.56) ----------
  // Se eligen, se pegan o se arrastran; salen hasta que la persona le da Enviar, con lo que haya escrito como comentario.
  const MB = 1024 * 1024
  const pesoDe = (n) => (n >= MB ? `${(n / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} kB`)
  function ponerAdjuntos(l) {
    const caja = $('#wa-adjuntos')
    e.adjuntos = l
    caja.hidden = !l.length
    caja.innerHTML = l.map((x, i) => `<div>${x.url ? `<img src="${esc(x.url)}" alt="">` : HOJA}<span>${esc(x.archivo.name)}<small>${pesoDe(x.archivo.size)}</small></span><button type="button" data-quitar="${i}" aria-label="Quitar ${esc(x.archivo.name)}">&#10005;</button></div>`).join('')
  }
  function agregarArchivos(lista) {
    if (!e.chat || !lista.length) return
    const grandes = lista.filter((x) => x.size > 64 * MB)
    const buenos = lista.filter((x) => x.size && x.size <= 64 * MB)
    const caben = buenos.slice(0, 10 - e.adjuntos.length)
    ponerAdjuntos([...e.adjuntos, ...caben.map((archivo) => ({ archivo, url: /^image\/(jpeg|png|webp|gif)$/.test(archivo.type) ? URL.createObjectURL(archivo) : '' }))])
    nota(grandes.length ? `«${grandes[0].name}» pesa más de 64 MB: mándalo desde el teléfono.` : caben.length < buenos.length ? 'Se pueden mandar hasta 10 archivos a la vez.' : '')
    texto.focus()
  }
  $('#wa-adjuntos').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-quitar]')
    if (b) ponerAdjuntos(e.adjuntos.filter((_, i) => i !== Number(b.dataset.quitar)))
  })
  $('#wa-adjuntar').addEventListener('click', () => $('#wa-archivos').click())
  $('#wa-archivos').addEventListener('change', (ev) => {
    agregarArchivos([...ev.target.files])
    ev.target.value = ''
  })
  const zona = $('#wa-trabajo .wa-chat')
  const traeArchivos = (ev) => e.chat && [...(ev.dataTransfer?.types || [])].includes('Files')
  zona.addEventListener('dragover', (ev) => traeArchivos(ev) && (ev.preventDefault(), zona.classList.add('soltar')))
  zona.addEventListener('dragleave', (ev) => !zona.contains(ev.relatedTarget) && zona.classList.remove('soltar'))
  zona.addEventListener('drop', (ev) => {
    zona.classList.remove('soltar')
    if (!traeArchivos(ev)) return
    ev.preventDefault()
    agregarArchivos([...ev.dataTransfer.files])
  })
  async function subir(donde, archivo) {
    const r = await fetch(donde, { method: 'POST', headers: { 'x-mesa': '1', 'content-type': 'application/octet-stream', 'x-nombre': encodeURIComponent(archivo.name) }, body: archivo })
    const d = await r.json().catch(() => null)
    if (!r.ok || !d) throw new Error(d?.error || `no se pudo subir «${archivo.name}»`)
    return d.clave
  }
  function mandarArchivos(l, t, r) {
    const donde = ruta('subir')
    const chat = e.chat
    const [uno] = l
    const clave = `mio:${uno.url}`
    if (uno.url) e.fotos.set(clave, uno.url)
    const mas = l.length > 1 ? ` y ${l.length - 1} más` : ''
    mandar(
      uno.url ? { tipo: 'foto', foto: { clave }, texto: [t, mas && `(${l.length} archivos)`].filter(Boolean).join(' ') } : { tipo: 'archivo', archivo: uno.archivo.name + mas, peso: pesoDe(uno.archivo.size), foto: null, texto: t },
      'archivos', { texto: t, ...(r && { cita: r.id }) }, r,
      {
        preparar: async () => ({ claves: await Promise.all(l.map((x) => subir(donde, x.archivo))) }),
        // No salió: los archivos regresan a su lugar para reintentar.
        volver: () => e.chat === chat && !e.adjuntos.length && ponerAdjuntos(l),
      },
    )
  }

  // ---------- escribir ----------
  const texto = $('#wa-borrador')
  texto.addEventListener('paste', (ev) => {
    const l = [...(ev.clipboardData?.files || [])]
    if (!l.length || ev.clipboardData.getData('text/plain')) return // desde Excel viene texto con su imagen: se pega el texto
    ev.preventDefault()
    agregarArchivos(l)
  })
  function crecer() {
    texto.style.height = 'auto'
    texto.style.height = `${Math.min(texto.scrollHeight + 2, 180)}px`
  }
  texto.addEventListener('input', crecer)

  // Etiquetar con «@» (1.54.1): primero quienes han escrito aquí, y en cuanto llega, la lista completa que da WhatsApp.
  const cajaP = $('#wa-personas')
  let marcada = 0
  function cerrarPersonas() {
    if (cajaP.matches(':popover-open')) cajaP.hidePopover()
  }
  const conocidas = () => {
    const l = e.personas.get(e.chat)
    return l?.length ? l : [...new Set(e.mensajes.filter((m) => !m.mio && m.autor && !/^[+~]/.test(m.autor)).map((m) => m.autor).reverse())]
  }
  function ofrecerPersonas() {
    const q = e.chat && e.grupo !== false && document.activeElement === texto ? arrobaDe(texto.value, texto.selectionStart) : null
    if (q === null) return cerrarPersonas()
    if (!e.personas.has(e.chat)) {
      const chat = e.chat
      e.personas.set(chat, null) // ya se está pidiendo
      api('POST', ruta('personas'), { chat }).then((l) => {
        l.length ? e.personas.set(chat, l) : e.personas.delete(chat)
        if (l.length && e.chat === chat) ofrecerPersonas()
      }, () => e.personas.delete(chat))
    }
    const l = personasPara(conocidas(), q)
    const cargando = e.personas.get(e.chat) === null
    if (!l.length && !cargando) return cerrarPersonas()
    marcada = Math.min(marcada, Math.max(0, l.length - 1))
    cajaP.innerHTML = l.map((n, i) => `<button type="button" role="option" aria-selected="${i === marcada}" data-persona="${esc(n)}">${caraWa(n, '', 'wa-cara', esc)}<span>${esc(n)}</span></button>`).join('') + (cargando ? '<p class="tenue">Trayendo a todos los del grupo…</p>' : '')
    if (!cajaP.matches(':popover-open')) cajaP.showPopover()
    const [b, c] = [texto.getBoundingClientRect(), cajaP.getBoundingClientRect()]
    cajaP.style.left = `${Math.max(8, Math.min(b.left, innerWidth - c.width - 8))}px`
    cajaP.style.top = `${Math.max(8, b.top - c.height - 8)}px`
  }
  function ponerPersona(nombre) {
    const fin = texto.selectionStart
    const inicio = texto.value.lastIndexOf('@', fin - 1)
    texto.setRangeText(`@${nombre} `, inicio, fin, 'end')
    e.menciones.add(nombre)
    marcada = 0
    cerrarPersonas()
    crecer()
    texto.focus()
  }
  texto.addEventListener('input', () => ((marcada = 0), ofrecerPersonas()))
  texto.addEventListener('blur', cerrarPersonas)
  cajaP.addEventListener('mousedown', (ev) => ev.preventDefault()) // que la caja no pierda el teclado
  cajaP.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-persona]')
    if (b) ponerPersona(b.dataset.persona)
  })
  texto.addEventListener('keydown', (ev) => {
    const l = cajaP.matches(':popover-open') ? [...cajaP.querySelectorAll('[data-persona]')] : []
    if (l.length && !ev.isComposing) {
      const paso = { ArrowDown: 1, ArrowUp: -1 }[ev.key]
      if (paso) return ev.preventDefault(), (marcada = (marcada + paso + l.length) % l.length), ofrecerPersonas()
      if ((ev.key === 'Enter' && !ev.shiftKey) || ev.key === 'Tab') return ev.preventDefault(), ponerPersona(l[marcada].dataset.persona)
      if (ev.key === 'Escape') return ev.preventDefault(), cerrarPersonas()
    }
    if (ev.key === 'Escape' && e.responde) return responderA(null)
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
    const l = e.adjuntos
    if ((!t && !l.length) || !e.chat) return
    const r = e.responde
    const menciones = [...e.menciones].filter((n) => t.includes(`@${n}`))
    cerrarPersonas()
    texto.value = ''
    crecer()
    responderA(null)
    texto.focus()
    // Con archivos, lo escrito va de comentario; si etiqueta a alguien o es largo, va aparte como mensaje normal.
    if (l.length) {
      const aparte = menciones.length || t.length > 1000
      ponerAdjuntos([])
      mandarArchivos(l, aparte ? '' : t, r)
      if (!aparte) return
    }
    mandar({ tipo: '', texto: t, foto: null, ...(r && { cita: { autor: r.mio ? 'Tú' : r.autor || nombreWa(e.chat), texto: enCorto(r) } }) }, 'enviar', { texto: t, ...(r && { cita: r.id }), ...(menciones.length && { menciones }) }, r)
    texto.focus()
  })
  function mandar(como, que, cuerpo, r = null, { preparar, volver } = {}) {
    const chat = e.chat
    const t = cuerpo.texto
    const hoy = new Date()
    const suyo = { id: `sale-${Date.now()}-${Math.random()}`, chat, mio: true, autor: '', visto: 'espera', hora: hoy.toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' }), fecha: `${hoy.getDate()}/${hoy.getMonth() + 1}/${hoy.getFullYear()}`, ...como }
    const donde = ruta(que)
    // Lo que se está viendo: el servidor comprueba que ese sea el chat abierto antes de mandar (1.54.2).
    const vistos = e.mensajes.filter((m) => m.id && !m.id.includes('|') && m.tipo !== 'aviso').slice(-40).map((m) => m.id)
    e.salen.push(suyo)
    nota()
    pintar(true)
    filaEnvios = filaEnvios.then(async () => {
      try {
        await api('POST', donde, { chat, vistos, ...cuerpo, ...(preparar && (await preparar())) })
        const turno = e.turno
        const v = e.chat === chat ? await pedir({ abierto: true }).catch(() => null) : null
        if (v && turno === e.turno) recibir(v)
        e.salen = e.salen.filter((x) => x !== suyo)
      } catch (er) {
        suyo.estado = 'No se envió'
        suyo.visto = ''
        if (!t || volver) e.salen = e.salen.filter((x) => x !== suyo)
        volver?.()
        if (e.chat === chat) {
          nota(`No se envió: ${er.message}`)
          // De vuelta a la caja (con lo que contestaba), para corregir o reintentar.
          if (t && !texto.value.trim()) (texto.value = t), (e.salen = e.salen.filter((x) => x !== suyo)), responderA(r), crecer()
        }
      }
      if (e.chat === chat) pintar(true)
    })
  }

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
    e.personas.clear()
    ponerAdjuntos([])
    e.menciones.clear()
    cerrarPersonas()
    cerrarBusqueda()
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
