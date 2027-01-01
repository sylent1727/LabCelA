// WhatsApp por PUESTO: una sola sesión de WhatsApp Web en el servidor por puesto (p. ej. «Supervisor de sucursales»),
// compartida por todas las personas del puesto. Nadie necesita tener WhatsApp Web abierto en su computadora.
//
// Cómo funciona: el servidor abre web.whatsapp.com en un navegador propio del puesto (perfil guardado en
// <datos>/navegadores/puesto-<id>). Se vincula UNA vez escaneando el QR con el teléfono del puesto. Después la IA
// lee la lista de chats y los mensajes, resume y redacta. ENVIAR siempre lo decide una persona.
//
// Importante:
//  - Abrir un chat lo marca como leído en el teléfono (igual que en WhatsApp Web). Por eso el resumen al iniciar
//    sesión usa solo la LISTA de chats (no leídos + vista previa) y no abre los chats pendientes.
//  - Esto automatiza WhatsApp Web (no es la API oficial de WhatsApp Business). Úsalo con calma: leer, resumir y
//    redactar; nada de envíos masivos. WhatsApp puede bloquear números que mandan mensajes automáticos en cantidad.
//  - Si WhatsApp cambia su página, lo que hay que ajustar está en SELECTORES (abajo).

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { registrar } from './db.js'
import { adjuntar } from './whatsapp-adjuntar.js'
import { crearAlmacenMedios, ENCIMA, guardarDescarga, marcarMensaje, tipoDeBytes, traerArchivo, traerDeAlbum, traerImagen } from './whatsapp-medios.js'
import { editar, eliminar, reenviar } from './whatsapp-acciones.js'
import { citar, etiquetar, leerPersonas, quitarCita, REACCIONES, reaccionar } from './whatsapp-responder.js'
import { leerStickers, mandarSticker } from './whatsapp-stickers.js'
import { buscarEnChat, irAlResultado } from './whatsapp-buscar.js'
import { AYUDAS, ESQUELETO, TAPADO } from './whatsapp-pagina.js'
import { buscarCitado } from '../public/citado.js'
import { conId, esDeAlbum, esReal, juntarTramo, pedazos, pegar, seTocan, unirMensajes } from '../public/juntar.js'
export { juntarTramo }

export const SELECTORES = {
  listaChats: '#pane-side',
  filaChat: '#pane-side [role="listitem"], #pane-side [role="row"]',
  qr: 'canvas[aria-label], [data-ref] canvas, div[data-ref]',
  buscador: '#side [contenteditable="true"], #side input[type="text"]',
  chatAbierto: '#main',
  tituloChatAbierto: '#main header span[title], #main header span[dir="auto"]',
  mensaje: '#main [data-pre-plain-text]',
  cajaEscribir: '#main footer [contenteditable="true"]',
  imagen: '#main img[src^="blob:"]',
  // Aviso «WhatsApp está abierto en otra ventana» (queda tras reiniciar el servidor): es el mismo perfil del puesto.
  usarAqui: /^(usar aquí|use here)$/i,
}

// Lee un chat con sus últimas fotos y las pasa a texto con el lector (con caché). Si no hay lector o falla,
// el resumen sigue solo con el texto. Devuelve { mensajes, imagenes: ['Foto 1 (pista): texto', ...] }.
export async function leerChatImagenes({ whatsapp, lector, usuario, puestoId, chat, max = 40, maxImagenes = 4, lista = false }) {
  if (!lector || !whatsapp.leerConImagenes) return { mensajes: await whatsapp.leer(puestoId, chat, max, '', lista), imagenes: [] }
  const r = await whatsapp.leerConImagenes(puestoId, chat, max, maxImagenes, '', lista)
  const imagenes = []
  for (const [i, img] of (r.imagenes || []).entries()) {
    const etiqueta = `Foto ${i + 1}${img.pista ? ` (${img.pista.replace(/\s+/g, ' ').slice(0, 120)})` : ''}`
    try {
      const texto = await lector.verImagen(usuario, `foto-${i + 1}`, Buffer.from(img.datos, 'base64'), img.media, 'Foto de un chat de WhatsApp de trabajo.')
      imagenes.push(`${etiqueta}: ${texto.replace(/\n{2,}/g, '\n').slice(0, 1500)}`)
    } catch (e) {
      imagenes.push(`${etiqueta}: [no se pudo leer: ${e.message}]`)
    }
  }
  return { mensajes: r.mensajes, imagenes }
}

// Fecha de un mensaje («[10:15 a. m., 4/12/2026] Juan: …») en ms, o 0. mesPrimero = WhatsApp en inglés de EE. UU.
export function fechaDeMensaje(texto, mesPrimero = false) {
  const m = /^\[[^\]]*?(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})[^\]]*\]/.exec(String(texto || ''))
  if (!m) return 0
  const [dia, mes] = mesPrimero ? [m[2], m[1]] : [m[1], m[2]]
  const f = new Date(Number(m[3]), Number(mes) - 1, Number(dia), 12)
  return f.getMonth() === Number(mes) - 1 ? f.getTime() : 0
}
// ¿La lista trae el mes primero? Se sabe por algún día mayor a 12 en el segundo lugar.
export const conMesPrimero = (mensajes) => mensajes.some((t) => Number(/^\[[^\]]*?\d{1,2}[/.-](\d{1,2})[/.-]\d{4}/.exec(t)?.[1]) > 12)

const URL_WA = 'https://web.whatsapp.com/'

// ---------- a qué chat (1.32.9) ----------
// Un número de teléfono (10 dígitos = México, se le pone 52; con lada, tal cual). '' si no es número.
export function numeroDeChat(chat) {
  const t = String(chat ?? '').trim()
  if (!/^\+?[\d\s().-]{10,20}$/.test(t)) return ''
  const d = t.replace(/\D/g, '')
  if (d.length === 10) return `52${d}`
  return d.length >= 11 && d.length <= 15 ? d : ''
}
// Para comparar nombres de chats: sin acentos, sin mayúsculas, sin espacios de más.
export const normalChat = (t) =>
  String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase()
// Dos chats que se llaman igual (1.54.2): la pantalla los distingue con 'nombre⁣marca' (la marca sale de su foto o su dibujo).
const SEP = '\u2063'
export const partirChat = (chat) => {
  const [nombre, marca] = String(chat ?? '').split(SEP)
  return { nombre: nombre.trim(), marca }
}
export const nombreDeChat = (chat) => partirChat(chat).nombre
const VARIOS = (nombre) => new Error(`Hay más de un chat que se llama «${nombre}» y no pude saber cuál es. Pulsa «Actualizar chats» y vuelve a tocarlo en la lista.`)
// Con varios chats que se llaman igual (p. ej. «Supervision CCF» persona y grupo): el del tipo pedido; sin tipo, la
// PERSONA. candidatos = [{ i, grupo: true | false | null }] (null = no se sabe). Devuelve el índice o -1.
export function elegirCandidato(candidatos, tipo = '') {
  if (!candidatos.length) return -1
  const quiere = tipo === 'grupo'
  const exacto = candidatos.find((c) => c.grupo === quiere)
  if (exacto) return exacto.i
  if (tipo === 'grupo' || tipo === 'persona') return candidatos.find((c) => c.grupo === null)?.i ?? -1
  return candidatos.find((c) => c.grupo === null)?.i ?? candidatos[0].i
}
// ¿El chat abierto es un grupo? (cabecera con «info del grupo» o la lista de participantes con «Tú»)
const ES_GRUPO_ABIERTO = () => {
  const h = document.querySelector('#main header')
  if (!h) return null
  if (/info(\.|rmaci[oó]n)? del grupo|group info|participantes|members/i.test(h.innerText)) return true
  if ([...h.querySelectorAll('span')].some((s) => [s.getAttribute('title'), s.textContent].some((t) => /,/.test(t || '') && /(^|,\s*)(t[uú]|you)(\s*,|$)/i.test(t)))) return true
  return false
}
// Nombres con los que la IA (o la persona) pide su propio WhatsApp en lugar del de un puesto.
export const RX_MIO = /^(|m[ií]o|mi whatsapp|personal|el m[ií]o|navegador|mi navegador|yo)$/i
const RX_NO_LEIDO = /no le[ií]do|sin leer|unread/i

// WhatsApp PROPIO (1.45): quien no está en ningún puesto vincula el suyo en la pestaña WhatsApp. Va en un navegador aparte
// (no en el del panel, para no quitarle la página de enfrente) y solo lo usa esa persona. Con puesto, solo el del puesto.
// La carpeta lleva «+», que un nombre de usuario no puede tener: así nadie puede llamarse igual.
export const sesionPropia = (usuarioId) => ({ id: `wa+${usuarioId}`, usuario: `wa+${usuarioId}`, unaPagina: true })
const esAdmin = (u) => u.rol === 'admin' || u.rol === 'dev'

// ¿Qué cambió entre dos firmas 'chat~fila.lista'? Con el chat abierto manda lo de adentro; si no, su fila de la lista.
export function hayNuevo(antes, ahora) {
  const partir = (f) => { const [c, lista = ''] = String(f || '').split('.'); const [chat, fila = ''] = c.split('~'); return { chat, fila, lista } }
  const [a, b] = [partir(antes), partir(ahora)]
  if (!antes) return { chat: true, lista: true }
  return { chat: b.chat ? a.chat !== b.chat : !!b.fila && a.fila !== b.fila, lista: a.lista !== b.lista }
}

export function crearWhatsApp({ db, navegador, url = URL_WA, carpetaMedios = path.join(os.tmpdir(), 'labcel-medios'), traerUrl = (...a) => fetch(...a), adelantar = false, esperaAdelanto = 1500 }) {
  const almacen = crearAlmacenMedios(carpetaMedios)
  const trayendo = new Map() // clave -> lo que ya se está bajando (dos personas que lo piden a la vez)
  // Una fila por puesto: si 5 personas piden cosas al mismo tiempo, se atienden en orden (es una sola página).
  const filas = new Map()
  const preguntas = new Map() // id -> estado que ya se está preguntando
  const turnos = new Map() // pantalla -> cuántos chats lleva abiertos (para no abrir uno que ya dejó)
  const personasDe = new Map() // 'id\nchat' -> { cuando, lista }: a quién se puede etiquetar en un grupo
  // Para enseñar algo al momento (1.53.2): cuándo se vio vinculado por última vez y la última lista, solo en memoria.
  const vistoVinculado = new Map()
  const ultimas = new Map()
  const enBase = new Map() // lo ya guardado en puestos.wa_vinculado (no se escribe en cada lectura)
  const anotarEstado = (id, e) => {
    if (e === 'vinculado') vistoVinculado.set(id, Date.now())
    else vistoVinculado.delete(id)
    if (e === 'qr') ultimas.delete(id)
    if (!esPersonal(id) && e !== 'cargando' && enBase.get(id) !== e) enBase.set(id, e), db.prepare('UPDATE puestos SET wa_vinculado = ? WHERE id = ?').run(e === 'vinculado' ? 1 : 0, Number(id))
    return e
  }
  const recordarLista = (id, chats) => (chats.length && ultimas.set(id, chats.slice(0, 60)), chats)
  // Una cosa a la vez por WhatsApp. prio (1.54.1): 0 = lo que tocó una persona; 1 = lo que se trae solo o lee la IA; 2 = adelantos.
  let orden = 0
  const enFila = (id, fn, prio = 0) =>
    new Promise((ok, mal) => {
      if (!filas.has(id)) filas.set(id, { corre: false, espera: [] })
      const f = filas.get(id)
      f.espera.push({ prio, orden: orden++, fn, ok, mal })
      if (!f.corre) avanzar(f)
    })
  async function avanzar(f) {
    f.corre = true
    while (f.espera.length) {
      const x = f.espera.reduce((a, b) => (b.prio < a.prio || (b.prio === a.prio && b.orden < a.orden) ? b : a))
      f.espera.splice(f.espera.indexOf(x), 1)
      await Promise.resolve().then(x.fn).then(x.ok, (e) => {
        // Lo que dice Playwright por dentro (selectores, intentos) no le sirve a nadie en la pantalla: va al registro.
        if (!/Call log:|Timeout \d+ms exceeded|Target .*closed/i.test(e.message)) return x.mal(e)
        console.error('[whatsapp]', String(e.message).slice(0, 600))
        x.mal(new Error('WhatsApp tardó demasiado en contestar. Inténtalo otra vez.'))
      })
    }
    f.corre = false
  }
  const hayPrisa = (id) => !!filas.get(id)?.espera.some((x) => x.prio === 0)

  // Las últimas pláticas leídas (1.54.1), solo en memoria: al abrir un chat salen al momento y lo nuevo se agrega enseguida.
  const platicas = new Map() // 'id\nchat' -> { r, fotos, fila }
  const llavePlatica = (id, chat) => `${id}\n${chat}`
  const filaDe = (c) => (c ? `${c.hora}|${c.ultimo}` : '')
  const conFoto = (m, fotos, tengo) => (m.foto ? { ...m, foto: { ...m.foto, datos: undefined, ...(!tengo.includes(m.foto.clave) && fotos.get(m.foto.clave) && { datos: fotos.get(m.foto.clave) }) } } : m)
  const conFotos = (m, fotos, tengo) => ({ ...conFoto(m, fotos, tengo), ...(m.album && { album: m.album.map((x) => conFoto(x, fotos, tengo)) }) })
  const fotosDe = (m) => [m, ...(m.album || [])].map((x) => x.foto).filter(Boolean)
  async function leerPlatica(p, id, chat, grupo, tengo, fila = filaDe((ultimas.get(id) || []).find((c) => c.chat === chat))) {
    const k = llavePlatica(id, chat)
    const antes = platicas.get(k)
    const vistas = antes?.fotos || new Map()
    const g = subidos.get(k)
    const leidos = conCaras(id, await leerVista(p, 80, [...new Set([...vistas.keys(), ...(g?.fotos.keys() || [])])]))
    // Solo lo que va de corrido hasta el final: lo de más arriba se trae subiendo, sin saltarse nada (1.59.4).
    const final = pedazos(leidos).at(-1) || []
    const mensajes = !g?.l.length || seTocan(g.l, final) || !seTocan(g.l, leidos) ? final : leidos
    const fotos = new Map() // solo las de estos mensajes
    for (const m of mensajes) for (const x of fotosDe(m)) fotos.set(x.clave, x.datos || vistas.get(x.clave) || g?.fotos.get(x.clave))
    const r = { mensajes: mensajes.map((m) => conFotos(m, new Map(), [])), grupo: grupo ?? antes?.r.grupo ?? null, ...conCaras(id, [await cabeza(p)])[0] }
    platicas.delete(k)
    if (mensajes.length) platicas.set(k, { r, fotos, fila })
    if (platicas.size > 60) platicas.delete(platicas.keys().next().value)
    if (!mensajes.length) return { ...r, grupo }
    // Con lo que ya se había subido: la pantalla recibe la plática llena, no los seis que WhatsApp tiene dibujados (1.59.1).
    const x = anotar(k, unirMensajes(g?.l || [], r.mensajes), fotos)
    const primero = x.l.findIndex((m) => m.id === r.mensajes.find(conId)?.id)
    return { ...r, grupo, mensajes: x.l.slice(Math.max(0, Math.min(primero < 0 ? x.l.length : primero, x.l.length - 40))).map((m) => conFotos(m, x.fotos, tengo)) }
  }

  // ---------- mensajes anteriores (1.59.1) ----------
  // Lo que se va subiendo de cada plática se guarda en memoria y se sigue subiendo solo mientras alguien la ve: al deslizar, lo
  // anterior ya está. Antes cada vez se regresaba al final, WhatsApp soltaba lo cargado y había que subir todo de nuevo.
  const subidos = new Map() // 'id\nchat' -> { l: mensajes sin sus fotos, fotos, tope }
  function anotar(k, l, fotos = new Map()) {
    const x = subidos.get(k) || { l: [], fotos: new Map(), tope: 0 }
    if (x.l.length && !l.some((m) => conId(m) && x.l.some((y) => y.id === m.id))) x.tope = 0 // se empezó de nuevo
    x.l = l.slice(-1500)
    if (l.length > 1500) x.tope = 0
    for (const [c, d] of fotos) if (d) x.fotos.set(c, d)
    while (x.fotos.size > 250) x.fotos.delete(x.fotos.keys().next().value)
    subidos.delete(k)
    subidos.set(k, x)
    if (subidos.size > 10) subidos.delete(subidos.keys().next().value)
    return x
  }
  const corregir = (id, chat, mensaje, cambio) => { const x = subidos.get(llavePlatica(id, chat)); if (x) x.l = cambio ? x.l.map((m) => (m.id === mensaje ? { ...m, ...cambio } : m)) : x.l.filter((m) => m.id !== mensaje) }
  const lugarDe = (l, primeros) => { for (const q of primeros) { const i = l.findIndex((m) => m.id === q || esDeAlbum(m, q)); if (i >= 0) return i } return -1 }
  const cuantosAntes = (l, primeros) => { const i = lugarDe(l, primeros); return i < 0 ? 0 : l.slice(0, i).filter(conId).length }
  // Lo de antes de lo que la pantalla ya tiene, si ya está en memoria. null = hay que ir por ello.
  function deMemoria(id, chat, primeros, tengo, minimo) {
    const x = subidos.get(llavePlatica(id, chat))
    const i = x ? lugarDe(x.l, primeros) : -1
    if (i < 0) return null
    const tope = Date.now() - x.tope < 60000
    if (cuantosAntes(x.l, primeros) < minimo && !tope) return null
    const desde = Math.max(0, i - 40)
    return { mensajes: x.l.slice(desde, i + 8).map((m) => conFotos(m, x.fotos, tengo)), grupo: null, hueco: false, tope: tope && !desde, ms: x.ms }
  }
  // Sube por el chat abierto desde donde se quedó, guardando lo que va saliendo. Solo lee lo que no tenía.
  async function subirMas(p, id, chat, seguir, { maximoMs = 8000, ceder } = {}) {
    const k = llavePlatica(id, chat)
    const leer = async () => {
      const x = subidos.get(k)
      const l = conCaras(id, await leerVista(p, 250, [...(x?.fotos.keys() || [])], Object.fromEntries((x?.l || []).filter((m) => conId(m) && !m.borrosa).map((m) => [m.id, m.fecha || '']))))
      const fotos = new Map()
      for (const m of l) for (const y of fotosDe(m)) if (y.datos) fotos.set(y.clave, y.datos), delete y.datos
      anotar(k, x?.l || [], fotos)
      return l
    }
    const tengo = () => subidos.get(k)?.l || []
    let primera = await leer()
    if (!seTocan(tengo(), primera)) {
      await alFinal(p, 1)
      primera = await leer()
      if (!seTocan(tengo(), primera)) anotar(k, pedazos(primera).at(-1) || []) // se empieza de nuevo desde lo más reciente
    }
    const r = await subirJuntando(p, leer, seguir, { maximoMs, ceder, todos: pegar(tengo(), primera), alJuntar: (l) => anotar(k, l), fallas: subidos.get(k).fallas })
    Object.assign(subidos.get(k), { fallas: r.fallas, ms: { ...r.ms, hueco: r.hueco } })
    if (r.tope) subidos.get(k).tope = Date.now()
    return r
  }
  // Mientras nadie pide otra cosa, sigue subiendo hasta tener 60 mensajes antes de lo que ya se ve; al terminar regresa al final.
  const precargas = new Map() // id -> { k, primeros }
  const bajadas = new Map()
  async function precargar(id, chat, mensajes) {
    const primeros = mensajes.filter(conId).slice(0, 8).map((m) => m.id)
    if (!adelantar || !primeros.length) return
    const k = llavePlatica(id, chat)
    const ya = precargas.get(id)
    if (ya?.k === k) return void (ya.primeros = primeros)
    const esta = { k, primeros }
    precargas.set(id, esta)
    clearTimeout(bajadas.get(id))
    const faltan = (l) => cuantosAntes(l, esta.primeros) < 60
    try {
      for (let v = 0; v < 15 && precargas.get(id) === esta && faltan(subidos.get(k)?.l || []); v++) {
        const sigue = await enFila(id, async () => {
          const p = await paginaDe(id)
          if (precargas.get(id) !== esta || !(await abiertoEs(p, chat))) return false
          return !(await subirMas(p, id, chat, faltan, { maximoMs: 5000, ceder: () => hayPrisa(id) })).tope
        }, 1)
        if (!sigue) break
      }
    } catch {} // es un adelanto: si falla, se pide al deslizar
    if (precargas.get(id) !== esta) return
    precargas.delete(id)
    bajadas.set(id, setTimeout(() => enFila(id, async () => { const p = await paginaDe(id); if (subida.has(p) && (await abiertoEs(p, chat))) await alFinal(p) }, 2).catch(() => {}), 15000))
    bajadas.get(id).unref?.()
  }
  const olvidarPlaticas = (id) => { for (const m of [platicas, personasDe, subidos]) for (const k of m.keys()) if (k.startsWith(`${id}\n`)) m.delete(k) }

  // Deja listos los chats de arriba cuando nadie está usando WhatsApp (1.54.1). SOLO los que ya no tienen nada sin leer: abrir
  // uno pendiente lo marcaría como leído en el teléfono. Al terminar regresa al chat que estaba abierto, o lo cierra.
  const adelantando = new Set()
  async function adelantarChats(id) {
    if (!adelantar || adelantando.has(id) || String(id).startsWith('yo:')) return
    adelantando.add(id)
    const ya = new Set()
    let previo
    let ultimo = ''
    try {
      await new Promise((r) => setTimeout(r, esperaAdelanto).unref?.())
      for (;;) {
        const c = (ultimas.get(id) || []).slice(0, 15).find((x) => !x.noLeidos && !ya.has(x.chat) && platicas.get(llavePlatica(id, x.chat))?.fila !== filaDe(x))
        if (!c) break
        ya.add(c.chat)
        await enFila(id, async () => {
          const p = await paginaDe(id)
          const lista = conLlave(id, await leerLista(p, 40))
          const fila = lista.find((x) => x.chat === c.chat)
          if (!fila || fila.noLeidos || lista.filter((x) => x.chat === c.chat).length > 1) return
          if (previo === undefined) {
            previo = ''
            for (const x of lista) if (!previo && (await abiertoEs(p, x.chat))) previo = x.chat
          }
          const abierto = await abrirDeLista(p, id, c.chat)
          if (!abierto) return
          ultimo = c.chat
          await mensajesListos(p, true)
          await alFinal(p, 1)
          await leerPlatica(p, id, c.chat, await p.evaluate(ES_GRUPO_ABIERTO).catch(() => null), [], filaDe(fila))
        }, 2)
      }
      if (ultimo && ultimo !== previo)
        await enFila(id, async () => {
          const p = await paginaDe(id)
          if (!(await abiertoEs(p, ultimo))) return // alguien ya abrió el suyo
          const fila = previo && conLlave(id, await leerLista(p, 40)).find((x) => x.chat === previo)
          if (fila && !fila.noLeidos && (await abrirDeLista(p, id, previo))) return
          if (!(await p.locator(ENCIMA).filter({ visible: true }).count())) await p.keyboard.press('Escape')
        }, 2)
    } catch {} // es solo un adelanto: se abre como siempre
    adelantando.delete(id)
  }
  const sesion = (puestoId) => ({ id: `puesto-${puestoId}`, usuario: `puesto-${puestoId}`, mantenerAbierto: true, unaPagina: true })

  // WhatsApp «mío» (1.32.7): el que la persona abrió en su panel Navegador (su propio perfil). Clave 'yo:<id>'.
  const personas = new Map() // 'yo:<id>' -> usuario
  const esPropio = (id) => typeof id === 'string' && id.startsWith('wa:') // el de la pestaña WhatsApp (sin puesto)
  const esPersonal = (id) => esPropio(id) || (typeof id === 'string' && id.startsWith('yo:'))
  async function paginaDe(id) {
    if (!esPersonal(id)) return irAWhatsApp(sesion(puesto(id).id))
    if (esPropio(id)) return irAWhatsApp(sesionPropia(Number(id.slice(3))))
    const usuario = personas.get(id)
    if (!usuario) throw new Error('Vuelve a pedirlo: no encontré tu navegador.')
    const p = await navegador.pagina(usuario)
    if (!p.url().startsWith(url)) await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 })
    return p
  }

  async function irAWhatsApp(quien) {
    const p = await navegador.pagina(quien)
    if (!p.url().startsWith(url)) {
      await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 })
    }
    return p
  }

  async function estadoDe(p, esperarMs = 20000) {
    const fin = Date.now() + esperarMs
    while (Date.now() < fin) {
      if (await p.locator(SELECTORES.listaChats).count()) return 'vinculado'
      if (await p.locator(SELECTORES.qr).count()) return 'qr'
      const usarAqui = p.getByRole('button', { name: SELECTORES.usarAqui })
      if (await usarAqui.count()) await usarAqui.first().click().catch(() => {})
      await p.waitForTimeout(700)
    }
    return 'cargando'
  }

  async function asegurarVinculado(p, id) {
    const e = anotarEstado(id, await estadoDe(p))
    if (e === 'qr' && esPropio(id)) throw new Error('Tu WhatsApp todavía no está vinculado: ábrelo en la pestaña WhatsApp y escanea el código con tu teléfono.')
    if (e === 'qr' && esPersonal(id)) throw new Error('Tu WhatsApp no está vinculado en el panel Navegador: ábrelo ahí (web.whatsapp.com) y escanea el QR con tu teléfono.')
    if (e === 'qr') throw new Error('El WhatsApp de este puesto no está vinculado: ábrelo en la pestaña WhatsApp y escanea el QR con el teléfono del puesto.')
    if (e !== 'vinculado') throw new Error('WhatsApp Web no terminó de cargar; intenta de nuevo en un momento.')
    await quitarNovedades(p)
  }

  // Los avisos de WhatsApp salen encima de todo y no dejan abrir ni escribir (1.52.2 «Novedades», 1.53.2 «Recibe
  // notificaciones»). Solo se quitan los que se pueden dejar para después («Ahora no») y el de novedades; cualquier otro
  // (condiciones, cerrar sesión…) lo contesta una persona desde «Ver la página completa».
  async function quitarNovedades(p) {
    try {
      for (let i = 0; i < 3; i++) {
        const aviso = p.locator('[data-wds-dialog-overlay], [role="dialog"]').filter({ visible: true })
        if (!(await aviso.count())) return
        const luego = aviso.getByRole('button', { name: /^(ahora no|m[aá]s tarde|no,? gracias|not now|later|no,? thanks)$/i }).first()
        const novedades = aviso.filter({ hasText: /novedades en whatsapp|what.?s new on whatsapp/i }).getByRole('button', { name: /^(continuar|continue|aceptar|ok|entendido|got it)$/i }).first()
        const boton = (await luego.count()) ? luego : (await novedades.count()) ? novedades : null
        if (!boton) return
        await boton.click({ timeout: 3000 })
        await p.waitForTimeout(300)
      }
    } catch {} finally {
      await despejar(p).catch(() => {})
    }
  }
  // Lo que haya quedado encima de la lista de chats se cierra solo (1.56.5): al bajar un PDF se quedaba abierto su visor y nadie
  // podía abrir otro chat. Un aviso que pregunta algo no se contesta. Su forma va a la bitácora, una vez cada una.
  // Regresa true si ya no hay nada encima.
  const tapas = new Set()
  async function despejar(p) {
    for (let i = 0; i < 4; i++) {
      const que = await p.evaluate(TAPADO)
      if (!que) return true
      const forma = await p.evaluate(`(${ESQUELETO})(document.querySelector('[data-labcel-tapa]'))`)
      if (!tapas.has(forma) && tapas.size < 30) {
        tapas.add(forma)
        registrar(db, null, 'whatsapp_medio_falla', `encima (${que.pregunta ? 'pregunta algo' : que.cierra ? 'con botón de cerrar' : 'sin botón'}): ${forma}`)
      }
      if (que.pregunta) return false
      if (que.cierra && i < 2) await p.locator('[data-labcel-cierra]').first().click({ timeout: 1500 }).catch(() => p.keyboard.press('Escape'))
      else await p.keyboard.press('Escape')
      await p.waitForTimeout(300)
    }
    return !(await p.evaluate(TAPADO))
  }
  // Un clic que no espera medio minuto: si algo lo tapa, se quita el aviso y se intenta una vez más.
  // Si ni así se quita (y no es una pregunta), WhatsApp se carga de nuevo: se sigue desde la lista de chats.
  async function recargarTapado(p) {
    const que = await p.evaluate(TAPADO).catch(() => null)
    if (!que || que.pregunta) return
    await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 })
    await estadoDe(p)
    await p.evaluate(AYUDAS) // se van con la página
    await quitarNovedades(p)
  }
  async function tocar(p, donde, { recargar = false } = {}) {
    try {
      await donde.click({ timeout: 2500 })
    } catch {
      await quitarNovedades(p)
      if (recargar) await recargarTapado(p)
      await donde.click({ timeout: 4000 }).catch(() => {
        throw new Error('WhatsApp tiene un aviso encima que no deja seguir. Ábrelo en «Ver la página completa» y contéstalo, o inténtalo otra vez.')
      })
    }
  }

  // Sube hasta encontrar un mensaje que la pantalla ya enseñó, y lo deja marcado.
  // WhatsApp solo tiene puesto un pedazo de la plática: se busca de lo más reciente hacia arriba, pantalla por pantalla, y si
  // al traer lo anterior se brinca mensajes, se baja hasta tocar lo ya visto (1.56.4; antes 12 brincos y podía pasarse).
  async function irAlMensaje(p, mensaje) {
    const esta = () => marcarMensaje(p, mensaje)
    if (await esta()) return
    const ids = () => p.evaluate(() => [...document.querySelectorAll('#main [data-id]')].map((x) => x.getAttribute('data-id')))
    const fin = Date.now() + 25000
    await alFinal(p, 1)
    if (await esta()) return
    const vistos = new Set(await ids())
    for (let quietas = 0; quietas < 3 && Date.now() < fin; ) {
      if (await mover(p, 'sube')) {
        // Hasta arriba de lo cargado: se pide lo anterior y se espera a que llegue.
        const habia = (await ids()).join()
        await subir(p)
        let llego = false
        for (let i = 0; i < 12 && !llego; i++) {
          await p.waitForTimeout(100)
          llego = (await ids()).join() !== habia
        }
        quietas = llego ? 0 : quietas + 1
      } else await p.waitForTimeout(90)
      if (await esta()) return
      let hoy = await ids()
      for (let i = 0; i < 40 && hoy.length && !hoy.some((x) => vistos.has(x)) && Date.now() < fin; i++) {
        await mover(p, 'baja')
        await p.waitForTimeout(100)
        if (await esta()) return
        hoy = [...new Set([...hoy, ...(await ids())])]
      }
      for (const x of hoy) vistos.add(x)
    }
    throw new Error('No encontré ese mensaje en WhatsApp.')
  }
  const listaStickers = new Map() // id -> [{ clave, huella }]
  // Fotos de perfil: a la pantalla le llega una clave; la dirección (con su firma) se queda aquí.
  const caras = new Map()
  const conCaras = (id, lista) =>
    lista.map((x) => {
      if (!x.cara) return x
      const clave = almacen.claveDe(id, 'cara', new URL(x.cara).pathname)
      caras.delete(clave)
      caras.set(clave, x.cara)
      if (caras.size > 3000) caras.delete(caras.keys().next().value)
      return { ...x, cara: clave }
    })
  // Quiénes están en el grupo y su foto, de la parte de arriba del chat.
  const cabeza = (p) =>
    p.evaluate(() => {
      const h = document.querySelector('#main header')
      const cara = [...(h?.querySelectorAll('img') || [])].find((i) => /^https:\/\/[\w.-]+\.whatsapp\.net\//.test(i.src))?.src
      const gente = [...(h?.querySelectorAll('span') || [])].map((s) => s.getAttribute('title') || s.innerText || '').find((t, i) => i && /[^,]+, [^,]+/.test(t)) || ''
      return { ...(cara && { cara }), ...(gente && { gente: gente.slice(0, 600) }) }
    }).catch(() => ({}))

  // Una mirada = lo que hay ahora en la página: el chat abierto (su nombre y su huella), la fila de cada chat y la lista.
  const miradas = new Map() // id -> { cuando, valor }
  // Páginas que están arriba en la plática por ir por lo anterior: lo que se ve ahí no dice si llegó algo, eso lo dice la fila
  // del chat en la lista (1.59.1). Antes cada pedazo que se subía parecía un mensaje nuevo y se volvía a leer todo.
  const subida = new WeakSet()
  function mirada(id) {
    const m = miradas.get(id)
    if (m && Date.now() - m.cuando < 450) return m.valor
    const valor = paginaDe(id)
      .then(async (p) => ({ p, ...(await p.evaluate((fila) => {
          const huella = (t) => { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0; return h.toString(36) }
          const main = document.querySelector('#main')
          const ids = [...(main?.querySelectorAll('[data-id]') || [])].slice(-6)
          const ultimas = [...(main?.querySelectorAll('[role="row"]') || [])].slice(-12)
          const fotos = ultimas.reduce((n, x) => n + x.querySelectorAll('img[src^="blob:"]').length, 0)
          // Palomitas y reacciones también son cambios.
          const marcas = ultimas.flatMap((x) => [...x.querySelectorAll('[aria-label*="reacci" i], [aria-label*="reaction" i], [data-icon*="msg-"], [aria-label*="leído" i], [aria-label*="entregado" i], [aria-label*="enviado" i]')]).map((x) => (x.getAttribute('aria-label') || '') + (x.dataset.icon || '')).filter((x) => !/^\s*reaccionar/i.test(x)).join()
          const abierto = ids.map((x) => x.getAttribute('data-id') + (x.innerText || '').length).join() + `|${fotos}|${marcas}`
          const escribe = /[^|\n]*(escribiendo|grabando|typing|recording)[^|\n]*/i
          const filas = {}
          const todas = [...document.querySelectorAll(fila)].slice(0, 30).map((x) => {
            const nombre = x.querySelector('span[title]')?.getAttribute('title') || ''
            const t = x.innerText
            // Sin el número de no leídos: leerlo también lo cambia y no es un mensaje nuevo.
            const suya = `${nombre}\u2063${window.__labcel?.marca?.(x) || ''}`
            if (nombre && !escribe.test(t)) filas[suya] = filas[nombre] = huella(t.split('\n').filter((l) => !/^\d+$|no le[ií]do|sin leer|unread/i.test(l.trim())).join('|'))
            return t.replace(escribe, '')
          })
          return { abierto: main ? huella(abierto) : '', filas, lista: huella(todas.join('|')), bajada: (document.querySelector('#pane-side')?.scrollTop || 0) > 2 }
        }, SELECTORES.filaChat)) }))
      .catch(() => null)
    miradas.set(id, { cuando: Date.now(), valor })
    // Con la lista abajo no se ve lo que llega arriba (1.56.7): se sube en cuanto nadie la esté usando.
    valor.then((m) => {
      if (!m?.bajada || filas.get(id)?.corre) return
      enFila(id, () => listaArriba(m.p), 2).catch(() => {})
    })
    return valor
  }
  // La firma de lo que ve UNA persona: 'chat~fila.lista'. Si en la página está abierto otro chat (de otra persona del puesto o de
  // la IA), «chat» va vacío y se compara la fila: ahí se nota si le llegó algo, sin abrirlo ni quitarle el suyo a nadie (1.54).
  async function firmaDe(id, chat) {
    const m = await mirada(id)
    if (!m) return ''
    const esEl = chat && (await abiertoEs(m.p, chat).catch(() => false))
    return `${esEl && !subida.has(m.p) ? m.abierto : ''}~${m.filas[chat] || ''}.${m.lista}`
  }

  // Quita lo que quedó escrito en el buscador (si no, la «lista de chats» serían los resultados de la búsqueda anterior).
  async function limpiarBusqueda(p) {
    try {
      const b = p.locator(SELECTORES.buscador).first()
      if (!String((await b.evaluate((e) => e.value ?? e.innerText)) || '').trim()) return
      await b.click()
      await p.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A')
      await p.keyboard.press('Delete')
      await listaQuieta(p, 200, 1000)
    } catch {}
  }
  // Espera a que la lista deje de cambiar (1.52.2; antes, tiempos fijos): dos lecturas iguales después de `minimo` ms.
  async function listaQuieta(p, minimo, maximo) {
    const leer = () => p.evaluate((sel) => [...document.querySelectorAll(sel)].map((e) => e.getAttribute('title')).join('|'), `${SELECTORES.listaChats} span[title]`)
    const desde = Date.now()
    await p.waitForTimeout(minimo)
    let antes = await leer()
    while (Date.now() - desde < maximo) {
      await p.waitForTimeout(150)
      const hoy = await leer()
      if (hoy && hoy === antes) return
      antes = hoy
    }
  }

  // Mueve la lista de chats: 'arriba' o 'abajo' (casi una pantalla). true = se movió. La que se desplaza es la propia lista o
  // algo que la envuelve, según la versión de WhatsApp.
  const moverLista = (p, como) =>
    p.evaluate(({ sel, como }) => {
      let caja = document.querySelector(sel)
      while (caja && caja !== document.body && caja.scrollHeight <= caja.clientHeight + 5) caja = caja.parentElement
      if (!caja || caja === document.body) return false
      const antes = caja.scrollTop
      caja.scrollTop = como === 'arriba' ? 0 : antes + caja.clientHeight * 0.8
      return caja.scrollTop !== antes
    }, { sel: SELECTORES.listaChats, como })
  // WhatsApp solo dibuja los chats que se ven: si la lista quedó abajo, se leían puros chats viejos (1.56.6). Se sube y se
  // espera a que dibuje los de arriba; a veces, al cargar más, la regresa.
  async function listaArriba(p) {
    for (let i = 0; i < 4 && (await moverLista(p, 'arriba')); i++) await listaQuieta(p, 150, 1200)
  }

  // Lee la lista de chats, los más recientes primero. No abre ningún chat.
  async function leerLista(p, max = 30, { conBusqueda = false } = {}) {
    if (!conBusqueda) {
      await limpiarBusqueda(p)
      await listaArriba(p)
    }
    await p.evaluate(AYUDAS)
    return p.evaluate(
      ({ sel, max, rxTxt, lista }) => {
        const rx = new RegExp(rxTxt, 'i')
        let caja = document.querySelector(lista)
        while (caja && caja !== document.body && caja.scrollHeight <= caja.clientHeight + 5) caja = caja.parentElement
        const tope = caja && caja !== document.querySelector(lista) ? 0 : caja?.scrollTop || 0
        // WhatsApp acomoda las filas con posiciones: el orden de la pantalla no es el del documento.
        const filas = [...document.querySelectorAll(sel)].filter((f) => !f.querySelector('[role="listitem"], [role="row"]')).map((f) => [f.getBoundingClientRect().top, f]).sort((a, b) => a[0] - b[0]).map((x) => x[1])
        return filas.slice(0, max).map((fila) => {
          const nombre = fila.querySelector('span[title]')?.getAttribute('title') || fila.innerText.split('\n')[0] || ''
          const lineas = fila.innerText.split('\n').map((x) => x.trim()).filter(Boolean)
          let noLeidos = 0
          const badge = [...fila.querySelectorAll('[aria-label]')].find((x) => rx.test(x.getAttribute('aria-label')))
          if (badge) noLeidos = parseInt(badge.textContent, 10) || parseInt(badge.getAttribute('aria-label'), 10) || 1
          const hora = lineas.find((l) => /^(\d{1,2}:\d{2}(\s?[ap]\.?\s?m\.?)?|ayer|yesterday|\d{1,2}\/\d{1,2}\/\d{2,4}|lunes|martes|miércoles|jueves|viernes|sábado|domingo)$/i.test(l)) || ''
          const cara = [...fila.querySelectorAll('img')].find((i) => /^https:\/\/[\w.-]+\.whatsapp\.net\//.test(i.src))?.src
          const fijado = !!fila.querySelector('[aria-label*="fijad" i], [aria-label*="pinned" i], [data-icon^="pin"], [data-icon*="push-pin"]') || [...fila.querySelectorAll('svg title')].some((t) => /push-pin|^(ic-)?pin/i.test(t.textContent))
          const visto = window.__labcel.paloma(fila)
          const resto = lineas.filter((l) => l !== nombre && l !== hora && !/^\d+$/.test(l) && !/^\d+ (mensajes? )?(no le[ií]dos?|sin leer|unread)/i.test(l))
          return { nombre, marca: window.__labcel.marca(fila), y: Math.round(fila.getBoundingClientRect().top - document.querySelector(lista).getBoundingClientRect().top + tope), hora, noLeidos, ultimo: resto.join(' ').replace(/ : /, ': ').slice(0, 200), ...(cara && { cara }), ...(visto && { visto }), ...(fijado && { fijado }) }
        })
      },
      { sel: SELECTORES.filaChat, max, rxTxt: RX_NO_LEIDO.source, lista: SELECTORES.listaChats },
    )
  }
  // A cada chat su llave: el nombre, o nombre y marca si se ha visto otro que se llama igual (1.54.2).
  const repetidos = new Map() // id -> Set de nombres
  const esRepetido = (id, nombre) => !!repetidos.get(id)?.has(nombre)
  // La marca del que sale en la lista con ese nombre; null = han salido dos. Con ella se abre ese aunque el buscador enseñe otro
  // viejo que se llama igual (1.59.3).
  const enLista = new Map() // id -> Map nombre -> marca | null
  const suMarca = (id, nombre) => enLista.get(id)?.get(nombre) || undefined
  const deLista = (id, chat) => {
    const { nombre, marca } = partirChat(chat)
    const m = marca === undefined && esRepetido(id, nombre) && suMarca(id, nombre)
    return m ? nombre + SEP + m : chat
  }
  function conLlave(id, lista, buscado = false) {
    if (!enLista.has(id)) enLista.set(id, new Map())
    const e = enLista.get(id)
    if (!buscado) for (const c of lista) if (e.get(c.nombre) !== null) e.set(c.nombre, lista.some((x) => x.nombre === c.nombre && x !== c) ? null : c.marca)
    if (!repetidos.has(id)) repetidos.set(id, new Set())
    const r = repetidos.get(id)
    const ya = new Set()
    for (const c of lista) (ya.has(c.nombre) && r.add(c.nombre), ya.add(c.nombre))
    return lista.map(({ y, ...c }) => ({ ...c, chat: r.has(c.nombre) ? `${c.nombre}${SEP}${c.marca}` : c.nombre }))
  }

  // Más chats que los de la vista (1.52.1): WhatsApp solo tiene cargadas las filas que se ven, así que baja por la lista
  // juntándolas y al final la deja arriba. No abre ninguno. `fin` = ya no hay más abajo.
  async function leerListaLarga(p, cuantos) {
    await limpiarBusqueda(p)
    await listaArriba(p)
    const juntos = new Map()
    let fin = false
    try {
      for (let i = 0; i < 80 && juntos.size < cuantos && !fin; i++) {
        for (const c of await leerLista(p, 80, { conBusqueda: true })) if (c.nombre && ![...juntos.values()].some((x) => x.nombre === c.nombre && (x.marca === c.marca || Math.abs(x.y - c.y) < 30))) juntos.set(juntos.size, c)
        if (juntos.size >= cuantos) break
        fin = !(await moverLista(p, 'abajo'))
        await p.waitForTimeout(250)
      }
    } finally {
      await listaArriba(p).catch(() => {}) // aunque algo falle: si no, los demás ven chats viejos
    }
    return { chats: [...juntos.values()], fin }
  }

  // ¿El chat que está abierto es este? Compara solo letras y números (los emojis del nombre son imágenes en la cabecera).
  const esElAbierto = (p, nombre) =>
    p.evaluate((n) => {
      const limpio = (s) => String(s || '').normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()
      const q = limpio(n)
      const partes = [...document.querySelectorAll('#main header span')]
      // Un nombre de puros emojis: se compara por los emojis, no se da por bueno cualquiera.
      if (!q) return partes.some((s) => s.getAttribute('title')?.trim() === n || s.textContent.trim() === n || [...s.querySelectorAll('img')].map((i) => i.alt).join('') === n.replace(/\s/g, ''))
      return !!partes.length && (partes.some((s) => limpio(s.getAttribute('title')) === q || limpio(s.textContent) === q))
    }, nombre)

  // La marca del chat abierto cuadra con la que se pidió (1.54.2). Sin foto en la fila = sin foto arriba.
  const cuadra = async (p, marca) => {
    if (marca === undefined) return true
    await p.evaluate(AYUDAS)
    const m = await p.evaluate(() => { const h = document.querySelector('#main header'); return h ? window.__labcel.marca(h) : null })
    return m !== null && (marca.startsWith('f') ? m === marca : !m.startsWith('f'))
  }
  const abiertoEs = async (p, chat) => {
    const { nombre, marca } = partirChat(chat)
    return (await esElAbierto(p, nombre)) && cuadra(p, marca)
  }
  // Espera a que el chat abierto sea ESE. Nada se lee ni se escribe sin esto: la lista se mueve y un clic puede caer al lado.
  async function confirmar(p, nombre, marca, ms = 4000) {
    const desde = Date.now()
    while (Date.now() - desde < ms) {
      if ((await esElAbierto(p, nombre)) && (await cuadra(p, marca))) {
        // Sin foto que comparar, se mira otra vez: la del otro chat pudo no haber llegado todavía.
        await p.waitForTimeout(marca === undefined || marca.startsWith('f') ? 120 : 700)
        if ((await esElAbierto(p, nombre)) && (await cuadra(p, marca))) return true
      }
      await p.waitForTimeout(100)
    }
    return false
  }
  // Las filas a la vista, de arriba abajo: [{ nombre, marca }].
  async function filasALaVista(p) {
    await p.evaluate(AYUDAS)
    return p.evaluate((sel) => [...document.querySelectorAll(sel)].map((f) => ({ f, s: f.querySelector('span[title]'), y: f.getBoundingClientRect().top })).filter((x) => x.s && !x.f.querySelector('[role="listitem"], [role="row"]')).sort((a, b) => a.y - b.y).map((x) => ({ nombre: x.s.getAttribute('title') || '', marca: window.__labcel.marca(x.f) })), SELECTORES.filaChat)
  }
  // Toca la fila de ESE chat, buscándola en el mismo instante (no por su lugar en la lista, que cambia).
  async function tocarFila(p, { nombre, marca, n = 0 }) {
    subida.delete(p)
    await p.evaluate(AYUDAS)
    const marcar = () => p.evaluate(({ sel, nombre, marca, n }) => {
      for (const x of document.querySelectorAll('[data-labcel-toca]')) x.removeAttribute('data-labcel-toca')
      const l = [...document.querySelectorAll(sel)].map((f) => ({ f, s: f.querySelector('span[title]'), y: f.getBoundingClientRect().top })).filter((x) => x.s?.getAttribute('title') === nombre && !x.f.querySelector('[role="listitem"], [role="row"]') && window.__labcel.marca(x.f) === marca).sort((a, b) => a.y - b.y)
      l[n]?.s.setAttribute('data-labcel-toca', '')
      return !!l[n]
    }, { sel: SELECTORES.filaChat, nombre, marca, n })
    // La lista se vuelve a dibujar y se lleva la señal: en cada intento se busca la fila de nuevo.
    for (let i = 0; ; i++) {
      if (!(await marcar())) return false
      // Sin nada encima y aun así no se deja: la fila se está moviendo (llegan mensajes). Se toca sin esperar a que se quede quieta.
      const quieta = i < 2 || (await p.evaluate(TAPADO))
      const ya = await p.locator('[data-labcel-toca]').first().click({ timeout: 1500, force: !quieta }).then(() => true, () => false)
      if (ya) break
      if (i >= 3) throw new Error('WhatsApp tiene un aviso encima que no deja seguir. Ábrelo en «Ver la página completa» y contéstalo, o inténtalo otra vez.')
      await quitarNovedades(p)
      if (i === 1) await recargarTapado(p)
    }
    await p.locator(SELECTORES.chatAbierto).waitFor({ timeout: 10000 })
    await moverLista(p, 'arriba') // para tocar una fila de abajo, el navegador baja la lista
    return true
  }

  // Abre el chat que la persona tocó en la lista (1.52): directo de la fila, sin buscarlo ni recargar la página (con un
  // número, abrirChat la recarga y tarda). null si no se ve, si hay dos iguales o si no se confirma: entonces abrirChat.
  async function abrirDeLista(p, id, chat) {
    const { nombre, marca } = partirChat(chat)
    if (marca === undefined && esRepetido(id, nombre)) throw VARIOS(nombre)
    const listo = async () => ({ nombre, grupo: await p.evaluate(ES_GRUPO_ABIERTO).catch(() => null) })
    const suya = async () => {
      const l = (await filasALaVista(p)).filter((x) => x.nombre.trim() === nombre)
      const c = marca === undefined ? l : l.filter((x) => x.marca === marca)
      return { fila: c.length === 1 ? c[0] : null, varias: marca === undefined && l.length > 1 }
    }
    // Ya estaba abierto (y no hay otro que se llame igual a la vista): no hay nada que abrir.
    let r = await suya()
    if (!r.varias && (await abiertoEs(p, chat))) return listo()
    // Si ya se ve (también entre lo que se acaba de buscar) se toca ahí; borrar la búsqueda lo quitaría de la vista.
    if (!r.fila) {
      await limpiarBusqueda(p)
      r = await suya()
    }
    if (!r.fila || !(await tocarFila(p, r.fila))) return null
    return (await confirmar(p, nombre, marca)) ? listo() : null
  }
  // Al abrir, WhatsApp pone primero un renglón suelto (el aviso de cifrado o la fecha) y luego los mensajes: se espera a que
  // dejen de llegar. Un chat de un solo renglón espera un poco más, por si faltan (1.53.1).
  // rapido (la pantalla, que vuelve a preguntar al segundo): con tres mensajes a la vista ya se enseñan.
  async function mensajesListos(p, rapido = false) {
    const contar = () => p.locator(rapido ? '#main [data-id], #main [data-pre-plain-text]' : '#main [role="row"], #main [data-pre-plain-text]').count()
    const desde = Date.now()
    let antes = -1
    while (Date.now() - desde < 4000) {
      const n = await contar()
      if (rapido && n > 2) return
      if (n && n === antes && (n > 2 || Date.now() - desde > (rapido ? 700 : 1800))) return
      if (rapido && Date.now() - desde > 1500) return // puras fotos o un chat vacío
      antes = n
      await p.waitForTimeout(rapido ? 80 : 150)
    }
  }
  // Espera a que salga ESE chat entre los resultados (solo para mirar: al mandar se espera a que la lista se quede quieta).
  async function saleEnLista(p, nombre, maximo = 2500) {
    const desde = Date.now()
    for (let vez = 0; vez < 2 && Date.now() - desde < maximo; ) {
      await p.waitForTimeout(80)
      const t = await p.evaluate((sel) => [...document.querySelectorAll(sel)].map((e) => e.getAttribute('title') || ''), `${SELECTORES.listaChats} span[title]`)
      vez = t.some((x) => normalChat(x) === normalChat(nombre)) ? vez + 1 : 0
    }
  }
  // lista = lo pide la pantalla: el chat es el que la persona tocó, nunca se adivina entre dos iguales.
  const abrir = async (p, id, chat, tipo, lista) => (lista && (await abrirDeLista(p, id, chat))) || abrirChat(p, chat, tipo, { rapido: lista, id })
  // Antes de mandar algo desde la pantalla (1.54.2): los mensajes que la persona está viendo tienen que ser los del chat abierto.
  async function mismoChat(p, vistos) {
    if (!vistos.length) return
    await mensajesListos(p, true)
    for (let i = 0; i < 25; i++) {
      if (i % 5 === 0) await alFinal(p, 1)
      if (await p.evaluate((ids) => { const s = new Set(ids); return [...document.querySelectorAll('#main [data-id]')].some((x) => s.has(x.getAttribute('data-id'))) }, vistos)) return
      await p.waitForTimeout(120)
    }
    throw new Error('El chat que se abrió en WhatsApp no es el que tienes en pantalla, así que no mandé nada. Vuelve a tocarlo en la lista.')
  }

  // El chat abierto como se ve en WhatsApp (1.52): quién, hora, texto y fotos chicas. tengo = fotos que la pantalla ya trae.
  // ya = { id: fecha } de los que no hace falta volver a leer (1.59.1): solo se dice dónde van.
  async function leerVista(p, max, tengo, ya = {}) {
    await p.evaluate(AYUDAS)
    return p.evaluate(
      async ({ sel, max, tengo, ya }) => {
        const RX_HORA = /^\d{1,2}:\d{2}(\s?[ap]\.?\s?m\.?)?$/i
        const main = document.querySelector('#main')
        if (!main) return []
        // innerText se come los emojis (son imágenes): se arma el texto a mano.
        // Negritas, cursivas y tachado regresan a sus signos (*así*), como los escribe WhatsApp.
        const SIGNO = { STRONG: '*', B: '*', EM: '_', I: '_', DEL: '~', S: '~' }
        const texto = (n) => {
          if (n.nodeType === 3) return n.data
          if (n.nodeName === 'IMG') return n.alt || ''
          if (n.nodeName === 'BR') return '\n'
          const t = [...n.childNodes].map(texto).join('')
          const s = SIGNO[n.nodeName]
          return s && t.trim() ? s + t + s : t
        }
        const RX_CARA = /^https:\/\/[\w.-]+\.whatsapp\.net\//
        // La foto de quien escribe va a un lado del mensaje, no siempre dentro de su fila (1.54.1): se busca por la altura.
        const deCara = [...main.querySelectorAll('img')].filter((i) => RX_CARA.test(i.src) && !i.closest('header, footer') && i.clientWidth >= 18 && i.clientWidth <= 56).map((i) => { const c = i.getBoundingClientRect(); return { src: i.src, y: c.top + c.height / 2 } })
        let filas = [...main.querySelectorAll('[role="row"]')].filter((f) => !f.querySelector('[role="row"]'))
        if (!filas.length) filas = [...main.querySelectorAll('[data-pre-plain-text]')]
        const r = []
        let fotos = 0
        // ¿Va pegado al de arriba? WhatsApp a veces solo tiene dibujados dos pedazos, con un hueco en medio (1.59.1).
        filas = filas.slice(-max)
        const pegado = window.__labcel.pegados(filas)
        for (const f of filas.reverse()) {
          const suId = f.closest('[data-id]')?.getAttribute('data-id') || f.querySelector('[data-id]')?.getAttribute('data-id') || ''
          if (suId && Object.hasOwn(ya, suId)) {
            r.unshift({ id: suId, ya: true, fecha: ya[suId], hora: f.innerText.split('\n').map((x) => x.trim()).findLast((l) => RX_HORA.test(l)) || '', junto: pegado.get(f) })
            continue
          }
          const conPre = f.matches('[data-pre-plain-text]') ? f : f.querySelector('[data-pre-plain-text]')
          const pre = /^\[([^,\]]+),\s*([^\]]+)\]\s*([\s\S]*?):?\s*$/.exec(conPre?.getAttribute('data-pre-plain-text') || '')
          const lineas = f.innerText.split('\n').map((x) => x.trim()).filter(Boolean)
          // Lo citado y las reacciones van aparte: su foto o su texto no son de este mensaje (1.54).
          const dentro = f.querySelector('.quoted-mention')
          const cita = f.querySelector('[aria-label*="mensaje citado" i], [aria-label*="quoted message" i]') || dentro?.closest('[role="button"], button') || dentro?.parentElement
          const reacs = [...f.querySelectorAll('[aria-label*="reacci" i], [aria-label*="reaction" i]')].filter((x) => !/^\s*reaccionar/i.test(x.getAttribute('aria-label')) && !x.closest('[data-testid^="reactions_hover"], [role="menu"]') && !x.parentElement.closest('[aria-label*="reacci" i], [aria-label*="reaction" i]'))
          const aparte = (e) => !!cita?.contains(e) || reacs.some((r) => r.contains(e))
          for (const x of [cita, ...reacs]) for (const l of x?.innerText.split('\n') || []) { const i = lineas.indexOf(l.trim()); if (l.trim() && i >= 0) lineas.splice(i, 1) }
          const textos = [...f.querySelectorAll('.selectable-text')].filter((e) => !e.parentElement.closest('.selectable-text') && !e.closest('[role="button"]') && !aparte(e))
          const hay = (s) => [...f.querySelectorAll(s)].some((e) => !aparte(e))
          const id = suId
          const m = {
            id,
            junto: pegado.get(f),
            hora: pre?.[1].trim() || lineas.findLast((l) => RX_HORA.test(l)) || '',
            fecha: pre?.[2].trim() || '',
            autor: pre?.[3].trim() || (f.querySelector('span[aria-label$=":"]')?.getAttribute('aria-label') || '').replace(/:$/, ''),
            texto: textos.length ? texto(textos.at(-1)).trim() : '',
            tipo: '',
          }
          // Mío: por la clase o el identificador; si WhatsApp los cambia, por el lado en que está el globo.
          if (f.closest('.message-out') || hay('.message-out') || /^true_/.test(id)) m.mio = true
          else if (f.closest('.message-in') || hay('.message-in') || /^false_/.test(id)) m.mio = false
          else {
            const g = (conPre || f.firstElementChild || f).getBoundingClientRect()
            const c = main.getBoundingClientRect()
            m.mio = g.width < c.width * 0.9 && g.left - c.left > c.right - g.right + 40
          }
          if (cita) {
            const l = cita.innerText.split('\n').map((x) => x.trim()).filter(Boolean)
            m.cita = { autor: (l.length > 1 || !dentro ? l[0] : '')?.slice(0, 80) || '', texto: ((dentro ? texto(dentro).trim() : '') || l.slice(1).join(' ')).slice(0, 300) }
          }
          if (reacs.length) {
            const todo = reacs.map((x) => `${[...x.querySelectorAll('img')].map((i) => i.alt).join(' ')} ${x.innerText} ${x.getAttribute('aria-label')}`).join(' ')
            const cuales = [...new Set(todo.match(/\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:\ufe0f|\p{Emoji_Modifier}|\u200d\p{Extended_Pictographic})*/gu) || [])].filter((x, i, a) => a.findIndex((y) => y.replace(/\ufe0f/g, '') === x.replace(/\ufe0f/g, '')) === i)
            if (cuales.length) m.reacciones = { cuales: cuales.slice(0, 4), total: Math.max(cuales.length, ...reacs.flatMap((x) => (x.innerText.match(/\d+/g) || []).map(Number)), 1) }
          }
          if (m.mio) {
            const v = window.__labcel.paloma(f, aparte)
            if (v) m.visto = v
          } else {
            const donde = f.getBoundingClientRect()
            const c = [...f.querySelectorAll('img')].find((i) => RX_CARA.test(i.src) && !aparte(i)) || (donde.height && deCara.find((x) => x.y > donde.top && x.y < donde.bottom))
            if (c) m.cara = c.src
          }
          if (hay('[data-icon*="recalled"]') || (!textos.length && lineas.some((l) => /^(se elimin[oó] este mensaje|eliminaste este mensaje|this message was deleted|you deleted this message)/i.test(l)))) m.borrado = true
          if (hay('[data-icon="forwarded"], [data-icon^="ic-forwarded"]') || lineas.some((l) => /^(reenviado|forwarded)/i.test(l) && l.length < 30)) m.reenviado = true
          if (lineas.some((l) => /^(editado|edited)$/i.test(l))) m.editado = true
          // La miniatura borrosa de una foto sin bajar mide menos de 60 px, pero se ve grande.
          let img = [...f.querySelectorAll('img')].filter((i) => !aparte(i) && /^(blob|data):/.test(i.src) && i.naturalWidth >= 16 && i.clientWidth >= 60).sort((a, b) => b.src.startsWith('blob:') - a.src.startsWith('blob:') || b.naturalWidth - a.naturalWidth)[0]
          const album = window.__labcel.album(f, aparte)
          const dura = album ? undefined : lineas.find((l) => /^\d{1,2}:\d{2}(:\d{2})?$/.test(l))
          const peso = lineas.find((l) => /\d\s?([kmg]b|bytes)\b/i.test(l))
          // Un video de verdad (1.54.5): la miniatura va de fondo, no como imagen, y a veces solo queda lo que dura.
          const { fondo, dibujo } = window.__labcel
          const suelta = dura && dura !== m.hora && !m.texto.split('\n').includes(dura) && !lineas.some((l) => /llamada|\bcall\b/i.test(l))
          const deVideo = hay('video, [data-testid="video-content"]') || dibujo(f, /video|media-play/i, aparte)
          const mini = !img && (suelta || deVideo || !textos.length) ? fondo(f, aparte) : null
          if (mini) img = await new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(undefined); i.src = mini.src; setTimeout(() => ok(undefined), 1500) })
          if (album) m.tipo = 'foto'
          else if (hay('[data-icon*="ptt"], [data-icon*="audio"], [aria-label*="mensaje de voz" i], [aria-label*="voice message" i]') || dibujo(f, /ptt|audio/i, aparte) || (suelta && !img && !deVideo && !textos.length && (hay('[role="slider"]') || f.clientHeight < 130))) m.tipo = 'audio' // un audio es bajito; un video no
          else if (hay('[data-testid="document-thumb"], [data-icon^="document"], [data-icon*="-document"], [title^="Descargar" i], [title^="Download" i]')) m.tipo = 'archivo'
          else if (deVideo || suelta || (img && dura && dura !== m.hora)) m.tipo = 'video'
          else if (hay('[data-testid="sticker-container"], [data-testid="sticker_media_control"]')) m.tipo = 'sticker'
          else if (img) m.tipo = /sticker/i.test(img.alt + (img.closest('[aria-label]')?.getAttribute('aria-label') || '')) ? 'sticker' : 'foto'
          else if (hay('[data-testid="image-thumb"]')) m.tipo = 'foto' // todavía no carga ni la miniatura
          if (/audio|video/.test(m.tipo) && dura && (dura !== m.hora || lineas.filter((l) => l === dura).length > 1)) m.dura = dura
          // Sin texto no viene escrito quién lo mandó: es el primer renglón (antes salía como si fuera el mensaje).
          if (/foto|video|sticker|audio/.test(m.tipo) && !m.mio && !m.autor) {
            const l = f.querySelector('[data-testid="author"]')?.innerText.trim() || lineas.find((x) => !/^(reenviado|forwarded)/i.test(x)) || ''
            if (l.length < 80 && !RX_HORA.test(l) && l !== dura && !/^\d|^gif$/i.test(l) && !m.texto.startsWith(l)) m.autor = l
          }
          if (m.tipo === 'archivo' && peso && peso.length < 40) m.peso = peso
          if (m.tipo === 'foto' && !album && !img?.src.startsWith('blob:')) m.borrosa = true
          if (m.tipo === 'archivo') {
            // La primera hoja de un PDF, si WhatsApp ya la enseña.
            const hoja = !img && fondo(f, aparte)
            if (hoja) img = await new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(undefined); i.src = hoja.src; setTimeout(() => ok(undefined), 1500) })
            const de = (f.querySelector('[title^="Descargar" i], [title^="Download" i]')?.getAttribute('title') || '').replace(/^\S+\s*/, '').replace(/^["«“]|["»”]$/g, '')
            m.archivo = de || lineas.find((l) => /\.\w{2,5}$/.test(l)) || '' // con comentario, «texto» es el comentario
            if (!m.texto) m.texto = m.archivo || lineas[0] || ''
          }
          if (album) {
            f.setAttribute('data-labcel-raro', 'album')
            m.album = []
            m.total = album.total
            for (const t of album.teselas) {
              const x = { tipo: t.tipo, ...(t.dura && { dura: t.dura }) }
              m.album.push(x)
              if (fotos++ >= 60) continue
              const clave = t.src.startsWith('blob:') ? t.src : `data:${t.src.length}:${t.src.slice(-24)}`
              x.foto = { clave }
              if (tengo.includes(clave)) continue
              const i = await new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = t.src; setTimeout(() => ok(null), 1500) })
              if (!i) continue
              const k = Math.min(1, 360 / Math.max(i.naturalWidth, i.naturalHeight))
              const c = document.createElement('canvas')
              c.width = Math.round(i.naturalWidth * k)
              c.height = Math.round(i.naturalHeight * k)
              c.getContext('2d').drawImage(i, 0, 0, c.width, c.height)
              try { x.foto.datos = c.toDataURL('image/jpeg', 0.76) } catch {}
            }
          } else if (img && m.tipo !== 'audio' && fotos < 60) {
            fotos++
            const clave = img.src.startsWith('blob:') ? img.src : `data:${img.src.length}:${img.src.slice(-24)}`
            m.foto = { clave, ancho: img.naturalWidth, alto: img.naturalHeight } // con su tamaño, la pantalla no brinca al cargar
            if (!tengo.includes(clave))
              try {
                // Un sticker va tal cual: pasado a una imagen nueva pierde el movimiento.
                const crudo = m.tipo === 'sticker' && (await fetch(img.src).then((r) => r.blob()).catch(() => null))
                if (crudo?.size && crudo.size < 700000 && /webp|png|gif/.test(crudo.type || 'webp')) {
                  m.foto.datos = await new Promise((ok) => Object.assign(new FileReader(), { onload: (e) => ok(String(e.target.result).replace(/^data:[^;,]*/, `data:${crudo.type || 'image/webp'}`)), onerror: () => ok('') }).readAsDataURL(crudo))
                  if (m.foto.datos) { r.unshift(Object.assign(m, { id: m.id || [m.fecha, m.hora, m.autor, m.tipo, m.texto].join('|') })); continue }
                }
                const k = Math.min(1, 520 / Math.max(img.naturalWidth, img.naturalHeight))
                const c = document.createElement('canvas')
                c.width = Math.round(img.naturalWidth * k)
                c.height = Math.round(img.naturalHeight * k)
                c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
                m.foto.datos = m.tipo === 'sticker' ? c.toDataURL('image/webp', 0.8) : c.toDataURL('image/jpeg', 0.78)
              } catch {}
          }
          // «Se eliminó este mensaje» no lleva el nombre de quien lo borró: ese va aparte.
          if (m.borrado && !textos.length) {
            const i = lineas.findIndex((l) => /(elimin|delet)/i.test(l))
            if (i > 0 && !m.mio && !m.autor && lineas[0].length < 80) m.autor = lineas[0]
            m.texto = i >= 0 ? lineas[i] : ''
          } else if (!m.tipo && !m.texto) {
            m.texto = lineas.filter((l) => !RX_HORA.test(l) && l !== m.autor && l !== `${m.autor}:` && !/^(reenviado|forwarded|editado|edited)$/i.test(l)).join(' ').slice(0, 400)
            m.tipo = m.hora ? (m.texto ? '' : 'otro') : 'aviso' // sin hora: «Hoy», «Fulano salió del grupo»…
            if (m.tipo === 'aviso' && !m.texto) { if (r[0]) r[0].junto &&= m.junto; continue }
          }
          // Lo que no se reconoció se marca, para anotar su forma (sin lo que dice) y saber qué cambió WhatsApp.
          if (m.hora && !textos.length && !m.borrado && (!m.tipo || m.tipo === 'otro' || (m.tipo === 'video' && !m.foto))) {
            m.raro = m.tipo || 'texto'
            f.setAttribute('data-labcel-raro', m.raro)
          }
          if (!m.id) m.id = [m.fecha, m.hora, m.autor, m.tipo, m.texto].join('|')
          r.unshift(m)
        }
        return window.__labcel.conDias(r)
      },
      { sel: SELECTORES.mensaje, max, tengo, ya },
    )
  }

  // Abre un chat por nombre (o número). tipo = 'persona' | 'grupo' | '' (con dos que se llaman igual, gana la persona).
  // Devuelve { nombre, grupo } del chat abierto.
  // exacto (1.51): nada de «el que se parezca» ni números: para los grupos compartidos, donde abrir otro chat sería enseñarlo.
  async function abrirChat(p, nombre, tipo = '', { exacto = false, rapido = false, mirar = false, id = null } = {}) {
    const { nombre: objetivo, marca } = partirChat(nombre)
    if (!objetivo) throw new Error('Falta el nombre del chat')
    const esGrupo = async () => p.evaluate(ES_GRUPO_ABIERTO).catch(() => null)
    // Un número: se abre directo (aunque en la lista salga con el nombre del contacto, o no esté guardado).
    const numero = exacto ? '' : numeroDeChat(objetivo)
    if (numero) {
      await p.goto(`${url}send?phone=${numero}`, { waitUntil: 'domcontentloaded', timeout: 45000 })
      const listo = await Promise.race([
        p.locator(SELECTORES.cajaEscribir).first().waitFor({ timeout: 40000 }).then(() => true),
        p.getByText(/no es v[aá]lido|is invalid|isn.t on whatsapp|no est[aá] en whatsapp/i).first().waitFor({ timeout: 40000 }).then(() => false),
      ]).catch(() => null)
      if (listo === false) throw new Error(`El número ${objetivo} no tiene WhatsApp`)
      if (!listo) throw new Error(`No se abrió el chat del número ${objetivo}`)
      await p.waitForTimeout(800)
      const titulo = await p.locator(SELECTORES.tituloChatAbierto).first().textContent().catch(() => '')
      return { nombre: (titulo || objetivo).trim(), grupo: false }
    }
    // Siempre con el buscador: así salen TODOS los que se llaman así (persona y grupo), no solo los recientes.
    const buscar = async (pausa) => {
      await tocar(p, p.locator(SELECTORES.buscador).first(), { recargar: true })
      await p.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A')
      if (mirar) await p.keyboard.insertText(objetivo) // de un jalón, no letra por letra
      else await p.keyboard.type(objetivo, { delay: rapido ? 4 : 20 })
      // Hasta que la lista deje de moverse: el chat ya se veía antes de buscar, y tocar a media búsqueda abría el de al lado.
      if (mirar) await saleEnLista(p, objetivo)
      await (rapido ? listaQuieta(p, mirar ? 300 : 500, 2000) : p.waitForTimeout(pausa))
    }
    await buscar(1500)
    const filas = await filasALaVista(p)
    let todos = filas.filter((x) => normalChat(x.nombre) === normalChat(objetivo))
    if (!todos.length && !exacto && marca === undefined) todos = filas.filter((x) => normalChat(x.nombre).includes(normalChat(objetivo)))
    // La búsqueda también enseña mensajes, con el nombre de su chat y sin su foto: no son otro chat.
    const iguales = []
    for (const x of todos) {
      if (!x.marca && todos.some((y) => y.nombre === x.nombre && y.marca)) continue
      const n = iguales.filter((y) => y.nombre === x.nombre && y.marca === x.marca).length
      if (n && x.marca.startsWith('f')) continue
      iguales.push({ ...x, n, i: iguales.length })
    }
    if (!iguales.length) throw new Error(`No encontré el chat «${objetivo}»`)
    let candidatos = iguales
    if (marca !== undefined && iguales.length > 1) {
      candidatos = iguales.filter((x) => x.marca === marca)
      if (candidatos.length !== 1) throw VARIOS(objetivo)
    } else if (rapido && !tipo && iguales.length > 1) {
      const suya = suMarca(id, objetivo)
      candidatos = iguales.filter((x) => suya && x.marca === suya)
      if (candidatos.length !== 1) throw VARIOS(objetivo)
      repetidos.get(id)?.add(objetivo) // desde ahora se pide con su marca
    }
    const varios = iguales.length > 1
    const tocarla = async (c) => {
      if (!(await tocarFila(p, c)) || !(await confirmar(p, c.nombre, varios ? c.marca : undefined, 6000))) throw new Error(`No pude confirmar que se abrió «${c.nombre}», así que no hice nada. Inténtalo otra vez.`)
    }
    // Uno solo: ese. Varios: se abre cada uno (sin escribir nada) hasta dar con el tipo pedido; sin tipo, la persona.
    const vistos = []
    for (const c of candidatos.slice(0, 4)) {
      if (vistos.length) await buscar(1200) // de regreso a los resultados para probar el siguiente
      await tocarla(c)
      let grupo = await esGrupo()
      // El renglón que dice que es un grupo sale después que el nombre: se le espera antes de decir que no lo es.
      if (tipo === 'grupo' || candidatos.length > 1) for (let v = 0; v < 25 && grupo !== true; v++) (await p.waitForTimeout(100), (grupo = await esGrupo()))
      vistos.push({ i: c.i, grupo, c })
      if (candidatos.length === 1) {
        // Pidió el grupo y solo hay una persona (o al revés): no se manda al que no es.
        if (tipo && grupo !== null && grupo !== (tipo === 'grupo')) throw new Error(`No encontré ${tipo === 'grupo' ? 'un grupo' : 'una persona'} que se llame «${objetivo}»`)
        return { nombre: c.nombre, grupo }
      }
      if (grupo === (tipo === 'grupo')) return { nombre: c.nombre, grupo }
    }
    const k = elegirCandidato(vistos, tipo)
    if (k < 0) throw new Error(`No encontré ${tipo === 'grupo' ? 'un grupo' : 'una persona'} que se llame «${objetivo}»`)
    const elegido = vistos.find((v) => v.i === k)
    await buscar(1200)
    await tocarla(elegido.c)
    return { nombre: elegido.c.nombre, grupo: elegido.grupo }
  }

  async function leerMensajes(p, max = 40) {
    await mensajesListos(p)
    await alFinal(p)
    return p.evaluate(
      ({ sel, max }) => {
        const filas = [...document.querySelectorAll(sel)].slice(-max).map((m) => {
          const pre = m.getAttribute('data-pre-plain-text') || ''
          const t = (m.querySelector('.selectable-text, [data-testid="selectable-text"]') || m).innerText.trim()
          return `${pre}${t}`.trim()
        })
        if (filas.length) return filas
        // Respaldo si WhatsApp cambió su página: el texto visible del chat.
        const main = document.querySelector('#main')
        return main ? [main.innerText.slice(-4000)] : []
      },
      { sel: SELECTORES.mensaje, max },
    )
  }

  // Mueve la plática abierta: 'arriba' (WhatsApp va trayendo lo anterior), 'sube' o 'baja' (un poco) o 'final'. true = ya estaba hasta abajo ('sube': hasta arriba).
  const mover = (p, como) => {
    if (como === 'arriba' || como === 'sube') subida.add(p)
    return p.evaluate(({ sel, como }) => {
      const primero = document.querySelector(sel)
      let caja = (primero || document.querySelector('#main [role="row"]'))?.parentElement
      while (caja && caja.id !== 'main' && !(caja.scrollHeight > caja.clientHeight + 5 && /auto|scroll/.test(getComputedStyle(caja).overflowY))) caja = caja.parentElement
      if (como === 'arriba') {
        const antes = [...document.querySelectorAll('#main button')].find((b) => /mensajes (anteriores|m[aá]s antiguos)|older messages/i.test(b.innerText))
        if (antes) antes.click()
      }
      if (!caja || caja.id === 'main') {
        if (como === 'arriba' || como === 'sube') primero?.scrollIntoView()
        return true
      }
      const abajo = caja.scrollHeight - caja.scrollTop - caja.clientHeight < 40
      if (como === 'sube') {
        const tope = caja.scrollTop < 5
        caja.scrollTop -= caja.clientHeight * 0.8
        return tope
      }
      if (como === 'arriba') {
        if (caja.scrollTop < 5) caja.scrollTop = 40 // si ya estaba arriba no se mueve, y WhatsApp no trae nada
        setTimeout(() => (caja.scrollTop = 0), 30)
      }
      else if (como === 'baja') caja.scrollTop += caja.clientHeight * 0.7
      else {
        const ir = [...document.querySelectorAll('#main [aria-label]')].find((b) => /^(desplaz\S* (hacia|hasta) (abajo|el final)|ir al final|scroll to bottom)/i.test(b.getAttribute('aria-label')))
        if (ir && !abajo) ir.click()
        caja.scrollTop = caja.scrollHeight
      }
      return abajo
    }, { sel: SELECTORES.mensaje, como })
  }
  const subir = (p) => mover(p, 'arriba')
  // Deja ese mensaje casi hasta arriba de la vista, para que WhatsApp dibuje los que siguen. false = ya no está dibujado.
  const seguirA = (p, id) =>
    p.evaluate((id) => {
      const m = [...document.querySelectorAll('#main [data-id]')].find((x) => x.getAttribute('data-id') === id)
      let caja = m?.parentElement
      while (caja && caja.id !== 'main' && !(caja.scrollHeight > caja.clientHeight + 5 && /auto|scroll/.test(getComputedStyle(caja).overflowY))) caja = caja.parentElement
      if (!caja) return false
      if (caja.id !== 'main') caja.scrollTop += m.getBoundingClientRect().bottom - caja.getBoundingClientRect().top - 60
      return true
    }, id)
  const arriba = (p) => p.evaluate(() => `${document.querySelector('#main [data-id]')?.getAttribute('data-id')}|${document.querySelectorAll('#main [data-id]').length}`)
  // Con pocos mensajes no hay qué deslizar y WhatsApp no se entera de que se quiere ver más arriba: se le gira la rueda (1.59).
  async function rueda(p) {
    const c = await p.locator('#main [role="row"]').last().boundingBox().catch(() => null)
    if (!c) return
    await p.mouse.move(c.x + 5, Math.max(140, c.y + 5))
    await p.mouse.wheel(0, -900)
  }
  // Con mensajes sin leer, WhatsApp abre en el primero y va trayendo los de abajo: se compara con la hora que dice su fila en la
  // lista y se sigue bajando hasta que cuadre o deje de llegar algo (1.59). Si no se ve su fila, hasta que se quede quieto.
  async function hastaLoNuevo(p, chat, yaAbierto = false) {
    const ids = () => p.evaluate(() => [...document.querySelectorAll('#main [data-id]')].slice(-3).map((x) => x.getAttribute('data-id')).join())
    const cuadra = () => p.evaluate(({ sel, nombre }) => {
      const hora = (t) => t.replace(/\s|\./g, '').toLowerCase()
      const RX = /^\d{1,2}:\d{2}(\s?[ap]\.?\s?m\.?)?$/i
      const f = [...document.querySelectorAll(sel)].filter((x) => x.querySelector('span[title]')?.getAttribute('title')?.trim() === nombre && !x.querySelector('[role="listitem"], [role="row"]'))
      const h = f.length === 1 && f[0].innerText.split('\n').map((x) => x.trim()).find((x) => RX.test(x))
      if (!h) return null
      return [...document.querySelectorAll('#main [role="row"]')].slice(-4).some((x) => x.innerText.split('\n').some((l) => RX.test(l.trim()) && hora(l) === hora(h)))
    }, { sel: SELECTORES.filaChat, nombre: partirChat(chat).nombre }).catch(() => null)
    let antes = ''
    for (let i = 0, quieto = 0; i < 25 && quieto < (yaAbierto ? 2 : 5); i++) {
      const c = await cuadra()
      if (c || (c === null && (yaAbierto || quieto > 2))) return
      const ahora = await ids()
      quieto = ahora === antes ? quieto + 1 : 0
      antes = ahora
      await alFinal(p, 1)
      await p.waitForTimeout(120)
    }
  }

  // Hasta lo más reciente (1.53.1): WhatsApp abre el chat donde se quedó o en el primer mensaje sin leer, no al final.
  // veces = 1 (la pantalla, que vuelve a preguntar): si ya estaba abajo no espera nada.
  async function alFinal(p, veces = 2) {
    subida.delete(p)
    if ((await mover(p, 'final')) && veces === 1) return
    let quieto = 0
    for (let i = 0; i < (veces === 1 ? 12 : 40) && quieto < 2; i++) {
      await p.waitForTimeout(veces === 1 ? 70 : 150)
      quieto = (await mover(p, 'final')) ? quieto + 1 : 0
    }
  }

  // Sube por la plática juntando lo que se ve, SIN huecos (1.53.1, 1.59.4): al llegar arriba, lo de en medio puede no estar
  // dibujado aunque se vea lo de abajo; se baja poco a poco hasta tocar lo ya leído, y solo entonces se agrega.
  // Cada lectura dice ella misma qué va pegado (m.junto): preguntarlo aparte fallaba, WhatsApp pone más mientras tanto.
  // leer = lo que está cargado, en orden. seguir(todos) = falta subir más. todos = lo que ya se tenía, sin huecos.
  // Regresa { todos, hueco, tope, ms }.
  async function subirJuntando(p, leer, seguir, { maximoMs = 60000, vueltas = 60, todos = null, ceder = () => false, alJuntar = () => {}, fallas = 0 } = {}) {
    const inicio = Date.now()
    const fin = inicio + maximoMs
    const ms = { vueltas: 0, bajadas: 0, leer: 0 }
    const leyendo = async () => { const t = Date.now(); const l = await leer(); ms.leer += Date.now() - t; return l }
    todos ||= juntarTramo([], pedazos(await leyendo()).at(-1) || [])
    alJuntar(todos)
    let quietas = 0
    let hueco = false
    for (let i = 0; i < vueltas && quietas < 4 && Date.now() < fin && seguir(todos) && !(i && ceder()); i++) {
      ms.vueltas++
      const primero = await arriba(p)
      await subir(p)
      if (quietas) await rueda(p)
      const limite = Date.now() + (quietas ? 1400 : 900)
      while (Date.now() < limite && (await arriba(p)) === primero) await p.waitForTimeout(80)
      await p.waitForTimeout(150) // WhatsApp los va poniendo
      const movio = (await arriba(p)).split('|')[0] !== primero.split('|')[0]
      const antes = todos.length
      let tramo = await leyendo()
      todos = pegar(todos, tramo)
      // cadena: del primero dibujado hacia abajo, todo lo que va de corrido, hasta tocar lo que ya se tenía.
      let cadena = pedazos(tramo)[0] || []
      let toca = !cadena.length || !todos.length || seTocan(todos, cadena)
      // Se baja siguiendo el último de la cadena y se espera a que salga el que sigue: a saltos fijos se le ganaba a WhatsApp.
      for (let k = 0, nada = 0; k < 60 && !toca && nada < 4 && Date.now() < fin + 12000; k++) {
        ms.bajadas++
        const ultimo = cadena.findLast(esReal)
        if (!ultimo || nada === 2) await mover(p, 'baja')
        else if (!(await seguirA(p, ultimo.de ?? ultimo.id))) await mover(p, 'sube')
        const van = cadena.length
        const limite = Date.now() + 800
        do {
          await p.waitForTimeout(90)
          tramo = await leyendo()
          cadena = pegar(cadena, tramo)
          todos = pegar(todos, tramo)
          toca = seTocan(todos, cadena)
        } while (!toca && cadena.length === van && Date.now() < limite)
        nada = cadena.length > van ? 0 : nada + 1
      }
      if (!toca) {
        // Se vuelve a intentar desde lo que sí está completo. A la tercera se deja como esté, para no quedarse ahí.
        if (++fallas < 3) { quietas = 0; continue }
        hueco = true
      }
      fallas = 0
      todos = juntarTramo(todos, cadena)
      alJuntar(todos)
      quietas = todos.length > antes || movio ? 0 : quietas + 1
    }
    ms.total = Date.now() - inicio
    ms.saltos = await p.evaluate(() => window.__labcel?.saltos).catch(() => null)
    return { todos, hueco, tope: quietas >= 4, fallas, ms }
  }

  // Los mensajes del chat abierto de los últimos «dias»: sube por la plática hasta esa fecha (o hasta donde haya).
  // Devuelve { mensajes, desde: fecha del más viejo leído (ms), completo: llegó a la fecha pedida }.
  async function leerDias(p, dias, max = 500) {
    const corte = Date.now() - dias * 86400000
    await mensajesListos(p)
    await alFinal(p)
    await p.evaluate(AYUDAS)
    const leer = () =>
      p.evaluate((sel) => {
        let filas = [...document.querySelectorAll('#main [role="row"]')].filter((f) => !f.querySelector('[role="row"]'))
        if (!filas.length) filas = [...document.querySelectorAll(sel)]
        const pegado = window.__labcel.pegados(filas)
        let va = 0
        return [...document.querySelectorAll(sel)].map((m) => {
          // Entre este mensaje y el anterior puede haber fotos o avisos: todos tienen que ir pegados.
          const suya = filas.findIndex((f) => f.contains(m))
          const junto = suya < 0 || filas.slice(va, suya + 1).every((f) => pegado.get(f))
          va = suya < 0 ? va : suya + 1
          const pre = m.getAttribute('data-pre-plain-text') || ''
          const t = (m.querySelector('.selectable-text, [data-testid="selectable-text"]') || m).innerText.trim()
          const de = m.closest('[data-id]')?.getAttribute('data-id') || ''
          return { de, clave: `${de}|${pre}|${t}`, texto: `${pre}${t}`.trim(), junto }
        })
      }, SELECTORES.mensaje)
    const primera = (lista) => { const ingles = conMesPrimero(lista.map((m) => m.texto)); return lista.map((m) => fechaDeMensaje(m.texto, ingles)).find(Boolean) || 0 }
    const pasado = (lista) => { const f = primera(lista); return !!f && f < corte }
    const r = await subirJuntando(p, leer, (lista) => !pasado(lista) && lista.length < max)
    await alFinal(p) // se deja como se encontró: en lo más reciente
    const todos = r.todos.map((m) => m.texto)
    const ingles = conMesPrimero(todos)
    const dentro = todos.filter((t) => (fechaDeMensaje(t, ingles) || Infinity) >= corte - 43200000).slice(-max)
    return { mensajes: dentro, desde: dentro.map((t) => fechaDeMensaje(t, ingles)).find(Boolean) || 0, completo: pasado(r.todos) && !r.hueco, hueco: r.hueco }
  }

  // Fotos ya cargadas en el chat abierto (las últimas `max`), como base64. Ignora íconos y fotos de perfil chicas.
  async function leerImagenes(p, max = 4) {
    return p.evaluate(
      async ({ sel, max }) => {
        // Las fotos aparecen y cargan después del texto: espera a que aparezcan (máx. 1.5 s) y a que terminen (máx. 3 s).
        const esperar = () => new Promise((r) => setTimeout(r, 150))
        const hasta = Date.now() + 1500
        while (Date.now() < hasta && !document.querySelector(sel)) await esperar()
        const fin = Date.now() + 3000
        while (Date.now() < fin && [...document.querySelectorAll(sel)].some((i) => !i.complete || !i.naturalWidth)) await esperar()
        const imgs = [...document.querySelectorAll(sel)].filter((i) => i.naturalWidth >= 120 && i.naturalHeight >= 120 && !i.closest('header'))
        const salida = []
        for (const img of imgs.slice(-max)) {
          try {
            const blob = await (await fetch(img.src)).blob()
            if (blob.size > 8 * 1024 * 1024) continue
            const datos = await new Promise((ok, mal) => {
              const r = new FileReader()
              r.onload = () => ok(String(r.result).split(',')[1] || '')
              r.onerror = mal
              r.readAsDataURL(blob)
            })
            const fila = img.closest('[data-pre-plain-text]') || img.closest('[role="row"]')
            const pista = (fila?.getAttribute?.('data-pre-plain-text') || fila?.innerText || '').trim().slice(0, 200)
            salida.push({ media: blob.type || 'image/jpeg', datos, pista })
          } catch {}
        }
        return salida
      },
      { sel: SELECTORES.imagen, max },
    )
  }

  const puesto = (id) => {
    const p = db.prepare('SELECT * FROM puestos WHERE id = ?').get(Number(id))
    if (!p) throw new Error('Ese puesto no existe')
    return p
  }

  const api = {
    SELECTORES,
    // Puestos de una persona (admin/dev ven todos).
    puestosDe(usuario) {
      if (usuario.rol === 'admin' || usuario.rol === 'dev') return db.prepare('SELECT * FROM puestos ORDER BY nombre').all()
      return db.prepare('SELECT p.* FROM puestos p JOIN puesto_miembros m ON m.puesto_id = p.id WHERE m.usuario_id = ? ORDER BY p.nombre').all(usuario.id)
    },
    // ¿Tiene WhatsApp «mío»? 'propio' = el que vincula en la pestaña (sin puesto) · 'navegador' = admin/dev, el de su
    // panel Navegador · '' = no: está en un puesto y usa solo el del puesto.
    mioDe(usuario) {
      if (esAdmin(usuario)) return usuario.puede_navegador ? 'navegador' : ''
      return this.puestosDe(usuario).length ? '' : 'propio'
    },
    // Comprueba que la persona pertenece al puesto (por id o por nombre). Devuelve el puesto.
    permitido(usuario, idONombre) {
      // El de la pestaña WhatsApp, solo suyo (1.51: también lo pueden vincular los administradores, sin crear un puesto).
      if (idONombre === 'propio' && (esAdmin(usuario) || this.mioDe(usuario) === 'propio')) return { id: `wa:${usuario.id}`, nombre: 'Mi WhatsApp', whatsapp: 1, personal: true, propio: true }
      if (RX_MIO.test(String(idONombre ?? '').trim())) {
        if (!esAdmin(usuario)) {
          if (this.mioDe(usuario) === 'propio') return { id: `wa:${usuario.id}`, nombre: 'Mi WhatsApp', whatsapp: 1, personal: true, propio: true }
          const suyos = this.puestosDe(usuario).filter((p) => p.whatsapp).map((p) => `«${p.nombre}»`)
          throw new Error(suyos.length ? `Está en un puesto, así que usa el WhatsApp del puesto: ${suyos.join(', ')}.` : 'Está en un puesto y ese puesto no usa WhatsApp. Lo cambia un administrador.')
        }
        if (!usuario.puede_navegador) throw new Error('No tienes permiso para usar el navegador, y tu WhatsApp está ahí.')
        const id = `yo:${usuario.id}`
        personas.set(id, usuario)
        return { id, nombre: 'mío', whatsapp: 1, personal: true }
      }
      const lista = this.puestosDe(usuario).filter((p) => p.whatsapp)
      const p = lista.find((x) => x.id === Number(idONombre) || x.nombre.toLowerCase() === String(idONombre).toLowerCase())
      if (!p) throw new Error(`No tienes acceso al WhatsApp del puesto «${idONombre}»`)
      return p
    },
    // Puestos de los que NO es, pero cuyo WhatsApp puede consultar su IA (1.57): solo leer; para lo demás sigue mandando «permitido».
    consultablesDe(usuario) {
      if (esAdmin(usuario)) return [] // ya los ve todos
      const suyos = new Set(this.puestosDe(usuario).map((p) => p.id))
      return db.prepare('SELECT p.* FROM puestos p JOIN puesto_consulta c ON c.puesto_id = p.id WHERE c.usuario_id = ? AND p.whatsapp = 1 ORDER BY p.nombre').all(usuario.id).filter((p) => !suyos.has(p.id))
    },
    permitidoLeer(usuario, idONombre) {
      return this.consultablesDe(usuario).find((x) => x.id === Number(idONombre) || normalChat(x.nombre) === normalChat(String(idONombre ?? ''))) || this.permitido(usuario, idONombre)
    },
    // Si ya hay una pregunta igual esperando, todos se quedan con esa respuesta (1.51): no se amontonan en la fila.
    estado(id) {
      if (!preguntas.has(id)) {
        const p = enFila(id, async () => anotarEstado(id, await estadoDe(await paginaDe(id), 15000)), vistoVinculado.has(id) ? 1 : 0)
        const soltar = () => preguntas.delete(id)
        preguntas.set(id, p)
        p.then(soltar, soltar)
      }
      // Hace poco estaba vinculado: se contesta ya, sin hacer fila detrás de lo que esté leyendo la IA; se confirma aparte.
      if (Date.now() - (vistoVinculado.get(id) || 0) < 10 * 60e3) return Promise.resolve('vinculado')
      return preguntas.get(id)
    },
    // Espera (hasta maxMs) a que cambie algo a la vista: 'chat~fila.lista' (1.53.2). No hace fila: solo mira, y todos los que
    // esperan el mismo WhatsApp comparten la misma mirada.
    async cambios(id, desde = '', { chat = '', maxMs = 20000, sigue = () => true } = {}) {
      const fin = Date.now() + maxMs
      let f = ''
      do {
        if (vistoVinculado.has(id)) f = await firmaDe(id, deLista(id, chat))
        const n = f && hayNuevo(desde, f)
        if (n && (n.chat || n.lista)) return f
        await new Promise((r) => setTimeout(r, 500))
      } while (Date.now() < fin && sigue())
      return f || desde
    },
    ultimaLista: (id) => ultimas.get(id) || [],
    // Al arrancar el servidor, abre los WhatsApp de los puestos que ya estaban vinculados, uno por uno: así nadie espera los
    // ~20 s de la primera vez. Uno que resulta sin vincular se cierra (no gasta memoria).
    async calentar() {
      for (const x of db.prepare('SELECT id, wa_vinculado FROM puestos WHERE whatsapp = 1 AND (wa_vinculado = 1 OR wa_vinculado IS NULL) ORDER BY wa_vinculado DESC, id').all()) {
        const quien = sesion(x.id)
        if (!navegador.tienePerfil?.(quien)) continue
        try {
          const e = await enFila(x.id, async () => {
            const e = anotarEstado(x.id, await estadoDe(await paginaDe(x.id), 60000))
            if (e !== 'vinculado') await navegador.cerrar(quien)
            return e
          })
          if (e === 'vinculado') await this.chats(x.id, 40)
        } catch {} // se abre como siempre cuando alguien entre
      }
    },
    captura: (id) => enFila(id, async () => (await paginaDe(id)).screenshot({ type: 'jpeg', quality: 70 })),
    // Solo el código QR con su margen (1.51), para enseñarlo grande. null si en la página no hay código.
    capturaQr: (id) =>
      enFila(id, async () => {
        const p = await paginaDe(id)
        // Un código vencido trae encima el botón de volver a cargarlo.
        const otro = p.getByRole('button', { name: /(cargar|reload|recarga).*(qr|c[oó]digo)/i })
        if (await otro.count()) {
          await otro.first().click({ timeout: 3000 }).catch(() => {})
          await p.waitForTimeout(1200)
        }
        const c = await p.evaluate((sel) => {
          const lados = [...document.querySelectorAll(sel)].map((e) => e.getBoundingClientRect()).filter((r) => r.width >= 100 && Math.abs(r.width - r.height) < 12)
          const r = lados.sort((a, b) => a.width - b.width)[0]
          return r ? { x: r.x, y: r.y, lado: Math.max(r.width, r.height) } : null
        }, SELECTORES.qr)
        if (!c?.lado) return null
        const m = 14
        return p.screenshot({ type: 'png', clip: { x: Math.max(0, c.x - m), y: Math.max(0, c.y - m), width: c.lado + m * 2, height: c.lado + m * 2 } })
      }),
    // Un clic que esperó mucho en la fila ya no se da (1.51): la página pudo cambiar y caer en «Cerrar sesión».
    clic(id, x, y) {
      const pedido = Date.now()
      return enFila(id, async () => {
        if (Date.now() - pedido > 4000) throw new Error('WhatsApp estaba ocupado y la página pudo cambiar: vuelve a hacer clic.')
        return (await paginaDe(id)).mouse.click(Number(x), Number(y))
      })
    },
    recargar: (id) => enFila(id, async () => (await paginaDe(id)).goto(url, { waitUntil: 'domcontentloaded' })),
    // Cierra la sesión del puesto y borra su perfil del navegador (la próxima vez pide QR, empezando de cero).
    desvincular: (id) =>
      enFila(id, async () => {
        await navegador.borrarPerfil(sesion(puesto(id).id))
        almacen.borrar(puesto(id).id)
        olvidarPlaticas(Number(id))
        ultimas.delete(Number(id))
        anotarEstado(Number(id), 'qr')
        db.prepare('DELETE FROM wa_resumenes WHERE puesto_id = ?').run(Number(id))
        db.prepare('DELETE FROM whatsapp_compartidos WHERE clave = ?').run(`puesto:${Number(id)}`) // el siguiente teléfono puede ser otro
      }),
    // Lo mismo con el propio (lo cierra su dueño; también al borrar a la persona, porque su número de id se puede repetir).
    desvincularPropio: (usuarioId) =>
      enFila(`wa:${usuarioId}`, () => {
        db.prepare('DELETE FROM whatsapp_compartidos WHERE clave = ?').run(`wa:${usuarioId}`)
        almacen.borrar(`wa:${usuarioId}`)
        olvidarPlaticas(`wa:${usuarioId}`)
        ultimas.delete(`wa:${usuarioId}`)
        anotarEstado(`wa:${usuarioId}`, 'qr')
        return navegador.borrarPerfil(sesionPropia(usuarioId))
      }),

    // ---------- grupos compartidos (1.51) ----------
    // El dueño de un WhatsApp deja que otras personas (y su IA) LEAN un grupo, sin darles nada más de su WhatsApp.
    claveDe: (origen) => (typeof origen.id === 'string' ? origen.id : `puesto:${origen.id}`),
    compartidoA(origen, chat) {
      return db.prepare('SELECT usuario_id FROM whatsapp_compartidos WHERE clave = ? AND chat = ?').all(this.claveDe(origen), nombreDeChat(chat)).map((x) => x.usuario_id)
    },
    async compartir(origen, chat, duenoId, usuarios) {
      const clave = this.claveDe(origen)
      const nombre = nombreDeChat(chat)
      if (usuarios.length)
        await enFila(origen.id, async () => {
          const p = await paginaDe(origen.id)
          await asegurarVinculado(p, origen.id)
          const abierto = await abrirChat(p, chat, 'grupo', { exacto: true })
          if (abierto.grupo !== true) throw new Error('Solo se pueden compartir grupos, no pláticas con una persona.')
        })
      db.exec('BEGIN')
      try {
        db.prepare('DELETE FROM whatsapp_compartidos WHERE clave = ? AND chat = ?').run(clave, nombre)
        for (const id of new Set(usuarios)) db.prepare('INSERT INTO whatsapp_compartidos (clave, puesto_id, dueno_id, chat, usuario_id) VALUES (?, ?, ?, ?, ?)').run(clave, typeof origen.id === 'string' ? null : origen.id, duenoId, nombre, id)
        db.exec('COMMIT')
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
    },
    // Lo que le compartieron a una persona (solo si el dueño todavía puede usar ese WhatsApp).
    compartidosCon(usuario) {
      return db
        .prepare(`SELECT c.id, c.clave, c.chat, c.puesto_id, u.id AS dueno_id, u.nombre AS dueno, u.rol, u.puede_navegador, p.nombre AS puesto, p.whatsapp
          FROM whatsapp_compartidos c JOIN usuarios u ON u.id = c.dueno_id LEFT JOIN puestos p ON p.id = c.puesto_id WHERE c.usuario_id = ? ORDER BY c.chat, c.id`)
        .all(usuario.id)
        .filter((c) => (c.puesto_id ? !!c.whatsapp : esAdmin(c) || this.mioDe({ ...c, id: c.dueno_id }) === 'propio'))
        .map((c) => ({ id: c.id, clave: c.clave, puestoId: c.puesto_id, chat: c.chat, de: c.puesto || c.dueno }))
    },
    async leerCompartido(usuario, grupo, dias = 7) {
      const lista = this.compartidosCon(usuario)
      const n = normalChat(grupo)
      const parecidos = lista.filter((c) => normalChat(c.chat) === n)
      const c = parecidos[0] || (n.length > 3 ? lista.filter((x) => normalChat(x.chat).includes(n) || n.includes(normalChat(x.chat))) : []).find((x, i, a) => a.length === 1)
      if (!c) throw new Error(`No le han compartido el grupo «${grupo}». ${lista.length ? `Tiene: ${lista.map((x) => `«${x.chat}»`).join(', ')}. ` : ''}Se lo puede compartir quien lo tenga en su WhatsApp: pestaña WhatsApp, abrir el grupo y «Compartir».`)
      const id = c.puestoId || c.clave
      const r = await enFila(id, async () => {
        const p = await paginaDe(id)
        await asegurarVinculado(p, id).catch(() => {
          throw new Error(`El WhatsApp de «${c.de}», de donde se comparte ese grupo, no está vinculado en este momento.`)
        })
        const abierto = await abrirChat(p, c.chat, 'grupo', { exacto: true })
        if (abierto.grupo !== true || normalChat(abierto.nombre) !== normalChat(c.chat)) throw new Error(`No pude confirmar que se abrió el grupo «${c.chat}», así que no leí nada.`)
        return leerDias(p, Math.min(60, Math.max(1, Number(dias) || 7)))
      })
      return { ...r, chat: c.chat, de: c.de }
    },
    // Entró a un puesto: su WhatsApp deja de estar abierto en el servidor (sigue guardado por si sale del puesto).
    cerrarPropio: (usuarioId) => enFila(`wa:${usuarioId}`, () => navegador.cerrar(sesionPropia(usuarioId))),
    chats: async (id, max) => {
      const l = await enFila(id, async () => {
        const p = await paginaDe(id)
        await asegurarVinculado(p, id)
        return recordarLista(id, conCaras(id, conLlave(id, await leerLista(p, max))))
      })
      adelantarChats(id)
      return l
    },
    // Lo último que se leyó de un chat, sin tocar WhatsApp (1.54.1). null = no se ha leído.
    guardada(id, chat, tengo = []) {
      const x = platicas.get(llavePlatica(id, chat))
      const g = subidos.get(llavePlatica(id, chat))
      if (x && g?.l.length) return { ...x.r, mensajes: g.l.slice(-60).map((m) => conFotos(m, g.fotos, tengo)), guardada: true }
      return x ? { ...x.r, mensajes: x.r.mensajes.map((m) => conFotos(m, x.fotos, tengo)), guardada: true } : null
    },
    // La forma (sin textos) de un mensaje propio, para saber por qué no se le ven las palomitas. Solo va a la bitácora.
    formaDe: async (id, cual) => (await paginaDe(id)).evaluate(`(${ESQUELETO})([...document.querySelectorAll(${JSON.stringify(cual)})].at(-1))`).catch(() => ''),
    masChats: (id, cuantos) =>
      enFila(id, async () => {
        const p = await paginaDe(id)
        await asegurarVinculado(p, id)
        const r = await leerListaLarga(p, Math.min(400, Math.max(20, cuantos)))
        return { ...r, chats: conCaras(id, conLlave(id, r.chats)) }
      }),
    // Busca un chat por nombre, aunque no esté entre los recientes. No abre ninguno.
    buscar: (id, texto) =>
      enFila(id, async () => {
        const p = await paginaDe(id)
        await asegurarVinculado(p, id)
        const buscador = p.locator(SELECTORES.buscador).first()
        await tocar(p, buscador)
        await p.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A')
        await p.keyboard.type(String(texto).trim().slice(0, 80), { delay: 15 })
        await p.waitForTimeout(1500)
        const n = normalChat(texto)
        const todos = (await leerLista(p, 40, { conBusqueda: true })).filter((c) => normalChat(c.nombre).includes(n))
        // Los mensajes encontrados repiten el nombre de su chat, sin su foto o con la misma: no son otro chat (1.54.2).
        const r = todos.filter((c, i) => (c.marca || !todos.some((x) => x.nombre === c.nombre && x.marca)) && !todos.slice(0, i).some((x) => x.nombre === c.nombre && x.marca === c.marca))
        await limpiarBusqueda(p)
        return conCaras(id, conLlave(id, r, true))
      }),
    // Busca palabras en los MENSAJES de todos los chats con el buscador de WhatsApp (1.57). No abre ninguno: dice en qué chat,
    // cuándo y el pedazo que coincide. fin = no hay más resultados.
    buscarMensajes: (id, texto, max = 60) =>
      enFila(id, async () => {
        const p = await paginaDe(id)
        await asegurarVinculado(p, id)
        const pedido = String(texto).trim().slice(0, 80)
        const palabras = normalChat(pedido).split(/\s+/).filter((x) => x.length > 1)
        if (!palabras.length) throw new Error('Falta qué buscar')
        await limpiarBusqueda(p)
        await tocar(p, p.locator(SELECTORES.buscador).first())
        await p.keyboard.type(pedido, { delay: 15 })
        const juntos = new Map()
        let fin = false
        try {
          await listaQuieta(p, 1500, 6000) // los mensajes salen después que los chats
          for (let i = 0; i < 25 && !fin && juntos.size < max; i++) {
            for (const c of await leerLista(p, 80, { conBusqueda: true })) {
              const t = normalChat(c.ultimo)
              if (palabras.some((x) => t.includes(x))) juntos.set(`${c.nombre}|${c.hora}|${c.ultimo}`, { chat: c.nombre, hora: c.hora, texto: c.ultimo })
            }
            fin = !(await moverLista(p, 'abajo'))
            if (!fin) await p.waitForTimeout(400)
          }
        } finally {
          await limpiarBusqueda(p)
          await listaArriba(p).catch(() => {})
        }
        return { mensajes: [...juntos.values()].slice(0, max), fin }
      }, 1),
    // Buscar DENTRO de un chat (1.57). ir = uno de los resultados: regresa los mensajes de alrededor y cuál es.
    buscarEn: (id, chat, texto, { ir = null, max = 80 } = {}) =>
      enFila(id, async () => {
        const pedido = String(texto || '').trim().slice(0, 100)
        if (pedido.length < 2) throw new Error('Escribe al menos 2 letras para buscar.')
        const p = await paginaDe(id)
        if (!(await abiertoEs(p, chat))) {
          await asegurarVinculado(p, id)
          await abrir(p, id, chat, '', true)
          await mensajesListos(p, true)
        }
        try {
          if (!ir) return await buscarEnChat(p, pedido, { tocar, max })
          const r = await irAlResultado(p, pedido, ir, { tocar, leer: async () => ({ mensajes: await leerVista(p, 400, []) }) })
          return { ...r, mensajes: conCaras(id, r.mensajes) }
        } catch (e) {
          const forma = await p.evaluate(`(${ESQUELETO})(document.querySelector('[data-labcel-cajon]') || document.querySelector('#main header'))`).catch(() => '')
          registrar(db, null, 'whatsapp_medio_falla', `buscar en el chat: ${e.forma ? `${e.forma} | ` : ''}${forma}`)
          throw e
        } finally {
          if (ir) await alFinal(p).catch(() => {})
        }
      }),
    // La pantalla de WhatsApp (1.52). abierto = la pantalla ya lo tenía: si sigue abierto solo se lee; si otra persona del
    // puesto o la IA abrió otro, se abre este un momento, se lee y cada quien sigue viendo el suyo (1.54).
    // antes = sube para traer mensajes anteriores.
    // primero = el más viejo que ya tiene la pantalla: sube hasta traer lo que hay antes de ese.
    // hasta = una cita: sube hasta encontrar el mensaje citado. vista y turno = qué pantalla pregunta y cuántos chats lleva
    // abiertos: si mientras esperaba su turno ya abrió otro, este no se abre (1.54.1).
    ver(id, chat, { abierto = false, antes = false, tengo = [], primero = '', primeros = primero ? [primero] : [], hasta = null, vista = '', turno = 0, marca = '' } = {}) {
      // La marca de la fila que se tocó, por si el servidor se reinició y todavía no conoce esa lista (1.59.3).
      if (marca && partirChat(chat).marca === undefined) {
        if (!enLista.has(id)) enLista.set(id, new Map())
        const e = enLista.get(id)
        if (!e.has(chat)) e.set(chat, marca)
      }
      if (vista) {
        turnos.delete(vista)
        turnos.set(vista, turno)
        if (turnos.size > 300) turnos.delete(turnos.keys().next().value)
      }
      const previos = antes && !hasta
      const listos = previos && deMemoria(id, chat, primeros, tengo, 8)
      if (listos) {
        precargar(id, chat, listos.mensajes)
        return Promise.resolve(listos)
      }
      const pedido = Date.now()
      const ir = () => enFila(id, async () => {
        if (vista && turnos.get(vista) !== turno) throw new Error('Se abrió otro chat.')
        const yaSalio = previos && deMemoria(id, chat, primeros, tengo, 1) // mientras esperaba su turno
        if (yaSalio) return yaSalio
        const t0 = Date.now()
        const ms = { fila: t0 - pedido } // cuánto tardó cada paso (para saber qué mejorar)
        const paso = (n) => (ms[n] = Date.now() - t0)
        const p = await paginaDe(id)
        let grupo = null
        const sigue = abierto && (await abiertoEs(p, chat))
        if (!sigue) {
          await asegurarVinculado(p, id)
          paso('lista')
          const directo = await abrirDeLista(p, id, chat)
          paso('directo')
          grupo = (directo || (await abrirChat(p, chat, '', { rapido: true, mirar: true, id }))).grupo
          paso('abierto')
          await mensajesListos(p, true)
          paso('mensajes')
          await alFinal(p, 1)
          if (!antes) await hastaLoNuevo(p, chat)
          paso('final')
          grupo = await p.evaluate(ES_GRUPO_ABIERTO).catch(() => grupo) // con el chat ya cargado se sabe mejor
        }
        if (!antes) {
          if (sigue) await alFinal(p, 1), await hastaLoNuevo(p, chat, true)
          const r = await leerPlatica(p, id, chat, grupo, tengo)
          paso('leido')
          return { ...r, ms }
        }
        let vueltas = 0
        const r = await subirMas(p, id, chat, (l) => {
          if (hasta) return !buscarCitado(l.slice(0, Math.max(0, l.findIndex((m) => m.id === hasta.id))), hasta)
          return primeros.length ? cuantosAntes(l, primeros) < 12 : vueltas++ < 2
        }, { maximoMs: hasta ? 25000 : 9000, ceder: () => !hasta && hayPrisa(id) && cuantosAntes(subidos.get(llavePlatica(id, chat)).l, primeros) > 0 })
        paso('subido')
        const g = previos && deMemoria(id, chat, primeros, tengo, 0)
        if (g) return { ...g, hueco: r.hueco, ms }
        const x = subidos.get(llavePlatica(id, chat))
        return { mensajes: x.l.map((m) => conFotos(m, x.fotos, tengo)), grupo, hueco: r.hueco, tope: r.tope, ms }
      }, abierto && !antes ? 1 : 0).then((r) => (hasta || precargar(id, chat, r.mensajes), r))
      // Si ya se está subiendo solo por este chat, se espera lo que va saliendo en vez de interrumpirlo (1.59.2).
      const subiendo = () => previos && precargas.get(id)?.k === llavePlatica(id, chat)
      if (!subiendo()) return ir()
      return (async () => {
        let r = null
        while (!r && subiendo() && Date.now() - pedido < 4000) {
          await new Promise((ok) => setTimeout(ok, 80))
          r = deMemoria(id, chat, primeros, tengo, 8)
        }
        r ||= deMemoria(id, chat, primeros, tengo, 1)
        if (!r) return ir()
        precargar(id, chat, r.mensajes)
        return r
      })()
    },
    // Una foto, sticker, video, audio o archivo de la plática (1.53.2). Regresa { clave, nombre, tipo, tam }.
    // solo = se pidió sola al quedar a la vista: si alguien toca algo, le deja el lugar ({ ocupado }) y se pide otra vez luego.
    async medio(id, chat, mensaje, tipo, { solo = false, n = 0 } = {}) {
      const pedido = Date.now()
      let listo = 0
      const clave = almacen.claveDe(id, chat, n ? `${mensaje}#${n}` : mensaje) // n = cuál foto de un álbum (1.59)
      const ya = almacen.leer(id, clave)
      if (ya) return ya
      if (trayendo.has(clave)) return trayendo.get(clave)
      const trabajo = (async () => {
        // Bajarlo ocupa la página; guardarlo ya no.
        const r = await enFila(id, async () => {
          const p = await paginaDe(id)
          if (!(await abiertoEs(p, chat))) {
            if (solo) return { ocupado: true }
            await asegurarVinculado(p, id)
            await abrir(p, id, chat, '', true)
            await mensajesListos(p, true)
          }
          await irAlMensaje(p, mensaje)
          if (n) {
            await p.evaluate(AYUDAS)
            const datos = await traerDeAlbum(p, n, tipo).finally(() => tipo === 'video' || despejar(p).catch(() => {}))
            if (!datos) throw new Error('WhatsApp no pudo cargarla. Si es vieja, puede que ya no esté en el teléfono.')
            if (datos !== 'video') return { escribir: (f) => fs.promises.writeFile(f, Buffer.from(datos, 'base64')), nombre: '' }
          } else if (tipo === 'foto' || tipo === 'sticker') {
            const datos = await traerImagen(p, solo ? 8000 : 15000, () => solo && hayPrisa(id))
            if (datos === 'cede') return { ocupado: true }
            if (!datos) throw new Error('WhatsApp no pudo cargarla. Si es vieja, puede que ya no esté en el teléfono.')
            return { escribir: (f) => fs.promises.writeFile(f, Buffer.from(datos, 'base64')), nombre: '' }
          }
          listo = Date.now() - pedido // esperar turno, abrir el chat y llegar al mensaje
          try {
            // Si al tocarlo se abrió su visor, se cierra antes de seguir y al terminar: tapa los chats de todos.
            return { bajando: await traerArchivo(p, tipo, { ceder: () => hayPrisa(id), volver: async () => (await despejar(p)) && (await abiertoEs(p, chat)) && (await irAlMensaje(p, mensaje), n && (await traerDeAlbum(p, n, tipo))) }) }
          } finally {
            await despejar(p).catch(() => {})
          }
        }, solo ? 1 : 0)
        if (!r) return null
        if (r.ocupado) return r
        if (!r.bajando) return almacen.guardar(id, clave, r.nombre, r.escribir)
        const d = await r.bajando.descarga // si alguien más esperaba, WhatsApp la termina mientras atiende lo otro
        try {
          return { ...(await almacen.guardar(id, clave, d.suggestedFilename(), (f) => guardarDescarga(d, f))), como: `llegar ${listo}, ${r.bajando.como || 'esperando'}` }
        } finally {
          d.delete().catch(() => {}) // borrarla también espera a que termine
        }
      })()
      trayendo.set(clave, trabajo)
      try {
        return await trabajo
      } finally {
        trayendo.delete(clave)
      }
    },
    medioGuardado: (id, clave) => almacen.leer(id, clave),
    // Foto de perfil (1.54): la baja el servidor, solo de whatsapp.net, y se guarda como lo demás.
    async cara(id, clave) {
      const ya = almacen.leer(id, clave)
      if (ya) return ya
      const url = caras.get(clave)
      if (!url) return null
      if (!trayendo.has(clave))
        trayendo.set(clave, (async () => {
          const r = await traerUrl(url, { redirect: 'error', signal: AbortSignal.timeout(10000) })
          const b = r.ok ? Buffer.from(await r.arrayBuffer()) : Buffer.alloc(0)
          if (!b.length || b.length > 3e6 || !/^image\//.test(tipoDeBytes(b))) return null
          return almacen.guardar(id, clave, 'foto', (f) => fs.promises.writeFile(f, b))
        })().catch(() => null).finally(() => trayendo.delete(clave)))
      return trayendo.get(clave)
    },
    // Stickers recientes y favoritos de la cuenta (1.54): se guardan como los demás medios. guardados = los de la última vez.
    stickers: (id, chat, guardados = false) => {
      const ya = (listaStickers.get(id) || []).filter((x) => almacen.leer(id, x.clave))
      if (guardados) return Promise.resolve(ya)
      return enFila(id, async () => {
        const p = await paginaDe(id)
        await asegurarVinculado(p, id)
        await abrir(p, id, chat, '', true)
        const r = []
        for (const s of await leerStickers(p)) {
          const clave = almacen.claveDe(id, 'sticker', s.huella)
          if (!s.datos && !almacen.leer(id, clave)) continue
          if (!almacen.leer(id, clave)) await almacen.guardar(id, clave, 'sticker', (f) => fs.promises.writeFile(f, Buffer.from(s.datos, 'base64')))
          if (/^image\//.test(almacen.leer(id, clave)?.tipo)) r.push({ clave, huella: s.huella })
        }
        listaStickers.set(id, r)
        return r
      })
    },
    enviarSticker: (id, chat, clave, vistos = []) =>
      enFila(id, async () => {
        const s = (listaStickers.get(id) || []).find((x) => x.clave === clave)
        if (!s) throw new Error('Vuelve a abrir los stickers y elige otra vez.')
        const p = await paginaDe(id)
        await asegurarVinculado(p, id)
        await quitarNovedades(p)
        await abrir(p, id, chat, '', true)
        await mismoChat(p, vistos)
        await quitarCita(p)
        await mandarSticker(p, s.huella)
      }),
    // A quién se puede etiquetar en un grupo (1.54.1): la lista que enseña WhatsApp al escribir «@». Se recuerda una hora.
    async personas(id, chat) {
      const k = llavePlatica(id, chat)
      const ya = personasDe.get(k)
      if (ya && Date.now() - ya.cuando < 3600e3) return ya.lista
      const lista = await enFila(id, async () => {
        const p = await paginaDe(id)
        await asegurarVinculado(p, id)
        await quitarNovedades(p)
        await abrir(p, id, chat, '', true)
        return leerPersonas(p, p.locator(SELECTORES.cajaEscribir).first())
      })
      if (lista.length) personasDe.set(k, { cuando: Date.now(), lista })
      if (personasDe.size > 200) personasDe.delete(personasDe.keys().next().value)
      return lista
    },
    // Reaccionar a un mensaje (1.54): lo decide la persona con su clic, igual que enviar.
    reaccionar: (id, chat, mensaje, emoji) =>
      enFila(id, async () => {
        const cual = REACCIONES.find((x) => x.replace(/\ufe0f/g, '') === String(emoji || '').replace(/\ufe0f/g, ''))
        if (!cual) throw new Error('Esa reacción no está disponible aquí.')
        const p = await paginaDe(id)
        await asegurarVinculado(p, id)
        await quitarNovedades(p)
        await abrir(p, id, chat, '', true)
        await irAlMensaje(p, mensaje)
        await reaccionar(p, cual, mensaje)
      }),
    // Eliminar para mí o para todos, y reenviar (1.59): siempre con el clic de una persona. ensayo = no lo hace, solo mira.
    eliminar: (id, chat, mensaje, o = {}) =>
      enFila(id, async () => {
        const p = await paginaDe(id)
        await asegurarVinculado(p, id)
        await quitarNovedades(p)
        await abrir(p, id, chat, '', true)
        await irAlMensaje(p, mensaje)
        const r = await eliminar(p, mensaje, o)
        if (!o.ensayo) corregir(id, chat, mensaje, o.todos && { borrado: true, tipo: '', texto: '', foto: undefined, album: undefined })
        platicas.delete(llavePlatica(id, chat))
        return r
      }),
    // El texto que tiene se lee aquí, del mensaje: con él se reconoce la caja que abre WhatsApp.
    editar: (id, chat, mensaje, texto, o = {}) =>
      enFila(id, async () => {
        const p = await paginaDe(id)
        await asegurarVinculado(p, id)
        await quitarNovedades(p)
        await abrir(p, id, chat, '', true)
        await irAlMensaje(p, mensaje)
        const m = (await leerVista(p, 250, [])).find((x) => x.id === mensaje)
        if (!m?.mio || !m.texto || m.borrado) throw new Error('Solo se pueden editar los mensajes que mandaste y que llevan texto.')
        await irAlMensaje(p, mensaje)
        const r = await editar(p, mensaje, m.texto, texto, o)
        if (!o.ensayo) corregir(id, chat, mensaje, { texto, editado: true })
        platicas.delete(llavePlatica(id, chat))
        return r
      }),
    reenviar: (id, chat, mensaje, destinos, o = {}) =>
      enFila(id, async () => {
        const p = await paginaDe(id)
        await asegurarVinculado(p, id)
        await quitarNovedades(p)
        await abrir(p, id, chat, '', true)
        await irAlMensaje(p, mensaje)
        await p.evaluate(AYUDAS)
        return reenviar(p, mensaje, destinos.map(partirChat), o)
      }),
    leer: (id, chat, max, tipo = '', lista = false) =>
      enFila(id, async () => {
        const p = await paginaDe(id)
        await asegurarVinculado(p, id)
        await abrir(p, id, chat, tipo, lista)
        return leerMensajes(p, max)
      }),
    // Los mensajes de los últimos días de un chat (sube hasta esa fecha), para contar o sumar lo que se reportó (1.52.2).
    leerDesde: (id, chat, dias, tipo = '') =>
      enFila(id, async () => {
        const p = await paginaDe(id)
        await asegurarVinculado(p, id)
        await abrirChat(p, chat, tipo)
        return leerDias(p, Math.min(60, Math.max(1, Number(dias) || 7)))
      }, 1),
    // Igual que leer, más las últimas fotos del chat (para que el modelo lector las describa).
    leerConImagenes: (id, chat, max, maxImagenes = 4, tipo = '', lista = false) =>
      enFila(id, async () => {
        const p = await paginaDe(id)
        await asegurarVinculado(p, id)
        await abrir(p, id, chat, tipo, lista)
        return { mensajes: await leerMensajes(p, max), imagenes: await leerImagenes(p, maxImagenes) }
      }),
    // cita = id del mensaje al que se contesta (1.54); si no se puede citar, no se manda nada.
    // menciones = a quiénes se etiqueta: cada «@Nombre» del texto se elige de la lista de WhatsApp; si uno no está, no sale nada (1.54.1).
    // Fotos, videos y archivos (1.56). archivos = [{ ruta, nombre }]; ensayo = llega a la vista previa y la quita, sin mandar.
    enviarArchivos: (id, chat, archivos, texto = '', { cita = '', vistos = [], ensayo = false } = {}) =>
      enFila(id, async () => {
        const p = await paginaDe(id)
        await asegurarVinculado(p, id)
        await quitarNovedades(p)
        await abrir(p, id, chat, '', true)
        await mismoChat(p, vistos)
        if (cita) {
          await irAlMensaje(p, cita)
          await citar(p)
        } else await quitarCita(p)
        await adjuntar(p, archivos, String(texto || '').trim(), { ensayo })
      }),
    enviar: (id, chat, texto, tipo = '', lista = false, cita = '', menciones = [], vistos = []) =>
      enFila(id, async () => {
        const t = String(texto || '').trim()
        if (!t) throw new Error('El mensaje está vacío')
        const p = await paginaDe(id)
        await asegurarVinculado(p, id)
        const abierto = await abrir(p, id, chat, tipo, lista)
        await mismoChat(p, vistos)
        if (cita) {
          await quitarNovedades(p)
          await irAlMensaje(p, cita)
          await citar(p)
        } else await quitarCita(p)
        const caja = p.locator(SELECTORES.cajaEscribir).first()
        await tocar(p, caja)
        const escrito = async () => String((await caja.evaluate((e) => e.innerText)) || '').replace(/\s+/g, '')
        const vaciar = async () => {
          await p.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A')
          await p.keyboard.press('Delete')
        }
        const nombres = [...menciones].sort((a, b) => b.length - a.length)
        if (nombres.length) {
          if (await escrito()) await vaciar()
          try {
            for (const [i, linea] of t.split('\n').entries()) {
              if (i) await p.keyboard.press('Shift+Enter')
              let resto = linea
              while (resto) {
                const sig = nombres.map((n) => [resto.indexOf(`@${n}`), n]).filter((x) => x[0] >= 0).sort((a, b) => a[0] - b[0] || b[1].length - a[1].length)[0]
                await p.keyboard.insertText(sig ? resto.slice(0, sig[0]) : resto)
                if (!sig) break
                await etiquetar(p, caja, sig[1])
                resto = resto.slice(sig[0] + sig[1].length + 1).replace(/^ /, '') // WhatsApp ya puso el espacio
              }
            }
          } catch (e) {
            await vaciar()
            throw e
          }
        }
        const lineas = t.split('\n')
        const escribir = async (como) => {
          for (let i = 0; i < lineas.length; i++) {
            if (i) await p.keyboard.press('Shift+Enter')
            if (lineas[i]) await como(lineas[i])
          }
        }
        if (!nombres.length && (await escrito())) await vaciar()
        // De un jalón (1.53.2); si WhatsApp no lo tomó completo, letra por letra como antes.
        if (!nombres.length) await escribir((l) => p.keyboard.insertText(l))
        const largo = t.replace(/\s+/g, '').length
        if (!nombres.length && (await escrito()).length < largo * 0.8 && !/\p{Extended_Pictographic}/u.test(t)) {
          await vaciar()
          await escribir((l) => p.keyboard.type(l, { delay: 8 }))
        }
        await p.keyboard.press('Enter')
        // Salió cuando la caja queda vacía.
        for (let i = 0; i < 60 && (await escrito()); i++) await p.waitForTimeout(50)
        if (await escrito()) throw new Error('WhatsApp no confirmó el envío. Revisa el chat antes de mandarlo otra vez.')
        return `Enviado a «${abierto.nombre || nombreDeChat(chat)}»${abierto.grupo === true ? ' (grupo)' : abierto.grupo === false ? ' (persona)' : ''}.`
      }),
  }
  // Lo que toca la persona en la pantalla llega con la llave de su lista: si ya se sabe que hay dos con ese nombre, es el de la
  // lista (1.59.3). Lo que pide la IA por nombre (sin «lista») no pasa por aquí.
  for (const f of ['guardada', 'ver', 'medio', 'personas', 'stickers', 'enviarSticker', 'reaccionar', 'eliminar', 'editar', 'reenviar', 'buscarEn', 'enviarArchivos']) {
    const hace = api[f]
    api[f] = (id, chat, ...x) => hace.call(api, id, deLista(id, chat), ...(f === 'reenviar' ? [x[0], x[1].map((d) => deLista(id, d)), ...x.slice(2)] : x))
  }
  const { enviar, leer } = api
  api.enviar = (id, chat, texto, tipo = '', lista = false, ...x) => enviar(id, lista ? deLista(id, chat) : chat, texto, tipo, lista, ...x)
  api.leer = (id, chat, max, tipo = '', lista = false) => leer(id, lista ? deLista(id, chat) : chat, max, tipo, lista)
  return api
}
