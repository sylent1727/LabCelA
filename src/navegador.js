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

const abiertos = new Map() // usuarioId -> { contexto, pagina, usado }

export function crearGestorNavegador({ carpetaDatos, canal = 'msedge', rutaEjecutable, sinVentana = true, cerrarTrasMin = 30 }) {
  const perfiles = carpetaPerfiles(carpetaDatos)
  async function pagina(usuario) {
    let n = abiertos.get(usuario.id)
    if (!n) {
      const pw = await cargarPlaywright()
      if (!pw) throw new Error('Falta playwright-core (npm install playwright-core).')
      const dir = path.join(perfiles, usuario.usuario)
      fs.mkdirSync(dir, { recursive: true })
      // Usa el navegador que ya tiene la computadora: primero el configurado, luego Edge y luego Chrome.
      const opciones = { headless: sinVentana, viewport: { width: 1280, height: 800 }, locale: 'es-MX' }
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
      n = { contexto, pagina: p, usado: Date.now(), mantener: !!usuario.mantenerAbierto }
      abiertos.set(usuario.id, n)
      contexto.on('page', (nueva) => {
        n.pagina = nueva // si se abre una pestaña nueva, la IA sigue en ella
        normal(nueva)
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
    async captura(usuario) {
      return (await pagina(usuario)).screenshot({ type: 'jpeg', quality: 60 })
    },
    async clicXY(usuario, x, y) {
      await (await pagina(usuario)).mouse.click(Number(x), Number(y))
    },
    async teclear(usuario, texto) {
      await (await pagina(usuario)).keyboard.type(String(texto))
    },
    async teclaManual(usuario, tecla) {
      await (await pagina(usuario)).keyboard.press(String(tecla))
    },
    async cerrarTodo() {
      clearInterval(reloj)
      for (const n of abiertos.values()) await n.contexto.close().catch(() => {})
      abiertos.clear()
    },
  }
}
