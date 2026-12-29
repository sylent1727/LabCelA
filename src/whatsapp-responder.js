// Responder y reaccionar a UN mensaje de WhatsApp Web (1.54). El mensaje ya viene marcado por `marcarMensaje`; aquí nada se da
// por hecho: si WhatsApp no enseña la cita abajo no se escribe nada, y una reacción cuenta solo si se ve puesta.
const FILA = '[data-labcel-medio]'
const CITA_ABAJO = '#main footer .quoted-mention, #main footer [aria-label*="mensaje citado" i], #main footer [aria-label*="quoted message" i]'
export const REACCIONES = ['👍', '❤️', '😂', '😮', '😢', '🙏'] // las que WhatsApp ofrece de un toque

const visible = (l, ms) => l.waitFor({ state: 'visible', timeout: ms }).then(() => true, () => false)
const menuAbierto = (p) => p.locator('[role="application"], [role="menu"]').filter({ visible: true }).count()
const iconos = (l) => l.locator('[data-icon]').evaluateAll((x) => x.map((i) => i.getAttribute('data-icon'))).catch(() => [])
const falla = (texto, pistas) => Object.assign(new Error(texto), { pistas: [...new Set(pistas)].slice(0, 40) })

// El globo del mensaje (no toda la fila: en una fila ancha el ratón caería fuera de él).
async function globo(fila) {
  for (const s of ['[data-pre-plain-text]', '.message-in, .message-out', 'img, video, [data-icon]']) {
    const l = fila.locator(s).first()
    if (await l.count()) return l
  }
  return fila
}

// Abre el menú del mensaje marcado y toca la opción. false = no la encontró (y el menú queda cerrado).
async function delMenu(p, fila, rx, pistas) {
  const sobre = await globo(fila)
  const opcion = p.locator('[role="application"], [role="menu"]').getByText(rx).filter({ visible: true }).last()
  for (const abrir of [
    async () => {
      await sobre.hover({ timeout: 3000, force: true })
      const flecha = fila.locator('[data-icon*="chevron"], [data-icon*="down-context"], [aria-label*="menú" i], [aria-label*="context menu" i]').last()
      if (await visible(flecha, 1000)) await flecha.click({ timeout: 3000 })
    },
    () => sobre.click({ button: 'right', timeout: 3000, force: true }),
  ]) {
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
  const puestas = () => p.evaluate((id) => [...([...document.querySelectorAll('#main [data-id]')].find((x) => x.getAttribute('data-id') === id)?.closest('[role="row"]')?.querySelectorAll('[aria-label*="reacci" i], [aria-label*="reaction" i]') || [])].filter((x) => !/^\s*reaccionar/i.test(x.getAttribute('aria-label'))).map((x) => x.getAttribute('aria-label') + x.textContent + [...x.querySelectorAll('img')].map((i) => i.alt)).join('|'), mensaje)
  const antes = await puestas()
  await (await globo(fila)).hover({ timeout: 3000, force: true }).catch(() => {})
  const boton = fila.locator('[aria-label^="Reaccionar" i], [aria-label="React" i], [data-icon="react"], [data-icon^="react-"]').last()
  if (await visible(boton, 1200)) await boton.click({ timeout: 3000 }).catch(() => {})
  else await delMenu(p, fila, /^\s*(reaccionar|react)\s*$/i, pistas)
  let esta = false
  for (let i = 0; i < 20 && !esta; i++) {
    esta = await p.evaluate((emoji) => {
      const plano = (t) => String(t || '').replace(/\ufe0f/g, '').trim()
      const e = plano(emoji)
      for (const x of document.querySelectorAll('[data-labcel-emoji]')) x.removeAttribute('data-labcel-emoji')
      const lista = [...document.querySelectorAll('button, [role="button"], [role="option"], [role^="menuitem"], img')].filter((x) => {
        if (x.closest('[role="row"], #pane-side, #main footer, #main header') || !x.getClientRects().length) return false
        return [x.alt, x.getAttribute('aria-label'), x.textContent].some((t) => plano(t) === e || plano(t).startsWith(`${e} `) || plano(t).endsWith(` ${e}`))
      })
      if (!lista.length) return false
      ;(lista[0].closest('button, [role="button"], [role="option"]') || lista[0]).setAttribute('data-labcel-emoji', '1')
      return true
    }, emoji)
    if (!esta) await p.waitForTimeout(100)
  }
  if (!esta) {
    pistas.push(...(await iconos(fila)))
    if (await p.locator('[role="application"], [role="menu"], [role="dialog"]').filter({ visible: true }).count()) await p.keyboard.press('Escape')
    throw falla('No encontré las reacciones en WhatsApp; puedes ponerla en «Ver la página completa».', pistas)
  }
  await p.locator('[data-labcel-emoji]').first().click({ timeout: 3000 })
  for (let i = 0; i < 40; i++) {
    if ((await puestas()) !== antes) return
    await p.waitForTimeout(100)
  }
  throw new Error('WhatsApp no confirmó la reacción. Revísala en el chat.')
}
