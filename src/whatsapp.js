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
export async function leerChatImagenes({ whatsapp, lector, usuario, puestoId, chat, max = 40, maxImagenes = 4 }) {
  if (!lector || !whatsapp.leerConImagenes) return { mensajes: await whatsapp.leer(puestoId, chat, max), imagenes: [] }
  const r = await whatsapp.leerConImagenes(puestoId, chat, max, maxImagenes)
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
  if ([...h.querySelectorAll('span[title]')].some((s) => /,/.test(s.getAttribute('title') || '') && /(^|,\s*)(t[uú]|you)(\s*,|$)/i.test(s.getAttribute('title') || ''))) return true
  return false
}
// Nombres con los que la IA (o la persona) pide su propio WhatsApp en lugar del de un puesto.
export const RX_MIO = /^(|m[ií]o|mi whatsapp|personal|el m[ií]o|navegador|mi navegador|yo)$/i
const RX_NO_LEIDO = /no le[ií]do|sin leer|unread/i

// WhatsApp PROPIO (1.45): quien no está en ningún puesto vincula el suyo en la pestaña WhatsApp. Va en un navegador aparte
// (no en el del panel, para no quitarle la página de enfrente) y solo lo usa esa persona. Con puesto, solo el del puesto.
// La carpeta lleva «+», que un nombre de usuario no puede tener: así nadie puede llamarse igual.
export const sesionPropia = (usuarioId) => ({ id: `wa+${usuarioId}`, usuario: `wa+${usuarioId}` })
const esAdmin = (u) => u.rol === 'admin' || u.rol === 'dev'

export function crearWhatsApp({ db, navegador, url = URL_WA }) {
  // Una fila por puesto: si 5 personas piden cosas al mismo tiempo, se atienden en orden (es una sola página).
  const filas = new Map()
  const enFila = (puestoId, fn) => {
    const previa = filas.get(puestoId) || Promise.resolve()
    const actual = previa.catch(() => {}).then(fn)
    filas.set(puestoId, actual)
    return actual
  }
  const sesion = (puestoId) => ({ id: `puesto-${puestoId}`, usuario: `puesto-${puestoId}`, mantenerAbierto: true })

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
    const e = await estadoDe(p)
    if (e === 'qr' && esPropio(id)) throw new Error('Tu WhatsApp todavía no está vinculado: ábrelo en la pestaña WhatsApp y escanea el código con tu teléfono.')
    if (e === 'qr' && esPersonal(id)) throw new Error('Tu WhatsApp no está vinculado en el panel Navegador: ábrelo ahí (web.whatsapp.com) y escanea el QR con tu teléfono.')
    if (e === 'qr') throw new Error('El WhatsApp de este puesto no está vinculado: ábrelo en la pestaña WhatsApp y escanea el QR con el teléfono del puesto.')
    if (e !== 'vinculado') throw new Error('WhatsApp Web no terminó de cargar; intenta de nuevo en un momento.')
  }

  // Lee la lista de chats visible (los más recientes). No abre ningún chat.
  async function leerLista(p, max = 30) {
    return p.evaluate(
      ({ sel, max, rxTxt }) => {
        const rx = new RegExp(rxTxt, 'i')
        return [...document.querySelectorAll(sel)].slice(0, max).map((fila) => {
          const nombre = fila.querySelector('span[title]')?.getAttribute('title') || fila.innerText.split('\n')[0] || ''
          const lineas = fila.innerText.split('\n').map((x) => x.trim()).filter(Boolean)
          let noLeidos = 0
          const badge = [...fila.querySelectorAll('[aria-label]')].find((x) => rx.test(x.getAttribute('aria-label')))
          if (badge) noLeidos = parseInt(badge.textContent, 10) || parseInt(badge.getAttribute('aria-label'), 10) || 1
          const hora = lineas.find((l) => /^(\d{1,2}:\d{2}(\s?[ap]\.?\s?m\.?)?|ayer|yesterday|\d{1,2}\/\d{1,2}\/\d{2,4}|lunes|martes|miércoles|jueves|viernes|sábado|domingo)$/i.test(l)) || ''
          const resto = lineas.filter((l) => l !== nombre && l !== hora && !/^\d+$/.test(l))
          return { nombre, hora, noLeidos, ultimo: resto.join(' ').slice(0, 200) }
        })
      },
      { sel: SELECTORES.filaChat, max, rxTxt: RX_NO_LEIDO.source },
    )
  }

  // Abre un chat por nombre (o número). tipo = 'persona' | 'grupo' | '' (con dos que se llaman igual, gana la persona).
  // Devuelve { nombre, grupo } del chat abierto.
  async function abrirChat(p, nombre, tipo = '') {
    const objetivo = String(nombre || '').trim()
    if (!objetivo) throw new Error('Falta el nombre del chat')
    const esGrupo = async () => p.evaluate(ES_GRUPO_ABIERTO).catch(() => null)
    // Un número: se abre directo (aunque en la lista salga con el nombre del contacto, o no esté guardado).
    const numero = numeroDeChat(objetivo)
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
    const buscador = p.locator(SELECTORES.buscador).first()
    await buscador.click()
    await p.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A')
    await p.keyboard.type(objetivo, { delay: 20 })
    await p.waitForTimeout(1500)
    const titulos = p.locator(`${SELECTORES.listaChats} span[title]`)
    const todos = await titulos.evaluateAll((els) => els.map((e) => e.getAttribute('title') || ''))
    let iguales = todos.map((t, i) => ({ t, i })).filter((x) => normalChat(x.t) === normalChat(objetivo))
    if (!iguales.length) iguales = todos.map((t, i) => ({ t, i })).filter((x) => normalChat(x.t).includes(normalChat(objetivo)))
    if (!iguales.length) throw new Error(`No encontré el chat «${objetivo}»`)
    // Uno solo: ese. Varios: se abre cada uno (sin escribir nada) hasta dar con el tipo pedido; sin tipo, la persona.
    const vistos = []
    for (const c of iguales.slice(0, 4)) {
      await titulos.nth(c.i).click()
      await p.locator(SELECTORES.chatAbierto).waitFor({ timeout: 10000 })
      await p.waitForTimeout(700)
      const grupo = await esGrupo()
      vistos.push({ i: c.i, grupo, t: c.t })
      if (iguales.length === 1) {
        // Pidió el grupo y solo hay una persona (o al revés): no se manda al que no es.
        if (tipo && grupo !== null && grupo !== (tipo === 'grupo')) throw new Error(`No encontré ${tipo === 'grupo' ? 'un grupo' : 'una persona'} que se llame «${objetivo}»`)
        return { nombre: c.t, grupo }
      }
      if (grupo === (tipo === 'grupo')) return { nombre: c.t, grupo }
      // Volver a los resultados para probar el siguiente.
      await buscador.click()
      await p.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A')
      await p.keyboard.type(objetivo, { delay: 20 })
      await p.waitForTimeout(1200)
    }
    const k = elegirCandidato(vistos, tipo)
    if (k < 0) throw new Error(`No encontré ${tipo === 'grupo' ? 'un grupo' : 'una persona'} que se llame «${objetivo}»`)
    await titulos.nth(k).click()
    await p.locator(SELECTORES.chatAbierto).waitFor({ timeout: 10000 })
    await p.waitForTimeout(800)
    const elegido = vistos.find((v) => v.i === k)
    return { nombre: elegido.t, grupo: elegido.grupo }
  }

  async function leerMensajes(p, max = 40) {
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

  return {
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
    estado: (id) => enFila(id, async () => estadoDe(await paginaDe(id), 15000)),
    captura: (id) => enFila(id, async () => (await paginaDe(id)).screenshot({ type: 'jpeg', quality: 70 })),
    clic: (id, x, y) => enFila(id, async () => (await paginaDe(id)).mouse.click(Number(x), Number(y))),
    recargar: (id) => enFila(id, async () => (await paginaDe(id)).goto(url, { waitUntil: 'domcontentloaded' })),
    // Cierra la sesión del puesto y borra su perfil del navegador (la próxima vez pide QR, empezando de cero).
    desvincular: (id) =>
      enFila(id, async () => {
        await navegador.borrarPerfil(sesion(puesto(id).id))
        db.prepare('DELETE FROM wa_resumenes WHERE puesto_id = ?').run(Number(id))
      }),
    // Lo mismo con el propio (lo cierra su dueño; también al borrar a la persona, porque su número de id se puede repetir).
    desvincularPropio: (usuarioId) => enFila(`wa:${usuarioId}`, () => navegador.borrarPerfil(sesionPropia(usuarioId))),
    // Entró a un puesto: su WhatsApp deja de estar abierto en el servidor (sigue guardado por si sale del puesto).
    cerrarPropio: (usuarioId) => enFila(`wa:${usuarioId}`, () => navegador.cerrar(sesionPropia(usuarioId))),
    chats: (id, max) =>
      enFila(id, async () => {
        const p = await paginaDe(id)
        await asegurarVinculado(p, id)
        return leerLista(p, max)
      }),
    leer: (id, chat, max, tipo = '') =>
      enFila(id, async () => {
        const p = await paginaDe(id)
        await asegurarVinculado(p, id)
        await abrirChat(p, chat, tipo)
        return leerMensajes(p, max)
      }),
    // Igual que leer, más las últimas fotos del chat (para que el modelo lector las describa).
    leerConImagenes: (id, chat, max, maxImagenes = 4, tipo = '') =>
      enFila(id, async () => {
        const p = await paginaDe(id)
        await asegurarVinculado(p, id)
        await abrirChat(p, chat, tipo)
        return { mensajes: await leerMensajes(p, max), imagenes: await leerImagenes(p, maxImagenes) }
      }),
    enviar: (id, chat, texto, tipo = '') =>
      enFila(id, async () => {
        const t = String(texto || '').trim()
        if (!t) throw new Error('El mensaje está vacío')
        const p = await paginaDe(id)
        await asegurarVinculado(p, id)
        const abierto = await abrirChat(p, chat, tipo)
        const caja = p.locator(SELECTORES.cajaEscribir).first()
        await caja.click()
        const lineas = t.split('\n')
        for (let i = 0; i < lineas.length; i++) {
          if (i) await p.keyboard.press('Shift+Enter')
          await p.keyboard.type(lineas[i], { delay: 8 })
        }
        await p.keyboard.press('Enter')
        await p.waitForTimeout(1200)
        return `Enviado a «${abierto.nombre || chat}»${abierto.grupo === true ? ' (grupo)' : abierto.grupo === false ? ' (persona)' : ''}.`
      }),
  }
}
