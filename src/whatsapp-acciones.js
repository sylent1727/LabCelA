// Eliminar y reenviar UN mensaje de WhatsApp Web (1.59). El mensaje ya viene marcado por `marcarMensaje`. Igual que al
// responder, nada se da por hecho: si WhatsApp tiene elegido otro mensaje, no aparece la opción pedida o el chat de destino no
// es exactamente ese, se cancela todo. ensayo = llega hasta la última ventana, dice qué ofrece y cancela.
import { delMenu, falla, FILA } from './whatsapp-responder.js'

// En la página: la ventana que abrió WhatsApp (queda marcada), o la barra de «1 seleccionado» con su botón (marcado).
const MIRA = ({ id, rx }) => {
  for (const k of ['ventana', 'sigue']) for (const x of document.querySelectorAll(`[data-labcel-${k}]`)) x.removeAttribute(`data-labcel-${k}`)
  const seVe = (e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'
  const nombre = (b) => [b, ...b.querySelectorAll('[data-icon], [aria-label], svg title')].map((x) => `${x.getAttribute('aria-label') || ''} ${x.getAttribute('title') || ''} ${x.getAttribute('data-icon') || ''} ${x.nodeName === 'title' ? x.textContent : ''}`).join(' ')
  const v = [...document.querySelectorAll('[role="dialog"]')].filter((d) => seVe(d) && !d.closest('[role="row"]') && !d.querySelector('#main, [data-testid="conversation-subheader"]')).at(-1)
  if (v) return v.setAttribute('data-labcel-ventana', ''), { ventana: true }
  const elegidos = [...document.querySelectorAll('#main [role="checkbox"][aria-checked="true"], #main input[type="checkbox"]:checked')]
  if (!elegidos.length) return {}
  const suya = [...document.querySelectorAll('#main [data-id]')].find((x) => x.getAttribute('data-id') === id)
  const fila = (suya?.closest('[role="row"]') || suya)?.getBoundingClientRect()
  const medio = (c) => { const r = c.getBoundingClientRect(); return r.top + r.height / 2 }
  if (!fila || elegidos.some((c) => medio(c) < fila.top || medio(c) > fila.bottom)) return { otro: true }
  const botones = [...document.querySelectorAll('#main button, #main [role="button"]')].filter((b) => seVe(b) && !b.closest('[role="row"], header') && !b.disabled && b.getAttribute('aria-disabled') !== 'true')
  const b = botones.find((x) => new RegExp(rx, 'i').test(nombre(x)))
  b?.setAttribute('data-labcel-sigue', '')
  return { barra: true, sigue: !!b, hay: botones.map((x) => nombre(x).replace(/\s+/g, ' ').trim().slice(0, 30)) }
}
const ventanaDe = (p) => p.locator('[data-labcel-ventana]').first()

// Cierra la ventana y deja de seleccionar. Escape solo con algo abierto: sin nada, cierra el chat.
async function cancelar(p, id) {
  for (let i = 0; i < 5; i++) {
    const r = await p.evaluate(MIRA, { id, rx: '^\\W*(cancel|cerrar|close|ic-close|x\\b)' })
    if (r.ventana) {
      const no = ventanaDe(p).getByText(/^\s*(cancelar|cancel)\s*$/i).filter({ visible: true }).last()
      await ((await no.count()) ? no.click({ timeout: 1500 }) : p.keyboard.press('Escape')).catch(() => p.keyboard.press('Escape'))
    } else if (r.sigue) await p.locator('[data-labcel-sigue]').first().click({ timeout: 1500 }).catch(() => p.keyboard.press('Escape'))
    else if (r.barra || r.otro) await p.keyboard.press('Escape')
    else return
    await p.waitForTimeout(250)
  }
}

// Del menú del mensaje a la ventana de WhatsApp. Algunas versiones pasan antes por «1 seleccionado» y su botón de abajo.
async function hastaLaVentana(p, id, rxMenu, rx, pistas) {
  if (!(await delMenu(p, p.locator(FILA).first(), rxMenu, pistas))) return false
  let tocado = 0
  for (let i = 0; i < 50; i++) {
    await p.waitForTimeout(100)
    const r = await p.evaluate(MIRA, { id, rx })
    if (r.ventana) return true
    if (r.otro) throw new Error('WhatsApp eligió otro mensaje, así que no hice nada. Inténtalo otra vez.')
    if (r.hay) pistas.push(...r.hay)
    if (r.sigue && i - tocado > 9) (tocado = i), await p.locator('[data-labcel-sigue]').first().click({ timeout: 1500 }).catch(() => {})
  }
  return false
}

const textos = (p) => p.evaluate(() => [...(document.querySelector('[data-labcel-ventana]')?.querySelectorAll('button, [role="button"], [role="radio"], label') || [])].map((x) => x.innerText.trim().slice(0, 40)).filter(Boolean))

export async function eliminar(p, id, { todos = false, ensayo = false } = {}) {
  const pistas = ['eliminar']
  try {
    if (!(await hastaLaVentana(p, id, /^\s*(eliminar|borrar|delete)(\s+(mensaje|message))?\s*$/i, 'delete|trash|eliminar|borrar', pistas))) throw falla('No encontré «Eliminar» en WhatsApp, así que no borré nada.', pistas)
    const v = ventanaDe(p)
    const opcion = v.getByText(todos ? /(para todos|for everyone)/i : /(para m[ií]|for me)(\s|$)/i).filter({ visible: true }).last()
    const esta = await opcion.waitFor({ state: 'visible', timeout: 2000 }).then(() => true, () => false)
    if (ensayo) return { ofrece: await textos(p), esta }
    if (!esta) throw falla(todos ? 'WhatsApp ya no deja anular ese mensaje: solo se puede en los primeros dos días y si es tuyo. Puedes eliminarlo para ti.' : 'WhatsApp no ofreció eliminarlo para ti, así que no borré nada.', [...pistas, ...(await textos(p))])
    await opcion.click({ timeout: 3000 })
    // Si era una opción por marcar, falta el botón de la ventana.
    await p.waitForTimeout(400)
    if ((await p.evaluate(MIRA, { id, rx: '^$' })).ventana) await v.getByText(/^\s*(eliminar|delete)\s*$/i).filter({ visible: true }).last().click({ timeout: 1500 }).catch(() => {})
    for (let i = 0; i < 80; i++) {
      const ya = await p.evaluate((id) => {
        const n = [...document.querySelectorAll('#main [data-id]')].find((x) => x.getAttribute('data-id') === id)
        const f = n?.closest('[role="row"]') || n
        return !f || /(elimin[oó] este mensaje|eliminaste este mensaje|message was deleted|deleted this message)/i.test(f.innerText) || !!f.querySelector('[data-icon*="recalled"]')
      }, id)
      if (ya) return { ok: true }
      await p.waitForTimeout(100)
    }
    throw falla('WhatsApp no confirmó que se eliminó. Revísalo en el chat.', pistas)
  } finally {
    await cancelar(p, id).catch(() => {})
  }
}

// En la ventana de reenviar: los chats que se llaman EXACTAMENTE así. Si queda uno solo, se marca.
const DESTINO = ({ nombre, marca }) => {
  for (const x of document.querySelectorAll('[data-labcel-destino]')) x.removeAttribute('data-labcel-destino')
  const v = document.querySelector('[data-labcel-ventana]')
  const plano = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase()
  const FILA = '[role="listitem"], [role="row"], [role="option"], [role="checkbox"], label, button, [role="button"]'
  const suyos = [...(v?.querySelectorAll('span, div') || [])].filter((x) => x.getClientRects().length && !x.closest('[contenteditable], [role="textbox"]') && (plano(x.getAttribute('title')) === plano(nombre) || (!x.childElementCount && plano(x.textContent) === plano(nombre))))
  const alta = (x) => { let f = null; for (let e = x.closest(FILA); e && e !== v && v.contains(e); e = e.parentElement.closest(FILA)) if (e.offsetHeight >= 40 && e.offsetHeight <= 120) f = e; return f }
  let filas = [...new Set(suyos.map(alta).filter(Boolean))]
  const marcas = filas.map((f) => window.__labcel.marca(f))
  if (marca !== undefined && filas.length > 1) filas = filas.filter((_, i) => marcas[i] === marca)
  // El mismo chat puede salir dos veces (en recientes y en contactos): con la misma foto es el mismo.
  if (filas.length > 1 && marcas.every((m) => m === marcas[0] && m.startsWith('f'))) filas = filas.slice(0, 1)
  if (filas.length === 1) filas[0].setAttribute('data-labcel-destino', '')
  const f = filas[0]
  const elegido = !!f && (f.matches('[aria-checked="true"], [aria-selected="true"]') || !!f.querySelector('[aria-checked="true"], [aria-selected="true"], input:checked') || suyos.some((x) => !alta(x)))
  return { cuantos: filas.length, elegido }
}
const ENVIAR = () => {
  for (const x of document.querySelectorAll('[data-labcel-manda]')) x.removeAttribute('data-labcel-manda')
  const b = [...(document.querySelector('[data-labcel-ventana]')?.querySelectorAll('button, [role="button"]') || [])].filter((x) => x.getClientRects().length && !x.disabled && x.getAttribute('aria-disabled') !== 'true').findLast((x) =>
    /^\s*(enviar|send|reenviar|forward)\b/i.test(x.getAttribute('aria-label') || x.innerText) || [...x.querySelectorAll('[data-icon], svg title')].some((i) => /(^|[-_])send/i.test(i.dataset?.icon || i.textContent)))
  b?.setAttribute('data-labcel-manda', '')
  return !!b
}

// destinos = [{ nombre, marca }] (WhatsApp deja hasta cinco).
export async function reenviar(p, id, destinos, { ensayo = false } = {}) {
  const pistas = ['reenviar']
  try {
    if (!(await hastaLaVentana(p, id, /^\s*(reenviar|forward)(\s+(mensaje|message))?\s*$/i, 'forward|reenviar', pistas))) throw falla('No encontré «Reenviar» en WhatsApp, así que no mandé nada.', pistas)
    const v = ventanaDe(p)
    const caja = v.locator('input[type="text"], input[type="search"], [contenteditable="true"], [role="textbox"]').filter({ visible: true }).first()
    for (const d of destinos) {
      await caja.click({ timeout: 4000 }).catch(() => { throw falla('WhatsApp no enseñó a quién reenviarlo, así que no mandé nada.', pistas) })
      await p.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A')
      await p.keyboard.press('Backspace')
      await p.keyboard.type(d.nombre.replace(/[^\p{L}\p{N}\p{P}\p{Zs}+]/gu, ' ').trim().slice(0, 40), { delay: 8 })
      let r = { cuantos: 0 }
      for (let i = 0, igual = 0; i < 40 && igual < 5; i++) {
        await p.waitForTimeout(100)
        await p.evaluate(MIRA, { id, rx: '^$' })
        r = await p.evaluate(DESTINO, d)
        igual = r.cuantos === 1 ? igual + 1 : 0
      }
      if (r.cuantos !== 1) throw falla(r.cuantos ? `Hay más de un chat que se llama «${d.nombre}», así que no mandé nada. Reenvíalo desde el teléfono.` : `No encontré el chat «${d.nombre}» para reenviar, así que no mandé nada.`, [...pistas, `${r.cuantos}`])
      if (!r.elegido) await p.locator('[data-labcel-destino]').first().click({ timeout: 3000 })
      for (let i = 0; i < 20 && !r.elegido; i++) {
        await p.waitForTimeout(100)
        await p.evaluate(MIRA, { id, rx: '^$' })
        r = await p.evaluate(DESTINO, d)
      }
      if (!r.elegido) throw falla(`No pude elegir a «${d.nombre}», así que no mandé nada.`, pistas)
    }
    let listo = false
    for (let i = 0; i < 20 && !(listo = await p.evaluate(ENVIAR)); i++) await p.waitForTimeout(100)
    if (ensayo) return { esta: listo }
    if (!listo) throw falla('No encontré el botón de enviar, así que no mandé nada.', [...pistas, ...(await textos(p))])
    await p.locator('[data-labcel-manda]').first().click({ timeout: 3000 })
    for (let i = 0; i < 80; i++) {
      await p.waitForTimeout(100)
      if (!(await p.evaluate(MIRA, { id, rx: '^$' })).ventana) return { ok: true }
    }
    throw falla('WhatsApp no confirmó el reenvío. Revisa el otro chat antes de repetirlo.', pistas)
  } finally {
    await cancelar(p, id).catch(() => {})
  }
}

// Editar un mensaje propio (1.59). WhatsApp abre una caja con lo que decía: si ninguna caja trae ESE texto no se escribe nada,
// porque sería la de siempre y saldría como mensaje nuevo.
const CAJA = (original) => {
  for (const x of document.querySelectorAll('[data-labcel-edita]')) x.removeAttribute('data-labcel-edita')
  const llano = (t) => String(t || '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase() || String(t || '').trim()
  const c = [...document.querySelectorAll('[contenteditable="true"], textarea')].filter((x) => x.getClientRects().length && !x.closest('#side, #pane-side')).findLast((x) => llano(x.value ?? x.innerText) === llano(original))
  c?.setAttribute('data-labcel-edita', '')
  return !!c
}
export async function editar(p, id, original, texto, { ensayo = false } = {}) {
  const pistas = ['editar']
  // Algo a medio escribir en el chat podría decir lo mismo que el mensaje: entonces no se sabría cuál caja es.
  if (await p.evaluate(CAJA, original)) throw new Error('En WhatsApp hay algo escrito igual a ese mensaje. Bórralo en «Ver la página completa» e inténtalo otra vez.')
  if (!(await delMenu(p, p.locator(FILA).first(), /^\s*(editar|edit)(\s+(mensaje|message))?\s*$/i, pistas))) {
    if (ensayo) return { esta: false, ofrece: pistas }
    throw falla('WhatsApp ya no deja editar ese mensaje: solo se puede en los primeros 15 minutos.', pistas)
  }
  let esta = false
  let salio = false
  try {
    for (let i = 0; i < 40 && !(esta = await p.evaluate(CAJA, original)); i++) await p.waitForTimeout(100)
    if (!esta) throw falla('WhatsApp no abrió el mensaje para editarlo, así que no cambié nada.', pistas)
    if (ensayo) return { esta }
    const caja = p.locator('[data-labcel-edita]').first()
    await caja.click({ timeout: 3000 })
    await p.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A')
    await p.keyboard.press('Backspace')
    for (const [i, l] of texto.split('\n').entries()) {
      if (i) await p.keyboard.press('Shift+Enter')
      if (l) await p.keyboard.insertText(l)
    }
    await p.waitForTimeout(200)
    if (!(await p.evaluate(CAJA, texto))) throw falla('WhatsApp no tomó bien el texto nuevo, así que no cambié nada.', pistas)
    await p.keyboard.press('Enter')
    salio = true
    for (let i = 0; i < 80; i++) {
      const ya = await p.evaluate(({ id, texto }) => {
        const llano = (t) => String(t || '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase() || String(t || '').trim()
        const n = [...document.querySelectorAll('#main [data-id]')].find((x) => x.getAttribute('data-id') === id)
        return llano((n?.closest('[role="row"]') || n)?.innerText).includes(llano(texto))
      }, { id, texto })
      if (ya && !(await p.evaluate(CAJA, texto))) return { ok: true }
      await p.waitForTimeout(100)
    }
    throw falla('WhatsApp no confirmó el cambio. Revísalo en el chat.', pistas)
  } finally {
    // Se sale de editar sin guardar: su X o, si no tiene, Escape con la caja enfocada.
    if (esta && !salio) {
      const suya = p.locator('[data-labcel-edita]').first()
      if (await suya.count()) {
        const x = p.locator('[role="dialog"], #main footer').filter({ has: suya }).locator('[aria-label*="cancel" i], [aria-label*="cerrar" i], [aria-label*="close" i]').filter({ visible: true }).first()
        await ((await x.count()) ? x.click({ timeout: 1500 }) : suya.press('Escape', { timeout: 1500 })).catch(() => {})
      }
    }
  }
}
