// Entrar a una llamada con un enlace (1.37), sin cuenta ni app: teléfono o PC con navegador.
// El enlace va después del # (el navegador no lo manda en la dirección); aquí se manda en una cabecera.
// Misma conexión que public/llamadas.js: quien entra después les llama a los que ya estaban.
import { motivoCamara } from './camara.js'
import { crearAguante, esDeOtra, marcar, nuevaVez } from './aguante.js'
import { crearMismoLugar } from './mismo-lugar.js'
import { crearVideoGrande } from './video-grande.js'

const $ = (s) => document.querySelector(s)
const enlace = location.hash.slice(1)
const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`
const MIC = '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>'
const VIDEO = '<path d="m16 13 5.2 3.1a.5.5 0 0 0 .8-.4V8.3a.5.5 0 0 0-.8-.4L16 11"/><rect x="2" y="6" width="14" height="12" rx="2"/>'
const NO = '<path d="m2 2 20 20"/>'
const ICO = {
  mic: svg(MIC), 'mic-no': svg(MIC + NO), video: svg(VIDEO), 'video-no': svg(VIDEO + NO),
  voltear: svg('<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M3 21v-5h5"/>'),
  pantalla: svg('<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>'),
  colgar: svg('<path d="M10.7 13.3a16 16 0 0 0 3.3 2.4l1.3-1.3a2 2 0 0 1 2.1-.5c.8.3 1.7.5 2.6.6A2 2 0 0 1 22 16.5v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 2.5 4.2 2 2 0 0 1 4.5 2h3a2 2 0 0 1 2 1.7c.1.9.3 1.8.6 2.6a2 2 0 0 1-.5 2.1L8.3 9.7"/><path d="m22 2-8 8M14 2l8 8"/>'),
}
const motivo = (e) => (e?.name === 'NotAllowedError' ? 'No hay permiso para la cámara: actívalo en el candado que está junto a la dirección de la página.' : motivoCamara(e))
const esperar = (ms) => new Promise((r) => setTimeout(r, ms))
const TELEFONO = matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)
let s = null // la llamada en la que estoy

async function api(metodo, ruta, cuerpo, extra = {}) {
  const r = await fetch(`/api/invitado${ruta}`, {
    method: metodo, cache: 'no-store', credentials: 'omit', ...extra,
    headers: { 'x-mesa': '1', 'x-enlace': enlace, ...(s?.yo ? { 'x-invitado': `${s.yo.id}.${s.yo.llave}` } : {}), ...(cuerpo ? { 'content-type': 'application/json' } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(d.error || `Error ${r.status}`), { codigo: r.status })
  return d
}

// ---------- antes de entrar ----------
function portada(titulo, detalle, { datos = false, otraVez = false } = {}) {
  $('#sala').hidden = true
  $('#entrada').hidden = false
  $('#titulo').textContent = titulo
  $('#detalle').textContent = detalle
  $('#datos').hidden = !datos
  $('#otra-vez').hidden = !otraVez
}

async function revisar() {
  if (!enlace) return portada('Falta el enlace', 'Abre el enlace completo que te mandaron.')
  if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
    return portada('Abre el enlace en otro navegador', 'Este navegador no deja usar la cámara ni el micrófono. Copia el enlace y ábrelo en Chrome o, en iPhone, en Safari.')
  }
  try {
    const d = await api('GET', '')
    portada(d.titulo, `Te invita ${d.de}.${d.abierta ? ` Ya hay ${d.adentro} ${d.adentro === 1 ? 'persona' : 'personas'} adentro.` : ' Todavía no entra nadie; puedes esperar aquí.'}`, { datos: true })
    $('#transcribe').hidden = !d.transcribir
  } catch (e) {
    portada(e.codigo === 404 ? 'Este enlace ya no sirve' : 'No se pudo abrir la llamada', e.codigo === 404 ? 'La llamada terminó o quitaron el enlace. Pide uno nuevo.' : 'Revisa tu internet e intenta otra vez.', { otraVez: e.codigo !== 404 })
  }
}

// ---------- cámara y micrófono ----------
const AUDIO = { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
const videoDe = (lado) => ({ width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 20 }, facingMode: { ideal: lado } })

async function abrirMedios(conCamara) {
  const pedir = (c) => navigator.mediaDevices.getUserMedia(c)
  if (conCamara) {
    try { return [await pedir({ audio: AUDIO, video: videoDe('user') }), ''] } catch (e) {
      try { return [await pedir({ audio: AUDIO }), `Entraste solo con voz. ${motivo(e)}`] } catch {}
    }
  } else {
    try { return [await pedir({ audio: AUDIO }), ''] } catch {}
  }
  return [new MediaStream(), 'Sin permiso de micrófono: ves y oyes, pero no te oyen. Actívalo en los permisos de esta página y vuelve a entrar.']
}

async function entrar(nombre, conCamara) {
  const [medios, nota] = await abrirMedios(conCamara)
  s = { nombre, yo: null, clave: '', pares: new Map(), ice: [], mic: medios.getAudioTracks()[0] || null, cam: medios.getVideoTracks()[0] || null, pantalla: null, lado: 'user', estado: { micro: false, camara: false, pantalla: false } }
  s.lugar = crearMismoLugar({
    yo: () => s?.yo?.id,
    pares: () => s?.pares || new Map(),
    mic: () => s?.mic,
    encendido: () => !!s?.estado.micro,
    silenciar: (id, si) => { const v = $(`[data-id="${id}"] video`); if (v) v.muted = si },
    alCambiar: () => { cambiarPistas(); pintarLugar() },
  })
  s.vez = nuevaVez()
  s.aguante = crearAguante({
    pares: () => s?.pares || new Map(),
    crear: (o, llamo) => Object.assign(crearPar(o.id, o.nombre, o.estado, llamo), { vez: o.vez }),
    quitar: (id) => { if (s) { quitarPar(id); info() } },
    lugares: (l) => s?.lugar.poner(l),
  })
  pintarLugar()
  s.estado.micro = !!s.mic
  s.estado.camara = !!s.cam
  $('#entrada').hidden = true
  $('#sala').hidden = false
  $('#sala-titulo').textContent = $('#titulo').textContent
  $('#videos').innerHTML = ''
  $('#ia').hidden = true
  mosaico(0, `${nombre} (tú)`, vistaPropia(), true)
  controles()
  s.nota = nota
  aviso(nota)
  // En el teléfono la pantalla se apaga sola y corta la cámara: se le pide que no.
  try { s.luz = await navigator.wakeLock?.request('screen') } catch {}
  ciclo(s)
}

// Entrar y quedarse preguntando qué hay de nuevo (cada pregunta espera hasta 20 s en el servidor).
async function ciclo(mia) {
  while (s === mia) {
    try {
      if (!s.yo) {
        s.yo = await api('POST', '/entrar', { nombre: s.nombre })
        s.clave = ''
      }
      const d = await api('GET', `/sondeo?${s.clave ? `c=${s.clave}` : `vez=${s.vez}${s.entro ? '&sigue=1' : ''}`}`)
      if (s !== mia) return
      if (s.cortada) { s.cortada = false; aviso(s.nota) }
      s.clave = d.clave
      for (const ev of d.eventos || []) { if (s !== mia) return; await alEvento(ev) }
    } catch (e) {
      if (s !== mia) return
      if (e.codigo === 410) { s.yo = s.clave ? s.yo : null; s.clave = ''; await esperar(300); continue }
      if (e.codigo === 425) { info('Esperando a que entre alguien del equipo…'); await esperar(s.entro ? 1500 : 4000); continue }
      if ([400, 403, 404].includes(e.codigo)) return terminar('La llamada terminó', 'Ya puedes cerrar esta página.')
      if (e.codigo === 409) return terminar('No se pudo entrar', e.message, true)
      s.cortada = true
      aviso(e.codigo >= 500 ? 'Reconectando. La llamada sigue: no cuelgues.' : 'Se cortó el internet; reconectando…')
      await esperar(2000)
    }
  }
}

function soltarTodo() {
  if (!s) return
  const x = s
  s = null
  x.aguante.cerrar()
  x.lugar.cerrar()
  for (const p of x.pares.values()) p.pc.close()
  for (const t of [x.mic, x.cam, x.pantalla]) t?.stop()
  x.luz?.release?.().catch(() => {})
}
function terminar(titulo, detalle, otraVez = false) {
  soltarTodo()
  portada(titulo, detalle, { otraVez })
}

async function alEvento(ev) {
  if (ev.tipo === 'hola') {
    s.ice = ev.ice
    s.entro = true
    s.aguante.hola(ev)
    for (const [id, p] of s.pares) pintar(id, p.estado)
    mandarEstado()
    info()
  } else if (ev.tipo === 'entro') {
    s.aguante.entro(ev)
    info()
  } else if (ev.tipo === 'salio') {
    s.aguante.salio(ev.id)
    info()
  } else if (ev.tipo === 'senal') await alSenal(ev.de, ev.datos)
  else if (ev.tipo === 'estado') { const p = s.pares.get(ev.id); if (p) { p.estado = ev.estado; pintar(ev.id, ev.estado); pintarLugar() } }
  else if (ev.tipo === 'lugares') s.aguante.lugares(ev.lugares)
  else if (ev.tipo === 'ia') { $('#ia').hidden = false; $('#ia').textContent = `LabCel IA: ${ev.texto}` }
  else if (ev.tipo === 'transcribir') { s.nota = ev.activo ? 'La llamada se está transcribiendo.' : ''; aviso(s.nota) }
  else if (ev.tipo === 'fin') terminar('La llamada terminó', 'Ya puedes cerrar esta página.')
  else if (ev.tipo === 'sin_equipo') terminar('Ya no hay nadie del equipo', 'Todos los de LabCel salieron de la llamada.', true)
}

// ---------- conexión con cada persona ----------
const senal = (para, datos) => api('POST', '/senal', { para, datos }).catch(() => {})
const mandarEstado = () => s?.yo && api('POST', '/estado', s.estado).catch(() => {})
const videoActual = () => (s.estado.pantalla && s.pantalla) || (s.estado.camara && s.cam) || null
const audioActual = () => (s.estado.micro ? s.lugar.pista() : null)
const vistaPropia = () => new MediaStream([videoActual()].filter(Boolean))

function crearPar(id, nombre, estado, llamo) {
  const pc = new RTCPeerConnection({ iceServers: s.ice || [] })
  const par = { pc, nombre, estado: estado || {}, stream: new MediaStream(), llamo, pendientes: [] }
  marcar(par)
  par.canal = s.lugar.abrirCanal(pc, id)
  s.pares.set(id, par)
  mosaico(id, nombre, par.stream, false)
  s.lugar.acomodar()
  pintar(id, par.estado)
  conexion(id, 'new')
  pc.onicecandidate = (e) => { if (e.candidate) senal(id, { tipo: 'ice', candidato: e.candidate.toJSON(), serie: par.serie }) }
  pc.ontrack = (e) => {
    if (!par.stream.getTracks().includes(e.track)) par.stream.addTrack(e.track)
    $(`[data-id="${id}"] video`)?.play().catch(() => aviso('Toca la pantalla para oír la llamada.'))
  }
  pc.onconnectionstatechange = () => {
    conexion(id, pc.connectionState)
    if (pc.connectionState !== 'failed') return
    if (par.llamo) ofrecer(id, par, true)
    aviso(`No se pudo conectar con ${par.nombre}; intentando otra vez. Si no entra, prueba con otra red (wifi o datos).`)
  }
  if (llamo) {
    pc.addTransceiver('audio', { direction: 'sendrecv' }).sender.replaceTrack(audioActual())
    pc.addTransceiver('video', { direction: 'sendrecv' }).sender.replaceTrack(videoActual())
    ofrecer(id, par, false)
  }
  return par
}

async function ofrecer(id, par, reinicio) {
  try {
    await par.pc.setLocalDescription(await par.pc.createOffer(reinicio ? { iceRestart: true } : undefined))
    senal(id, { tipo: 'oferta', sdp: par.pc.localDescription, serie: par.serie })
  } catch (e) { console.error('oferta', e) }
}

async function alSenal(de, d) {
  let par = s.pares.get(de) || crearPar(de, '…', {}, false)
  if (esDeOtra(par, d)) {
    if (d.tipo === 'ice') return void par.futuros.push(d.candidato)
    if (d.tipo === 'oferta') {
      const antes = par
      quitarPar(de)
      par = Object.assign(crearPar(de, antes.nombre, antes.estado, false), { vez: antes.vez, pendientes: antes.futuros })
    }
  }
  if (d.serie) par.remota = d.serie
  const pc = par.pc
  try {
    if (d.tipo === 'oferta') {
      await pc.setRemoteDescription(d.sdp)
      for (const t of pc.getTransceivers()) {
        t.direction = 'sendrecv'
        await t.sender.replaceTrack(t.receiver.track.kind === 'audio' ? audioActual() : videoActual())
      }
      await pc.setLocalDescription(await pc.createAnswer())
      senal(de, { tipo: 'respuesta', sdp: pc.localDescription, serie: par.serie })
    } else if (d.tipo === 'respuesta') await pc.setRemoteDescription(d.sdp)
    else if (d.tipo === 'ice') {
      if (pc.remoteDescription) await pc.addIceCandidate(d.candidato)
      else par.pendientes.push(d.candidato)
    }
    if (pc.remoteDescription) for (const c of par.pendientes.splice(0)) await pc.addIceCandidate(c).catch(() => {})
  } catch (e) { console.error('señal', e) }
}

function quitarPar(id) {
  const p = s.pares.get(id)
  if (!p) return
  p.pc.close()
  s.pares.delete(id)
  $(`[data-id="${id}"]`)?.remove()
  acomodar()
}

function cambiarPistas() {
  for (const p of s.pares.values()) {
    for (const t of p.pc.getTransceivers()) t.sender.replaceTrack(t.receiver.track.kind === 'audio' ? audioActual() : videoActual()).catch(() => {})
  }
  $('[data-id="0"] video').srcObject = vistaPropia()
  pintar(0, s.estado)
  mandarEstado()
  controles()
  pintarLugar()
}

// Audio combinado (1.38): el equipo marcó que esta persona está en el mismo cuarto que otra.
function pintarLugar() {
  const g = s?.lugar?.grupo()
  $('#lugar').hidden = !g
  if (!g) return
  const nombre = (id) => s.pares.get(id)?.nombre || '…'
  const con = g.personas.filter((id) => id !== s.yo.id)
  const oyen = !s.estado.micro && con.some((id) => s.pares.get(id)?.estado?.micro !== false)
  $('#lugar span').textContent = `Estás en el mismo lugar que ${con.map(nombre).join(', ')}. ${g.bocina === s.yo.id ? 'La llamada se oye por aquí.' : `La llamada se oye por el equipo de ${nombre(g.bocina)}; este no suena.`}${oyen ? ' Tu micrófono está apagado, pero otro del mismo cuarto todavía te puede oír.' : ''}`
}

// ---------- pantalla ----------
const grande = crearVideoGrande({ caja: $('#videos'), leer: (m) => ({ id: m.dataset.id, propio: m.dataset.id === '0' }) })
function mosaico(id, nombre, stream, propio) {
  const m = document.createElement('div')
  m.className = 'mosaico'
  m.dataset.id = id
  m.innerHTML = `<video autoplay playsinline${propio ? ' muted' : ''}></video><div class="inicial"></div><div class="quien"><span></span><i></i></div>`
  m.querySelector('.quien span').textContent = nombre
  m.querySelector('.inicial').textContent = nombre.trim().charAt(0).toUpperCase()
  const v = m.querySelector('video')
  v.muted = propio
  v.srcObject = stream
  $('#videos').append(m)
  if (propio) pintar(0, s.estado)
  acomodar()
}
function pintar(id, e = {}) {
  const m = $(`[data-id="${id}"]`)
  if (!m) return
  m.classList.toggle('sin-video', !(e.camara || e.pantalla))
  m.classList.toggle('pantalla', !!e.pantalla)
  m.classList.toggle('espejo', id === 0 && !e.pantalla && s.lado === 'user')
  m.querySelector('i').innerHTML = e.micro === false ? ICO['mic-no'] : ''
  grande.acomodar()
}
function conexion(id, st) {
  const bien = ['connected', 'completed'].includes(st)
  $(`[data-id="${id}"]`)?.classList.toggle('conectando', !bien)
  if (bien && /No se pudo conectar/.test($('#aviso').textContent)) aviso(s.nota)
}
function acomodar() {
  const n = $('#videos').children.length
  $('#videos').style.setProperty('--columnas', n <= 1 ? 1 : n <= 4 ? 2 : 3)
  $('#videos').style.setProperty('--columnas-alto', n <= 3 ? 1 : 2)
  grande.acomodar()
}
function aviso(t) { $('#aviso').hidden = !t; $('#aviso').textContent = t || '' }
function info(t) { const n = s.pares.size + 1; $('#sala-info').textContent = t || `${n} ${n === 1 ? 'persona' : 'personas'}` }
function controles() {
  const b = (sel, on, si, no, tSi, tNo) => { const x = $(sel); x.innerHTML = ICO[on ? si : no]; x.title = on ? tSi : tNo; x.setAttribute('aria-label', x.title); x.classList.toggle('apagado', !on) }
  b('#micro', s.estado.micro, 'mic', 'mic-no', 'Silenciar micrófono', 'Activar micrófono')
  $('#micro').disabled = !s.mic
  b('#camara', s.estado.camara, 'video', 'video-no', 'Apagar cámara', 'Encender cámara')
  $('#voltear').hidden = !(TELEFONO && s.estado.camara)
  $('#voltear').innerHTML = ICO.voltear
  $('#pantalla').hidden = !navigator.mediaDevices.getDisplayMedia || TELEFONO
  $('#pantalla').innerHTML = ICO.pantalla
  $('#pantalla').classList.toggle('activo', s.estado.pantalla)
  $('#salir').innerHTML = ICO.colgar
}

async function ponerCamara(lado) {
  const mia = s
  s.cam?.stop() // el teléfono no abre las dos cámaras a la vez
  s.cam = null
  try {
    const pista = (await navigator.mediaDevices.getUserMedia({ video: videoDe(lado) })).getVideoTracks()[0]
    if (s !== mia) return pista.stop()
    s.cam = pista
    s.lado = lado
    s.estado.camara = true
  } catch (e) {
    if (s !== mia) return
    s.estado.camara = false
    aviso(motivo(e))
  }
  cambiarPistas()
}

async function compartir() {
  if (s.estado.pantalla) {
    s.pantalla?.stop()
    Object.assign(s, { pantalla: null })
    s.estado.pantalla = false
    return cambiarPistas()
  }
  try {
    const pista = (await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 10 } }, audio: false })).getVideoTracks()[0]
    s.pantalla = pista
    pista.contentHint = 'detail' // letras claras antes que movimiento fluido
    pista.onended = () => { if (s?.estado.pantalla) compartir() }
    s.estado.pantalla = true
    cambiarPistas()
  } catch {}
}

const avisarSalida = () => { if (s?.yo && s.clave) api('POST', '/soltar', { clave: s.clave }, { keepalive: true }).catch(() => {}) }

$('#forma').addEventListener('submit', (ev) => {
  ev.preventDefault()
  const nombre = $('#nombre').value.trim()
  if (!nombre || s) return
  try { localStorage.setItem('unirse-nombre', nombre) } catch {}
  const botones = document.querySelectorAll('#datos button')
  for (const b of botones) b.disabled = true
  entrar(nombre, ev.submitter?.value !== 'voz').finally(() => { for (const b of botones) b.disabled = false })
})
$('#otra-vez').addEventListener('click', revisar)
$('#micro').addEventListener('click', () => { if (s?.mic) { s.estado.micro = !s.estado.micro; cambiarPistas() } })
$('#camara').addEventListener('click', () => {
  if (!s) return
  if (!s.cam) return ponerCamara(s.lado)
  s.estado.camara = !s.estado.camara
  cambiarPistas()
})
$('#lugar button').addEventListener('click', () => s && api('POST', '/separar', {}).catch((e) => aviso(e.message)))
$('#voltear').addEventListener('click', () => s && ponerCamara(s.lado === 'user' ? 'environment' : 'user'))
$('#pantalla').addEventListener('click', () => s && compartir())
$('#salir').addEventListener('click', () => { avisarSalida(); terminar('Saliste de la llamada', 'Puedes volver a entrar mientras siga abierta.', true) })
document.addEventListener('pointerdown', () => { // los navegadores no dejan sonar un video sin un toque
  for (const v of document.querySelectorAll('.mosaico video')) if (v.paused) v.play().then(() => { if (/Toca la pantalla/.test($('#aviso').textContent)) aviso(s?.nota) }).catch(() => {})
})
document.addEventListener('visibilitychange', async () => { if (document.visibilityState === 'visible' && s) try { s.luz = await navigator.wakeLock?.request('screen') } catch {} })
window.addEventListener('pagehide', avisarSalida)
window.addEventListener('hashchange', () => location.reload())

try { $('#nombre').value = localStorage.getItem('unirse-nombre') || '' } catch {}
revisar()
