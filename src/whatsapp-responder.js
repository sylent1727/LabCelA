// Responder y reaccionar a UN mensaje de WhatsApp Web (1.54). El mensaje ya viene marcado por `marcarMensaje`; aquí nada se da
// por hecho: si WhatsApp no enseña la cita abajo no se escribe nada, y una reacción cuenta solo si se ve puesta.
import { ABRE_MENU, ENCIMA, volverAMarcar } from './whatsapp-medios.js'

export const FILA = '[data-labcel-medio]'
const CITA_ABAJO = '#main footer .quoted-mention, #main footer [aria-label*="mensaje citado" i], #main footer [aria-label*="quoted message" i]'
export const REACCIONES = ['👍', '❤️', '😂', '😮', '😢', '🙏'] // las que WhatsApp ofrece de un toque

const visible = (l, ms) => l.waitFor({ state: 'visible', timeout: ms }).then(() => true, () => false)
const menuAbierto = (p) => p.locator(ENCIMA).filter({ visible: true }).count()
const iconos = (l) => l.locator('[data-icon]').evaluateAll((x) => x.map((i) => i.getAttribute('data-icon'))).catch(() => [])
export const falla = (texto, pistas) => Object.assign(new Error(texto), { pistas: [...new Set(pistas)].slice(0, 40) })

// El globo del mensaje (no toda la fila: en una fila ancha el ratón caería fuera de él).
async function globo(fila) {
  for (const s of ['[data-pre-plain-text]', '[data-testid="msg-container"]', '.message-in, .message-out', 'img, video, [data-icon]']) {
    const l = fila.locator(s).first()
    if (await l.count()) return l
  }
  return fila
}

// Abre el menú del mensaje marcado y toca la opción. false = no la encontró (y el menú queda cerrado).
export async function delMenu(p, fila, rx, pistas) {
  await volverAMarcar(p)
  let sobre = await globo(fila)
  const opcion = p.locator('[role="application"], [role="menu"]').getByText(rx).filter({ visible: true }).last()
  for (const abrir of [
    async () => {
      await sobre.hover({ timeout: 3000, force: true })
      const flecha = fila.locator(ABRE_MENU).last()
      if (await visible(flecha, 1000)) await flecha.click({ timeout: 3000 })
    },
    () => sobre.click({ button: 'right', timeout: 3000, force: true }),
    // Un grupo de fotos es más angosto que su renglón (1.59): encima de la primera.
    async () => {
      await fila.locator('img').first().hover({ timeout: 2000, force: true })
      const flecha = fila.locator(ABRE_MENU).last()
      if (await visible(flecha, 1000)) await flecha.click({ timeout: 3000 })
    },
  ]) {
    await volverAMarcar(p)
    sobre = await globo(fila)
    await abrir().catch(() => {})
    if (await visible(opcion, 1200)) return opcion.click({ timeout: 3000 }).then(() => true, () => false)
    if (await menuAbierto(p)) {
      pistas.push(...(await p.locator('[role="application"] li, [role="menu"] [role="menuitem"]').allInnerTexts().catch(() => [])).map((t) => t.trim().slice(0, 25)))
      await p.keyboard.press('Escape') // solo con un menú abierto: sin él, Escape cierra el chat
    }
  }
  return false
}

const altoAbajo = (p) => p.evaluate(() => document.querySelector('#main footer')?.getBoundingClientRect().height || 0)
export const hayCita = async (p) => (await p.locator(CITA_ABAJO).filter({ visible: true }).count()) > 0

// Una respuesta a medias (de esta u otra vez) se quita: si no, el siguiente mensaje saldría contestándole a otro.
export async function quitarCita(p) {
  if (!(await hayCita(p))) return
  await p.locator('#main footer').locator('[aria-label*="cancel" i], [data-icon="x"], [data-icon^="x-"], [data-icon*="close"]').filter({ visible: true }).first().click({ timeout: 2000 }).catch(() => {})
  await p.waitForTimeout(150)
  if (await hayCita(p)) throw new Error('WhatsApp tiene una respuesta a medias en ese chat. Ciérrala en «Ver la página completa» y vuelve a mandarlo.')
}

// Deja la cita puesta abajo, lista para escribir.
export async function citar(p) {
  await quitarCita(p)
  const fila = p.locator(FILA).first()
  const pistas = []
  const antes = await altoAbajo(p)
  const puesta = async () => {
    for (let i = 0; i < 15; i++) {
      if ((await hayCita(p)) || (await altoAbajo(p)) > antes + 24) return true
      await p.waitForTimeout(100)
    }
    return false
  }
  if ((await delMenu(p, fila, /^\s*(responder|reply)\s*$/i, pistas)) && (await puesta())) return
  // Lo mismo con doble clic a un lado del mensaje.
  const caja = await fila.boundingBox()
  if (caja) await fila.dblclick({ position: { x: 6, y: caja.height / 2 }, timeout: 3000, force: true }).catch(() => {})
  if (await puesta()) return
  throw falla('No pude contestarle a ese mensaje, así que no mandé nada. Inténtalo otra vez.', [...pistas, ...(await iconos(fila))])
}

// Pone la reacción (o la quita, si ya era la tuya: así funciona WhatsApp).
export async function reaccionar(p, emoji, mensaje) {
  const fila = p.locator(FILA).first()
  const pistas = []
  // Por su identificador, no por la marca: al cambiar la reacción WhatsApp puede volver a dibujar el mensaje.
  const puestas = () => p.evaluate((id) => [...([...document.querySelectorAll('#main [data-id]')].find((x) => x.getAttribute('data-id') === id)?.closest('[role="row"]')?.querySelectorAll('[aria-label*="reacci" i], [aria-label*="reaction" i]') || [])].filter((x) => !/^\s*reaccionar/i.test(x.getAttribute('aria-label')) && !x.closest('[data-testid^="reactions_hover"], [role="menu"]')).map((x) => x.getAttribute('aria-label') + x.textContent + [...x.querySelectorAll('img')].map((i) => i.alt)).join('|'), mensaje)
  const antes = await puestas()
  await (await globo(fila)).hover({ timeout: 3000, force: true }).catch(() => {})
  const boton = fila.locator('[aria-label^="Reaccionar" i], [aria-label="React" i], [data-icon="react"], [data-icon^="react-"]').last()
  const marcar = () => p.evaluate((emoji) => {
      const plano = (t) => String(t || '').replace(/\ufe0f/g, '').trim()
      const e = plano(emoji)
      for (const x of document.querySelectorAll('[data-labcel-emoji]')) x.removeAttribute('data-labcel-emoji')
      const lista = [...document.querySelectorAll('button, [role="button"], [role="option"], [role^="menuitem"], img')].filter((x) => {
        // La barra que sale con el ratón va dentro del mensaje y ya trae las seis de siempre (1.56).
        const deLaBarra = x.closest('[data-labcel-medio] [role="menu"]')
        if ((!deLaBarra && x.closest('[role="row"], #pane-side, #main footer, #main header')) || !x.getClientRects().length) return false
        return [x.alt, x.getAttribute('aria-label'), x.textContent].some((t) => plano(t) === e || plano(t).startsWith(`${e} `) || plano(t).endsWith(` ${e}`))
      })
      if (!lista.length) return false
      ;(lista[0].closest('button, [role="button"], [role="option"]') || lista[0]).setAttribute('data-labcel-emoji', '1')
      return true
    }, emoji)
  let esta = false
  const buscar = async (veces) => {
    for (let i = 0; i < veces && !esta; i++) if (!(esta = await marcar())) await p.waitForTimeout(100)
  }
  await buscar(3)
  if (!esta) {
    if (await visible(boton, 1200)) await boton.click({ timeout: 3000 }).catch(() => {})
    else await delMenu(p, fila, /^\s*(reaccionar|react)\s*$/i, pistas)
    await buscar(20)
  }
  if (!esta) {
    pistas.push(...(await iconos(fila)))
    if (await p.locator(ENCIMA).filter({ visible: true }).count()) await p.keyboard.press('Escape')
    throw falla('No encontré las reacciones en WhatsApp; puedes ponerla en «Ver la página completa».', pistas)
  }
  await p.locator('[data-labcel-emoji]').first().click({ timeout: 3000 })
  for (let i = 0; i < 40; i++) {
    if ((await puestas()) !== antes) return
    await p.waitForTimeout(100)
  }
  throw new Error('WhatsApp no confirmó la reacción. Revísala en el chat.')
}

// ---------- etiquetar personas con «@» (1.54.1) ----------
// Al escribir «@», WhatsApp abre una lista con las personas del grupo. No se depende de cómo la llama: es lo que aparece nuevo.
const ANTES_DE_LISTA = () => void (window.__labcelYa = new WeakSet(document.querySelectorAll('*')))
// En la página: las opciones nuevas a la vista. buscar = marcar la de ese nombre. Regresa { nombres, cuantas }.
const OPCIONES = (buscar) => {
  const limpio = (s) => String(s || '').normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()
  for (const x of document.querySelectorAll('[data-labcel-persona]')) x.removeAttribute('data-labcel-persona')
  const lugar = (x) => !x.closest('[role="row"]:has([data-id]), #pane-side, #side, header, [contenteditable]') && x.getClientRects().length
  const nuevos = [...document.querySelectorAll('[role="option"], [role="listitem"], [role="menuitem"], [role="button"], button, li')].filter((x) => !window.__labcelYa?.has(x) && lugar(x) && x.offsetHeight >= 24 && x.offsetHeight <= 110)
  const opciones = nuevos.filter((x) => !nuevos.some((y) => y !== x && y.contains(x)))
  const vistas = opciones.map((x) => ({ x, nombre: (x.querySelector('[title]')?.getAttribute('title') || x.innerText.split('\n').map((l) => l.trim()).find((l) => l.length > 1) || '').trim() })).filter((o) => o.nombre)
  const suyas = buscar ? vistas.filter((o) => limpio(o.nombre) === limpio(buscar)) : []
  if (suyas.length === 1) suyas[0].x.setAttribute('data-labcel-persona', '1')
  return { nombres: vistas.map((o) => o.nombre), cuantas: suyas.length }
}
// Baja un poco la lista de personas. false = ya no hay más.
const BAJAR_LISTA = () => {
  const una = [...document.querySelectorAll('[role="option"], [role="listitem"], [role="button"], button, li')].find((x) => !window.__labcelYa?.has(x) && x.getClientRects().length && !x.closest('[role="row"]:has([data-id]), #pane-side, header'))
  let c = una?.parentElement
  while (c && !(c.scrollHeight > c.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(c).overflowY))) c = c.parentElement
  if (!c || c.contains(document.querySelector('#main'))) return false
  const antes = c.scrollTop
  c.scrollTop += c.clientHeight * 0.8
  return c.scrollTop !== antes
}

// Todas las personas que WhatsApp ofrece al escribir «@». Con algo ya escrito en la caja no se toca nada.
export async function leerPersonas(p, caja) {
  const escrito = async () => String((await caja.evaluate((e) => e.innerText)) || '').trim()
  if (await escrito()) return []
  await caja.click({ timeout: 3000 })
  await p.evaluate(ANTES_DE_LISTA)
  await p.keyboard.type('@')
  const juntas = new Set()
  try {
    for (let i = 0, sin = 0; i < 60 && sin < 15; i++) {
      const antes = juntas.size
      for (const n of (await p.evaluate(OPCIONES, '')).nombres) juntas.add(n)
      sin = juntas.size > antes ? 0 : sin + 1
      if (juntas.size && !(await p.evaluate(BAJAR_LISTA)) && sin) break
      await p.waitForTimeout(100)
    }
  } finally {
    for (let i = 0; i < 3 && (await escrito()); i++) await p.keyboard.press('Backspace')
  }
  return [...juntas].slice(0, 300)
}

// Escribe «@nombre» y elige a ESA persona en la lista. Si no está (o hay dos iguales) es un error: quien llama no manda nada.
export async function etiquetar(p, caja, nombre) {
  await p.evaluate(ANTES_DE_LISTA)
  await p.keyboard.type('@')
  await p.waitForTimeout(80)
  // Con el principio del nombre basta para que la lista se acorte (los emojis no se teclean).
  const principio = nombre.replace(/^[^\p{L}\p{N}]+/u, '').split(/[^\p{L}\p{N} .'-]/u)[0].trim().slice(0, 25)
  await p.keyboard.type(principio, { delay: 12 })
  let r = { nombres: [], cuantas: 0 }
  let igual = 0
  for (let i = 0; i < 40 && igual < 2; i++) {
    await p.waitForTimeout(100)
    r = await p.evaluate(OPCIONES, nombre)
    igual = r.cuantas === 1 ? igual + 1 : 0
  }
  // Escribiendo el nombre no salió (a veces WhatsApp busca por otro): se busca en la lista completa (1.56).
  if (!r.cuantas) {
    for (let i = 0; i < principio.length; i++) await p.keyboard.press('Backspace')
    for (let i = 0; i < 40 && !r.cuantas; i++) {
      await p.waitForTimeout(120)
      r = await p.evaluate(OPCIONES, nombre)
      if (!r.cuantas && r.nombres.length && !(await p.evaluate(BAJAR_LISTA))) break
    }
  }
  if (r.cuantas !== 1) throw falla(r.cuantas > 1 ? `Hay más de una persona que se llama «${nombre}» en ese grupo, así que no mandé nada. Etiquétala desde el teléfono.` : `No encontré a «${nombre}» para etiquetar en ese chat, así que no mandé nada.`, ['etiquetar', `opciones: ${r.nombres.length}`])
  await p.locator('[data-labcel-persona]').first().click({ timeout: 3000 })
  for (let i = 0; i < 20 && (await p.evaluate(OPCIONES, '')).nombres.length; i++) await p.waitForTimeout(100)
  const t = await caja.evaluate((e) => e.innerText)
  if (!t.includes('@')) throw falla('WhatsApp no puso la etiqueta, así que no mandé nada.', ['etiquetar', 'sin arroba'])
  if (!/\s$/.test(t)) await p.keyboard.type(' ')
}
