// Navegador propio por persona (Edge/Chrome instalado, vía playwright-core). Las sesiones (Gmail, bancos…) quedan
// guardadas en su perfil. La IA NO ve capturas (caras en tokens): ve una «foto de texto» corta con los elementos
// clicables numerados ([e12] botón "Enviar") y un extracto del texto de la página.
// La persona puede ver y controlar el mismo navegador desde el panel (para iniciar sesión ella misma).
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import crypto from 'node:crypto'

let playwright = null

// Carpeta de los perfiles. Windows falla con rutas de más de 260 caracteres y un perfil guarda archivos muy
// anidados (WhatsApp Web deja de funcionar: «error en la base de datos de tu navegador»). Si la carpeta de datos
// está muy adentro, los perfiles van a una carpeta corta en %LOCALAPPDATA%.
export function carpetaPerfiles(carpetaDatos, plataforma = process.platform) {
  const normal = path.join(carpetaDatos, 'navegadores')
  if (plataforma !== 'win32' || normal.length <= 90) return normal
  const id = crypto.createHash('sha1').update(path.resolve(carpetaDatos)).digest('hex').slice(0, 10)
  return path.join(process.env.LOCALAPPDATA || os.homedir(), 'LabCelIA-nav', id)
}
async function cargarPlaywright() {
  if (!playwright) playwright = await import('playwright-core').catch(() => null)
  return playwright
}

const abiertos = new Map() // usuarioId -> { contexto, pagina, usado, tamano }
const conVentana = new Set() // usuarioId que pidió ver el navegador en una ventana real (solo en la misma computadora)

// Medidas válidas de la vista (las manda el panel según su tamaño).
// Tope de la vista en vivo (1.32.18): sin él, una página con algo animado mandaba ~75 imágenes por segundo (~4 MB/s
// por persona) y por internet el panel se sentía lento. Chrome no manda la siguiente imagen hasta que se confirma la
// anterior, así que confirmar con retraso hace que Chrome haga menos (menos trabajo en el servidor) y la última
// imagen igual llega: cuando la página deja de cambiar, lo que se ve es lo último.
export const IMAGENES_POR_SEGUNDO = 15
export const esperaConfirmar = (ahora, ultima, porSegundo = IMAGENES_POR_SEGUNDO) => Math.max(0, Math.round(1000 / porSegundo - (ahora - ultima)))
const entre = (v, min, max, def) => (Number.isFinite(Number(v)) ? Math.min(max, Math.max(min, Math.round(Number(v)))) : def)

export function crearGestorNavegador({ carpetaDatos, canal = 'msedge', rutaEjecutable, sinVentana = true, cerrarTrasMin = 30 }) {
  const perfiles = carpetaPerfiles(carpetaDatos)
  const ultimoTamano = new Map() // usuarioId -> { width, height } que pidió el panel
  // Si dos cosas piden la página a la vez (la IA y la vista en vivo del panel) y el navegador aún no está abierto, se
  // abre UNA sola vez: dos aperturas del mismo perfil chocan y una falla (1.32.9).
  const abriendo = new Map()
  // Vistas en vivo abiertas por persona: al cambiar el tamaño se les manda un cuadro nuevo (una página quieta no
  // se vuelve a pintar sola y la vista se quedaba con el tamaño viejo).
  const refrescos = new Map()
  function pagina(usuario) {
    if (abiertos.has(usuario.id)) return paginaDe(usuario)
    if (!abriendo.has(usuario.id)) abriendo.set(usuario.id, paginaDe(usuario).finally(() => abriendo.delete(usuario.id)))
    return abriendo.get(usuario.id)
  }
  async function paginaDe(usuario) {
    let n = abiertos.get(usuario.id)
    if (!n) {
      const pw = await cargarPlaywright()
      if (!pw) throw new Error('Falta playwright-core (npm install playwright-core).')
      const dir = path.join(perfiles, usuario.usuario)
      fs.mkdirSync(dir, { recursive: true })
      // Usa el navegador que ya tiene la computadora: primero el configurado, luego Edge y luego Chrome.
      // Con ventana real el tamaño lo pone la ventana (viewport: null); sin ventana, el que pidió el panel.
      const tamano = ultimoTamano.get(usuario.id) || { width: 1280, height: 800 }
      const visible = !sinVentana || conVentana.has(usuario.id)
      const opciones = { headless: !visible, viewport: visible ? null : tamano, locale: 'es-MX' }
      let contexto
      if (rutaEjecutable) contexto = await pw.chromium.launchPersistentContext(dir, { ...opciones, executablePath: rutaEjecutable })
      else {
        for (const ch of [...new Set([canal, 'msedge', 'chrome'])]) {
          try {
            contexto = await pw.chromium.launchPersistentContext(dir, { ...opciones, channel: ch })
            break
          } catch {}
        }
        if (!contexto) throw new Error('No encontré Microsoft Edge ni Google Chrome instalados en el servidor. Instala uno de los dos.')
      }
      const p = contexto.pages()[0] || (await contexto.newPage())
      // Sin ventana, el navegador se identifica como «Headless» y sitios como WhatsApp Web lo rechazan:
      // se presenta con la identificación normal del mismo navegador.
      const ua = (await p.evaluate(() => navigator.userAgent).catch(() => '')).replace(/Headless/g, '')
      const normal = async (pg) => {
        if (!ua) return
        const cdp = await contexto.newCDPSession(pg).catch(() => null)
        await cdp?.send('Emulation.setUserAgentOverride', { userAgent: ua, acceptLanguage: 'es-MX,es' }).catch(() => {})
      }
      await normal(p)
      // Sin ventana, el navegador niega el «almacenamiento persistente»: WhatsApp Web falla («error en la base de
      // datos de tu navegador») y no muestra el QR. Se permite (solo evita que el navegador borre sesiones guardadas).
      const cdp = await contexto.newCDPSession(p).catch(() => null)
      await cdp?.send('Browser.setPermission', { permission: { name: 'persistent-storage' }, setting: 'granted' }).catch(() => {})
      n = { contexto, pagina: p, usado: Date.now(), mantener: !!usuario.mantenerAbierto || visible, visible }
      abiertos.set(usuario.id, n)
      contexto.on('page', (nueva) => {
        // Las sesiones de WhatsApp trabajan en UNA página (1.53.2): Edge abre sola su pestaña de «Descargas» al bajar algo, y
        // seguir en ella dejaba al puesto sin WhatsApp hasta que volvía a cargar.
        const interna = () => /^(edge|chrome):/.test(nueva.url())
        if (interna()) return void nueva.close().catch(() => {})
        // Un archivo puede bajar en una página que se abre solo para eso (1.54.1): cerrarla al instante cortaba la descarga.
        if (usuario.unaPagina) return void setTimeout(() => nueva.close().catch(() => {}), 4000).unref()
        const antes = n.pagina
        nueva.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {}).then(() => {
          if (!interna()) return
          if (n.pagina === nueva) n.pagina = antes
          nueva.close().catch(() => {})
        })
        n.pagina = nueva // si se abre una pestaña nueva, la IA sigue en ella
        normal(nueva)
        if (!visible && ultimoTamano.has(usuario.id)) nueva.setViewportSize(ultimoTamano.get(usuario.id)).catch(() => {})
      })
      // Si la persona cierra la ventana real (o el navegador se cae), se olvida: la próxima vez se abre de nuevo,
      // ya dentro del panel (cerrar la ventana = volver al panel; si no, el panel la volvería a abrir).
      contexto.on('close', () => {
        if (abiertos.get(usuario.id) !== n) return
        abiertos.delete(usuario.id)
        if (visible) conVentana.delete(usuario.id)
      })
    }
    n.usado = Date.now()
    if (n.pagina.isClosed()) n.pagina = n.contexto.pages().at(-1) || (await n.contexto.newPage())
    return n.pagina
  }

  // Cierra navegadores sin uso para no gastar memoria del servidor.
  const reloj = setInterval(async () => {
    for (const [id, n] of abiertos) {
      if (!n.mantener && Date.now() - n.usado > cerrarTrasMin * 60000) {
        abiertos.delete(id)
        await n.contexto.close().catch(() => {})
      }
    }
  }, 60000)
  reloj.unref()

  async function foto(usuario, maxTexto = 2500) {
    const p = await pagina(usuario)
    await p.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => {})
    const datos = await p.evaluate((maxTexto) => {
      const visibles = (el) => {
        const r = el.getBoundingClientRect()
        const s = getComputedStyle(el)
        return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none'
      }
      const sel = 'a[href],button,input,textarea,select,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[contenteditable=true]'
      let n = 0
      const lineas = []
      for (const el of document.querySelectorAll(sel)) {
        if (!visibles(el) || n >= 120) continue
        const ref = 'e' + ++n
        el.setAttribute('data-mesa-ref', ref)
        const tipo = el.getAttribute('role') || el.tagName.toLowerCase() + (el.type ? ':' + el.type : '')
        const nombre = (el.getAttribute('aria-label') || el.innerText || el.value || el.placeholder || el.title || el.name || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 80)
        lineas.push(`[${ref}] ${tipo} "${nombre}"`)
      }
      const texto = (document.body?.innerText || '').replace(/\n{2,}/g, '\n').slice(0, maxTexto)
      return { titulo: document.title, elementos: lineas.join('\n'), texto }
    }, maxTexto)
    return `URL: ${p.url()}\nTítulo: ${datos.titulo}\n\nElementos:\n${datos.elementos || '(ninguno)'}\n\nTexto visible:\n${datos.texto}`
  }

  async function nombreDe(usuario, ref) {
    const p = await pagina(usuario)
    const loc = p.locator(`[data-mesa-ref="${ref}"]`)
    if (!(await loc.count())) throw new Error(`No existe ${ref}; pide una foto nueva con navegador_ver.`)
    return loc.evaluate((el) => (el.getAttribute('aria-label') || el.innerText || el.value || el.title || '').replace(/\s+/g, ' ').trim().slice(0, 80))
  }

  return {
    foto,
    pagina, // página cruda (la usa el módulo de WhatsApp)
    async cerrar(usuario) {
      const n = abiertos.get(usuario.id)
      abiertos.delete(usuario.id)
      await n?.contexto.close().catch(() => {})
    },
    // Cierra y borra el perfil (sesiones guardadas): la próxima vez empieza de cero.
    tienePerfil: (usuario) => fs.existsSync(path.join(perfiles, usuario.usuario)),
    async borrarPerfil(usuario) {
      await this.cerrar(usuario)
      fs.rmSync(path.join(perfiles, usuario.usuario), { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
    },
    nombreDe,
    async ir(usuario, url) {
      if (!/^https?:\/\//i.test(url)) url = 'https://' + url
      const p = await pagina(usuario)
      await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 })
      return foto(usuario)
    },
    async clic(usuario, ref) {
      const p = await pagina(usuario)
      await p.locator(`[data-mesa-ref="${ref}"]`).first().click({ timeout: 10000 })
      await p.waitForTimeout(800)
      return foto(usuario)
    },
    async escribir(usuario, ref, texto, enter = false) {
      const p = await pagina(usuario)
      const loc = p.locator(`[data-mesa-ref="${ref}"]`).first()
      await loc.fill(texto, { timeout: 10000 }).catch(async () => {
        await loc.click()
        await p.keyboard.type(texto)
      })
      if (enter) await p.keyboard.press('Enter')
      await p.waitForTimeout(500)
      return foto(usuario)
    },
    async tecla(usuario, tecla) {
      const p = await pagina(usuario)
      await p.keyboard.press(tecla)
      await p.waitForTimeout(500)
      return foto(usuario)
    },
    // --- control manual desde el panel (la persona, no la IA) ---
    // Vista en vivo: el navegador manda un cuadro (JPEG) cada vez que la página cambia (screencast de CDP), sin
    // pedir capturas una por una. Sigue a la pestaña activa. Devuelve una función para detenerla.
    async video(usuario, alCuadro) {
      let activa = null
      let cdp = null
      let parado = false
      let ocupado = false
      // Si la página está cambiando de dirección al engancharse, CDP responde «Not attached»: se reintenta.
      const conectar = async () => {
        for (let i = 0; ; i++) {
          try {
            return await conectarUnaVez()
          } catch (e) {
            if (i >= 5 || parado) throw e
            activa = null
            await new Promise((r) => setTimeout(r, 400))
          }
        }
      }
      const conectarUnaVez = async () => {
        const p = await pagina(usuario)
        if (parado || p === activa) return
        await cdp?.detach().catch(() => {})
        activa = p
        cdp = await p.context().newCDPSession(p)
        const sesion = cdp
        let ultima = 0
        sesion.on('Page.screencastFrame', ({ data, sessionId }) => {
          if (!parado) alCuadro(Buffer.from(data, 'base64'))
          const espera = esperaConfirmar(Date.now(), ultima)
          ultima = Date.now() + espera
          setTimeout(() => sesion.send('Page.screencastFrameAck', { sessionId }).catch(() => {}), espera)
        })
        await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 60, everyNthFrame: 1 })
        // El screencast solo manda cuadros cuando la página se vuelve a pintar: en una página quieta no llegaría
        // ninguno. Se manda una captura normal al engancharse.
        const primera = await p.screenshot({ type: 'jpeg', quality: 60, timeout: 10000 }).catch(() => null)
        if (primera && !parado && p === activa) alCuadro(primera)
      }
      const refrescar = async () => {
        const p = activa
        // La transmisión se queda con el tamaño con que empezó: se reinicia con el nuevo.
        const c = cdp
        await c?.send('Page.stopScreencast').catch(() => {})
        if (!parado && c === cdp) await c?.send('Page.startScreencast', { format: 'jpeg', quality: 60, everyNthFrame: 1 }).catch(() => {})
        const img = await p?.screenshot({ type: 'jpeg', quality: 60, timeout: 10000 }).catch(() => null)
        if (img && !parado && p === activa) alCuadro(img)
      }
      if (!refrescos.has(usuario.id)) refrescos.set(usuario.id, new Set())
      refrescos.get(usuario.id).add(refrescar)
      try {
        await conectar()
      } catch (e) {
        parado = true
        refrescos.get(usuario.id)?.delete(refrescar)
        throw e
      }
      // Cambió de pestaña, se cerró o se abrió en ventana real: se vuelve a enganchar.
      const reloj = setInterval(() => {
        const n = abiertos.get(usuario.id)
        if (ocupado) return
        if (!n || n.pagina !== activa || activa?.isClosed()) {
          ocupado = true
          conectar().catch(() => {}).finally(() => (ocupado = false))
        }
        else n.usado = Date.now()
      }, 400)
      return () => {
        parado = true
        refrescos.get(usuario.id)?.delete(refrescar)
        clearInterval(reloj)
        cdp?.send('Page.stopScreencast').catch(() => {})
        cdp?.detach().catch(() => {})
      }
    },
    async captura(usuario) {
      return (await pagina(usuario)).screenshot({ type: 'jpeg', quality: 70, timeout: 10000 })
    },
    // Lo que muestra la barra del panel: dirección, título y pestañas abiertas.
    async estado(usuario) {
      const p = await pagina(usuario)
      const n = abiertos.get(usuario.id)
      const pestanas = []
      for (const pg of n.contexto.pages()) {
        pestanas.push({ titulo: (await pg.title().catch(() => '')).slice(0, 80), url: pg.url(), activa: pg === p })
      }
      return { url: p.url(), titulo: (await p.title().catch(() => '')).slice(0, 120), pestanas, ventana: !!n.visible }
    },
    // boton: left | right | middle; veces: 1 (clic) o 2 (doble clic).
    async clicXY(usuario, x, y, { boton = 'left', veces = 1 } = {}) {
      const button = ['left', 'right', 'middle'].includes(boton) ? boton : 'left'
      await (await pagina(usuario)).mouse.click(Number(x), Number(y), { button, clickCount: entre(veces, 1, 3, 1) })
    },
    async mover(usuario, x, y) {
      await (await pagina(usuario)).mouse.move(Number(x), Number(y))
    },
    async rueda(usuario, x, y, dx, dy) {
      const p = await pagina(usuario)
      await p.mouse.move(Number(x), Number(y))
      await p.mouse.wheel(entre(dx, -5000, 5000, 0), entre(dy, -5000, 5000, 0))
    },
    async teclear(usuario, texto) {
      // Hasta 200 caracteres: tecla por tecla (los sitios ven cada tecla). Mucho (pegar): de una vez.
      const t = String(texto).slice(0, 5000)
      const p = await pagina(usuario)
      if (t.length <= 200) await p.keyboard.type(t)
      else await p.keyboard.insertText(t)
    },
    async teclaManual(usuario, tecla) {
      // Solo nombres de tecla de Playwright («Enter», «ArrowLeft», «ControlOrMeta+a»…), nunca texto libre.
      tecla = String(tecla)
      if (!/^([A-Za-z]+\+){0,3}([A-Za-z0-9]+|[^\sA-Za-z0-9])$/.test(tecla) || tecla.length > 40) throw new Error('Tecla no válida')
      await (await pagina(usuario)).keyboard.press(tecla)
    },
    async atras(usuario) {
      await (await pagina(usuario)).goBack({ waitUntil: 'commit', timeout: 15000 }).catch(() => {})
    },
    async adelante(usuario) {
      await (await pagina(usuario)).goForward({ waitUntil: 'commit', timeout: 15000 }).catch(() => {})
    },
    async recargar(usuario) {
      await (await pagina(usuario)).reload({ waitUntil: 'commit', timeout: 15000 }).catch(() => {})
    },
    // El panel avisa de su tamaño para que la página llene el espacio (sin ventana real).
    async tamano(usuario, ancho, alto) {
      const t = { width: entre(ancho, 360, 2560, 1280), height: entre(alto, 300, 1600, 800) }
      ultimoTamano.set(usuario.id, t)
      const n = abiertos.get(usuario.id)
      if (n && !n.visible) for (const pg of n.contexto.pages()) await pg.setViewportSize(t).catch(() => {})
      for (const f of refrescos.get(usuario.id) || []) f()
      return t
    },
    async pestana(usuario, indice) {
      await pagina(usuario)
      const n = abiertos.get(usuario.id)
      const pg = n.contexto.pages()[Number(indice)]
      if (!pg) throw new Error('Esa pestaña ya no existe')
      n.pagina = pg
      await pg.bringToFront().catch(() => {})
    },
    async nuevaPestana(usuario) {
      await pagina(usuario)
      const n = abiertos.get(usuario.id)
      n.pagina = await n.contexto.newPage()
    },
    async cerrarPestana(usuario, indice) {
      await pagina(usuario)
      const n = abiertos.get(usuario.id)
      const paginas = n.contexto.pages()
      const pg = paginas[Number(indice)]
      if (!pg) return
      if (paginas.length === 1) return pg.goto('about:blank').catch(() => {}) // siempre queda una
      await pg.close().catch(() => {})
      if (n.pagina === pg || n.pagina.isClosed()) n.pagina = n.contexto.pages().at(-1)
    },
    // Abre el MISMO perfil en una ventana real de Edge/Chrome (o la vuelve a esconder). Solo tiene sentido si el
    // servidor corre en la computadora de la persona: la ventana aparece en la pantalla del servidor.
    async ventana(usuario, visible) {
      if (!sinVentana) return { ventana: true }
      if (visible) conVentana.add(usuario.id)
      else conVentana.delete(usuario.id)
      const n = abiertos.get(usuario.id)
      const url = n && !n.pagina.isClosed() ? n.pagina.url() : ''
      if (n) {
        abiertos.delete(usuario.id)
        await n.contexto.close().catch(() => {})
      }
      const p = await pagina(usuario)
      if (/^https?:/.test(url)) await p.goto(url, { waitUntil: 'commit', timeout: 20000 }).catch(() => {})
      return { ventana: !!visible }
    },
    async cerrarTodo() {
      clearInterval(reloj)
      for (const n of abiertos.values()) await n.contexto.close().catch(() => {})
      abiertos.clear()
    },
  }
}
