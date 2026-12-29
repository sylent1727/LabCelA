// Llamadas del equipo (1.34, src/llamadas.js): cámara y micrófono entre varias personas (WebRTC, cada quien con cada
// quien), compartir pantalla, transcripción de lo que dice cada uno, guía de la llamada y resumen con la IA.
// Quien entra después manda la oferta a los que ya estaban; las cámaras se cambian con replaceTrack (sin renegociar).
import { abrirMicrofono, escucharTurno, mediosDisponibles, AVISO_SIN_MEDIOS } from './voz.js'
import { crearTranscriptor, puedeAqui } from './voz-local.js'
import { abrirCamaraConReintento, motivoCamara } from './camara.js'
import { crearAguante, esDeOtra, marcar, nuevaVez } from './aguante.js'
import { crearMismoLugar } from './mismo-lugar.js'
import { crearVideoGrande } from './video-grande.js'

export const INTERVALO_ENTRANTES_MS = 4000
export const SUENA_MS = 45000 // igual que en src/llamadas.js
export const GUIA_SOLA_MS = 5 * 60 * 1000

export function iniciarLlamadas({ api, $, esc, icono, yo, aBase64, alAbrirPestana }) {
  const fechaLocal = (t) => { const d = new Date(`${String(t).replace(' ', 'T')}Z`); return isNaN(d) ? String(t).slice(0, 16) : d.toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }
  const ll = { sala: null, descartadas: new Map(), sonando: null, revisando: false, vuelta: 0 }
  try { ll.disp = JSON.parse(localStorage.getItem('ll-dispositivos') || '{}') || {} } catch { ll.disp = {} }

  // ---------- pestaña: lista, nueva llamada, anteriores ----------
  // En el navegador, el aviso fuera de la página necesita permiso; en la app no hace falta.
  function pintarPermiso() {
    const p = window.labcel?.llamadaEntrante ? 'granted' : globalThis.Notification?.permission
    $('#ll-permiso').hidden = p === 'granted' || !p
    $('#ll-permitir').hidden = p !== 'default'
    $('#ll-permiso-texto').textContent = p === 'denied' ? 'Tu navegador tiene apagados los avisos de LabCel: si te llaman, solo suena aquí. Se encienden en el candado junto a la dirección.' : 'Para que te salga el aviso de una llamada aunque estés en otra ventana, permite las notificaciones.'
  }
  async function abrir() {
    if (ll.sala) return mostrarSala(true)
    mostrarSala(false)
    pintarPermiso()
    try {
      pintarLista(await api('GET', '/api/llamadas'))
    } catch (e) {
      $('#ll-activas').innerHTML = `<p class="tenue">${esc(e.message)}</p>`
    }
  }

  function mostrarSala(si) {
    $('#ll-inicio').hidden = si
    $('#ll-sala').hidden = !si
  }

  function pintarLista(d) {
    $('#ll-activas').innerHTML = d.activas.length
      ? d.activas.map((l) => `<div class="tarjeta ll-tarjeta"><div class="fila"><strong>${esc(l.titulo)}</strong>
          <span class="tenue">de ${esc(l.creador)}</span>
          <span class="tenue">${l.conectados.length ? `${l.conectados.length} adentro: ${esc(l.conectados.map((c) => c.nombre).join(', '))}` : 'nadie adentro todavía'}</span>
          <button class="primario ll-unirme" data-ll-entrar="${l.id}">Entrar</button>
          <button type="button" data-ll-enlace="${l.id}" title="Para quien no tiene la app: entra desde su teléfono o PC">Enlace</button>
          ${l.creador_id === yo().usuario.id || ['admin', 'dev'].includes(yo().usuario.rol) ? `<button type="button" data-ll-terminar-lista="${l.id}" title="Termina la llamada para todos">Terminar</button>` : ''}</div>
          ${l.objetivo ? `<p class="tenue">${esc(l.objetivo)}</p>` : ''}
          <p class="tenue">Invitados: ${esc([l.creador, ...l.invitados.map((i) => i.nombre)].join(', '))}</p></div>`).join('')
      : '<p class="tenue">No hay llamadas en curso. Crea una e invita a quien quieras.</p>'
    $('#ll-anteriores').innerHTML = d.anteriores.length
      ? `<ul class="ll-anteriores">${d.anteriores.map((l) => `<li><button type="button" class="ll-enlace" data-ll-ver="${l.id}">${esc(l.titulo)}</button>
          <span class="tenue">${esc(fechaLocal(l.creada))} · de ${esc(l.creador)} · ${l.lineas} líneas${l.resumen ? ' · con resumen' : ''}</span></li>`).join('')}</ul><div id="ll-detalle"></div>`
      : '<p class="tenue">Todavía no hay llamadas anteriores.</p>'
  }

  async function nueva() {
    const personas = (await api('GET', '/api/llamadas/personas')).filter((p) => p.id !== yo().usuario.id)
    const dlg = $('#ll-dialogo')
    $('#ll-form').innerHTML = `<strong>Nueva llamada</strong>
      <label>Título<input name="titulo" maxlength="120" placeholder="p. ej. Revisión de ventas de la semana"></label>
      <label>Objetivo (opcional: con esto la IA arma la guía de la llamada)<textarea name="objetivo" rows="3" maxlength="2000" placeholder="De qué se va a hablar y qué se quiere decidir"></textarea></label>
      <fieldset class="ll-personas"><legend>Invitar</legend>${personas.map((p) => `<label><input type="checkbox" name="invitado" value="${p.id}"> ${esc(p.nombre)}</label>`).join('') || '<p class="tenue">No hay más personas en el equipo.</p>'}</fieldset>
      <div class="fila ll-botones"><button type="button" data-ll-cerrar>Cancelar</button><button class="primario">Crear y entrar</button></div>`
    $('#ll-form').onsubmit = async (ev) => {
      ev.preventDefault()
      const f = ev.target
      try {
        const l = await api('POST', '/api/llamadas', { titulo: f.titulo.value, objetivo: f.objetivo.value, invitados: [...f.querySelectorAll('[name=invitado]:checked')].map((x) => Number(x.value)) })
        dlg.close()
        entrar(l.id)
      } catch (e) {
        alert(e.message)
      }
    }
    dlg.showModal()
  }

  // Palabras que la transcripción debe conocer (1.48): se guardan para todo el equipo.
  async function abrirPalabras() {
    const { texto } = await api('GET', '/api/llamadas/palabras')
    const dlg = $('#ll-dialogo')
    $('#ll-form').innerHTML = `<strong>Nombres y palabras de la transcripción</strong>
      <p class="tenue">Los nombres del equipo y de los perfiles de los bots ya los conoce. Agrega aquí marcas, clientes o palabras que salgan mal, una por renglón. Si ves cómo la escribe mal, ponlo después de un «=».</p>
      <label>Palabras<textarea name="palabras" rows="9" maxlength="6000" placeholder="TaskUs = tasus, tasque&#10;LabCel = la upsel, absel&#10;Marketplace">${esc(texto)}</textarea></label>
      <div class="fila ll-botones"><button type="button" data-ll-cerrar>Cancelar</button><button class="primario">Guardar</button></div>`
    $('#ll-form').onsubmit = async (ev) => {
      ev.preventDefault()
      try {
        await api('PUT', '/api/llamadas/palabras', { texto: ev.target.palabras.value })
        dlg.close()
      } catch (e) {
        alert(e.message)
      }
    }
    dlg.showModal()
  }

  // Enlace para quien no tiene cuenta ni app (1.37): se copia o se comparte; también se puede quitar.
  async function abrirEnlace(id) {
    const { enlace, vence } = await api('POST', `/api/llamadas/${id}/enlace`)
    const direccion = `${location.origin}/unirse#${enlace}`
    const local = /^(localhost|127\.|\[::1\])/.test(location.hostname)
    const dlg = $('#ll-dialogo')
    $('#ll-form').onsubmit = (ev) => ev.preventDefault()
    $('#ll-form').innerHTML = `<strong>Invitar con un enlace</strong>
      <p class="tenue">Quien lo abra escribe su nombre y entra con cámara o solo con voz, desde su teléfono o una PC, sin instalar nada. No ve la transcripción ni nada más de LabCel, y lo que diga no sale en la transcripción.</p>
      <div class="ll-enlace-caja"><input readonly value="${esc(direccion)}" aria-label="Enlace de la llamada"><button type="button" class="primario" data-copiar>Copiar</button></div>
      ${local ? '<p class="ll-aviso-local">Este LabCel solo funciona en esta computadora: el enlace no abre desde otro teléfono o PC. Haz la llamada en el servidor del equipo.</p>' : ''}
      <p class="tenue">Cualquiera que tenga el enlace puede entrar mientras haya alguien del equipo adentro. Deja de servir al terminar la llamada o en 24 horas (${esc(fechaLocal(vence.slice(0, 19)))}).</p>
      <div class="fila ll-botones"><button type="button" data-quitar title="El enlace deja de servir y salen quienes entraron con él">Quitar enlace</button>${navigator.share ? '<button type="button" data-compartir>Compartir…</button>' : ''}<button type="button" data-ll-cerrar>Listo</button></div>`
    const caja = $('#ll-form')
    caja.querySelector('input').onfocus = (ev) => ev.target.select()
    caja.querySelector('[data-copiar]').onclick = async (ev) => {
      try {
        await navigator.clipboard.writeText(direccion)
        ev.target.textContent = 'Copiado'
        setTimeout(() => { ev.target.textContent = 'Copiar' }, 2500)
      } catch { caja.querySelector('input').focus() }
    }
    if (navigator.share) caja.querySelector('[data-compartir]').onclick = () => navigator.share({ title: 'Llamada de LabCel', url: direccion }).catch(() => {})
    caja.querySelector('[data-quitar]').onclick = async () => {
      if (!confirm('¿Quitar el enlace? Deja de servir y salen de la llamada quienes entraron con él.')) return
      try { await api('DELETE', `/api/llamadas/${id}/enlace`); dlg.close() } catch (e) { alert(e.message) }
    }
    if (!dlg.open) dlg.showModal()
  }

  async function verAnterior(id) {
    const caja = $('#ll-detalle')
    caja.innerHTML = '<p class="tenue">Cargando…</p>'
    try {
      const l = await api('GET', `/api/llamadas/${id}`)
      caja.innerHTML = `<div class="tarjeta"><div class="fila"><strong>${esc(l.titulo)}</strong><span class="tenue">${esc(fechaLocal(l.creada))}</span>
          <button type="button" data-ll-resumir="${l.id}"${l.lineas.length ? '' : ' disabled'}>${l.resumen ? 'Rehacer resumen' : 'Resumen y pendientes'}</button></div>
        <div id="ll-detalle-resumen">${pintarResumen(l.resumen)}</div>
        <details${l.resumen ? '' : ' open'}><summary>Transcripción (${l.lineas.length} líneas)</summary><div class="ll-texto ll-texto-fijo">${l.lineas.map(pintarLinea).join('') || '<p class="tenue">No se transcribió nada.</p>'}</div></details></div>`
    } catch (e) {
      caja.innerHTML = `<p class="tenue">${esc(e.message)}</p>`
    }
  }

  // ---------- aviso de llamada entrante (fuera de la pestaña) ----------
  async function revisarEntrantes() {
    if (ll.revisando) return
    ll.revisando = true
    try {
      if (!ll.sala && yo()?.secciones?.includes('llamadas')) {
        // Lo que se descartó no vuelve a salir, salvo que llamen otra vez.
        const lista = (await api('GET', '/api/llamadas/entrantes')).filter((x) => !ll.descartadas.has(x.id) || x.suena > ll.descartadas.get(x.id))
        if (!ll.sala) {
          const e = lista.find((x) => x.suena) || lista[0]
          pintarEntrante(e)
          sonar(e?.suena ? e : null)
        }
        if (++ll.vuelta % 3 === 0 && !document.hidden && !$('#p-llamadas').hidden) pintarLista(await api('GET', '/api/llamadas'))
      } else {
        pintarEntrante(null)
        sonar(null)
      }
    } catch {} // un corte de red no calla ni repite el timbre; se acaba solo
    ll.revisando = false
  }
  // En un hilo aparte: con la ventana minimizada, los relojes de la página se frenan hasta a uno por minuto.
  try {
    const w = new Worker('/reloj.js')
    w.onmessage = revisarEntrantes
    w.postMessage(INTERVALO_ENTRANTES_MS)
  } catch { setInterval(revisarEntrantes, INTERVALO_ENTRANTES_MS) }

  function descartar(id) {
    ll.descartadas.set(id, Date.now() + 1e3 * 60 * 60 * 24 * 365) // hasta que se sepa cuándo sonó
    const s = ll.sonando
    if (s?.id === id) ll.descartadas.set(id, s.suena)
    pintarEntrante(null)
    sonar(null)
    api('POST', `/api/llamadas/${id}/rechazar`, {}).catch(() => {})
  }
  window.labcel?.alResponderLlamada?.(({ id, contestar }) => {
    if (!id) return
    if (contestar) entrar(id)
    else descartar(id)
  })

  // Suena como teléfono hasta que contesta, dice «Ahora no», cuelgan o pasan 45 s. Avisa fuera de la página: en la app con su
  // ventanita encima de todo; en el navegador (o una app vieja), con una notificación de la computadora.
  function sonar(e) {
    if (e ? ll.sonando?.id === e.id && ll.sonando.suena === e.suena : !ll.sonando) return
    const antes = ll.sonando
    ll.sonando = null
    if (antes) {
      antes.callar()
      antes.nota?.close()
      clearTimeout(antes.reloj)
      if (!e) window.labcel?.llamadaEntrante?.(null)?.catch?.(() => {})
    }
    if (!e) return
    const s = { id: e.id, suena: e.suena, callar: timbre(), nota: null, reloj: setTimeout(() => ll.sonando === s && sonar(null), SUENA_MS + 2000) }
    ll.sonando = s
    if (window.labcel?.llamadaEntrante) return window.labcel.llamadaEntrante({ id: e.id, quien: e.quien, titulo: e.titulo })?.catch?.(() => {})
    if (globalThis.Notification?.permission !== 'granted') return
    try {
      s.nota = new Notification(`${e.quien} te está llamando`, { body: `${e.titulo}\nHaz clic para contestar.`, icon: '/icono.png', tag: 'labcel-llamada', requireInteraction: true, silent: true })
      s.nota.onclick = () => { window.focus(); entrar(e.id) }
    } catch {}
  }

  function pintarEntrante(e) {
    const caja = $('#ll-entrante')
    caja.hidden = !e
    if (!e) return
    caja.innerHTML = `${icono('video')}<span><strong>${esc(e.quien)}</strong> te espera en la llamada «${esc(e.titulo)}»</span>
      <button class="primario" data-ll-entrar="${e.id}">Entrar</button><button data-ll-descartar="${e.id}">Ahora no</button>`
  }

  // Todo el timbre queda programado de una vez (dos tonos, pausa, y otra vez): así no lo frena una ventana escondida.
  function timbre() {
    try {
      const ctx = new AudioContext()
      const salida = ll.disp.salida && ctx.setSinkId?.(ll.disp.salida)
      salida?.catch?.(() => {})
      for (let t = 0; t < SUENA_MS / 1000; t += 2.6)
        for (const [cuando, tono] of [[0, 660], [0.22, 880], [0.6, 660], [0.82, 880]]) {
          const o = ctx.createOscillator()
          const g = ctx.createGain()
          const a = ctx.currentTime + t + cuando
          o.frequency.value = tono
          g.gain.setValueAtTime(0.0001, a)
          g.gain.exponentialRampToValueAtTime(0.25, a + 0.02)
          g.gain.exponentialRampToValueAtTime(0.0001, a + 0.21)
          o.connect(g).connect(ctx.destination)
          o.start(a)
          o.stop(a + 0.23)
        }
      return () => ctx.close().catch(() => {})
    } catch {
      return () => {}
    }
  }

  // Desde la llamada (1.53): llamarle a alguien más, o volver a llamar a quien no contestó.
  async function llamarA(s) {
    const adentro = new Set([yo().usuario.id, ...s.pares.keys()])
    const invitados = new Set([s.llamada.creador_id, ...s.llamada.invitados.map((i) => i.id)])
    const personas = (await api('GET', '/api/llamadas/personas')).filter((p) => !adentro.has(p.id))
    const dlg = $('#ll-dialogo')
    $('#ll-form').innerHTML = `<strong>Llamar a alguien</strong>
      <p class="tenue">Le suena y le sale el aviso aunque tenga LabCel minimizado, mientras lo tenga abierto.</p>
      <fieldset class="ll-personas"><legend>A quién</legend>${personas.map((p) => `<label><input type="checkbox" name="invitado" value="${p.id}"> ${esc(p.nombre)}${invitados.has(p.id) ? ' <span class="tenue">(invitado, no está)</span>' : ''}</label>`).join('') || '<p class="tenue">Ya están todos.</p>'}</fieldset>
      <div class="fila ll-botones"><button type="button" data-ll-cerrar>Cancelar</button><button class="primario"${personas.length ? '' : ' disabled'}>Llamar</button></div>`
    $('#ll-form').onsubmit = async (ev) => {
      ev.preventDefault()
      const ids = [...ev.target.querySelectorAll('[name=invitado]:checked')].map((x) => Number(x.value))
      if (!ids.length) return
      try {
        await api('POST', `/api/llamadas/${s.id}/invitar`, { usuarios: ids })
        dlg.close()
        agregarNota(`Llamando a ${personas.filter((p) => ids.includes(p.id)).map((p) => p.nombre).join(', ')}…`)
      } catch (e) {
        alert(e.message)
      }
    }
    dlg.showModal()
  }

  // ---------- dentro de la llamada ----------
  async function entrar(id) {
    if (ll.sala) {
      if (ll.sala.id === Number(id)) return alAbrirPestana()
      await salir()
    }
    if (!mediosDisponibles()) return alert(AVISO_SIN_MEDIOS)
    const s = { id: Number(id), pares: new Map(), local: null, mic: null, cam: null, pantalla: null, estado: { camara: false, micro: false, pantalla: false }, transcribir: false, ia: false, iaHablando: false, iaTermino: 0, oyendo: null, ultimaGuia: 0, lineasDesdeGuia: 0 }
    s.lugar = crearMismoLugar({
      yo: () => yo().usuario.id,
      pares: () => s.pares,
      mic: () => s.mic,
      encendido: () => s.estado.micro,
      callar: () => s.iaHablando || Date.now() - s.iaTermino < 800,
      silenciar: (id, si) => { const v = document.querySelector(`[data-ll-mosaico="${id}"] video`); if (v) v.muted = si },
      alCambiar: () => { if (ll.sala === s) { s.cerca = null; cambiarPistas(s); pintarLugar(s) } },
    })
    s.vez = nuevaVez()
    s.aguante = crearAguante({
      pares: () => s.pares,
      crear: (o, llamo) => Object.assign(crearPar(s, o.id, o.nombre, o.estado, llamo), { vez: o.vez }),
      quitar: (id) => { quitarPar(s, id); pintarInfo(s) },
      lugares: (l) => { s.lugares = l; s.lugar.poner(l) },
    })
    ll.sala = s
    pintarLugar(s)
    pintarEntrante(null)
    sonar(null)
    alAbrirPestana()
    mostrarSala(true)
    $('#ll-videos').innerHTML = ''
    $('#ll-texto').innerHTML = ''
    $('#ll-aviso').hidden = true
    // Cámara y micrófono: si no hay cámara, solo micrófono; si tampoco, entra a escuchar.
    try {
      s.local = await navigator.mediaDevices.getUserMedia({ audio: audioCon(ll.disp.micro, 'ideal'), video: videoCon(ll.disp.camara, 'ideal') })
    } catch (e) {
      try {
        s.local = await navigator.mediaDevices.getUserMedia({ audio: audioCon(ll.disp.micro, 'ideal') })
        aviso(`Entras solo con micrófono. ${motivoCamara(e)}`)
        if (/^(NotReadable|Abort)Error$/.test(e?.name)) recuperarCamara(s)
      } catch {
        s.local = new MediaStream()
        aviso('Sin micrófono ni cámara (o sin permiso): entras solo a ver y escuchar.')
      }
    }
    s.mic = s.local.getAudioTracks()[0] || null
    s.cam = s.local.getVideoTracks()[0] || null
    s.estado.micro = !!s.mic
    s.estado.camara = !!s.cam
    ponerMosaico(yo().usuario.id, `${yo().usuario.nombre} (tú)`, s.local, true)
    pintarMosaico(yo().usuario.id, s.estado)
    pintarControles()
    try {
      const d = await api('GET', `/api/llamadas/${s.id}`)
      if (ll.sala !== s) return
      s.llamada = d
      $('#ll-titulo').textContent = d.titulo
      for (const linea of d.lineas) agregarLinea(linea)
      pintarGuia(d.guia)
      pintarResumenSala(d.resumen)
    } catch (e) {
      aviso(e.message)
      return salir()
    }
    conectarEventos(s)
  }

  // ---------- conexión con el servidor ----------
  // Primero eventos en vivo (SSE). Si en 6 s no llega el «hola» (un proxy que los retiene, como Caddy comprimiendo)
  // o fallan antes de llegar, la página pregunta cada momento (/sondeo). Lo de la llamada funciona igual.
  function conectarEventos(s) {
    s.eventos?.close()
    s.eventos = new EventSource(`/api/llamadas/${s.id}/eventos?${pagina(s)}`)
    s.eventos.onmessage = (m) => {
      s.vivo = true
      clearTimeout(s.esperaHola)
      try { alEvento(s, JSON.parse(m.data)) } catch (e) { console.error(e) }
    }
    s.eventos.onerror = () => {
      if (ll.sala !== s) return
      if (!s.vivo) return usarSondeo(s)
      s.eventos.close()
      s.reconectando = true
      aviso(SIN_SERVIDOR)
      volverAEntrar(s)
    }
    s.esperaHola = setTimeout(() => { if (ll.sala === s && !s.vivo) usarSondeo(s) }, 6000)
  }

  const SIN_SERVIDOR = 'LabCel se está reconectando. La llamada sigue: no cuelgues.'
  const pagina = (s) => `vez=${s.vez}${s.entro ? '&sigue=1' : ''}`

  // El navegador no reintenta solo si le contestan un error (el 502 de cuando el servidor se actualiza): se espera a que
  // conteste y se entra otra vez, con la misma marca, sin tocar el video ni la voz.
  async function volverAEntrar(s) {
    if (s.volviendo) return
    s.volviendo = true
    for (let i = 0; ll.sala === s; i++) {
      await new Promise((r) => setTimeout(r, i ? 1000 : 300))
      let r
      try { r = await fetch(`/api/llamadas/${s.id}`, { credentials: 'same-origin', cache: 'no-store' }) } catch { continue }
      if (ll.sala !== s) return
      const d = await r.json().catch(() => ({}))
      if (r.ok && !d.terminada) break
      if (r.ok || [401, 403, 404].includes(r.status)) {
        await salir()
        return alert(r.ok ? 'La llamada ya terminó.' : d.error || 'Ya no puedes estar en esta llamada.')
      }
    }
    s.volviendo = false
    if (ll.sala === s) conectarEventos(s)
  }

  async function usarSondeo(s) {
    if (s.sondeo) return
    s.sondeo = true
    clearTimeout(s.esperaHola)
    s.eventos?.close()
    s.eventos = null
    let clave = ''
    while (ll.sala === s) {
      try {
        const r = await fetch(`/api/llamadas/${s.id}/sondeo?${clave ? `c=${clave}` : pagina(s)}`, { credentials: 'same-origin', cache: 'no-store' })
        if (ll.sala !== s) break
        if (r.status === 410) { clave = ''; continue }
        const d = await r.json().catch(() => ({}))
        if ([401, 403, 404, 409].includes(r.status)) {
          await salir()
          return alert(d.error || 'Ya no puedes estar en esta llamada.')
        }
        if (!r.ok) throw new Error(d.error || `Error ${r.status}`)
        clave = d.clave
        s.clave = clave
        for (const ev of d.eventos || []) {
          if (ll.sala !== s) break
          await alEvento(s, ev)
        }
      } catch {
        if (ll.sala !== s) break
        s.reconectando = true
        aviso(SIN_SERVIDOR)
        await new Promise((r) => setTimeout(r, 2000))
      }
    }
  }

  // ---------- micrófono, bocina y cámara ----------
  const audioCon = (id, modo = 'exact') => ({ echoCancellation: true, noiseSuppression: true, autoGainControl: true, ...(id ? { deviceId: { [modo]: id } } : {}) })
  const videoCon = (id, modo = 'exact') => ({ width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 20 }, ...(id ? { deviceId: { [modo]: id } } : {}) })
  const guardarDisp = () => { try { localStorage.setItem('ll-dispositivos', JSON.stringify(ll.disp)) } catch {} }
  const puedeSalida = () => typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype

  async function pintarDispositivos() {
    let lista = []
    try { lista = await navigator.mediaDevices.enumerateDevices() } catch {}
    const s = ll.sala
    const actual = {
      micro: s?.mic?.getSettings?.().deviceId || ll.disp.micro || 'default',
      camara: s?.cam?.getSettings?.().deviceId || ll.disp.camara || '',
      salida: ll.disp.salida || 'default',
    }
    const opciones = (tipo, sel, nombre) => {
      const de = lista.filter((d) => d.kind === tipo && d.deviceId)
      return de.map((d, i) => `<option value="${esc(d.deviceId)}"${d.deviceId === sel ? ' selected' : ''}>${esc(d.label || `${nombre} ${i + 1}`)}</option>`).join('')
    }
    $('#ll-sel-micro').innerHTML = opciones('audioinput', actual.micro, 'Micrófono') || '<option value="">No se encontró micrófono</option>'
    $('#ll-sel-camara').innerHTML = opciones('videoinput', actual.camara, 'Cámara') || '<option value="">No se encontró cámara</option>'
    $('#ll-sel-salida').innerHTML = opciones('audiooutput', actual.salida, 'Bocina') || '<option value="default">La de siempre</option>'
    $('#ll-sel-salida-caja').hidden = !puedeSalida()
  }

  async function cambiarMicro(id) {
    ll.disp.micro = id
    guardarDisp()
    const s = ll.sala
    if (!s || !id) return
    const nueva = (await navigator.mediaDevices.getUserMedia({ audio: audioCon(id) })).getAudioTracks()[0]
    if (ll.sala !== s) return nueva.stop()
    const habia = !!s.mic
    if (s.mic) { s.local.removeTrack(s.mic); s.mic.stop() }
    s.local.addTrack(nueva)
    s.mic = nueva
    if (!habia) s.estado.micro = true
    cambiarPistas(s)
    if (s.transcribir && s.oyendo) { dejarDeEscuchar(s); escucharMiVoz(s) }
  }

  // La cámara estaba ocupada al entrar: se intenta otra vez sola, sin detener la entrada a la llamada.
  async function recuperarCamara(s) {
    try {
      const nueva = await abrirCamaraConReintento((v) => navigator.mediaDevices.getUserMedia({ video: v }), videoCon(ll.disp.camara, 'ideal'), { esperas: [2000, 4000, 8000] })
      if (ll.sala !== s || s.cam) return nueva.stop()
      s.local.addTrack(nueva)
      s.cam = nueva
      s.estado.camara = true
      cambiarPistas(s)
      aviso('')
    } catch {}
  }

  async function encenderCamara() {
    try {
      await cambiarCamara($('#ll-sel-camara').value || ll.disp.camara || '')
      aviso('')
    } catch (e) {
      aviso(motivoCamara(e))
    }
  }

  async function cambiarCamara(id) {
    ll.disp.camara = id
    guardarDisp()
    const s = ll.sala
    if (!s) return
    // La cámara anterior se suelta primero (algunas computadoras no abren dos a la vez).
    const habia = !!s.cam
    if (s.cam) { s.local.removeTrack(s.cam); s.cam.stop(); s.cam = null }
    try {
      const nueva = await abrirCamaraConReintento((v) => navigator.mediaDevices.getUserMedia({ video: v }), videoCon(id))
      if (ll.sala !== s) return nueva.stop()
      s.local.addTrack(nueva)
      s.cam = nueva
      if (!habia) s.estado.camara = true
    } finally {
      if (ll.sala === s) cambiarPistas(s)
    }
  }

  async function cambiarSalida(id) {
    ll.disp.salida = id
    guardarDisp()
    for (const v of document.querySelectorAll('#ll-videos .ll-mosaico:not(.propio) video')) await ponerSalida(v)
  }

  async function ponerSalida(v) {
    if (!puedeSalida() || !ll.disp.salida) return
    try { await v.setSinkId(ll.disp.salida === 'default' ? '' : ll.disp.salida) } catch (e) { console.warn('salida de audio', e) }
  }

  function aviso(t) {
    const a = $('#ll-aviso')
    a.hidden = !t
    a.textContent = t || ''
  }

  async function alEvento(s, ev) {
    if (ll.sala !== s) return
    if (ev.tipo === 'hola') {
      if (s.reconectando) aviso('')
      s.reconectando = false
      s.ice = ev.ice
      s.llamada = { ...s.llamada, ...ev.llamada }
      s.esCreador = ev.llamada.creador_id === yo().usuario.id
      $('#ll-terminar').hidden = !(s.esCreador || ['admin', 'dev'].includes(yo().usuario.rol))
      // Si el servidor se reinició, las conexiones vivas se conservan; en lo demás se llama de nuevo a todos los que están.
      // Al reconectarse: lo que se dijo mientras tanto.
      if (s.entro) api('GET', `/api/llamadas/${s.id}`).then((d) => { if (ll.sala === s) for (const l of d.lineas) agregarLinea(l) }).catch(() => {})
      s.entro = true
      s.aguante.hola(ev)
      for (const [id, p] of s.pares) pintarMosaico(id, p.estado)
      ponerTranscribir(s, ev.llamada.transcribir, null)
      s.ia = !!ev.llamada.ia
      pintarControles()
      // Con objetivo y sin guía, quien creó la llamada pide la guía al entrar (una vez).
      if (s.esCreador && ev.llamada.objetivo && !ev.llamada.guia?.puntos?.length && !s.guiaPedida) { s.guiaPedida = true; pedirGuia() }
      enviarEstado(s)
      pintarInfo(s)
    } else if (ev.tipo === 'entro') {
      s.aguante.entro(ev)
      pintarInfo(s)
    } else if (ev.tipo === 'salio') {
      s.aguante.salio(ev.id)
      pintarInfo(s)
    } else if (ev.tipo === 'senal') {
      await alSenal(s, ev.de, ev.datos)
    } else if (ev.tipo === 'estado') {
      const p = s.pares.get(ev.id)
      if (p) { p.estado = ev.estado; pintarMosaico(ev.id, p.estado); pintarLugar(s) }
    } else if (ev.tipo === 'lugares') {
      s.aguante.lugares(ev.lugares)
    } else if (ev.tipo === 'cerca') {
      s.cerca = ev.personas.filter((p) => !s.noCerca?.has(p.id))
      pintarLugar(s)
    } else if (ev.tipo === 'texto') {
      agregarLinea(ev.linea)
      if (ev.linea.usuario_id === 0) decirIa(s, ev.linea.texto)
      s.lineasDesdeGuia++
      guiaSola(s)
    } else if (ev.tipo === 'ia') {
      const antes = s.ia
      s.ia = !!ev.activo
      pintarControles()
      if (antes !== s.ia) agregarNota(`${ev.por} ${s.ia ? 'invitó a LabCel IA a la llamada: contesta cuando le hablan («LabCel, …») o cuando nadie sabe una respuesta' : 'sacó a LabCel IA de la llamada'}.`)
    } else if (ev.tipo === 'ia_pensando') {
      $('#ll-ia-estado').hidden = !ev.activo
    } else if (ev.tipo === 'nota') {
      agregarNota(ev.texto)
    } else if (ev.tipo === 'transcribir') {
      ponerTranscribir(s, ev.activo, ev.por)
    } else if (ev.tipo === 'guia') {
      pintarGuia(ev.guia)
    } else if (ev.tipo === 'resumen') {
      pintarResumenSala(ev.resumen)
    } else if (ev.tipo === 'invitados') {
      s.llamada.invitados = ev.invitados
      pintarInfo(s)
    } else if (ev.tipo === 'no_contesta') {
      agregarNota(`${ev.nombre} no puede contestar ahora.`)
      const t = `${ev.nombre} no puede contestar ahora.`
      aviso(t)
      setTimeout(() => $('#ll-aviso').textContent === t && aviso(''), 8000)
    } else if (ev.tipo === 'fin' || ev.tipo === 'reemplazada') {
      await salir()
      alert(ev.tipo === 'fin' ? `${ev.por} terminó la llamada.` : 'Entraste a esta llamada desde otra ventana; aquí se cerró.')
    }
  }

  const senal = (s, para, datos) => api('POST', `/api/llamadas/${s.id}/senal`, { para, datos }).catch(() => {})

  function crearPar(s, id, nombre, estado, llamo) {
    const pc = new RTCPeerConnection({ iceServers: s.ice || [] })
    const par = { pc, nombre, estado: estado || {}, stream: new MediaStream(), llamo, pendientes: [], listo: false }
    marcar(par)
    par.canal = s.lugar.abrirCanal(pc, id)
    s.pares.set(id, par)
    ponerMosaico(id, nombre, par.stream, false)
    s.lugar.acomodar()
    pintarMosaico(id, par.estado)
    pintarConexion(id, 'new')
    pc.onicecandidate = (e) => { if (e.candidate) senal(s, id, { tipo: 'ice', candidato: e.candidate.toJSON(), serie: par.serie }) }
    pc.ontrack = (e) => {
      if (!par.stream.getTracks().includes(e.track)) par.stream.addTrack(e.track)
      const v = document.querySelector(`[data-ll-mosaico="${id}"] video`)
      if (v && v.srcObject !== par.stream) v.srcObject = par.stream
      if (e.track.kind === 'audio') medirVoz(id, par)
    }
    pc.onconnectionstatechange = () => {
      const st = pc.connectionState
      pintarConexion(id, st)
      // Si se cae la ruta, quien llamó vuelve a ofrecer con ICE nuevo.
      if (st === 'failed' && par.llamo) ofrecer(s, id, par, true)
    }
    if (llamo) {
      pc.addTransceiver('audio', { direction: 'sendrecv' }).sender.replaceTrack(audioActual(s))
      pc.addTransceiver('video', { direction: 'sendrecv' }).sender.replaceTrack(videoActual(s))
      ofrecer(s, id, par, false)
    }
    return par
  }

  async function ofrecer(s, id, par, reinicio) {
    try {
      const oferta = await par.pc.createOffer(reinicio ? { iceRestart: true } : undefined)
      await par.pc.setLocalDescription(oferta)
      senal(s, id, { tipo: 'oferta', sdp: par.pc.localDescription, serie: par.serie })
    } catch (e) {
      console.error('oferta', e)
    }
  }

  async function alSenal(s, de, d) {
    let par = s.pares.get(de)
    if (!par) par = crearPar(s, de, '…', {}, false)
    // De una conexión nueva suya: la que se había conservado ya no sirve.
    if (esDeOtra(par, d)) {
      if (d.tipo === 'ice') return void par.futuros.push(d.candidato)
      if (d.tipo === 'oferta') {
        const antes = par
        quitarPar(s, de)
        par = Object.assign(crearPar(s, de, antes.nombre, antes.estado, false), { vez: antes.vez, pendientes: antes.futuros })
      }
    }
    if (d.serie) par.remota = d.serie
    const pc = par.pc
    try {
      if (d.tipo === 'oferta') {
        await pc.setRemoteDescription(d.sdp)
        for (const t of pc.getTransceivers()) {
          if (!t.receiver?.track) continue
          t.direction = 'sendrecv'
          await t.sender.replaceTrack(t.receiver.track.kind === 'audio' ? audioActual(s) : videoActual(s))
        }
        await pc.setLocalDescription(await pc.createAnswer())
        senal(s, de, { tipo: 'respuesta', sdp: pc.localDescription, serie: par.serie })
        par.listo = true
      } else if (d.tipo === 'respuesta') {
        await pc.setRemoteDescription(d.sdp)
        par.listo = true
      } else if (d.tipo === 'ice') {
        if (!pc.remoteDescription) par.pendientes.push(d.candidato)
        else await pc.addIceCandidate(d.candidato)
      }
      if (pc.remoteDescription && par.pendientes.length) {
        for (const c of par.pendientes.splice(0)) await pc.addIceCandidate(c).catch(() => {})
      }
    } catch (e) {
      console.error('señal', e)
    }
  }

  function quitarPar(s, id) {
    const p = s.pares.get(id)
    if (!p) return
    try { p.pc.close() } catch {}
    p.medidor?.()
    s.pares.delete(id)
    document.querySelector(`[data-ll-mosaico="${id}"]`)?.remove()
    acomodarMosaicos()
  }

  const audioActual = (s) => (s.estado.micro ? s.lugar.pista() : null)
  const videoActual = (s) => (s.estado.pantalla && s.pantalla) || (s.estado.camara && s.cam) || null

  function cambiarPistas(s) {
    for (const p of s.pares.values()) {
      for (const t of p.pc.getTransceivers()) {
        const tipo = t.receiver?.track?.kind
        if (tipo === 'audio') t.sender.replaceTrack(audioActual(s)).catch(() => {})
        if (tipo === 'video') t.sender.replaceTrack(videoActual(s)).catch(() => {})
      }
    }
    const v = document.querySelector(`[data-ll-mosaico="${yo().usuario.id}"] video`)
    if (v) {
      const vista = new MediaStream([videoActual(s)].filter(Boolean))
      v.srcObject = vista
    }
    pintarMosaico(yo().usuario.id, s.estado)
    enviarEstado(s)
    pintarControles()
    pintarLugar(s)
  }

  const enviarEstado = (s) => api('POST', `/api/llamadas/${s.id}/estado`, { camara: s.estado.camara, micro: s.estado.micro, pantalla: s.estado.pantalla }).catch(() => {})

  async function alternarPantalla() {
    const s = ll.sala
    if (!s || s.eligiendoPantalla) return
    if (s.estado.pantalla) {
      s.pantalla?.stop()
      s.pantalla = null
      s.estado.pantalla = false
      return cambiarPistas(s)
    }
    s.eligiendoPantalla = true
    try {
      const st = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 10 } }, audio: false })
      if (ll.sala !== s) return st.getTracks().forEach((t) => t.stop()) // colgó mientras elegía
      s.pantalla = st.getVideoTracks()[0]
      s.pantalla.contentHint = 'detail' // letras claras antes que movimiento fluido
      s.pantalla.onended = () => { if (s.estado.pantalla) alternarPantalla() }
      s.estado.pantalla = true
      cambiarPistas(s)
    } catch (e) {
      // Cancelar no es un error: el navegador dice NotAllowedError y la app de escritorio, AbortError.
      if (!['NotAllowedError', 'AbortError'].includes(e?.name)) aviso(`No se pudo compartir la pantalla: ${e.message}`)
    } finally {
      s.eligiendoPantalla = false
    }
  }

  // ---------- audio combinado: varias personas en el mismo cuarto (1.38, mismo-lugar.js) ----------
  const nombreDe = (s, id) => (id === yo().usuario.id ? 'tú' : s.pares.get(id)?.nombre || '…')
  const enLista = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} y ${l.at(-1)}`)

  function pintarLugar(s) {
    const caja = $('#ll-lugar-aviso')
    const g = s.lugar.grupo()
    const cerca = !g && (s.cerca || []).filter((p) => s.pares.has(p.id))
    $('#ll-lugar').classList.toggle('activo', !!g)
    caja.hidden = !g && !cerca?.length
    if (caja.hidden) return
    if (!g) {
      const uno = cerca.length === 1
      caja.innerHTML = `<span>${esc(enLista(cerca.map((p) => p.nombre)))} ${uno ? 'usa' : 'usan'} el mismo internet que tú. ¿Están en el mismo cuarto?</span>
        <button type="button" class="primario" data-ll-lugar="si">Sí, quitar el eco</button><button type="button" data-ll-lugar="no">No</button>`
      return
    }
    const mio = yo().usuario.id
    const con = g.personas.filter((id) => id !== mio)
    // Silenciarse no basta si el de al lado tiene el suyo prendido: que nadie crea que no lo oyen.
    const oyen = s.estado.micro ? [] : con.filter((id) => s.pares.get(id)?.estado?.micro !== false)
    caja.innerHTML = `<span>Audio combinado con ${esc(enLista(con.map((id) => nombreDe(s, id))))}. ${g.bocina === mio ? 'Se oye por esta computadora.' : `Se oye por la computadora de ${esc(nombreDe(s, g.bocina))}; la tuya no suena.`}${oyen.length ? ` <strong>Tu micrófono está apagado, pero el de ${esc(enLista(oyen.map((id) => nombreDe(s, id))))} todavía te puede oír.</strong>` : ''}</span>
      <button type="button" data-ll-lugar="cambiar">Cambiar</button><button type="button" data-ll-lugar="separar" title="Tu computadora vuelve a sonar y a usar su propio micrófono">Ya no estoy ahí</button>`
  }

  async function alLugar(s, que) {
    if (!s) return
    if (que === 'cambiar') return elegirLugar(s)
    if (que === 'separar') return api('DELETE', `/api/llamadas/${s.id}/lugar`)
    const cerca = s.cerca || []
    s.cerca = null
    if (que === 'no') {
      s.noCerca = new Set([...(s.noCerca || []), ...cerca.map((p) => p.id)])
      return pintarLugar(s)
    }
    // Si alguien de ahí ya está en un grupo, se entra a ese y sigue sonando la misma computadora.
    const ya = (s.lugares || []).find((g) => cerca.some((p) => g.personas.includes(p.id)))
    await api('POST', `/api/llamadas/${s.id}/lugar`, { personas: [yo().usuario.id, ...cerca.map((p) => p.id), ...(ya?.personas || [])], bocina: ya?.bocina ?? yo().usuario.id })
  }

  function elegirLugar(s) {
    const mio = yo().usuario.id
    const g = s.lugar.grupo()
    const dlg = $('#ll-dialogo')
    const f = $('#ll-form')
    const otros = [...s.pares].map(([id, p]) => ({ id, nombre: p.nombre }))
    f.innerHTML = `<strong>¿Quién está contigo en el mismo lugar?</strong>
      <p class="tenue">Para que no haya eco: suena una sola computadora y se usa el micrófono más cercano a quien habla. Quien tenga audífonos no lo necesita.</p>
      ${otros.length ? `<fieldset class="ll-personas"><legend>Conmigo están</legend>${otros.map((p) => `<label><input type="checkbox" name="persona" value="${p.id}"${g?.personas.includes(p.id) ? ' checked' : ''}> ${esc(p.nombre)}</label>`).join('')}</fieldset>
      <label>Se oye por la computadora de<select name="bocina"></select></label>` : '<p>Todavía no hay nadie más en la llamada.</p>'}
      <div class="fila ll-botones"><button type="button" data-ll-cerrar>Cancelar</button><button class="primario" disabled>Combinar audio</button></div>`
    const marcadas = () => [...f.querySelectorAll('[name=persona]:checked')].map((x) => Number(x.value))
    const pintar = () => {
      const sel = f.querySelector('select')
      if (!sel) return
      const antes = Number(sel.value) || g?.bocina || mio
      const ids = [mio, ...marcadas()]
      sel.innerHTML = ids.map((id) => `<option value="${id}"${id === antes ? ' selected' : ''}>${id === mio ? 'Yo (esta computadora)' : esc(nombreDe(s, id))}</option>`).join('')
      f.querySelector('.primario').disabled = ids.length < 2
    }
    f.onchange = pintar
    f.onsubmit = async (ev) => {
      ev.preventDefault()
      try {
        await api('POST', `/api/llamadas/${s.id}/lugar`, { personas: [mio, ...marcadas()], bocina: Number(f.bocina.value) })
        dlg.close()
      } catch (e) {
        alert(e.message)
      }
    }
    pintar()
    dlg.showModal()
  }

  // Esconder el panel de la derecha para ver los videos más grandes (se recuerda en esta computadora).
  function pintarLado(si) {
    $('#ll-sala').classList.toggle('sin-lado', !si)
    $('#ll-lado-boton').textContent = si ? 'Ocultar panel' : 'Mostrar panel'
    $('#ll-lado-boton').setAttribute('aria-expanded', String(si))
  }
  let conLado = true
  try { conLado = localStorage.getItem('ll-lado') !== 'no' } catch {}
  pintarLado(conLado)

  // ---------- mosaicos de video ----------
  const grande = crearVideoGrande({ caja: $('#ll-videos'), leer: (m) => ({ id: m.dataset.llMosaico, propio: m.classList.contains('propio') }) })
  function ponerMosaico(id, nombre, stream, propio) {
    let m = document.querySelector(`[data-ll-mosaico="${id}"]`)
    if (!m) {
      m = document.createElement('div')
      m.className = 'll-mosaico' + (propio ? ' propio' : '')
      m.dataset.llMosaico = id
      m.innerHTML = `<video autoplay playsinline${propio ? ' muted' : ''}></video><div class="ll-inicial"></div><div class="ll-nombre"><span class="ll-nombre-texto"></span><span class="ll-marcas"></span></div>`
      $('#ll-videos').append(m)
    }
    m.querySelector('.ll-nombre-texto').textContent = nombre
    m.querySelector('.ll-inicial').textContent = String(nombre || '?').trim().charAt(0).toUpperCase()
    m.querySelector('video').srcObject = propio ? new MediaStream(stream.getVideoTracks()) : stream
    if (!propio) ponerSalida(m.querySelector('video'))
    acomodarMosaicos()
  }

  function pintarMosaico(id, e = {}) {
    const m = document.querySelector(`[data-ll-mosaico="${id}"]`)
    if (!m) return
    m.classList.toggle('sin-video', !(e.camara || e.pantalla))
    m.classList.toggle('pantalla', !!e.pantalla)
    m.querySelector('.ll-marcas').innerHTML = `${e.micro === false ? icono('mic-no') : ''}${e.pantalla ? icono('pantalla') : ''}`
    grande.acomodar()
  }

  function pintarConexion(id, st) {
    const m = document.querySelector(`[data-ll-mosaico="${id}"]`)
    if (m) m.classList.toggle('conectando', !['connected', 'completed'].includes(st))
    if (st === 'failed') avisarFalla(id)
    if (['connected', 'completed'].includes(st) && /No se pudo conectar/.test($('#ll-aviso').textContent)) aviso('')
  }

  // Por qué no conectó: sin relevo (TURN) en el servidor, o con relevo pero algo lo bloquea.
  async function avisarFalla(id) {
    const s = ll.sala
    if (!s) return
    const conRelevo = (s.ice || []).some((x) => [].concat(x.urls || []).some((u) => /^turns?:/.test(u)))
    const nombre = s.pares.get(id)?.nombre || 'alguien'
    let tipos = ''
    try {
      const stats = await s.pares.get(id)?.pc.getStats()
      const propios = new Set()
      stats?.forEach((r) => { if (r.type === 'local-candidate') propios.add(r.candidateType) })
      tipos = [...propios].join(', ')
    } catch {}
    aviso(conRelevo
      ? `No se pudo conectar con ${nombre}, ni pasando por el relevo del servidor. Revisen que el firewall deje pasar el puerto 3478 (UDP y TCP).${tipos ? ` (rutas: ${tipos})` : ''}`
      : `No se pudo conectar con ${nombre}: sus redes no dejan conectarse directo y el servidor todavía no tiene relevo (TURN). Quien administra el servidor lo instala con: sudo bash /opt/labcel-ia/despliegue/instalar-turn.sh`)
  }

  function acomodarMosaicos() {
    const n = $('#ll-videos').children.length
    $('#ll-videos').style.setProperty('--columnas', n <= 1 ? 1 : n <= 4 ? 2 : 3)
    grande.acomodar()
  }

  // Quién está hablando: el volumen de cada persona (solo en esta computadora; no se manda nada).
  function medirVoz(id, par) {
    if (par.medidor) return
    try {
      const ctx = new AudioContext()
      const fuente = ctx.createMediaStreamSource(par.stream)
      const an = ctx.createAnalyser()
      an.fftSize = 512
      fuente.connect(an)
      const datos = new Uint8Array(an.fftSize)
      const t = setInterval(() => {
        an.getByteTimeDomainData(datos)
        let suma = 0
        for (const v of datos) suma += ((v - 128) / 128) ** 2
        const nivel = Math.sqrt(suma / datos.length)
        document.querySelector(`[data-ll-mosaico="${id}"]`)?.classList.toggle('hablando', nivel > 0.04)
      }, 200)
      par.medidor = () => { clearInterval(t); ctx.close().catch(() => {}) }
    } catch {}
  }

  function pintarControles() {
    const s = ll.sala
    if (!s) return
    const b = (sel, on, icoSi, icoNo, tSi, tNo, hay = true) => {
      const el = $(sel)
      el.innerHTML = icono(on ? icoSi : icoNo)
      el.title = on ? tSi : tNo
      el.classList.toggle('apagado', !on)
      el.disabled = !hay
    }
    b('#ll-micro', s.estado.micro, 'mic', 'mic-no', 'Silenciar micrófono', 'Activar micrófono', !!s.mic)
    b('#ll-camara', s.estado.camara, 'video', 'video-no', 'Apagar cámara', 'Encender cámara')
    $('#ll-pantalla').innerHTML = icono('pantalla')
    $('#ll-pantalla').classList.toggle('activo', s.estado.pantalla)
    $('#ll-pantalla').title = s.estado.pantalla ? 'Dejar de compartir' : 'Compartir una app o la pantalla'
    $('#ll-salir').innerHTML = icono('colgar')
    $('#ll-transcribir').classList.toggle('activo', s.transcribir)
    $('#ll-transcribir').textContent = s.transcribir ? 'Transcribiendo' : 'Transcribir'
    $('#ll-ia').classList.toggle('activo', s.ia)
    $('#ll-ia').textContent = s.ia ? 'IA en la llamada' : 'Invitar a la IA'
    $('#ll-ia').title = s.ia ? 'Sacar a LabCel IA de la llamada' : 'LabCel IA escucha la transcripción y contesta cuando le hablan o cuando nadie sabe una respuesta'
    $('#ll-ia-voz-caja').hidden = !s.ia
  }

  function pintarInfo(s) {
    const n = s.pares.size + 1
    $('#ll-info').textContent = `${n} ${n === 1 ? 'persona' : 'personas'}${s.pares.size ? '' : ' · esperando a los invitados'}`
  }

  // ---------- transcripción: cada quien su micrófono ----------
  function ponerTranscribir(s, activo, por) {
    const antes = s.transcribir
    s.transcribir = !!activo
    pintarControles()
    if (antes !== s.transcribir) s.sinLocal = false
    if (por && antes !== s.transcribir) agregarNota(`${por} ${s.transcribir ? 'encendió' : 'apagó'} la transcripción.`)
    if (s.transcribir) escucharMiVoz(s)
    else dejarDeEscuchar(s)
  }

  async function escucharMiVoz(s) {
    if (s.oyendo || !s.mic) return
    const control = new AbortController()
    s.oyendo = control
    let mic
    try {
      mic = await abrirMicrofono(s.mic?.getSettings?.().deviceId || ll.disp.micro || '', { pasa: () => s.lugar.abierto() })
    } catch {
      s.oyendo = null
      return agregarNota('No pude usar tu micrófono para transcribir.')
    }
    s.micTranscribir = mic
    // 1.48: el servidor (su propio modelo, el que menos se equivoca). La frase que él no pueda la hace esta computadora
    // (1.35); si ella tampoco, el servidor si tiene llave; y si no, el navegador.
    const conServidor = (motivo) => {
      s.transcriptor?.cerrar()
      s.transcriptor = null
      s.sinLocal = true
      console.warn('transcripción en esta computadora', motivo)
      if (ll.sala === s && s.transcribir) agregarNota(`Tu voz no se está transcribiendo en esta computadora: ${motivo}.`)
    }
    const oirAqui = (wav) => {
      s.transcriptor ||= crearTranscriptor({
        estado: () => api('GET', '/api/voz-local'),
        alTexto: (texto) => { if (ll.sala === s) api('POST', `/api/llamadas/${s.id}/texto`, { texto, voz: true }).catch((e) => console.warn('transcripción', e.message)) },
        alAviso: agregarNota,
        alFallar: conServidor,
      })
      s.transcriptor.oir(wav)
    }
    while (ll.sala === s && s.transcribir && !control.signal.aborted) {
      if (!s.estado.micro) { await new Promise((r) => setTimeout(r, 500)); continue }
      const wav = await escucharTurno(mic, { signal: control.signal, pausa: 1, maximo: 20, piso: 0.012 })
      if (!wav || !s.estado.micro || control.signal.aborted || s.iaHablando || Date.now() - s.iaTermino < 1500) continue
      const local = !s.sinLocal && puedeAqui()
      // No se espera la respuesta para seguir escuchando.
      aBase64(new Blob([wav], { type: 'audio/wav' }))
        .then((datos) => api('POST', `/api/llamadas/${s.id}/audio`, { datos, formato: 'wav', aqui: local }))
        .then((r) => {
          if (!r.aqui) s.servidorOye = true
          else if (!s.sinLocal && s.oyendo === control) oirAqui(wav)
        })
        .catch((e) => {
          if (s.avisoAudio || s.servidorOye) return console.warn('transcripción', e.message) // solo se perdió esta frase
          s.avisoAudio = true
          agregarNota(`No se pudo transcribir tu voz: ${e.message}`)
          // Sin llave del servidor: en un navegador normal se intenta con el reconocimiento del navegador (gratis).
          if (/llave|no está disponible/i.test(e.message)) { dejarDeEscuchar(s); reconocerConNavegador(s) }
        })
    }
  }

  function dejarDeEscuchar(s) {
    s.oyendo?.abort()
    s.oyendo = null
    s.micTranscribir?.cerrar()
    s.micTranscribir = null
    s.transcriptor?.cerrar()
    s.transcriptor = null
    s.reconocedor?.stop()
    s.reconocedor = null
  }

  function reconocerConNavegador(s) {
    const R = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!R || window.labcel) return agregarNota('Esta computadora no pudo transcribir tu voz y el servidor no tiene llave para hacerlo. Mientras, puedes escribir notas abajo; apaga y enciende la transcripción para intentarlo otra vez.')
    const r = new R()
    r.lang = 'es-MX'
    r.continuous = true
    r.interimResults = false
    r.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        // Audio combinado: este reconocimiento oye a todo el cuarto; solo lo manda la computadora que suena.
        if (e.results[i].isFinal && s.estado.micro && (!s.lugar.grupo() || s.lugar.lidero())) api('POST', `/api/llamadas/${s.id}/texto`, { texto: e.results[i][0].transcript }).catch(() => {})
      }
    }
    r.onerror = (e) => { if (e.error !== 'no-speech') agregarNota(`El navegador no pudo transcribir (${e.error}).`) }
    r.onend = () => { if (ll.sala === s && s.transcribir && s.reconocedor === r) try { r.start() } catch {} }
    s.reconocedor = r
    try { r.start(); agregarNota('Transcribiendo con el reconocimiento de voz de este navegador.') } catch {}
  }

  // La base guarda la hora en UTC (datetime('now')): se muestra en la hora de la computadora.
  const horaLocal = (t) => { const d = new Date(`${String(t).replace(' ', 'T')}Z`); return isNaN(d) ? String(t).slice(11, 16) : d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }) }
  const pintarLinea = (l) => `<div class="ll-linea${l.usuario_id === 0 ? ' ia' : ''}" data-n="${l.id}"><span class="ll-quien">${esc(l.nombre)}</span> <span class="tenue">${esc(horaLocal(l.creado))}</span><div>${esc(l.texto)}</div></div>`

  function agregarLinea(l) {
    const caja = $('#ll-texto')
    if (caja.querySelector(`[data-n="${l.id}"]`)) return
    const abajo = caja.scrollHeight - caja.scrollTop - caja.clientHeight < 60
    caja.insertAdjacentHTML('beforeend', pintarLinea(l))
    caja.querySelector('.ll-vacio')?.remove()
    if (abajo) caja.scrollTop = caja.scrollHeight
  }

  function agregarNota(t) {
    const caja = $('#ll-texto')
    caja.insertAdjacentHTML('beforeend', `<div class="ll-nota">${esc(t)}</div>`)
    caja.scrollTop = caja.scrollHeight
  }

  // La respuesta de la IA se lee en voz alta en cada computadora. Mientras habla, el micrófono no se manda ni se
  // transcribe (si no, los demás la oirían dos veces y se transcribiría como si lo hubiera dicho la persona).
  function decirIa(s, texto) {
    if (!s.ia || !('speechSynthesis' in window) || !$('#ll-ia-voz').checked) return
    if (s.lugar.grupo() && !s.lugar.lidero()) return // en el mismo cuarto la lee una sola computadora
    const d = new SpeechSynthesisUtterance(texto)
    d.lang = 'es-MX'
    const voz = speechSynthesis.getVoices().find((v) => /^es(-|_)MX/i.test(v.lang)) || speechSynthesis.getVoices().find((v) => /^es/i.test(v.lang))
    if (voz) d.voice = voz
    const fin = () => {
      s.iaHablando = false
      s.iaTermino = Date.now()
      if (s.mic) s.mic.enabled = true
    }
    d.onstart = () => { s.iaHablando = true; if (s.mic) s.mic.enabled = false }
    d.onend = fin
    d.onerror = fin
    speechSynthesis.speak(d)
  }

  async function contestarConIa() {
    const s = ll.sala
    if (!s) return
    const caja = $('#ll-nota').texto
    const b = $('#ll-ia-contestar')
    b.disabled = true
    try {
      await api('POST', `/api/llamadas/${s.id}/ia/contestar`, { pregunta: caja.value })
      caja.value = ''
    } catch (e) {
      agregarNota(e.message)
    } finally {
      b.disabled = false
    }
  }

  // ---------- guía e IA ----------
  function pintarGuia(g) {
    const caja = $('#ll-guia-cuerpo')
    if (!g?.puntos?.length) {
      caja.innerHTML = `<p class="tenue">La IA arma la lista de puntos a tratar con el objetivo de la llamada y va marcando lo que ya se habló (con la transcripción encendida).</p>
        <textarea id="ll-objetivo" rows="3" maxlength="2000" placeholder="Objetivo: de qué se va a hablar y qué se quiere decidir">${esc(ll.sala?.llamada?.objetivo || '')}</textarea>`
      $('#ll-guia-boton').textContent = 'Armar la guía'
      return
    }
    const hechos = g.puntos.filter((p) => p.hecho).length
    caja.innerHTML = `<p class="tenue">${hechos} de ${g.puntos.length} puntos tratados</p>
      <ol class="ll-puntos">${g.puntos.map((p) => `<li class="${p.hecho ? 'hecho' : ''}">${esc(p.texto)}</li>`).join('')}</ol>
      ${g.siguiente ? `<p class="ll-siguiente"><strong>Ahora:</strong> ${esc(g.siguiente)}</p>` : ''}
      ${g.pendientes?.length ? `<strong>Pendientes que salieron</strong><ul class="ll-lista">${g.pendientes.map((p) => `<li>${p.quien ? `<strong>${esc(p.quien)}:</strong> ` : ''}${esc(p.texto)}</li>`).join('')}</ul>` : ''}
      ${g.por_ver?.length ? `<strong>Por ver</strong><ul class="ll-lista">${g.por_ver.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`
    $('#ll-guia-boton').textContent = 'Actualizar con lo que se ha dicho'
    if (ll.sala) { ll.sala.ultimaGuia = Date.now(); ll.sala.lineasDesdeGuia = 0; ll.sala.llamada.guia = g }
  }

  async function pedirGuia() {
    const s = ll.sala
    if (!s) return
    const b = $('#ll-guia-boton')
    b.disabled = true
    const t = b.textContent
    b.textContent = 'Pensando…'
    try {
      pintarGuia(await api('POST', `/api/llamadas/${s.id}/guia`, { objetivo: $('#ll-objetivo')?.value }))
    } catch (e) {
      alert(e.message)
      b.textContent = t
    } finally {
      b.disabled = false
    }
  }

  // Quien creó la llamada actualiza la guía sola cada 5 minutos si hubo plática nueva (una sola persona, para no gastar doble).
  function guiaSola(s) {
    if (!s.esCreador || !s.llamada?.guia?.puntos?.length || s.lineasDesdeGuia < 4 || Date.now() - s.ultimaGuia < GUIA_SOLA_MS || s.pidiendoGuia) return
    s.pidiendoGuia = true
    api('POST', `/api/llamadas/${s.id}/guia`, {}).then(pintarGuia).catch(() => {}).finally(() => { s.pidiendoGuia = false })
  }

  function pintarResumen(r) {
    if (!r) return ''
    return `<div class="ll-resumen"><p>${esc(r.resumen)}</p>
      ${r.decisiones?.length ? `<strong>Decisiones</strong><ul>${r.decisiones.map((d) => `<li>${esc(d)}</li>`).join('')}</ul>` : ''}
      ${r.pendientes?.length ? `<strong>Pendientes</strong><ul>${r.pendientes.map((p) => `<li>${p.quien ? `<strong>${esc(p.quien)}:</strong> ` : ''}${esc(p.texto)}</li>`).join('')}</ul>` : ''}</div>`
  }
  const pintarResumenSala = (r) => { $('#ll-resumen-caja').innerHTML = pintarResumen(r) }

  async function resumir(id, caja, boton) {
    boton.disabled = true
    const t = boton.textContent
    boton.textContent = 'Resumiendo…'
    try {
      caja.innerHTML = pintarResumen(await api('POST', `/api/llamadas/${id}/resumen`))
      boton.textContent = 'Rehacer resumen'
    } catch (e) {
      alert(e.message)
      boton.textContent = t
    } finally {
      boton.disabled = false
    }
  }

  async function salir() {
    const s = ll.sala
    if (!s) return
    ll.sala = null
    clearTimeout(s.esperaHola)
    s.eventos?.close()
    s.aguante.cerrar()
    if (s.sondeo && s.clave) api('POST', `/api/llamadas/${s.id}/soltar`, { clave: s.clave }).catch(() => {})
    $('#ll-dispositivos').hidden = true
    $('#ll-dispositivos-boton').classList.remove('activo')
    dejarDeEscuchar(s)
    s.lugar.cerrar()
    for (const id of [...s.pares.keys()]) quitarPar(s, id)
    s.local?.getTracks().forEach((t) => t.stop())
    s.pantalla?.stop()
    $('#ll-videos').innerHTML = ''
    grande.acomodar()
    mostrarSala(false)
    abrir()
    revisarEntrantes()
  }

  // ---------- eventos de la página ----------
  document.addEventListener('click', async (ev) => {
    const b = ev.target.closest('button')
    if (!b) return
    try {
      if (b.dataset.llEntrar) return entrar(Number(b.dataset.llEntrar))
      if (b.dataset.llDescartar) return descartar(Number(b.dataset.llDescartar))
      if (b.id === 'll-permitir') { await Notification.requestPermission(); return pintarPermiso() }
      if (b.dataset.llEnlace) return await abrirEnlace(Number(b.dataset.llEnlace))
      if (b.dataset.llLugar) return await alLugar(ll.sala, b.dataset.llLugar)
      if (b.dataset.llVer) return verAnterior(Number(b.dataset.llVer))
      if (b.dataset.llTerminarLista) {
        if (!confirm('¿Terminar esta llamada para todos? Quien siga adentro sale y queda en «Llamadas anteriores».')) return
        await api('POST', `/api/llamadas/${b.dataset.llTerminarLista}/terminar`)
        return abrir()
      }
      if (b.dataset.llResumir) return resumir(Number(b.dataset.llResumir), $('#ll-detalle-resumen'), b)
      if (b.hasAttribute('data-ll-cerrar')) return $('#ll-dialogo').close()
      if (b.dataset.llLado) {
        document.querySelectorAll('[data-ll-lado]').forEach((x) => x.classList.toggle('activa', x === b))
        for (const k of ['texto', 'guia', 'ia']) $(`#ll-lado-${k}`).hidden = k !== b.dataset.llLado
        return
      }
      const s = ll.sala
      switch (b.id) {
        case 'll-nueva': return nueva()
        case 'll-palabras': return await abrirPalabras()
        case 'll-micro': if (s?.mic) { s.estado.micro = !s.estado.micro; cambiarPistas(s) } return
        case 'll-camara': if (s?.cam) { s.estado.camara = !s.estado.camara; cambiarPistas(s) } else if (s) encenderCamara(); return
        case 'll-enlace': if (s) await abrirEnlace(s.id); return
        case 'll-llamar': if (s) await llamarA(s); return
        case 'll-lugar': if (s) elegirLugar(s); return
        case 'll-pantalla': return alternarPantalla()
        case 'll-lado-boton':
          conLado = !conLado
          try { localStorage.setItem('ll-lado', conLado ? 'si' : 'no') } catch {}
          return pintarLado(conLado)
        case 'll-dispositivos-boton': {
          const panel = $('#ll-dispositivos')
          panel.hidden = !panel.hidden
          b.classList.toggle('activo', !panel.hidden)
          if (!panel.hidden) pintarDispositivos()
          return
        }
        case 'll-salir': return salir()
        case 'll-terminar':
          if (s && confirm('¿Terminar la llamada para todos?')) await api('POST', `/api/llamadas/${s.id}/terminar`)
          return
        case 'll-transcribir':
          if (s) {
            if (!s.transcribir && !confirm('¿Encender la transcripción para todos? Lo que diga cada quien se guarda como texto en la llamada (la voz se pasa a texto en el servidor de LabCel y el audio no se guarda).')) return
            await api('POST', `/api/llamadas/${s.id}/transcribir`, { activo: !s.transcribir })
          }
          return
        case 'll-guia-boton': return pedirGuia()
        case 'll-ia-contestar': return contestarConIa()
        case 'll-ia':
          if (s) {
            if (!s.ia && !s.transcribir) {
              if (!confirm('LabCel IA necesita la transcripción para saber qué se dice. ¿Encender la transcripción para todos e invitar a la IA?')) return
              await api('POST', `/api/llamadas/${s.id}/transcribir`, { activo: true })
            }
            await api('POST', `/api/llamadas/${s.id}/ia`, { activo: !s.ia })
          }
          return
        case 'll-resumen': if (s) return resumir(s.id, $('#ll-resumen-caja'), b); return
      }
    } catch (e) {
      alert(e.message)
    }
  })

  $('#ll-nota').addEventListener('submit', async (ev) => {
    ev.preventDefault()
    const s = ll.sala
    const caja = ev.target.texto
    if (!s || !caja.value.trim()) return
    try {
      await api('POST', `/api/llamadas/${s.id}/texto`, { texto: caja.value })
      caja.value = ''
    } catch (e) {
      alert(e.message)
    }
  })

  $('#ll-preguntar').addEventListener('submit', async (ev) => {
    ev.preventDefault()
    const s = ll.sala
    const caja = ev.target.pregunta
    if (!s || !caja.value.trim()) return
    const r = $('#ll-ia-respuesta')
    r.hidden = false
    r.textContent = 'Pensando…'
    try {
      r.textContent = (await api('POST', `/api/llamadas/${s.id}/preguntar`, { pregunta: caja.value })).texto
      caja.value = ''
    } catch (e) {
      r.textContent = e.message
    }
  })

  window.addEventListener('beforeunload', () => { if (ll.sala) ll.sala.eventos?.close() })

  const alCambiarDisp = (fn) => async (ev) => {
    try { await fn(ev.target.value) } catch (e) { aviso(fn === cambiarCamara ? motivoCamara(e) : `No se pudo cambiar: ${e.message}`); pintarDispositivos() }
  }
  $('#ll-sel-micro').addEventListener('change', alCambiarDisp(cambiarMicro))
  $('#ll-sel-camara').addEventListener('change', alCambiarDisp(cambiarCamara))
  $('#ll-sel-salida').addEventListener('change', alCambiarDisp(cambiarSalida))
  navigator.mediaDevices?.addEventListener?.('devicechange', () => { if (!$('#ll-dispositivos').hidden) pintarDispositivos() })

  return { abrir, revisarEntrantes, entrar, enLlamada: () => !!ll.sala }
}
