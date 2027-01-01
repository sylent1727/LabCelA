// La pestaña WhatsApp como un WhatsApp normal (1.52): lista a la izquierda, plática en globos y la caja abajo.
// Vincular, elegir el puesto y compartir grupos siguen en app.js.

import { seEdita } from './documentos.js'
import { buscarCitado } from './citado.js'
import { anteponer, conId, unirMensajes } from './juntar.js'
export { unirMensajes }

export const inicialesWa = (nombre) => {
  const n = String(nombre || '').trim()
  if (/^\+?[\d\s()-]+$/.test(n)) return n.replace(/\D/g, '').slice(-2)
  const palabras = n.match(/[\p{L}\p{N}]+/gu) || []
  return ((palabras[0]?.[0] || '#') + (palabras[1]?.[0] || '')).toUpperCase()
}
export const tonoWa = (nombre) => [...String(nombre || '')].reduce((a, c) => (a * 31 + c.codePointAt(0)) % 360, 7)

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
const MAS = dibujo('<path d="M5 12v.01M12 12v.01M19 12v.01" stroke-width="2.800"/>')
const PAUSA = dibujo('<path d="M7 5h3v14H7zM14 5h3v14h-3z" fill="currentColor" stroke="none"/>')
// La onda de un mensaje de voz: WhatsApp no da la de verdad; es un dibujo, distinto en cada mensaje.
function onda(id) {
  let h = 7
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0
  let d = ''
  for (let i = 0; i < 42; i++) {
    h = (h * 1103515245 + 12345) >>> 0
    const a = 1.5 + ((h >>> 16) % 100) / 100 * 8.5 * (0.45 + 0.55 * Math.abs(Math.sin(i / 4 + (h % 3))))
    d += `M${i * 4 + 2} ${(12 - a).toFixed(1)}v${(a * 2).toFixed(1)}`
  }
  const svg = `<svg viewBox="0 0 168 24" preserveAspectRatio="none" aria-hidden="true"><path d="${d}"/></svg>`
  return `<span class="wa-onda">${svg}${svg}</span>`
}
// Un archivo se reconoce por su color y su terminación.
const COLOR = [[/^pdf$/i, '#d3302f'], [/^(xlsx?|csv|ods)$/i, '#1d7044'], [/^(docx?|odt|txt|rtf)$/i, '#2b5cb0'], [/^(pptx?|odp)$/i, '#c2491d']]
const sello = (nombre, esc) => { const t = /\.(\w{2,4})$/.exec(nombre)?.[1]; return t ? `<i class="wa-sello" style="background:${COLOR.find(([rx]) => rx.test(t))?.[1] || '#64696b'}" aria-hidden="true">${esc(t.toUpperCase())}</i>` : HOJA }
// El tamaño con que se ve se sabe desde antes de que cargue: así la plática no brinca.
const medida = (f) => { if (!f?.ancho || !f.alto) return ''; const k = Math.min(330 / f.ancho, 340 / f.alto); return ` style="width:${Math.round(Math.max(f.ancho * k, 120))}px;aspect-ratio:${f.ancho}/${f.alto}"` }
const BAJAR = dibujo('<path d="M12 4v11m-5-5 5 5 5-5M5 20h14"/>')

// Lo que lleva un mensaje además del texto (1.53.2). listo = { url, tipo, nombre } si ya se trajo, { cargando } o { error }.
export function medioWa(m, src, listo, esc, fotos) {
  if (!m.tipo) return ''
  const id = `data-medio="${esc(m.id)}"`
  const falla = listo?.error ? `<em class="wa-falla">${esc(listo.error)}</em>` : ''
  const espera = listo?.cargando ? '<span class="wa-cargando" role="status">Cargando…</span>' : ''
  if (m.album) {
    const faltan = m.total - m.album.length
    return `<div class="wa-album de-${Math.min(4, m.album.length)}">${m.album.map((x, i) => {
      const s = x.foto && fotos?.get(x.foto.clave)
      const ultima = faltan > 0 && i === m.album.length - 1
      return `<button type="button" ${id} data-n="${i + 1}" aria-label="Ver ${x.tipo === 'video' ? 'el video' : 'la foto'} ${i + 1} de ${m.total}">${s ? `<img src="${esc(s)}" alt="">` : ''}${ultima ? `<b>+${faltan}</b>` : x.tipo === 'video' ? `<span class="wa-tocar">${TOCAR}</span>` : ''}${m.album.length > 2 && !ultima && i < m.album.length - 1 ? `<small>${esc(m.hora)}</small>` : ''}</button>`
    }).join('')}</div>`
  }
  if (m.tipo === 'foto' || m.tipo === 'sticker') {
    const cual = listo?.url || src
    if (!cual) return listo ? espera + falla : `<button type="button" class="wa-ficha" ${id}>${BAJAR}<span>${SIN_VER[m.tipo]}</span></button>`
    return `<button type="button" class="wa-foto-chat${m.tipo === 'sticker' ? ' sticker' : ''}${m.borrosa && !listo?.url ? ' borrosa' : ''}" ${id} aria-label="Ver ${m.tipo === 'sticker' ? 'el sticker' : 'la foto'} en grande"><img src="${esc(cual)}" alt="${SIN_VER[m.tipo]}"${m.tipo === 'foto' ? medida(m.foto) : ''}>${espera}</button>${falla}`
  }
  if (m.tipo === 'video') {
    if (listo?.url && /^video/.test(listo.tipo)) return `<video class="wa-video" data-vivo="${esc(m.id)}" src="${esc(listo.url)}" controls playsinline></video>`
    return `<button type="button" class="wa-foto-chat video" ${id} aria-label="Reproducir el video"${listo?.cargando ? ' disabled' : ''}>${src ? `<img src="${esc(src)}" alt="Video"${medida(m.foto)}>` : '<span class="wa-sin-poster"></span>'}${espera || `<span class="wa-tocar">${TOCAR}</span>`}${m.dura ? `<small>${esc(m.dura)}</small>` : ''}</button>${falla}`
  }
  if (m.tipo === 'audio') {
    if (listo?.url && /^(audio|video)/.test(listo.tipo)) return `<div class="wa-voz"><button type="button" data-voz aria-label="Reproducir">${TOCAR}${PAUSA}</button><span class="wa-linea">${onda(m.id)}<input type="range" min="0" max="100" step="0.5" value="0" aria-label="Avanzar en el mensaje de voz"></span><small>${esc(m.dura || '0:00')}</small><button type="button" class="wa-rapido" data-rapido aria-label="Velocidad">1×</button><audio data-vivo="${esc(m.id)}" src="${esc(listo.url)}" preload="metadata"></audio></div>`
    return `<button type="button" class="wa-voz" ${id}${listo?.cargando ? ' disabled' : ''} aria-label="Reproducir el mensaje de voz${m.dura ? ` de ${esc(m.dura)}` : ''}"><span class="wa-play">${TOCAR}</span><span class="wa-linea">${onda(m.id)}</span><small>${esc(m.dura || '')}</small>${espera}</button>${falla}`
  }
  if (m.tipo === 'archivo') {
    const nombre = m.archivo || m.texto || listo?.nombre || 'Archivo'
    return `<button type="button" class="wa-ficha archivo${src ? ' con-vista' : ''}" ${id}${listo?.cargando ? ' disabled' : ''} aria-label="Descargar ${esc(nombre)}">${src ? `<img src="${esc(src)}" alt="">` : ''}${sello(nombre, esc)}<span><b>${esc(nombre)}</b>${m.peso ? `<small>${esc(m.peso.replace(/\s*•\s*/g, ' • '))}</small>` : ''}</span>${espera || BAJAR}</button>${seEdita(nombre) ? `<button type="button" class="enlace wa-editar" data-editar-medio="${esc(m.id)}"${listo?.cargando ? ' disabled' : ''}>Abrir y editar</button>` : ''}${falla}`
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
        r += `<div class="wa-dia fecha">${esc(diaWa(m.fecha))}</div>`
      }
      if (m.tipo === 'aviso') return `${r}<div class="wa-dia">${esc(m.texto)}</div>`
      const quien = m.mio ? '' : m.autor || ''
      const nuevo = autor !== (m.mio ? 'yo' : quien)
      autor = m.mio ? 'yo' : quien
      const src = m.foto && fotos.get(m.foto.clave)
      const medio = medioWa(m, src, medios.get(m.id), esc, fotos)
      const conNombre = nuevo && quien && grupo !== false
      const cita = m.cita ? `<button type="button" class="wa-cita" style="--tono:${tonoWa(m.cita.autor)}" data-cita="${esc(m.id)}"><b>${esc(m.cita.autor || 'Mensaje')}</b><span>${conFormato(esc(m.cita.texto || 'Foto o archivo'))}</span></button>` : ''
      const reac = m.reacciones ? `<button type="button" class="wa-reac" data-reaccionar="${esc(m.id)}" aria-label="Reacciones: ${esc(m.reacciones.cuales.join(' '))}">${esc(m.reacciones.cuales.join(''))}${m.reacciones.total > 1 ? `<small>${m.reacciones.total}</small>` : ''}</button>` : ''
      // Sin el identificador de WhatsApp (o todavía saliendo) no se le puede contestar.
      const acciones = m.borrado || !m.id || /^sale-|\|/.test(m.id) ? '' : `<span class="wa-acciones"><button type="button" data-reaccionar="${esc(m.id)}" aria-label="Reaccionar" title="Reaccionar">${REIR}</button><button type="button" data-responder="${esc(m.id)}" aria-label="Responder" title="Responder">${RESPONDER}</button><button type="button" data-mas="${esc(m.id)}" aria-label="Más opciones" title="Reenviar o eliminar">${MAS}</button></span>`
      const cuerpo = m.borrado ? `<em class="wa-borrado">${PROHIBIDO}${esc(m.texto || 'Se eliminó este mensaje.')}</em>` : m.texto && (m.tipo !== 'archivo' || (m.archivo && m.archivo !== m.texto)) ? `<span>${conFormato(conLigas(esc(m.texto)))}</span>` : ''
      const suelto = m.tipo === 'sticker' && !cita && !conNombre
      // Una foto sin comentario lleva su hora encima, como en WhatsApp.
      const sobre = !m.borrado && !m.texto && ((m.tipo === 'foto' && (m.album ? m.album.length > 2 : src || medios.get(m.id)?.url)) || (m.tipo === 'video' && !medios.get(m.id)?.url))
      return `${r}<div class="wa-globo${m.mio ? ' mio' : ''}${nuevo ? ' nuevo' : ''}${reac ? ' con-reac' : ''}${suelto ? ' suelto' : ''}${sobre ? ' sobre' : ''}${/foto|video/.test(m.tipo) && !m.borrado ? ' con-foto' : ''}"${m.id ? ` data-m="${esc(m.id)}"` : ''}>${conNombre ? caraWa(quien, cara(caras.get(quien)), 'wa-cara', esc) + `<strong style="--tono:${tonoWa(quien)}">${esc(quien)}</strong>` : ''}${m.reenviado ? '<em class="wa-reenviado">Reenviado</em>' : ''}${cita}${m.borrado ? '' : medio}${cuerpo}<time>${m.editado ? 'Editado ' : ''}${esc(m.estado || m.hora)}${m.mio ? palomitasWa(m.visto) : ''}</time>${reac}${acciones}</div>`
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
  // Se abrió cuando parecía el único con ese nombre y ahora su llave trae marca: sigue siendo el marcado (1.59.3).
  const suyos = chats.filter((c) => c.nombre === elegido)
  if (suyos.length === 1) elegido = llaveWa(suyos[0])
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
  // Solo cambia lo que cambió: con cientos de mensajes, volver a poner todos hacía parpadear las fotos y brincar la plática (1.59.1).
  function acomodar(html) {
    const t = document.createElement('template')
    t.innerHTML = html
    const ya = new Map()
    for (const n of caja.children) if (n.suHtml) ya.get(n.suHtml)?.push(n) || ya.set(n.suHtml, [n])
    const van = [...t.content.children].map((n) => { const h = n.outerHTML; return ya.get(h)?.shift() || Object.assign(n, { suHtml: h }) })
    const queda = new Set(van)
    for (const n of [...caja.childNodes]) if (!queda.has(n)) n.remove()
    let aqui = caja.firstChild
    for (const x of van) x === aqui ? (aqui = aqui.nextSibling) : caja.insertBefore(x, aqui)
  }
  function pintar(alFinal = false) {
    if (alFinal) dejarViejo()
    const html = globosWa(e.viejo || [...e.mensajes, ...e.salen.filter((m) => m.chat === e.chat)], { esc, fotos: e.fotos, grupo: e.grupo, medios: e.medios, cara })
    caja.classList.toggle('en-grupo', e.grupo !== false)
    if (html === e.pintado) return
    e.pintado = html
    const abajo = alFinal || caja.scrollHeight - caja.scrollTop - caja.clientHeight < 80
    // Un video o audio que se está oyendo sigue donde iba aunque llegue un mensaje.
    const vivos = new Map([...caja.querySelectorAll('[data-vivo]')].map((x) => [x.dataset.vivo, { x, sonaba: !x.paused }]))
    acomodar(`${e.viejo ? '' : '<button type="button" class="wa-antes" id="wa-antes">Ver mensajes anteriores</button>'}${html || '<p class="wa-dia">Sin mensajes.</p>'}`)
    for (const n of caja.querySelectorAll('[data-vivo]')) {
      const v = vivos.get(n.dataset.vivo)
      if (!v || v.x === n) continue
      n.replaceWith(v.x)
      if (v.sonaba) v.x.play().catch(() => {})
    }
    for (const x of caja.querySelectorAll('.wa-voz audio')) ponerVoz(x)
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
    const llave = m.n ? `${m.id}#${m.n}` : m.id // una foto de un álbum (1.59)
    const ya = e.medios.get(llave)
    if (ya?.url || (ya?.cargando && (solo || !ya.solo))) return ya.promesa || Promise.resolve(ya)
    const [chat, medios] = [e.chat, e.medios]
    const poner = (x) => {
      medios.set(llave, x)
      if (e.medios === medios) pintar()
      return x
    }
    const traer = async () => {
      try {
        for (let i = 0; ; i++) {
          if (e.chat !== chat) return medios.delete(llave), null // ya se fue a otro chat
          const r = await api('POST', ruta('medio'), { chat, mensaje: m.id, tipo: m.tipo, solo: solo && i < 5, ...(m.n && { n: m.n }) })
          if (!r.ocupado) return poner(r)
          await dormir(1500)
        }
      } catch (er) {
        return medios.get(llave)?.url ? medios.get(llave) : poner({ error: solo ? '' : er.message, fallo: true })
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
  const [img, video, cuenta] = ['img', 'video', '[data-cuenta]'].map((x) => visor.querySelector(x))
  function verEnGrande(m, chica = '') {
    const cual = `${m.id}#${m.n || 0}`
    const ya = e.medios.get(m.n ? cual : m.id)
    const poner = (url, esVideo) => {
      video.hidden = !esVideo
      img.hidden = esVideo || !url
      video.pause()
      if (esVideo) video.src = url
      else if (url) img.src = url
    }
    poner(ya?.url || chica, !!ya?.url && /^video/.test(ya.tipo))
    if (!visor.open) visor.showModal()
    visor.dataset.id = cual
    const bajar = visor.querySelector('[data-bajar]')
    bajar.disabled = true
    for (const b of visor.querySelectorAll('[data-pasar]')) (b.hidden = !m.n), (b.disabled = b.dataset.pasar < 0 ? m.n <= 1 : m.n >= m.total)
    const dice = (t = '') => (cuenta.textContent = [m.n && `${m.n} de ${m.total}`, t].filter(Boolean).join(' · '))
    dice(ya?.url ? '' : 'Cargando…')
    traerMedio(m).then((r) => {
      if (visor.dataset.id !== cual || !visor.open) return
      dice(r?.error || '')
      if (r?.url) poner(r.url, /^video/.test(r.tipo)), (bajar.disabled = false), (bajar.onclick = () => descargar(r))
    })
  }
  // Las fotos que llegaron juntas se pasan con las flechas, también las que WhatsApp deja detrás de «+3».
  function verDeAlbum(id, n) {
    const m = mensaje(id)
    if (!m?.album || n < 1 || n > m.total) return
    const x = m.album[n - 1]
    const falla = e.medios.get(`${id}#${n}`)?.fallo
    if (falla) e.medios.delete(`${id}#${n}`)
    verEnGrande({ id, n, total: m.total, tipo: x?.tipo || 'foto' }, x?.foto && e.fotos.get(x.foto.clave))
  }
  const pasar = (k) => { const i = visor.dataset.id.lastIndexOf('#'); const n = Number(visor.dataset.id.slice(i + 1)); if (n) verDeAlbum(visor.dataset.id.slice(0, i), n + k) }
  visor.addEventListener('click', (ev) => { const b = ev.target.closest('[data-pasar]'); if (b) pasar(Number(b.dataset.pasar)) })
  visor.addEventListener('keydown', (ev) => { const k = { ArrowLeft: -1, ArrowRight: 1 }[ev.key]; if (k && ev.target !== video) ev.preventDefault(), pasar(k) })
  visor.addEventListener('close', () => video.pause())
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
    if (b.dataset.n) return verDeAlbum(m.id, Number(b.dataset.n))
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
  const guardarFotos = (l) => { for (const m of l) for (const x of [m, ...(m.album || [])]) if (x.foto?.datos) (e.fotos.set(x.foto.clave, enMemoria(x.foto.datos)), delete x.foto.datos) }
  // La foto se guarda una vez y los mensajes solo la señalan: escrita dentro de cada mensaje, la plática pesaba megas.
  const enMemoria = (datos) => {
    const [, tipo, b] = /^data:([^;,]+);base64,(.+)$/s.exec(datos) || []
    if (!b) return datos
    return URL.createObjectURL(new Blob([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], { type: tipo }))
  }
  function recibir(r) {
    guardarFotos(r.mensajes)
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
  const pedir = (x) => api('POST', ruta('ver'), { chat: e.chat, marca: [...e.vistos, ...e.lista].find((c) => llaveWa(c) === e.chat)?.marca, tengo: [...e.fotos.keys()].slice(-400), vista, turno: e.turno, ...x })

  // Los últimos chats vistos, solo en la memoria de esta página.
  function guardarVisto() {
    if (!e.chat || !e.mensajes.length) return
    e.vistas.delete(e.chat)
    e.vistas.set(e.chat, { mensajes: e.mensajes.slice(-200), grupo: e.grupo, fotos: e.fotos, medios: e.medios, gente: e.gente, cara: e.cara })
    if (e.vistas.size <= 12) return
    const [viejo, v] = e.vistas.entries().next().value
    for (const u of v.fotos.values()) if (/^blob:/.test(u)) URL.revokeObjectURL(u)
    e.vistas.delete(viejo)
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
      e.cargado = turno
      tope = ''
      llenar()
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
    const o = ev.target.closest('[data-mas]')
    if (o) return masOpciones(o, mensaje(o.dataset.mas))
    const a = ev.target.closest('[data-responder]')
    if (a) return responderA(mensaje(a.dataset.responder))
    const c = ev.target.closest('[data-cita]')
    if (c) return irAlCitado(mensaje(c.dataset.cita), c)
    // En el teléfono no hay ratón: un toque al globo enseña «Reaccionar» y «Responder».
    const g = ev.target.closest('.wa-globo')
    for (const x of caja.querySelectorAll('.elegido')) if (x !== g) x.classList.remove('elegido')
    if (g && !ev.target.closest('a, button, video, audio')) g.classList.toggle('elegido')
    if (ev.target.closest('#wa-antes')) (tope = ''), traerAntes().then(() => llenar(), (er) => nota(er.message))
  })
  // Mensajes anteriores: llegan solos desde antes de topar arriba, como en WhatsApp (1.59.1).
  let [trayendoAntes, llenando, tope] = [0, 0, '']
  async function traerAntes() {
    if (trayendoAntes === e.turno || e.viejo || !e.mensajes.length) return false
    const turno = (trayendoAntes = e.turno)
    const decir = (t) => { const b = $('#wa-antes'); if (b) (b.textContent = t), (b.disabled = /…$/.test(t)) }
    decir('Cargando mensajes anteriores…')
    const primeros = e.mensajes.filter(conId).slice(0, 8).map((m) => m.id)
    try {
      const r = await pedir({ antes: true, abierto: true, primero: primeros[0] || '', primeros })
      if (turno !== e.turno) return false
      guardarFotos(r.mensajes)
      e.mensajes = anteponer(e.mensajes, r.mensajes)
      const llego = e.mensajes.find(conId)?.id !== primeros[0]
      if (llego && !e.viejo) {
        const alto = caja.scrollHeight - caja.scrollTop
        pintar()
        caja.scrollTop = caja.scrollHeight - alto
      }
      if (!llego && r.tope) tope = e.chat
      decir(tope === e.chat ? 'No hay más por ahora' : 'Ver mensajes anteriores')
      return llego
    } catch (er) {
      if (turno !== e.turno) return false
      decir('Ver mensajes anteriores')
      throw er
    } finally {
      if (trayendoAntes === turno) trayendoAntes = 0
    }
  }
  const cerca = () => caja.clientHeight > 0 && caja.scrollTop < caja.clientHeight * 2
  async function llenar() {
    if (llenando === e.turno || e.cargado !== e.turno) return
    const turno = (llenando = e.turno)
    for (let sin = 0; turno === e.turno && tope !== e.chat && !e.viejo && cerca() && sin < 3; ) {
      if (await traerAntes().catch(() => false)) sin = 0
      else sin++, await dormir(600)
    }
    if (llenando === turno) llenando = 0
  }
  caja.addEventListener('scroll', () => cerca() && llenar(), { passive: true })

  // Un mensaje de voz con sus botones, como en WhatsApp (1.59.1).
  const tiempo = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
  function ponerVoz(x) {
    const v = x.closest('.wa-voz')
    if (!v) return
    const largo = Number.isFinite(x.duration) ? x.duration : 0
    const va = largo ? x.currentTime / largo : 0
    v.classList.toggle('suena', !x.paused)
    v.querySelector('[data-voz]').setAttribute('aria-label', x.paused ? 'Reproducir' : 'Pausar')
    v.querySelector('.wa-onda').style.setProperty('--van', `${va * 100}%`)
    if (document.activeElement !== v.querySelector('input') || !x.paused) v.querySelector('input').value = va * 100
    if (largo) v.querySelector('small').textContent = tiempo(x.paused && !x.currentTime ? largo : x.currentTime)
    v.querySelector('[data-rapido]').textContent = `${x.playbackRate}×`
  }
  for (const k of ['timeupdate', 'play', 'pause', 'ended', 'loadedmetadata', 'ratechange']) caja.addEventListener(k, (ev) => ev.target.matches?.('.wa-voz audio') && ponerVoz(ev.target), true)
  caja.addEventListener('input', (ev) => {
    const x = ev.target.matches('.wa-voz input') && ev.target.closest('.wa-voz').querySelector('audio')
    if (x && Number.isFinite(x.duration)) x.currentTime = (ev.target.value / 100) * x.duration, ponerVoz(x)
  })
  caja.addEventListener('click', (ev) => {
    const x = ev.target.closest('[data-voz], [data-rapido]')?.closest('.wa-voz').querySelector('audio')
    if (!x) return
    if (ev.target.closest('[data-rapido]')) return void (x.playbackRate = { 1: 1.5, 1.5: 2 }[x.playbackRate] || 1)
    if (!x.paused) return x.pause()
    for (const o of caja.querySelectorAll('audio')) if (o !== x) o.pause()
    x.play().catch(() => {})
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
      guardarFotos(r.mensajes)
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

  // ---------- reenviar y eliminar (1.59) ----------
  // Las dos las decide la persona y las confirma aquí; WhatsApp las hace y, si algo no cuadra, no se hace nada.
  const opciones = $('#wa-opciones')
  const confirmar = $('#wa-confirmar')
  const envio = $('#wa-reenviar')
  function masOpciones(boton, m) {
    if (!m) return
    opciones.dataset.m = m.id
    opciones.querySelector('[data-que="todos"]').hidden = !m.mio
    opciones.querySelector('[data-que="editar"]').hidden = !m.mio || !m.texto || !!m.tipo
    abrirJunto(opciones, boton)
  }
  opciones.addEventListener('click', (ev) => {
    const que = ev.target.closest('[data-que]')?.dataset.que
    const m = mensaje(opciones.dataset.m)
    if (!que || !m) return
    opciones.hidePopover()
    if (que === 'reenviar') return elegirDestinos(m)
    if (que === 'editar') return editarMensaje(m)
    const todos = que === 'todos'
    confirmar.querySelector('h3').textContent = todos ? '¿Anular el envío para todos?' : '¿Eliminar solo para ti?'
    confirmar.querySelector('blockquote').textContent = (m.album ? `${m.total} fotos` : enCorto(m)).slice(0, 160)
    confirmar.querySelector('p').textContent = todos ? 'Nadie en el chat lo va a poder ver; queda el aviso de que se eliminó un mensaje.' : 'Se quita de este WhatsApp (y de su teléfono). Las demás personas lo siguen viendo.'
    confirmar.querySelector('[data-si]').textContent = todos ? 'Anular envío' : 'Eliminar para mí'
    confirmar.returnValue = ''
    confirmar.onclose = () => confirmar.returnValue === 'si' && eliminarMensaje(m, todos)
    confirmar.showModal()
  })
  const edicion = $('#wa-editar')
  function editarMensaje(m) {
    const t = edicion.querySelector('textarea')
    t.value = m.texto
    edicion.returnValue = ''
    edicion.onclose = async () => {
      const nuevo = t.value.trim()
      if (edicion.returnValue !== 'si' || !nuevo || nuevo === m.texto) return
      const [chat, turno, antes] = [e.chat, e.turno, m.texto]
      const poner = (x, listo) => { if (turno === e.turno) (m.texto = x), (m.editado = listo || m.editado), pintar() }
      poner(nuevo)
      nota('Guardando el cambio…')
      try {
        await api('POST', ruta('editar'), { chat, mensaje: m.id, texto: nuevo })
        poner(nuevo, true)
        if (turno === e.turno) nota()
      } catch (er) {
        poner(antes)
        if (turno === e.turno) nota(er.message)
      }
    }
    edicion.showModal()
    t.focus()
  }
  async function eliminarMensaje(m, todos) {
    const [chat, turno] = [e.chat, e.turno]
    const globo = () => [...caja.querySelectorAll('[data-m]')].find((x) => x.dataset.m === m.id)
    globo()?.classList.add('yendose')
    nota('Eliminando…')
    try {
      await api('POST', ruta('eliminar'), { chat, mensaje: m.id, todos })
      if (turno !== e.turno) return
      if (todos) Object.assign(m, { borrado: true, texto: 'Eliminaste este mensaje.', tipo: '' }), delete m.album
      else e.mensajes = e.mensajes.filter((x) => x.id !== m.id)
      nota()
      e.pintado = ''
      pintar()
    } catch (er) {
      if (turno === e.turno) nota(er.message)
      globo()?.classList.remove('yendose')
    }
  }
  let [elegidos, paraReenviar, ofrecidos, relojDestinos] = [new Map(), null, [], 0]
  function pintarDestinos(l, aviso = '') {
    const ya = new Set()
    ofrecidos = [...[...elegidos.values()], ...l].filter((c) => !ya.has(llaveWa(c)) && ya.add(llaveWa(c))).slice(0, 60)
    envio.querySelector('ul').innerHTML = ofrecidos.map((c, i) => `<li><label><input type="checkbox" value="${i}"${elegidos.has(llaveWa(c)) ? ' checked' : ''}>${caraWa(c.nombre, cara(c.cara), 'wa-foto', esc)}<span>${esc(c.nombre)}</span></label></li>`).join('') + (aviso ? `<li class="tenue wa-nada">${esc(aviso)}</li>` : '')
    const n = elegidos.size
    envio.querySelector('[data-mandar]').disabled = !n
    envio.querySelector('output').textContent = n ? `${[...elegidos.values()].map((c) => c.nombre).join(', ')}${n === 5 ? ' (máximo 5)' : ''}` : 'Elige hasta 5 chats.'
  }
  function elegirDestinos(m) {
    paraReenviar = m
    elegidos = new Map()
    envio.querySelector('input[type="search"]').value = ''
    envio.querySelector('blockquote').textContent = (m.album ? `${m.total} fotos` : enCorto(m)).slice(0, 160)
    pintarDestinos(e.lista)
    envio.showModal()
  }
  envio.addEventListener('change', (ev) => {
    const c = ev.target.type === 'checkbox' && ofrecidos[ev.target.value]
    if (!c) return
    if (!ev.target.checked) elegidos.delete(llaveWa(c))
    else if (elegidos.size < 5) elegidos.set(llaveWa(c), c)
    else ev.target.checked = false
    const t = envio.querySelector('input[type="search"]').value.trim()
    const donde = envio.querySelector('ul').scrollTop
    pintarDestinos(t ? ofrecidos : e.lista)
    envio.querySelector('ul').scrollTop = donde
  })
  envio.querySelector('input[type="search"]').addEventListener('keydown', (ev) => ev.key === 'Enter' && ev.preventDefault()) // no cierra la ventana
  envio.querySelector('input[type="search"]').addEventListener('input', (ev) => {
    clearTimeout(relojDestinos)
    const t = ev.target.value.trim()
    if (!t) return pintarDestinos(e.lista)
    pintarDestinos(filtrar(t), t.length > 2 ? 'Buscando…' : '')
    if (t.length < 3) return
    const sigue = () => envio.open && ev.target.value.trim() === t
    relojDestinos = setTimeout(async () => {
      const r = await api('GET', ruta(`chats?buscar=${encodeURIComponent(t)}`)).catch(() => [])
      if (sigue()) pintarDestinos(r.length ? r : filtrar(t), r.length || filtrar(t).length ? '' : 'No hay chats con ese nombre.')
    }, 700)
  })
  envio.querySelector('form').addEventListener('submit', async (ev) => {
    if (ev.submitter?.value !== 'mandar') return
    ev.preventDefault()
    if (!elegidos.size) return
    const [m, chat, a] = [paraReenviar, e.chat, [...elegidos.values()]]
    envio.close()
    nota('Reenviando…')
    try {
      await api('POST', ruta('reenviar'), { chat, mensaje: m.id, a: a.map(llaveWa) })
      nota(`Reenviado a ${a.map((c) => c.nombre).join(', ')}.`)
      cargarLista(true)
      if (e.chat === chat) pedir({ abierto: true }).then((r) => e.chat === chat && (recibir(r), pintar()), () => {})
    } catch (er) {
      nota(er.message)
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
