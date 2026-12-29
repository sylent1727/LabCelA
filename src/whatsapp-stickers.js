// Los stickers recientes y favoritos de la cuenta (1.54), sacados del panel de WhatsApp Web tal cual (los animados se mueven).
// Para mandar uno se toca ESE en el panel: se reconoce por la huella de sus bytes, porque su dirección cambia cada vez.
import { ESQUELETO } from './whatsapp-pagina.js'

const PANEL = '#expressions-panel-container, [data-labcel-panel]'
const iconos = (p, donde) => p.locator(donde).locator('[data-icon], [aria-label], [role="tab"]').evaluateAll((x) => x.map((i) => i.getAttribute('data-icon') || i.getAttribute('aria-label') || i.id)).catch(() => [])
const falla = (texto, pistas, forma = '') => Object.assign(new Error(texto), { pistas: [...(forma ? [forma] : []), ...new Set(pistas.filter(Boolean).map((x) => String(x).slice(0, 40)))].slice(0, 40) })

// En la página: los stickers que se ven, con la huella de sus bytes. pedir = de cuáles se quieren los bytes; tocar = cuál marcar.
const mirar = (p, { conDatos = false, marcar = '' } = {}) =>
  p.evaluate(
    async ({ conDatos, marcar }) => {
      for (const x of document.querySelectorAll('[data-labcel-sticker]')) x.removeAttribute('data-labcel-sticker')
      const panel = document.querySelector('#expressions-panel-container')
      const fuera = (x) => !x.closest('#main [role="row"], #pane-side, header')
      // «Ver 7 stickers de…» son paquetes, no un sticker. WhatsApp ya no siempre los da como blob (1.54.1).
      const suyo = (i) => i.closest('[aria-label^="Enviar sticker" i], [aria-label^="Send sticker" i]')
      const paquete = (i) => i.closest('[aria-label^="Ver " i], [aria-label^="View " i]')
      const cabe = (i) => i.clientWidth >= 40 && i.clientWidth <= 220
      const imgs = [...(panel || document).querySelectorAll('img, canvas')].filter((i) => (panel || fuera(i)) && !paquete(i) && (suyo(i) || (cabe(i) && !/^data:image\/gif/.test(i.src || '')))).slice(0, 60)
      const bytes = async (i) => {
        const b = i.src && (await fetch(i.src).then((x) => (x.ok ? x.blob() : null)).catch(() => null))
        if (b?.size) return b
        try {
          const c = i.nodeName === 'CANVAS' ? i : Object.assign(document.createElement('canvas'), { width: i.naturalWidth, height: i.naturalHeight })
          if (c !== i) c.getContext('2d').drawImage(i, 0, 0)
          return await new Promise((ok) => c.toBlob(ok, 'image/webp'))
        } catch {
          return null
        }
      }
      window.__labcelHuellas ||= new Map()
      const r = []
      for (const i of imgs) {
        let h = i.src && window.__labcelHuellas.get(i.src)
        let b = null
        if (!h || conDatos) {
          b = await bytes(i)
          if (!b?.size || b.size > 1.5e6) continue
          const u = new Uint8Array(await b.arrayBuffer())
          let n = 2166136261
          for (const x of u) n = Math.imul(n ^ x, 16777619) >>> 0
          h = `${n.toString(36)}-${u.length}`
          if (i.src) window.__labcelHuellas.set(i.src, h)
        }
        if (h === marcar) return (i.closest('button, [role="button"]') || i).setAttribute('data-labcel-sticker', '1'), [{ huella: h }]
        if (marcar || r.some((x) => x.huella === h)) continue
        const datos = conDatos && (await new Promise((ok) => Object.assign(new FileReader(), { onload: (e) => ok(String(e.target.result).split(',')[1]), onerror: () => ok('') }).readAsDataURL(b)))
        r.push({ huella: h, ...(datos && { datos }) })
      }
      return r
    },
    { conDatos, marcar },
  )

const CON_NOMBRE = '#main footer [aria-label="Stickers" i], #main footer [aria-label="Sticker" i]'
const boton = (p, sel = CON_NOMBRE) => p.locator(sel).filter({ visible: true }).first()
const botonViejo = (p) => p.locator('#main footer').locator('[data-icon*="expressions"], [data-icon*="sticker"], [data-icon*="smiley"], [aria-label*="sticker" i], [aria-label*="emoji" i]').filter({ visible: true }).first()

// El de «Stickers» si lo hay; si no, el de siempre (emojis, GIF y stickers juntos).
const elBoton = async (p) => ((await boton(p).count()) ? boton(p) : botonViejo(p))

async function abrirPanel(p) {
  const abierto = () => p.locator(PANEL).filter({ visible: true }).count()
  if (!(await abierto())) {
    const b = await elBoton(p)
    if (!(await b.count())) throw falla('No encontré el botón de stickers en WhatsApp.', await iconos(p, '#main footer'))
    await b.click({ timeout: 3000 })
    await p.waitForTimeout(300)
  }
  for (let i = 0; i < 30; i++) {
    const lengueta = p.locator('[role="tab"][aria-label*="sticker" i], [role="tab"]:has([data-icon*="sticker"]), button[aria-label*="sticker" i], [id*="sticker" i][role="tab"], [role="tablist"] [data-icon*="sticker"]').and(p.locator(':not(#main footer *)')).filter({ visible: true }).first()
    if (i === 0 || i === 10) await lengueta.click({ timeout: 1500 }).catch(() => {})
    if ((await mirar(p)).length) return
    await p.waitForTimeout(200)
  }
  // Cómo se ve por dentro uno que sí dice ser sticker, para saber qué cambió.
  const uno = await p.evaluate(`(${ESQUELETO})(document.querySelector('[aria-label^="Enviar sticker" i], [aria-label^="Send sticker" i]') || document.querySelector('#expressions-panel-container'))`).catch(() => '')
  const pistas = [...(await iconos(p, PANEL)), ...(await iconos(p, '#main footer'))]
  await cerrarPanel(p)
  throw falla('WhatsApp no enseñó stickers. Si la cuenta no tiene recientes ni favoritos, manda uno desde el teléfono primero.', pistas, uno)
}
// Con el mismo botón: Escape podría cerrar el chat.
async function cerrarPanel(p) {
  if (await p.locator(PANEL).filter({ visible: true }).count()) await (await elBoton(p)).click({ timeout: 2000 }).catch(() => {})
}

export async function leerStickers(p) {
  await abrirPanel(p)
  await p.waitForTimeout(400) // los que todavía iban cargando
  try {
    return await mirar(p, { conDatos: true })
  } finally {
    await cerrarPanel(p)
  }
}

const mios = (p) => p.evaluate(() => [...document.querySelectorAll('#main [data-id]')].map((x) => x.getAttribute('data-id')).slice(-3).join())
export async function mandarSticker(p, huella) {
  await abrirPanel(p)
  let esta = false
  for (let i = 0; i < 12 && !esta; i++) {
    esta = (await mirar(p, { marcar: huella })).length > 0
    if (!esta) await p.waitForTimeout(200)
  }
  if (!esta) {
    await cerrarPanel(p)
    throw new Error('Ese sticker ya no está entre los recientes de WhatsApp. Vuelve a abrir los stickers.')
  }
  const antes = await mios(p)
  await p.locator('[data-labcel-sticker]').first().click({ timeout: 3000 })
  let salio = false
  for (let i = 0; i < 50 && !salio; i++) {
    await p.waitForTimeout(100)
    salio = (await mios(p)) !== antes
  }
  await cerrarPanel(p)
  if (!salio) throw new Error('WhatsApp no confirmó el sticker. Revisa el chat antes de mandarlo otra vez.')
}
