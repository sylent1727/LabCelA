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
  // Aviso «WhatsApp está abierto en otra ventana» (queda tras reiniciar el servidor): es el mismo perfil del puesto.
  usarAqui: /^(usar aquí|use here)$/i,
}

const URL_WA = 'https://web.whatsapp.com/'
const RX_NO_LEIDO = /no le[ií]do|sin leer|unread/i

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

  async function pagina(puestoId) {
    const p = await navegador.pagina(sesion(puestoId))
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

  async function asegurarVinculado(p) {
    const e = await estadoDe(p)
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

  async function abrirChat(p, nombre) {
    const objetivo = String(nombre || '').trim()
    if (!objetivo) throw new Error('Falta el nombre del chat')
    const exacta = p.locator(`${SELECTORES.listaChats} span[title="${objetivo.replace(/"/g, '\\"')}"]`).first()
    if (await exacta.count()) {
      await exacta.click()
    } else {
      // Buscarlo con el buscador de WhatsApp.
      const buscador = p.locator(SELECTORES.buscador).first()
      await buscador.click()
      await p.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A')
      await p.keyboard.type(objetivo, { delay: 20 })
      await p.waitForTimeout(1500)
      const candidato = p.locator(`${SELECTORES.listaChats} span[title]`).filter({ hasText: objetivo }).first()
      if (!(await candidato.count())) throw new Error(`No encontré el chat «${objetivo}»`)
      await candidato.click()
    }
    await p.locator(SELECTORES.chatAbierto).waitFor({ timeout: 10000 })
    await p.waitForTimeout(800)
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
    // Comprueba que la persona pertenece al puesto (por id o por nombre). Devuelve el puesto.
    permitido(usuario, idONombre) {
      const lista = this.puestosDe(usuario).filter((p) => p.whatsapp)
      const p = lista.find((x) => x.id === Number(idONombre) || x.nombre.toLowerCase() === String(idONombre).toLowerCase())
      if (!p) throw new Error(`No tienes acceso al WhatsApp del puesto «${idONombre}»`)
      return p
    },
    estado: (id) => enFila(id, async () => estadoDe(await pagina(puesto(id).id), 15000)),
    captura: (id) => enFila(id, async () => (await pagina(puesto(id).id)).screenshot({ type: 'jpeg', quality: 70 })),
    clic: (id, x, y) => enFila(id, async () => (await pagina(puesto(id).id)).mouse.click(Number(x), Number(y))),
    recargar: (id) => enFila(id, async () => (await pagina(puesto(id).id)).goto(url, { waitUntil: 'domcontentloaded' })),
    // Cierra la sesión del puesto y borra su perfil del navegador (la próxima vez pide QR, empezando de cero).
    desvincular: (id) =>
      enFila(id, async () => {
        await navegador.borrarPerfil(sesion(puesto(id).id))
        db.prepare('DELETE FROM wa_resumenes WHERE puesto_id = ?').run(Number(id))
      }),
    chats: (id, max) =>
      enFila(id, async () => {
        const p = await pagina(puesto(id).id)
        await asegurarVinculado(p)
        return leerLista(p, max)
      }),
    leer: (id, chat, max) =>
      enFila(id, async () => {
        const p = await pagina(puesto(id).id)
        await asegurarVinculado(p)
        await abrirChat(p, chat)
        return leerMensajes(p, max)
      }),
    enviar: (id, chat, texto) =>
      enFila(id, async () => {
        const t = String(texto || '').trim()
        if (!t) throw new Error('El mensaje está vacío')
        const p = await pagina(puesto(id).id)
        await asegurarVinculado(p)
        await abrirChat(p, chat)
        const caja = p.locator(SELECTORES.cajaEscribir).first()
        await caja.click()
        const lineas = t.split('\n')
        for (let i = 0; i < lineas.length; i++) {
          if (i) await p.keyboard.press('Shift+Enter')
          await p.keyboard.type(lineas[i], { delay: 8 })
        }
        await p.keyboard.press('Enter')
        await p.waitForTimeout(1200)
        return `Enviado a «${chat}».`
      }),
  }
}
