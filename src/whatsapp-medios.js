// Fotos, stickers, videos, audios y archivos de WhatsApp (1.53.2). Se piden de uno en uno a la página de WhatsApp Web y se
// guardan unos días en `<datos>/whatsapp-medios/<sesión>/`, para no volver a bajarlos ni ocupar la página del puesto.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { ESQUELETO, VIGIA } from './whatsapp-pagina.js'

const DIAS = 2
const MAX_TOTAL = 1024 ** 3 // 1 GB entre todos: se van los más viejos
const MAX_ARCHIVO = 300 * 1024 ** 2
const RX_CLAVE = /^[a-f0-9]{32}$/

// El tipo sale de los bytes, nunca del nombre: solo esto se enseña dentro de la app; lo demás únicamente se descarga.
export function tipoDeBytes(b) {
  const t = (i, n) => b.subarray(i, i + n).toString('latin1')
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (t(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png'
  if (t(0, 4) === 'GIF8') return 'image/gif'
  if (t(0, 4) === 'RIFF' && t(8, 4) === 'WEBP') return 'image/webp'
  if (t(4, 4) === 'ftyp') return /^M4A/.test(t(8, 4)) ? 'audio/mp4' : 'video/mp4'
  if (t(0, 4) === '\x1aE\xdf\xa3') return 'video/webm'
  if (t(0, 4) === 'OggS') return 'audio/ogg'
  if (t(0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe6) === 0xe2)) return 'audio/mpeg'
  if (t(0, 5) === '%PDF-') return 'application/pdf'
  return 'application/octet-stream'
}
const EXTENSION = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/webm': 'webm', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'application/pdf': 'pdf' }
export const nombreLimpio = (n) => String(n || '').replace(/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(-120)

// Guarda una descarga; si no termina en minuto y medio se deja de esperar (antes se quedaba «Cargando…» para siempre).
export const guardarDescarga = (d, f, ms = 90000) => conTope(d.saveAs(f), ms, TARDO)

export function crearAlmacenMedios(raiz) {
  const carpeta = (id) => path.join(raiz, String(id).replace(/[^\w-]/g, '_'))
  const claveDe = (id, chat, mensaje) => crypto.createHash('sha256').update(`${id}\n${chat}\n${mensaje}`).digest('hex').slice(0, 32)
  const leer = (id, clave) => {
    if (!RX_CLAVE.test(clave)) return null
    const archivo = path.join(carpeta(id), clave)
    try {
      const d = JSON.parse(fs.readFileSync(`${archivo}.json`, 'utf8'))
      return fs.existsSync(archivo) ? { ...d, clave, archivo } : null
    } catch {
      return null
    }
  }
  function limpiar(ahora = Date.now()) {
    const todos = []
    for (const c of fs.existsSync(raiz) ? fs.readdirSync(raiz) : [])
      for (const n of fs.readdirSync(path.join(raiz, c))) {
        const f = path.join(raiz, c, n)
        const s = fs.statSync(f, { throwIfNoEntry: false })
        if (s && !n.endsWith('.json')) todos.push({ f, tam: s.size, cuando: s.mtimeMs })
      }
    let suma = 0
    for (const x of todos.sort((a, b) => b.cuando - a.cuando)) {
      suma += x.tam
      if (suma <= MAX_TOTAL && ahora - x.cuando < DIAS * 86400e3) continue
      fs.rmSync(x.f, { force: true })
      fs.rmSync(`${x.f}.json`, { force: true })
    }
  }
  return {
    claveDe,
    leer,
    limpiar,
    // escribir(ruta) deja el archivo ahí. Se guarda completo o no se guarda.
    async guardar(id, clave, nombre, escribir) {
      const destino = path.join(carpeta(id), clave)
      fs.mkdirSync(carpeta(id), { recursive: true })
      const parcial = `${destino}.parcial`
      try {
        await escribir(parcial)
        const tam = fs.statSync(parcial).size
        if (!tam) throw new Error('WhatsApp lo entregó vacío; inténtalo otra vez.')
        if (tam > MAX_ARCHIVO) throw new Error('Pesa más de 300 MB: ábrelo en el teléfono.')
        const inicio = Buffer.alloc(16)
        const f = fs.openSync(parcial, 'r')
        fs.readSync(f, inicio, 0, 16, 0)
        fs.closeSync(f)
        const tipo = tipoDeBytes(inicio)
        fs.writeFileSync(`${destino}.json`, JSON.stringify({ nombre: nombreLimpio(nombre) || `whatsapp-${clave.slice(0, 6)}.${EXTENSION[tipo] || 'bin'}`, tipo, tam }))
        fs.renameSync(parcial, destino)
      } finally {
        fs.rmSync(parcial, { force: true })
      }
      limpiar()
      return leer(id, clave)
    },
    borrar: (id) => fs.rmSync(carpeta(id), { recursive: true, force: true }),
  }
}

// Lo que WhatsApp abre encima (menús, visor, avisos). La barra de reacciones de un mensaje también dice ser menú, pero sale solo
// con pasar el ratón: con ella a la vista, Escape cierra el CHAT (1.56). Igual el letrero del mensaje fijado, que está siempre (1.56.2).
export const ENCIMA = ['[role="dialog"]', '[role="application"]', '[role="menu"]', '[data-animate-media-viewer]'].map((s) => `${s}:not(#main [role="row"] *):not(:has([data-testid="conversation-subheader"]))`).join(', ')
const conTope = (promesa, ms, texto) => {
  let t
  return Promise.race([promesa, new Promise((_, mal) => (t = setTimeout(() => mal(new Error(texto)), ms)))]).finally(() => clearTimeout(t))
}
export const TARDO = 'WhatsApp no terminó de entregar el archivo. Tócalo otra vez en un momento.'
// Un archivo que la página ya tiene, con la misma forma que una descarga de Playwright.
const PEDAZO = 3 * 1024 * 1024
const deLaPagina = (p, x) => ({
  suggestedFilename: () => x.nombre,
  delete: async () => {},
  async saveAs(ruta) {
    const f = await fs.promises.open(ruta, 'w')
    try {
      for (let desde = 0; desde < x.tam; desde += PEDAZO) {
        const b = await p.evaluate(async ([n, a, z]) => {
          const b = window.__labcelBaja?.l.find((y) => y.n === n)?.blob
          return b ? new Promise((ok) => Object.assign(new FileReader(), { onload: (e) => ok(String(e.target.result).split(',')[1] || ''), onerror: () => ok('') }).readAsDataURL(b.slice(a, z))) : ''
        }, [x.n, desde, desde + PEDAZO])
        if (!b) throw new Error(TARDO)
        await f.write(Buffer.from(b, 'base64'))
      }
    } finally {
      await f.close()
    }
  },
})

const RX_BAJAR = /^\s*(descargar|download|guardar como|save as)(…|\.\.\.)?\s*$/i
const FILA = '[data-labcel-medio]'
// Lo que abre el menú de un mensaje al pasar el ratón: la flechita, o los tres puntos de la barra de reacciones (1.55).
export const ABRE_MENU = '[data-icon*="chevron"], [data-icon*="down-context"], [aria-label*="menú" i], [aria-label*="context menu" i], [role="menu"] button[aria-label^="Abrir" i], [role="menu"] button[aria-label^="Open" i], [role="menu"] button[aria-label^="Más" i], [role="menu"] button[aria-label^="More" i]'

// Marca el mensaje para trabajar solo con él. false = WhatsApp no lo tiene cargado (está más arriba).
export const marcarMensaje = (p, id) =>
  p.evaluate((id) => {
    for (const x of document.querySelectorAll('[data-labcel-medio]')) x.removeAttribute('data-labcel-medio')
    const n = [...document.querySelectorAll('#main [data-id]')].find((x) => x.getAttribute('data-id') === id)
    if (!n) return false
    const f = n.closest('[role="row"]') || n
    f.setAttribute('data-labcel-medio', '1')
    window.__labcelMarcado = id
    for (const x of document.querySelectorAll('[data-labcel-mini]')) x.removeAttribute('data-labcel-mini')
    const cita = f.querySelector('.quoted-mention')?.closest('[role="button"], button')
    const mini = [...f.querySelectorAll('img, video')].find((x) => x.clientWidth >= 60 && !cita?.contains(x)) || window.__labcel?.fondo(f, (e) => cita?.contains(e))?.e
    mini?.setAttribute('data-labcel-mini', '1')
    f.scrollIntoView({ block: 'center' })
    return true
  }, id)

// Si llegó otro mensaje y WhatsApp volvió a dibujar la plática, la marca se pierde: se le pone otra vez al mismo (1.59).
export async function volverAMarcar(p) {
  const id = await p.evaluate(() => (document.querySelector('[data-labcel-medio]') ? '' : window.__labcelMarcado || ''))
  if (id) await marcarMensaje(p, id)
}

// Foto o sticker del mensaje marcado, ya en buena calidad: antes de bajarla, WhatsApp enseña una miniatura borrosa (data:).
// Se mira por ratitos: si ceder() dice que alguien más espera, regresa 'cede' y se pide otra vez luego.
export async function traerImagen(p, esperaMs = 15000, ceder = () => false) {
  const fin = Date.now() + esperaMs
  while (Date.now() < fin) {
    const r = await p.evaluate(async (sel) => {
      const f = document.querySelector(sel)
      if (!f) return { nada: true }
      const bajar = f.querySelector('[data-icon*="download"], [aria-label^="Descargar" i], [aria-label^="Download" i]')
      if (bajar && !f.hasAttribute('data-labcel-pedida')) {
        f.setAttribute('data-labcel-pedida', '1')
        ;(bajar.closest('button, [role="button"]') || bajar).click()
      }
      const img = [...f.querySelectorAll('img')].filter((i) => i.src.startsWith('blob:') && i.naturalWidth >= 60).sort((x, y) => y.naturalWidth - x.naturalWidth)[0]
      if (!img || (bajar && img.naturalWidth < 300)) return null
      const datos = await fetch(img.src).then((x) => x.blob()).catch(() => null)
      if (!datos?.size) return null
      return new Promise((ok) => {
        const l = new FileReader()
        l.onload = () => ok({ datos: String(l.result).split(',')[1] })
        l.onerror = () => ok(null)
        l.readAsDataURL(datos)
      })
    }, FILA)
    if (r?.nada) return null
    if (r) return r.datos
    if (ceder()) return 'cede'
    await p.waitForTimeout(200)
  }
  return null
}

// La foto número n (desde 1) de un álbum (1.59): de su cuadrito si ya está buena; si no, del visor, pasando con la flecha.
// Un video del álbum no se baja aquí: queda marcado él solo y regresa 'video'.
export async function traerDeAlbum(p, n, tipo, esperaMs = 15000) {
  const r = await p.evaluate(async ({ sel, n, tipo }) => {
    const f = document.querySelector(sel)
    const cita = f?.querySelector('.quoted-mention')?.closest('[role="button"], button')
    const a = f && window.__labcel?.album(f, (e) => !!cita?.contains(e))
    if (!a) return null
    for (const x of document.querySelectorAll('[data-labcel-tesela]')) x.removeAttribute('data-labcel-tesela')
    const t = a.teselas[Math.min(n, a.teselas.length) - 1]
    t.boton.setAttribute('data-labcel-tesela', '')
    if (n > a.teselas.length) return { saltos: n - a.teselas.length }
    if (tipo === 'video') {
      f.removeAttribute('data-labcel-medio')
      t.boton.setAttribute('data-labcel-medio', '1')
      return { video: true }
    }
    if (!t.src.startsWith('blob:') || (t.e.naturalWidth || 0) < 500) return { saltos: 0 }
    const b = await fetch(t.src).then((x) => x.blob()).catch(() => null)
    if (!b?.size) return { saltos: 0 }
    return new Promise((ok) => Object.assign(new FileReader(), { onload: (e) => ok({ datos: String(e.target.result).split(',')[1] }), onerror: () => ok({ saltos: 0 }) }).readAsDataURL(b))
  }, { sel: FILA, n, tipo })
  if (!r) return null
  if (r.video) return 'video'
  if (r.datos) return r.datos
  const grande = () => p.evaluate(() => {
    const l = [...document.querySelectorAll('img')].filter((i) => /^(blob|data):/.test(i.src) && !i.closest('#main [role="row"], #pane-side, header, footer') && i.clientWidth * i.clientHeight > 30000)
    const i = l.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight || b.naturalWidth - a.naturalWidth)[0]
    return i ? { src: i.src, ancho: i.naturalWidth } : null
  })
  const fin = Date.now() + esperaMs
  const esperar = async (bien, ms) => {
    const hasta = Math.min(fin, Date.now() + ms)
    for (;;) {
      const g = await grande()
      if (g && bien(g)) return g
      if (Date.now() > hasta) return null
      await p.waitForTimeout(100)
    }
  }
  await p.locator('[data-labcel-tesela]').first().click({ timeout: 4000, force: true })
  let g = await esperar(() => true, 6000)
  for (let i = 0; g && i < r.saltos; i++) {
    const antes = g.src
    await p.waitForTimeout(150)
    await p.keyboard.press('ArrowRight')
    g = await esperar((x) => x.src !== antes, 5000)
  }
  if (!g) return null
  g = (await esperar((x) => x.src.startsWith('blob:') && x.ancho >= 300, esperaMs)) || g
  return p.evaluate(async (src) => {
    const b = await fetch(src).then((x) => x.blob()).catch(() => null)
    return b?.size ? new Promise((ok) => Object.assign(new FileReader(), { onload: (e) => ok(String(e.target.result).split(',')[1]), onerror: () => ok(null) }).readAsDataURL(b)) : null
  }, g.src)
}

const soloLetras = (t) => String(t || '').normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()

// Por dónde bajó el último de cada tipo (1.56.1): se empieza por ahí, sin esperar otra vez a lo que WhatsApp no contesta.
// En el de verdad un archivo sale por el menú en 1.5–2.5 s; con el clic, en más del doble o nunca (medido el 30 de diciembre).
const gano = new Map([['archivo', 'menu']])

// Video, audio o archivo del mensaje marcado (1.53.2; 1.54.1): prueba, en orden, el botón del archivo, los botones que salgan
// después («Descargar», «Guardar como»), el menú del mensaje y el visor. Regresa { descarga: promesa de la descarga }: si
// ceder() dice que alguien más espera y WhatsApp ya la está bajando, no se queda ocupando la página.
// Si no se puede, el error lleva `pistas` (la forma de lo que se vio, nada de lo que dice la plática).
export async function traerArchivo(p, tipo, { esperaMs = 45000, ceder = () => false, volver = async () => {} } = {}) {
  const fila = p.locator(FILA).first()
  const pistas = []
  const limite = Date.now() + 30000 // lo que se queda ocupando la página, con todo y los intentos
  await p.evaluate(VIGIA)
  const desde = await p.evaluate(() => window.__labcelBaja.n)
  const visible = (l, ms) => l.waitFor({ state: 'visible', timeout: ms }).then(() => true, () => false)
  const nombre = tipo === 'archivo' ? await fila.evaluate((f) => {
    const t = f.querySelector('[title^="Descargar" i], [title^="Download" i]')?.getAttribute('title') || [...f.querySelectorAll('span, div')].map((x) => (x.childElementCount ? '' : x.textContent.trim())).find((x) => /\.\w{2,5}$/.test(x)) || ''
    return t.replace(/^(descargar|download)\s*/i, '').replace(/^["«“]|["»”]$/g, '')
  }, undefined, { timeout: 3000 }).catch(() => '') : ''
  const esEsta = (d) => !nombre || soloLetras(d.suggestedFilename()) === soloLetras(nombre)

  // Puede bajar desde esta página o desde una que WhatsApp abra solo para eso.
  let buena = null
  const notas = [] // lo que pasó en este intento, para medir
  let otra = null
  let avisar = () => {}
  const alBajar = (d) => (esEsta(d) ? ((buena ||= d), avisar(d)) : (otra ||= d))
  const alAbrir = (pg) => pg.on('download', alBajar)
  p.on('download', alBajar)
  p.context().on('page', alAbrir)
  const soltar = () => (p.off('download', alBajar), p.context().off('page', alAbrir))
  // Lo que la página entregó y el navegador no avisó (se le da un momento para que avise).
  const deVigia = async () => {
    const l = await p.evaluate((desde) => (window.__labcelBaja?.l || []).filter((x) => x.n > desde && x.blob && Date.now() - x.cuando > 400).map(({ n, nombre, blob }) => ({ n, nombre, tam: blob.size })), desde).catch(() => [])
    const x = l.find((y) => esEsta({ suggestedFilename: () => y.nombre })) || (nombre ? null : l[0])
    if (x) notas.push('de la página')
    return x ? deLaPagina(p, x) : null
  }
  const esperar = async (ms) => {
    for (const fin = Date.now() + ms; Date.now() < fin && !buena; ) {
      await p.waitForTimeout(150)
      if (!buena) buena = await deVigia()
    }
    return buena || otra
  }
  const cerrarEmergente = async () => {
    if (await p.locator(ENCIMA).filter({ visible: true }).count()) await p.keyboard.press('Escape') // sin nada abierto, Escape cierra el chat
  }
  // Un «Descargar» fuera de la plática: del visor, de un aviso o de un menú.
  const afuera = p.locator('[data-icon*="download"], [aria-label="Descargar" i], [aria-label="Download" i], [title="Descargar" i], [title="Download" i]').or(p.getByText(RX_BAJAR)).filter({ visible: true }).and(p.locator(':not(#main [role="row"] *):not(#pane-side *):not(#side *)')).last()
  const forma = async () => {
    pistas.push(await fila.evaluate(ESQUELETO, undefined, { timeout: 1000 }).catch(() => ''))
    for (const d of await p.locator(ENCIMA).filter({ visible: true }).all()) pistas.push('abierto: ' + (await d.evaluate(ESQUELETO, undefined, { timeout: 1000 }).catch(() => '')).slice(0, 400))
  }
  const intentar = async (ms) => {
    if (await esperar(ms)) return true
    if (await afuera.count()) {
      await afuera.click({ timeout: 3000 }).catch(() => {})
      if (await esperar(ms)) return true
    }
    return false
  }
  const pasos = []
  const paso = (via, hacer) => pasos.push({ via, hacer })
  if (tipo === 'archivo')
    paso('clic', async () => {
      const boton = fila.locator('[title^="Descargar" i], [title^="Download" i], [aria-label^="Descargar" i], [aria-label^="Download" i], [data-icon*="download"]').first()
      const ficha = fila.locator('button, [role="button"]').filter({ hasText: /\.\w{2,5}\b|\d\s?[km]?b\b/i }).last()
      const cual = (await boton.count()) ? boton : ficha
      if (!(await cual.count())) return false
      // La barra de reacciones puede quedar encima y tapar el clic: entonces se le da directo.
      await cual.click({ timeout: 800 }).catch(() => (notas.push('tapado'), cual.evaluate((e) => e.click(), undefined, { timeout: 1000 }))).catch(() => {})
      return intentar(2500) // si tarda más, sigue contando aunque ya se esté probando por el menú
    })
  const menu = (abrir) => async () => {
    await abrir().catch(() => {})
    const opcion = p.getByText(RX_BAJAR).filter({ visible: true }).last()
    if (!(await visible(opcion, 1500))) return pistas.push(`menu sin descargar: ${await p.locator(ENCIMA).filter({ visible: true }).count()}`), false
    await opcion.click({ timeout: 3000 }).catch(() => {})
    return intentar(tipo === 'video' ? 25000 : 6000) // ya se pidió: un video primero llega del teléfono
  }
  let sobre = fila
  for (const s of ['[data-labcel-mini]', '[data-testid="document-thumb"], [data-testid="video-content"]', 'img, video', '[data-icon*="audio"], [data-icon*="ptt"], [data-icon*="document"], [data-icon*="video"], [data-icon*="play"]', 'button, [role="button"]', '[data-pre-plain-text], .message-in, .message-out']) {
    const l = fila.locator(s).first()
    if (await l.count()) {
      sobre = l
      break
    }
  }
  paso('menu', menu(async () => {
    await sobre.hover({ timeout: 3000, force: true })
    const flecha = fila.locator(ABRE_MENU).last()
    if (await visible(flecha, 1200)) await flecha.click({ timeout: 3000 })
  }))
  paso('derecho', menu(() => sobre.click({ button: 'right', timeout: 3000, force: true })))
  if (tipo === 'video')
    paso('visor', async () => {
      await sobre.click({ timeout: 3000, force: true }).catch(() => {}) // el visor: ahí el botón siempre está a la vista
      return (await visible(afuera, 3000)) && intentar(6000)
    })

  const noLlego = () => Object.assign(new Error('WhatsApp no entregó el archivo. Si es viejo, puede que ya no esté en el teléfono.'), { pistas: [...new Set(pistas.filter(Boolean))].slice(0, 8) })
  pasos.sort((a, b) => (b.via === gano.get(tipo)) - (a.via === gano.get(tipo)))
  const como = [] // cuánto tardó cada intento
  let queda = false // la descarga sigue mientras se atiende otra cosa
  try {
    for (const { via, hacer } of pasos) {
      const t0 = Date.now()
      const salio = await hacer()
      como.push([via, Date.now() - t0, ...notas.splice(0)].join(' '))
      if (salio) {
        gano.set(tipo, via)
        return { descarga: Promise.resolve(buena || otra), como: como.join(', ') }
      }
      await forma()
      await cerrarEmergente().catch(() => {})
      // WhatsApp volvió a dibujar el mensaje y se perdió la marca (pasa con los viejos): se busca otra vez.
      if (!(await fila.count())) {
        pistas.push(`se perdió el mensaje tras ${via}`)
        await volver().catch(() => {})
      }
      if (Date.now() > limite || !(await fila.count())) break // sin el mensaje a la vista no hay a qué darle
    }
    // Los archivos grandes tardan: WhatsApp primero los trae del teléfono y al final los entrega.
    // Se esperan sin ocupar la página (1.56): los demás siguen usando ese WhatsApp.
    if (!nombre || !ceder()) if (await esperar(nombre ? 2000 : 5000)) return { descarga: Promise.resolve(buena || otra) }
    if (nombre) {
      queda = true
      let vuelta
      return {
        descarga: conTope(new Promise((ok) => {
          avisar = ok
          vuelta = setInterval(() => deVigia().then((x) => x && ok(x)), 1000)
        }), Math.max(3000, esperaMs - 20000), '').catch(() => {
          throw noLlego()
        }).finally(() => (clearInterval(vuelta), soltar())),
      }
    }
  } finally {
    if (!queda) soltar()
  }
  throw noLlego()
}
