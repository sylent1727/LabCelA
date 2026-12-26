// Bots → Platicar (1.39, src/bots-platica.js): se habla con la IA de los perfiles y los cambios se aplican con un botón.
import { DONDE, casillasGrupos, gruposMarcados, textosDe } from './bots-grupos.js'

const NOMBRES = {
  publicar_en: 'Dónde publica', grupos_elegidos: 'Grupos', textos_grupos: 'Textos para los grupos', grupos_max_dia: 'Publicaciones en grupos al día', modo_mensajes: 'Sus mensajes',
  max_auto_resp_dia: 'Máximo de respuestas de la IA al día', hora_inicio: 'Empieza a las', hora_fin: 'Termina a las', ciudad_marketplace: 'Ciudad de Marketplace', ciudades_marketplace: 'Ciudades de Marketplace (cambia cada lunes)', respaldo_auto: 'Mensajes de bienvenida',
  enfoque: 'En qué se enfocan las publicaciones', enfoque_mensajes: 'Cómo contestar los mensajes', evitar: 'Frases que no se usan', titulo_max: 'Largo máximo del título', titulo_palabras_max: 'Palabras máximas del título',
  descripcion_max: 'Largo máximo de la descripción', modo_mejora: 'Cómo elegir la promoción', copiar_exitosas: 'Copiar los títulos que mejor funcionan', chats_por_vuelta: 'Chats que abre por vuelta', dias_chat_viejo: 'No abrir chats sin movimiento de hace más de (días)',
  agregar_promociones: 'Promociones que se agregan',
}
const VALORES = {
  publicar_en: DONDE,
  modo_mensajes: { contesta: 'La IA lee y contesta', leer: 'Leer completos, sin contestar', lista: 'Ver solo el último mensaje', apagado: 'No leer' },
  modo_mejora: { normal: 'Normal', explorar: 'Probar promociones nuevas', aprovechar: 'Usar más lo que funciona' },
}
const PARA_EMPEZAR = ['¿Qué hago con los perfiles que piden verificación?', '¿Qué perfil necesita más ayuda?', '¿Qué mejorarías esta semana?']
const LARGOS = ['enfoque', 'enfoque_mensajes']
const LISTAS = ['textos_grupos', 'respaldo_auto', 'evitar', 'agregar_promociones']

export function iniciarPlatica({ api, $, esc, horaLocal }) {
  const e = { d: null, pensando: '', error: '', cambios: new Map(), vistas: new Set() }
  const quien = (n) => e.d.perfiles[n] || n

  function valor(k, v, p) {
    if (k === 'grupos_elegidos') return casillasGrupos(Object.entries(p.grupos || {}).map(([url, nombre]) => ({ url, nombre })), v, esc)
    if (LISTAS.includes(k)) return `<textarea data-ajuste="${k}" rows="${Math.min(12, v.join('\n\n').split('\n').length + 1)}">${esc(v.join('\n\n'))}</textarea>${v.length > 1 ? '<small class="tenue">Un renglón vacío separa uno de otro.</small>' : ''}`
    if (LARGOS.includes(k)) return `<textarea data-ajuste="${k}" rows="2">${esc(v)}</textarea>`
    if (Array.isArray(v)) return `<strong>${esc(v.join(', '))}</strong>`
    return `<strong>${esc(VALORES[k]?.[v] || (v === true ? 'Sí' : v === false ? 'No' : v))}</strong>`
  }
  function pedido(p) {
    if (!p.solicitud) return ''
    const t = { en_cola: 'En la fila: se escribe cuando la ventana de Claude esté libre.', enviada: 'Claude ya lo está trabajando.', respondida: 'Claude ya contestó.', cancelada: 'El pedido se canceló.', error: 'No se pudo mandar.' }[p.pedido?.estado] || 'Mandado a Claude.'
    return `<p class="tenue">${esc(t)}</p>${p.pedido?.respuesta ? `<details><summary>Ver su respuesta</summary><div class="pl-codigo">${esc(p.pedido.respuesta)}</div></details>` : ''}`
  }
  function tarjeta(m, p, i) {
    const abierta = p.estado === 'propuesta'
    const para = p.tipo === 'perfil' ? p.perfiles.map(quien).join(', ') : p.tipo === 'general' ? 'Todos los perfiles' : 'Cambio en el programa de los bots'
    const copiar = p.tipo === 'codigo' && !e.d.ventana // no hay ventana de Claude con el código de los bots
    const cerrada = { reemplazada: 'hay una más nueva abajo', lista: 'ya está así', descartada: 'no se aplicó' }[p.estado]
    const pie = abierta
      ? `${copiar ? '<p class="tenue">Ahorita no hay una ventana de Claude abierta con el código de los bots. Copia el pedido y pégalo en Claude Code, donde tengas ese proyecto.</p>' : ''}<div class="fila"><button type="button" class="primario" data-pl="${copiar ? 'copiar' : 'aplicar'}">${copiar ? 'Copiar el pedido' : p.tipo === 'codigo' ? 'Pedírselo a Claude' : 'Aplicar'}</button><button type="button" data-pl="descartar">No, gracias</button></div>`
      : !p.por ? ''
      : `<div class="fila"><span class="tenue">${{ aplicada: p.tipo === 'codigo' ? 'Lo pidió' : 'Aplicado por', descartada: 'Descartado por', deshecha: 'Deshecho por' }[p.estado]} ${esc(p.por || '')}${p.cuando ? `, ${esc(horaLocal(p.cuando))}` : ''}</span>${p.estado === 'aplicada' && p.antes ? '<button type="button" data-pl="deshacer">Deshacer</button>' : ''}</div>`
    // Las que ya no se pueden aplicar quedan en un renglón: se abren si alguien quiere ver qué decían.
    const [antes, despues] = cerrada
      ? [`<details class="pl-propuesta" data-estado="${p.estado}" data-m="${m.id}" data-n="${i}"${e.vistas.has(`${m.id}:${i}`) ? ' open' : ''}><summary>${esc(p.titulo)} <span class="tenue">(${cerrada})</span></summary>`, '</details>']
      : [`<div class="pl-propuesta" data-estado="${p.estado}" data-m="${m.id}" data-n="${i}"><strong>${esc(p.titulo)}</strong>`, '</div>']
    return `${antes}<span class="tenue">${esc(para)}</span>
      ${p.porque ? `<p>${esc(p.porque)}</p>` : ''}
      ${p.tipo === 'codigo' ? `<div class="pl-codigo">${esc(p.texto)}</div>${pedido(p)}` : `<fieldset${abierta ? '' : ' disabled'}><dl>${p.pausada === undefined ? '' : `<div><dt>Perfil</dt><dd><strong>${p.pausada ? 'En pausa' : 'Trabajando'}</strong></dd></div>`}${Object.entries(p.ajustes).map(([k, v]) => `<div><dt>${esc(NOMBRES[k] || k)}</dt><dd>${valor(k, v, p)}</dd></div>`).join('')}</dl></fieldset>`}
      ${pie}${despues}`
  }

  function pintar({ alFinal = false } = {}) {
    const caja = $('#pl-mensajes')
    const abajo = alFinal || caja.scrollHeight - caja.scrollTop - caja.clientHeight < 60
    const arriba = caja.scrollTop
    guardarEscrito(caja)
    const { mensajes } = e.d
    caja.innerHTML = `${mensajes.length || e.pensando ? '' : `<div class="pl-inicio"><h2 class="titular">¿Qué quieres mejorar de tus bots?</h2><p class="tenue">Pregunta como se lo dirías a una persona. La IA ve cómo va cada perfil, te da su opinión y, si hace falta un cambio, te lo deja listo para que tú lo apliques.</p><div class="pl-ideas">${PARA_EMPEZAR.map((t) => `<button type="button" data-pl-idea>${esc(t)}</button>`).join('')}</div></div>`}
      ${mensajes.map((m) => (m.rol === 'ia' ? `<div class="pl-ia"><div class="pl-texto">${esc(m.texto)}</div>${m.propuestas.map((p, i) => tarjeta(m, p, i)).join('')}</div>` : `<div class="bot-burbuja nuestra"><div>${esc(m.texto)}</div><span class="tenue">${esc(m.nombre)}, ${esc(horaLocal(m.creado))}</span></div>`)).join('')}
      ${e.pensando ? `<div class="bot-burbuja nuestra"><div>${esc(e.pensando)}</div></div><p class="tenue" role="status">Revisando tus perfiles…</p>` : ''}
      ${e.error ? `<p class="error" role="alert">${esc(e.error)}</p>` : ''}`
    ponerEscrito(caja)
    caja.scrollTop = abajo ? caja.scrollHeight : arriba
    // Una respuesta larga se empieza a leer por el principio, no por la última tarjeta.
    const ultima = alFinal && !e.pensando && !e.error && caja.querySelector('.pl-ia:last-child')
    if (ultima) caja.scrollTop = Math.min(caja.scrollTop, ultima.offsetTop - caja.offsetTop - 8)
    $('#pl-enviar').disabled = !!e.pensando
  }
  // Lo que se corrigió en una tarjeta sin aplicar no se pierde al volver a pintar.
  const clave = (t) => `${t.dataset.m}:${t.dataset.n}`
  function leerTarjeta(t) {
    const r = Object.fromEntries([...t.querySelectorAll('[data-ajuste]')].map((x) => [x.dataset.ajuste, LISTAS.includes(x.dataset.ajuste) ? textosDe(x.value) : x.value]))
    if (t.querySelector('[data-grupo]')) r.grupos_elegidos = gruposMarcados(t)
    return r
  }
  function guardarEscrito(caja) {
    for (const t of caja.querySelectorAll('details.pl-propuesta')) e.vistas[t.open ? 'add' : 'delete'](clave(t))
    for (const t of caja.querySelectorAll('.pl-propuesta[data-estado="propuesta"]')) e.cambios.set(clave(t), { textos: [...t.querySelectorAll('[data-ajuste]')].map((x) => x.value), grupos: [...t.querySelectorAll('[data-grupo]')].map((x) => x.checked) })
  }
  function ponerEscrito(caja) {
    for (const t of caja.querySelectorAll('.pl-propuesta[data-estado="propuesta"]')) {
      const c = e.cambios.get(clave(t))
      if (!c) continue
      t.querySelectorAll('[data-ajuste]').forEach((x, i) => { if (c.textos[i] !== undefined) x.value = c.textos[i] })
      t.querySelectorAll('[data-grupo]').forEach((x, i) => { if (c.grupos[i] !== undefined) x.checked = c.grupos[i] })
    }
  }

  async function abrir() {
    try {
      const primera = !e.d
      e.d = await api('GET', '/api/bots/platica')
      pintar({ alFinal: primera })
    } catch (err) {
      $('#pl-mensajes').innerHTML = `<p class="tenue">${esc(err.message)}</p>`
    }
  }
  async function mandar(texto) {
    texto = String(texto || '').trim()
    if (!texto || e.pensando) return
    if (!e.d) await abrir()
    if (!e.d) return
    // Un «sí, adelante» aplica lo último que propuso, con lo que se haya corregido en la tarjeta.
    const tarjetas = Object.fromEntries([...document.querySelectorAll('#pl-mensajes .pl-ia:last-of-type .pl-propuesta[data-estado="propuesta"]')].map((t) => [t.dataset.n, leerTarjeta(t)]))
    e.pensando = texto
    e.error = ''
    $('#pl-entrada').value = ''
    pintar({ alFinal: true })
    try {
      e.d = await api('POST', '/api/bots/platica', { texto, tarjetas })
    } catch (err) {
      e.error = err.message
      if (!$('#pl-entrada').value) $('#pl-entrada').value = texto // para no volver a escribirlo
    }
    e.pensando = ''
    pintar({ alFinal: true })
  }

  $('#bots-platica').addEventListener('click', async (ev) => {
    const b = ev.target.closest('button')
    if (!b) return
    if ('plIdea' in b.dataset) return mandar(b.textContent)
    const t = b.closest('.pl-propuesta')
    if (!t || !b.dataset.pl) return
    if (b.dataset.pl === 'copiar') {
      const p = e.d.mensajes.find((m) => String(m.id) === t.dataset.m)?.propuestas[Number(t.dataset.n)]
      const ok = await navigator.clipboard.writeText(p?.copiar || p?.texto || '').then(() => true, () => false)
      b.textContent = ok ? 'Copiado' : 'No se pudo copiar: selecciona el texto'
      return
    }
    t.querySelectorAll('button').forEach((x) => { x.disabled = true })
    try {
      const accion = b.dataset.pl
      const d = await api('POST', `/api/bots/platica/${t.dataset.m}/${t.dataset.n}`, { accion, ...(accion === 'aplicar' ? { ajustes: leerTarjeta(t) } : {}) })
      e.d = d
      e.error = ''
      pintar()
    } catch (err) {
      t.querySelectorAll('button').forEach((x) => { x.disabled = false })
      t.querySelector('.error')?.remove()
      t.insertAdjacentHTML('beforeend', `<p class="error" role="alert">${esc(err.message)}</p>`)
      t.querySelector('.error').scrollIntoView({ block: 'nearest' })
    }
  })
  $('#pl-form').addEventListener('submit', (ev) => { ev.preventDefault(); mandar($('#pl-entrada').value) })
  $('#pl-entrada').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); mandar(ev.target.value) }
  })

  return {
    abrir, mandar,
    // Lo que contestó Claude o lo que platicó otra persona; no mientras se corrige una tarjeta.
    refrescar: () => { if (!e.pensando && !$('#pl-mensajes').contains(document.activeElement)) abrir() },
  }
}
