// Pestaña Bots, segunda parte (1.34, src/bots-mejora.js): banco de fotos, mensajes de los perfiles y mejora entre
// cuentas. Lo de «Perfiles» sigue en app.js.
import { iniciarPublicaciones } from './bots-publicaciones.js'
import { iniciarPlatica } from './bots-platica.js'

export function iniciarBotsExtra({ api, $, esc, aBase64, irA }) {
  const e = { seccion: 'resumen', chat: null, filtroFotos: 'activas', mejora: null }
  const horaLocal = (t) => {
    const d = new Date(/Z|[+-]\d\d:?\d\d$/.test(String(t)) ? t : `${String(t).replace(' ', 'T')}Z`)
    return isNaN(d) ? String(t || '') : d.toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  }

  const publicaciones = iniciarPublicaciones({ api, $, esc, horaLocal })
  const platica = iniciarPlatica({ api, $, esc, horaLocal })

  function mostrar(seccion) {
    if (seccion === 'platica' && $('#p-bots').classList.contains('solo-ver')) seccion = 'resumen'
    e.seccion = seccion
    document.querySelectorAll('[data-bots-seccion]').forEach((b) => b.classList.toggle('activa', b.dataset.botsSeccion === seccion))
    for (const s of ['resumen', 'platica', 'perfiles', 'fotos', 'mensajes', 'publicaciones', 'mejora']) $(`#bots-${s}`).hidden = s !== seccion
    $('.bots').classList.toggle('en-mensajes', seccion === 'mensajes')
    $('.bots').classList.toggle('en-platica', seccion === 'platica')
    $('#bots-nota').hidden = ['resumen', 'platica', 'mensajes', 'publicaciones'].includes(seccion)
    if (seccion === 'platica') platica.abrir()
    if (seccion === 'resumen') pintarResumen()
    if (seccion === 'fotos') pintarFotos()
    if (seccion === 'mensajes') { pintarChats(); pintarGeneralLectura().catch(() => {}) }
    if (seccion === 'publicaciones') publicaciones.pintar()
    if (seccion === 'mejora') pintarMejora()
  }

  // ---------- resumen (1.36, src/bots-resumen.js): cómo va todo, en una frase, y qué hacer ----------
  const personas = (n) => `${n} ${n === 1 ? 'persona' : 'personas'}`
  const dinero = (n) => (n > 0 && n < 0.01 ? 'menos de $0.01' : `$${Number(n || 0).toFixed(2)}`)
  const hace = (t) => {
    const m = Math.max(1, Math.round((Date.now() - Date.parse(`${String(t).replace(' ', 'T')}Z`)) / 60000))
    return m < 60 ? `${m} min` : m < 48 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} días`
  }
  function fraseResumen(r) {
    if (!r.pcs) return ['Todavía no hay bots conectados', 'Conecta la PC donde trabajan y aquí vas a ver cómo van.']
    const { total, bien, pausados } = r.perfiles
    const mal = r.problemas.length
    const titulo = !total ? 'Esperando el primer reporte' : !bien && mal ? 'Tus bots están detenidos' : mal ? 'Tus bots trabajan, pero algo necesita atención' : !bien ? 'Tus bots están en pausa' : 'Tus bots van bien'
    return [titulo, [total && `${bien} de ${total} ${total === 1 ? 'perfil' : 'perfiles'} trabajando`, pausados && `${pausados} en pausa`, mal ? `${mal} ${mal === 1 ? 'cosa necesita' : 'cosas necesitan'} que hagas algo` : ''].filter(Boolean).join('. ') + (total || mal ? '.' : '')]
  }
  function filasAtencion(r) {
    const filas = r.problemas.map((p) => `<li><div><strong>${esc(p.titulo)}</strong><span class="tenue">${esc(p.detalle)}</span></div>${p.platicar ? `<button type="button" data-platicar="${esc(`¿Qué hago con ${p.cuenta}? ${p.titulo.split(': ').slice(1).join(': ')}.`)}">Platicarlo</button>` : `<button type="button" data-ir-bots="${p.tipo === 'lectura' ? 'lectura' : 'perfiles'}">Ver</button>`}</li>`)
    const primeras = r.esperan.slice(0, 5)
    filas.push(...primeras.map((x) => `<li><div><strong>${esc(x.nombre)}: ${personas(x.n)} ${x.n === 1 ? 'espera' : 'esperan'} respuesta</strong><span class="tenue">${x.n === 1 ? 'Desde' : 'La primera, desde'} hace ${hace(x.desde)}.${x.contestables ? '' : ' Se contesta desde su Facebook: aquí solo se ve el último mensaje.'}</span></div><button type="button" data-ir-chats="espera" data-cuenta="${esc(x.cuenta)}">${x.contestables && !$('#p-bots').classList.contains('solo-ver') ? 'Contestar' : 'Ver'}</button></li>`))
    if (r.esperan.length > primeras.length) filas.push(`<li><div><strong>Y ${r.esperan.length - primeras.length} perfiles más con personas esperando</strong></div><button type="button" data-ir-chats="espera">Ver todas</button></li>`)
    if (r.seguimiento) filas.push(`<li><div><strong>${personas(r.seguimiento)} para dar seguimiento</strong><span class="tenue">Preguntaron por un equipo, se les contestó y ya no volvieron. La IA te ayuda a escribirles; tú lo mandas.</span></div><button type="button" data-ir-chats="seguimiento">Ver</button></li>`)
    return filas
  }
  async function pintarResumen() {
    const caja = $('#bots-resumen')
    const abierto = caja.querySelector('details')?.open
    let r
    try {
      r = await api('GET', '/api/bots/resumen')
    } catch (err) {
      caja.innerHTML = `<p class="tenue">${esc(err.message)}</p>`
      return
    }
    e.resumenVisto = Date.now()
    const [titulo, nota] = fraseResumen(r)
    const p = r.personas
    const cambio = p.cambio === null ? '' : p.cambio === 0 ? 'Igual que la semana pasada' : `${Math.abs(p.cambio)}% ${p.cambio > 0 ? 'más' : 'menos'} que la semana pasada`
    const filas = filasAtencion(r)
    const maxUso = Math.max(...(r.gasto?.usos || []).map((u) => u.usd), 0) // sin gasto: su puesto no ve Gastos
    caja.innerHTML = `<div class="hoja"><h2 class="titular">${titulo}</h2><p class="tenue titular-nota">${nota}</p>
      ${r.pcs ? `<p class="tenue mosaicos-titulo">Últimos ${r.dias} días</p>
      <div class="mosaicos">
        <div class="mosaico"><span class="tenue">Personas que escribieron</span><strong>${p.personas}</strong><small class="tenue">${cambio}</small></div>
        <div class="mosaico"><span class="tenue">Se les contestó</span><strong>${p.contestadas_pct === null ? '—' : `${p.contestadas_pct}%`}</strong><small class="tenue">${p.legibles ? `${p.contestadas} de ${personas(p.legibles)}` : ''}${p.sin_ver ? `${p.legibles ? '. ' : ''}De ${p.legibles ? 'otras ' : ''}${p.sin_ver} no se sabe: su perfil solo muestra el último mensaje` : ''}</small></div>
        <div class="mosaico"><span class="tenue">Compraron</span><strong>${r.hay_ventas && p.personas ? `${p.vendidas_pct}%` : '—'}</strong><small class="tenue">${r.hay_ventas ? `${p.vendidas} de ${personas(p.personas)}` : 'Marca «Vendido» en los chats y aquí sale el porcentaje'}</small></div>
      </div>
      <div${r.gasto ? ' class="hoja-dos"' : ''}><div class="tarjeta"><strong>Necesitan atención</strong>${filas.length ? `<ul class="atencion">${filas.join('')}</ul>` : '<p class="tenue">Nada por ahora. Aquí sale quién espera respuesta y si un perfil se cae.</p>'}</div>
      ${r.gasto ? `<div class="tarjeta"><div class="fila"><strong>Gasto de IA de los bots, 7 días</strong><strong class="a-la-derecha">${r.gasto.reporta ? dinero(r.gasto.semana) : '—'}</strong></div>
        ${r.gasto.reporta ? r.gasto.usos.map((u) => `<div class="g-fila"><span>${esc(u.uso)}</span><span class="g-riel"><span style="width:${maxUso ? Math.max(1, (u.usd / maxUso) * 100) : 0}%"></span></span><strong>${dinero(u.usd)}</strong></div>`).join('') : '<p class="tenue">Empieza a llegar cuando las PCs de los bots se actualicen solas.</p>'}
        ${r.gasto.sin_precio ? `<p class="tenue">De ${r.gasto.sin_precio} ${r.gasto.sin_precio === 1 ? 'uso' : 'usos'} no se sabe el costo: el gasto real es mayor.</p>` : ''}
        <button type="button" class="enlace" data-ir-gastos>Ver todos los gastos</button></div>` : ''}</div>
      ${r.cuentas.length ? `<details class="tarjeta"${abierto ? ' open' : ''}><summary>Ver detalle por perfil</summary><div class="tabla-ancha"><table class="bot-tabla"><thead><tr><th>Perfil</th><th>Escribieron</th><th>Se les contestó</th><th>Preguntaron por un equipo</th><th>Compraron</th><th>Esperan</th></tr></thead><tbody>
        ${r.cuentas.map((c) => `<tr><td>${esc(c.nombre)}</td><td>${c.personas}</td><td>${c.contestadas_pct === null ? 'no se sabe' : `${c.contestadas_pct}%`}</td><td>${c.interesadas}</td><td>${c.vendidas}</td><td>${c.esperan}</td></tr>`).join('')}</tbody></table></div>
        <p class="tenue">Se cuentan personas distintas, no mensajes, sin contar spam. «Preguntaron por un equipo» es que pidieron precio, ubicación, requisitos o modelo; no es una venta.</p></details>` : ''}
      ${globalThis.Notification?.permission === 'default' ? '<p class="tenue"><button type="button" class="enlace" id="bots-notificar">Avisarme en esta computadora</button> cuando un perfil se caiga, aunque esté en otra ventana.</p>' : ''}`
      : '<button type="button" class="primario" data-ir-bots="perfiles">Conectar una PC</button>'}</div>`
  }
  function irAChats(ver, cuenta = '') {
    const sel = $('#bots-msg-cuenta')
    if (cuenta && ![...sel.options].some((o) => o.value === cuenta)) sel.add(new Option(cuenta, cuenta))
    sel.value = cuenta
    $('#bots-msg-ver').value = ver
    $('#bots-msg-buscar').value = ''
    e.chat = null
    $('#bots-chat').innerHTML = '<p class="tenue">Elige un chat para ver la conversación y contestar desde el perfil.</p>'
    mostrar('mensajes')
  }

  // ---------- banco de fotos ----------
  async function pintarFotos({ siCambio = false } = {}) {
    const caja = $('#bots-fotos-lista')
    try {
      const d = await api('GET', '/api/bots/banco')
      const huella = JSON.stringify([d, e.filtroFotos])
      if (siCambio && huella === e.fotosVistas) return // el refresco solo no vuelve a pintar lo mismo
      e.fotosVistas = huella
      e.fotosFaltan = d.faltan
      $('#bots-fotos-info').textContent = d.faltan
        ? `${d.activas - d.faltan} de ${d.activas} fotos ya se ven aquí; las demás van llegando solas. Los bots ya usan todas.`
        : `${d.activas} fotos en uso (cada anuncio lleva 3, las que menos se han usado)`
      if (d.errores?.length) $('#bots-fotos-aviso').textContent = `Una foto no se pudo subir desde «${d.errores[0].pc}»: ${d.errores[0].error}. Se intenta otra vez en el siguiente reporte.`
      const lista = d.fotos.filter((f) => (e.filtroFotos === 'activas' ? !f.quitada : e.filtroFotos === 'quitadas' ? f.quitada : true))
      caja.innerHTML = lista.length
        ? lista.map((f) => `<div class="bot-foto${f.quitada ? ' quitada' : ''}">
            ${f.ver ? `<img src="/api/bots/fotos/${f.sha}" alt="" loading="lazy">` : '<div class="bot-foto-sin">Falta que la PC la suba</div>'}
            <div class="bot-foto-pie"><span class="bot-foto-nombre" title="${esc(f.nombre)}">${esc(f.nombre)}</span>
              <span class="tenue">${f.usos.n ? `Usada ${f.usos.n} ${f.usos.n === 1 ? 'vez' : 'veces'} en ${f.usos.cuentas} ${f.usos.cuentas === 1 ? 'cuenta' : 'cuentas'}` : 'Sin usar todavía'}</span>
              <span class="tenue">${f.origen === 'labcel' ? `Subida aquí${f.por ? ` por ${esc(f.por)}` : ''}` : 'Del código de los bots'}</span>
              <button type="button" data-bot-foto="${f.sha}" data-quitar="${f.quitada ? '0' : '1'}">${f.quitada ? 'Volver a usar' : 'Quitar'}</button></div></div>`).join('')
        : `<p class="tenue">${e.filtroFotos === 'quitadas' ? 'No hay fotos quitadas.' : 'Todavía no llegan fotos: aparecen cuando las PCs de los bots reportan con la versión nueva.'}</p>`
    } catch (err) {
      caja.innerHTML = `<p class="tenue">${esc(err.message)}</p>`
    }
  }

  async function subirFotos(archivos) {
    const aviso = $('#bots-fotos-aviso')
    let bien = 0
    const fallas = []
    for (const [i, a] of [...archivos].entries()) {
      aviso.textContent = `Subiendo ${i + 1} de ${archivos.length}…`
      try {
        if (a.size > 12 * 1024 * 1024) throw new Error('pesa más de 12 MB')
        await api('POST', '/api/bots/banco', { nombre: a.name, datos: await aBase64(a) })
        bien++
      } catch (err) {
        fallas.push(`${a.name}: ${err.message}`)
      }
    }
    aviso.textContent = `${bien} ${bien === 1 ? 'foto subida' : 'fotos subidas'}; las PCs las bajan en su siguiente reporte (cada minuto).${fallas.length ? ` No se pudieron subir: ${fallas.join(' · ')}` : ''}`
    pintarFotos()
  }

  // ---------- cómo se leen los mensajes (1.35) ----------
  const MODOS_LECTURA = {
    contesta: ['La IA lee y contesta', 'Abre los chats nuevos (quedan como leídos), la IA contesta y los manda al CRM.'],
    leer: ['Leer completos, sin contestar', 'Abre los chats para traer la conversación: en Facebook quedan como leídos. Nadie contesta por ella.'],
    lista: ['Solo ver el último mensaje', 'No abre nada: en Facebook siguen sin leer. Aquí se ve solo el último mensaje de cada chat.'],
    apagado: ['No leer', 'No entra a sus mensajes.'],
  }
  const CLASE_LECTURA = { bien: 'ok', mal: 'mal' }
  const TEXTO_LECTURA = { bien: 'Bien', aviso: 'Revisar', mal: 'Con problema', sin_datos: 'En espera', apagado: 'Apagado' }

  function pintarLectura(lista) {
    e.lectura = lista
    const n = (x) => lista.filter((c) => c.estado === x).length
    $('#bots-lectura-resumen').textContent = lista.length ? `${n('bien')} bien${n('aviso') ? ` · ${n('aviso')} por revisar` : ''}${n('mal') ? ` · ${n('mal')} con problema` : ''}${n('sin_datos') ? ` · ${n('sin_datos')} en espera` : ''}` : 'todavía no reporta ninguna PC'
    avanceLectura(lista)
    const caja = $('#bots-lectura-lista')
    if (caja.contains(document.activeElement) && document.activeElement.tagName === 'SELECT') return // no cerrar la lista mientras se elige
    const orden = { mal: 0, aviso: 1, sin_datos: 2, bien: 3, apagado: 4 }
    caja.innerHTML = [...lista].sort((a, b) => orden[a.estado] - orden[b.estado]).map((c) => `<div class="bot-lectura">
        <div><strong>${esc(c.nombre_fb || c.cuenta)}</strong> <span class="bot-chip ${CLASE_LECTURA[c.estado] || ''}">${esc(TEXTO_LECTURA[c.estado] || c.estado)}</span>
          <span class="tenue">${c.chats} ${c.chats === 1 ? 'chat' : 'chats'} aquí${c.ts ? ` · leído ${esc(horaLocal(new Date(c.ts * 1000).toISOString()))}` : ''}</span>
          <div class="${c.estado === 'mal' ? 'bot-detalle' : 'tenue'}">${esc(c.motivo)}</div></div>
        <label><select data-lectura-modo="${esc(c.cuenta)}" title="${esc(MODOS_LECTURA[c.modo]?.[1] || '')}">${Object.entries(MODOS_LECTURA).map(([k, [t]]) => `<option value="${k}"${k === c.modo ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>
          <small class="tenue">${esc(MODOS_LECTURA[c.modo]?.[1] || '')}</small></label>
        <button type="button" data-lectura-releer="${esc(c.cuenta)}" ${c.releyendo || c.modo === 'apagado' ? 'disabled' : ''} title="Vuelve a revisar sus chats y trae otra vez el último mes">${c.releyendo ? 'Pedido…' : 'Volver a leer'}</button></div>`).join('') || '<p class="tenue">Cuando una PC de los bots reporte, aquí salen sus perfiles.</p>'
  }

  // Arriba de los chats: cuántos perfiles ya se leyeron, para que «solo salen los de uno» no parezca una falla.
  function avanceLectura(lista) {
    const activos = lista.filter((c) => c.estado !== 'apagado')
    const faltan = activos.filter((c) => c.estado === 'sin_datos')
    const viejos = faltan.filter((c) => c.version_vieja)
    const caja = $('#bots-msg-avance')
    caja.hidden = !faltan.length
    if (!faltan.length) return
    caja.textContent = viejos.length
      ? `La PC «${viejos[0].pc}» todavía no instala el último cambio de los bots: por eso faltan los chats de ${viejos.length} ${viejos.length === 1 ? 'perfil' : 'perfiles'}. Lo instala sola al terminar su vuelta; para que sea ya, cierra y vuelve a abrir el programa de los bots en esa PC.`
      : `Ya se leyeron ${activos.length - faltan.length} de ${activos.length} perfiles. Los demás se leen por turnos y sus chats aparecen aquí solos; el motivo de cada uno está en «Cómo se leen los mensajes».`
  }

  async function pintarGeneralLectura() {
    const { general } = await api('GET', '/api/bots')
    const a = { ...(general.actual || {}), ...(general.cambiado || {}) }
    const f = $('#bots-lectura-general')
    f.chats_por_vuelta.value = a.chats_por_vuelta ?? 30
    f.dias_chat_viejo.value = a.dias_chat_viejo ?? 3
  }

  // ---------- mensajes ----------
  async function pintarChats() {
    const q = new URLSearchParams()
    if ($('#bots-msg-cuenta').value) q.set('cuenta', $('#bots-msg-cuenta').value)
    if ($('#bots-msg-buscar').value.trim()) q.set('q', $('#bots-msg-buscar').value.trim())
    const ver = $('#bots-msg-ver').value
    if (ver) q.set('ver', ver)
    try {
      const d = await api('GET', `/api/bots/mensajes?${q}`)
      pintarLectura(d.lectura || [])
      const sel = $('#bots-msg-cuenta')
      const elegida = sel.value
      sel.innerHTML = `<option value="">Todas las cuentas</option>${[...new Map([...(d.lectura || []), ...d.cuentas].map((c) => [c.cuenta, c.chats])).entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([c, n]) => `<option value="${esc(c)}">${esc(c)} (${n})</option>`).join('')}`
      sel.value = elegida
      $('#bots-chats').innerHTML = d.chats.length
        ? d.chats.map((c) => `<button type="button" class="bot-chat${e.chat && e.chat.cuenta === c.cuenta && e.chat.conv === c.conv_id ? ' activo' : ''}" data-bot-chat="${esc(c.cuenta)}" data-conv="${esc(c.conv_id)}">
            <span class="fila"><strong>${esc(c.autor || 'Cliente')}</strong>${c.vendido ? '<span class="bot-chip ok">Vendido</span>' : c.espera ? '<span class="bot-chip espera">Espera</span>' : c.interesado ? '<span class="bot-chip">Preguntó</span>' : ''}<span class="tenue bot-chat-hora">${esc(horaLocal(c.ultimo))}</span></span>
            <span class="tenue">${esc(c.cuenta)} · ${c.n} ${c.n === 1 ? 'mensaje' : 'mensajes'}</span>
            <span class="bot-chat-ultimo">${c.ultimo_es_nuestro ? 'Tú: ' : ''}${esc(c.ultimo_texto.slice(0, 120))}</span></button>`).join('')
        : `<p class="tenue">${esc(sinChats(d, elegida))}</p>`
    } catch (err) {
      $('#bots-chats').innerHTML = `<p class="tenue">${esc(err.message)}</p>`
    }
  }

  // Lista vacía: el motivo de esa cuenta, no un «sin mensajes» a secas.
  function sinChats(d, cuenta) {
    if ($('#bots-msg-buscar').value.trim()) return 'Ningún chat coincide con lo que buscas.'
    const VACIO = { espera: 'Nadie espera respuesta.', seguimiento: 'No hay nadie a quien darle seguimiento por ahora.', interesados: 'Nadie ha preguntado por un equipo.', vendidos: 'Todavía no hay ventas marcadas. Abre el chat de quien compró y pulsa «Marcar como vendido».' }[$('#bots-msg-ver').value]
    if (VACIO) return VACIO
    const l = cuenta && (d.lectura || []).find((c) => c.cuenta === cuenta)
    if (l) return `Sin chats de ${l.nombre_fb || cuenta}. ${l.motivo}`
    return 'Sin mensajes todavía. Llegan cuando las PCs de los bots reportan (el último mes y lo que llegue después).'
  }

  async function abrirChat(cuenta, conv) {
    e.chat = { cuenta, conv }
    document.querySelectorAll('.bot-chat').forEach((b) => b.classList.toggle('activo', b.dataset.botChat === cuenta && b.dataset.conv === conv))
    const caja = $('#bots-chat')
    try {
      const d = await api('GET', `/api/bots/mensajes/${encodeURIComponent(cuenta)}/${encodeURIComponent(conv)}`)
      if (!e.chat || e.chat.cuenta !== cuenta || e.chat.conv !== conv) return
      const escrito = caja.querySelector('#bots-responder textarea')
      const borrador = e.pintado === `${cuenta}\n${conv}` && escrito ? { texto: escrito.value, foco: document.activeElement === escrito, cursor: escrito.selectionStart } : null // el refresco de cada 20 s no borra lo que se está escribiendo
      e.pintado = `${cuenta}\n${conv}`
      const ESTADO = { en_cola: 'En cola: sale en la siguiente vuelta de mensajes de la cuenta', error: 'No se pudo mandar', vencida: 'No salió en 2 días', cancelado: 'Cancelado' }
      caja.innerHTML = `<div class="fila bot-chat-cabeza"><strong>${esc(d.mensajes.find((m) => m.direccion === 'in')?.autor || 'Cliente')}</strong><span class="tenue">perfil ${esc(cuenta)}</span>
          <span class="bot-marcas">${d.espera ? '<button type="button" data-bot-marca="atendido" title="Deja de contar como «espera respuesta» hasta que vuelva a escribir">Ya está atendido</button>' : ''}
          ${d.vendido ? `<span class="bot-chip ok" title="${esc(`Lo marcó ${d.vendido_por} el ${horaLocal(d.vendido)}`)}">Vendido</span><button type="button" data-bot-marca="no-vendido">Quitar</button>` : '<button type="button" data-bot-marca="vendido">Marcar como vendido</button>'}</span></div>
        <div class="bot-burbujas">${d.mensajes.map((m) => `<div class="bot-burbuja ${m.direccion === 'out' ? 'nuestra' : ''}"><div>${esc(m.texto)}</div>
          <span class="tenue">${esc(horaLocal(m.ts))}${m.categoria === 'labcel' ? ` · ${esc(m.autor)}` : m.categoria === 'auto' ? ' · bot' : ''}</span></div>`).join('')}</div>
        ${d.salida.length ? `<div class="bot-salida">${d.salida.map((s) => `<div class="bot-salida-item ${s.estado}"><span>${esc(s.texto)}</span><span class="tenue">${esc(ESTADO[s.estado] || s.estado)}${s.error ? `: ${esc(s.error)}` : ''} · ${esc(s.quien || '')}</span>
          ${s.estado === 'en_cola' ? `<button type="button" data-bot-cancelar="${s.id}">Cancelar</button>` : ''}</div>`).join('')}</div>` : ''}
        ${d.solo_lista ? '<p class="tenue">De este chat solo se ve el último mensaje, porque el perfil está en «Solo ver el último mensaje» (así en Facebook sigue sin leer). Para ver la conversación y contestar desde aquí, cambia el perfil a «Leer completos, sin contestar».</p>' : `<form id="bots-responder" class="bot-responder"><textarea name="texto" rows="3" maxlength="2000" placeholder="Escribe la respuesta: sale desde el perfil de Facebook de ${esc(cuenta)}"></textarea>
          <span class="bot-responder-botones"><button type="button" id="bots-borrador" title="La IA lee la conversación y te propone un mensaje; tú lo revisas y lo mandas">${d.seguimiento ? 'Proponer seguimiento' : 'Escribir con IA'}</button><button class="primario">Mandar desde el perfil</button></span></form>
        <p class="tenue">Se escribe en el chat en la siguiente vuelta de mensajes de esa cuenta (puede tardar unos minutos). Si la cuenta está pausada o fuera de horario, espera.</p>`}`
      const burbujas = caja.querySelector('.bot-burbujas')
      burbujas.scrollTop = burbujas.scrollHeight
      const nuevo = caja.querySelector('#bots-responder textarea')
      if (borrador && nuevo) {
        nuevo.value = borrador.texto
        if (borrador.foco) { nuevo.focus(); nuevo.setSelectionRange(borrador.cursor, borrador.cursor) }
      }
    } catch (err) {
      caja.innerHTML = `<p class="tenue">${esc(err.message)}</p>`
    }
  }

  const rutaChat = () => `/api/bots/mensajes/${encodeURIComponent(e.chat.cuenta)}/${encodeURIComponent(e.chat.conv)}`
  async function marcar(que) {
    await api('PUT', rutaChat(), que === 'atendido' ? { atendido: true } : { vendido: que === 'vendido' })
    pintarChats()
    abrirChat(e.chat.cuenta, e.chat.conv)
  }
  async function pedirBorrador(b) {
    const caja = $('#bots-responder textarea')
    if (caja.value.trim() && !confirm('¿Cambiar lo que ya escribiste por la propuesta de la IA?')) return
    const { cuenta, conv } = e.chat
    const antes = b.textContent
    b.disabled = true
    b.textContent = 'Escribiendo…'
    try {
      const { texto } = await api('POST', `${rutaChat()}/borrador`)
      if (e.chat?.cuenta !== cuenta || e.chat?.conv !== conv) return // ya abrió otro chat
      const ahora = $('#bots-responder textarea')
      ahora.value = texto
      ahora.focus()
    } finally {
      const x = $('#bots-borrador')
      if (x) { x.disabled = false; x.textContent = antes }
    }
  }

  // ---------- mejora ----------
  const AJUSTES = [
    ['enfoque', 'En qué se enfocan las publicaciones', 'texto', 'p. ej. «ventas de fin de año, que el enganche es desde $50»'],
    ['enfoque_mensajes', 'Cómo contestar mensajes', 'texto', 'p. ej. «pregunta siempre de qué ciudad es y invítalo a la sucursal»'],
    ['evitar', 'Frases o ideas que nunca se usan (una por renglón)', 'lista', ''],
    ['titulo_max', 'Largo máximo del título (caracteres)', 'num', '30', 12, 60],
    ['titulo_palabras_max', 'Máximo de palabras en el título', 'num', '4', 2, 10],
    ['descripcion_max', 'Largo máximo de la descripción (caracteres)', 'num', '300', 80, 1000],
  ]
  const MODOS = { normal: 'Normal: elige la promoción según lo que ha funcionado', explorar: 'Explorar: prueba todas las promociones parejo (para descubrir nuevas)', aprovechar: 'Aprovechar: usa mucho más las promociones que más clientes traen' }

  async function pintarMejora() {
    const caja = $('#bots-mejora-cuerpo')
    try {
      e.mejora = await api('GET', '/api/bots/mejora')
    } catch (err) {
      caja.innerHTML = `<p class="tenue">${esc(err.message)}</p>`
      return
    }
    const { rend, motivos, general, sugerencia } = e.mejora
    const cambiado = general.cambiado || {}
    const cuentas = Object.entries(rend.cuentas).sort((a, b) => b[1].por_publicacion - a[1].por_publicacion)
    const angulos = Object.entries(rend.angulos).sort((a, b) => b[1].por_publicacion - a[1].por_publicacion)
    const TIPO = { mal: 'mal', atras: 'aviso', bien: 'ok' }
    caja.innerHTML = `
      <div class="tarjeta"><div class="fila"><strong>Motivos de mejora</strong><span class="tenue">${rend.actualizado ? `datos de las PCs ${esc(horaLocal(rend.actualizado))}` : 'todavía no llegan datos de rendimiento (cada 30 min)'}</span></div>
        ${motivos.length ? `<ul class="bot-motivos">${motivos.map((m) => `<li class="${TIPO[m.tipo] || ''}"><strong>${m.cuenta ? `${esc(m.cuenta)}: ` : ''}</strong>${esc(m.motivo)}<br><span class="tenue">${esc(m.sugerencia)}</span></li>`).join('')}</ul>` : '<p class="tenue">Sin motivos por ahora.</p>'}</div>

      <div class="tarjeta"><div class="fila"><strong>Sugerencias de la IA</strong><button type="button" id="bots-sugerir" class="primario">Pedir sugerencias a la IA</button></div>
        <div id="bots-sugerencia">${pintarSugerencia(sugerencia)}</div></div>

      <div class="tarjeta"><strong>Cómo trabajan las cuentas</strong>
        <form id="bots-mejora-form" class="bots-mejora-form">
          ${AJUSTES.map(([k, t, tipo, ph, min, max]) => {
            const v = cambiado[k]
            if (tipo === 'texto') return `<label>${t}<textarea name="${k}" rows="2" maxlength="4000" placeholder="${esc(ph)}">${esc(v || '')}</textarea></label>`
            if (tipo === 'lista') return `<label>${t}<textarea name="${k}" rows="3">${esc((v || []).join('\n'))}</textarea></label>`
            return `<label>${t}<input name="${k}" type="number" min="${min}" max="${max}" placeholder="${ph} (como ahora)" value="${v ?? ''}"></label>`
          }).join('')}
          <label>Cómo elegir la promoción de cada anuncio<select name="modo_mejora">${Object.entries(MODOS).map(([k, t]) => `<option value="${k}"${(cambiado.modo_mejora || 'normal') === k ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
          <label class="bot-casilla"><input type="checkbox" name="copiar_exitosas"${cambiado.copiar_exitosas ? ' checked' : ''}> Copiar lo que funciona: todas las cuentas toman de base los títulos que más clientes traen en otras cuentas (con un cambio, para que Facebook no los vea repetidos)</label>
          <div class="fila"><button class="primario">Guardar</button><span id="bots-mejora-aviso" class="tenue"></span></div>
        </form>
        <p class="tenue">Además, cada día los bots aprenden entre ellos solos: los títulos y ganchos que más chats traen se usan de ejemplo en todas las cuentas.</p></div>

      <div class="tarjeta"><strong>Rendimiento por cuenta (últimos ${rend.dias} días)</strong>
        <p class="tenue">${rend.exacto ? 'Cada persona cuenta para el anuncio por el que preguntó.' : 'Las personas que trajo cada anuncio son un cálculo aproximado: las que escribieron en las 24 horas siguientes.'}</p>
        ${cuentas.length ? `<div class="tabla-ancha"><table class="bot-tabla"><thead><tr><th>Cuenta</th><th>Publicaciones</th><th>Personas que trajeron</th><th>Por publicación</th><th>Personas en total</th><th>Se les contestó</th><th>Compraron</th></tr></thead><tbody>
          ${cuentas.map(([c, v]) => `<tr><td>${esc(c)}</td><td>${v.publicaciones}</td><td>${v.chats_de_publicaciones}</td><td><strong>${v.por_publicacion}</strong></td><td>${v.personas}</td><td>${v.contestadas_pct === null ? 'no se sabe' : `${v.contestadas_pct}%`}</td><td>${v.vendidas}</td></tr>`).join('')}</tbody></table></div>` : '<p class="tenue">Sin datos todavía.</p>'}</div>

      <div class="tarjeta"><strong>Promociones</strong>
        ${angulos.length ? `<div class="tabla-ancha"><table class="bot-tabla"><thead><tr><th>Promoción</th><th>Publicaciones</th><th>Personas</th><th>Por publicación</th></tr></thead><tbody>
          ${angulos.map(([a, v]) => `<tr><td>${esc(a)}</td><td>${v.publicaciones}</td><td>${v.chats}</td><td><strong>${v.por_publicacion}</strong></td></tr>`).join('')}</tbody></table></div>` : '<p class="tenue">Sin datos todavía.</p>'}</div>

      <div class="tarjeta"><strong>Títulos que más clientes traen (todas las cuentas)</strong>
        ${rend.ranking.length ? `<ol class="bot-ranking">${rend.ranking.map(([t, n]) => `<li>${esc(t)} <span class="tenue">${n} puntos</span></li>`).join('')}</ol>` : '<p class="tenue">Todavía no hay suficientes datos (se arma con los clics y chats del historial de Marketplace).</p>'}
        ${rend.publicaciones.length ? `<details><summary>Últimas publicaciones y a cuántas personas trajeron</summary><div class="tabla-ancha"><table class="bot-tabla"><thead><tr><th>Cuándo</th><th>Cuenta</th><th>Título</th><th>Personas</th></tr></thead><tbody>
          ${rend.publicaciones.slice(0, 60).map((p) => `<tr><td>${esc(horaLocal(p.ts))}</td><td>${esc(p.cuenta)}</td><td title="${esc(p.angulo)}">${esc(p.titulo)}</td><td>${p.chats}</td></tr>`).join('')}</tbody></table></div></details>` : ''}</div>

      ${rend.manual?.resumen ? `<div class="tarjeta"><strong>Lo que aprendieron los bots</strong><p>${esc(rend.manual.resumen)}</p>
        ${rend.manual.cuentas?.length ? `<p class="tenue">Con datos de ${rend.manual.cuentas.length} ${rend.manual.cuentas.length === 1 ? 'perfil' : 'perfiles'}: ${esc(rend.manual.cuentas.join(', '))}.</p>` : ''}
        ${rend.manual.consejos?.length ? `<strong>Consejos</strong><ul>${rend.manual.consejos.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
        ${rend.manual.evitar?.length ? `<strong>Evitar</strong><ul>${rend.manual.evitar.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div>` : ''}`
  }

  function pintarSugerencia(s) {
    if (!s) return '<p class="tenue">La IA compara todos los perfiles (clics, personas, títulos y promociones) y propone ajustes que puedes aplicar con un clic.</p>'
    const ajustes = Object.entries(s.ajustes || {})
    return `<p>${esc(s.resumen)}</p><p class="tenue">${esc(horaLocal(s.hecha))}${s.por ? ` · pedida por ${esc(s.por)}` : ''}</p>
      ${ajustes.length ? `<strong>Ajustes que propone</strong><ul>${ajustes.map(([k, v]) => `<li>${esc(AJUSTES.find((a) => a[0] === k)?.[1] || (k === 'modo_mejora' ? 'Cómo elegir la promoción' : k === 'copiar_exitosas' ? 'Copiar lo que funciona' : k))}: <strong>${esc(Array.isArray(v) ? v.join(' · ') : typeof v === 'boolean' ? (v ? 'sí' : 'no') : String(v))}</strong></li>`).join('')}</ul>
        <p><button type="button" id="bots-aplicar">Aplicar estos ajustes</button></p>` : ''}
      ${s.promociones_nuevas?.length ? `<strong>Promociones para probar</strong><ul>${s.promociones_nuevas.map((p, i) => `<li>${esc(p)} <button type="button" data-bot-promo="${i}">Agregar</button></li>`).join('')}</ul>` : ''}
      ${s.motivos?.length ? `<strong>Por cuenta</strong><ul>${s.motivos.map((m) => `<li><strong>${m.cuenta ? `${esc(m.cuenta)}: ` : ''}</strong>${esc(m.motivo)} <span class="tenue">${esc(m.sugerencia)}</span></li>`).join('')}</ul>` : ''}`
  }

  function ajustesDelForm(f) {
    const a = {}
    for (const [k, , tipo] of AJUSTES) {
      const v = f[k].value.trim()
      if (tipo === 'texto') a[k] = v || null
      else if (tipo === 'lista') { const l = v.split('\n').map((x) => x.trim()).filter(Boolean); a[k] = l.length ? l : null }
      else a[k] = v ? Number(v) : null
    }
    a.modo_mejora = f.modo_mejora.value === 'normal' ? null : f.modo_mejora.value
    a.copiar_exitosas = f.copiar_exitosas.checked ? true : null
    return a
  }

  async function aplicarSugerencia() {
    const s = e.mejora?.sugerencia
    if (!s) return
    const validos = new Set([...AJUSTES.map((a) => a[0]), 'modo_mejora', 'copiar_exitosas'])
    const a = Object.fromEntries(Object.entries(s.ajustes || {}).filter(([k]) => validos.has(k)))
    if (!Object.keys(a).length) return
    if (!confirm('¿Aplicar los ajustes que propone la IA a todas las cuentas? Puedes cambiarlos después aquí mismo.')) return
    await api('PUT', '/api/bots/general', { ajustes: a })
    pintarMejora()
  }

  async function agregarPromocion(i) {
    const p = e.mejora?.sugerencia?.promociones_nuevas?.[i]
    if (!p) return
    const g = e.mejora.general
    const actuales = g.cambiado?.angulos || g.actual?.angulos || []
    if (actuales.includes(p)) return alert('Esa promoción ya está.')
    if (!confirm(`¿Agregar «${p}» a las promociones de Marketplace de todas las cuentas?`)) return
    await api('PUT', '/api/bots/general', { ajustes: { angulos: [...actuales, p] } })
    alert('Agregada. La ves y la puedes quitar en «Promociones y mensajes».')
    pintarMejora()
  }

  // ---------- eventos ----------
  $('#p-bots').addEventListener('click', async (ev) => {
    const b = ev.target.closest('button')
    if (!b) return
    try {
      if (b.dataset.botsSeccion) return mostrar(b.dataset.botsSeccion)
      if (b.dataset.irBots) {
        mostrar(b.dataset.irBots === 'lectura' ? 'mensajes' : b.dataset.irBots)
        if (b.dataset.irBots === 'lectura') { $('#bots-lectura').open = true; $('#bots-lectura').scrollIntoView({ block: 'nearest' }) }
        return
      }
      if (b.dataset.platicar) { mostrar('platica'); return platica.mandar(b.dataset.platicar) }
      if (b.dataset.irChats) return irAChats(b.dataset.irChats, b.dataset.cuenta)
      if ('irGastos' in b.dataset) return irA('gastos')
      if (b.id === 'bots-notificar') { await Notification.requestPermission(); return pintarResumen() }
      if (b.dataset.botMarca) return await marcar(b.dataset.botMarca)
      if (b.id === 'bots-borrador') return await pedirBorrador(b)
      if (b.dataset.botsFiltro) {
        e.filtroFotos = b.dataset.botsFiltro
        document.querySelectorAll('[data-bots-filtro]').forEach((x) => x.classList.toggle('activa', x === b))
        return pintarFotos()
      }
      if (b.id === 'bots-fotos-agregar') return $('#bots-fotos-archivo').click()
      if (b.dataset.botFoto) {
        const quitar = b.dataset.quitar === '1'
        if (quitar && !confirm('¿Quitar esta foto? Las PCs dejan de usarla en anuncios nuevos (no se borra del código).')) return
        b.disabled = true
        await api('PUT', `/api/bots/banco/${b.dataset.botFoto}`, { quitada: quitar })
        return pintarFotos()
      }
      if (b.dataset.lecturaReleer) {
        await api('PUT', `/api/bots/cuentas/${encodeURIComponent(b.dataset.lecturaReleer)}`, { ajustes: { releer: Math.floor(Date.now() / 1000) } })
        return pintarChats()
      }
      if (b.dataset.botChat) {
        await abrirChat(b.dataset.botChat, b.dataset.conv)
        const chat = $('#bots-chat')
        if (chat.offsetTop > $('#bots-chats').offsetTop + 50) chat.scrollIntoView({ block: 'start' })
        return // en pantallas angostas queda debajo de la lista
      }
      if (b.dataset.botCancelar) {
        await api('DELETE', `/api/bots/salida/${b.dataset.botCancelar}`)
        return abrirChat(e.chat.cuenta, e.chat.conv)
      }
      if (b.id === 'bots-sugerir') {
        b.disabled = true
        b.textContent = 'Pensando…'
        try {
          e.mejora.sugerencia = await api('POST', '/api/bots/mejora/sugerir')
          $('#bots-sugerencia').innerHTML = pintarSugerencia(e.mejora.sugerencia)
        } finally {
          b.disabled = false
          b.textContent = 'Pedir sugerencias a la IA'
        }
        return
      }
      if (b.id === 'bots-aplicar') return aplicarSugerencia()
      if (b.dataset.botPromo) return agregarPromocion(Number(b.dataset.botPromo))
    } catch (err) {
      alert(err.message)
    }
  })
  $('#bots-lectura-lista').addEventListener('change', async (ev) => {
    const cuenta = ev.target.dataset.lecturaModo
    if (!cuenta) return
    const modo = ev.target.value
    const antes = e.lectura.find((c) => c.cuenta === cuenta)?.modo
    const AVISO = {
      leer: `Los chats de «${cuenta}» se van a abrir y en Facebook van a quedar como leídos: ella ya no los verá en negritas. ¿Cambiar?`,
      contesta: `La IA va a contestar los mensajes de los clientes desde el perfil «${cuenta}» y a mandarlos al CRM. ¿Cambiar?`,
    }
    ev.target.blur()
    if (AVISO[modo] && !confirm(AVISO[modo])) { ev.target.value = antes; return }
    try {
      await api('PUT', `/api/bots/cuentas/${encodeURIComponent(cuenta)}`, { ajustes: { modo_mensajes: modo } })
      $('#bots-lectura-aviso').textContent = `Guardado: «${cuenta}» cambia en su siguiente vuelta de mensajes.`
    } catch (err) {
      alert(err.message)
    }
    pintarChats()
  })
  $('#p-bots').addEventListener('submit', async (ev) => {
    if (ev.target.id === 'bots-lectura-general') {
      ev.preventDefault()
      const f = ev.target
      try {
        await api('PUT', '/api/bots/general', { ajustes: { chats_por_vuelta: Number(f.chats_por_vuelta.value), dias_chat_viejo: Number(f.dias_chat_viejo.value) } })
        $('#bots-lectura-aviso').textContent = 'Guardado: aplica desde la siguiente vuelta.'
      } catch (err) {
        alert(err.message)
      }
    }
    if (ev.target.id === 'bots-responder') {
      ev.preventDefault()
      const texto = ev.target.texto.value.trim()
      if (!texto || !e.chat) return
      if (!confirm(`¿Mandar este mensaje desde el perfil «${e.chat.cuenta}» de Facebook?\n\n${texto}`)) return
      try {
        await api('POST', `/api/bots/mensajes/${encodeURIComponent(e.chat.cuenta)}/${encodeURIComponent(e.chat.conv)}`, { texto })
        ev.target.texto.value = ''
        abrirChat(e.chat.cuenta, e.chat.conv)
      } catch (err) {
        alert(err.message)
      }
    }
    if (ev.target.id === 'bots-mejora-form') {
      ev.preventDefault()
      try {
        await api('PUT', '/api/bots/general', { ajustes: ajustesDelForm(ev.target) })
        $('#bots-mejora-aviso').textContent = 'Guardado: las PCs lo aplican desde su siguiente vuelta.'
      } catch (err) {
        alert(err.message)
      }
    }
  })
  $('#bots-fotos-archivo').addEventListener('change', (ev) => {
    if (ev.target.files.length) subirFotos(ev.target.files)
    ev.target.value = ''
  })
  let buscando = null
  $('#bots-msg-buscar').addEventListener('input', () => { clearTimeout(buscando); buscando = setTimeout(pintarChats, 350) })
  $('#bots-msg-cuenta').addEventListener('change', pintarChats)
  $('#bots-msg-ver').addEventListener('change', pintarChats)

  // Lo abierto se refresca mientras se ve (el chat abierto también).
  setInterval(() => {
    if ($('#p-bots').hidden) return
    if (e.seccion === 'resumen' && Date.now() - (e.resumenVisto || 0) > 55000) pintarResumen()
    if (e.seccion === 'platica') platica.refrescar()
    if (e.seccion === 'fotos' && e.fotosFaltan) pintarFotos({ siCambio: true })
    if (e.seccion === 'mensajes') { pintarChats(); if (e.chat) abrirChat(e.chat.cuenta, e.chat.conv) }
  }, 20000)

  return { mostrar, abrir: () => mostrar(e.seccion), seccion: () => e.seccion }
}
