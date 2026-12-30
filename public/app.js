// Interfaz de LabCel IA (sin frameworks). Todo texto se escapa antes de mostrarse.
// En la app de escritorio existe window.labcel (conectar la PC, leer sesiones de Claude Code de esta compu).
import './red.js' // primero: que nada enseñe el 502 mientras el servidor se actualiza
import { leerZip, chatsDeClaudeAi } from './zip.js'
import { ansiAHtml, teclaDeEvento } from './ansi.js'
import { abrirMicrofono, escucharTurno, crearVozAlta, abrirCamara, mediosDisponibles, AVISO_SIN_MEDIOS } from './voz.js'
import { iniciarLlamadas } from './llamadas.js'
import { chipsPersona, chipsSecciones, elegidasDe, menuDe } from './puestos-secciones.js'
import { iniciarBotsExtra } from './bots-extra.js'
import { iniciarPedidos, RX_BUZON } from './vt-pedidos.js'
import { alCambiarDonde, camposDonde, leerDonde, lineaDonde } from './bots-grupos.js'
import { botonesPerfil, campoCiudades, campoPc, leerCiudades, lineaCiudad, formAgregar, formQuitar, leerAgregar, lineaAbrir, listasPerfiles } from './bots-perfiles.js'
import { iniciarNueva } from './vt-nueva.js'
import { iniciarTareas } from './tareas.js'
import { iniciarDocumentos, seEdita } from './documentos.js'
import { iniciarGastos } from './gastos.js'
import { iniciarAvisos } from './avisos.js'
import { iniciarVistaWa, nombreWa } from './whatsapp-vista.js'
import { fraseDeAvance, seguirAbajo } from './avance-chat.js'
const escritorio = window.labcel || null
const esAdminRol = (r) => r === 'admin' || r === 'dev'
// Íconos de línea (mismo trazo que el texto). Los botones con data-ico="nombre" se llenan al cargar.
const ICONOS = {
  clip: '<path d="m21.4 11.1-9.2 9.2a6 6 0 0 1-8.5-8.5l8.6-8.6a4 4 0 1 1 5.7 5.7l-8.6 8.6a2 2 0 0 1-2.8-2.8l8.5-8.5"/>',
  camara: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3"/>',
  mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>',
  ondas: '<path d="M2 10v3M6 6v11M10 3v18M14 8v7M18 5v13M22 10v3"/>',
  volumen: '<path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>',
  'volumen-no': '<path d="M11 5 6 9H2v6h4l5 4z"/><path d="m22 9-6 6M16 9l6 6"/>',
  terminal: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m6 9 3 3-3 3"/><path d="M12 15h6"/>',
  foco: '<path d="M9 18h6M10 22h4"/><path d="M15.1 14c.2-1 .7-1.7 1.4-2.5A4.7 4.7 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.4 2.5"/>',
  detener: '<rect x="6" y="6" width="12" height="12" rx="1"/>',
  marcador: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
  globo: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20"/>',
  candado: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  afuera: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  video: '<path d="m16 13 5.2 3.1a.5.5 0 0 0 .8-.4V8.3a.5.5 0 0 0-.8-.4L16 11"/><rect x="2" y="6" width="14" height="12" rx="2"/>',
  'video-no': '<path d="m16 13 5.2 3.1a.5.5 0 0 0 .8-.4V8.3a.5.5 0 0 0-.8-.4L16 11"/><rect x="2" y="6" width="14" height="12" rx="2"/><path d="m2 2 20 20"/>',
  'mic-no': '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/><path d="m2 2 20 20"/>',
  ajustes: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  pantalla: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
  colgar: '<path d="M10.7 13.3a16 16 0 0 0 3.3 2.4l1.3-1.3a2 2 0 0 1 2.1-.5c.8.3 1.7.5 2.6.6A2 2 0 0 1 22 16.5v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 2.5 4.2 2 2 0 0 1 4.5 2h3a2 2 0 0 1 2 1.7c.1.9.3 1.8.6 2.6a2 2 0 0 1-.5 2.1L8.3 9.7"/><path d="m22 2-8 8M14 2l8 8"/>',
}
Object.assign(ICONOS, {
  enlace: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  chat: '<path d="M21 11.5a8.4 8.4 0 0 1-12.2 7.5L3 21l2-5.8A8.4 8.4 0 1 1 21 11.5z"/>',
  documentos: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  bots: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 8V4M9 13v2M15 13v2M2 13v3M22 13v3"/><circle cx="12" cy="3" r="1"/>',
  telefono: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>',
  whatsapp: '<path d="M20.5 11.5a8.5 8.5 0 0 1-12.6 7.4L3.5 20.5l1.6-4.3a8.5 8.5 0 1 1 15.4-4.7z"/><path d="M9 9c0 3.5 2.5 6 6 6"/>',
  gastos: '<circle cx="12" cy="12" r="9"/><path d="M15 9.2c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .8-3 2.1 0 3 6 1.4 6 4.4 0 1.3-1.3 2.1-3 2.1-1.5 0-2.6-.6-3.1-1.6M12 6v12"/>',
  engrane: '<path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.2 2.2M16.2 16.2l2.2 2.2M5.6 18.4l2.2-2.2M16.2 7.8l2.2-2.2"/><circle cx="12" cy="12" r="4"/>',
  reloj: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  codigo: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5"/>',
})
const icono = (n) => `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONOS[n] || ''}</svg>`
document.querySelectorAll('[data-ico]').forEach((b) => (b.innerHTML = icono(b.dataset.ico)))
const $ = (s, el = document) => el.querySelector(s)
const $$ = (s, el = document) => [...el.querySelectorAll(s)]
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

// Markdown mínimo y seguro: bloques de código, `código`, **negritas**, listas y párrafos.
function md(texto) {
  const partes = String(texto ?? '').split(/```[a-z]*\n?/)
  return partes
    .map((p, i) => {
      if (i % 2) return `<pre>${esc(p)}</pre>`
      return esc(p)
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/^#{1,6}\s+(.+)$/gm, '<strong>$1</strong>') // títulos de markdown
        // Imágenes: solo las guardadas en LabCel. Ligas: solo http(s), se abren en el navegador (1.47).
        .replace(/!\[[^\]\n]*\]\((\/api\/adjuntos\/\d+\/imagen)\)/g, '<span class="imagen-chat"><img src="$1" alt="Imagen hecha por la IA" loading="lazy"><a href="$1" download>Descargar</a></span>')
        .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
        .replace(/(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:])/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>')
        .split(/\n{2,}/)
        .map((b) => (/^\s*[-*] /m.test(b) ? `<ul>${b.split('\n').map((l) => `<li>${l.replace(/^\s*[-*] /, '')}</li>`).join('')}</ul>` : `<p>${b.replace(/\n/g, '<br>')}</p>`))
        .join('')
    })
    .join('')
}

async function api(metodo, ruta, cuerpo) {
  const r = await fetch(ruta, {
    method: metodo,
    headers: { 'content-type': 'application/json', 'x-mesa': '1' },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  })
  if (r.status === 401 && ruta !== '/api/login') {
    mostrarLogin()
    throw new Error('Inicia sesión')
  }
  const datos = r.headers.get('content-type')?.includes('json') ? await r.json() : null
  if (!r.ok) throw new Error(datos?.error || `Error ${r.status}`)
  return datos
}

let yo = null
let convActual = null
let ocupado = false
let relojAprobaciones = null

// ---------- sesión ----------
function mostrarLogin() {
  $('#vista-app').hidden = true
  $('#vista-login').hidden = false
}
$('#form-login').addEventListener('submit', async (e) => {
  e.preventDefault()
  const f = new FormData(e.target)
  try {
    await api('POST', '/api/login', { usuario: f.get('usuario'), clave: f.get('clave') })
    $('#login-error').textContent = ''
    await arrancar()
  } catch (err) {
    $('#login-error').textContent = err.message
  }
})
// Contraseña olvidada: el código sale en la PC conectada de la persona, nunca aquí.
{
  const f = $('#form-olvide')
  let pedido = null
  const ver = (paso) => {
    $('#form-login').hidden = !!paso
    f.hidden = !paso
    $('#olvide-pedir').hidden = paso !== 'pedir'
    $('#olvide-poner').hidden = paso !== 'poner'
    $('#olvide-error').textContent = ''
  }
  const pedirCodigo = async () => {
    const usuario = f.elements.usuario.value.trim()
    if (!usuario) return ($('#olvide-error').textContent = 'Escribe tu usuario.')
    try {
      pedido = (await api('POST', '/api/recuperar', { usuario })).id
      ver('poner')
      f.elements.codigo.value = ''
      f.elements.codigo.focus()
    } catch (err) {
      $('#olvide-error').textContent = err.message
    }
  }
  $('#login-olvide').addEventListener('click', () => {
    f.elements.usuario.value = $('#form-login').elements.usuario.value
    ver('pedir')
    f.elements.usuario.focus()
  })
  $('#olvide-volver').addEventListener('click', () => ver(null))
  $('#olvide-otro').addEventListener('click', () => ver('pedir'))
  $('#olvide-mandar').addEventListener('click', pedirCodigo)
  f.addEventListener('submit', async (e) => {
    e.preventDefault()
    if ($('#olvide-poner').hidden) return pedirCodigo()
    try {
      await api('POST', '/api/recuperar/cambiar', { id: pedido, codigo: f.elements.codigo.value, clave: f.elements.clave.value })
      f.reset()
      ver(null)
      await arrancar()
    } catch (err) {
      $('#olvide-error').textContent = err.message
    }
  })
}
$('#form-instalar').addEventListener('submit', async (e) => {
  e.preventDefault()
  const f = new FormData(e.target)
  try {
    await api('POST', '/api/instalacion', Object.fromEntries(f))
    await api('POST', '/api/login', { usuario: f.get('usuario'), clave: f.get('clave') })
    history.replaceState(null, '', '/')
    $('#vista-instalar').hidden = true
    await arrancar()
    $('[data-pestana="dev"]').click()
  } catch (err) {
    $('#instalar-error').textContent = err.message
  }
})
$('#salir').addEventListener('click', async () => {
  await api('POST', '/api/logout', {})
  yo = null // (las llamadas dejan de buscar entrantes)
  vistaWa.limpiar() // los chats que vio esta persona no se quedan en la página
  mostrarLogin()
})

// Lo que lleva hoy cada quien, con aviso antes de llegar a su tope (el día empieza a medianoche de México).
function pintarGastoHoy(usd, tope) {
  const caja = $('#gasto')
  const dinero = (n) => `$${Number(n).toFixed(2)}`
  if (!(tope > 0)) { caja.textContent = `Hoy llevas ${dinero(usd)} de IA`; return }
  const parte = usd / tope
  caja.classList.toggle('mal', parte >= 1)
  caja.innerHTML = `<span>${parte >= 1 ? 'Llegaste a tu tope de hoy' : parte >= 0.8 ? 'Te queda poco para tu tope de hoy' : 'Hoy llevas'} ${dinero(usd)} de ${dinero(tope)}</span>
    <span class="medidor${parte >= 1 ? ' mal' : ''}"><span style="width:${Math.min(100, Math.round(parte * 100))}%"></span></span>${parte >= 1 ? '<span>Se reinicia a medianoche.</span>' : ''}`
}

// Cada quien ve las secciones de su puesto (1.41) o las que se eligieron para esa persona (1.46). Si le quitaron la que tenía abierta, regresa al Chat.
function pintarMenu() {
  const menu = menuDe(yo)
  for (const [p, si] of Object.entries(menu)) $(`.pestanas button[data-pestana="${p}"]`).hidden = !si
  $('#nav-mas').hidden = !['navegador', 'pc', 'ventanas', 'admin', 'dev'].some((p) => menu[p])
  $('#p-bots').classList.toggle('solo-ver', !yo.secciones.includes('bots_cambiar'))
  $('#p-bots').classList.toggle('sin-admin', !menu.admin)
  if ($('.pestanas button.activa[data-pestana]')?.hidden) irA('chat')
}

async function refrescarYo() {
  yo = await api('GET', '/api/yo')
  $('#quien').textContent = `${yo.usuario.nombre} · ${yo.usuario.rol}`
  pintarGastoHoy(yo.gasto_hoy, yo.usuario.tope_diario_usd)
  pintarPestanaBots(yo.bots)
  pintarMenu()
  pintarAsistentesLateral()
  pintarVentanasLateral()
  actualizarMisPendientes()
  pintarBotonRecordatorios(yo.recordatorios)
  $('#vt-accesos-admin').hidden = !esAdminRol(yo.usuario.rol)
  $('[data-vt-modo="consumo"]').hidden = !esAdminRol(yo.usuario.rol)
  $('#a-fondo').hidden = !yo.ahorro
  $('#ver-nav').hidden = !yo.usuario.puede_navegador
  if (!yo.usuario.puede_navegador && nav.enChat) cerrarNavEnChat()
  $('#a-terminal').hidden = !conTareas().length
  if (conTareas().length) vigilarSolicitudes()
  $('[data-sub="respuestas"]').hidden = !yo.respuestas_guardadas
  $('#aviso-cabeza').textContent = yo.modo_prueba ? 'MODO PRUEBA: no gasta, respuestas de ejemplo' : yo.cabeza?.respaldo ? (yo.cabeza.obrero === 'Codex' ? yo.cabeza.limite ? `El plan de Codex llegó a su límite: la IA vuelve ${yo.cabeza.limite}` : '' : ['Claude', 'OpenAI'].includes(yo.cabeza.obrero) ? '' : `Cabeza: ${yo.cabeza.obrero || 'DeepSeek'} (${yo.cabeza.respaldo})`) : ''
  $('#pc-escritorio').hidden = !escritorio || !yo.usuario.puede_pc
  $('#pc-web').hidden = !!escritorio
  $('#pc-auto-caja').hidden = !yo.usuario.puede_pc
  $('#pc-automatico').checked = !!yo.usuario.pc_automatico
  $('#pc-estado').textContent = !yo.usuario.puede_pc
    ? 'El administrador no te ha habilitado el acceso a tu PC.'
    : yo.pc_conectada
      ? `Conectada: ${yo.pc_info?.equipo || ''} (${yo.pc_info?.sistema || ''})`
      : 'No conectada.'
}

async function arrancar() {
  const inst = await api('GET', '/api/instalacion').catch(() => ({ necesaria: false }))
  if (inst.necesaria) {
    $('#vista-login').hidden = true
    $('#vista-instalar').hidden = false
    const codigo = new URLSearchParams(location.search).get('instalar')
    if (codigo) $('#form-instalar').codigo.value = codigo
    return
  }
  try {
    await refrescarYo()
  } catch {
    return mostrarLogin()
  }
  $('#vista-login').hidden = true
  $('#vista-app').hidden = false
  await cargarConversaciones()
  actualizarAprobaciones()
  clearInterval(relojAprobaciones)
  relojAprobaciones = setInterval(actualizarAprobaciones, 10000)
  mostrarResumenWa() // no bloquea: aparece cuando esté listo
  avisos.revisar()
  if (conMisTareas()) tareas.vigilar()
}

async function actualizarAprobaciones() {
  const caja = $('#aprobaciones-pendientes')
  if (!caja || !yo) return
  try {
    const lista = await api('GET', '/api/aprobaciones')
    const puedeAutorizar = !!yo.usuario.puede_autorizar
    caja.hidden = !lista.length
    caja.innerHTML = lista.map((a) => `<div class="aprobar"><strong>Autorización pendiente · ${esc(a.solicitante)}</strong>
      <div>${esc(a.detalle)}<br><small class="tenue">Obrero: ${esc(a.obrero)} · conversación ${a.conversacion_id} · vence ${esc(a.vence)}</small></div>
      ${puedeAutorizar || a.propio ? `<div class="fila"><button class="primario" data-aprobacion="${a.id}" data-si="1">Aprobar</button><button data-aprobacion="${a.id}" data-si="0">Rechazar</button></div>` : '<small class="tenue">Esperando a una persona autorizada.</small>'}</div>`).join('')
    $$('[data-aprobacion]', caja).forEach((b) => b.addEventListener('click', async () => {
      try {
        await api('POST', `/api/aprobaciones/${b.dataset.aprobacion}`, { si: b.dataset.si === '1' })
        await actualizarAprobaciones()
      } catch (e) { alert(e.message) }
    }))
  } catch {}
}

// ---------- pestañas ----------
const irA = (pestana) => $(`.pestanas button[data-pestana="${pestana}"]:not([hidden])`)?.click()
// Menú de la izquierda (1.36): cada sección con su icono; lo que se usa menos va en «Más», que recuerda si quedó abierto.
for (const [p, i] of Object.entries({ chat: 'chat', bots: 'bots', llamadas: 'telefono', tareas: 'reloj', documentos: 'documentos', whatsapp: 'whatsapp', gastos: 'gastos', navegador: 'globo', pc: 'pantalla', ventanas: 'terminal', admin: 'engrane', dev: 'codigo' })) {
  const b = $(`.pestanas button[data-pestana="${p}"]`)
  b.innerHTML = `${icono(i)}<span>${b.textContent}</span>`
}
const navMas = $('#nav-mas')
navMas.open = localStorage.getItem('nav-mas') === '1'
navMas.addEventListener('toggle', () => localStorage.setItem('nav-mas', navMas.open ? '1' : '0'))
// Elegir una conversación, un asistente o una ventana desde otra sección lleva al Chat.
$('.lateral').addEventListener('click', (ev) => {
  if (!$('#p-chat').hidden || ev.target.classList.contains('x')) return
  if (ev.target.closest('#lista-conv li, #nueva, #asistentes-lateral button, #ventanas-lista button')) irA('chat')
}, true)

// En el teléfono, las conversaciones se abren debajo del menú y se cierran al elegir algo.
function verLateral(abierto) {
  $('.lateral').classList.toggle('abierto', abierto)
  $('#ver-lateral').setAttribute('aria-expanded', String(abierto))
  if (abierto) navMas.open = false
}
$('#ver-lateral').addEventListener('click', () => verLateral(!$('.lateral').classList.contains('abierto')))
$('.lateral').addEventListener('click', (ev) => {
  if (!ev.target.classList.contains('x') && ev.target.closest('.pestanas [data-pestana], #lista-conv li, #nueva, #asistentes-lateral button, #ventanas-lista button, .mis-pendientes')) verLateral(false)
})

$$('.pestanas button[data-pestana]').forEach((b) =>
  b.addEventListener('click', () => {
    if (b.closest('#nav-mas')) navMas.open = true
    $$('.pestanas button').forEach((x) => x.classList.toggle('activa', x === b))
    $$('.panel').forEach((p) => (p.hidden = p.id !== `p-${b.dataset.pestana}`))
    $('.lateral').classList.toggle('fuera-del-chat', b.dataset.pestana !== 'chat')
    if (b.dataset.pestana === 'navegador') {
      $('#p-navegador').append($('.nav-marco')) // el mismo navegador, en grande
      verNavegador()
    }
    if (b.dataset.pestana === 'chat' && nav.enChat) abrirNavEnChat()
    if (b.dataset.pestana === 'whatsapp') abrirWhatsApp()
    if (b.dataset.pestana === 'admin') abrirAdmin('usuarios')
    if (b.dataset.pestana === 'dev') abrirDev()
    if (b.dataset.pestana === 'pc') refrescarYo()
    if (b.dataset.pestana === 'bots') { abrirBots(); botsExtra.abrir() }
    if (b.dataset.pestana === 'tareas') tareas.abrir()
    if (b.dataset.pestana === 'documentos') documentos.abrir()
    if (b.dataset.pestana === 'gastos') gastosEquipo.abrir()
    if (['bots', 'gastos'].includes(b.dataset.pestana)) avisos.cerrar()
    if (b.dataset.pestana === 'llamadas') llamadas.abrir()
    if (b.dataset.pestana === 'ventanas') {
      if (vt.enChat) devolverVistaVentana()
      abrirVentanas()
    }
    if (b.dataset.pestana === 'chat' && vt.enChat) abrirVentanaEnChat(vt.enChat)
  }),
)

// ---------- ventanas desde el Chat (1.30): la misma vista de la pestaña Ventanas, sin salir del Chat ----------
// La vista (.vt-vista con Chat, Pantalla, Memoria, Página, Pendientes) se muda al panel del Chat mientras se usa.
function abrirVentanaEnChat({ agente, pane, titulo }) {
  vt.enChat = { agente, pane, titulo }
  const vista = $('.vt-vista')
  if (vista.parentElement !== $('#chat-ventana')) $('#chat-ventana').append(vista)
  vista.hidden = false
  $('#chat-ventana').hidden = false
  $('#p-chat').classList.add('en-ventana')
  $$('#ventanas-lista button').forEach((b) => b.classList.toggle('activo', Number(b.dataset.agente) === agente && b.dataset.pane === pane))
  $$('#lista-conv li').forEach((li) => li.classList.remove('activa'))
  $$('#asistentes-lateral button').forEach((b) => b.classList.remove('activo'))
  if (vt.modo !== 'chat' && vt.modo !== 'pedidos') vtModo('chat')
  vt.agente = null // corta la vuelta anterior (si había) antes de empezar la nueva
  elegirVentana(agente, pane, titulo)
}
// Desde el mapa o un pendiente: cambia al Chat con esa ventana abierta y, si se da, deja un texto listo para mandar.
function irAVentanaEnChat({ agenteId, pane, titulo }, texto = '', resaltar = '') {
  if ($('#pagina-dialogo').open) $('#pagina-dialogo').close()
  vt.enChat = { agente: agenteId, pane, titulo }
  $('.pestanas button[data-pestana="chat"]').click() // su manejador abre vt.enChat en el Chat
  if (resaltar) {
    if (vt.modo !== 'chat') vtModo('chat')
    vt.resaltar = { texto: resaltar, visto: false }
  }
  if (!texto) return
  const caja = $('#vt-texto')
  caja.value = texto
  setTimeout(() => {
    caja.focus()
    caja.setSelectionRange(caja.value.length, caja.value.length)
  }, 60)
}
const textoPendiente = (texto) => `Sobre el pendiente «${texto}»: `
// Regresa la vista a la pestaña Ventanas y deja el Chat como estaba.
function devolverVistaVentana() {
  vt.enChat = null
  vt.agente = vt.pane = null
  const vista = $('.vt-vista')
  if (vista.parentElement === $('#chat-ventana')) $('#vt-mapa').before(vista)
  $('#chat-ventana').hidden = true
  $('#p-chat').classList.remove('en-ventana')
  $$('#ventanas-lista button').forEach((b) => b.classList.remove('activo'))
}
let ventanasLateral = []
async function pintarVentanasLateral() {
  const caja = $('#ventanas-lateral')
  if (!yo?.ventanas) {
    caja.hidden = true
    return
  }
  const agentes = await api('GET', '/api/ventanas').catch(() => null)
  if (!agentes) return
  ventanasLateral = agentes.flatMap((a) => a.ventanas.map((v) => ({ agente: a.id, agenteNombre: a.nombre, pane: v.pane, nombre: v.sesion, ventana: v.ventana, programa: v.programa, carpeta: v.carpeta, de: v.de || '', orden: v.sinClaude ? (v.labcel ? 1 : 2) : 0 })))
  // Primero las que tienen a Claude abierto y luego las que se abrieron desde aquí: antes quedaban perdidas entre terminales vacías.
  ventanasLateral.sort((a, b) => a.orden - b.orden)
  caja.hidden = !ventanasLateral.length
  $('.contador', caja).textContent = ventanasLateral.length ? `(${ventanasLateral.length})` : ''
  $('#ventanas-filtro').hidden = ventanasLateral.length < 8
  filtrarVentanasLateral()
}
const VENTANAS_A_LA_VISTA = 5
let ventanasTodas = false
function filtrarVentanasLateral() {
  const f = $('#ventanas-filtro').value.trim().toLowerCase()
  const lista = ventanasLateral.filter((v) => !f || `${v.nombre} ${v.de} ${v.carpeta} ${v.agenteNombre}`.toLowerCase().includes(f))
  const caja = $('#ventanas-lista')
  const centro = $('.lateral-centro')
  const desplazado = centro.scrollTop // al refrescar, que no regrese hasta arriba
  caja.innerHTML = ''
  // Con muchas ventanas se ven unas cuantas (y la que esté abierta), para que las conversaciones no queden hasta abajo.
  const cortar = !f && !ventanasTodas && lista.length > VENTANAS_A_LA_VISTA + 1
  const visibles = cortar ? lista.filter((v, i) => i < VENTANAS_A_LA_VISTA || (vt.enChat?.agente === v.agente && vt.enChat?.pane === v.pane)) : lista
  const todas = $('#ventanas-todas')
  todas.hidden = !!f || lista.length <= VENTANAS_A_LA_VISTA + 1
  todas.textContent = ventanasTodas ? 'Ver menos' : `Ver las ${lista.length} ventanas`
  for (const v of visibles) {
    const b = document.createElement('button')
    b.type = 'button'
    b.dataset.agente = v.agente
    b.dataset.pane = v.pane
    b.title = `Hablar con la ventana ${v.nombre} (${v.agenteNombre} · ${v.carpeta}). Lo que escribas le llega como si lo tecleara su dueño.`
    b.innerHTML = `${esc(v.nombre)}<small>${v.orden ? 'sin Claude' : esc(v.programa)} · ${v.de ? `aparte de ${esc(v.de)}` : esc(v.carpeta.split('/').pop() || v.carpeta)}</small>`
    b.classList.toggle('activo', vt.enChat?.agente === v.agente && vt.enChat?.pane === v.pane)
    b.addEventListener('click', () => abrirVentanaEnChat({ agente: v.agente, pane: v.pane, titulo: `${v.agenteNombre} › ${v.nombre}:${v.ventana}` }))
    caja.append(b)
  }
  if (!lista.length) caja.innerHTML = '<small class="tenue">Ninguna ventana con ese nombre.</small>'
  centro.scrollTop = desplazado
}
$('#ventanas-todas').addEventListener('click', () => { ventanasTodas = !ventanasTodas; filtrarVentanasLateral() })
$('#ventanas-filtro').addEventListener('input', filtrarVentanasLateral)
setInterval(() => yo?.ventanas && !$('#p-chat').hidden && pintarVentanasLateral(), 30000)

// ---------- ventanas compartidas (tmux: Claude Code y agentes de otra cuenta o máquina) ----------
const vt = { agente: null, pane: null, version: 0, ciclo: 0, cola: Promise.resolve(), texto: '', temporizador: null, modo: 'chat', c: 0, p: 0, pendientes: [], mensajes: [], pregunta: null }
const vtVisible = () => !$('#p-ventanas').hidden || (!!vt.enChat && !$('#p-chat').hidden)
async function abrirVentanas() {
  const ciclo = ++vt.ciclo
  if (vt.agente === null) mostrarMapa()
  while (ciclo === vt.ciclo && !$('#p-ventanas').hidden) {
    await pintarListaVentanas().catch((e) => ($('#vt-agentes').innerHTML = `<p class="error">${esc(e.message)}</p>`))
    if (vt.verMapa && Date.now() - (vt.mapaCuando || 0) > 5000) await pintarMapa()
    await new Promise((r) => setTimeout(r, 3000))
  }
}
// ---------- consumo de las ventanas (1.22): costo equivalente en la API, solo admin/dev ----------
const usd = (n) => (n > 0 && n < 0.01 ? '<$0.01' : n >= 100 ? `$${Math.round(n).toLocaleString('es-MX')}` : `$${(n || 0).toFixed(2)}`)
const miles = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n || 0))
const diaCorto = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric' })
const NOTA_CONSUMO = 'Costo equivalente si se pagara la API de Claude por uso (precios oficiales por modelo). Con un plan de Claude no se cobra por token, pero sirve para ver qué ventanas pesan más y qué conviene pasar a ayudantes más baratos.'
async function resumenConsumoVentanas() {
  if (!esAdminRol(yo?.usuario?.rol)) return null
  if (vt.resumen && Date.now() - vt.resumen.cuando < 30000) return vt.resumen.d
  try {
    vt.resumen = { cuando: Date.now(), d: await api('GET', '/api/ventanas/consumo') }
  } catch {
    vt.resumen = { cuando: Date.now(), d: null }
  }
  return vt.resumen.d
}
function pintarResumenConsumo(d) {
  const caja = $('#vt-consumo-resumen')
  caja.hidden = !d
  if (!d) return
  caja.innerHTML = `<small class="tenue" title="${NOTA_CONSUMO}">Consumo (equivalente en API)</small>
    <div class="cifras"><span class="cifra"><small>Hoy</small><strong>${usd(d.totalHoy)}</strong></span><span class="cifra"><small>${d.dias.length} días</small><strong>${usd(d.total)}</strong></span></div>
    <button type="button" class="enlace" id="vt-consumo-todas">Ver por ventana</button>`
  $('#vt-consumo-todas').addEventListener('click', () => verConsumoTodas(d))
}
// Todas las ventanas de la que más consume a la que menos (tabla con barra de proporción).
function verConsumoTodas(d) {
  abrirPanel('Consumo por ventana')
  $('#pagina-dialogo-info').textContent = `Últimos ${d.dias.length} días`
  const max = Math.max(...d.ventanas.map((x) => x.total), 0)
  const principal = (x) => Object.entries(x.modelos).sort((p, q) => q[1] - p[1])[0]?.[0] || ''
  $('#pagina-dialogo-cuerpo').innerHTML = d.ventanas.length
    ? `<table class="tabla-consumo"><thead><tr><th>Ventana</th><th>Hoy</th><th>${d.dias.length} días</th><th>Respuestas</th><th>Modelo principal</th></tr></thead><tbody>
      ${d.ventanas.map((x) => `<tr><td>${esc(x.sesion || x.carpeta)}<small class="tenue"> · ${esc(x.agente)}</small><span class="proporcion" style="width:${max ? Math.max(2, (x.total / max) * 100) : 0}%"></span></td>
        <td>${usd(x.hoy)}</td><td><strong>${usd(x.total)}</strong></td><td>${x.mensajes.toLocaleString('es-MX')}</td><td>${esc(principal(x))}</td></tr>`).join('')}
      </tbody></table><p class="tenue">${NOTA_CONSUMO}${d.estimado ? ' Algunos modelos no están en la tabla de precios: su costo es aproximado.' : ''}</p>`
    : '<p class="tenue">Todavía no hay consumo registrado.</p>'
}
// Quién está gastando (1.55): por ventana, con lo que se disparó solo aparte.
function htmlGastando(g) {
  if (!g?.ventanas.length) return ''
  const gastan = g.ventanas.filter((v) => v.usd >= 0.01)
  const quietas = g.ventanas.filter((v) => v.abierta && v.usd < 0.01)
  const cuando = (ms) => (ms ? esc(hace(new Date(ms).toISOString())) : 'sin dato')
  return `<section class="vt-avisos vt-gastando"><h3>Quién está gastando <small class="tenue" title="${NOTA_CONSUMO}">últimas 24 horas · equivalente en API</small></h3>
    <p>${gastan.length ? `<b>${usd(g.total)}</b> en total. ${g.solo >= 0.01 ? `De eso, <b>${usd(g.solo)}</b> se gastó sin que una persona escribiera: ${g.veces} aviso${g.veces === 1 ? '' : 's'} o tareas automáticas despertaron a Claude.` : 'Todo lo pidió una persona.'}` : 'Ninguna ventana ha gastado.'}</p>
    ${gastan.length ? `<ul>${gastan.map((v) => `<li class="${v.sola ? 'sola' : ''}"><div class="vt-gasta-nombre">${v.abierta ? `<button type="button" class="enlace" data-gasta="${v.agenteId}:${esc(v.pane)}">${esc(v.sesion)}</button>` : `<b>${esc(v.sesion || 'Sin ventana')}</b> <span class="tenue">ya cerrada</span>`}${v.sola ? ' <span class="etiqueta">Gastando sola</span>' : ''}</div>
      <div class="vt-gasta-barra" aria-hidden="true"><i style="width:${(((v.usd - v.solo) / gastan[0].usd) * 100).toFixed(1)}%"></i><i class="solo" style="width:${((v.solo / gastan[0].usd) * 100).toFixed(1)}%"></i></div>
      <div class="tenue"><b>${usd(v.usd)}</b>${v.solo >= 0.01 ? ` · ${usd(v.solo)} sola (${v.veces} ${v.veces === 1 ? 'vez' : 'veces'})` : ''} · última respuesta ${cuando(v.ult)} · le escribieron ${cuando(v.persona)}</div></li>`).join('')}</ul>
    <p class="tenue vt-gasta-clave"><i></i> Lo pidió una persona <i class="solo"></i> Se disparó solo</p>` : ''}
    ${quietas.length ? `<p class="tenue">Abiertas sin gastar: ${quietas.map((v) => esc(v.sesion)).join(', ')}. Una ventana quieta no gasta saldo.</p>` : ''}</section>`
}
// Detalle de una ventana: cifras, una barra por día y la tabla con los tokens.
async function vtLeerConsumo(agente, pane) {
  if (vt.consumo && Date.now() - vt.consumo.cuando < 30000) return
  vt.consumo = { cuando: Date.now() }
  const caja = $('#vt-consumo')
  let d
  try {
    d = await api('GET', `/api/ventanas/${agente}/${encodeURIComponent(pane)}/consumo`)
  } catch (e) {
    caja.innerHTML = `<p class="error">${esc(e.message)}</p>`
    return
  }
  if (vt.agente !== agente || vt.pane !== pane || vt.modo !== 'consumo') return
  const max = Math.max(...d.dias.map((x) => x.usd), 0)
  const mayor = d.dias.reduce((m, x) => (x.usd > m.usd ? x : m), d.dias[0])
  const modelos = Object.entries(d.modelos).sort((p, q) => q[1] - p[1])
  caja.innerHTML = `
    <div class="cifras-grandes">
      <span class="cifra"><small>Hoy</small><strong>${usd(d.hoy.usd)}</strong></span>
      <span class="cifra"><small>Últimos ${d.dias.length} días</small><strong>${usd(d.total)}</strong></span>
      <span class="cifra"><small>Respuestas hoy</small><strong>${d.hoy.mensajes.toLocaleString('es-MX')}</strong></span>
    </div>
    <div><strong>Costo por día</strong>
      <div class="barras" role="img" aria-label="Costo por día de esta ventana">${d.dias.map((x) => `<div class="barra" title="${diaCorto(x.dia)}: ${usd(x.usd)} · ${x.mensajes} respuestas">
        ${x.usd > 0 && (x === mayor || x.dia === d.hoy.dia) ? `<b style="bottom:${max ? (x.usd / max) * 100 : 0}%">${usd(x.usd)}</b>` : ''}<span style="height:${max ? (x.usd / max) * 100 : 0}%"></span></div>`).join('')}</div>
      <div class="dias-barras">${d.dias.map((x) => { const [sem, num] = diaCorto(x.dia).split(' '); return `<span>${sem}<br>${num}</span>` }).join('')}</div></div>
    <div class="tabla-ancha"><table class="tabla-consumo"><thead><tr><th>Día</th><th>Costo</th><th>Entrada</th><th>Caché leída</th><th>Caché escrita</th><th>Salida</th><th>Respuestas</th></tr></thead><tbody>
      ${[...d.dias].reverse().map((x) => `<tr><td>${diaCorto(x.dia)}</td><td><strong>${usd(x.usd)}</strong></td><td>${miles(x.entrada)}</td><td>${miles(x.cache_lee)}</td><td>${miles(x.cache_5m + x.cache_1h)}</td><td>${miles(x.salida)}</td><td>${x.mensajes}</td></tr>`).join('')}
    </tbody></table></div>
    ${modelos.length ? `<div><strong>Por modelo</strong> <span class="tenue">${modelos.map(([m, c]) => `${esc(m)}: ${usd(c)}`).join(' · ')}</span></div>` : ''}
    <p class="tenue">${NOTA_CONSUMO} La caché leída es lo que se reutiliza de la conversación (cuesta una fracción); entre más larga la conversación, más se lee en cada respuesta: el relevo de «Memoria» la mantiene corta.${d.estimado ? ' Algún modelo no está en la tabla de precios: su costo es aproximado.' : ''}</p>`
}

async function pintarListaVentanas() {
  const agentes = await api('GET', '/api/ventanas')
  const admin = esAdminRol(yo?.usuario?.rol)
  const resumen = await resumenConsumoVentanas()
  pintarResumenConsumo(resumen)
  const gastoDe = (a, v) => resumen?.ventanas.find((x) => x.agente === a.nombre && x.carpeta === v.carpeta)
  const caja = $('#vt-agentes')
  if (!agentes.length) {
    caja.innerHTML = admin
      ? '<p class="tenue">No hay ventanas compartidas conectadas. En el servidor: <code>sudo node src/cli.js ventanas --cuenta … --usuario …</code> (ver docs/VPS.md).</p>'
      : '<p class="tenue">No tienes ventanas abiertas ahorita (o su equipo no está conectado). Pídeselo a un administrador.</p>'
    return
  }
  caja.innerHTML = agentes
    .map(
      (a) => `<div class="vt-agente"><strong>${esc(a.nombre)}</strong>${a.aviso ? `<p class="error">${esc(a.aviso)}</p>` : ''}
        <small class="tenue">${a.ventanas.length ? `${a.ventanas.length} ventana${a.ventanas.length === 1 ? '' : 's'}${(() => { const g = a.ventanas.reduce((n, v) => n + (gastoDe(a, v)?.hoy || 0), 0); return g > 0 ? ` · hoy ${usd(g)}` : '' })()}` : 'Sin ventanas de tmux abiertas.'}</small>
        <details ${admin ? '' : 'hidden'}><summary class="tenue">Nueva ventana con Claude Code</summary>
          <form class="vt-nueva" data-vt-agente="${a.id}"><input name="nombre" placeholder="Nombre (p. ej. brayan-gestorpro)" required maxlength="40"><input name="carpeta" placeholder="Carpeta (p. ej. ~/proyectos/gestorpro)"><button>Abrir</button></form>
        </details></div>`,
    )
    .join('')
  $$('.vt-nueva', caja).forEach((form) =>
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault()
      const d = new FormData(form)
      try {
        await api('POST', `/api/ventanas/${form.dataset.vtAgente}/nueva`, { nombre: d.get('nombre'), carpeta: d.get('carpeta') })
        form.reset()
        $('#vt-estado').textContent = 'Abriendo la ventana… aparece en la lista en unos segundos.'
      } catch (e) {
        alert(e.message)
      }
    }),
  )
}
$('#vt-accesos-admin').addEventListener('toggle', (ev) => ev.target.open && pintarAccesosVentanas().catch((e) => ($('#vt-accesos').innerHTML = `<p class="error">${esc(e.message)}</p>`)))
async function pintarAccesosVentanas() {
  const caja = $('#vt-accesos')
  const { usuarios, agentes, accesos } = await api('GET', '/api/admin/ventanas-accesos')
  const sesiones = agentes.flatMap((a) => [...new Map(a.ventanas.map((v) => [v.sesion, { agente: a, sesion: v.sesion }])).values()])
  if (!sesiones.length) {
    caja.innerHTML = '<p class="tenue">No hay sesiones conectadas para administrar.</p>'
    return
  }
  const llave = (id, agente, sesion) => String(id) + ':' + String(agente) + ':' + sesion
  const filasAcceso = new Map(accesos.map((p) => [llave(p.usuario_id, p.agente_id, p.sesion), !!p.permitido]))
  const conReglas = new Set(accesos.map((p) => p.usuario_id))
  let html = '<div class="tabla-scroll"><table><thead><tr><th>Persona</th>'
  html += sesiones.map(({ agente, sesion }) => '<th>' + esc(agente.nombre) + '<br><small>' + esc(sesion) + '</small></th>').join('')
  html += '</tr></thead><tbody>'
  html += usuarios.map((u) => {
    let celdas = sesiones.map(({ agente, sesion }) => {
      const k = llave(u.id, agente.id, sesion)
      const permitido = filasAcceso.has(k) ? filasAcceso.get(k) : !conReglas.has(u.id) && esAdminRol(u.rol)
      return '<td><label class="vt-acceso"><input type="checkbox" data-vta-usuario="' + u.id + '" data-vta-agente="' + agente.id +
        '" data-vta-sesion="' + esc(sesion) + '" ' + (permitido ? 'checked' : '') + ' aria-label="' +
        (permitido ? 'Permitir' : 'Denegar') + ' ' + esc(agente.nombre) + ' ' + esc(sesion) + ' a ' + esc(u.nombre) + '"></label></td>'
    }).join('')
    return '<tr><th>' + esc(u.nombre) + '<br><small>' + esc(u.usuario) + ' · ' + esc(u.rol) + '</small></th>' + celdas + '</tr>'
  }).join('')
  caja.innerHTML = html + '</tbody></table></div>'
  $$('[data-vta-usuario]', caja).forEach((input) => input.addEventListener('change', async () => {
    input.disabled = true
    try {
      await api('POST', '/api/admin/ventanas-accesos', {
        usuarioId: Number(input.dataset.vtaUsuario), agenteId: Number(input.dataset.vtaAgente),
        sesion: input.dataset.vtaSesion, permitido: input.checked,
      })
      await pintarAccesosVentanas()
    } catch (e) {
      input.checked = !input.checked
      alert(e.message)
    } finally {
      input.disabled = false
    }
  }))
}

async function elegirVentana(agente, pane, titulo) {
  if (vt.agente !== agente || vt.pane !== pane) { vtNueva.cerrar(); vt.ocupada = false; $('#vt-cerrar-boton').hidden = true }
  const ronda = (vt.ronda = (vt.ronda || 0) + 1) // una sola vuelta de lectura a la vez (aunque se elija la misma otra vez)
  vt.resaltar = null
  vt.verMapa = false
  vt.pedidos = null
  vtPedidos.otraVentana()
  $('.vt-vista').hidden = false
  $('#vt-mapa').hidden = true
  $('#vt-ver-mapa').classList.remove('activa')
  Object.assign(vt, { agente, pane, version: 0, c: 0, p: 0, pendientes: [], mensajes: [], mas: false, trayendo: false, conAnteriores: false, cargandoAnteriores: false, pregunta: null, sinClaude: false, memoria: null, pagina: null, tablero: null, consumo: null })
  $('#vt-pendientes').dataset.clave = ''
  $('#vt-pagina-marco').src = 'about:blank'
  $$('.vt-ventana').forEach((b) => b.classList.toggle('activa', Number(b.dataset.vtAgente) === agente && b.dataset.vtPane === pane))
  $('#vt-nombre').textContent = titulo
  vt.sesion = / › ([^:]+)/.exec(titulo || '')?.[1] || ''
  $('#vt-pantalla').innerHTML = '<span style="opacity:.6">Conectando…</span>'
  $('#vt-chat').innerHTML = '<p class="tenue">Cargando la conversación…</p>'
  $('#vt-aviso').hidden = true
  if (vt.modo === 'pantalla') vtEnfocar()
  else $('#vt-texto').focus()
  while (vt.ronda === ronda && vt.agente === agente && vt.pane && vtVisible()) {
    pane = vt.pane // vtSeguir lo cambia si la ventana se volvió a abrir
    if (vt.modo === 'chat') await vtLeerChat(agente, pane)
    else if (vt.modo === 'pedidos') await vtPedidos.leer(agente, pane)
    else if (vt.modo === 'memoria') await vtLeerMemoria(agente, pane)
    else if (vt.modo === 'pagina') await vtLeerPagina(agente, pane)
    else if (vt.modo === 'pendientes') await vtLeerPendientes(agente, pane)
    else if (vt.modo === 'consumo') await vtLeerConsumo(agente, pane)
    else await vtLeerPantalla(agente, pane)
    await new Promise((ok) => setTimeout(ok, 350))
  }
}
// La misma ventana, cerrada y vuelta a abrir, tiene otro número: se busca por su nombre y se sigue ahí (1.54.4).
async function vtSeguir() {
  const { agente, pane, sesion, ronda } = vt
  if (agente === null || !sesion) return false
  const a = (await api('GET', '/api/ventanas').catch(() => [])).find((x) => x.id === agente)
  const l = (a?.ventanas || []).filter((v) => v.sesion === sesion)
  if (l.length !== 1 || l[0].pane === pane || vt.ronda !== ronda || vt.pane !== pane) return false
  Object.assign(vt, { pane: l[0].pane, version: 0, c: 0, p: 0 })
  $('#vt-nombre').textContent = `${a.nombre} › ${sesion}:${l[0].ventana}`
  $('#vt-estado').textContent = ''
  pintarVentanasLateral()
  return true
}
// ---------- mapa de ventanas (1.25) ----------
// Una tarjeta por ventana: de qué se encarga, cómo va, qué decisiones espera, pendientes, código y gasto.
const ESTADO_VT = { trabajando: 'Trabajando', esperando: 'Esperando una decisión', parada: 'Sin movimiento' }
function mostrarMapa() {
  vt.verMapa = true
  vt.agente = null
  vt.pane = null
  $('.vt-vista').hidden = true
  $('#vt-mapa').hidden = false
  $('#vt-ver-mapa').classList.add('activa')
  $$('.vt-ventana').forEach((b) => b.classList.remove('activa'))
  vt.mapaCuando = 0
  pintarMapa()
}
function abrirDesdeMapa(t, texto = '') {
  irAVentanaEnChat({ agenteId: t.agenteId, pane: t.pane, titulo: `${t.agente} › ${t.sesion}:${t.ventana}` }, texto)
}
const FILTROS_MAPA = { todas: 'Todas', trabajando: 'Trabajando', esperando: 'Esperan decisión', mias: 'Donde estoy yo', choques: 'Con aviso' }
// ¿Esta persona aparece en la ventana? (escribió en la última hora o tiene pendientes ahí)
const esMiaTarjeta = (t) => (t.personas || []).some((p) => esMio(p.quien)) || (t.pendientes.lista || []).some((p) => esMio(p.quien))
const quienTexto = (p) => (p.via === 'terminal' ? `${p.quien} (terminal)` : p.via === 'solicitud' ? `${p.quien} (solicitud)` : p.quien)
async function pintarMapa() {
  const caja = $('#vt-mapa-cuerpo')
  if (caja.contains(document.activeElement) && document.activeElement.matches('input, textarea')) return
  vt.mapaCuando = Date.now()
  let d
  try {
    d = await api('GET', '/api/ventanas/mapa')
  } catch (e) {
    caja.innerHTML = `<p class="error">${esc(e.message)}</p>`
    return
  }
  if (!vt.verMapa) return
  $('#vt-mapa-info').textContent = d.total
    ? `${d.total} ventana${d.total === 1 ? '' : 's'}${d.sinFicha ? ` · ${d.sinFicha} sin ficha todavía (se escribe sola cuando su conversación avanza)` : ''}`
    : ''
  const todas = d.areas.flatMap((a) => a.ventanas)
  const clave = JSON.stringify(d) + (vt.mapaFiltro || '')
  if (caja.dataset.clave === clave) return
  caja.dataset.clave = clave
  const codigo = (r) => {
    if (!r) return ''
    const ult = r.commits?.[0]
    return `<span>Código: rama <b>${esc(r.rama || '?')}</b>${r.totalCambios ? ` · ${r.totalCambios} archivo${r.totalCambios === 1 ? '' : 's'} sin commit` : ' · todo guardado'}${r.adelante ? ` · ${r.adelante} sin subir` : ''}${ult ? ` · último: «${esc(ult.mensaje)}» (${esc(ult.autor)}, ${esc(hace(ult.fecha))})` : ''}</span>`
  }
  const detalleCodigo = (r) =>
    r && (r.cambios?.length || r.commits?.length)
      ? `<details class="vt-codigo"><summary>Ver cambios y commits</summary>
          ${r.remoto ? `<p class="tenue">Repositorio: ${esc(r.remoto)}</p>` : ''}
          ${r.cambios?.length ? `<p><b>Sin commit:</b></p><ul>${r.cambios.map((c) => `<li><code>${esc(c.estado)}</code> ${esc(c.archivo)}</li>`).join('')}${r.totalCambios > r.cambios.length ? `<li class="tenue">…y ${r.totalCambios - r.cambios.length} más</li>` : ''}</ul>` : ''}
          ${r.commits?.length ? `<p><b>Últimos commits:</b></p><ul>${r.commits.map((c) => `<li><code>${esc(c.hash)}</code> ${esc(c.mensaje)} <span class="tenue">· ${esc(c.autor)}, ${esc(hace(c.fecha))}</span></li>`).join('')}</ul>` : ''}
        </details>`
      : ''
  const tarjeta = (t) => `<article class="vt-tarjeta ${t.estado}">
      <header class="fila"><button type="button" class="enlace vt-tarjeta-nombre" data-abrir="${todas.indexOf(t)}">${esc(t.sesion)}</button>
        <span class="etiqueta">${ESTADO_VT[t.estado]}${t.actividad && t.estado !== 'trabajando' ? ` · ${esc(hace(new Date(t.actividad).toISOString()))}` : ''}</span></header>
      ${t.compartida
        ? `<p class="tenue">Comparte la carpeta con <button type="button" class="enlace" data-ir-ventana="${esc(t.compartida)}">${esc(t.compartida)}</button>: su resumen y pendientes están en esa tarjeta.</p>`
        : `<strong class="vt-tarjeta-proyecto">${esc(t.proyecto || 'Sin ficha todavía')}</strong>
      ${t.resumen ? `<p>${esc(t.resumen)}</p>` : '<p class="tenue">La ficha se escribe sola la próxima vez que avance su conversación.</p>'}`}
      ${t.esperando.length ? `<p class="vt-tarjeta-espera">Espera a ${t.esperando.map((x) => `<b>${esc(x.quien || 'alguien')}</b>`).join(', ')}</p>` : ''}
      ${t.persona ? `<p class="vt-tarjeta-quien"><span class="tenue">Último mensaje:</span> <b>${esc(quienTexto(t.persona))}</b> <span class="tenue">· ${esc(hace(new Date(t.persona.cuando).toISOString()))}</span><br><span class="vt-tarjeta-cita">«${esc(t.persona.texto)}»</span></p>` : ''}
      ${(t.personas || []).length > 1 ? `<p class="tenue vt-tarjeta-varios">En la última hora: ${t.personas.map((p) => esc(quienTexto(p))).join(', ')}</p>` : ''}
      ${!t.compartida && t.pendientes.lista?.length ? `<ul class="vt-tarjeta-pend">${t.pendientes.lista.map((p, j) => `<li class="${p.estado}"><span>${esc(p.texto)}${p.quien ? ` <small class="tenue">· ${esc(p.quien)}</small>` : ''}</span><button type="button" class="enlace" data-ir-pend="${todas.indexOf(t)}:${j}" title="Abrir esta ventana en el Chat para resolverlo">Ir</button></li>`).join('')}</ul>` : ''}
      <div class="vt-tarjeta-datos tenue">
        ${t.compartida ? '' : `<span>Pendientes: ${t.pendientes.abiertos}${t.pendientes.enCurso ? ` (${t.pendientes.enCurso} en curso)` : ''}${t.pendientes.quienes.length ? ` · ${t.pendientes.quienes.map(esc).join(', ')}` : ''}</span>`}
        ${t.compartida ? '' : codigo(t.repo)}
        ${t.gasto24 !== null && t.gasto24 !== undefined ? `<span>Gasto en 24 horas: ${usd(t.gasto24)}</span>` : t.gastoHoy > 0 ? `<span>Gasto hoy: ${usd(t.gastoHoy)}</span>` : ''}
        <span class="vt-tarjeta-carpeta">${esc(t.carpeta)}</span>
      </div>
      ${t.compartida ? '' : detalleCodigo(t.repo)}
      <div class="fila vt-tarjeta-acciones"><button type="button" data-abrir="${todas.indexOf(t)}">Abrir en el Chat</button></div>
    </article>`
  const decision = (x, i) => `<li class="vt-decision" data-d="${i}">
      <div><button type="button" class="enlace" data-abrir-d="${i}" title="Abrir esa ventana en el Chat, en esta pregunta">${esc(x.sesion)}</button> espera a <b>${esc(x.quien || 'alguien')}</b>: ${esc(x.pregunta)}
        <button type="button" class="enlace vt-decision-ir" data-abrir-d="${i}">Ir al chat</button></div>
      ${x.opciones.length ? `<div class="fila vt-decision-opciones">${x.opciones.map((o, j) => `<button type="button" data-opcion="${j}">${esc(o.letra)}) ${esc(o.texto)}</button>`).join('')}</div>` : ''}
      <div class="fila vt-decision-libre"><input data-libre placeholder="${x.opciones.length ? 'O escribe otra respuesta…' : 'Tu respuesta…'}" maxlength="2000"><button type="button" data-responder>Mandar</button></div>
    </li>`
  const filtro = vt.mapaFiltro || 'todas'
  const conAviso = new Set((d.avisos || []).flatMap((a) => a.sesiones))
  const pasa = (t) => filtro === 'todas' || (filtro === 'mias' ? esMiaTarjeta(t) : filtro === 'choques' ? conAviso.has(t.sesion) : t.estado === filtro)
  const ahora = todas.filter((t) => t.reciente && pasa(t)).sort((a, b) => (b.actividad || 0) - (a.actividad || 0))
  const areas = d.areas.map((a) => ({ ...a, ventanas: a.ventanas.filter((t) => pasa(t) && !t.reciente) })).filter((a) => a.ventanas.length)
  const equipo = d.equipo || []
  const cerradas = d.cerradas || []
  caja.innerHTML = `
    ${cerradas.length ? `<section class="vt-avisos vt-cerradas"><h3>Se cerraron cuando se reinició el servidor</h3>
      <p class="tenue">Su conversación sigue guardada: al abrirlas continúan donde iban y no se les manda nada.</p>
      <ul>${cerradas.map((c, i) => `<li><b>${esc(c.sesion)}</b> <span class="tenue">${esc(c.carpeta)}${c.cuando ? ` · ${esc(hace(new Date(c.cuando).toISOString()))}` : ''}</span>
        ${c.abriendo || c.sola ? '<span class="tenue">Abriendo…</span>' : `<button type="button" data-reabrir="${i}">Abrir</button><button type="button" class="enlace" data-olvidar="${i}">Quitar</button>`}</li>`).join('')}</ul>
      ${cerradas.filter((c) => !c.abriendo && !c.sola).length > 1 ? '<button type="button" class="primario" data-reabrir-todas>Abrir todas</button>' : ''}</section>` : ''}
    ${(d.avisos || []).length ? `<section class="vt-avisos"><h3>Para no pisarse</h3><ul>${d.avisos.map((a) => `<li>${esc(a.texto)}</li>`).join('')}</ul></section>` : ''}
    <section class="vt-equipo"><h3>Quién trabaja en qué <small class="tenue">última hora</small></h3>
      ${equipo.length
        ? `<ul>${equipo.map((p) => `<li><b>${esc(p.via === 'terminal' ? `${p.quien} (terminal)` : p.quien)}</b> <span class="tenue">· ${esc(hace(new Date(p.cuando).toISOString()))}</span> — ${p.ventanas.map((v) => `<button type="button" class="enlace" data-ir-ventana="${esc(v.sesion)}">${esc(v.sesion)}</button>${v.proyecto ? ` <span class="tenue">(${esc(v.proyecto)})</span>` : ''}`).join(', ')}</li>`).join('')}</ul>`
        : '<p class="tenue">Nadie ha escrito en las ventanas en la última hora.</p>'}
    </section>
    ${htmlGastando(d.gasto)}
    <div class="fila vt-filtros">${Object.entries(FILTROS_MAPA).map(([k, n]) => `<button type="button" data-filtro="${k}" class="${k === filtro ? 'activa' : ''}">${n}</button>`).join('')}</div>
    ${ahora.length ? `<section class="vt-area vt-ahora"><h3>Trabajando ahora <small class="tenue">${ahora.length} · se movieron en la última hora</small></h3><div class="vt-tarjetas">${ahora.map(tarjeta).join('')}</div></section>` : ''}
    ${d.decisiones.length ? `<section class="vt-decisiones"><h3>Decisiones que esperan (${d.decisiones.length})</h3><ul>${d.decisiones.map(decision).join('')}</ul>
      <p class="tenue">Tu respuesta se escribe en esa ventana (como si la teclearas tú) y queda en la bitácora con tu nombre.</p></section>` : ''}
    ${areas.length || ahora.length
      ? areas.map((a) => `<section class="vt-area"><h3>${esc(a.area || 'Sin área todavía')} <small class="tenue">${a.ventanas.length}</small></h3><div class="vt-tarjetas">${a.ventanas.map(tarjeta).join('')}</div></section>`).join('')
      : `<p class="tenue">${d.areas.length ? 'Ninguna ventana con ese filtro.' : 'No hay ventanas conectadas que puedas ver.'}</p>`}`
  caja.querySelectorAll('[data-gasta]').forEach((b) => b.addEventListener('click', () => { const t = todas.find((x) => `${x.agenteId}:${x.pane}` === b.dataset.gasta); if (t) abrirDesdeMapa(t) }))
  caja.querySelectorAll('[data-abrir]').forEach((b) => b.addEventListener('click', () => abrirDesdeMapa(todas[Number(b.dataset.abrir)])))
  const conCerradas = async (l, olvidar = false) => {
    try {
      for (const id of new Set(l.map((c) => c.agenteId))) await api('POST', `/api/ventanas/${id}/reabrir`, { sesiones: l.filter((c) => c.agenteId === id).map((c) => c.sesion), olvidar })
    } catch (e) {
      alert(e.message)
    }
    caja.dataset.clave = ''
    pintarMapa()
  }
  caja.querySelectorAll('[data-reabrir]').forEach((b) => b.addEventListener('click', () => conCerradas([cerradas[b.dataset.reabrir]])))
  caja.querySelectorAll('[data-olvidar]').forEach((b) => b.addEventListener('click', () => conCerradas([cerradas[b.dataset.olvidar]], true)))
  caja.querySelector('[data-reabrir-todas]')?.addEventListener('click', () => conCerradas(cerradas.filter((c) => !c.abriendo && !c.sola)))
  caja.querySelectorAll('[data-ir-pend]').forEach((b) =>
    b.addEventListener('click', () => {
      const [i, j] = b.dataset.irPend.split(':').map(Number)
      abrirDesdeMapa(todas[i], textoPendiente(todas[i].pendientes.lista[j].texto))
    }),
  )
  caja.querySelectorAll('[data-ir-ventana]').forEach((b) =>
    b.addEventListener('click', () => {
      const t = todas.find((x) => x.sesion === b.dataset.irVentana)
      if (t) abrirDesdeMapa(t)
    }),
  )
  caja.querySelectorAll('[data-filtro]').forEach((b) =>
    b.addEventListener('click', () => {
      vt.mapaFiltro = b.dataset.filtro
      caja.dataset.clave = ''
      pintarMapa()
    }),
  )
  caja.querySelectorAll('.vt-decision').forEach((li) => {
    const x = d.decisiones[Number(li.dataset.d)]
    const t = todas.find((y) => y.agenteId === x.agenteId && y.pane === x.pane)
    li.querySelectorAll('[data-abrir-d]').forEach((b) =>
      b.addEventListener('click', () =>
        irAVentanaEnChat({ agenteId: x.agenteId, pane: x.pane, titulo: `${t?.agente || ''} › ${x.sesion}:${t?.ventana || ''}` }, `Sobre «${x.pregunta}»: `, x.pregunta),
      ),
    )
    $('[data-libre]', li).addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') $('[data-responder]', li).click()
    })
    const mandar = async (letra, texto) => {
      if (!texto.trim()) return
      if (!confirm(`¿Mandar a «${x.sesion}» esta respuesta?\n\n${letra ? `${letra}) ` : ''}${texto}`)) return
      try {
        await api('POST', `/api/ventanas/${x.agenteId}/${encodeURIComponent(x.pane)}/decision`, { pregunta: x.pregunta, letra, texto })
        caja.dataset.clave = ''
        vt.mapaCuando = 0
        pintarMapa()
      } catch (e) {
        alert(e.message)
      }
    }
    li.querySelectorAll('[data-opcion]').forEach((b) => b.addEventListener('click', () => {
      const o = x.opciones[Number(b.dataset.opcion)]
      mandar(o.letra, o.texto)
    }))
    $('[data-responder]', li)?.addEventListener('click', () => mandar('', $('[data-libre]', li).value))
  })
}
$('#vt-ver-mapa').addEventListener('click', mostrarMapa)
$('#vt-mapa-preguntar').addEventListener('submit', async (ev) => {
  ev.preventDefault()
  const f = ev.target
  const pregunta = f.pregunta.value.trim()
  if (!pregunta) return
  const caja = $('#vt-mapa-respuesta')
  caja.hidden = false
  caja.innerHTML = '<p class="tenue">Revisando el mapa…</p>'
  f.querySelector('button').disabled = true
  try {
    const r = await api('POST', '/api/ventanas/mapa/preguntar', { pregunta })
    caja.innerHTML = `<p class="tenue">${esc(pregunta)}</p><div>${esc(r.texto).replace(/\n/g, '<br>')}</div>`
  } catch (e) {
    caja.innerHTML = `<p class="error">${esc(e.message)}</p>`
  } finally {
    f.querySelector('button').disabled = false
  }
})

async function vtLeerPantalla(agente, pane) {
  const pre = $('#vt-pantalla')
  {
    try {
      const r = await fetch(`/api/ventanas/${agente}/${encodeURIComponent(pane)}?desde=${vt.version}`, { credentials: 'same-origin' })
      if (r.status === 200) {
        const d = await r.json()
        if (vt.agente !== agente || vt.pane !== pane || vt.modo !== 'pantalla') return
        $('#vt-estado').textContent = ''
        if (d.texto !== undefined) {
          const abajo = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 40
          pre.innerHTML = ansiAHtml(d.texto)
          vt.version = d.version
          if (abajo) pre.scrollTop = pre.scrollHeight
        }
      } else if (r.status !== 204) {
        if (r.status === 404 && (await vtSeguir())) return
        $('#vt-estado').textContent = ((await r.json().catch(() => ({}))).error) || `Error ${r.status}`
        await new Promise((ok) => setTimeout(ok, 2000))
      }
    } catch {
      $('#vt-estado').textContent = 'Sin conexión con el servidor…'
    }
  }
}

// ---------- memoria del proyecto y relevo (1.19) ----------
const NOMBRES_NOTAS = { contexto: 'Contexto', decisiones: 'Decisiones', pendientes: 'Pendientes', reglas: 'Reglas' }
const FASES_RELEVO = { guardando: 'guardando sus notas…', limpiando: 'empezando conversación nueva…' }
async function vtLeerMemoria(agente, pane) {
  if (vt.memoria && Date.now() - vt.memoria.cuando < 3000) return
  let d
  try {
    d = await api('GET', `/api/ventanas/${agente}/${encodeURIComponent(pane)}/memoria`)
  } catch (e) {
    $('#vt-memoria').innerHTML = `<p class="error">${esc(e.message)}</p>`
    vt.memoria = { cuando: Date.now(), clave: '' }
    return
  }
  if (vt.agente !== agente || vt.pane !== pane || vt.modo !== 'memoria') return
  const clave = JSON.stringify(d)
  if (vt.memoria?.clave === clave) return void (vt.memoria.cuando = Date.now())
  // No repintar mientras la persona usa un control (se cerraría la lista que está eligiendo).
  if ($('#vt-memoria').contains(document.activeElement) && document.activeElement.matches('select, input')) return
  vt.memoria = { cuando: Date.now(), clave }
  const admin = esAdminRol(yo?.usuario?.rol)
  const k = (n) => `${Math.round(n / 1000)}k`
  const pct = Math.min(100, Math.round(((d.contexto || 0) / (d.umbral || 100000)) * 100))
  const abiertas = new Set($$('#vt-memoria details[open]').map((x) => x.dataset.nota))
  $('#vt-memoria').innerHTML = `
    <div><strong>Conversación de esta ventana:</strong> ${d.contexto ? `~${k(d.contexto)} tokens` : 'no se sabe todavía'}
      ${d.relevo ? ` · <strong>Relevo: ${esc(FASES_RELEVO[d.relevo] || d.relevo)}</strong>` : ''}
      <div class="vt-medidor" title="Qué tan cerca está del relevo"><span style="width:${pct}%"></span></div>
      <small class="tenue">Entre más larga la conversación, más lenta, más cara y más se confunde. El relevo guarda lo importante en las notas, la limpia y sigue.</small></div>
    ${admin ? `<div class="fila">
        <label class="chequeo"><input type="checkbox" id="vt-relevo-activo" ${d.relevoActivo ? 'checked' : ''}> Relevo automático al llegar a</label>
        <select id="vt-relevo-umbral">${[60000, 100000, 150000].map((n) => `<option value="${n}" ${n === d.umbral ? 'selected' : ''}>${k(n)} tokens</option>`).join('')}</select>
        <button type="button" id="vt-relevo-ya" ${d.relevo ? 'disabled' : ''}>Relevar ahora</button>
        ${d.activa ? '' : '<button type="button" id="vt-memoria-crear" class="primario">Crear memoria</button>'}
      </div>` : ''}
    ${d.notas && d.activa !== false
      ? Object.entries(NOMBRES_NOTAS).map(([n, t]) => `<details data-nota="${n}" ${abiertas.has(n) || (!abiertas.size && n === 'pendientes') ? 'open' : ''}><summary>${t}</summary>${md(d.notas[n] || '(vacía)')}</details>`).join('') + `<small class="tenue">Notas de ${esc(d.carpeta)}/.labcel/memoria · actualizadas ${esc(d.actualizado || '')}</small>`
      : `<p class="tenue">${d.activa ? 'Leyendo las notas…' : 'Esta ventana todavía no tiene memoria. Con «Crear memoria» se hacen 4 notas en su carpeta (.labcel/memoria) que Claude Code lee al empezar cada conversación.'}</p>`}`
  const relevo = (cuerpo) =>
    api('POST', `/api/ventanas/${agente}/${encodeURIComponent(pane)}/relevo`, cuerpo)
      .then(() => (vt.memoria = null))
      .catch((e) => alert(e.message))
  $('#vt-relevo-activo')?.addEventListener('change', (ev) => relevo({ activo: ev.target.checked, umbral: Number($('#vt-relevo-umbral').value) }))
  $('#vt-relevo-umbral')?.addEventListener('change', (ev) => relevo({ umbral: Number(ev.target.value) }))
  $('#vt-relevo-ya')?.addEventListener('click', () => {
    if (confirm('¿Relevar ahora? Le pediré a esta ventana que guarde sus notas, luego limpiaré su conversación (/clear) y la haré seguir con lo que estaba en curso. Solo pasa cuando la ventana esté libre.')) relevo({ ahora: true })
  })
  $('#vt-memoria-crear')?.addEventListener('click', () =>
    api('POST', `/api/ventanas/${agente}/${encodeURIComponent(pane)}/memoria`, {})
      .then(() => (vt.memoria = null))
      .catch((e) => alert(e.message)),
  )
}

// ---------- página de la ventana (1.20) ----------
// La arma Claude Code en su carpeta (.labcel/pagina/index.html) y el equipo la consulta aquí sin preguntarle: no gasta.
// Va en un iframe aislado por la cabecera CSP «sandbox» del servidor (origen propio): no puede leer ni tocar LabCel.
// Sin el atributo sandbox en el iframe: algunos navegadores con bloqueadores no cargan esos marcos.
const hace = (fecha) => {
  if (!fecha) return ''
  const min = Math.round((Date.now() - new Date(fecha.includes('T') ? fecha : fecha.replace(' ', 'T') + 'Z')) / 60000)
  if (!Number.isFinite(min)) return ''
  return min < 1 ? 'hace un momento' : min < 60 ? `hace ${min} min` : min < 1440 ? `hace ${Math.round(min / 60)} h` : `hace ${Math.round(min / 1440)} días`
}
async function vtLeerPagina(agente, pane) {
  if (vt.pagina && Date.now() - vt.pagina.cuando < 5000) return
  const base = `/api/ventanas/${agente}/${encodeURIComponent(pane)}/pagina`
  let d
  try {
    d = await api('GET', base)
  } catch (e) {
    $('#vt-pagina-barra').innerHTML = `<p class="error">${esc(e.message)}</p>`
    vt.pagina = { cuando: Date.now(), clave: '' }
    return
  }
  if (vt.agente !== agente || vt.pane !== pane || vt.modo !== 'pagina') return
  const clave = JSON.stringify(d)
  if (vt.pagina?.clave === clave) return void (vt.pagina.cuando = Date.now())
  if ($('#vt-pagina-barra').contains(document.activeElement) && document.activeElement.matches('input')) return
  const recargar = vt.pagina?.actualizado !== d.actualizado || !vt.pagina
  vt.pagina = { cuando: Date.now(), clave, actualizado: d.actualizado }
  const admin = esAdminRol(yo?.usuario?.rol)
  $('#vt-pagina-barra').innerHTML = `
    <span>${d.tiene ? `Actualizada ${esc(hace(d.actualizado))}` : d.error ? `<span class="error">${esc(d.error)}</span>` : '<span class="tenue">Esta ventana todavía no tiene página.</span>'}</span>
    ${d.url ? `<a href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">Abrir su página web</a>` : ''}
    ${admin ? `<button type="button" id="vt-pagina-pedir" title="Le escribe a la ventana que arme o ponga al día su página (gasta una vez; luego todos la consultan gratis)">${d.tiene ? 'Pedir que la actualice' : 'Pedir que la arme'}</button>
      <input type="url" id="vt-pagina-url" placeholder="¿Ya tiene página web? Pega su dirección (https://…)" value="${esc(d.url || '')}">
      <button type="button" id="vt-pagina-guardar">Guardar dirección</button>` : ''}`
  if (recargar) $('#vt-pagina-marco').src = d.tiene || d.error ? `${base}/ver?v=${encodeURIComponent(d.actualizado || '')}` : 'about:blank'
  $('#vt-pagina-marco').hidden = !(d.tiene || d.error)
  $('#vt-pagina-pedir')?.addEventListener('click', () => {
    if (!confirm('¿Pedirle a esta ventana que arme o actualice su página? Se escribe la petición en su conversación (como si la tecleara alguien). Hazlo cuando no esté trabajando en otra cosa.')) return
    api('POST', base, { pedir: true })
      .then(() => alert('Listo: se lo pedí. La página aparece aquí sola cuando la termine.'))
      .catch((e) => alert(e.message))
  })
  $('#vt-pagina-guardar')?.addEventListener('click', () =>
    api('POST', base, { url: $('#vt-pagina-url').value })
      .then(() => (vt.pagina = null))
      .catch((e) => alert(e.message)),
  )
}
// ---------- pendientes del equipo (1.21): tablero de cada ventana, en vivo ----------
// El tablero vive en la carpeta de la ventana (.labcel/tablero.json): Claude anota lo que reparte (a personas o a
// ayudantes como Codex) y el equipo lo marca desde aquí.
const ESTADOS_PEND = { pendiente: 'Pendiente', en_curso: 'En curso', hecho: 'Hecho' }
const AYUDANTES = [{ usuario: 'codex', nombre: 'Codex (ayudante)' }, { usuario: 'claude', nombre: 'Claude (la ventana)' }]
const normalTxt = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
const esMio = (quien) => {
  const q = normalTxt(quien)
  const n = normalTxt(yo?.usuario?.nombre)
  return !!q && (q === normalTxt(yo?.usuario?.usuario) || q === n || q === n.split(/\s+/)[0])
}
// Pinta el tablero en «caja». mandar(cambio) lo cambia; puede(p, accion) dice si esta persona puede.
function pintarTablero(caja, d, { mandar, puede, agregar = true }) {
  const clave = JSON.stringify(d)
  if (caja.dataset.clave === clave) return
  if (caja.contains(document.activeElement) && document.activeElement.matches('input, select')) return
  caja.dataset.clave = clave
  const gente = [...(d.equipo || []), ...AYUDANTES]
  const nombreDe = (q) => gente.find((u) => normalTxt(u.usuario) === normalTxt(q) || normalTxt(u.nombre) === normalTxt(q))?.nombre || q || 'Sin asignar'
  const fila = (p) => `<li class="pend ${p.estado}" data-id="${esc(p.id)}">
      <span class="pend-texto">${esc(p.texto)}</span>
      <small class="tenue">${p.por ? `${esc(p.por)} · ` : ''}${esc(hace(p.actualizado))}</small>
      <select data-estado ${puede(p, 'estado') ? '' : 'disabled'}>${Object.entries(ESTADOS_PEND).map(([k, t]) => `<option value="${k}" ${k === p.estado ? 'selected' : ''}>${t}</option>`).join('')}</select>
      ${puede(p, 'borrar') ? '<button type="button" class="enlace" data-borrar>Quitar</button>' : ''}</li>`
  const abiertos = (d.lista || []).filter((p) => p.estado !== 'hecho')
  const hechos = (d.lista || []).filter((p) => p.estado === 'hecho')
  const grupos = new Map()
  for (const p of abiertos.sort((x, y) => (x.estado === y.estado ? 0 : x.estado === 'en_curso' ? -1 : 1))) {
    const k = nombreDe(p.quien)
    grupos.set(k, [...(grupos.get(k) || []), p])
  }
  const verHechos = caja.querySelector('details.hechos')?.open
  caja.innerHTML = `
    ${agregar ? `<form class="fila tablero-nuevo"><input name="texto" maxlength="500" placeholder="Nuevo pendiente…" autocomplete="off">
      <select name="quien"><option value="">Sin asignar</option>${gente.map((u) => `<option value="${esc(u.usuario)}">${esc(u.nombre)}</option>`).join('')}</select>
      <button class="primario">Agregar</button></form>` : ''}
    ${d.error ? `<p class="error">El tablero de esta ventana tiene un error: ${esc(d.error)}. Pídele a la ventana que lo arregle.</p>` : ''}
    ${grupos.size
      ? [...grupos].map(([quien, ps]) => `<section class="tablero-grupo"><h4>${esc(quien)} <small class="tenue">${ps.length}</small></h4><ul>${ps.map(fila).join('')}</ul></section>`).join('')
      : '<p class="tenue">No hay pendientes abiertos. Se anotan solos conforme avanza la conversación de la ventana; también puedes agregar uno arriba.</p>'}
    ${hechos.length ? `<details class="hechos" ${verHechos ? 'open' : ''}><summary>Hechos (${hechos.length})</summary><ul>${hechos.map(fila).join('')}</ul></details>` : ''}
    ${d.actualizado ? `<small class="tenue">Actualizado ${esc(hace(d.actualizado))}</small>` : ''}`
  caja.querySelector('.tablero-nuevo')?.addEventListener('submit', (ev) => {
    ev.preventDefault()
    const f = ev.target
    if (!f.texto.value.trim()) return
    mandar({ accion: 'agregar', texto: f.texto.value, quien: f.quien.value })
  })
  caja.querySelectorAll('[data-estado]').forEach((s) =>
    s.addEventListener('change', () => mandar({ accion: 'estado', id: s.closest('[data-id]').dataset.id, estado: s.value })),
  )
  caja.querySelectorAll('[data-borrar]').forEach((b) =>
    b.addEventListener('click', () => {
      if (confirm('¿Quitar este pendiente del tablero?')) mandar({ accion: 'borrar', id: b.closest('[data-id]').dataset.id })
    }),
  )
}
// Llenado automático (1.23): LabCel lee la conversación de la ventana y anota lo nuevo, lo que empezó y lo que terminó.
function pintarAuto(caja, auto, admin, base) {
  if (!auto) return
  let linea = caja.querySelector('.tablero-auto')
  if (!linea) {
    linea = document.createElement('div')
    linea.className = 'tablero-auto'
    caja.prepend(linea)
  }
  const texto = auto.activo
    ? `Se llena solo con IA${auto.revisado ? ` · revisado ${hace(auto.revisado)}` : ' · todavía no se revisa'}`
    : 'Llenado automático apagado: solo se anota a mano o lo que escriba la ventana.'
  const clave = JSON.stringify([auto, admin, linea.dataset.ocupado || ''])
  if (linea.dataset.clave === clave) return
  linea.dataset.clave = clave
  linea.title = 'LabCel lee la conversación de la ventana (con el modelo barato, no con Claude) y anota lo nuevo, lo que empezó y lo que se terminó. Revisa cuando la conversación avanza, como máximo cada 10 minutos.'
  linea.innerHTML = `<span class="ico-texto">${icono('foco')}<span>${esc(texto)}</span></span>
    ${auto.error ? `<small class="error">La última revisión no se pudo: ${esc(auto.error)}</small>` : ''}
    ${admin ? `<span class="fila">${auto.activo ? '<button type="button" class="enlace" data-auto-ya>Revisar ahora</button>' : ''}<button type="button" class="enlace" data-auto-activo="${auto.activo ? 'no' : 'si'}">${auto.activo ? 'Apagar' : 'Encender'}</button></span>` : ''}`
  const mandar = async (cuerpo, boton) => {
    boton.disabled = true
    linea.dataset.ocupado = '1'
    if (cuerpo.ahora) boton.textContent = 'Revisando…'
    try {
      const r = await api('POST', `${base}/auto`, cuerpo)
      if (cuerpo.ahora) alert(r.nuevos ? `Listo: ${r.nuevos} cambio${r.nuevos === 1 ? '' : 's'} en el tablero.` : 'Listo: no había nada nuevo que anotar.')
    } catch (e) {
      alert(e.message)
    } finally {
      linea.dataset.ocupado = ''
      vt.tablero = null
      caja.dataset.clave = ''
    }
  }
  linea.querySelector('[data-auto-ya]')?.addEventListener('click', (ev) => mandar({ ahora: true }, ev.target))
  linea.querySelector('[data-auto-activo]')?.addEventListener('click', (ev) => mandar({ activo: ev.target.dataset.autoActivo === 'si' }, ev.target))
}
async function vtLeerPendientes(agente, pane) {
  if (vt.tablero && Date.now() - vt.tablero.cuando < 3000) return
  vt.tablero = { cuando: Date.now() }
  const base = `/api/ventanas/${agente}/${encodeURIComponent(pane)}/pendientes`
  const caja = $('#vt-pendientes')
  try {
    const d = await api('GET', base)
    if (vt.agente !== agente || vt.pane !== pane || vt.modo !== 'pendientes') return
    const admin = esAdminRol(yo?.usuario?.rol)
    pintarTablero(caja, d, {
      mandar: (c) => api('POST', base, c).then(() => ((vt.tablero = null), (caja.dataset.clave = ''))).catch((e) => alert(e.message)),
      puede: (p, accion) => accion !== 'borrar' || admin,
    })
    pintarAuto(caja, d.auto, admin, base)
  } catch (e) {
    caja.innerHTML = `<p class="error">${esc(e.message)}</p>`
    caja.dataset.clave = ''
  }
}
// Panel (diálogo) del Chat: la página o los pendientes de un asistente, o «Mis pendientes».
let panelCiclo = 0
function abrirPanel(titulo, { marco = false } = {}) {
  $('#pagina-dialogo-titulo').textContent = titulo
  $('#pagina-dialogo-info').textContent = ''
  $('#pagina-dialogo-marco').src = 'about:blank'
  $('#pagina-dialogo-marco').hidden = !marco
  const cuerpo = $('#pagina-dialogo-cuerpo')
  cuerpo.hidden = marco
  cuerpo.innerHTML = '<p class="tenue">Cargando…</p>'
  cuerpo.dataset.clave = ''
  $('#pagina-dialogo').classList.toggle('ajustado', !marco)
  if (!$('#pagina-dialogo').open) $('#pagina-dialogo').showModal()
  return ++panelCiclo
}
// Mientras el panel siga abierto con lo mismo, vuelve a leer cada 3 s (los pendientes cambian en vivo).
async function repetirPanel(ciclo, leer) {
  while (ciclo === panelCiclo && $('#pagina-dialogo').open) {
    await leer()
    await new Promise((ok) => setTimeout(ok, 3000))
  }
}
function verPendientesAsistente(a) {
  const ciclo = abrirPanel(`Pendientes de «${a.nombre}»`)
  const base = `/api/asistentes/${a.id}/pendientes`
  const admin = esAdminRol(yo?.usuario?.rol)
  repetirPanel(ciclo, async () => {
    try {
      const d = await api('GET', base)
      if (ciclo !== panelCiclo) return
      $('#pagina-dialogo-info').textContent = d.conectado ? 'En vivo. Puedes marcar los tuyos.' : 'Su servidor no está conectado: se ve lo último que se supo.'
      pintarTablero($('#pagina-dialogo-cuerpo'), d, {
        agregar: d.conectado,
        mandar: (c) => api('POST', base, c).then(() => ($('#pagina-dialogo-cuerpo').dataset.clave = '')).catch((e) => alert(e.message)),
        puede: (p, accion) => d.conectado && (admin || (accion === 'estado' && esMio(p.quien))),
      })
    } catch (e) {
      $('#pagina-dialogo-info').textContent = e.message
    }
  })
}
async function actualizarMisPendientes() {
  try {
    const mios = await api('GET', '/api/pendientes/mios')
    $('#mis-pendientes').hidden = !mios.length
    $('#mis-pendientes .contador').textContent = mios.length || ''
    return mios
  } catch {
    return null
  }
}
function verMisPendientes() {
  const ciclo = abrirPanel('Mis pendientes')
  $('#pagina-dialogo-info').textContent = 'Lo que te toca en todas las ventanas.'
  repetirPanel(ciclo, async () => {
    const mios = await actualizarMisPendientes()
    if (!mios || ciclo !== panelCiclo) return
    const caja = $('#pagina-dialogo-cuerpo')
    const clave = JSON.stringify(mios)
    if (caja.dataset.clave === clave || (caja.contains(document.activeElement) && document.activeElement.matches('select'))) return
    caja.dataset.clave = clave
    caja.innerHTML = mios.length
      ? `<ul>${mios.map((p, i) => `<li class="pend ${p.estado}" data-i="${i}"><span class="pend-texto">${esc(p.texto)}</span>
          <small class="tenue lugar">${esc(p.asistente?.nombre || p.sesion)}${p.actualizado ? ` · ${esc(hace(p.actualizado))}` : ''}</small>
          ${p.ir ? '<button type="button" class="enlace" data-ir title="Abrir su ventana en el Chat para resolverlo">Ir</button>' : ''}
          <select data-estado>${Object.entries(ESTADOS_PEND).map(([k, t]) => `<option value="${k}" ${k === p.estado ? 'selected' : ''}>${t}</option>`).join('')}</select></li>`).join('')}</ul>`
      : '<p class="tenue">No tienes pendientes abiertos.</p>'
    caja.querySelectorAll('[data-ir]').forEach((b) =>
      b.addEventListener('click', () => {
        const p = mios[Number(b.closest('[data-i]').dataset.i)]
        irAVentanaEnChat(p.ir, textoPendiente(p.texto))
      }),
    )
    caja.querySelectorAll('[data-estado]').forEach((s) =>
      s.addEventListener('change', () => {
        const p = mios[Number(s.closest('[data-i]').dataset.i)]
        api('POST', '/api/pendientes/mios', { agente: p.agente, carpeta: p.carpeta, id: p.id, estado: s.value })
          .then(() => (caja.dataset.clave = ''))
          .catch((e) => alert(e.message))
      }),
    )
  })
}
$('#mis-pendientes').addEventListener('click', verMisPendientes)
setInterval(() => yo && actualizarMisPendientes(), 60000)

// ---------- recordatorios por WhatsApp (1.24, admin/dev) ----------
// Se preparan solos cada día con los pendientes de cada persona; aquí se revisan y se mandan con un toque
// (WhatsApp se abre con el mensaje escrito y la persona da «Enviar»). LabCel nunca los manda solo.
function pintarBotonRecordatorios(n) {
  const b = $('#recordatorios-btn')
  b.hidden = n === null || n === undefined
  $('.contador', b).textContent = n || ''
}
const ligaWhatsApp = (numero, texto) => `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`
const ESTADO_REC = { listo: 'Listo para mandar', enviado: 'Enviado', descartado: 'Descartado', vencido: 'Vencido' }
async function verRecordatorios() {
  abrirPanel('Recordatorios por WhatsApp')
  $('#pagina-dialogo-info').textContent = 'Se preparan solos con los pendientes de cada persona. Tú los mandas con un toque.'
  const caja = $('#pagina-dialogo-cuerpo')
  const pintar = async () => {
    let d
    try {
      d = await api('GET', '/api/recordatorios')
    } catch (e) {
      caja.innerHTML = `<p class="error">${esc(e.message)}</p>`
      return
    }
    pintarBotonRecordatorios(d.recordatorios.filter((r) => r.estado === 'listo').length)
    caja.innerHTML = `
      <form class="fila rec-ajustes">
        <label><input type="checkbox" name="activo" ${d.activo ? 'checked' : ''}> Prepararlos solos cada día a las</label>
        <input type="time" name="hora" value="${esc(d.hora)}">
        <span class="tenue">(lunes a sábado)</span>
        <button type="button" class="enlace" data-preparar>Preparar ahora</button>
      </form>
      ${d.recordatorios.length
        ? d.recordatorios.map((r) => `<section class="rec ${r.estado}" data-id="${r.id}" data-usuario="${r.usuario_id}">
            <div class="fila rec-cabeza"><strong>${esc(r.nombre)}</strong><small class="tenue">${r.pendientes} pendiente${r.pendientes === 1 ? '' : 's'}${r.whatsapp ? ` · ${esc(r.whatsapp)}` : ''}</small>
              <span class="etiqueta">${ESTADO_REC[r.estado] || esc(r.estado)}${r.atendio && r.estado !== 'listo' ? ` · ${esc(r.atendio)} ${esc(hace(r.atendido))}` : ''}</span></div>
            ${r.estado === 'listo'
              ? `<textarea rows="5" data-texto>${esc(r.texto)}</textarea>
                <div class="fila rec-acciones">
                  ${r.whatsapp
                    ? `<a class="boton primario" data-mandar target="_blank" rel="noopener noreferrer" href="${esc(ligaWhatsApp(r.whatsapp, r.texto))}">Abrir en WhatsApp</a>`
                    : `<input data-numero placeholder="WhatsApp con lada (p. ej. 5218112345678)" inputmode="tel"><button type="button" data-guardar-numero>Guardar número</button>`}
                  <button type="button" class="enlace" data-descartar>Descartar</button>
                </div>`
              : `<details><summary class="tenue">Ver mensaje</summary><pre class="rec-texto">${esc(r.texto)}</pre></details>`}
          </section>`).join('')
        : `<p class="tenue">${d.preparado ? 'Hoy nadie tiene pendientes abiertos.' : `Todavía no se preparan los de hoy (se hacen solos a las ${esc(d.hora)}).`}</p>`}`
    const form = $('.rec-ajustes', caja)
    const guardarAjustes = () => api('POST', '/api/recordatorios/ajustes', { activo: form.activo.checked, hora: form.hora.value }).catch((e) => alert(e.message))
    form.activo.addEventListener('change', guardarAjustes)
    form.hora.addEventListener('change', guardarAjustes)
    $('[data-preparar]', caja).addEventListener('click', async (ev) => {
      ev.target.disabled = true
      try {
        await api('POST', '/api/recordatorios/preparar', {})
      } catch (e) {
        alert(e.message)
      }
      pintar()
    })
    caja.querySelectorAll('section.rec').forEach((s) => {
      const id = s.dataset.id
      const texto = $('[data-texto]', s)
      const liga = $('[data-mandar]', s)
      if (texto && liga) texto.addEventListener('input', () => (liga.href = ligaWhatsApp(liga.href.match(/wa\.me\/(\d+)/)[1], texto.value)))
      // Abrir WhatsApp es el «sí» de la persona: se marca como enviado con el texto que llevaba.
      liga?.addEventListener('click', () => setTimeout(() => api('POST', `/api/recordatorios/${id}`, { estado: 'enviado', texto: texto.value }).then(pintar).catch((e) => alert(e.message)), 300))
      $('[data-descartar]', s)?.addEventListener('click', () => api('POST', `/api/recordatorios/${id}`, { estado: 'descartado' }).then(pintar).catch((e) => alert(e.message)))
      $('[data-guardar-numero]', s)?.addEventListener('click', async () => {
        try {
          await api('PATCH', `/api/admin/usuarios/${s.dataset.usuario}`, { whatsapp: $('[data-numero]', s).value })
          pintar()
        } catch (e) {
          alert(e.message)
        }
      })
    })
  }
  caja.innerHTML = '<p class="tenue">Cargando…</p>'
  await pintar()
}
$('#recordatorios-btn').addEventListener('click', verRecordatorios)

// La página de un asistente, desde el Chat (para quien puede usar el asistente).
async function verPaginaAsistente(a) {
  abrirPanel(`Página de «${a.nombre}»`, { marco: true })
  $('#pagina-dialogo-info').textContent = 'Cargando…'
  const marco = $('#pagina-dialogo-marco')
  try {
    const d = await api('GET', `/api/asistentes/${a.id}/pagina`)
    $('#pagina-dialogo-info').innerHTML = `${d.tiene ? `Actualizada ${esc(hace(d.actualizado))}. Consultarla no gasta.` : d.error ? esc(d.error) : 'Todavía no tiene página.'}
      ${d.url ? ` <a href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">Abrir su página web</a>` : ''}`
    marco.hidden = !(d.tiene || d.error)
    if (d.tiene || d.error) marco.src = `/api/asistentes/${a.id}/pagina/ver?v=${encodeURIComponent(d.actualizado || '')}`
  } catch (e) {
    $('#pagina-dialogo-info').textContent = e.message
  }
}
$('#pagina-dialogo-cerrar').addEventListener('click', () => $('#pagina-dialogo').close())
$('#pagina-dialogo').addEventListener('close', () => {
  $('#pagina-dialogo-marco').src = 'about:blank'
  panelCiclo++
})

// ---------- la ventana como chat (la conversación de Claude Code) ----------
async function vtLeerChat(agente, pane) {
  try {
    const r = await fetch(`/api/ventanas/${agente}/${encodeURIComponent(pane)}/chat?c=${vt.c}&p=${vt.p}`, { credentials: 'same-origin', signal: AbortSignal.timeout(20000) })
    if (r.status === 204) return
    if (r.status !== 200) {
      if (r.status === 404 && (await vtSeguir())) return
      $('#vt-estado').textContent = ((await r.json().catch(() => ({}))).error) || `Error ${r.status}`
      return new Promise((ok) => setTimeout(ok, 2000))
    }
    const d = await r.json()
    if (vt.agente !== agente || vt.pane !== pane || vt.modo !== 'chat') return
    if (d.sesion && vt.sesion && d.sesion !== vt.sesion) {
      if (await vtSeguir()) return
      $('#vt-estado').textContent = 'Esa ventana se cerró. Elígela otra vez en la lista.'
      return new Promise((ok) => setTimeout(ok, 2000))
    }
    $('#vt-estado').textContent = ''
    if (d.cargando) return
    vt.c = d.c
    vt.p = d.p
    if (d.mensajes) {
      vt.sinChat = d.sinChat
      vt.trayendo = !!d.trayendo
      vtJuntar(d.mensajes, d.mas, d.primera)
      const ya = new Set(d.mensajes.filter((m) => m.quien === 'persona').map((m) => m.texto.replace(/\s+/g, ' ').trim()))
      vt.pendientes = vt.pendientes.filter((p) => !ya.has(p.texto.replace(/\s+/g, ' ').trim()) && Date.now() - p.cuando < 10 * 60000)
      vtPintarChat()
    }
    vtPintarAviso(d)
  } catch {
    $('#vt-estado').textContent = 'Sin conexión con el servidor…'
  }
}
// 1.32.27: el servidor guarda el historial; aquí se van juntando los mensajes (por su número) para que no desaparezcan
// los que salen de la última página. Sin haber subido a ver los anteriores, solo se dejan los últimos 200.
function vtJuntar(nuevos, mas, primera = 0) {
  // Estuvo sin conexión y entraron más de los que caben en una página: se empieza de nuevo por el final, sin dejar hueco.
  const viejos = vt.mensajes.filter((m) => m.n)
  if (viejos.length && nuevos.length && mas && !viejos.some((m) => m.n === nuevos[0].n) && vtOrden(viejos[viejos.length - 1], nuevos[0]) < 0) {
    vt.mensajes = []
    vt.conAnteriores = false
  }
  const porN = new Map(vt.mensajes.filter((m) => m.n).map((m) => [m.n, m]))
  for (const m of nuevos) porN.set(m.n || `x${porN.size}`, m)
  let lista = [...porN.values()].sort(vtOrden)
  if (!vt.conAnteriores) {
    if (lista.length > 200) mas = true
    lista = lista.slice(-200)
    vt.mas = !!mas
  } else if (primera) vt.mas = lista[0]?.n !== primera
  vt.mensajes = lista
}
// Por su hora (lo de antes puede llegar después, con un número más alto).
const vtOrden = (a, b) => (a.hora || '').localeCompare(b.hora || '') || (a.n || 0) - (b.n || 0)
async function vtCargarAnteriores() {
  if (!vt.mas || vt.cargandoAnteriores || vt.agente === null) return
  const antes = vt.mensajes.find((m) => m.n)?.n
  if (!antes) return
  const { agente, pane } = vt
  vt.cargandoAnteriores = true
  const caja = $('#vt-chat')
  try {
    const r = await fetch(`/api/ventanas/${agente}/${encodeURIComponent(pane)}/chat/anteriores?antes=${antes}`, { credentials: 'same-origin' })
    if (!r.ok) throw new Error()
    const d = await r.json()
    if (vt.agente !== agente || vt.pane !== pane) return
    const desdeAbajo = caja.scrollHeight - caja.scrollTop
    vt.conAnteriores = true
    vt.mensajes = [...d.mensajes, ...vt.mensajes]
    vt.mas = !!d.mas
    vt.cargandoAnteriores = false
    vtPintarChat()
    caja.scrollTop = caja.scrollHeight - desdeAbajo // se queda viendo lo mismo
  } catch {
    $('#vt-estado').textContent = 'No se pudieron traer los mensajes anteriores.'
  } finally {
    vt.cargandoAnteriores = false
  }
}
$('#vt-chat').addEventListener('click', (ev) => {
  if (ev.target.closest('[data-vt-anteriores]')) vtCargarAnteriores()
})
$('#vt-chat').addEventListener('scroll', (ev) => {
  if (vt.modo === 'chat' && ev.currentTarget.scrollTop < 40) vtCargarAnteriores()
})
const vtDia = (h) => {
  const d = new Date(h)
  if (isNaN(d)) return ''
  const hoy = new Date()
  const ayer = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - 1)
  if (d.toDateString() === hoy.toDateString()) return 'Hoy'
  if (d.toDateString() === ayer.toDateString()) return 'Ayer'
  return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })
}
const vtHora = (h) => {
  const d = new Date(h)
  return isNaN(d) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}
function vtPintarChat() {
  const caja = $('#vt-chat')
  const abajo = caja.scrollHeight - caja.scrollTop - caja.clientHeight < 60
  if (vt.sinChat) {
    caja.innerHTML = '<p class="tenue">Esta ventana no tiene una conversación de Claude Code (o todavía no empieza). Lo que escribas aquí le llega igual; para ver la terminal tal cual, usa «Pantalla».</p>'
    return
  }
  // Pasos de herramientas seguidos se juntan en una línea que se abre.
  const grupos = []
  for (const m of vt.mensajes) {
    const ultimo = grupos[grupos.length - 1]
    if (m.quien === 'herramienta' && ultimo?.quien === 'herramienta') ultimo.pasos.push(m)
    else grupos.push(m.quien === 'herramienta' ? { quien: 'herramienta', pasos: [m] } : m)
  }
  const persona = (autor, texto, hora, extra = '', n = 0) => `<div class="msj user${extra}"${n ? ` data-n="${n}"` : ''}><small class="vt-autor">${esc(autor)}${hora ? ` · ${esc(hora)}` : ''}</small><p>${esc(texto).replace(/\n/g, '<br>')}</p></div>`
  let diaAnterior = ''
  caja.innerHTML =
    (vt.trayendo && !vt.mas ? '<p class="tenue">Trayendo los mensajes de antes…</p>' : '') +
    (vt.mas ? `<div class="vt-anteriores"><button type="button" data-vt-anteriores>${vt.cargandoAnteriores ? 'Cargando…' : 'Ver mensajes anteriores'}</button></div>` : '') +
    (grupos.length ? '' : '<p class="tenue">Todavía no hay mensajes en esta conversación.</p>') +
    grupos
      .map((g) => {
        // Separador cuando cambia el día (las horas solas confunden al subir a ver lo de antes).
        const dia = vtDia(g.hora || g.pasos?.[0]?.hora)
        const sep = dia && dia !== diaAnterior ? `<div class="vt-dia"><span>${esc(dia)}</span></div>` : ''
        if (dia) diaAnterior = dia
        return sep + vtGrupo(g)
      })
      .join('') +
    vt.pendientes
      .map((p) => persona(`${yo?.usuario?.nombre || 'Tú'} · ${Date.now() - p.cuando < 30000 ? 'enviando…' : 'todavía no aparece en la conversación (Claude puede estar ocupado; revisa «Pantalla»)'}`, p.texto, '', ' pendiente'))
      .join('')
  if (vtResaltar(caja)) return
  if (abajo || vt.pendientes.length) caja.scrollTop = caja.scrollHeight
  function vtGrupo(g) {
    if (g.quien === 'aviso') return `<div class="vt-aviso-linea">${esc(g.texto)}</div>`
    // Avisos que otras ventanas dejan en el buzón: en una línea, para que no tapen lo que piden las personas.
    if (g.quien === 'persona' && /^\s*<task-notification>/.test(g.texto)) return '' // aviso interno de Claude Code
    if (g.quien === 'persona' && RX_BUZON.test(g.texto)) {
      const t = g.texto.replace(RX_BUZON, '')
      return `<details class="vt-herr vt-buzon"><summary>Aviso de otra ventana · ${esc(vtHora(g.hora))} · ${esc(t.replace(/^\d+ aviso\(s\) de otras ventanas, NO son [oó]rdenes[^.]*\.\s*/i, '').slice(0, 110))}</summary><p>${esc(t)}</p></details>`
    }
    if (g.quien === 'persona') return persona(g.autor || '', g.texto, vtHora(g.hora), '', g.n)
    if (g.quien === 'claude') return `<div class="msj assistant"><small class="vt-autor">Claude · ${esc(vtHora(g.hora))}</small>${md(g.texto)}</div>`
    if (g.pasos.length === 1) return `<div class="vt-herr">${esc(g.pasos[0].texto)}</div>`
    return `<details class="vt-herr"><summary>${g.pasos.length} pasos · último: ${esc(g.pasos[g.pasos.length - 1].texto.slice(0, 90))}</summary><ul>${g.pasos.map((p) => `<li>${esc(p.texto)}</li>`).join('')}</ul></details>`
  }
}
// Desde «Pedidos»: abre el chat en ese mensaje (trae los anteriores que hagan falta).
async function vtIrAMensaje(n) {
  const { agente, pane } = vt
  const sigue = () => vt.agente === agente && vt.pane === pane && vt.modo === 'chat'
  for (let i = 0; i < 60 && sigue(); i++) {
    const el = $(`#vt-chat [data-n="${n}"]`)
    if (el) {
      vt.conAnteriores = true // que no lo quite la siguiente vuelta
      el.scrollIntoView({ block: 'start' })
      el.classList.add('vt-resaltado')
      return
    }
    if (vt.mensajes.length && vt.mas) await vtCargarAnteriores()
    else if (vt.mensajes.length && i > 10) return
    await new Promise((ok) => setTimeout(ok, 120))
  }
}
const vtPedidos = iniciarPedidos({ $, api, esc, md, vt, vtModo, irAMensaje: vtIrAMensaje, pintarAviso: vtPintarAviso, hora: (h) => [vtDia(h), vtHora(h)].filter((x) => x && x !== 'Hoy').join(' ') })
// Desde una decisión del mapa: el mensaje de Claude que más se parece a la pregunta se resalta (y la primera vez se
// lleva a la vista). La pregunta del mapa la resume el lector, así que se compara por palabras.
const palabrasDe = (t) => new Set(String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]{4,}/g) || [])
function vtResaltar(caja) {
  const r = vt.resaltar
  if (!r) return false
  const buscadas = [...palabrasDe(r.texto)]
  if (!buscadas.length) return false
  let mejor = null
  let puntos = 0
  for (const el of [...caja.querySelectorAll('.msj.assistant')].slice(-60)) {
    const tiene = palabrasDe(el.textContent)
    const p = buscadas.filter((w) => tiene.has(w)).length
    if (p >= puntos) [mejor, puntos] = [el, p] // en empate gana el más reciente
  }
  if (!mejor || puntos < Math.max(2, Math.ceil(buscadas.length * 0.4))) return false
  mejor.classList.add('vt-resaltado')
  if (r.visto) return false
  r.visto = true
  mejor.scrollIntoView({ block: 'center' })
  return true
}
// Abajo del chat: si Claude está trabajando (con botón para detenerlo) o si pregunta algo con opciones (permiso, elegir).
function vtPintarAviso({ trabajando, pregunta, sinClaude, programa, empezando, regresa, cerrable, dijo }) {
  vt.ocupada = !!(trabajando || pregunta)
  if (cerrable !== undefined) $('#vt-cerrar-boton').hidden = !cerrable || !esAdminRol(yo?.usuario?.rol)
  const caja = $('#vt-aviso')
  if (regresa) {
    if (!$('#vt-texto').value.trim()) $('#vt-texto').value = regresa
    $('#vt-estado').textContent = sinClaude ? 'Claude no abrió, así que tu primer mensaje no se mandó. Te lo dejé abajo.' : 'No pude mandar el primer mensaje: revisa «Pantalla» y mándalo tú. Te lo dejé abajo.'
  }
  if (empezando && !pregunta) {
    if (sinClaude !== undefined) vt.sinClaude = !!sinClaude
    caja.innerHTML = 'Abriendo la conversación nueva… en cuanto Claude esté listo se manda tu mensaje.'
    caja.hidden = false
    return
  }
  if (sinClaude !== undefined) vt.sinClaude = !!sinClaude
  if (vt.sinClaude) {
    caja.innerHTML = `<strong>Claude Code no está abierto en esta ventana.</strong> ${dijo ? `La terminal dice: «${esc(dijo)}» ` : ''}Está la terminal sola («${esc(programa || 'bash')}»): lo que ves arriba es la última conversación guardada, y lo que mandes desde aquí no le llegaría a Claude. ${cerrable ? 'Empieza una conversación nueva para seguir aquí.' : 'Una nueva gasta menos: Claude solo lee un resumen; seguir la de antes le hace leer toda la plática.'}<div class="fila"><button type="button" class="primario" data-vt-abrir-nueva>Empezar una conversación nueva</button>${cerrable ? '' : '<button type="button" data-vt-abrir-claude>Seguir la de antes</button>'}<button type="button" data-vt-ver-pantalla>Ver la pantalla</button></div>`
    caja.hidden = false
    $('[data-vt-abrir-nueva]', caja).addEventListener('click', vtNueva.abrir)
    // En una ventana aparte no: «la de antes» de esa carpeta es la de la otra ventana, que sigue trabajando (1.52).
    $('[data-vt-abrir-claude]', caja)?.addEventListener('click', () => {
      // claude --continue = abre Claude Code en la carpeta de la ventana con su conversación más reciente.
      vtMandar({ texto: 'claude --continue' })
      vtMandar({ tecla: 'Enter' })
      $('#vt-estado').textContent = 'Abriendo Claude… en unos segundos ya puedes mandar tu mensaje.'
    })
    $('[data-vt-ver-pantalla]', caja).addEventListener('click', () => vtModo('pantalla'))
    return
  }
  // El aviso le quita espacio al chat: si estaba hasta abajo, que siga hasta abajo.
  const chat = $('#vt-chat')
  const abajo = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 60
  vt.pregunta = pregunta || null
  if (pregunta) {
    caja.innerHTML = `<strong>Claude pregunta:</strong><pre>${esc(pregunta.texto)}</pre><div class="fila">${pregunta.opciones
      .map((o) => `<button type="button" data-vt-opcion="${o.n}" class="${o.elegida ? 'primario' : ''}">${o.n}. ${esc(o.texto)}</button>`)
      .join('')}<button type="button" data-vt-esc>Cancelar (Esc)</button></div>`
  } else if (trabajando) caja.innerHTML = '<div class="fila"><span>Claude está trabajando…</span><button type="button" data-vt-esc>Detenerlo (Esc)</button></div>'
  caja.hidden = !pregunta && !trabajando
  if (abajo) chat.scrollTop = chat.scrollHeight
  $$('[data-vt-opcion]', caja).forEach((b) =>
    b.addEventListener('click', () => {
      // Se mueve con flechas hasta esa opción y Enter (lo mismo que haría el dueño con el teclado).
      const elegida = vt.pregunta?.opciones.find((o) => o.elegida)?.n || 1
      const n = Number(b.dataset.vtOpcion)
      for (let i = 0; i < Math.abs(n - elegida); i++) vtMandar({ tecla: n > elegida ? 'Down' : 'Up' })
      vtMandar({ tecla: 'Enter' })
      caja.hidden = true
    }),
  )
  $$('[data-vt-esc]', caja).forEach((b) => b.addEventListener('click', () => vtMandar({ tecla: 'Escape' })))
}
function vtModo(modo) {
  vt.modo = modo
  Object.assign(vt, { version: 0, c: 0, p: 0 })
  $$('[data-vt-modo]').forEach((b) => b.classList.toggle('activa', b.dataset.vtModo === modo))
  $('#vt-chat').hidden = modo !== 'chat'
  $('#vt-pedidos').hidden = modo !== 'pedidos'
  vt.pedidos = null
  $('#vt-memoria').hidden = modo !== 'memoria'
  $('#vt-pagina').hidden = modo !== 'pagina'
  $('#vt-pendientes').hidden = modo !== 'pendientes'
  $('#vt-consumo').hidden = modo !== 'consumo'
  vt.consumo = null
  $('#vt-pendientes').dataset.clave = ''
  vt.memoria = vt.pagina = vt.tablero = null
  if (modo !== 'pagina') $('#vt-pagina-marco').src = 'about:blank'
  $('#vt-marco').hidden = $('#vt-teclas').hidden = modo !== 'pantalla'
  if (modo !== 'chat' && modo !== 'pedidos') $('#vt-aviso').hidden = true
  if (modo === 'pantalla' && vt.agente !== null) vtEnfocar()
}
$$('[data-vt-modo]').forEach((b) => b.addEventListener('click', () => vtModo(b.dataset.vtModo)))
// Manda en orden (texto juntado en lotes pequeños para no hacer una petición por letra).
function vtMandar(cuerpo) {
  if (vt.agente === null) return Promise.resolve(false)
  const { agente, pane, sesion } = vt
  // Devuelve si se mandó (false si el servidor lo rechazó, p. ej. Claude no está abierto en la ventana).
  vt.cola = vt.cola.then(() => api('POST', `/api/ventanas/${agente}/${encodeURIComponent(pane)}/teclas`, { sesion, ...cuerpo })).then(
    () => true,
    (e) => (($('#vt-estado').textContent = e.message), false),
  )
  return vt.cola
}
function vtSoltarTexto() {
  clearTimeout(vt.temporizador)
  if (vt.texto) vtMandar({ texto: vt.texto })
  vt.texto = ''
}
// Teclado: una caja de texto invisible recibe todo (acentos, «ñ», pegar, teclado del celular) y las teclas especiales
// (Enter, flechas, Ctrl+C…) se mandan aparte. Clic en la ventana = escribir ahí (si no estás seleccionando texto).
const vtTeclado = $('#vt-teclado')
const vtEnfocar = () => vtTeclado.focus({ preventScroll: true })
$('#vt-pantalla').addEventListener('mouseup', () => getSelection().toString() || vtEnfocar())
vtTeclado.addEventListener('focus', () => $('#vt-pantalla').classList.add('escribiendo'))
vtTeclado.addEventListener('blur', () => $('#vt-pantalla').classList.remove('escribiendo'))
vtTeclado.addEventListener('keydown', (ev) => {
  if (ev.isComposing) return
  const t = teclaDeEvento(ev)
  if (!t?.tecla) return // el texto llega por «input»
  if (t.tecla === 'C-c' && getSelection().toString()) return // copiar lo seleccionado
  ev.preventDefault()
  vtSoltarTexto()
  vtMandar(t)
})
vtTeclado.addEventListener('input', (ev) => {
  if (ev.isComposing) return
  const texto = vtTeclado.value
  vtTeclado.value = ''
  if (!texto) return
  vt.texto += texto
  clearTimeout(vt.temporizador)
  vt.temporizador = setTimeout(vtSoltarTexto, 60)
})
vtTeclado.addEventListener('compositionend', () => vtTeclado.dispatchEvent(new Event('input')))
$$('[data-vt-tecla]').forEach((b) =>
  b.addEventListener('click', () => {
    vtSoltarTexto()
    vtMandar({ tecla: b.dataset.vtTecla })
    vtEnfocar()
  }),
)
$('#vt-form').addEventListener('submit', (ev) => {
  ev.preventDefault()
  const escrito = $('#vt-texto').value
  if (!escrito.trim() || vt.agente === null) return
  const texto = vtPedidos.preparar(escrito)
  const enChat = vt.modo === 'chat' || vt.modo === 'pedidos'
  if (enChat && vt.sinClaude) {
    // La ventana tiene la terminal sola: no se manda (cada renglón se correría como comando). El texto se queda.
    $('#vt-estado').textContent = 'Claude Code no está abierto en esta ventana: abre Claude con el botón de arriba y luego manda tu mensaje.'
    return
  }
  vtSoltarTexto()
  const pendiente = { texto, cuando: Date.now() }
  // Solo desde el Chat va marcado: en «Pantalla» la caja teclea directo en la terminal (también con Claude cerrado).
  vtMandar({ texto, chat: enChat }).then((ok) => {
    if (ok) return
    // No se mandó: se quita el «enviando…» y el texto regresa a la caja para no perderlo.
    vt.pendientes = vt.pendientes.filter((p) => p !== pendiente)
    if (!$('#vt-texto').value.trim()) $('#vt-texto').value = escrito
    if (vt.modo === 'chat') vtPintarChat()
  })
  vtMandar({ tecla: 'Enter', chat: enChat })
  $('#vt-texto').value = ''
  // Contestó un pendiente con «Ir»: el servidor ya lo marcó hecho; se refresca «Mis pendientes».
  vt.cola.then(() => vt.modo === 'pedidos' && (vt.pedidos = null))
  if (/^\s*Sobre el pendiente «/.test(texto)) vt.cola.then(() => actualizarMisPendientes()).catch(() => {})
  if (vt.modo === 'chat') {
    vt.pendientes.push(pendiente)
    vtPintarChat()
    setTimeout(() => vt.modo === 'chat' && vtPintarChat(), 31000) // si no aparece, cambia el aviso aunque no llegue nada nuevo
  }
})
// Fotos pegadas o arrastradas al chat de una ventana (1.32.1): se guardan en la carpeta de esa ventana y su ruta queda
// en el mensaje para que Claude la abra.
const TIPOS_FOTO = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
const leerBase64 = (archivo) =>
  new Promise((ok, mal) => {
    const r = new FileReader()
    r.onload = () => ok(String(r.result).split(',')[1] || '')
    r.onerror = () => mal(new Error('No pude leer la imagen'))
    r.readAsDataURL(archivo)
  })
async function vtSubirFotos(archivos) {
  const fotos = archivos.filter((a) => TIPOS_FOTO.includes(a.type))
  if (!fotos.length || vt.agente === null) return false
  const { agente, pane } = vt
  const caja = $('#vt-texto')
  const estado = $('#vt-estado')
  for (const [i, foto] of fotos.slice(0, 5).entries()) {
    if (foto.size > 10 * 1024 * 1024) {
      estado.textContent = 'Esa imagen pesa más de 10 MB'
      continue
    }
    estado.textContent = `Subiendo imagen${fotos.length > 1 ? ` ${i + 1} de ${fotos.length}` : ''}…`
    try {
      const r = await api('POST', `/api/ventanas/${agente}/${encodeURIComponent(pane)}/imagen`, { media: foto.type, datos: await leerBase64(foto) })
      const antes = caja.value && !/\s$/.test(caja.value) ? ' ' : ''
      caja.value += `${antes}[Imagen: ${r.ruta}] `
      estado.textContent = 'Imagen lista: va en tu mensaje.'
    } catch (e) {
      estado.textContent = `No pude subir la imagen: ${e.message}`
    }
  }
  caja.focus()
  return true
}
$('#vt-texto').addEventListener('paste', (ev) => {
  const archivos = [...(ev.clipboardData?.files || [])]
  if (!archivos.some((a) => TIPOS_FOTO.includes(a.type))) return
  ev.preventDefault()
  vtSubirFotos(archivos)
})
$('#vt-texto').addEventListener('dragover', (ev) => {
  if ([...(ev.dataTransfer?.items || [])].some((x) => x.kind === 'file')) ev.preventDefault()
})
$('#vt-texto').addEventListener('drop', (ev) => {
  const archivos = [...(ev.dataTransfer?.files || [])]
  if (!archivos.length) return
  ev.preventDefault()
  vtSubirFotos(archivos)
})
$('#vt-texto').addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
    ev.preventDefault()
    $('#vt-form').requestSubmit()
  }
})

// ---------- asistentes (1.18): preguntarle a una ventana de Claude Code del servidor ----------
// Una conversación con un asistente no escribe en su terminal: contesta LabCel con lo reciente de su conversación de
// trabajo o, si no alcanza, una copia de solo lectura («a fondo»).
let convAsistente = null // { id, nombre, descripcion } si la conversación abierta es con un asistente
let convsAsistente = new Map() // id de conversación → id de asistente
const asistentePorId = (id) => (yo?.asistentes || []).find((a) => a.id === id) || null
function pintarAsistentesLateral() {
  const caja = $('#asistentes-lateral')
  const lista = yo?.asistentes || []
  caja.hidden = !lista.length
  caja.innerHTML = lista.length ? '<small class="tenue">Preguntarle a un asistente</small>' : ''
  for (const a of lista) {
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = a.nombre
    b.title = a.descripcion || `Preguntarle a «${a.nombre}» sin escribir en su ventana`
    b.classList.toggle('activo', convAsistente?.id === a.id)
    b.addEventListener('click', () => nuevaConAsistente(a))
    caja.append(b)
  }
}
async function nuevaConAsistente(a) {
  if (vt.enChat) devolverVistaVentana()
  const c = await api('POST', '/api/conversaciones', { asistente_id: a.id })
  convActual = c.id
  convsAsistente.set(c.id, a.id)
  ponerModoAsistente(a)
  $('#mensajes').innerHTML = `<div class="vacio">Pregúntale a «${esc(a.nombre)}», p. ej. «¿qué pendientes hay?».</div>`
  cargarConversaciones()
  $('#entrada').focus()
}
function ponerModoAsistente(a) {
  convAsistente = a
  const banda = $('#banda-asistente')
  banda.hidden = !a
  $('#form-chat').classList.toggle('con-asistente', !!a)
  if (a) {
    if (aFondo) ponerAFondo(false)
    const conPagina = asistentePorId(a.id)?.pagina ?? a.pagina
    banda.innerHTML = `<strong>Hablando con «${esc(a.nombre)}»</strong>${a.descripcion ? ` · ${esc(a.descripcion)}` : ''}
      ${conPagina ? '<button type="button" class="enlace" id="ver-pagina-asistente" title="Consulta su página sin preguntarle (no gasta)">Ver su página</button>' : ''}
      <button type="button" class="enlace" id="ver-pendientes-asistente" title="Quién trabaja ahí y qué tiene pendiente, en vivo">Pendientes</button>
      <small class="tenue">LabCel contesta con lo que el asistente lleva en su conversación de trabajo. No se escribe nada en su ventana.${conPagina ? ' Muchas cosas ya están en su página: revísala primero.' : ''}</small>`
    $('#ver-pagina-asistente')?.addEventListener('click', () => verPaginaAsistente(a))
    $('#ver-pendientes-asistente').addEventListener('click', () => verPendientesAsistente(a))
    $('#entrada').placeholder = `Pregúntale a «${a.nombre}»… (Enter envía)`
  } else ponerAFondo(aFondo)
  $$('#asistentes-lateral button').forEach((b) => b.classList.toggle('activo', !!a && b.textContent === a.nombre))
}
// Bajo la respuesta de un asistente: de dónde salió, «Preguntar a fondo» y «Pasárselo al asistente».
const FUENTES_ASISTENTE = { conversacion: 'De su conversación reciente', fondo: 'A fondo: copia de solo lectura de su sesión', sin_respuesta: '' }
function accionesAsistente(msj, info) {
  if (FUENTES_ASISTENTE[info.fuente]) {
    const s = document.createElement('small')
    s.className = 'asis-fuente'
    s.textContent = `${info.nombre} · ${FUENTES_ASISTENTE[info.fuente]}`
    msj.append(s)
  }
  const caja = document.createElement('div')
  caja.className = 'asis-acciones'
  if (info.fondo) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'enlace'
    b.textContent = 'Preguntar a fondo'
    b.title = 'Le pregunta a una copia de solo lectura de su sesión de Claude Code (tarda 1 a 3 minutos)'
    b.addEventListener('click', async () => {
      caja.remove()
      await preguntarYLeer(info.pregunta, [], { fondo: true })
    })
    caja.append(b)
  }
  if (info.tareas) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'enlace'
    b.textContent = 'Mandar como solicitud a su terminal'
    b.title = 'Entra a la cola de su terminal (con tu nombre); se escribe cuando esté libre y su respuesta llega aquí'
    b.addEventListener('click', async () => {
      const texto = prompt(`Solicitud para la terminal de «${info.nombre}». Se escribe con tu nombre cuando esté libre:`, info.pregunta)
      if (!texto?.trim()) return
      try {
        const r = await api('POST', `/api/asistentes/${info.id}/tarea`, { texto, conversacion_id: convActual })
        b.disabled = true
        b.textContent = `Solicitud #${r.id} en cola`
        await abrirConv(r.conversacion_id)
        vigilarSolicitudes()
      } catch (e) {
        alert(e.message)
      }
    })
    caja.append(b)
  }
  if (caja.children.length) msj.append(caja)
}

// ---------- solicitudes a la terminal (1.26) ----------
// Asistentes (terminales) a los que esta persona puede mandar solicitudes.
const conTareas = () => (yo?.asistentes || []).filter((a) => a.tareas)
const ESTADO_SOLICITUD = { en_cola: 'en cola', enviada: 'escrita en la terminal, esperando respuesta', respondida: 'respondida', cancelada: 'cancelada', error: 'no se pudo' }
const solicitudesVistas = new Map() // id → estado
let ultimasSolicitudes = []
let timerSolicitudes = null
async function vigilarSolicitudes() {
  clearTimeout(timerSolicitudes)
  let lista = ultimasSolicitudes
  try {
    lista = await api('GET', '/api/solicitudes')
  } catch {}
  let recargar = false
  for (const s of lista) {
    const antes = solicitudesVistas.get(s.id)
    if (antes && antes !== s.estado && s.conversacion_id === convActual) recargar = true
    solicitudesVistas.set(s.id, s.estado)
  }
  ultimasSolicitudes = lista
  if (recargar && !ocupado && convActual) await abrirConv(convActual)
  else pintarSolicitudes()
  const abiertas = lista.some((s) => s.estado === 'en_cola' || s.estado === 'enviada')
  timerSolicitudes = setTimeout(vigilarSolicitudes, abiertas ? 10000 : 60000)
}
// Las abiertas de la conversación que se ve: en qué van, y «Cancelar» mientras sigan en cola.
function pintarSolicitudes() {
  const caja = $('#solicitudes-chat')
  const abiertas = ultimasSolicitudes.filter((s) => s.conversacion_id === convActual && (s.estado === 'en_cola' || s.estado === 'enviada'))
  caja.hidden = !abiertas.length
  caja.innerHTML = abiertas
    .map((s) => `<div class="solicitud"><span><strong>Solicitud #${s.id}</strong> a «${esc(s.asistente)}»: ${ESTADO_SOLICITUD[s.estado]}${s.estado === 'en_cola' && s.antes ? ` (hay ${s.antes} antes)` : ''}</span>
      ${s.estado === 'en_cola' ? `<button type="button" class="enlace" data-cancelar-solicitud="${s.id}">Cancelar</button>` : ''}</div>`)
    .join('')
  $$('[data-cancelar-solicitud]', caja).forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm(`¿Cancelar la solicitud #${b.dataset.cancelarSolicitud}? Todavía no se escribe en la terminal.`)) return
      try {
        await api('DELETE', `/api/solicitudes/${b.dataset.cancelarSolicitud}`)
        if (convActual) await abrirConv(convActual)
        vigilarSolicitudes()
      } catch (e) {
        alert(e.message)
      }
    }),
  )
}
// «Mandar a la terminal»: lo escrito en la caja se manda como solicitud (no lo contesta LabCel).
$('#a-terminal').addEventListener('click', async () => {
  const texto = $('#entrada').value.trim()
  if (!texto) return alert('Escribe primero qué necesitas que haga la terminal.')
  let lista = conTareas()
  if (convAsistente) lista = lista.filter((a) => a.id === convAsistente.id)
  if (!lista.length) return alert(convAsistente ? `A «${convAsistente.nombre}» no se le pueden mandar solicitudes.` : 'No tienes terminales a las que mandar solicitudes.')
  let a = lista[0]
  if (lista.length > 1) {
    const n = prompt(`¿A qué terminal?\n${lista.map((x, i) => `${i + 1}. ${x.nombre}`).join('\n')}`, '1')
    if (n === null) return
    a = lista[Number(n) - 1]
    if (!a) return alert('Ese número no está en la lista.')
  }
  if (!confirm(`Se manda a la terminal de «${a.nombre}» con tu nombre. Se escribe cuando esté libre y su respuesta llega a esta conversación.\n\n${texto.slice(0, 400)}`)) return
  try {
    const r = await api('POST', '/api/solicitudes', { asistente_id: a.id, texto, conversacion_id: convActual })
    $('#entrada').value = ''
    await abrirConv(r.conversacion_id)
    vigilarSolicitudes()
  } catch (e) {
    alert(e.message)
  }
})

// ---------- conversaciones ----------
async function cargarConversaciones() {
  const lista = await api('GET', '/api/conversaciones')
  convsAsistente = new Map(lista.filter((c) => c.asistente_id).map((c) => [c.id, c.asistente_id]))
  const ul = $('#lista-conv')
  ul.innerHTML = ''
  for (const c of lista) {
    const li = document.createElement('li')
    li.className = c.id === convActual ? 'activa' : ''
    li.innerHTML = `<span class="conv-titulo" title="${esc(c.titulo)}">${c.asistente_id ? '<small class="etiqueta">Asistente</small> ' : ''}${esc(c.titulo)}</span><button type="button" class="x" title="Borrar esta conversación" aria-label="Borrar «${esc(c.titulo)}»">✕</button>`
    li.addEventListener('click', (e) => {
      if (e.target.closest('.x')) return borrarConv(c.id)
      abrirConv(c.id)
    })
    ul.append(li)
  }
  if (!convActual && lista[0]) abrirConv(lista[0].id)
}
async function borrarConv(id) {
  if (!confirm('¿Borrar esta conversación?')) return
  await api('DELETE', `/api/conversaciones/${id}`)
  if (convActual === id) {
    convActual = null
    ponerModoAsistente(null)
  }
  $('#mensajes').innerHTML = ''
  cargarConversaciones()
}
$('#nueva').addEventListener('click', async () => {
  if (vt.enChat) devolverVistaVentana()
  const c = await api('POST', '/api/conversaciones', {})
  convActual = c.id
  ponerModoAsistente(null)
  $('#mensajes').innerHTML = '<div class="vacio">Conversación nueva. ¿En qué te ayudo?</div>'
  cargarConversaciones()
  $('#entrada').focus()
})
async function abrirConv(id) {
  if (vt.enChat) devolverVistaVentana()
  convActual = id
  const asisId = convsAsistente.get(id)
  ponerModoAsistente(asisId ? asistentePorId(asisId) || { id: asisId, nombre: 'asistente', descripcion: 'ya no tienes acceso a este asistente' } : null)
  $$('#lista-conv li').forEach((li) => li.classList.remove('activa'))
  const msjs = await api('GET', `/api/conversaciones/${id}/mensajes`)
  const cont = $('#mensajes')
  cont.innerHTML = msjs.length ? '' : '<div class="vacio">¿En qué te ayudo?</div>'
  for (const m of msjs) agregarMensaje(m.rol, m.texto)
  abajoChat.ya()
  pintarSolicitudes()
  cargarConversaciones()
}
const abajoChat = seguirAbajo($('#mensajes'))

function agregarMensaje(rol, texto) {
  $('.vacio', $('#mensajes'))?.remove()
  const d = document.createElement('div')
  d.className = `msj ${rol}`
  d.innerHTML = rol === 'user' ? `<p>${esc(texto).replace(/\n/g, '<br>')}</p>` : md(texto)
  if (rol === 'assistant' && vozAlta.disponible) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'enlace leer'
    b.title = 'Leer en voz alta'
    b.innerHTML = icono('volumen')
    b.setAttribute('aria-label', 'Leer en voz alta')
    b.addEventListener('click', () => vozAlta.hablar(texto))
    d.append(b)
  }
  // Administradores: guardar esta respuesta (con la pregunta de arriba) como respuesta oficial.
  if (rol === 'assistant' && yo?.respuestas_guardadas && esAdminRol(yo?.usuario?.rol)) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'enlace leer'
    b.title = 'Guardar como respuesta oficial: la próxima vez que pregunten lo mismo se contesta sin IA'
    b.innerHTML = icono('marcador')
    b.setAttribute('aria-label', 'Guardar como respuesta oficial')
    b.addEventListener('click', () => {
      let previo = d.previousElementSibling
      while (previo && !previo.matches('.msj.user')) previo = previo.previousElementSibling
      const pregunta = (previo?.textContent || '').split(/📎|Adjuntos: /)[0].trim().slice(0, 300)
      guardarComoRespuesta(pregunta, texto)
    })
    d.append(b)
  }
  $('#mensajes').append(d)
  return d
}

// ---------- archivos adjuntos (clip, arrastrar o pegar una captura) ----------
const ACEPTA = '.pdf,.docx,.xlsx,.xlsm,.pptx,.png,.jpg,.jpeg,.webp,.gif,.txt,.md,.csv,.tsv,.json,.xml,.html,.log'
const MAX_MB_ARCHIVO = 25
const aBase64 = (archivo) =>
  new Promise((ok, mal) => {
    const r = new FileReader()
    r.onload = () => ok(String(r.result).split(',')[1] || '')
    r.onerror = () => mal(new Error('No pude abrir el archivo'))
    r.readAsDataURL(archivo)
  })
let adjuntos = [] // { clave, nombre, estado: 'subiendo' | 'listo' | 'error', id, caracteres, error }
let claveAdjunto = 0
const subiendoAdjuntos = () => adjuntos.some((a) => a.estado === 'subiendo')
function pintarAdjuntos() {
  const caja = $('#adjuntos-chat')
  caja.hidden = !adjuntos.length
  caja.innerHTML = adjuntos
    .map((a) => {
      const aviso = a.estado === 'error' ? 'Error: ' : ''
      const detalle = a.estado === 'subiendo' ? 'leyendo…' : a.estado === 'error' ? a.error : `${a.caracteres.toLocaleString()} caracteres`
      return `<span class="adjunto ${a.estado}" title="${esc(a.muestra || a.error || '')}">${aviso}${esc(a.nombre)} <small>${esc(detalle)}</small>${a.estado === 'listo' && a.id && seEdita(a.nombre) ? `<button type="button" class="enlace" data-editar-doc="${a.id}" title="Abrir una copia en Documentos">Editar</button>` : ''}<button type="button" class="enlace" data-quitar="${a.clave}" title="Quitar">✕</button></span>`
    })
    .join('')
  $$('[data-editar-doc]', caja).forEach((b) => b.addEventListener('click', () => documentos.traer({ adjunto: Number(b.dataset.editarDoc) }).catch((e) => alert(e.message))))
  $$('[data-quitar]', caja).forEach((b) =>
    b.addEventListener('click', () => {
      adjuntos = adjuntos.filter((x) => x.clave !== Number(b.dataset.quitar))
      pintarAdjuntos()
    }),
  )
  $('#enviar').disabled = ocupado || subiendoAdjuntos()
}
async function adjuntar(archivos, deCaptura = false) {
  for (const archivo of archivos) {
    if (adjuntos.length >= 10) {
      alert('Máximo 10 archivos por mensaje.')
      break
    }
    const hora = new Date().toTimeString().slice(0, 8).replace(/:/g, '')
    const nombre = deCaptura ? `captura-${hora}.${(archivo.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}` : archivo.name
    const a = { clave: ++claveAdjunto, nombre, estado: 'subiendo' }
    adjuntos.push(a)
    pintarAdjuntos()
    try {
      if (archivo.size > MAX_MB_ARCHIVO * 1024 * 1024) throw new Error(`pesa más de ${MAX_MB_ARCHIVO} MB`)
      const r = await api('POST', '/api/adjuntos', { nombre, datos: await aBase64(archivo) })
      Object.assign(a, { estado: 'listo', id: r.id, caracteres: r.caracteres, muestra: r.muestra })
    } catch (err) {
      Object.assign(a, { estado: 'error', error: err.message })
    }
    pintarAdjuntos()
  }
}
$('#archivo-chat').accept = ACEPTA
$('#adjuntar').addEventListener('click', () => $('#archivo-chat').click())
$('#archivo-chat').addEventListener('change', (e) => {
  adjuntar([...e.target.files])
  e.target.value = ''
})
$('#entrada').addEventListener('paste', (e) => {
  const archivos = [...(e.clipboardData?.files || [])]
  if (!archivos.length) return
  e.preventDefault()
  adjuntar(archivos, archivos.every((a) => a.type.startsWith('image/') && /^image\.\w+$/i.test(a.name)))
})
$('#p-chat').addEventListener('dragover', (e) => {
  if (![...(e.dataTransfer?.types || [])].includes('Files')) return
  e.preventDefault()
  $('#p-chat').classList.add('soltando')
})
$('#p-chat').addEventListener('dragleave', (e) => {
  if (e.target === $('#p-chat') || !$('#p-chat').contains(e.relatedTarget)) $('#p-chat').classList.remove('soltando')
})
$('#p-chat').addEventListener('drop', (e) => {
  $('#p-chat').classList.remove('soltando')
  if (!e.dataTransfer?.files?.length) return
  e.preventDefault()
  adjuntar([...e.dataTransfer.files])
})

// ---------- preguntar (respuesta en vivo) ----------
$('#entrada').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    $('#form-chat').requestSubmit()
  }
})
$('#form-chat').addEventListener('submit', async (e) => {
  e.preventDefault()
  const texto = $('#entrada').value.trim()
  const listos = adjuntos.filter((a) => a.estado === 'listo')
  if ((!texto && !listos.length) || ocupado) return
  if (subiendoAdjuntos()) return alert('Espera a que terminen de leerse los archivos.')
  $('#entrada').value = ''
  adjuntos = []
  pintarAdjuntos()
  const fondo = aFondo
  ponerAFondo(false)
  await preguntarYLeer(texto, listos, { fondo })
})

// Si «leer en voz alta» está prendido, empieza a leer en cuanto la primera frase está completa.
async function preguntarYLeer(texto, listos, opciones = {}) {
  if (!leerSiempre()) return enviarPregunta(texto, listos, opciones)
  const lectura = vozAlta.enVivo()
  const respuesta = await enviarPregunta(texto, listos, {
    ...opciones,
    alParcial: (t) => (t === null ? lectura.reiniciar() : lectura.agregar(t)),
  })
  if (respuesta) lectura.terminar(respuesta)
  else lectura.cancelar()
  return respuesta
}

// «A fondo» (solo con modo ahorro): la siguiente pregunta va a Claude con respuesta completa. Se apaga al enviar.
let aFondo = false
function ponerAFondo(si) {
  aFondo = si
  const b = $('#a-fondo')
  b.classList.toggle('activo', si)
  b.setAttribute('aria-pressed', String(si))
  $('#entrada').placeholder = convAsistente
    ? `Pregúntale a «${convAsistente.nombre}»… (Enter envía)`
    : si
      ? 'A fondo: Claude pensará esta pregunta con calma (cuesta más)…'
      : 'Pregunta o pide algo… (Enter envía, Shift+Enter salto de línea)'
}
$('#a-fondo').addEventListener('click', () => {
  ponerAFondo(!aFondo)
  $('#entrada').focus()
})

// Manda una pregunta (con sus archivos) y muestra el avance en vivo. Devuelve el texto de la respuesta ('' si falló).
// voz = true: la persona habló por el micrófono (la respuesta viene corta, para leerse en voz alta).
// fondo = true: sin modo ahorro para esta pregunta (decide Claude).
// sinGuardadas = true: no contestar con una respuesta guardada (la persona dijo «no es lo que buscaba»).
// alParcial(textoHastaAhora | null): la respuesta mientras se escribe (null = se borró y empieza de nuevo).
async function enviarPregunta(texto, listos = [], { voz = false, fondo = false, sinGuardadas = false, alParcial = () => {} } = {}) {
  if (ocupado) return ''
  if (!convActual) {
    convActual = (await api('POST', '/api/conversaciones', {})).id
    ponerModoAsistente(null)
  }
  agregarMensaje('user', `${texto}${listos.length ? `\n\nAdjuntos: ${listos.map((a) => a.nombre).join(', ')}` : ''}`.trim())
  let respuesta = ''
  ocupado = true
  $('#enviar').disabled = true
  const prog = document.createElement('div')
  prog.className = 'progreso'
  prog.setAttribute('role', 'status')
  prog.textContent = 'Pensando…'
  $('#mensajes').append(prog)
  abajoChat.ya()
  // Un solo renglón que se va cambiando (1.54.1); un error se queda a la vista.
  const linea = (t, clase = '') => {
    if (clase !== 'error') return void (prog.textContent = t)
    const d = document.createElement('div')
    d.className = 'progreso error'
    d.textContent = t
    prog.before(d)
  }
  try {
    const r = await fetch(`/api/conversaciones/${convActual}/preguntar`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-mesa': '1' },
      body: JSON.stringify({ texto, adjuntos: listos.map((a) => a.id), voz, fondo, sin_guardadas: sinGuardadas }),
    })
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Error ${r.status}`)
    const lector = r.body.getReader()
    const dec = new TextDecoder()
    let buf = ''
    for (;;) {
      const { value, done } = await lector.read()
      if (done) break
      buf += dec.decode(value, { stream: true })
      let i
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const bloque = buf.slice(0, i)
        buf = buf.slice(i + 2)
        const dato = bloque.split('\n').find((l) => l.startsWith('data: '))
        if (!dato) continue
        const ev = JSON.parse(dato.slice(6))
        if (ev.tipo === 'parcial') {
          prog.hidden = !ev.reiniciar
          borrador.poner(ev)
          alParcial(ev.reiniciar ? null : borrador.texto)
          continue
        }
        if (ev.tipo === 'respuesta') borrador.quitar()
        manejarEvento(ev, linea, (t, ev2, msj) => {
          respuesta = t
          if (ev2.guardada) botonOtraVez(msj, texto)
          if (ev2.asistente) accionesAsistente(msj, ev2.asistente)
        })
      }
    }
  } catch (err) {
    linea(`Error: ${err.message}`, 'error')
  } finally {
    borrador.quitar()
    prog.remove()
    ocupado = false
    $('#enviar').disabled = subiendoAdjuntos()
    refrescarYo()
    cargarConversaciones()
  }
  return respuesta
}

// Respuesta mientras se escribe: una burbuja que se va llenando y se cambia por la respuesta final al terminar.
const borrador = {
  div: null,
  texto: '',
  pendiente: false,
  poner(ev) {
    if (ev.reiniciar) return this.quitar()
    if (!this.div) {
      this.div = document.createElement('div')
      this.div.className = 'msj assistant escribiendo'
      $('#mensajes').append(this.div)
    }
    this.texto += ev.texto
    // Se repinta a lo más cada 60 ms (no en cada trozo).
    if (this.pendiente) return
    this.pendiente = true
    setTimeout(() => {
      this.pendiente = false
      if (!this.div) return
      this.div.innerHTML = md(this.texto)
    }, 60)
  },
  quitar() {
    this.div?.remove()
    this.div = null
    this.texto = ''
  },
}

// Bajo una respuesta guardada: si no era eso, se vuelve a preguntar a la IA.
function botonOtraVez(msj, texto) {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'enlace otra-vez'
  b.textContent = 'No es lo que buscaba: preguntar a la IA'
  b.addEventListener('click', async () => {
    b.remove()
    await preguntarYLeer(texto, [], { sinGuardadas: true })
  })
  msj.append(b)
}

function manejarEvento(ev, linea, alResponder = () => {}) {
  const frase = fraseDeAvance(ev)
  if (frase) linea(frase)
  if (ev.tipo === 'herramienta') {
    if (usaSuNavegador(ev)) navSolo()
  }
  else if (ev.tipo === 'aprobacion') pedirSi(ev)
  else if (ev.tipo === 'aprobacion_contestada') {
    const d = document.querySelector(`.aprobar[data-aprobacion="${ev.id}"]`)
    if (d && d.querySelector('button')) d.innerHTML = `<span>${ev.si ? 'Permitido' : 'No permitido'}${ev.donde ? ` ${esc(ev.donde)}` : ''}</span>`
  }
  else if (ev.tipo === 'propuesta_solicitud') propuestasPendientes.push(ev)
  else if (ev.tipo === 'respuesta') {
    const msj = agregarMensaje('assistant', ev.texto)
    alResponder(ev.texto, ev, msj)
    for (const p of propuestasPendientes.splice(0)) pintarPropuesta(p)
  }
  else if (ev.tipo === 'uso') {
    if (!(ev.usd > 0)) return // con el plan no cuesta: no hay nada que decir
    const d = document.createElement('div')
    d.className = 'uso'
    d.textContent = `Costo de esta pregunta: ${ev.usd} USD · hoy: ${ev.hoy} USD`
    $('#mensajes').append(d)
  } else if (ev.tipo === 'error') linea(`Error: ${ev.texto}`, 'error')
}
// LabCel propone mandar algo a la terminal de un asistente (1.27): la persona lo revisa, lo puede corregir y decide.
const propuestasPendientes = []
function pintarPropuesta(p) {
  const d = document.createElement('div')
  d.className = 'propuesta'
  d.innerHTML = `<strong>¿Mandar esta solicitud a la terminal de «${esc(p.asistente)}»?</strong>
    <textarea rows="4" aria-label="Texto de la solicitud">${esc(p.texto)}</textarea>
    <small class="tenue">Se escribe con tu nombre cuando su terminal esté libre y la respuesta llega a esta conversación. Puedes corregir el texto antes.</small>
    <div class="acciones"><button type="button" class="primario" data-mandar>Mandar a su terminal</button><button type="button" data-descartar>Descartar</button></div>`
  $('[data-descartar]', d).addEventListener('click', () => d.remove())
  $('[data-mandar]', d).addEventListener('click', async (e) => {
    const texto = $('textarea', d).value.trim()
    if (!texto) return
    e.target.disabled = true
    try {
      const r = await api('POST', '/api/solicitudes', { asistente_id: p.asistente_id, texto, conversacion_id: convActual })
      await abrirConv(r.conversacion_id)
      vigilarSolicitudes()
    } catch (err) {
      e.target.disabled = false
      alert(err.message)
    }
  })
  $('#mensajes').append(d)
  d.scrollIntoView({ block: 'end' })
}
function pedirSi(ev) {
  const d = document.createElement('div')
  d.className = 'aprobar'
  d.dataset.aprobacion = ev.id
  if (!ev.puedeAutorizar) {
    d.innerHTML = `<strong>Autorización solicitada</strong><div>${esc(ev.descripcion)}</div><small class="tenue">Esperando a una persona autorizada.</small>`
    $('#mensajes').append(d)
    d.scrollIntoView({ block: 'end' })
    return
  }
  d.innerHTML = `<strong>¿Lo permites?</strong><div>${esc(ev.descripcion)}</div>${ev.contenido ? `<div class="aprobar-contenido">${esc(ev.contenido)}</div>` : ''}
    <div class="fila"><button class="primario" data-si="1">Sí, hazlo</button><button data-si="0">No</button></div>`
  d.querySelectorAll('button').forEach((b) =>
    b.addEventListener('click', async () => {
      const si = b.dataset.si === '1'
      await api('POST', `/api/aprobaciones/${ev.id}`, { si }).catch((e) => alert(e.message))
      d.innerHTML = `<span>${si ? 'Permitido' : 'No permitido'}: ${esc(ev.descripcion)}</span>`
    }),
  )
  $('#mensajes').append(d)
  d.scrollIntoView({ block: 'end' })
  if (conversando) vozAlta.hablar('Necesito que me confirmes en la pantalla.')
}

// ---------- voz: dictar, leer en voz alta y conversación; cámara ----------
const vozAlta = crearVozAlta()
let mic = null // micrófono abierto (dictado o conversación)
let dictando = null
let conversando = null // AbortController de la conversación por voz
let camara = null

const mensajeMedios = (e, que = 'el micrófono') =>
  e?.name === 'NotAllowedError'
    ? `No hay permiso para usar ${que}. Actívalo en la configuración de privacidad de tu computadora (Micrófono / Cámara) para LabCel IA y vuelve a intentar.`
    : e?.name === 'NotFoundError'
      ? `No encontré ${que} conectado.`
      : e?.message || String(e)
async function conMicrofono() {
  if (!mediosDisponibles()) throw new Error(AVISO_SIN_MEDIOS)
  if (!mic) mic = await abrirMicrofono()
  return mic
}
function soltarMicrofono() {
  mic?.cerrar()
  mic = null
}
const transcribir = async (wav) => api('POST', '/api/voz/transcribir', { datos: await aBase64(new Blob([wav], { type: 'audio/wav' })), formato: 'wav' })
const horaCorta = () => new Date().toTimeString().slice(0, 8).replace(/:/g, '')

// Dictar: clic para empezar, clic para terminar; lo dicho se escribe en la caja (se puede corregir antes de enviar).
$('#dictar').addEventListener('click', async () => {
  const b = $('#dictar')
  if (conversando) return
  if (!dictando) {
    try {
      ;(await conMicrofono()).empezar()
    } catch (e) {
      return alert(mensajeMedios(e))
    }
    const inicio = Date.now()
    const quitar = mic.alNivel((n) => b.style.setProperty('--nivel', String(Math.min(1, n * 10))))
    const reloj = setInterval(() => {
      const s = Math.floor((Date.now() - inicio) / 1000)
      b.innerHTML = `${icono('detener')} ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
      if (s >= 300) b.click() // máximo 5 minutos
    }, 250)
    dictando = { quitar, reloj }
    b.classList.add('grabando')
    b.innerHTML = `${icono('detener')} 0:00`
    b.title = 'Terminar: lo que dijiste se escribe en la caja'
    return
  }
  clearInterval(dictando.reloj)
  dictando.quitar()
  dictando = null
  const segundos = mic.segundos()
  const wav = mic.detener()
  soltarMicrofono()
  b.classList.remove('grabando')
  b.textContent = '…'
  b.disabled = true
  try {
    if (!wav || segundos < 0.5) throw new Error('No se oyó nada. Dale clic al micrófono, habla y vuelve a darle clic.')
    const { texto } = await transcribir(wav)
    const caja = $('#entrada')
    caja.value = `${caja.value.trim()} ${texto}`.trim()
    caja.focus()
  } catch (e) {
    alert(e.message)
  } finally {
    b.disabled = false
    b.innerHTML = icono('mic')
    b.title = 'Dictar: clic, habla y clic otra vez; se escribe aquí y lo puedes corregir antes de enviar'
  }
})

// Leer las respuestas en voz alta (se recuerda en esta computadora).
const leerSiempre = () => localStorage.getItem('leerVoz') === '1'
function pintarLeer() {
  const b = $('#leer-voz')
  b.hidden = !vozAlta.disponible
  b.innerHTML = icono(leerSiempre() ? 'volumen' : 'volumen-no')
  b.setAttribute('aria-pressed', String(leerSiempre()))
  b.title = leerSiempre() ? 'Leyendo las respuestas en voz alta (clic para apagar)' : 'Leer las respuestas en voz alta'
}
$('#leer-voz').addEventListener('click', () => {
  localStorage.setItem('leerVoz', leerSiempre() ? '0' : '1')
  if (!leerSiempre()) vozAlta.callar()
  pintarLeer()
})
pintarLeer()

// Cámara: vista previa; «Tomar foto» la adjunta. En conversación, cada vez que hablas se manda una foto.
async function subirFoto(blob, pista = '') {
  const nombre = `camara-${horaCorta()}.jpg`
  const r = await api('POST', '/api/adjuntos', { nombre, datos: await aBase64(blob), pista })
  return { id: r.id, nombre }
}
function cerrarCamara() {
  camara?.cerrar()
  camara = null
  $('#panel-camara').hidden = true
  $('#camara-btn').classList.remove('activo')
}
$('#camara-btn').addEventListener('click', async () => {
  if (camara) return cerrarCamara()
  try {
    if (!mediosDisponibles()) throw new Error(AVISO_SIN_MEDIOS)
    $('#panel-camara').hidden = false
    camara = await abrirCamara($('#video-camara'))
    $('#camara-btn').classList.add('activo')
  } catch (e) {
    cerrarCamara()
    alert(mensajeMedios(e, 'la cámara'))
  }
})
$('#cerrar-camara').addEventListener('click', cerrarCamara)
$('#foto-camara').addEventListener('click', async () => {
  if (!camara) return
  const blob = await camara.foto()
  adjuntar([new File([blob], `camara-${horaCorta()}.jpg`, { type: 'image/jpeg' })])
})

// Conversación por voz: escucha → (pausa) → transcribe → pregunta → contesta en voz alta → vuelve a escuchar.
function estadoConv(texto, clase) {
  $('#conv-estado').textContent = texto
  $('#conversacion').dataset.estado = clase
}
function terminarConversacion() {
  conversando?.abort()
  conversando = null
  vozAlta.callar()
  soltarMicrofono()
  $('#conversacion').hidden = true
  $('#conv-saltar').hidden = true
  $('#conversar').classList.remove('activo')
}
async function conversar() {
  if (dictando || conversando) return
  try {
    await conMicrofono()
  } catch (e) {
    return alert(mensajeMedios(e))
  }
  const control = new AbortController()
  conversando = control
  const { signal } = control
  $('#conversacion').hidden = false
  $('#conversar').classList.add('activo')
  try {
    while (!signal.aborted) {
      estadoConv(camara ? 'Escuchando… (con cámara: muéstrale lo que quieras)' : 'Escuchando… habla cuando quieras', 'escuchando')
      mic.limpiar()
      const wav = await escucharTurno(mic, {
        signal,
        alEstado: (e, nivel) => {
          $('#conv-nivel').style.width = `${Math.min(100, Math.round(nivel * 900))}%`
          if (e === 'oyendo' && $('#conversacion').dataset.estado !== 'oyendo') estadoConv('Te escucho… (haz una pausa para que conteste)', 'oyendo')
        },
      })
      if (!wav || signal.aborted) break
      estadoConv('Entendiendo lo que dijiste…', 'pensando')
      let texto = ''
      try {
        texto = (await transcribir(wav)).texto
      } catch (e) {
        alert(e.message)
        break
      }
      if (signal.aborted) break
      if (!texto.trim()) continue
      // Archivos ya listos en el chat y, si la cámara está abierta, una foto de este momento.
      const listos = adjuntos.filter((a) => a.estado === 'listo')
      adjuntos = adjuntos.filter((a) => a.estado !== 'listo')
      pintarAdjuntos()
      if (camara) {
        estadoConv('Viendo la cámara…', 'pensando')
        try {
          listos.push(await subirFoto(await camara.foto(), texto))
        } catch (e) {
          console.warn('foto de la cámara:', e.message)
        }
      }
      estadoConv('Pensando…', 'pensando')
      // Empieza a hablar en cuanto la primera frase está completa, sin esperar la respuesta entera.
      const hablando = () => {
        estadoConv('Hablando…', 'hablando')
        $('#conv-saltar').hidden = false
      }
      const lectura = vozAlta.enVivo({ alEmpezar: hablando })
      const respuesta = await enviarPregunta(texto, listos, {
        voz: true,
        alParcial: (t) => (t === null ? lectura.reiniciar() : lectura.agregar(t)),
      })
      if (signal.aborted) {
        lectura.cancelar()
        break
      }
      if (respuesta && vozAlta.disponible) {
        hablando()
        await lectura.terminar(respuesta)
      } else lectura.cancelar()
      $('#conv-saltar').hidden = true
    }
  } finally {
    if (conversando === control) terminarConversacion()
  }
}
$('#conversar').addEventListener('click', () => (conversando ? terminarConversacion() : conversar()))
$('#conv-fin').addEventListener('click', terminarConversacion)
$('#conv-saltar').addEventListener('click', () => vozAlta.callar())

// ---------- navegador ----------
// ---------- navegador: se ve y se usa como un navegador normal ----------
// La página corre en el servidor; aquí se muestra en vivo (capturas seguidas) y todo lo que hace la persona
// (clic, rueda, teclado, pegar) se manda tal cual. Las órdenes van en fila para que lleguen en orden.
const nav = { ciclo: 0, rapidoHasta: 0, estadoEn: 0, urlImg: null, ventana: false, cola: Promise.resolve(), ultimoTam: '' }
const navVisible = () => !$('#p-navegador').hidden || (!!nav.enChat && !$('#p-chat').hidden)
const esperar = (ms) => new Promise((r) => setTimeout(r, ms))
function navAviso(texto, boton) {
  const a = $('#nav-aviso')
  a.hidden = !texto
  a.textContent = texto || ''
  if (texto && boton) {
    const b = document.createElement('button')
    b.textContent = boton.texto
    b.addEventListener('click', boton.accion)
    a.append(b)
  }
}
// Manda una orden al navegador (en fila) y acelera la vista unos segundos para ver el efecto.
// Medición (1.32.18): cuánto tarda cada orden desde aquí (red + servidor), para compararlo con lo que tarda el servidor.
function navMedirIda(promesa) {
  const t = Date.now()
  return promesa.finally(() => {
    const ahora = Date.now()
    nav.idas = [...(nav.idas || []), { t: ahora, ms: ahora - t }].filter((x) => ahora - x.t < 60000).slice(-20)
  })
}
function navOrden(ruta, datos) {
  nav.lote = null // lo que se escriba después va en otro envío, detrás de esta orden
  nav.rapidoHasta = Date.now() + 3000
  nav.estadoEn = 0
  nav.cola = nav.cola
    .then(() => (/\/(clic|tecla)$/.test(ruta) ? navMedirIda(api('POST', ruta, datos)) : api('POST', ruta, datos)))
    .then(() => !nav.ventana && navAviso(''))
    .catch((e) => navAviso(e.message))
  return nav.cola
}
async function navCuadro() {
  const r = await fetch(`/api/navegador/captura?t=${Date.now()}`, { cache: 'no-store' })
  if (r.status === 401) return mostrarLogin()
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error || `Error ${r.status}`)
  const url = URL.createObjectURL(await r.blob())
  const img = $('#nav-img')
  await new Promise((listo) => {
    img.onload = img.onerror = listo
    img.src = url
  })
  if (nav.urlImg) URL.revokeObjectURL(nav.urlImg)
  nav.urlImg = url
}
// Videos, música y videollamadas (1.34): el panel es un navegador en el SERVIDOR que manda imágenes; no tiene sonido
// ni usa la cámara o el micrófono de la persona. Esos sitios se abren en su computadora (window.open → navegador
// predeterminado en la app de escritorio; pestaña nueva en un navegador normal).
const RX_SITIO_MEDIOS = /^https?:\/\/([a-z0-9-]+\.)*(youtube\.com\/(watch|shorts|live)|youtu\.be\/|meet\.google\.com\/[a-z]|zoom\.us\/[jw]|([a-z0-9-]+\.)?zoom\.us\/[jw]|teams\.microsoft\.com\/|teams\.live\.com\/|vimeo\.com\/\d|twitch\.tv\/[a-z0-9_]|tiktok\.com\/@|open\.spotify\.com\/|music\.youtube\.com\/|facebook\.com\/(watch|reel)|instagram\.com\/reels?\/|whereby\.com\/[a-z]|meet\.jit\.si\/[a-z])/i
const esSitioDeMedios = (url) => RX_SITIO_MEDIOS.test(String(url || ''))
function navAbrirAfuera(url = nav.url) {
  if (!/^https?:\/\//i.test(url || '')) return navAviso('Primero abre una página.')
  window.open(url, '_blank', 'noopener')
  navAviso('Abierto en tu computadora: allá sí hay sonido, video y cámara.')
  setTimeout(() => { if ($('#nav-aviso').textContent.startsWith('Abierto en tu computadora')) navAviso('') }, 5000)
}
function navPintarEstado(e) {
  const entrada = $('#nav-url')
  nav.url = e.url
  $('#nav-afuera').disabled = !/^https?:/i.test(e.url || '')
  if (!e.ventana && esSitioDeMedios(e.url) && nav.avisoMedios !== e.url) {
    nav.avisoMedios = e.url
    navAviso('Esta página tiene video, sonido o llamadas: aquí no se oye ni se usa tu cámara (este panel es un navegador en el servidor).', { texto: 'Abrir en mi computadora', accion: () => navAbrirAfuera(e.url) })
  }
  if (document.activeElement !== entrada) entrada.value = e.url === 'about:blank' ? '' : e.url
  $('#nav-candado').innerHTML = e.url.startsWith('https:') ? icono('candado') : ''
  const antes = nav.ventana
  nav.ventana = e.ventana
  $('#nav-ventana').hidden = !e.local
  $('#nav-ventana').classList.toggle('activo', e.ventana)
  $('#nav-ventana').title = e.ventana ? 'Volver a usarlo aquí en el panel' : 'Abrir en una ventana real de Edge/Chrome'
  if (e.ventana) navAviso('Abierto en una ventana real de Edge/Chrome: úsalo allá.', { texto: 'Volver al panel', accion: () => navVentana(false) })
  else if (antes) navAviso('')
  const caja = $('#nav-pestanas')
  caja.replaceChildren(
    ...e.pestanas.map((p, i) => {
      const b = document.createElement('div')
      b.className = 'nav-pestana' + (p.activa ? ' activa' : '')
      b.setAttribute('role', 'tab')
      b.title = p.titulo || p.url
      const t = document.createElement('span')
      t.className = 't'
      t.textContent = p.titulo || (p.url === 'about:blank' ? 'Nueva pestaña' : p.url)
      const x = document.createElement('span')
      x.className = 'x'
      x.textContent = '×'
      x.title = 'Cerrar pestaña'
      x.addEventListener('click', (ev) => {
        ev.stopPropagation()
        navOrden('/api/navegador/pestana', { accion: 'cerrar', indice: i })
      })
      b.append(t, x)
      b.addEventListener('click', () => navOrden('/api/navegador/pestana', { indice: i }))
      return b
    })
  )
  const mas = document.createElement('button')
  mas.className = 'nav-nueva'
  mas.title = 'Pestaña nueva'
  mas.textContent = '+'
  mas.addEventListener('click', () =>
    navOrden('/api/navegador/pestana', { accion: 'nueva' }).then(() => {
      $('#nav-url').value = ''
      $('#nav-url').focus()
    })
  )
  caja.append(mas)
}
// Avisa al servidor del tamaño del panel para que la página lo llene (sin bordes ni letras diminutas).
async function navTamano() {
  const v = $('#nav-vista')
  if (!navVisible() || nav.ventana || !v.clientWidth) return
  const t = `${v.clientWidth}x${v.clientHeight}`
  if (t === nav.ultimoTam) return
  nav.ultimoTam = t
  await navOrden('/api/navegador/tamano', { ancho: v.clientWidth, alto: v.clientHeight })
}
// Tecleo: lo que se escribe mientras la fila está ocupada se junta en un solo envío (rápido aunque la red sea lenta),
// siempre en orden con Enter, Tab y demás teclas.
function navTexto(texto) {
  if (nav.lote) return void (nav.lote.texto += texto)
  const lote = (nav.lote = { texto })
  nav.rapidoHasta = Date.now() + 3000
  nav.cola = nav.cola
    .then(() => {
      if (nav.lote === lote) nav.lote = null
      return navMedirIda(api('POST', '/api/navegador/teclear', { texto: lote.texto }))
    })
    .catch((e) => navAviso(e.message))
}
async function verNavegador() {
  const ciclo = ++nav.ciclo // si se vuelve a abrir, el ciclo viejo se detiene
  nav.ultimoTam = ''
  await navTamano()
  // Vista en vivo: el servidor manda un cuadro cada vez que la página cambia (sin pedir capturas). Si no se puede
  // (servidor viejo, red), se vuelve a las capturas una por una.
  const img = $('#nav-img')
  nav.enVivo = true
  img.onload = null
  const enVivo = () => {
    nav.enVivo = true
    nav.videoEn = Date.now()
    img.src = `/api/navegador/video?t=${Date.now()}`
  }
  img.onerror = () => (nav.enVivo = false)
  enVivo()
  while (ciclo === nav.ciclo && navVisible()) {
    try {
      // Se cortó la vista en vivo (p. ej. el navegador aún se estaba abriendo): se reintenta cada 5 s.
      // También si en 5 s no llegó ningún cuadro (el navegador no siempre avisa que la transmisión terminó).
      if ((!nav.enVivo || !img.naturalWidth) && !document.hidden && Date.now() - nav.videoEn > 5000) enVivo()
      if (!document.hidden && Date.now() - nav.estadoEn > 1500) {
        nav.estadoEn = Date.now()
        navPintarEstado(await api('GET', '/api/navegador/estado'))
        // La página no tiene el tamaño del panel (p. ej. el aviso llegó mientras el navegador se abría): se repite.
        const im = $('#nav-img')
        const vv = $('#nav-vista')
        if (!nav.ventana && im.naturalWidth && vv.clientWidth && (Math.abs(im.naturalWidth - vv.clientWidth) > 8 || Math.abs(im.naturalHeight - vv.clientHeight) > 8) && Date.now() - (nav.tamEn || 0) > 5000) {
          nav.tamEn = Date.now()
          nav.ultimoTam = ''
          navTamano()
        }
      }
      if (!nav.enVivo && !document.hidden) await navCuadro()
      if (!document.hidden && esAdminRol(yo?.usuario?.rol) && Date.now() - (nav.medidaEn || 0) > 2000) {
        nav.medidaEn = Date.now()
        navPintarMedida(await api('GET', '/api/navegador/diagnostico').catch(() => null))
      }
    } catch (e) {
      navAviso(e.message)
      await esperar(2000)
    }
    await esperar(nav.enVivo ? 300 : document.hidden ? 1000 : Date.now() < nav.rapidoHasta ? 120 : 700)
  }
  if (ciclo === nav.ciclo) img.removeAttribute('src') // al salir del panel se corta la transmisión
}
// Una línea con lo medido: imágenes que llegan, lo que se pierde, lo que tarda un clic (aquí y en el servidor) y el
// servidor. Sirve para saber qué arreglar cuando «va lento».
function navPintarMedida(d) {
  const p = $('#nav-medida')
  if (!d) return void (p.hidden = true)
  const idas = (nav.idas || []).filter((x) => Date.now() - x.t < 60000)
  const ida = idas.length ? Math.round(idas.reduce((s, x) => s + x.ms, 0) / idas.length) : null
  const v = d.video
  const s = d.servidor
  const gb = (mb) => (mb / 1024).toFixed(1)
  const lento = (cond, txt) => (cond ? `<span class="lento">${txt}</span>` : txt)
  const partes = [
    `Imágenes ${v.enviadasPorSegundo}/s`,
    lento(v.perdidas >= 30, `perdidas ${v.perdidas}%`),
    `${v.kbPorSegundo} KB/s`,
    ida === null ? 'respuesta: sin clics en el último minuto' : lento(ida >= 1500, `respuesta ${ida} ms`) + (d.ordenes.promedioMs === null ? '' : ` (servidor ${d.ordenes.promedioMs} ms)`),
    `servidor: memoria libre ${gb(s.memoriaLibreMB)} de ${gb(s.memoriaTotalMB)} GB` + (s.carga ? `, carga ${s.carga}/${s.nucleos}` : ''),
  ]
  p.innerHTML = `${partes.join(' · ')} — <b>${esc(d.causa)}</b>`
  p.title = 'Medición de los últimos 10 segundos (solo la ven admin y dev).'
  p.hidden = false
}
new ResizeObserver(() => {
  clearTimeout(nav.relojTam)
  nav.relojTam = setTimeout(navTamano, 300)
}).observe($('#nav-vista'))

$('#nav-afuera').addEventListener('click', () => navAbrirAfuera())
$('#nav-form').addEventListener('submit', (e) => {
  e.preventDefault()
  let t = $('#nav-url').value.trim()
  if (!t) return
  // Como en cualquier navegador: si no parece dirección, se busca.
  if (/\s/.test(t) || !/^[a-z]+:\/\/|^[\w-]+(\.[\w-]+)+([:/?#]|$)|^localhost([:/]|$)/i.test(t)) t = `https://www.bing.com/search?q=${encodeURIComponent(t)}`
  $('#nav-url').blur()
  navOrden('/api/navegador/ir', { url: t })
})
$('#nav-url').addEventListener('focus', (e) => e.target.select())
$('#nav-atras').addEventListener('click', () => navOrden('/api/navegador/historial', { accion: 'atras' }))
$('#nav-adelante').addEventListener('click', () => navOrden('/api/navegador/historial', { accion: 'adelante' }))
$('#nav-recargar').addEventListener('click', () => navOrden('/api/navegador/historial', { accion: 'recargar' }))
async function navVentana(visible) {
  navAviso(visible ? 'Abriendo la ventana…' : '')
  await navOrden('/api/navegador/ventana', { visible })
  nav.ultimoTam = ''
  if (!visible) navTamano()
}
$('#nav-ventana').addEventListener('click', () => navVentana(!nav.ventana))

// Punto de la página bajo el ratón (la imagen se ajusta al panel sin deformarse).
function navPunto(e) {
  const img = $('#nav-img')
  const r = img.getBoundingClientRect()
  if (!img.naturalWidth) return null
  const escala = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight)
  const x = (e.clientX - r.left) / escala
  const y = (e.clientY - r.top) / escala
  if (x < 0 || y < 0 || x > img.naturalWidth || y > img.naturalHeight) return null
  return { x: Math.round(x), y: Math.round(y) }
}
const navTeclado = () => {
  $('#nav-teclado').focus({ preventScroll: true })
  $('#nav-vista').classList.add('enfocada')
}
$('#nav-teclado').addEventListener('blur', () => $('#nav-vista').classList.remove('enfocada'))
$('#nav-img').addEventListener('click', (e) => {
  const p = navPunto(e)
  navTeclado()
  if (p) navOrden('/api/navegador/clic', { ...p, veces: Math.min(e.detail || 1, 3) })
})
$('#nav-img').addEventListener('contextmenu', (e) => {
  e.preventDefault()
  const p = navPunto(e)
  if (p) navOrden('/api/navegador/clic', { ...p, boton: 'right' })
})
$('#nav-img').addEventListener('mousemove', (e) => {
  // Pasar el ratón por encima (menús que se abren al pasar): como mucho 4 veces por segundo.
  if (Date.now() - (nav.movidoEn || 0) < 250) return
  const p = navPunto(e)
  if (!p) return
  nav.movidoEn = Date.now()
  api('POST', '/api/navegador/mover', p).catch(() => {})
})
$('#nav-vista').addEventListener(
  'wheel',
  (e) => {
    e.preventDefault()
    const p = navPunto(e) || { x: 10, y: 10 }
    const f = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 600 : 1
    nav.rueda = { x: p.x, y: p.y, dx: (nav.rueda?.dx || 0) + e.deltaX * f, dy: (nav.rueda?.dy || 0) + e.deltaY * f }
    if (nav.relojRueda) return
    nav.relojRueda = setTimeout(() => {
      const r = nav.rueda
      nav.rueda = nav.relojRueda = null
      navOrden('/api/navegador/rueda', r)
    }, 70)
  },
  { passive: false }
)
// Teclado directo: las letras (y lo pegado) llegan por «input»; las teclas especiales y atajos por «keydown».
const NAV_ESPECIALES = new Set(['Enter', 'Backspace', 'Tab', 'Delete', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'F5'])
$('#nav-teclado').addEventListener('keydown', (e) => {
  if (e.isComposing) return
  const atajo = (e.ctrlKey || e.metaKey) && !e.altKey
  if (atajo && e.key.toLowerCase() === 'v') return // pegar: llega por «input»
  if (atajo && e.key.length === 1) {
    e.preventDefault()
    return navOrden('/api/navegador/tecla', { tecla: `ControlOrMeta+${e.key.toLowerCase()}` })
  }
  if (!NAV_ESPECIALES.has(e.key)) return
  e.preventDefault()
  if (e.key === 'F5') return navOrden('/api/navegador/historial', { accion: 'recargar' })
  const mods = [atajo && 'ControlOrMeta', e.shiftKey && 'Shift', e.altKey && 'Alt'].filter(Boolean)
  navOrden('/api/navegador/tecla', { tecla: [...mods, e.key].join('+') })
})
$('#nav-teclado').addEventListener('input', (e) => {
  const texto = e.target.value
  if (!texto || e.isComposing) return
  e.target.value = ''
  navTexto(texto)
})
$('#nav-teclado').addEventListener('compositionend', (e) => {
  const texto = e.target.value
  e.target.value = ''
  if (texto) navTexto(texto)
})

// ---------- navegador a un lado del Chat (1.32.9): como el de Claude ----------
// El mismo navegador (.nav-marco) se muda a una columna del Chat: se ve en vivo lo que hace la IA y se puede usar,
// sin dejar de chatear. Se abre solo cuando la IA usa el navegador (o «mi WhatsApp», que vive ahí).
const RX_WA_MIO = /"puesto"\s*:\s*"(m[ií]o|mi whatsapp|personal|el m[ií]o|navegador|mi navegador|yo)"/i
const usaSuNavegador = (ev) => /^navegador_/.test(ev.nombre || '') || (!yo?.whatsapp_propio && /^whatsapp_/.test(ev.nombre || '') && RX_WA_MIO.test(ev.args || ''))
function abrirNavEnChat() {
  if (!yo?.usuario?.puede_navegador) return
  nav.enChat = true
  const marco = $('.nav-marco')
  if (marco.parentElement !== $('#chat-nav')) $('#chat-nav').append(marco)
  $('#chat-nav').hidden = $('#chat-nav-borde').hidden = false
  $('#ver-nav').classList.add('activo')
  if (!$('#p-chat').hidden) verNavegador()
}
function cerrarNavEnChat() {
  nav.enChat = false
  nav.cerradoEn = Date.now()
  $('#chat-nav').hidden = $('#chat-nav-borde').hidden = true
  $('#ver-nav').classList.remove('activo')
  $('#p-navegador').append($('.nav-marco'))
}
// Solo: si la persona lo cerró hace poco, no se vuelve a abrir; si está en la pestaña Navegador, ya lo ve.
function navSolo() {
  if (nav.enChat || !$('#p-navegador').hidden || Date.now() - (nav.cerradoEn || 0) < 120000) return
  abrirNavEnChat()
}
$('#ver-nav').addEventListener('click', () => (nav.enChat ? cerrarNavEnChat() : abrirNavEnChat()))
$('#chat-nav-cerrar').addEventListener('click', cerrarNavEnChat)
$('#chat-nav-grande').addEventListener('click', () => $('.pestanas button[data-pestana="navegador"]').click())
{
  const guardado = localStorage.getItem('ancho-nav')
  if (/^\d+px$/.test(guardado || '')) $('#p-chat').style.setProperty('--ancho-nav', guardado)
}
$('#chat-nav-borde').addEventListener('pointerdown', (e) => {
  const borde = e.currentTarget
  borde.setPointerCapture(e.pointerId)
  borde.classList.add('arrastrando')
  const caja = $('#p-chat').getBoundingClientRect()
  const mover = (ev) => {
    const px = Math.round(Math.min(caja.width * 0.75, Math.max(320, caja.right - ev.clientX)))
    $('#p-chat').style.setProperty('--ancho-nav', `${px}px`)
  }
  borde.addEventListener('pointermove', mover)
  borde.addEventListener(
    'pointerup',
    () => {
      borde.removeEventListener('pointermove', mover)
      borde.classList.remove('arrastrando')
      localStorage.setItem('ancho-nav', $('#p-chat').style.getPropertyValue('--ancho-nav'))
    },
    { once: true },
  )
})

// ---------- mi PC ----------
$('#pc-token').addEventListener('click', async () => {
  if (!confirm('Generar una llave nueva invalida la anterior. ¿Seguir?')) return
  try {
    const { token } = await api('POST', '/api/pc/token', {})
    const pre = $('#pc-comando')
    pre.hidden = false
    pre.textContent = `node agente-pc.js --servidor ${location.origin} --llave ${token}`
  } catch (e) {
    alert(e.message)
  }
})
$('#pc-conectar').addEventListener('click', async () => {
  try {
    const { token } = await api('POST', '/api/pc/token', {})
    await escritorio.conectarPC({ servidor: location.origin, llave: token, confirmar: $('#pc-confirmar').checked })
    setTimeout(refrescarYo, 1500)
  } catch (e) {
    alert(e.message)
  }
})
$('#pc-automatico').addEventListener('change', async (e) => {
  try {
    await api('PUT', '/api/yo/pc-automatico', { activo: e.target.checked })
    yo.usuario.pc_automatico = e.target.checked
  } catch (err) {
    e.target.checked = !e.target.checked
    alert(err.message)
  }
})
$('#pc-desconectar').addEventListener('click', async () => {
  await escritorio.desconectarPC()
  setTimeout(refrescarYo, 500)
})
$('#form-clave').addEventListener('submit', async (e) => {
  e.preventDefault()
  const f = new FormData(e.target)
  try {
    await api('POST', '/api/clave', { actual: f.get('actual'), nueva: f.get('nueva') })
    e.target.reset()
    alert('Contraseña cambiada.')
  } catch (err) {
    alert(err.message)
  }
})

// ---------- administración ----------
$$('.sub-pestanas button').forEach((b) => b.addEventListener('click', () => abrirAdmin(b.dataset.sub)))
async function abrirAdmin(sub) {
  $$('.sub-pestanas button').forEach((x) => x.classList.toggle('activa', x.dataset.sub === sub))
  // Cada apertura pinta en su propia caja: si se abre otra sub-pestaña antes de que termine de cargar,
  // la vieja queda fuera de la página y no pisa a la nueva.
  const c = document.createElement('div')
  c.innerHTML = '<p class="tenue">Cargando…</p>'
  $('#admin-contenido').replaceChildren(c)
  try {
    await ({ asistentes: adminAsistentes, usuarios: adminUsuarios, autorizaciones: adminAutorizaciones, puestos: adminPuestos, conocimiento: adminConocimiento, skills: adminSkills, respuestas: adminRespuestas, reglas: adminReglas, conversaciones: adminConversaciones })[sub](c)
  } catch (e) {
    c.innerHTML = `<p class="error">${esc(e.message)}</p>`
  }
}

async function adminAutorizaciones(c) {
  const filas = await api('GET', '/api/admin/autorizaciones')
  c.innerHTML = `<div class="tarjeta"><h3>Registro de autorizaciones</h3>
    <div class="lista-alta"><table><thead><tr><th>Resultado</th><th>Solicitó</th><th>Conversación</th><th>Obrero</th><th>Detalle</th><th>Solicitada</th><th>Contestada</th><th>Vence</th><th>Autorizó</th><th>Aviso WhatsApp preparado</th></tr></thead><tbody>
    ${filas.map((a) => `<tr><td>${esc(a.resultado)}</td><td>${esc(a.solicitante)}</td><td>${a.conversacion_id}</td><td>${esc(a.obrero)}</td><td>${esc(a.detalle)}</td><td>${esc(a.solicitada)}</td><td>${esc(a.contestada || '')}</td><td>${esc(a.vence)}</td><td>${esc(a.autorizador || '')}</td><td>${esc(a.aviso_whatsapp || 'Sin destino configurado')}</td></tr>`).join('') || '<tr><td colspan="10" class="tenue">Aún no hay autorizaciones.</td></tr>'}
    </tbody></table></div></div>`
}

async function adminUsuarios(c) {
  const [usuarios, paquetes, skills] = await Promise.all([api('GET', '/api/admin/usuarios'), api('GET', '/api/admin/paquetes'), api('GET', '/api/admin/skills')])
  c.innerHTML = `
    <div class="tarjeta"><h3>Nuevo usuario</h3>
      <form id="f-usuario" class="fila">
        <input name="usuario" placeholder="usuario" required>
        <input name="nombre" placeholder="Nombre" required>
        <input name="clave" type="password" placeholder="Contraseña inicial (8+)" required autocomplete="new-password">
        <select name="rol"><option value="miembro">usuario normal</option><option value="admin">admin</option>${yo.usuario.rol === 'dev' ? '<option value="dev">dev</option>' : ''}</select>
        <input name="tope" type="number" step="0.5" value="2" style="width:6rem" title="Tope diario USD">
        <label><input type="checkbox" name="pc"> PC</label>
        <label><input type="checkbox" name="puede_autorizar"> puede autorizar</label>
        <button class="primario">Crear</button>
      </form></div>
    <div class="tarjeta"><h3>Usuarios</h3><p class="tenue">En «Puede ver» elige qué partes de LabCel usa cada quien: lo que elijas aquí manda sobre su puesto. Ventanas y Administración son solo de administradores. El WhatsApp no se elige aquí: es el de su puesto o, sin puesto, el suyo. Clic en un paquete o skill para darlo o quitarlo.</p>
      <table><thead><tr><th>Usuario</th><th>Tope/día</th><th>Hoy</th><th>Puede ver</th><th>Paquetes de conocimiento</th><th>Skills</th></tr></thead>
      <tbody>${usuarios
        .map(
          (u) => `<tr data-id="${u.id}">
          <td><strong>${esc(u.nombre)}</strong><br><small class="tenue">${esc(u.usuario)}${u.rol === 'dev' || u.id === yo.usuario.id ? ` · ${esc(u.rol)}` : ''}</small><br>
            ${u.rol === 'dev' || u.id === yo.usuario.id ? '' : `<select data-rol aria-label="Rol de ${esc(u.nombre)}" title="Un admin ve Ventanas, Administración y todo lo demás; un usuario normal, lo de sus puestos"><option value="miembro">usuario normal</option><option value="admin" ${u.rol === 'admin' ? 'selected' : ''}>admin</option></select><br>`}
            <input data-wa value="${esc(u.whatsapp || '')}" placeholder="WhatsApp con lada" inputmode="tel" title="Para sus recordatorios de pendientes (p. ej. 5218112345678)" style="width:11rem"><br>
            ${u.rol !== 'dev' || yo.usuario.rol === 'dev' ? `<button class="enlace" data-clave>Nueva contraseña</button> · ` : ''}<button class="enlace" data-borrar>borrar</button>
            <form data-f-clave class="fila" hidden><input name="clave" type="password" minlength="8" required placeholder="Nueva (8+)" autocomplete="new-password" style="width:11rem"><button>Guardar</button></form></td>
          <td><input type="number" step="0.5" value="${u.tope_diario_usd}" data-tope style="width:5rem"></td>
          <td>${u.gasto_hoy}</td>
          <td class="u-ve">${chipsPersona(u, esc)}
              <label title="Dar el sí cuando la IA va a mandar, publicar o borrar algo"><input type="checkbox" data-autorizar ${u.puede_autorizar ? 'checked' : ''}> puede autorizar</label></td>
          <td><div class="chips">${esAdminRol(u.rol) ? '<span class="tenue">todos</span>' : paquetes.map((p) => `<span class="chip ${u.paquetes.includes(p.id) ? 'si' : ''}" data-paq="${p.id}">${esc(p.nombre)}</span>`).join('')}</div></td>
          <td><div class="chips">${esAdminRol(u.rol) ? '<span class="tenue">todas</span>' : [`<span class="chip ${u.skills.includes('*') ? 'si' : ''}" data-skill="*">todas</span>`, ...skills.map((s) => `<span class="chip ${u.skills.includes(s.nombre) ? 'si' : ''}" data-skill="${esc(s.nombre)}">${esc(s.nombre)}</span>`)].join('')}</div></td>
        </tr>`,
        )
        .join('')}</tbody></table></div>`
  $('#f-usuario', c).addEventListener('submit', async (e) => {
    e.preventDefault()
    const f = new FormData(e.target)
    try {
      await api('POST', '/api/admin/usuarios', { usuario: f.get('usuario'), nombre: f.get('nombre'), clave: f.get('clave'), rol: f.get('rol'), tope: f.get('tope'), pc: !!f.get('pc'), puede_autorizar: !!f.get('puede_autorizar') })
      abrirAdmin('usuarios')
    } catch (err) {
      alert(err.message)
    }
  })
  $$('tr[data-id]', c).forEach((tr) => {
    const id = tr.dataset.id
    $('[data-rol]', tr)?.addEventListener('change', async (e) => {
      await api('PATCH', `/api/admin/usuarios/${id}`, { rol: e.target.value }).catch((er) => alert(er.message))
      abrirAdmin('usuarios')
    })
    $('[data-tope]', tr).addEventListener('change', (e) => api('PATCH', `/api/admin/usuarios/${id}`, { tope: e.target.value }))
    $('[data-wa]', tr).addEventListener('change', (e) => api('PATCH', `/api/admin/usuarios/${id}`, { whatsapp: e.target.value }).catch((er) => alert(er.message)))
    $('.u-ve', tr).addEventListener('click', async (e) => {
      const b = e.target.closest('[data-ver], [data-ve-puesto]')
      if (!b || b.disabled) return
      b.disabled = true
      try {
        const persona = usuarios.find((x) => String(x.id) === id)
        persona.vista = await api('POST', `/api/admin/usuarios/${id}/seccion`, b.dataset.ver ? { seccion: b.dataset.ver, dar: !b.classList.contains('si') } : { seccion: null })
        $('[data-ve]', tr).outerHTML = chipsPersona(persona, esc)
        if (Number(id) === yo.usuario.id) refrescarYo()
      } catch (er) {
        b.disabled = false
        alert(er.message)
      }
    })
    $('[data-autorizar]', tr).addEventListener('change', (e) => api('PATCH', `/api/admin/usuarios/${id}`, { autorizar: e.target.checked }))
    $('[data-clave]', tr)?.addEventListener('click', () => {
      const f = $('[data-f-clave]', tr)
      f.hidden = !f.hidden
      if (!f.hidden) f.clave.focus()
    })
    $('[data-f-clave]', tr).addEventListener('submit', async (e) => {
      e.preventDefault()
      const mia = Number(id) === yo.usuario.id
      try {
        await api('PATCH', `/api/admin/usuarios/${id}`, { clave: e.target.clave.value })
        e.target.reset()
        e.target.hidden = true
        alert(mia ? 'Contraseña cambiada. Vuelve a entrar con la nueva.' : 'Contraseña cambiada. Esa persona tiene que volver a entrar con la nueva.')
        if (mia) location.reload()
      } catch (err) {
        alert(err.message)
      }
    })
    $('[data-borrar]', tr).addEventListener('click', async () => {
      if (confirm('¿Borrar este usuario y sus conversaciones? No se puede deshacer.')) {
        await api('DELETE', `/api/admin/usuarios/${id}`).catch((e) => alert(e.message))
        abrirAdmin('usuarios')
      }
    })
    $$('[data-paq]', tr).forEach((ch) =>
      ch.addEventListener('click', async () => {
        const dar = !ch.classList.contains('si')
        await api('POST', '/api/admin/permisos', { usuarioId: id, paqueteId: ch.dataset.paq, dar })
        ch.classList.toggle('si', dar)
      }),
    )
    $$('[data-skill]', tr).forEach((ch) =>
      ch.addEventListener('click', async () => {
        const dar = !ch.classList.contains('si')
        await api('POST', '/api/admin/permisos', { usuarioId: id, skill: ch.dataset.skill, dar })
        ch.classList.toggle('si', dar)
      }),
    )
  })
}

async function adminConocimiento(c) {
  const paquetes = await api('GET', '/api/admin/paquetes')
  c.innerHTML = `
    <div class="tarjeta"><h3>Paquetes de conocimiento</h3>
      <p class="tenue">Un paquete junta los chats y documentos que TÚ decides compartir (p. ej. «SUBS», «Bancos»). Luego se lo das a cada persona en Usuarios. Solo eso podrá leer su asistente.</p>
      <form id="f-paq" class="fila"><input name="nombre" placeholder="Nombre del paquete" required><input name="descripcion" placeholder="Descripción"><button class="primario">Crear</button></form>
      <table><thead><tr><th>Paquete</th><th>Docs</th><th>Trozos</th><th></th></tr></thead><tbody>
      ${paquetes.map((p) => `<tr><td><strong>${esc(p.nombre)}</strong><br><small class="tenue">${esc(p.descripcion)}</small>${p.resumen ? `<details><summary class="tenue">resumen</summary>${md(p.resumen)}</details>` : ''}</td><td>${p.documentos ? `<button class="enlace" data-ver-docs="${p.id}" title="Ver y leer lo que tiene">${p.documentos} · ver</button>` : '0'}</td><td>${p.trozos}</td>
        <td><button data-resumir="${p.id}">Resumir</button> <button class="enlace" data-borrar-paq="${p.id}">borrar</button></td></tr>
        <tr hidden data-docs-de="${p.id}"><td colspan="4"></td></tr>`).join('')}
      </tbody></table></div>
    <div class="tarjeta"><h3>Agregar a un paquete</h3>
      <div class="fila">Paquete destino: <select id="destino">${paquetes.map((p) => `<option value="${p.id}">${esc(p.nombre)}</option>`).join('')}</select></div>

      <h4>Archivos (PDF, Word, Excel, PowerPoint, fotos)</h4>
      <p class="tenue">Manuales, listas de precios, políticas, fotos de documentos… Se pasan a texto y el asistente los consulta. Las fotos y PDF escaneados los lee el modelo lector (cuesta centavos, una sola vez). Si subes otra vez un archivo con el mismo nombre, se reemplaza.</p>
      <input type="file" id="archivos-paq" multiple accept="${ACEPTA}">
      <div id="estado-archivos" class="tenue"></div>

      <h4>Chats de Claude (claude.ai)</h4>
      <ol class="tenue">
        <li>En Claude: <a href="https://claude.ai/settings/data-privacy-controls" target="_blank" rel="noopener">Configuración → Privacidad → Exportar datos</a>. Llega un correo con un .zip.</li>
        <li>Ábrelo aquí (no hace falta descomprimirlo). El archivo NO se sube: se lee en esta pantalla.</li>
        <li>Marca solo los chats que quieres compartir e importa. Si vuelves a importar un chat, se actualiza.</li>
      </ol>
      <input type="file" id="zip-claude" accept=".zip,.json">
      <div class="fila"><input id="filtro-chats" placeholder="Buscar en títulos" hidden><button id="todos-chats" hidden>Marcar visibles</button></div>
      <div id="chats" class="lista-alta"></div>
      <button id="importar-chats" class="primario" hidden>Importar chats seleccionados</button>

      <h4>Sesiones de Claude Code ${escritorio ? 'de esta computadora' : 'del servidor'}</h4>
      <div class="fila"><input id="filtro-ses" placeholder="Filtrar por proyecto o texto"><button id="cargar-ses">Ver sesiones</button></div>
      <div id="sesiones" class="lista-alta"></div>
      <button id="importar-ses" class="primario" hidden>Importar sesiones seleccionadas</button>

      <h4>O pega texto</h4>
      <input id="titulo-txt" placeholder="Título" style="width:100%;margin-bottom:.4rem">
      <textarea id="texto-txt" rows="4" style="width:100%" placeholder="Notas, decisiones, reglas…"></textarea>
      <button id="importar-txt">Agregar texto</button>
      <p id="res-imp" class="tenue"></p></div>
    <div class="tarjeta" id="conectar-claude"><h3>Conectar Claude (se sube solo)</h3>
      <p class="tenue"><strong>Claude Code:</strong> cada sesión se sube sola a un paquete al terminar las respuestas (a lo más cada 15 min) y al cerrarla, aunque esta app esté cerrada. <strong>Claude normal (claude.ai, app y celular):</strong> se agrega LabCel como conector; ahí le dices «guarda esto en LabCel» o «busca en LabCel». En los dos, las llaves y contraseñas se tapan.</p>
      <div id="lista-conexiones"></div>
      <form id="f-conexion" class="columna">
        <div class="fila">
          <select name="tipo"><option value="code">Claude Code</option><option value="ai">Claude normal (claude.ai)</option></select>
          <input name="nombre" placeholder="Nombre (p. ej. «Mac de Juan»)" required>
          <select name="paquete">${paquetes.map((p) => `<option value="${p.id}">${esc(p.nombre)}</option>`).join('')}</select>
        </div>
        <textarea name="proyectos" rows="2" placeholder="Solo estos proyectos de Claude Code (una palabra de la carpeta por línea, p. ej. «pruebas»). Vacío = todos."></textarea>
        <div><button class="primario">Crear conexión</button></div>
      </form>
      <div id="nueva-conexion"></div></div>`
  const destino = () => $('#destino', c).value
  const importar = async (cuerpo) => {
    if (!destino()) return alert('Primero crea un paquete.')
    try {
      const r = await api('POST', `/api/admin/paquetes/${destino()}/importar`, cuerpo)
      $('#res-imp', c).textContent = `Importado: ${r.documentos} documentos, ${r.trozos} trozos.`
      return r
    } catch (e) {
      alert(e.message)
    }
  }
  // Sube en tandas para no mandar archivos gigantes de una vez.
  const importarDocs = async (docs) => {
    let total = 0
    for (let i = 0; i < docs.length; i += 40) {
      const r = await importar({ documentos: docs.slice(i, i + 40).map(({ origen, titulo, texto }) => ({ origen, titulo, texto })) })
      if (!r) return
      total += r.documentos
      $('#res-imp', c).textContent = `Importando… ${total} de ${docs.length}`
    }
    $('#res-imp', c).textContent = `Listo: ${total} importados.`
    setTimeout(() => abrirAdmin('conocimiento'), 1500)
  }
  $('#f-paq', c).addEventListener('submit', async (e) => {
    e.preventDefault()
    const f = new FormData(e.target)
    await api('POST', '/api/admin/paquetes', { nombre: f.get('nombre'), descripcion: f.get('descripcion') }).catch((er) => alert(er.message))
    abrirAdmin('conocimiento')
  })
  $$('[data-resumir]', c).forEach((b) =>
    b.addEventListener('click', async () => {
      b.disabled = true
      b.textContent = 'Resumiendo…'
      await api('POST', `/api/admin/paquetes/${b.dataset.resumir}/resumir`, {}).catch((e) => alert(e.message))
      abrirAdmin('conocimiento')
    }),
  )
  // Ver lo que tiene un paquete (p. ej. las sesiones de Claude Code que se suben solas) y leer cada una completa.
  const cuando = (t) => (t ? new Date(t.replace(' ', 'T') + 'Z').toLocaleString() : '')
  $$('[data-ver-docs]', c).forEach((b) =>
    b.addEventListener('click', async () => {
      const fila = $(`[data-docs-de="${b.dataset.verDocs}"]`, c)
      if (!fila.hidden) return (fila.hidden = true)
      fila.hidden = false
      const celda = fila.firstElementChild
      celda.innerHTML = '<p class="tenue">Cargando…</p>'
      const docs = await api('GET', `/api/admin/paquetes/${b.dataset.verDocs}/documentos`).catch((e) => (celda.textContent = e.message))
      if (!Array.isArray(docs)) return
      celda.innerHTML = `<div style="max-height:320px;overflow:auto">${docs
        .map(
          (d) => `<div class="fila" style="justify-content:space-between;border-bottom:1px solid var(--borde,#333);padding:4px 0">
            <span>${d.origen.startsWith('claude-code/') ? '<small class="etiqueta">Claude Code</small> ' : ''}${esc(d.titulo)} <small class="tenue">${esc(cuando(d.importado))}</small></span>
            <span><button class="enlace" data-leer-doc="${d.id}">leer</button> <button class="enlace" data-borrar-doc="${d.id}">quitar</button></span></div>`,
        )
        .join('')}</div><div data-lectura></div>`
      $$('[data-leer-doc]', celda).forEach((l) =>
        l.addEventListener('click', async () => {
          const caja = $('[data-lectura]', celda)
          caja.innerHTML = '<p class="tenue">Cargando…</p>'
          try {
            const d = await api('GET', `/api/admin/documentos/${l.dataset.leerDoc}`)
            caja.innerHTML = `<h4>${esc(d.titulo)}</h4><p class="tenue">${esc(d.paquete)} · ${esc(cuando(d.importado))} · las llaves y contraseñas salen tapadas</p>
              <pre style="white-space:pre-wrap;max-height:480px;overflow:auto">${esc(d.texto)}</pre>`
            caja.scrollIntoView({ behavior: 'smooth', block: 'start' })
          } catch (e) {
            caja.textContent = e.message
          }
        }),
      )
      $$('[data-borrar-doc]', celda).forEach((l) =>
        l.addEventListener('click', async () => {
          if (!confirm('¿Quitar este documento del paquete? Si es una sesión de Claude Code que sigue abierta, vuelve a subirse en su siguiente respuesta.')) return
          await api('DELETE', `/api/admin/documentos/${l.dataset.borrarDoc}`)
          abrirAdmin('conocimiento')
        }),
      )
    }),
  )
  $$('[data-borrar-paq]', c).forEach((b) =>
    b.addEventListener('click', async () => {
      if (confirm('¿Borrar el paquete y todo su contenido importado? No se puede deshacer.')) {
        await api('DELETE', `/api/admin/paquetes/${b.dataset.borrarPaq}`)
        abrirAdmin('conocimiento')
      }
    }),
  )

  // --- claude.ai ---
  let chats = []
  const pintarChats = () => {
    const f = $('#filtro-chats', c).value.toLowerCase()
    $('#chats', c).innerHTML = chats
      .map((ch, i) => (!f || ch.titulo.toLowerCase().includes(f) ? `<label class="sesion"><input type="checkbox" data-i="${i}"><span>${esc(ch.titulo)}<small>${esc(String(ch.fecha).slice(0, 10))} · ${ch.mensajes} mensajes</small></span></label>` : ''))
      .join('')
  }
  $('#zip-claude', c).addEventListener('change', async (e) => {
    const archivo = e.target.files[0]
    if (!archivo) return
    $('#chats', c).innerHTML = '<p class="tenue">Leyendo…</p>'
    try {
      let json
      if (/\.zip$/i.test(archivo.name)) {
        const zip = await leerZip(archivo)
        json = await zip.texto('conversations.json')
        if (!json) throw new Error('El .zip no trae conversations.json')
      } else json = await archivo.text()
      chats = chatsDeClaudeAi(json)
      $('#filtro-chats', c).hidden = $('#todos-chats', c).hidden = $('#importar-chats', c).hidden = !chats.length
      pintarChats()
      if (!chats.length) $('#chats', c).innerHTML = '<p class="tenue">No se encontraron chats.</p>'
    } catch (err) {
      $('#chats', c).innerHTML = `<p class="error">${esc(err.message)}</p>`
    }
  })
  $('#filtro-chats', c).addEventListener('input', pintarChats)
  $('#todos-chats', c).addEventListener('click', () => $$('#chats input', c).forEach((i) => (i.checked = true)))
  $('#importar-chats', c).addEventListener('click', () => {
    const elegidos = $$('#chats input:checked', c).map((i) => chats[i.dataset.i])
    if (!elegidos.length) return alert('Marca al menos un chat.')
    importarDocs(elegidos)
  })

  // --- Claude Code ---
  let sesiones = []
  $('#cargar-ses', c).addEventListener('click', async () => {
    try {
      sesiones = escritorio ? await escritorio.listarSesionesClaude() : await api('GET', '/api/admin/claude-sesiones')
    } catch (e) {
      return alert(e.message)
    }
    const f = $('#filtro-ses', c).value.toLowerCase()
    const vis = sesiones.filter((s) => !f || (s.proyecto + ' ' + s.inicio).toLowerCase().includes(f))
    $('#sesiones', c).innerHTML = vis.length
      ? vis.map((s) => `<label class="sesion"><input type="checkbox" value="${esc(s.ruta)}"><span>${esc(s.inicio || '(sin texto)')}<small>${esc(s.proyecto)} · ${esc(String(s.fecha).slice(0, 16).replace('T', ' '))} · ${s.kb} KB</small></span></label>`).join('')
      : '<p class="tenue">No hay sesiones de Claude Code aquí.</p>'
    $('#importar-ses', c).hidden = !vis.length
  })
  $('#importar-ses', c).addEventListener('click', async () => {
    const rutas = $$('#sesiones input:checked', c).map((i) => i.value)
    if (!rutas.length) return alert('Marca al menos una sesión.')
    if (escritorio) importarDocs(await escritorio.leerSesionesClaude(rutas))
    else importar({ rutas }).then(() => setTimeout(() => abrirAdmin('conocimiento'), 1200))
  })
  $('#importar-txt', c).addEventListener('click', () => importar({ titulo: $('#titulo-txt', c).value, texto: $('#texto-txt', c).value }))

  // --- Conectar Claude (gancho de Claude Code y conector de claude.ai) ---
  const caja = $('#conectar-claude', c)
  const TIPO = { code: 'Claude Code', ai: 'claude.ai' }
  const pintarConexiones = async () => {
    const lista = await api('GET', '/api/admin/conexiones')
    const aqui = escritorio?.estadoClaudeCode ? await escritorio.estadoClaudeCode().catch(() => null) : null
    $('#lista-conexiones', caja).innerHTML =
      (lista.length
        ? `<table><thead><tr><th>Conexión</th><th>Paquete</th><th>Usos</th><th>Último uso</th><th></th></tr></thead><tbody>${lista
            .map(
              (x) => `<tr><td><strong>${esc(x.nombre)}</strong><br><small class="tenue">${TIPO[x.tipo]}${x.proyectos ? ` · solo: ${esc(x.proyectos.split('\n').join(', '))}` : ''}</small></td>
              <td>${esc(x.paquete)}</td><td>${x.usos}</td><td>${esc((x.ultimo_uso || '—').slice(0, 16))}</td>
              <td><button class="enlace" data-quitar-con="${x.id}">quitar</button></td></tr>`,
            )
            .join('')}</tbody></table>`
        : '<p class="tenue">Todavía no hay conexiones.</p>') +
      (aqui?.instalado
        ? `<p class="tenue">Claude Code de <strong>esta computadora</strong> ya sube sus sesiones.${aqui.ultima ? ` Última vez: ${esc(aqui.ultima)}` : ''} <button class="enlace" id="quitar-aqui">Quitar de esta computadora</button></p>`
        : '')
    $$('[data-quitar-con]', caja).forEach((b) =>
      b.addEventListener('click', async () => {
        if (!confirm('¿Quitar esta conexión? Su llave deja de servir (lo que ya se subió se queda).')) return
        await api('DELETE', `/api/admin/conexiones/${b.dataset.quitarCon}`)
        pintarConexiones()
      }),
    )
    $('#quitar-aqui', caja)?.addEventListener('click', async () => {
      await escritorio.quitarClaudeCode().catch((e) => alert(e.message))
      pintarConexiones()
    })
  }
  pintarConexiones().catch((e) => ($('#lista-conexiones', caja).innerHTML = `<p class="error">${esc(e.message)}</p>`))
  const formCon = $('#f-conexion', caja)
  const verProyectos = () => (formCon.proyectos.hidden = formCon.tipo.value !== 'code')
  formCon.tipo.addEventListener('change', verProyectos)
  formCon.addEventListener('submit', async (e) => {
    e.preventDefault()
    if (!paquetes.length) return alert('Primero crea un paquete.')
    const f = new FormData(formCon)
    const tipo = f.get('tipo')
    let r
    try {
      r = await api('POST', '/api/admin/conexiones', { tipo, nombre: f.get('nombre'), paquete: f.get('paquete'), proyectos: f.get('proyectos') })
    } catch (er) {
      return alert(er.message)
    }
    formCon.reset()
    verProyectos()
    const sinHttps = location.protocol !== 'https:' && tipo === 'ai'
    $('#nueva-conexion', caja).innerHTML =
      tipo === 'code'
        ? `<div class="aviso"><p><strong>Conexión creada.</strong> Falta instalarla en la computadora donde se usa Claude Code:</p>
          ${escritorio?.instalarClaudeCode ? '<p><button class="primario" id="instalar-aqui">Instalar en esta computadora</button></p>' : ''}
          <p class="tenue">En otra computadora: abre ahí la app de LabCel IA con tu cuenta, crea otra conexión y dale «Instalar en esta computadora». (Cada computadora con su conexión: si una se pierde, se quita sola esa.)</p></div>`
        : `<div class="aviso"><p><strong>Conexión creada.</strong> Copia esta dirección (se muestra solo esta vez; quien la tenga puede leer y guardar en LabCel):</p>
          <p><input id="url-mcp" readonly style="width:100%" value="${esc(`${location.origin}/api/mcp/${r.token}`)}"> <button id="copiar-mcp">Copiar</button></p>
          <ol class="tenue"><li>En claude.ai: <a href="https://claude.ai/customize/connectors" target="_blank" rel="noopener">Personalizar → Conectores</a> → «+» → <strong>Agregar conector personalizado</strong>.</li>
          <li>Nombre: <strong>LabCel IA</strong>. URL: la de arriba. Sin inicio de sesión. Agregar.</li>
          <li>Listo: también aparece en la app de Claude, en el celular y en Claude Code si entra con esa misma cuenta de claude.ai. En un chat: «busca en LabCel…», «guarda esto en LabCel» o «¿en qué va la sesión de Claude Code de …?».</li></ol>
          <p class="tenue">Claude Code que entra con llave de API (sin cuenta de claude.ai): en su terminal, escribe tú mismo (no se lo pegues a una IA, la dirección es la llave):</p>
          <p><input id="cmd-mcp" readonly style="width:100%" value="${esc(`claude mcp add --transport http --scope user labcel ${location.origin}/api/mcp/${r.token}`)}"> <button id="copiar-cmd-mcp">Copiar</button></p>
          ${sinHttps ? '<p class="error">Ojo: claude.ai solo se conecta a servidores en internet con https (como el VPS). Esta dirección no le va a funcionar.</p>' : ''}</div>`
    $('#copiar-mcp', caja)?.addEventListener('click', () => navigator.clipboard.writeText($('#url-mcp', caja).value))
    $('#copiar-cmd-mcp', caja)?.addEventListener('click', () => navigator.clipboard.writeText($('#cmd-mcp', caja).value))
    $('#instalar-aqui', caja)?.addEventListener('click', async (ev) => {
      try {
        await escritorio.instalarClaudeCode(r.token)
        ev.target.replaceWith(Object.assign(document.createElement('strong'), { textContent: 'Instalado. Desde la próxima respuesta de Claude Code se sube solo.' }))
      } catch (er) {
        alert(er.message)
      }
      pintarConexiones()
    })
    pintarConexiones()
  })

  // --- archivos: uno por uno, con su estado ---
  $('#archivos-paq', c).addEventListener('change', async (e) => {
    const archivos = [...e.target.files]
    if (!archivos.length) return
    if (!destino()) return alert('Primero crea un paquete.')
    const caja = $('#estado-archivos', c)
    caja.innerHTML = archivos.map((a, i) => `<div data-arch="${i}">En espera: ${esc(a.name)}</div>`).join('')
    let bien = 0
    for (const [i, archivo] of archivos.entries()) {
      const fila = $(`[data-arch="${i}"]`, caja)
      fila.textContent = `Leyendo ${archivo.name}…`
      try {
        if (archivo.size > MAX_MB_ARCHIVO * 1024 * 1024) throw new Error(`pesa más de ${MAX_MB_ARCHIVO} MB`)
        const r = await api('POST', `/api/admin/paquetes/${destino()}/archivo`, { nombre: archivo.name, datos: await aBase64(archivo) })
        fila.textContent = `Listo: ${archivo.name} · ${r.tipo} · ${r.caracteres.toLocaleString()} caracteres, ${r.trozos} ${r.trozos === 1 ? 'trozo' : 'trozos'}`
        bien++
      } catch (err) {
        fila.innerHTML = `<span class="error">✕ ${esc(archivo.name)}: ${esc(err.message)}</span>`
      }
    }
    e.target.value = ''
    if (bien) caja.insertAdjacentHTML('beforeend', `<p><button id="recargar-paq">Ver paquetes actualizados</button></p>`)
    $('#recargar-paq', caja)?.addEventListener('click', () => abrirAdmin('conocimiento'))
  })
}

async function adminSkills(c) {
  const skills = await api('GET', '/api/admin/skills')
  c.innerHTML = `
    <div class="tarjeta"><h3>Skills (${skills.length})</h3>
      <p class="tenue">Mismo formato que Claude (carpeta con SKILL.md). Sube la carpeta que las contiene (por ejemplo la de skills-equipo) y aparecen aquí. Luego dalas por persona en Usuarios.</p>
      <div class="fila"><label class="boton-archivo">Subir carpeta de skills<input type="file" id="carpeta-skills" webkitdirectory multiple hidden></label><button id="recargar">Recargar</button><span id="res-skills" class="tenue"></span></div>
      <table><tbody>${skills.map((s) => `<tr><td><strong>${esc(s.nombre)}</strong></td><td>${esc(s.descripcion)}</td><td><button data-basar="${esc(s.nombre)}">Basar una nueva</button></td></tr>`).join('')}</tbody></table></div>
    <div class="tarjeta"><h3>Nueva skill</h3>
      <form id="f-skill" style="display:grid;gap:.5rem">
        <input name="nombre" placeholder="nombre-en-minusculas" required>
        <input name="descripcion" placeholder="Cuándo usarla (esto es lo único que ve la cabeza: hazlo claro y corto)" required>
        <textarea name="cuerpo" rows="10" placeholder="Instrucciones paso a paso para el obrero"></textarea>
        <button class="primario">Guardar skill</button>
      </form></div>`
  $('#recargar', c).addEventListener('click', async () => {
    await api('POST', '/api/admin/skills-recargar', {})
    abrirAdmin('skills')
  })
  // Sube solo archivos de texto de cada carpeta que tenga SKILL.md (imágenes y binarios se omiten).
  $('#carpeta-skills', c).addEventListener('change', async (e) => {
    const archivos = [...e.target.files]
    const porCarpeta = new Map()
    for (const a of archivos) {
      const partes = a.webkitRelativePath.split('/')
      const i = partes.lastIndexOf('SKILL.md')
      if (i > 0) porCarpeta.set(partes.slice(0, i).join('/'), partes[i - 1])
    }
    const skillsSubir = []
    for (const [carpeta, nombre] of porCarpeta) {
      const contenido = {}
      for (const a of archivos) {
        if (!a.webkitRelativePath.startsWith(carpeta + '/')) continue
        const rel = a.webkitRelativePath.slice(carpeta.length + 1)
        if (a.size > 300 * 1024 || !/\.(md|txt|py|sh|js|mjs|json|ya?ml|css|html|csv)$/i.test(rel)) continue
        contenido[rel] = await a.text()
      }
      skillsSubir.push({ nombre, archivos: contenido })
    }
    if (!skillsSubir.length) return alert('No encontré carpetas con SKILL.md.')
    try {
      const r = await api('POST', '/api/admin/skills-subir', { skills: skillsSubir })
      $('#res-skills', c).textContent = `Subidas ${r.subidas} skills.`
      setTimeout(() => abrirAdmin('skills'), 1000)
    } catch (err) {
      alert(err.message)
    }
  })
  $$('[data-basar]', c).forEach((b) =>
    b.addEventListener('click', async () => {
      const s = await api('GET', `/api/admin/skills/${encodeURIComponent(b.dataset.basar)}`)
      const f = $('#f-skill', c)
      f.nombre.value = `${s.nombre}-propia`
      f.descripcion.value = s.descripcion
      f.cuerpo.value = s.cuerpo
      f.scrollIntoView()
    }),
  )
  $('#f-skill', c).addEventListener('submit', async (e) => {
    e.preventDefault()
    const f = new FormData(e.target)
    try {
      await api('POST', '/api/admin/skills', { nombre: f.get('nombre'), descripcion: f.get('descripcion'), cuerpo: f.get('cuerpo') })
      abrirAdmin('skills')
    } catch (err) {
      alert(err.message)
    }
  })
}

// ---------- modo dev ----------
async function abrirDev() {
  const c = $('#p-dev')
  c.innerHTML = '<p class="tenue">Cargando…</p>'
  try {
    const [a, reg] = await Promise.all([api('GET', '/api/dev/ajustes'), api('GET', '/api/dev/registro')])
    const llave = (n, etiqueta, ayuda) => `
      <label class="campo">${etiqueta} <small class="tenue">${a.llaves[n] ? `guardada ···${esc(a.llaves[n].termina)} (${esc(a.llaves[n].origen)})` : 'sin llave'}</small>
        <input type="password" data-llave="${n}" placeholder="${a.llaves[n] ? 'Deja vacío para no cambiarla' : ayuda}" autocomplete="off"></label>`
    c.innerHTML = `
      <div class="tarjeta"><h2>Modo dev</h2>
        <p class="tenue">Aquí van TUS llaves y modelos. Se guardan cifradas en este servidor y nunca se muestran completas. El equipo solo usa la app.</p>
        ${a.respaldo ? `<p class="aviso">Ahora mismo decide DeepSeek en lugar de Claude: ${esc(a.respaldo)}.</p>` : ''}
        <label class="fila"><input type="checkbox" id="d-prueba" ${a.modo_prueba ? 'checked' : ''}> <strong>Modo prueba</strong> — respuestas de ejemplo, no gasta nada (para probar pantallas, permisos e importaciones)</label>
        <label class="fila"><input type="checkbox" id="d-ahorro" ${a.ahorro !== false ? 'checked' : ''}> <strong>Modo ahorro</strong> — respuestas cortas, una sola llamada para lo simple, saludos sin IA, menos historial y Claude solo cuando alguien pulsa «A fondo». Gasta ≈ 40–60% menos.</label>
        <label class="fila"><input type="checkbox" id="d-guardadas" ${a.respuestas_guardadas ? 'checked' : ''}> <strong>Respuestas guardadas</strong> — respuestas oficiales que escribe un administrador (Administración → Respuestas guardadas) y se contestan sin IA. Solo para lo que casi no cambia (garantías, políticas); lo que cambia seguido, como horarios o precios, mejor que lo conteste la IA.</label>
        <label class="fila"><input type="checkbox" id="d-solo-consulta" ${a.solo_consulta !== false ? 'checked' : ''}> <strong>Solo consulta</strong> — bloquea cambios de archivos, comandos e instalaciones aunque alguien pueda autorizar.</label>
        <label class="campo">Carpeta compartida de tickets (solo lectura) <input id="d-carpeta-tickets" value="${esc(a.carpeta_tickets || '')}" placeholder="~/tickets-equipo (ruta completa en el servidor)"></label>
      </div>
      <div class="tarjeta"><h3>Llaves</h3>
        ${llave('openrouter', 'OpenRouter (DeepSeek y también Claude)', 'sk-or-v1-…')}
        ${llave('deepseek', 'DeepSeek directo (opcional, en lugar de OpenRouter)', 'sk-…')}
        <p class="tenue">No hace falta cuenta de API de Anthropic: con la llave de OpenRouter la cabeza puede ser Claude (se paga por uso desde el mismo saldo de OpenRouter). El plan Pro/Max es personal y no puede mover una app para varias personas. Sin llave, todo lo decide el obrero (DeepSeek, o Codex con el plan del dueño de un servidor de ventanas).</p>
      </div>
      <div class="tarjeta" id="d-credito"><h3>Crédito mensual de los planes</h3>
        <p class="tenue">Los planes de Claude y ChatGPT incluyen crédito cada mes, y lo que no se usa se pierde. LabCel lo gasta primero y sigue con Codex cuando se acaba.</p>
        <div class="cr-fila"><label class="fila"><input type="checkbox" id="d-cr-gestor"${a.creditos.gestor ? ' checked' : ''}> <strong>Usar el gestor de IAs del VPS</strong> <span class="etiqueta">${!a.gestor.hay ? 'No está en esta máquina' : a.gestor.error === 'llave' ? 'Pide una llave' : a.gestor.error === 'sin crédito' ? 'Conectado, sin Claude ni OpenAI' : a.gestor.error ? 'Con falla' : a.creditos.gestor ? 'Conectado' : 'Apagado'}</span></label>
          <p class="tenue">${a.gestor.error === 'llave' ? 'El gestor está, pero todavía no conoce a LabCel. Quien lo administra le da de alta un proyecto «labcel-ia» y guarda su llave en el servidor con: <code>node src/cli.js gestor --llave-de archivo</code>' : 'Es el mismo que usan los otros proyectos del VPS: ya tiene las llaves guardadas, así que no hay que pegar nada.'}</p>
          ${a.creditos_estado.filter((y) => y.gestor).map((e) => `<p><strong>${esc(e.nombre)}</strong> <span class="etiqueta">${!e.encendido ? 'Apagado' : e.sin_saldo ? 'Sin crédito por ahora' : e.sirve ? 'Funcionando' : e.error ? 'Con falla' : 'Se usó completo'}</span> <span class="tenue">LabCel lleva ${e.gastado.toFixed(2)} de ${e.usd} dólares.${e.sin_saldo ? ' Vuelve a intentar solo cada 6 horas.' : e.error ? ` ${esc(e.error)}` : ''}</span></p>`).join('')}</div>
        <details${a.creditos_estado.some((y) => y.gestor && y.encendido) ? '' : ' open'}><summary>Otra forma: pegar una llave</summary>
        <p class="tenue">El dueño del plan lo hace una sola vez.</p>
        ${[['claude', 'Claude', 'https://claude.ai/settings/billing', 'https://platform.claude.com/settings/keys'], ['openai', 'OpenAI (ChatGPT)', 'https://chatgpt.com/settings/billing', 'https://platform.openai.com/api-keys']].map(([q, nombre, reclamar, crear]) => {
          const e = a.creditos_estado.find((y) => y.quien === q)
          const estado = !e || a.creditos.uso === 'no' ? 'Sin activar' : e.sin_saldo ? 'Sin crédito por ahora' : e.sirve ? 'Funcionando' : e.error ? 'Con falla' : 'Se usó completo'
          const detalle = !e ? '' : `Van ${e.gastado.toFixed(2)} de ${e.usd} dólares.${e.sin_saldo ? ' LabCel vuelve a intentar solo cada 6 horas; si es la primera vez, revisa que ya se haya reclamado.' : e.error ? ` ${esc(e.error)}` : e.renueva ? ` Se renueva el ${esc(e.renueva)}.` : ''}`
          return `<div class="cr-fila"><strong>${nombre}</strong> <span class="etiqueta">${estado}</span> <span class="tenue">${detalle}</span>
            ${e && !e.sin_saldo ? '' : `<div class="fila"><a class="boton" href="${reclamar}" target="_blank" rel="noopener">1. Reclamar el crédito</a><a class="boton" href="${crear}" target="_blank" rel="noopener">2. Crear la llave</a></div>`}</div>`
        }).join('')}
        <label class="campo">3. Pega aquí la llave, de Claude o de OpenAI <input type="password" id="d-cr-llave" autocomplete="off" spellcheck="false" placeholder="sk-…"></label>
        <div class="fila"><button type="button" id="d-cr-activar" class="primario">Activar</button><span id="d-cr-res" class="tenue" role="status">Al pegarla, LabCel reconoce de quién es, la prueba y la activa.</span></div>
        </details>
        <details id="d-cr-opciones"><summary>Opciones</summary>
          <p class="tenue">No hace falta cambiar nada. Si esa cuenta tiene además crédito comprado o recarga automática, escribe aquí la cantidad exacta que incluye el plan: LabCel se detiene ahí, pero no ve lo que gasten otros programas.</p>
          <label class="campo">Cuándo usarlo <select id="d-cr-uso">${[['no', 'No usarlo'], ['primero', 'Primero el crédito, y al acabarse lo de siempre (Codex)'], ['respaldo', 'Solo cuando lo de siempre no pueda contestar']].map(([v, t]) => `<option value="${v}"${a.creditos.uso === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
          <div class="rejilla">${[['claude', 'Claude', ['claude-sonnet-5-6', 'claude-opus-5-6', 'claude-haiku-5-5']], ['openai', 'OpenAI', ['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna']]].map(([q, nombre, modelos]) => {
            const x = a.creditos[q]
            const elegir = (k) => `<select data-cr="${q}.${k}">${[...new Set([...modelos, x[k]])].map((m) => `<option${x[k] === m ? ' selected' : ''}>${esc(m)}</option>`).join('')}</select>`
            return `<div class="columna"><strong>${nombre}</strong>
              <label class="campo">Crédito al mes (dólares) <input type="number" min="0" max="1000" step="1" data-cr="${q}.usd" value="${x.usd}"></label>
              <label class="campo">Día en que se renueva (vacío = automático) <input type="number" min="1" max="28" step="1" data-cr="${q}.dia" value="${x.dia || ''}"></label>
              <label class="campo">Modelo para contestar ${elegir('modelo')}</label>
              <label class="campo">Modelo para lo que LabCel lee solo ${elegir('modelo_auto')}</label>
              ${a.creditos_estado.some((y) => y.quien === q) ? `<button type="button" class="chico" data-cr-quitar="${q === 'claude' ? 'anthropic' : 'openai'}">Quitar la llave de ${nombre}</button>` : ''}</div>`
          }).join('')}</div>
          <button type="button" id="d-cr-guardar">Guardar opciones</button>
        </details>
      </div>
      <div class="tarjeta"><h3>Modelos</h3>
        <div class="rejilla">
          <label class="campo">Obreros: proveedor <select id="d-obrero-prov">${['openrouter', 'deepseek', 'codex'].map((p) => `<option ${a.obrero.proveedor === p ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
          <label class="campo">Obreros: modelo <input id="d-obrero-mod" list="modelos-obrero" value="${esc(a.obrero.modelo)}"><datalist id="modelos-obrero"><option value="deepseek/deepseek-v4-flash"><option value="anthropic/claude-haiku-5.5"></datalist></label>
          <label class="campo">Codex: dónde corre <select id="d-codex-via">
            <option value="ventanas" ${a.codex?.via === 'ventanas' ? 'selected' : ''}>Con la cuenta (plan) del dueño de un servidor de ventanas</option>
            <option value="servidor" ${a.codex?.via !== 'ventanas' ? 'selected' : ''}>En este servidor (cuenta de LabCel)</option>
          </select></label>
          <label class="campo" data-codex-ventanas>Codex: servidor de ventanas <select id="d-codex-agente">${[...new Set([...(a.agentes_codex || []), a.codex?.agente].filter(Boolean))].map((n) => `<option ${a.codex?.agente === n ? 'selected' : ''}>${esc(n)}</option>`).join('') || '<option value="">(ninguno con Codex encendido)</option>'}</select>
            <small class="tenue">Se enciende en el servidor con «cli.js ventanas … --codex». Corre en solo lectura, en una carpeta vacía.</small></label>
          <label class="campo" data-codex-ventanas>Codex: preguntas por persona al día <input id="d-codex-tope" type="number" min="0" max="1000" step="1" value="${a.codex?.tope_dia ?? 40}">
            <small class="tenue">Todo el equipo usa el mismo plan: si se acaba, también se frena su terminal. 0 = sin tope; dev no tiene tope.</small></label>
          <label class="campo" data-codex-servidor>CLI de Codex: comando <input id="d-codex-comando" value="${esc(a.codex?.comando || 'codex')}"></label>
          <label class="campo" data-codex-servidor>CLI de Codex: modo <select id="d-codex-modo">${['exec', 'exec-json'].map((m) => `<option ${a.codex?.modo === m ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
          <label class="campo">Cabeza: conexión <select id="d-cabeza-prov">
            <option value="openrouter" ${a.cabeza.proveedor === 'openrouter' ? 'selected' : ''}>Claude por OpenRouter (misma llave que DeepSeek)</option>
            <option value="claude" ${a.cabeza.proveedor === 'claude' ? 'selected' : ''}>Claude directo (llave de Anthropic)</option>
            <option value="deepseek" ${a.cabeza.proveedor === 'deepseek' ? 'selected' : ''}>DeepSeek directo</option>
          </select></label>
          <label class="campo">Cabeza: modelo <input id="d-cabeza-mod" list="modelos-cabeza" value="${esc(a.cabeza.modelo)}">
            <datalist id="modelos-cabeza"></datalist>
            <small class="tenue">Por OpenRouter: Haiku 5.5 ≈ 0.10/0.50 USD por millón de tokens (lo más barato, para consultas cortas); Sonnet 5.5 ≈ 2/10; Opus 5.5 ≈ 4/20.</small></label>
          <label class="campo" id="campo-esfuerzo">Cabeza: esfuerzo (solo Claude directo) <select id="d-esfuerzo">${['low', 'medium', 'high'].map((m) => `<option ${a.cabeza.esfuerzo === m ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
          <label class="campo">Tope de Claude al mes (USD) <input id="d-tope" type="number" step="1" min="0" value="${a.tope_claude_mes_usd}"> <small class="tenue">Gastado este mes: ${a.gasto_claude_mes} USD. Al llegar, decide DeepSeek. 0 = sin tope.</small></label>
          <label class="campo">Modo <select id="d-modo">
            <option value="auto" ${a.modo === 'auto' ? 'selected' : ''}>auto: DeepSeek clasifica; Claude solo para lo difícil</option>
            <option value="sin_claude" ${a.modo === 'sin_claude' ? 'selected' : ''}>sin Claude: todo con DeepSeek (lo más barato)</option>
            <option value="siempre_cabeza" ${a.modo === 'siempre_cabeza' ? 'selected' : ''}>siempre cabeza: todo pasa por Claude (lo más caro)</option>
          </select></label>
          <label class="campo">Lector de fotos y PDF escaneados: conexión <select id="d-lector-prov">
            <option value="openrouter" ${a.lector?.proveedor === 'openrouter' ? 'selected' : ''}>Por OpenRouter</option>
            <option value="claude" ${a.lector?.proveedor === 'claude' ? 'selected' : ''}>Claude directo (llave de Anthropic)</option>
          </select></label>
          <label class="campo">Lector: modelo <input id="d-lector-mod" list="modelos-lector" value="${esc(a.lector?.modelo || '')}">
            <datalist id="modelos-lector"><option value="anthropic/claude-haiku-5.5"><option value="anthropic/claude-sonnet-5.5"><option value="claude-haiku-5-5"></datalist>
            <small class="tenue">Tiene que «ver» imágenes (DeepSeek no ve). Cada foto se lee una sola vez y se guarda. PDF, Word, Excel y PowerPoint con texto no usan modelo: no cuestan.</small></label>
          <label class="campo">Voz (micrófono → texto): modelo <input id="d-voz-mod" list="modelos-voz" value="${esc(a.voz?.modelo || '')}">
            <datalist id="modelos-voz"><option value="openai/whisper-large-v3-turbo"><option value="openai/gpt-4o-mini-transcribe"><option value="deepgram/nova-3"></datalist>
            <small class="tenue">Por OpenRouter (misma llave). Whisper turbo ≈ 0.0002 USD por minuto hablado. Leer en voz alta usa la voz de cada computadora: no cuesta.</small></label>
          <label class="campo">Voz: idioma <input id="d-voz-idioma" value="${esc(a.voz?.idioma ?? 'es')}" maxlength="2" placeholder="es">
            <small class="tenue">2 letras (es, en…). Vacío = lo detecta solo.</small></label>
        </div>
        <div class="fila"><button id="d-guardar" class="primario">Guardar</button><button id="d-probar-obrero">Probar obreros</button><button id="d-probar-cabeza">Probar cabeza</button><span id="d-res" class="tenue"></span></div>
      </div>
      <div class="tarjeta"><h3>Gasto de este mes</h3>
        <table><tbody>${reg.mes.map((m) => `<tr><td>${esc(m.proveedor)}</td><td>${m.llamadas} llamadas</td><td>${m.usd} USD</td></tr>`).join('') || '<tr><td class="tenue">Sin llamadas todavía.</td></tr>'}</tbody></table></div>
      <div class="tarjeta"><h3>Últimas llamadas</h3>
        <div class="lista-alta"><table><thead><tr><th>Hora</th><th>Usuario</th><th>Papel</th><th>Modelo</th><th>Entrada</th><th>Caché</th><th>Salida</th><th>USD</th></tr></thead><tbody>
        ${reg.llamadas.map((l) => `<tr><td>${esc(l.creado)}</td><td>${esc(l.usuario)}</td><td>${esc(l.papel)}</td><td>${esc(l.modelo)}</td><td>${l.entrada}</td><td>${l.cache_lectura}</td><td>${l.salida}</td><td>${l.usd}</td></tr>`).join('')}
        </tbody></table></div></div>
      <div class="tarjeta"><h3>Bitácora</h3>
        <div class="lista-alta"><table><tbody>${reg.bitacora.map((b) => `<tr><td>${esc(b.creado)}</td><td>${esc(b.usuario || '')}</td><td>${esc(b.accion)}</td><td>${esc(b.detalle)}</td></tr>`).join('')}</tbody></table></div></div>`
    const guardar = async () => {
      const llaves = {}
      $$('[data-llave]', c).forEach((i) => i.value.trim() && (llaves[i.dataset.llave] = i.value.trim()))
      const creditos = { uso: $('#d-cr-uso', c).value, gestor: $('#d-cr-gestor', c).checked, claude: {}, openai: {} }
      $$('[data-cr]', c).forEach((i) => { const [q, k] = i.dataset.cr.split('.'); creditos[q][k] = i.type === 'number' ? Number(i.value) : i.value })
      await api('PUT', '/api/dev/ajustes', {
        llaves,
        creditos,
        modo_prueba: $('#d-prueba', c).checked,
        ahorro: $('#d-ahorro', c).checked,
        respuestas_guardadas: $('#d-guardadas', c).checked,
        solo_consulta: $('#d-solo-consulta', c).checked,
        carpeta_tickets: $('#d-carpeta-tickets', c).value.trim(),
        modo:$('#d-modo', c).value,
        tope_claude_mes_usd: Number($('#d-tope', c).value),
        obrero: { proveedor: $('#d-obrero-prov', c).value, modelo: $('#d-obrero-mod', c).value.trim() },
        codex: { comando: $('#d-codex-comando', c).value.trim(), modo: $('#d-codex-modo', c).value, via: $('#d-codex-via', c).value, agente: $('#d-codex-agente', c).value, tope_dia: Number($('#d-codex-tope', c).value) },
        cabeza: { proveedor: $('#d-cabeza-prov', c).value, modelo: $('#d-cabeza-mod', c).value.trim(), esfuerzo: $('#d-esfuerzo', c).value },
        lector: { proveedor: $('#d-lector-prov', c).value, modelo: $('#d-lector-mod', c).value.trim() },
        voz: { modelo: $('#d-voz-mod', c).value.trim(), idioma: $('#d-voz-idioma', c).value.trim() },
      })
    }
    // Sugerencias de modelo según la conexión de la cabeza.
    const MODELOS = {
      openrouter: ['anthropic/claude-haiku-5.5', 'anthropic/claude-sonnet-5.5', 'anthropic/claude-opus-5.5'],
      claude: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'],
      deepseek: ['deepseek-chat', 'deepseek-reasoner'],
    }
    const ajustarCabeza = (cambio) => {
      const prov = $('#d-cabeza-prov', c).value
      $('#modelos-cabeza', c).innerHTML = MODELOS[prov].map((m) => `<option value="${m}">`).join('')
      if (cambio && !MODELOS[prov].includes($('#d-cabeza-mod', c).value)) $('#d-cabeza-mod', c).value = MODELOS[prov][1] || MODELOS[prov][0]
      $('#campo-esfuerzo', c).hidden = prov !== 'claude'
    }
    $('#d-cabeza-prov', c).addEventListener('change', () => ajustarCabeza(true))
    ajustarCabeza(false)
    // Codex: solo se ven los campos de donde corre.
    const ajustarCodex = () => {
      const via = $('#d-codex-via', c).value
      $$('[data-codex-ventanas]', c).forEach((x) => (x.hidden = via !== 'ventanas'))
      $$('[data-codex-servidor]', c).forEach((x) => (x.hidden = via === 'ventanas'))
    }
    $('#d-codex-via', c).addEventListener('change', ajustarCodex)
    ajustarCodex()
    const guardarYVer = async () => {
      try {
        await guardar()
        await refrescarYo()
        abrirDev()
      } catch (e) {
        alert(e.message)
      }
    }
    $('#d-guardar', c).addEventListener('click', guardarYVer)
    $('#d-cr-guardar', c).addEventListener('click', guardarYVer)
    $('#d-cr-gestor', c).addEventListener('change', guardarYVer)
    const llaveCredito = $('#d-cr-llave', c)
    const activarCredito = async () => {
      const boton = $('#d-cr-activar', c)
      const res = $('#d-cr-res', c)
      const valor = llaveCredito.value.trim()
      if (!valor || boton.disabled) return llaveCredito.focus()
      boton.disabled = true
      res.textContent = 'Probando la llave…'
      try {
        const r = await api('POST', '/api/dev/creditos/activar', { llave: valor })
        await refrescarYo()
        await abrirDev()
        $('#d-cr-res').textContent = r.conCredito ? `Listo: la llave de ${r.nombre} funciona y LabCel ya la está usando.` : `La llave de ${r.nombre} sirve y quedó guardada, pero esa cuenta todavía no tiene crédito. Falta reclamarlo; LabCel empieza a usarlo solo cuando llegue.`
        $('#d-cr-res').closest('details').open = true
        $('#d-credito').scrollIntoView({ block: 'nearest' })
      } catch (e) {
        res.textContent = e.message
        boton.disabled = false
      }
    }
    $('#d-cr-activar', c).addEventListener('click', activarCredito)
    llaveCredito.addEventListener('paste', () => setTimeout(activarCredito))
    llaveCredito.addEventListener('keydown', (e) => e.key === 'Enter' && activarCredito())
    $$('[data-cr-quitar]', c).forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('¿Quitar esta llave? LabCel deja de usar ese crédito.')) return
      await api('PUT', '/api/dev/ajustes', { llaves: { [b.dataset.crQuitar]: '' } }).catch((e) => alert(e.message))
      await refrescarYo()
      abrirDev()
    }))
    $('#d-prueba', c).addEventListener('change', () => guardar().then(refrescarYo).catch((e) => alert(e.message)))
    $('#d-ahorro', c).addEventListener('change', () => guardar().then(refrescarYo).catch((e) => alert(e.message)))
    $('#d-guardadas', c).addEventListener('change', () => guardar().then(refrescarYo).catch((e) => alert(e.message)))
    $('#d-solo-consulta', c).addEventListener('change', () => guardar().then(refrescarYo).catch((e) => alert(e.message)))
    const probar = (papel) => async () => {
      $('#d-res', c).textContent = 'Probando…'
      const r = await api('POST', '/api/dev/probar', { papel }).catch((e) => ({ ok: false, error: e.message }))
      $('#d-res', c).textContent = r.ok ? `${r.modelo} respondió en ${r.ms} ms` : `Error: ${r.error}`
    }
    $('#d-probar-obrero', c).addEventListener('click', probar('obrero'))
    $('#d-probar-cabeza', c).addEventListener('click', probar('cabeza'))
    await tarjetaApps(c)
    await tarjetasMantenimiento(c)
  } catch (e) {
    c.innerHTML = `<p class="error">${esc(e.message)}</p>`
  }
}

// ---------- respuestas guardadas ----------
// Borrador que llega del chat con «Guardar como respuesta».
let borradorRespuesta = null
function guardarComoRespuesta(pregunta, respuesta) {
  borradorRespuesta = { pregunta, respuesta }
  $('#pestana-admin').click()
  abrirAdmin('respuestas')
}

async function adminRespuestas(c) {
  const { respuestas, puestos } = await api('GET', '/api/admin/respuestas')
  const opcionesPuesto = (sel) =>
    `<option value="">Todos</option>${puestos.map((p) => `<option value="${p.id}" ${Number(sel) === p.id ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}`
  c.innerHTML = `
    <div class="tarjeta"><h3>Respuestas guardadas</h3>
      <p class="tenue">La respuesta oficial a lo que siempre preguntan (precios, horarios, garantías, políticas). Si alguien pregunta lo mismo, se contesta <strong>sin IA</strong>: gratis, al instante y siempre igual. Si se parece pero no tanto, la IA la usa como respuesta oficial. En el chat, junto a cada respuesta, el botón «Guardar como respuesta» la guarda aquí.</p>
      <div class="fila"><input id="r-probar" placeholder="Prueba una pregunta como la escribiría alguien del equipo…" style="flex:1"><button id="r-probar-btn">Probar</button></div>
      <div id="r-probar-res" class="tenue"></div>
    </div>
    <div class="tarjeta"><h3 id="r-titulo">Nueva respuesta</h3>
      <form id="f-respuesta" class="columna">
        <input type="hidden" name="rid">
        <label class="campo">Pregunta <input name="pregunta" required maxlength="300" placeholder="¿Cuánto tarda una reparación de pantalla?"></label>
        <label class="campo">Otras formas de preguntarlo <small class="tenue">(una por línea; ayudan a reconocerla)</small>
          <textarea name="variantes" rows="3" placeholder="en cuánto tiempo me entregan la pantalla&#10;tiempo de entrega cambio de display"></textarea></label>
        <label class="campo">Respuesta oficial <textarea name="respuesta" rows="5" required maxlength="4000"></textarea></label>
        <div class="fila">
          <label>Para: <select name="puesto_id">${opcionesPuesto('')}</select></label>
          <label><input type="checkbox" name="activa" checked> Activa</label>
          <button class="primario">Guardar</button>
          <button type="button" id="r-cancelar" hidden>Cancelar edición</button>
        </div>
      </form>
    </div>
    <div class="tarjeta"><h3>Guardadas (${respuestas.length})</h3>
      ${
        respuestas.length
          ? `<table><thead><tr><th>Pregunta</th><th>Para</th><th>Usos</th><th></th></tr></thead><tbody>
        ${respuestas
          .map(
            (r) => `<tr data-id="${r.id}" class="${r.activa ? '' : 'tenue'}">
          <td><strong>${esc(r.pregunta)}</strong>${r.variantes ? ` <small class="tenue">(+${r.variantes.split('\n').length} formas)</small>` : ''}${r.activa ? '' : ' <small>(inactiva)</small>'}
            <div class="tenue">${esc(r.respuesta.slice(0, 140))}${r.respuesta.length > 140 ? '…' : ''}</div></td>
          <td>${esc(r.puesto || 'Todos')}</td><td>${r.usos}</td>
          <td class="fila"><button data-editar>Editar</button><button data-borrar>Borrar</button></td></tr>`,
          )
          .join('')}</tbody></table>`
          : '<p class="tenue">Todavía no hay. Empieza por las 5 o 10 preguntas que más hacen en mostrador.</p>'
      }
    </div>`
  const f = $('#f-respuesta', c)
  const llenar = (r = {}) => {
    f.rid.value = r.id || ''
    f.pregunta.value = r.pregunta || ''
    f.variantes.value = r.variantes || ''
    f.respuesta.value = r.respuesta || ''
    f.puesto_id.value = r.puesto_id || ''
    f.activa.checked = r.activa !== false
    $('#r-titulo', c).textContent = r.id ? 'Editar respuesta' : 'Nueva respuesta'
    $('#r-cancelar', c).hidden = !r.id
  }
  if (borradorRespuesta) {
    llenar(borradorRespuesta)
    borradorRespuesta = null
    f.pregunta.focus()
  }
  $('#r-cancelar', c).addEventListener('click', () => llenar())
  f.addEventListener('submit', async (e) => {
    e.preventDefault()
    try {
      await api('POST', '/api/admin/respuestas', {
        id: f.rid.value || undefined,
        pregunta: f.pregunta.value,
        variantes: f.variantes.value,
        respuesta: f.respuesta.value,
        puesto_id: f.puesto_id.value || null,
        activa: f.activa.checked,
      })
      abrirAdmin('respuestas')
    } catch (err) {
      alert(err.message)
    }
  })
  $$('tr[data-id]', c).forEach((tr) => {
    const r = respuestas.find((x) => x.id === Number(tr.dataset.id))
    $('[data-editar]', tr).addEventListener('click', () => {
      llenar(r)
      f.scrollIntoView({ block: 'start' })
    })
    $('[data-borrar]', tr).addEventListener('click', async () => {
      if (!confirm(`¿Borrar la respuesta guardada «${r.pregunta}»? No se puede deshacer (puedes desactivarla en vez de borrarla).`)) return
      await api('DELETE', `/api/admin/respuestas/${r.id}`).catch((er) => alert(er.message))
      abrirAdmin('respuestas')
    })
  })
  const probar = async () => {
    const texto = $('#r-probar', c).value.trim()
    if (!texto) return
    const r = await api('POST', '/api/admin/respuestas/probar', { texto })
    $('#r-probar-res', c).innerHTML = r.directa
      ? `Contesta sin IA con: <strong>${esc(r.directa.pregunta)}</strong> (parecido ${Math.round(r.directa.puntaje * 100)}%)`
      : r.parecidas.length
        ? `Contesta la IA, usando como respuesta oficial: ${r.parecidas.map((p) => `<strong>${esc(p.pregunta)}</strong> (${Math.round(p.puntaje * 100)}%)`).join(', ')}. Para que conteste sin IA, agrega esa forma de preguntarlo a «Otras formas».`
        : 'Ninguna se parece: contesta la IA.'
  }
  $('#r-probar-btn', c).addEventListener('click', probar)
  $('#r-probar', c).addEventListener('keydown', (e) => e.key === 'Enter' && probar())
}

// ---------- asistentes (administración) ----------
async function adminAsistentes(c, editar = null) {
  const d = await api('GET', '/api/admin/asistentes')
  const a = editar ? d.asistentes.find((x) => x.id === editar) : null
  const opciones = d.ventanas.flatMap((v) => v.sesiones.map((s) => ({ agente: v.agente, sesion: s, fondo: v.fondo })))
  if (a && !opciones.some((o) => o.agente === a.agente && o.sesion === a.sesion)) opciones.unshift({ agente: a.agente, sesion: a.sesion, desconectada: true })
  const valor = (o) => `${o.agente}\n${o.sesion}`
  c.innerHTML = `
    <div class="tarjeta"><h3>Asistentes</h3>
      <p class="tenue">Ventanas de Claude Code del servidor a las que el equipo le puede PREGUNTAR desde el Chat («¿qué pendientes hay?») sin escribir en su terminal. LabCel contesta con lo reciente de su conversación (barato); «a fondo» le pregunta a una copia de solo lectura de su sesión (usa el plan de Claude de esa cuenta).</p>
      <ul class="asis-lista">${
        d.asistentes.length
          ? d.asistentes.map((x) => `<li><span><strong>${esc(x.nombre)}</strong> <span class="tenue">${esc(x.agente)} › ${esc(x.sesion)} · ${x.todos ? 'todo el equipo' : `${x.puestos.length} puesto(s)`}${x.fondo ? ' · a fondo' : ''}${x.tareas ? ' · recibe tareas' : ''}</span></span>
              <span><button data-editar="${x.id}">Editar</button> <button data-borrar="${x.id}">Quitar</button></span></li>`).join('')
          : '<li class="tenue">Todavía no hay asistentes.</li>'
      }</ul>
    </div>
    <div class="tarjeta"><h3>${a ? `Editar «${esc(a.nombre)}»` : 'Nuevo asistente'}</h3>
      ${opciones.length ? '' : '<p class="error">No hay ventanas conectadas. Revisa la pestaña «Ventanas» (el agente del servidor debe estar corriendo).</p>'}
      <form id="asis-form" class="asis-form">
        <label>Nombre <input name="nombre" required maxlength="40" value="${esc(a?.nombre || '')}" placeholder="p. ej. Asistente, Financiera"></label>
        <label>Para qué sirve (lo ve el equipo) <input name="descripcion" maxlength="300" value="${esc(a?.descripcion || '')}" placeholder="p. ej. Pendientes y avances de la oficina"></label>
        <label>Su ventana <select name="ventana" required>${opciones
          .map((o) => `<option value="${esc(valor(o))}" ${a && o.agente === a.agente && o.sesion === a.sesion ? 'selected' : ''}>${esc(o.agente)} › ${esc(o.sesion)}${o.desconectada ? ' (no conectada ahorita)' : ''}</option>`)
          .join('')}</select></label>
        <label class="chequeo"><input type="checkbox" name="todos" ${a?.todos ? 'checked' : ''}> Todo el equipo lo puede usar</label>
        <div><small class="tenue">O solo estos puestos (admin y dev siempre):</small>
          <div class="chips">${d.puestos.map((p) => `<label class="chequeo"><input type="checkbox" name="puesto" value="${p.id}" ${a?.puestos.includes(p.id) ? 'checked' : ''}> ${esc(p.nombre)}</label>`).join('') || '<span class="tenue">No hay puestos.</span>'}</div></div>
        <label class="chequeo"><input type="checkbox" name="fondo" ${a?.fondo ? 'checked' : ''}> Permitir «a fondo»</label>
        <small class="tenue">«A fondo» le pregunta a una copia de solo lectura de su sesión de Claude Code: usa el plan de Claude de esa cuenta del servidor, y quien administra el servidor también lo debe encender (cli.js ventanas … --fondo).${d.ventanas.some((v) => v.fondo) ? '' : ' Ahorita ningún servidor conectado lo tiene encendido.'}</small>
        <label class="chequeo"><input type="checkbox" name="tareas" ${a?.tareas ? 'checked' : ''}> Se le pueden pasar tareas (se escriben en su ventana con el nombre de quien la manda)</label>
        <div class="fila"><button class="primario">${a ? 'Guardar cambios' : 'Crear asistente'}</button>${a ? '<button type="button" id="asis-cancelar">Cancelar</button>' : ''}<span id="asis-nota" class="tenue"></span></div>
      </form>
    </div>`
  $$('[data-editar]', c).forEach((b) => b.addEventListener('click', () => adminAsistentes(c, Number(b.dataset.editar))))
  $$('[data-borrar]', c).forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm('¿Quitar este asistente? Sus conversaciones quedan como conversaciones normales.')) return
      await api('DELETE', `/api/admin/asistentes/${b.dataset.borrar}`)
      await refrescarYo()
      adminAsistentes(c)
    }),
  )
  $('#asis-cancelar', c)?.addEventListener('click', () => adminAsistentes(c))
  $('#asis-form', c).addEventListener('submit', async (ev) => {
    ev.preventDefault()
    const f = new FormData(ev.target)
    const [agente, sesion] = String(f.get('ventana') || '').split('\n')
    try {
      await api('POST', '/api/admin/asistentes', {
        id: a?.id,
        nombre: f.get('nombre'),
        descripcion: f.get('descripcion'),
        agente,
        sesion,
        todos: f.get('todos') === 'on',
        fondo: f.get('fondo') === 'on',
        tareas: f.get('tareas') === 'on',
        puestos: f.getAll('puesto').map(Number),
      })
      await refrescarYo()
      adminAsistentes(c)
    } catch (e) {
      $('#asis-nota', c).textContent = e.message
    }
  })
}

async function adminReglas(c) {
  const { texto } = await api('GET', '/api/admin/instrucciones')
  c.innerHTML = `<div class="tarjeta"><h3>Reglas de la organización</h3>
    <p class="tenue">Como tu CLAUDE.md, pero CORTO: va en cada pregunta (cacheado). Lo largo ponlo en un paquete de conocimiento.</p>
    <textarea id="reglas" rows="14" style="width:100%">${esc(texto)}</textarea>
    <div class="fila"><button id="guardar-reglas" class="primario">Guardar</button><span id="largo" class="tenue"></span></div></div>`
  const contar = () => ($('#largo', c).textContent = `~${Math.ceil($('#reglas', c).value.length / 4)} tokens`)
  contar()
  $('#reglas', c).addEventListener('input', contar)
  $('#guardar-reglas', c).addEventListener('click', async () => {
    await api('PUT', '/api/admin/instrucciones', { texto: $('#reglas', c).value })
    alert('Guardado.')
  })
}

arrancar()

// En la app de escritorio, muestra en «Mi PC» lo que está haciendo el agente de esta computadora.
if (escritorio?.alCambiarPC) escritorio.alCambiarPC((t) => ($('#pc-estado').textContent = t))
// Descarga de la actualización (1.32.12): cuánto va y cuánto falta, abajo a la izquierda (en todas las pestañas).
if (escritorio?.alProgresoActualizacion) {
  let reloj = null
  escritorio.alProgresoActualizacion((p) => {
    const caja = $('#actualizacion')
    clearTimeout(reloj)
    caja.hidden = false
    caja.classList.toggle('listo', !!p.listo)
    caja.classList.toggle('error', !!p.error)
    const titulo = document.createElement('strong')
    titulo.textContent = p.error ? 'No se pudo bajar la actualización' : p.listo ? `La versión ${p.version || 'nueva'} ya se bajó` : `Bajando la versión ${p.version || 'nueva'}`
    const detalle = document.createElement('span')
    detalle.className = 'tenue'
    detalle.textContent = p.error || (p.listo ? p.detalle || 'Te pregunto si la instalo.' : `${p.reintento ? 'Otra vez, directo de GitHub · ' : ''}${p.texto || ''}. Puedes seguir trabajando.`)
    $('.act-texto', caja).replaceChildren(titulo, detalle)
    $('.act-barra span', caja).style.width = `${p.listo ? 100 : Math.max(1, Math.min(100, Number(p.porcentaje) || 0))}%`
    if (p.listo || p.error) reloj = setTimeout(() => (caja.hidden = true), p.error ? 30000 : p.detalle ? 20000 : 15000)
  })
}

// ---------- versión nueva del servidor (1.32.16) ----------
// La pantalla viene del servidor: si se actualiza con LabCel abierta, la persona seguiría con la pantalla vieja (sin los
// arreglos, y una pantalla vieja con un servidor nuevo puede fallar). Se revisa cada 3 minutos y al volver a la ventana;
// si cambió, un aviso con lo nuevo y «Recargar» (si la IA está contestando, recarga al terminar). Lo escrito se guarda.
const avisoVersion = { cargada: null, vista: null, esperando: false }
async function revisarVersion() {
  try {
    const desde = avisoVersion.cargada ? `?desde=${encodeURIComponent(avisoVersion.cargada)}` : ''
    const r = await fetch(`/api/version${desde}`, { cache: 'no-store' })
    if (!r.ok) return
    const v = await r.json()
    if (!avisoVersion.cargada) return void (avisoVersion.cargada = v.version)
    if (v.version === avisoVersion.cargada || v.version === avisoVersion.vista) return
    pintarAvisoVersion(v)
  } catch {
    // El servidor se está reiniciando para actualizarse: se vuelve a intentar en la siguiente vuelta.
  }
}
function pintarAvisoVersion(v) {
  const caja = $('#aviso-version')
  const texto = document.createElement('div')
  texto.className = 'av-texto'
  const titulo = document.createElement('strong')
  titulo.textContent = `Hay una versión nueva de LabCel IA (${v.version}). Recarga para usarla.`
  texto.append(titulo)
  if (v.novedades?.length) {
    const lista = document.createElement('ul')
    for (const n of v.novedades) {
      const li = document.createElement('li')
      li.textContent = n.texto
      lista.append(li)
    }
    texto.append(lista)
  }
  const botones = document.createElement('div')
  botones.className = 'av-botones'
  const recargar = document.createElement('button')
  recargar.textContent = 'Recargar'
  recargar.addEventListener('click', () => recargarCuandoSePueda(recargar))
  const despues = document.createElement('button')
  despues.className = 'secundario'
  despues.textContent = 'Después'
  despues.addEventListener('click', () => {
    avisoVersion.vista = v.version
    caja.hidden = true
  })
  botones.append(recargar, despues)
  caja.replaceChildren(texto, botones)
  caja.hidden = false
}
function recargarCuandoSePueda(boton) {
  if (!ocupado) return recargarYa()
  boton.textContent = 'Recargo al terminar la respuesta…'
  boton.disabled = true
  if (avisoVersion.esperando) return
  avisoVersion.esperando = true
  const reloj = setInterval(() => {
    if (ocupado) return
    clearInterval(reloj)
    recargarYa()
  }, 1000)
}
function recargarYa() {
  const entrada = $('#entrada')
  if (entrada?.value.trim()) sessionStorage.setItem('entrada-guardada', entrada.value)
  location.reload()
}
{
  const guardada = sessionStorage.getItem('entrada-guardada')
  if (guardada !== null) {
    sessionStorage.removeItem('entrada-guardada')
    const entrada = $('#entrada')
    if (entrada && !entrada.value) entrada.value = guardada
  }
  revisarVersion()
  setInterval(revisarVersion, 3 * 60 * 1000)
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && revisarVersion())
}

// ---------- conversaciones del equipo (solo lectura) ----------
async function adminConversaciones(c, usuarioId) {
  const usuarios = await api('GET', '/api/admin/usuarios')
  const visibles = usuarios.filter((u) => u.rol !== 'dev' || yo.usuario.rol === 'dev')
  const elegido = Number(usuarioId) || visibles.find((u) => u.id !== yo.usuario.id)?.id || visibles[0]?.id
  c.innerHTML = `
    <div class="tarjeta"><h3>Conversaciones del equipo</h3>
      <p class="tenue">Solo lectura. Cada vez que abres una conversación de otra persona queda anotado en la bitácora.</p>
      <div class="fila">Persona: <select id="conv-usuario">${visibles.map((u) => `<option value="${u.id}" ${u.id === elegido ? 'selected' : ''}>${esc(u.nombre)} (${esc(u.usuario)})</option>`).join('')}</select></div>
      <div class="conv-revision"><div id="conv-lista" class="lista-alta"></div><div id="conv-detalle" class="conv-detalle"><p class="tenue">Elige una conversación.</p></div></div>
    </div>`
  $('#conv-usuario', c).addEventListener('change', (e) => adminConversaciones(c, e.target.value))
  if (!elegido) return
  const lista = await api('GET', `/api/admin/usuarios/${elegido}/conversaciones`)
  $('#conv-lista', c).innerHTML = lista.length
    ? lista.map((v) => `<button class="conv-item" data-conv="${v.id}"><strong>${esc(v.titulo)}</strong><small class="tenue">${esc(String(v.ultimo || v.creado).slice(0, 16))} · ${v.mensajes} mensajes · ${v.usd} USD</small></button>`).join('')
    : '<p class="tenue">Sin conversaciones.</p>'
  $$('[data-conv]', c).forEach((b) =>
    b.addEventListener('click', async () => {
      $$('[data-conv]', c).forEach((x) => x.classList.toggle('activa', x === b))
      const d = $('#conv-detalle', c)
      d.innerHTML = '<p class="tenue">Cargando…</p>'
      try {
        const conv = await api('GET', `/api/admin/conversaciones/${b.dataset.conv}`)
        d.innerHTML = `<h4>${esc(conv.titulo)} <small class="tenue">· ${esc(conv.usuario)}</small></h4>` +
          conv.mensajes.map((m) => `<div class="msg ${m.rol === 'user' ? 'yo' : 'ia'}"><small class="tenue">${m.rol === 'user' ? esc(conv.usuario) : 'Asistente'} · ${esc(m.creado)}</small>${m.rol === 'user' ? `<p>${esc(m.texto)}</p>` : md(m.texto)}</div>`).join('')
      } catch (e) {
        d.innerHTML = `<p class="error">${esc(e.message)}</p>`
      }
    }),
  )
}

// ---------- respaldos y actualizaciones (modo dev) ----------
async function tarjetasMantenimiento(c) {
  const caja = document.createElement('div')
  c.appendChild(caja)
  const [r, act] = await Promise.all([api('GET', '/api/dev/respaldos'), api('GET', '/api/dev/actualizaciones')])
  const a = await api('GET', '/api/dev/ajustes')
  const fecha = (iso) => (iso ? new Date(iso).toLocaleString() : 'nunca')
  caja.innerHTML = `
    <div class="tarjeta"><h3>Copias de seguridad</h3>
      ${r.disponible ? `
      <p class="tenue">Cada día se guarda un respaldo (base de datos, clave de las llaves, skills e instrucciones); se conservan los ${r.guardar} más nuevos.
        <strong>El respaldo incluye la clave de las llaves de API: guárdalo en un lugar privado.</strong></p>
      <p>Último respaldo: <strong>${fecha(r.ultimo)}</strong></p>
      ${r.errorCopia ? `<p class="aviso">${esc(r.errorCopia)}</p>` : ''}
      <label class="campo">Copiar también a esta carpeta (recomendado: una de OneDrive, Google Drive o un disco externo, para no perder todo si se descompone esta computadora)
        <input id="d-carpeta-resp" value="${esc(a.carpeta_respaldo || '')}" placeholder="${escritorio ? 'Ej. C:\\Users\\yo\\OneDrive\\Respaldos LabCel' : 'Ruta completa en el servidor'}"></label>
      <div class="fila"><button id="d-guardar-resp">Guardar carpeta</button><button id="d-respaldar" class="primario">Respaldar ahora</button><span id="d-res-resp" class="tenue"></span></div>
      <table><tbody>${r.lista.map((x) => `<tr><td>${esc(x.nombre)}</td><td>${x.kb} KB</td><td><a href="/api/dev/respaldos/${encodeURIComponent(x.nombre)}" download>Descargar</a></td></tr>`).join('') || '<tr><td class="tenue">Aún no hay respaldos (el primero se hace un minuto después de arrancar).</td></tr>'}</tbody></table>
      <p class="tenue">Para restaurar: ${escritorio ? 'menú LabCel IA → Restaurar respaldo…' : 'apaga el servidor y corre <code>node src/cli.js restaurar &lt;respaldo.zip&gt;</code>'}.</p>`
      : '<p class="tenue">No disponible en este modo.</p>'}
    </div>
    <div class="tarjeta"><h3>Actualizaciones de la app</h3>
      <p class="tenue">Las apps del equipo se actualizan solas desde los Releases de GitHub, a través de este servidor (la app no lleva ningún token).
        Si el repo es privado, pon un token de GitHub de <strong>solo lectura</strong> (fine-grained, permiso «Contents: Read-only» solo en ese repo).</p>
      <div class="rejilla">
        <label class="campo">Repo de GitHub <input id="d-repo" value="${esc(a.repo_actualizaciones || '')}" placeholder="usuario/repo"></label>
        <label class="campo">Token de GitHub <small class="tenue">${a.llaves.github ? `guardado ···${esc(a.llaves.github.termina)}` : 'sin token'}</small>
          <input type="password" id="d-github" placeholder="${a.llaves.github ? 'Deja vacío para no cambiarlo' : 'github_pat_…'}" autocomplete="off"></label>
      </div>
      <p>${act.error ? `<span class="error">${esc(act.error)}</span>` : `Última versión publicada: <strong>${esc(act.version)}</strong>${act.publicada ? ` (${fecha(act.publicada)})` : ''} · esta: ${esc(yo.version || '')}`}</p>
      <p class="tenue">${act.servidor
        ? `Última actualización automática del servidor: <strong>${esc(act.servidor.resultado)}</strong> ${esc(act.servidor.de)} → ${esc(act.servidor.a)} (${fecha(act.servidor.cuando)})${act.servidor.detalle ? ` · ${esc(act.servidor.detalle)}` : ''}`
        : 'El servidor aún no se ha actualizado solo. En un VPS se activa con el temporizador de docs/VPS.md (se actualiza en cuanto sale una versión); en la app que sirve al equipo, se instala sola de madrugada.'}</p>
      <div class="fila"><button id="d-guardar-act" class="primario">Guardar y comprobar</button></div>
    </div>`
  if (r.disponible) {
    $('#d-guardar-resp', caja).addEventListener('click', async () => {
      try {
        await api('PUT', '/api/dev/ajustes', { carpeta_respaldo: $('#d-carpeta-resp', caja).value.trim() })
        $('#d-res-resp', caja).textContent = 'Guardado.'
      } catch (e) {
        alert(e.message)
      }
    })
    $('#d-respaldar', caja).addEventListener('click', async (e) => {
      e.target.disabled = true
      $('#d-res-resp', caja).textContent = 'Respaldando…'
      try {
        const x = await api('POST', '/api/dev/respaldos', {})
        $('#d-res-resp', caja).textContent = `Listo: ${x.nombre} (${x.kb} KB)${x.copia ? ' · copiado' : ''}${x.errorCopia ? ' · ' + x.errorCopia : ''}`
        setTimeout(abrirDev, 1500)
      } catch (err) {
        $('#d-res-resp', caja).textContent = err.message
        e.target.disabled = false
      }
    })
  }
  $('#d-guardar-act', caja).addEventListener('click', async () => {
    const cuerpo = { repo_actualizaciones: $('#d-repo', caja).value.trim() }
    const token = $('#d-github', caja).value.trim()
    if (token) cuerpo.llaves = { github: token }
    try {
      await api('PUT', '/api/dev/ajustes', cuerpo)
      abrirDev()
    } catch (e) {
      alert(e.message)
    }
  })
}

// ---------- WhatsApp por puesto ----------
// Resumen al iniciar sesión (arriba del chat): lo pendiente de cada puesto, sin abrir chats.
async function mostrarResumenWa(forzar = false) {
  const caja = $('#resumen-wa')
  if (!yo?.whatsapp) return (caja.hidden = true)
  caja.hidden = false
  caja.innerHTML = '<p class="tenue">Revisando el WhatsApp de tus puestos…</p>'
  try {
    const lista = await api('GET', `/api/whatsapp/resumen${forzar ? '?nuevo=1' : ''}`)
    caja.innerHTML =
      `<div class="fila"><strong>WhatsApp: lo pendiente</strong><span style="margin-left:auto"></span>
        <button class="enlace" data-actualizar>actualizar</button><button class="enlace" data-ocultar>ocultar</button></div>` +
      lista
        .map((x) => `<h4>${esc(x.puesto)}</h4>${x.error ? `<p class="tenue">${esc(x.error)}</p>` : md(x.resumen || '')}`)
        .join('')
    $('[data-actualizar]', caja).addEventListener('click', () => mostrarResumenWa(true))
    $('[data-ocultar]', caja).addEventListener('click', () => (caja.hidden = true))
  } catch (e) {
    caja.innerHTML = `<p class="tenue">WhatsApp: ${esc(e.message)}</p>`
  }
}

let waChat = null
let relojWa = null
// Sin puesto (1.45): su propio WhatsApp, sin lista de puestos y con otros textos.
let waPropio = false
let waPuestos = []
let waCompleta = false // al vincular: false = solo el código, grande · true = la página de WhatsApp completa
function pintarWaPropio() {
  waPropio = !!waPuestos.find((p) => String(p.id) === waId())?.propio
  $('#wa-puesto').hidden = waPuestos.length < 2 && waPropio
  $('#wa-compartir').hidden = !waPropio && !esAdminRol(yo?.usuario?.rol)
  $('#wa-privado').hidden = !waPropio
  $('#wa-vincular-titulo').textContent = waPropio ? 'Vincular mi WhatsApp' : 'Vincular el WhatsApp de este puesto'
  $('#wa-vincular-texto').textContent = waPropio ? 'Solo se hace una vez. En tu teléfono:' : 'Solo se hace una vez por puesto. En el teléfono del puesto:'
  $('#wa-img').alt = waPropio ? 'Código para vincular tu WhatsApp' : 'WhatsApp Web del puesto'
  $('#wa-pie').textContent = waPropio ? 'Es tu WhatsApp: solo lo usas tú. Nadie más ve tus chats, salvo los grupos que tú compartas.' : 'Una sola sesión de WhatsApp por puesto, compartida por todo el puesto.'
}
const waId = () => $('#wa-puesto').value
const waEstado = (t) => ($('#wa-estado').textContent = t)

async function abrirWhatsApp() {
  const sel = $('#wa-puesto')
  const previo = sel.value
  try {
    const puestos = await api('GET', '/api/whatsapp/puestos')
    sel.innerHTML = puestos.map((p) => `<option value="${p.id}">${esc(p.nombre)}</option>`).join('')
    if (previo && puestos.some((p) => String(p.id) === previo)) sel.value = previo
    waPuestos = puestos
    pintarWaPropio()
    if (!puestos.length) return waEstado('No perteneces a ningún puesto con WhatsApp. Pídeselo al administrador.')
    await estadoWa()
  } catch (e) {
    waEstado(e.message)
  }
}

async function estadoWa() {
  clearTimeout(relojWa)
  // Al volver a la pestaña, lo que ya se veía sigue ahí mientras se confirma que sigue conectado (1.53.2).
  $('#wa-trabajo').hidden = !vistaWa.hayLista()
  $('#wa-vincular').hidden = true
  $('#wa-cerrar').hidden = true
  waEstado(vistaWa.hayLista() ? '' : 'Conectando con WhatsApp…')
  try {
    const { estado } = await api('GET', `/api/whatsapp/${waId()}/estado`)
    if (estado === 'vinculado') {
      waEstado('Vinculado')
      $('#wa-trabajo').hidden = false
      $('#wa-cerrar').hidden = !waPropio
      return vistaWa.mostrar()
    }
    $('#wa-trabajo').hidden = true
    waEstado(estado === 'qr' ? (waPropio ? 'Aún no vinculas tu WhatsApp.' : 'Este puesto aún no tiene WhatsApp vinculado.') : 'WhatsApp está cargando…')
    $('#wa-vincular').hidden = false
    // 1.32.16: la imagen se pide en cadena (la siguiente cuando llegó la anterior, sin amontonar peticiones que hacían
    // fila en el navegador del puesto) y se revisa sola si ya se escaneó: no hace falta «Ya lo escaneé».
    const img = $('#wa-img')
    const vuelta = Symbol('wa')
    estadoWa.vuelta = vuelta
    const sigue = () => estadoWa.vuelta === vuelta && !$('#p-whatsapp').hidden && !$('#wa-vincular').hidden
    const cargar = () => {
      if (!sigue()) return
      img.onerror = () => setTimeout(cargar, 1200)
      img.onload = () => {
        // Cuadrada = solo el código: se enseña grande. Si no, es la página completa y se le puede hacer clic.
        $('.wa-qr').classList.toggle('solo-qr', Math.abs(img.naturalWidth - img.naturalHeight) < 4)
        setTimeout(cargar, 1200)
      }
      img.src = `/api/whatsapp/${waId()}/captura?${waCompleta ? '' : 'qr=1&'}t=${Date.now()}`
    }
    cargar()
    // 1.51: también en cadena. Cada pregunta puede tardar 15 s mientras carga, y una cada 4 s hacía fila sin fin.
    const preguntar = async () => {
      if (!sigue()) return
      const r = await api('GET', `/api/whatsapp/${waId()}/estado`).catch(() => null)
      if (!sigue()) return
      if (r?.estado === 'vinculado') return estadoWa()
      if (r?.estado === 'cargando') waEstado('WhatsApp está cargando los chats. La primera vez puede tardar unos minutos.')
      relojWa = setTimeout(preguntar, 4000)
    }
    relojWa = setTimeout(preguntar, 4000)
  } catch (e) {
    waEstado(e.message)
  }
}

const ocupadoWa = async (boton, texto, fn) => {
  const antes = boton.textContent
  boton.disabled = true
  boton.textContent = texto
  try {
    await fn()
  } catch (e) {
    alert(e.message)
  } finally {
    boton.disabled = false
    boton.textContent = antes
  }
}

const vistaWa = iniciarVistaWa({ $, api, esc, md, idWa: waId, ocupado: ocupadoWa, editar: (de) => documentos.traer(de), elegido: (chat) => (waChat = chat) })
$('#wa-puesto').addEventListener('change', () => {
  vistaWa.limpiar()
  pintarWaPropio()
  estadoWa()
})
// Compartir un grupo (1.51): quién puede preguntarle a su IA por lo que se dice ahí. Solo leer ese grupo, nada más.
$('#wa-compartir').addEventListener('click', async () => {
  const chat = waChat
  const id = waId()
  if (!chat) return
  abrirPanel(`Compartir «${nombreWa(chat)}»`)
  const cuerpo = $('#pagina-dialogo-cuerpo')
  try {
    const { personas } = await api('GET', `/api/whatsapp/${id}/compartir?chat=${encodeURIComponent(chat)}`)
    cuerpo.innerHTML = `<p>Las personas que marques podrán preguntarle a su IA, en el Chat, por lo que se dice en este grupo. Solo pueden leer este grupo: no ven tus demás chats ni pueden escribir. Lo que lean queda como leído en tu teléfono.</p>
      <div class="wa-personas">${personas.map((p) => `<label class="fila"><input type="checkbox" value="${p.id}" ${p.tiene ? 'checked' : ''}> ${esc(p.nombre)}</label>`).join('') || '<p class="tenue">No hay más personas en el equipo.</p>'}</div>
      <div class="fila"><button type="button" class="primario" id="wa-compartir-guardar">Guardar</button><button type="button" id="wa-compartir-todos">Marcar a todos</button><span class="tenue" id="wa-compartir-res" role="status"></span></div>`
    $('#wa-compartir-todos').addEventListener('click', () => {
      const casillas = $$('.wa-personas input', cuerpo)
      const poner = casillas.some((x) => !x.checked)
      for (const x of casillas) x.checked = poner
    })
    $('#wa-compartir-guardar').addEventListener('click', async (ev) => {
      const boton = ev.currentTarget
      const res = $('#wa-compartir-res')
      boton.disabled = true
      res.textContent = 'Comprobando que sea un grupo…'
      try {
        const r = await api('POST', `/api/whatsapp/${id}/compartir`, { chat, personas: $$('.wa-personas input:checked', cuerpo).map((x) => Number(x.value)) })
        res.textContent = r.personas ? `Listo: ${r.personas === 1 ? 'una persona puede' : `${r.personas} personas pueden`} consultarlo.` : 'Listo: ya no se comparte con nadie.'
      } catch (e) {
        res.textContent = e.message
      }
      boton.disabled = false
    })
  } catch (e) {
    cuerpo.innerHTML = `<p class="error">${esc(e.message)}</p>`
  }
})
$('#wa-actualizar').addEventListener('click', estadoWa)
$('#wa-ya').addEventListener('click', estadoWa)
$('#wa-cerrar').addEventListener('click', async () => {
  if (!confirm('¿Cerrar tu WhatsApp en LabCel? Se borra la sesión guardada en el servidor y para volver a usarlo tendrás que escanear el código otra vez. (Quítalo también en tu teléfono: Dispositivos vinculados.)')) return
  await api('POST', '/api/whatsapp/mio/cerrar', {}).catch((e) => alert(e.message))
  vistaWa.limpiar()
  estadoWa()
})
$('#wa-recargar').addEventListener('click', () =>
  api('POST', `/api/whatsapp/${waId()}/recargar`, {})
    .then(estadoWa)
    .catch((e) => alert(e.message)),
)
$('#wa-completa').addEventListener('click', (e) => {
  waCompleta = !waCompleta
  e.target.textContent = waCompleta ? 'Ver solo el código' : 'Ver la página completa'
  e.target.setAttribute('aria-pressed', waCompleta)
  estadoWa()
})
$('#wa-img').addEventListener('click', (e) => {
  if ($('.wa-qr').classList.contains('solo-qr')) return
  const img = e.target
  const x = Math.round((e.offsetX * img.naturalWidth) / img.clientWidth)
  const y = Math.round((e.offsetY * img.naturalHeight) / img.clientHeight)
  api('POST', `/api/whatsapp/${waId()}/clic`, { x, y }).catch(() => {})
})
// ---------- admin: puestos ----------
// Quién consulta el punto de venta: a quien ya lo tiene por otro lado (admin, su puesto) no se le quita desde aquí.
const chipsPv = (personas) => personas.map((x) => {
  const fijo = x.por && x.por !== 'persona'
  return `<button type="button" class="chip${x.por ? ' si' : ''}${fijo ? ' fijo' : ''}" data-persona="${x.id}" aria-pressed="${!!x.por}"${fijo ? ' disabled' : ''}>${esc(x.nombre)}${{ admin: ' (admin)', puesto: ' (por su puesto)', todos: ' (todos)' }[x.por] || ''}</button>`
}).join('')
const tarjetaApp = (donde, d, titulo, para) => !d ? '' : `<div class="tarjeta" data-app="${donde}"><h3>${titulo} <span class="etiqueta">${d.conectado ? 'Conectado' : 'Sin conectar'}</span></h3>
      <p class="tenue">${para} Solo lee: nunca cambia nada. ${d.conectado ? `Toca a cada persona que deba verlo; o, para todo un puesto, marca «${esc(d.nombre)}» en sus «Apps de la empresa».` : 'Pega aquí la llave de lectura; se guarda cifrada en el servidor.'}</p>
      <form class="fila" data-llave><input name="llave" type="password" autocomplete="off" placeholder="${d.conectado ? 'Cambiar la llave' : 'Llave de lectura'}" aria-label="Llave de lectura de ${titulo}" required><button class="${d.conectado ? '' : 'primario'}">${d.conectado ? 'Cambiar' : 'Conectar'}</button></form><p class="tenue" data-nota role="status"></p>
      ${d.conectado ? `<div class="puesto-grupo"><small class="tenue">Quién lo puede consultar</small><div class="chips" data-personas>${chipsPv(d.personas)}</div></div>` : ''}</div>`
async function adminPuestos(c) {
  const [d, pv, gp] = await Promise.all([api('GET', '/api/admin/puestos'), ...['punto-venta', 'gestorpro'].map((x) => api('GET', `/api/admin/${x}`).catch(() => null))])
  const grupo = (titulo, tipo, opciones, elegidos, vacio) => `
    <div class="puesto-grupo"><small class="tenue">${titulo}</small>
      <div class="chips">${
        opciones.length
          ? opciones.map(([v, n]) => `<span class="chip ${elegidos.includes(v) ? 'si' : ''}" data-tipo="${tipo}" data-valor="${esc(v)}">${esc(n)}</span>`).join('')
          : `<span class="tenue">${vacio}</span>`
      }</div></div>`
  c.innerHTML = `
    <div class="tarjeta"><h3>Nuevo puesto</h3>
      <p class="tenue">Un puesto es un rol que comparte lo que se puede ver, UN WhatsApp, conocimiento, skills y apps. Ej.: «Supervisor de sucursales» (5 personas, un solo WhatsApp) o «Victoria» (solo ella).
        Cada persona hereda todo lo de sus puestos. El WhatsApp del puesto se vincula una vez desde la pestaña WhatsApp.</p>
      <p class="tenue">Los administradores ven todo, y solo ellos ven Ventanas y Administración. Quien no tiene puesto ve Chat, Llamadas, Navegador y Mi PC.</p>
      <form id="f-puesto" class="fila"><input name="nombre" placeholder="Nombre del puesto" required><input name="descripcion" placeholder="Descripción">
        <label><input type="checkbox" name="whatsapp" checked> usa WhatsApp</label><button class="primario">Crear</button></form></div>
    ${tarjetaApp('punto-venta', pv, 'Punto de venta', 'Para que la IA pueda contestar de ventas, cortes, inventario, feria y lo demás de las sucursales.')}
    ${tarjetaApp('gestorpro', gp, 'Tareas y horarios (GestorPro)', 'Para que la IA pueda contestar de tareas, pendientes, horarios, reportes y tickets.')}
    ${
      d.puestos
        .map(
          (p) => `<div class="tarjeta" data-puesto="${p.id}">
      <div class="fila"><h3 style="margin:0">${esc(p.nombre)}</h3><small class="tenue">${esc(p.descripcion)}</small><span style="margin-left:auto"></span>
        <button class="enlace" data-desv${p.whatsapp ? '' : ' hidden'}>cerrar sesión de WhatsApp (empezar de cero)</button>
        <button class="enlace" data-borrar>borrar</button></div>
      ${chipsSecciones(p, esc)}
      <div class="fila"><label class="campo">Grupo de WhatsApp para avisos de autorización (deja el aviso preparado; no envía)
        <input data-chat-autorizaciones value="${esc(p.chat_autorizaciones || '')}" placeholder="Nombre exacto del grupo"></label>
        <button data-guardar-chat>Guardar destino</button></div>
      ${grupo('Personas del puesto', 'miembro', d.usuarios.map((u) => [u.id, esAdminRol(u.rol) ? `${u.nombre} (admin)` : u.nombre]), p.miembros, 'Sin usuarios')}
      ${p.whatsapp ? grupo('Quién más puede consultar TODO su WhatsApp con la IA (cualquier chat; solo leer, no puede escribir)', 'consulta', d.usuarios.filter((u) => !esAdminRol(u.rol) && !p.miembros.includes(u.id)).map((u) => [u.id, u.nombre]), p.consulta || [], 'Todos ya son del puesto') : ''}
      ${grupo('Conocimiento', 'paquete', d.paquetes.map((x) => [x.id, x.nombre]), p.paquetes, 'Sin paquetes')}
      ${grupo('Skills', 'skill', d.skills.map((s) => [s, s]), p.skills, 'Sin skills')}
      ${grupo('Apps de la empresa', 'conector', d.conectores.map((x) => [x.id, x.nombre]), p.conectores, 'Sin apps: conecta el punto de venta arriba, u otra desde Modo dev')}
    </div>`,
        )
        .join('') || '<p class="tenue">Aún no hay puestos.</p>'
    }`
  for (const t of c.querySelectorAll('[data-app]')) {
    $('[data-llave]', t).addEventListener('submit', async (e) => {
      e.preventDefault()
      const b = $('button', e.target)
      b.disabled = true
      $('[data-nota]', t).textContent = 'Probando la llave…'
      try {
        await api('POST', `/api/admin/${t.dataset.app}`, { llave: new FormData(e.target).get('llave') })
        abrirAdmin('puestos')
      } catch (err) {
        $('[data-nota]', t).textContent = err.message
        b.disabled = false
      }
    })
    $('[data-personas]', t)?.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-persona]')
      if (!b || b.disabled) return
      b.disabled = true
      try {
        const r = await api('POST', `/api/admin/${t.dataset.app}/persona`, { usuario_id: Number(b.dataset.persona), dar: !b.classList.contains('si') })
        $('[data-personas]', t).innerHTML = chipsPv(r.personas)
      } catch (err) {
        $('[data-nota]', t).textContent = err.message
        b.disabled = false
      }
    })
  }
  $('#f-puesto', c).addEventListener('submit', async (e) => {
    e.preventDefault()
    const f = new FormData(e.target)
    try {
      await api('POST', '/api/admin/puestos', { nombre: f.get('nombre'), descripcion: f.get('descripcion'), whatsapp: !!f.get('whatsapp') })
      abrirAdmin('puestos')
    } catch (err) {
      alert(err.message)
    }
  })
  $$('[data-puesto]', c).forEach((t) => {
    const p = d.puestos.find((x) => String(x.id) === t.dataset.puesto)
    $('[data-secciones]', t).addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-seccion]')
      if (!b || b.disabled) return
      b.disabled = true
      try {
        Object.assign(p, await api('POST', `/api/admin/puestos/${p.id}/asignar`, { tipo: 'seccion', valor: b.dataset.seccion, dar: !b.classList.contains('si') }))
        const si = elegidasDe(p)
        $$('[data-seccion]', t).forEach((x) => { x.classList.toggle('si', si.includes(x.dataset.seccion)); x.setAttribute('aria-pressed', String(si.includes(x.dataset.seccion))) })
        $('[data-seccion="bots_cambiar"]', t).hidden = !si.includes('bots')
        $('[data-desv]', t).hidden = !p.whatsapp
        refrescarYo()
      } catch (e) {
        alert(e.message)
      } finally {
        b.disabled = false
      }
    })
    $('[data-guardar-chat]', t).addEventListener('click', async () => {
      try {
        await api('POST', '/api/admin/puestos', { id: p.id, nombre: p.nombre, descripcion: p.descripcion, whatsapp: !!p.whatsapp, chat_autorizaciones: $('[data-chat-autorizaciones]', t).value.trim() })
        abrirAdmin('puestos')
      } catch (err) { alert(err.message) }
    })
    $('[data-desv]', t)?.addEventListener('click', async () => {
      if (!confirm(`¿Cerrar la sesión de WhatsApp de «${p.nombre}»? Se borra la sesión guardada en el servidor y habrá que escanear el QR otra vez. (Quítalo también en el teléfono: Dispositivos vinculados.)`)) return
      await api('POST', `/api/whatsapp/${p.id}/desvincular`, {}).catch((e) => alert(e.message))
    })
    $('[data-borrar]', t).addEventListener('click', async () => {
      if (!confirm(`¿Borrar el puesto «${p.nombre}»? Las personas pierden lo que heredaban de él.`)) return
      await api('DELETE', `/api/admin/puestos/${p.id}`).catch((e) => alert(e.message))
      abrirAdmin('puestos')
    })
    $$('[data-tipo]', t).forEach((ch) =>
      ch.addEventListener('click', async () => {
        const dar = !ch.classList.contains('si')
        try {
          await api('POST', `/api/admin/puestos/${p.id}/asignar`, { tipo: ch.dataset.tipo, valor: ch.dataset.valor, dar })
          ch.classList.toggle('si', dar)
          if (ch.dataset.tipo === 'miembro') refrescarYo()
        } catch (e) {
          alert(e.message)
        }
      }),
    )
  })
}

// ---------- modo dev: apps de la empresa por API ----------
async function tarjetaApps(c) {
  const caja = document.createElement('div')
  c.appendChild(caja)
  const apps = await api('GET', '/api/dev/conectores')
  const ejemplo = [
    'GET /productos?buscar=texto → productos con precio y existencias',
    'GET /sucursales → lista de sucursales',
    'GET /ventas?desde=AAAA-MM-DD&hasta=AAAA-MM-DD&sucursal=ID → ventas',
  ].join('\n')
  caja.innerHTML = `
    <div class="tarjeta"><h3>Apps de la empresa (API)</h3>
      <p class="tenue">Conecta las apps de la empresa para que el asistente consulte datos reales (clientes, inventario, ventas…). Solo puede ir a rutas DENTRO de la URL base.
        Leer (GET) es libre; cambiar datos solo si marcas «permite cambios», y siempre con el sí de la persona. Luego dale cada app a los puestos (Administración → Puestos) o márcala «para todos».</p>
      <table><tbody>${
        apps
          .map(
            (a) => `<tr data-app="${a.id}"><td><strong>${esc(a.nombre)}</strong><br><small class="tenue">${esc(a.base_url)}</small></td>
          <td><small>${esc(a.descripcion)}</small></td>
          <td><small>${a.credencial ? `credencial ${esc(a.credencial)}` : 'sin credencial'}${a.escritura ? ' · permite cambios' : ' · solo lectura'}${a.para_todos ? ' · para todos' : ''}</small></td>
          <td><button data-editar>Editar</button> <button data-probar>Probar</button> <button class="enlace" data-borrar>borrar</button><br><small class="tenue" data-res></small></td></tr>`,
          )
          .join('') || '<tr><td class="tenue">Aún no hay apps conectadas.</td></tr>'
      }</tbody></table>
      <form id="f-app">
        <input type="hidden" name="id">
        <div class="rejilla">
          <label class="campo">Nombre <input name="nombre" required placeholder="Inventario"></label>
          <label class="campo">URL base <input name="base_url" required placeholder="https://api.miempresa.com/v1"></label>
          <label class="campo">Cabecera de la credencial <input name="cabecera" value="Authorization"></label>
          <label class="campo">Credencial <small class="tenue">se guarda cifrada; deja vacío para no cambiarla</small><input name="credencial" type="password" autocomplete="off" placeholder="Bearer abc123…"></label>
        </div>
        <label class="campo">Cuándo usarla (lo lee la IA) <input name="descripcion" placeholder="Existencias y precios de equipos por sucursal"></label>
        <label class="campo">Documentación: rutas y qué devuelven <textarea name="documentacion" rows="5"></textarea></label>
        <div class="fila"><label><input type="checkbox" name="escritura"> permite cambios (POST/PUT/PATCH/DELETE)</label><label><input type="checkbox" name="para_todos"> para todos</label>
          <button class="primario">Guardar app</button><button type="reset">Limpiar</button></div>
      </form>
    </div>`
  const f = $('#f-app', caja)
  f.documentacion.placeholder = ejemplo
  f.addEventListener('submit', async (e) => {
    e.preventDefault()
    const d = Object.fromEntries(new FormData(f))
    d.escritura = !!d.escritura
    d.para_todos = !!d.para_todos
    if (!d.id) delete d.id
    if (!d.credencial) delete d.credencial
    try {
      await api('POST', '/api/dev/conectores', d)
      abrirDev()
    } catch (err) {
      alert(err.message)
    }
  })
  $$('[data-app]', caja).forEach((tr) => {
    const a = apps.find((x) => String(x.id) === tr.dataset.app)
    $('[data-editar]', tr).addEventListener('click', () => {
      for (const k of ['id', 'nombre', 'base_url', 'cabecera', 'descripcion', 'documentacion']) f[k].value = a[k] ?? ''
      f.credencial.value = ''
      f.escritura.checked = a.escritura
      f.para_todos.checked = a.para_todos
      f.scrollIntoView({ behavior: 'smooth' })
    })
    $('[data-probar]', tr).addEventListener('click', async () => {
      const ruta = prompt('Ruta GET para probar (relativa a la URL base):', '/')
      if (ruta === null) return
      const r = await api('POST', `/api/dev/conectores/${a.id}/probar`, { ruta }).catch((e) => ({ ok: false, error: e.message }))
      $('[data-res]', tr).textContent = r.ok ? `HTTP ${r.estado} en ${r.ms} ms: ${r.muestra}` : `✕ ${r.error}`
    })
    $('[data-borrar]', tr).addEventListener('click', async () => {
      if (!confirm(`¿Borrar la app «${a.nombre}»? El asistente dejará de poder consultarla.`)) return
      await api('DELETE', `/api/dev/conectores/${a.id}`).catch((e) => alert(e.message))
      abrirDev()
    })
  })
}

// ---------- bots de Facebook (1.33, src/bots.js): cómo va cada perfil, pausas, mensajes y promociones ----------
const bots = { datos: null, reloj: null }
const BOT_ESTADOS = {
  ok: ['Bien', 'ok'], trabajando: ['Trabajando', 'trabajando'], sesion: ['Sesión cerrada', 'mal'], verificacion: ['Pide verificación', 'mal'],
  suspendida: ['Suspendida', 'mal'], inhabilitada: ['Dada de baja', 'mal'],
  error: ['Con error', 'mal'], fuera_horario: ['Fuera de horario', 'quieto'], pausada: ['Pausada', 'quieto'], sin_datos: ['Sin datos', 'quieto'],
}
const BOT_HOY = [['mensajes', 'mensajes'], ['compras', 'preguntaron'], ['publicaciones', 'publicaciones'], ['respuestas', 'respuestas'], ['comentarios', 'comentarios'], ['dms', 'DMs']]
const BOT_CAMPOS_GENERAL = [
  ['angulos', 'Promociones de Marketplace', 'De qué habla cada publicación (una por renglón). La IA elige una y escribe el anuncio con ella.'],
  ['bienvenida', 'Primer mensaje en Messenger', 'Si la IA no contesta, se manda uno de estos (uno por renglón).'],
  ['bienvenida_mp', 'Primer mensaje a quien escribe por Marketplace', 'Uno por renglón.'],
]

function pintarPestanaBots(n) {
  const b = $('#pestana-bots')
  $('span', b).textContent = 'Bots'
  $('.contador', b)?.remove()
  if (n) b.insertAdjacentHTML('beforeend', `<b class="contador" title="Cosas que necesitan atención">${n}</b>`)
}

const botsVisible = () => !$('#p-bots').hidden
const haceSql = (t) => {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(`${String(t).replace(' ', 'T')}Z`)) / 1000))
  if (!Number.isFinite(s)) return ''
  return s < 60 ? 'hace un momento' : s < 3600 ? `hace ${Math.round(s / 60)} min` : s < 86400 ? `hace ${Math.round(s / 3600)} h` : `hace ${Math.round(s / 86400)} días`
}

async function abrirBots() {
  clearTimeout(bots.reloj)
  try {
    bots.datos = await api('GET', '/api/bots')
    pintarBots()
  } catch (e) {
    $('#bots-cuentas').innerHTML = `<p class="tenue">${esc(e.message)}</p>`
  }
  if (botsVisible()) bots.reloj = setTimeout(abrirBots, 15000)
}

function estadoBot(c) {
  if (c.pc_caida) return ['Su PC no reporta', 'mal']
  if (c.pausada) return BOT_ESTADOS.pausada
  if (c.problemas?.some((p) => p.tipo === 'sin_marketplace')) return ['Sin Marketplace', 'mal']
  if (c.estado !== 'fuera_horario' && c.problemas?.some((p) => p.tipo === 'no_publica')) return ['Sin publicar', 'mal']
  // Terminó su vuelta sin errores, pero no publicó: «Bien» engañaba.
  if (['ok', 'trabajando'].includes(c.estado) && c.pausa_mp && Date.parse(c.pausa_mp.hasta) > Date.now() && ((c.cambiado?.publicar_en || c.ajustes?.publicar_en || 'marketplace') === 'marketplace')) return ['Sin publicar', 'mal']
  return BOT_ESTADOS[c.estado] || BOT_ESTADOS.sin_datos
}

function pintarBots() {
  const d = bots.datos
  if (!d) return
  pintarPestanaBots(d.alertas)
  $('#bots-info').textContent = d.pcs.length ? `${d.cuentas.length} perfiles en ${d.pcs.length} PC${d.pcs.length === 1 ? '' : 's'}${d.alertas ? ` · ${d.alertas} por revisar` : ''}` : ''
  $('#bots-cambio').hidden = !d.ventana
  $('#bots-pcs').innerHTML = d.pcs.length
    ? d.pcs.map((pc) => `<div class="bots-pc${pc.caida ? ' caida' : ''}"><div class="fila"><strong>${esc(pc.nombre)}</strong>
        <span class="bot-chip ${pc.caida ? 'mal' : 'ok'}">${pc.caida ? 'Sin reporte' : 'Conectada'}</span>
        <span class="tenue">${pc.visto ? `último reporte ${haceSql(pc.visto)}` : 'todavía no reporta'}${pc.version ? ` · versión ${esc(pc.version)}` : ''}</span>
        <button type="button" class="bots-quitar" data-bots-quitar-pc="${esc(pc.nombre)}">Quitar</button></div>
        ${pc.caida && pc.visto ? '<p class="bot-detalle">Hace más de 5 minutos que no reporta: la PC está apagada, sin internet o el programa de los bots se cerró.</p>' : ''}
        ${pc.log.length ? `<details><summary>Bitácora de esta PC</summary><pre class="bots-log">${esc(pc.log.slice(-60).join('\n'))}</pre></details>` : ''}</div>`).join('')
    : '<div class="tarjeta"><strong>Todavía no hay ninguna PC conectada.</strong><p class="tenue">Pulsa «Conectar una PC» y pega lo que te doy en el archivo .env de la carpeta de los bots.</p></div>'
  const orden = { mal: 0, trabajando: 1, ok: 2, quieto: 3 }
  const cuentas = [...d.cuentas].sort((a, b) => orden[estadoBot(a)[1]] - orden[estadoBot(b)[1]] || a.nombre.localeCompare(b.nombre))
  const listas = listasPerfiles(d, esc, haceSql)
  $('#bots-agregar').hidden = !d.pcs.length
  $('#bots-quitados').hidden = !listas.n
  $('#bots-quitados summary').textContent = `Perfiles quitados (${listas.n})`
  $('#bots-quitados ul').innerHTML = listas.quitados
  $('#bots-cuentas').innerHTML = cuentas.map((c) => {
    const [texto, clase] = estadoBot(c)
    const a = { ...(c.ajustes || {}), ...(c.cambiado || {}) }
    const hoy = BOT_HOY.filter(([k]) => c.hoy?.[k]).map(([k, t]) => `${c.hoy[k]} ${t}`).join(' · ') || 'nada todavía'
    const pc = d.pcs.find((x) => x.nombre === c.pc)
    const problema = c.pc_caida ? null : c.problemas?.find((p) => ['cuenta', 'sin_marketplace', 'no_publica', 'pausa_mp'].includes(p.tipo))
    return `<div class="bot-tarjeta ${clase}">
      <div class="fila"><strong>${esc(c.nombre_fb || c.nombre)}</strong><span class="bot-chip ${clase}">${esc(texto)}</span></div>
      <p class="tenue">${esc(c.nombre)}${lineaCiudad(c) ? ` · ${esc(lineaCiudad(c))}` : ''}${d.pcs.length > 1 ? ` · ${esc(c.pc)}` : ''}</p>
      ${problema ? `<p class="bot-detalle"><strong>${esc(problema.titulo.charAt(0).toUpperCase() + problema.titulo.slice(1))}.</strong> ${esc(problema.detalle)}</p>` : clase === 'mal' && !c.pc_caida && c.estado !== 'ok' ? `<p class="bot-detalle">${esc(c.detalle)}</p>` : ''}
      ${c.error_cuenta ? `<p class="bot-detalle">${esc(c.error_cuenta)}</p>` : ''}
      ${lineaAbrir(d.abrir?.[c.nombre], esc)}
      ${c.pausa_mp && !problema ? `<p class="bot-detalle">Marketplace en pausa (${esc(c.pausa_mp.motivo)}) hasta ${esc(new Date(c.pausa_mp.hasta).toLocaleString())}</p>` : ''}
      ${lineaDonde(c, a, esc, (t) => haceSql(new Date(t).toISOString().slice(0, 19)))}
      <p class="tenue">Hoy: ${esc(hoy)}${c.publico?.ultima ? ` · última publicación en Marketplace ${esc(haceSql(new Date(c.publico.ultima).toISOString().slice(0, 19)))}` : ''}</p>
      <p class="tenue">${c.ultima ? `Última actividad: ${esc(c.ultima.slice(5, 16))}` : 'Sin actividad en la bitácora'} · ${({ contesta: 'la IA contesta sus mensajes', leer: 'sus mensajes se leen completos; contesta ella', lista: 'sus mensajes los contesta ella', apagado: 'sus mensajes no se leen' })[modoMensajes(c, a)]}${a.hora_inicio !== undefined ? ` · de ${a.hora_inicio} a ${a.hora_fin} h` : ''}</p>
      ${Object.keys(c.cambiado || {}).length ? '<span class="etiqueta">Con cambios desde LabCel</span>' : ''}
      <div class="fila"><button type="button" data-bot-pausa="${esc(c.nombre)}" data-pausar="${c.pausada ? '0' : '1'}">${c.pausada ? 'Reanudar' : 'Pausar'}</button>
        <button type="button" data-bot-editar="${esc(c.nombre)}">Editar</button>
        ${botonesPerfil(c, pc, d.abrir?.[c.nombre], esc)}</div>
      ${c.lineas?.length ? `<details><summary>Últimas líneas</summary><pre class="bots-log">${esc(c.lineas.join('\n'))}</pre></details>` : ''}
    </div>`
  }).join('') + listas.llegan || (d.pcs.length ? '<p class="tenue">La PC conectada todavía no manda perfiles.</p>' : '')
  const NOMBRES = { suspendida: 'fue suspendida por Facebook', inhabilitada: 'fue dada de baja por Facebook', sesion: 'cerró la sesión', verificacion: 'pide verificación', error: 'tuvo un error', ok: 'volvió a estar bien', trabajando: 'volvió a trabajar', fuera_horario: 'quedó fuera de horario', pausada: 'quedó en pausa', sin_datos: 'sin datos' }
  $('#bots-eventos').innerHTML = d.eventos.length
    ? `<ul class="bots-eventos">${d.eventos.map((e) => `<li><span class="tenue">${esc(haceSql(e.creado))}</span> <strong>${esc(e.cuenta)}</strong> ${esc(NOMBRES[e.estado] || e.estado)}${MALOS_BOT.includes(e.estado) && e.detalle ? `<br><small class="tenue">${esc(e.detalle)}</small>` : ''}</li>`).join('')}</ul>`
    : '<p class="tenue">Sin avisos en los últimos 30 días.</p>'
}
// Igual que el bot: lo elegido en LabCel manda; si no, lo que reporta la PC; si no, la palomita de antes.
const modoMensajes = (c, a) => c.cambiado?.modo_mensajes || (c.cambiado?.mensajes_bot === undefined ? a.modo_mensajes : '') || (a.mensajes_bot === false ? 'lista' : 'contesta')
const MALOS_BOT = ['sesion', 'verificacion', 'error', 'suspendida', 'inhabilitada']

const lineasDe = (t) => String(t || '').split('\n').map((x) => x.trim()).filter(Boolean)
const igualJson = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

function dialogoBots(html, alGuardar) {
  const dlg = $('#bots-dialogo')
  const form = $('#bots-form')
  form.innerHTML = html
  // Enter o el botón principal = guardar; «Cancelar» y «Regresar a lo original» solo con clic (type="button").
  const correr = async (accion) => {
    if (accion === 'cancelar') return dlg.close()
    try {
      if (alGuardar && (await alGuardar(accion, form)) === false) return
      dlg.close()
      abrirBots()
    } catch (e) {
      alert(e.message)
    }
  }
  form.onsubmit = (ev) => { ev.preventDefault(); correr(ev.submitter?.value || 'guardar') }
  form.onclick = (ev) => { const b = ev.target.closest('button[data-accion]'); if (b) correr(b.dataset.accion) }
  dlg.showModal()
}

function editarCuentaBot(nombre) {
  const c = bots.datos.cuentas.find((x) => x.nombre === nombre)
  if (!c) return
  const a = { ...(c.ajustes || {}), ...(c.cambiado || {}) }
  const cambiado = Object.keys(c.cambiado || {}).length
  const modo = modoMensajes(c, a)
  dialogoBots(`<div class="fila"><strong>${esc(c.nombre_fb || c.nombre)}</strong><span class="tenue">${esc(c.nombre)}</span></div>
    <label>Su nombre en Facebook<small class="tenue">Tal como sale en su perfil: con eso el bot reconoce sus propios mensajes.</small><input name="nombre_fb" maxlength="80" value="${esc(a.nombre_fb || c.nombre_fb || '')}"></label>
    ${campoPc(c, bots.datos.pcs, esc)}
    ${camposDonde(c, a, esc)}
    <label>Sus mensajes de Messenger<select name="modo_mensajes">${[['contesta', 'La IA lee y contesta (y los manda al CRM)'], ['leer', 'Leer completos sin contestar (en Facebook quedan como leídos)'], ['lista', 'Solo ver el último mensaje (en Facebook siguen sin leer)'], ['apagado', 'No leer sus mensajes']].map(([k, t]) => `<option value="${k}"${k === modo ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
    <label>Máximo de respuestas de la IA al día<input type="number" name="max_auto_resp_dia" min="0" max="100" value="${esc(a.max_auto_resp_dia ?? '')}"></label>
    <div class="fila"><label>Empieza a las <input type="number" name="hora_inicio" min="0" max="24" value="${esc(a.hora_inicio ?? '')}"></label>
      <label>Termina a las <input type="number" name="hora_fin" min="0" max="24" value="${esc(a.hora_fin ?? '')}"></label></div>
    ${campoCiudades(c, a, esc)}
    <label>Cómo contesta la IA sus mensajes (instrucciones)<textarea name="contexto" rows="8">${esc(a.contexto || '')}</textarea></label>
    <label>Mensajes de bienvenida de respaldo, uno por renglón (si la IA no contesta; vacío = los de todas las cuentas)<textarea name="respaldo_auto" rows="4">${esc((a.respaldo_auto || []).join('\n'))}</textarea></label>
    <div class="fila bots-botones"><button type="button" data-accion="cancelar">Cancelar</button>
      ${cambiado ? '<button type="button" data-accion="original" title="Quita lo cambiado desde LabCel y usa lo del archivo de la cuenta">Regresar a lo original</button>' : ''}
      <button class="primario" value="guardar">Guardar</button></div>`, async (accion, f) => {
    if (accion === 'original') {
      if (!confirm('¿Quitar todos los cambios hechos desde LabCel a esta cuenta?')) return false
      await api('PUT', `/api/bots/cuentas/${encodeURIComponent(nombre)}`, { ajustes: Object.fromEntries(Object.keys(c.cambiado).map((k) => [k, null])) })
      return
    }
    const nuevo = {
      max_auto_resp_dia: f.max_auto_resp_dia.value === '' ? null : Number(f.max_auto_resp_dia.value),
      hora_inicio: f.hora_inicio.value === '' ? null : Number(f.hora_inicio.value),
      hora_fin: f.hora_fin.value === '' ? null : Number(f.hora_fin.value),
      contexto: f.contexto.value.trim() || null,
      respaldo_auto: lineasDe(f.respaldo_auto.value).length ? lineasDe(f.respaldo_auto.value) : null,
    }
    const ajustes = {}
    for (const [k, v] of Object.entries(nuevo)) {
      const antes = k === 'respaldo_auto' && !a[k]?.length ? null : a[k] ?? null
      if (!igualJson(v, antes)) ajustes[k] = v
    }
    if (f.modo_mensajes.value !== modo) ajustes.modo_mensajes = f.modo_mensajes.value
    Object.assign(ajustes, leerDonde(f, a), leerCiudades(f, c, a))
    if (f.nombre_fb.value.trim() !== (a.nombre_fb || c.nombre_fb || '')) ajustes.nombre_fb = f.nombre_fb.value.trim() || null
    const pc = f.pc && !f.pc.disabled && f.pc.value !== c.pc ? f.pc.value : ''
    if (pc && !confirm(`¿Cambiar «${nombre}» a la PC «${pc}»? Ahí hay que iniciar sesión otra vez.`)) return false
    if (Object.keys(ajustes).length) await api('PUT', `/api/bots/cuentas/${encodeURIComponent(nombre)}`, { ajustes })
    if (pc) await api('PUT', `/api/bots/perfiles/${encodeURIComponent(nombre)}`, { accion: 'mover', pc })
  })
  alCambiarDonde($('#bots-form'))
}

function editarGeneralBots() {
  const g = bots.datos?.general || { actual: {}, cambiado: {} }
  const a = { ...g.actual, ...g.cambiado }
  const cambiado = Object.keys(g.cambiado || {}).length
  dialogoBots(`<strong>Promociones y mensajes de todas las cuentas</strong>
    ${BOT_CAMPOS_GENERAL.map(([k, t, ayuda]) => `<label>${esc(t)}<small class="tenue">${esc(ayuda)}</small><textarea name="${k}" rows="${k === 'angulos' ? 8 : 4}">${esc((a[k] || []).join('\n'))}</textarea></label>`).join('')}
    ${!Object.keys(g.actual || {}).length ? '<p class="tenue">Cuando la PC de los bots reporte, aquí verás lo que usa ahora.</p>' : ''}
    <div class="fila bots-botones"><button type="button" data-accion="cancelar">Cancelar</button>
      ${cambiado ? '<button type="button" data-accion="original" title="Usa otra vez los textos que vienen en el código de los bots">Regresar a los originales</button>' : ''}
      <button class="primario" value="guardar">Guardar</button></div>`, async (accion, f) => {
    if (accion === 'original') {
      if (!confirm('¿Regresar a las promociones y mensajes originales?')) return false
      await api('PUT', '/api/bots/general', { ajustes: Object.fromEntries(Object.keys(g.cambiado).map((k) => [k, null])) })
      return
    }
    const ajustes = {}
    for (const [k] of BOT_CAMPOS_GENERAL) {
      const v = lineasDe(f[k].value)
      if (!v.length) { if (g.cambiado?.[k]) ajustes[k] = null; continue }
      if (!igualJson(v, a[k])) ajustes[k] = v
    }
    if (Object.keys(ajustes).length) await api('PUT', '/api/bots/general', { ajustes })
  })
}

function conectarPcBots() {
  dialogoBots(`<strong>Conectar una PC de bots</strong>
    <p class="tenue">Se crea una llave para esa PC. Con ella la PC manda cada minuto cómo va cada perfil y recibe lo que cambies aquí. Si ya existía una PC con ese nombre, su llave anterior deja de servir.</p>
    <label>Nombre de la PC<input name="nombre" maxlength="60" required placeholder="p. ej. PC bots oficina"></label>
    <div class="fila bots-botones"><button type="button" data-accion="cancelar">Cancelar</button><button class="primario" value="crear">Crear llave</button></div>`, async (accion, f) => {
    if (accion === 'listo') return // cierra y refresca
    const r = await api('POST', '/api/bots/pcs', { nombre: f.nombre.value })
    const lineas = `LABCEL_URL=${location.origin}\nLABCEL_LLAVE=${r.token}\nPC_NOMBRE=${r.nombre}`
    f.innerHTML = `<strong>Llave de «${esc(r.nombre)}»</strong>
      <p>1. En la PC de los bots, abre el archivo <code>.env</code> de la carpeta de los bots (normalmente <code>C:\\proyectos\\btfb</code>) y agrega al final estas líneas:</p>
      <pre class="bots-log bots-llave">${esc(lineas)}</pre>
      <p>2. Cierra la ventana de los bots y vuelve a abrir <code>iniciar_scheduler_ccf.bat</code>. En uno o dos minutos la PC aparece aquí como «Conectada».</p>
      <p class="tenue">Esta llave solo se muestra ahora. Si la pierdes, crea otra con el mismo nombre.</p>
      <div class="fila bots-botones"><button type="button" id="bots-copiar">Copiar</button><button class="primario" type="button" data-accion="listo">Listo</button></div>`
    $('#bots-copiar').onclick = () => navigator.clipboard.writeText(lineas).then(() => { $('#bots-copiar').textContent = 'Copiado' })
    return false
  })
}

$('#p-bots').addEventListener('click', async (ev) => {
  const t = ev.target.closest('button')
  if (!t) return
  try {
    if (t.id === 'bots-conectar') return conectarPcBots()
    if (t.id === 'bots-general') return editarGeneralBots()
    if (t.id === 'bots-cambio' && bots.datos?.ventana) return irAVentanaEnChat(bots.datos.ventana, 'En los bots de Facebook (btfb): ')
    if (t.dataset.botEditar) return editarCuentaBot(t.dataset.botEditar)
    if (t.id === 'bots-agregar') return dialogoBots(formAgregar(bots.datos.pcs, esc), (_, f) => api('POST', '/api/bots/perfiles', leerAgregar(f)))
    if (t.dataset.perfilQuitar) {
      const cuenta = t.dataset.perfilQuitar
      return dialogoBots(formQuitar(bots.datos.cuentas.find((x) => x.nombre === cuenta) || { nombre: cuenta }, esc), (_, f) => api('PUT', `/api/bots/perfiles/${encodeURIComponent(cuenta)}`, { accion: 'quitar', motivo: f.motivo.value }))
    }
    if (t.dataset.perfilVolver || t.dataset.perfilAbrir) {
      t.disabled = true
      try {
        if (t.dataset.perfilVolver) await api('PUT', `/api/bots/perfiles/${encodeURIComponent(t.dataset.perfilVolver)}`, { accion: 'volver' })
        else await api('POST', `/api/bots/perfiles/${encodeURIComponent(t.dataset.perfilAbrir)}/abrir`)
      } finally { t.disabled = false }
      return abrirBots()
    }
    if (t.dataset.botPausa) {
      const pausar = t.dataset.pausar === '1'
      if (pausar && !confirm(`¿Pausar «${t.dataset.botPausa}»? Deja de abrir Facebook en esa cuenta (mensajes y Marketplace) hasta que la reanudes.`)) return
      t.disabled = true
      await api('PUT', `/api/bots/cuentas/${encodeURIComponent(t.dataset.botPausa)}`, { pausada: pausar })
      return abrirBots()
    }
    if (t.dataset.botsQuitarPc) {
      if (!confirm(`¿Quitar la PC «${t.dataset.botsQuitarPc}»? Su llave deja de servir y deja de verse aquí.`)) return
      await api('DELETE', `/api/bots/pcs/${encodeURIComponent(t.dataset.botsQuitarPc)}`)
      return abrirBots()
    }
  } catch (e) {
    alert(e.message)
  }
})

// ---------- llamadas del equipo (1.34, public/llamadas.js) ----------
const llamadas = iniciarLlamadas({ api, $, esc, icono, yo: () => yo, aBase64, alAbrirPestana: () => $('.pestanas button[data-pestana="llamadas"]').click() })
llamadas.revisarEntrantes()

// ---------- bots: banco de fotos, mensajes y mejora (1.34, public/bots-extra.js) ----------
const botsExtra = iniciarBotsExtra({ api, $, esc, aBase64, irA })

// ---------- gastos y avisos (1.36, public/gastos.js y public/avisos.js) ----------
const vtNueva = iniciarNueva({ api, $, vt, seguir: () => vtSeguir(), esAdmin: () => esAdminRol(yo?.usuario?.rol), alAbrirAparte: (v) => { pintarVentanasLateral(); (vt.enChat ? abrirVentanaEnChat(v) : elegirVentana(v.agente, v.pane, v.titulo)) }, alEmpezar: () => { vt.sinClaude = false; $('#vt-aviso').hidden = true; $('#vt-estado').textContent = 'Empezando la conversación nueva…' } })
// Cerrar una ventana que se abrió desde LabCel (1.49).
$('#vt-cerrar-boton').addEventListener('click', async (ev) => {
  const { agente, pane } = vt
  if (!confirm(`¿Cerrar «${$('#vt-nombre').textContent}»?${vt.ocupada ? ' Claude está trabajando ahí y se va a quedar a medias.' : ''} Lo que ya cambió en los archivos se queda.`)) return
  const boton = ev.currentTarget
  boton.disabled = true
  try {
    await api('POST', `/api/ventanas/${agente}/${encodeURIComponent(pane)}/cerrar`)
    ventanasLateral = ventanasLateral.filter((v) => !(v.agente === agente && v.pane === pane))
    filtrarVentanasLateral()
    if (vt.agente !== agente || vt.pane !== pane) return
    if (vt.enChat) devolverVistaVentana()
    else mostrarMapa()
  } catch (e) {
    alert(e.message)
  } finally {
    boton.disabled = false
  }
})
const gastosEquipo = iniciarGastos({ api, $, esc, esAdmin: () => esAdminRol(yo?.usuario?.rol) })
const documentos = iniciarDocumentos({ api, $, esc, irA }) // 1.58, public/documentos.js
// ---------- «Mis tareas» (1.46, public/tareas.js) ----------
const conMisTareas = () => !!yo && yo.tareas !== null && yo.tareas !== undefined && !$('#vista-app').hidden
const tareas = iniciarTareas({
  api, $, esc, irA, activas: conMisTareas,
  abrirConv: (id) => { irA('chat'); cargarConversaciones(); abrirConv(id) },
  async pedirleALaIA(texto) {
    irA('chat')
    if (vt.enChat) devolverVistaVentana()
    convActual = (await api('POST', '/api/conversaciones', {})).id
    ponerModoAsistente(null)
    $('#mensajes').innerHTML = '<div class="vacio">Escribe qué cambio quieres y mándalo. Antes de guardar te pregunta.</div>'
    cargarConversaciones()
    const e = $('#entrada')
    e.value = texto
    e.focus()
    e.setSelectionRange(texto.length, texto.length)
  },
})
const avisos = iniciarAvisos({ api, $, esc, esAdmin: () => !!yo && esAdminRol(yo.usuario.rol), ir: (p) => { irA(p); if (p === 'bots') botsExtra.mostrar('resumen') } })
