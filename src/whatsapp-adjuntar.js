// Mandar fotos, videos y archivos por WhatsApp Web (1.56). Lo elige y lo manda siempre una persona. Se adjunta, se comprueba que
// WhatsApp enseñe la vista previa y hasta entonces se manda; si algo no cuadra, se quita todo y no sale nada.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { ENCIMA, nombreLimpio } from './whatsapp-medios.js'

export const MAX_SUBIDA = 64 * 1024 * 1024
export const MAX_ARCHIVOS = 10
const VIVE = 60 * 60e3

// Lo que la persona sube antes de darle Enviar: en su propia carpeta para que WhatsApp vea el nombre de verdad.
export function crearSubidas(raiz) {
  fs.rmSync(raiz, { recursive: true, force: true }) // lo que quedó de antes de un reinicio ya no se manda
  const todas = new Map() // clave → { usuario, ruta, nombre, cuando }
  const quitar = (clave) => {
    const x = todas.get(clave)
    if (x && todas.delete(clave)) fs.rmSync(path.dirname(x.ruta), { recursive: true, force: true })
  }
  return {
    guardar(usuario, nombre, datos, ahora = Date.now()) {
      for (const [c, x] of todas) if (ahora - x.cuando > VIVE) quitar(c)
      if (!datos?.length) throw new Error('El archivo está vacío.')
      if ([...todas.values()].filter((x) => x.usuario === usuario).length >= MAX_ARCHIVOS * 3) throw new Error('Tienes muchos archivos sin mandar. Espera a que salgan.')
      const clave = crypto.randomBytes(12).toString('hex')
      const limpio = nombreLimpio(nombre).replace(/^[.\s]+/, '') || 'archivo'
      const ruta = path.join(raiz, clave, limpio)
      fs.mkdirSync(path.dirname(ruta), { recursive: true })
      fs.writeFileSync(ruta, datos)
      todas.set(clave, { usuario, ruta, nombre: limpio, cuando: ahora })
      return { clave, nombre: limpio }
    },
    // Los de ESA persona, en orden. Falta alguno = error (no se manda a medias).
    tomar(usuario, claves) {
      const l = claves.map((c) => todas.get(c))
      if (!l.length || l.length > MAX_ARCHIVOS || l.some((x) => !x || x.usuario !== usuario)) throw new Error('Ese archivo ya no está listo para mandarse. Agrégalo otra vez.')
      return l
    },
    quitar: (claves) => claves.forEach(quitar),
  }
}

// Lo que WhatsApp enseña como foto o video; lo demás va como documento.
export const esVisual = (nombre) => /\.(jpe?g|png|webp|gif|mp4|3gp|mov)$/i.test(nombre)

const falla = (texto, pistas) => Object.assign(new Error(texto), { pistas: ['adjuntar', ...new Set(pistas.filter(Boolean).map((x) => String(x).slice(0, 60)))].slice(0, 40) })
const nombres = (l) => l.evaluateAll((x) => x.map((i) => i.getAttribute('aria-label') || i.getAttribute('data-testid') || i.getAttribute('data-icon') || i.textContent.trim().slice(0, 25))).catch(() => [])
const FUERA = ':not(#main footer *):not(#side *):not(#pane-side *):not(#main [role="row"] *)'
const con = (lista, extra) => lista.map((s) => s + extra).join(', ')

export async function adjuntar(p, archivos, texto = '', { ensayo = false } = {}) {
  const pistas = []
  const visual = archivos.every((x) => esVisual(x.nombre))
  const rutas = archivos.map((x) => x.ruta)
  // El botón de mandar y la caja del comentario de la vista previa: nunca los de la plática.
  const mandar = p.locator(con(['[aria-label="Enviar" i]', '[aria-label="Send" i]', '[aria-label^="Enviar " i]', '[data-testid*="send" i]', '[data-icon*="send" i]'], FUERA)).filter({ visible: true }).last()
  const comentario = p.locator(`[contenteditable="true"]${FUERA}`).filter({ visible: true }).last()
  const hayVista = async () => (await mandar.count()) > 0
  const cerrar = async () => {
    for (let i = 0; i < 3 && (await hayVista()); i++) {
      const x = p.locator(con(['[aria-label="Cerrar" i]', '[aria-label="Close" i]', '[data-icon="x"]', '[data-icon^="x-"]', '[data-icon="ic-close"]'], FUERA)).filter({ visible: true }).first()
      if (await x.count()) await x.click({ timeout: 2000 }).catch(() => {})
      else await p.keyboard.press('Escape')
      await p.waitForTimeout(300)
      await p.locator('[role="dialog"]').getByRole('button', { name: /^(descartar|salir|discard|leave)/i }).first().click({ timeout: 800 }).catch(() => {})
      await p.waitForTimeout(200)
    }
    if (await hayVista()) throw falla('WhatsApp se quedó con los archivos listos sin mandar. Quítalos en «Ver la página completa».', pistas)
  }
  if (await hayVista()) await cerrar() // algo a medias de otra vez

  const boton = p.locator('#main footer').locator('[aria-label="Adjuntar" i], [aria-label="Attach" i], [title="Adjuntar" i], [title="Attach" i], [data-testid="clip"], [data-icon="clip"], [data-icon^="plus"], [aria-label*="adjuntar" i]').filter({ visible: true }).first()
  if (!(await boton.count())) throw falla('No encontré el botón de adjuntar en WhatsApp, así que no mandé nada.', await nombres(p.locator('#main footer').locator('[aria-label], [data-icon]')))
  await boton.click({ timeout: 3000 })
  // «Nuevo sticker» también recibe imágenes: se va por el nombre de la opción.
  const opcion = p.locator(`${ENCIMA}, body`).getByText(visual ? /^\s*(fotos y v[ií]deos|photos (&|and) videos|galer[ií]a|gallery)\s*$/i : /^\s*(documento|document|archivo|file)s?\s*$/i).filter({ visible: true }).last()
  let puesto = false
  if (await opcion.waitFor({ state: 'visible', timeout: 2500 }).then(() => true, () => false)) {
    const [elige] = await Promise.all([p.waitForEvent('filechooser', { timeout: 4000 }).catch(() => null), opcion.click({ timeout: 3000 }).catch(() => {})])
    if (elige) {
      if (rutas.length > 1 && !elige.isMultiple()) throw falla('WhatsApp solo aceptó un archivo a la vez, así que no mandé nada. Mándalos de uno en uno.', pistas)
      await elige.setFiles(rutas)
      puesto = true
    }
  } else pistas.push(...(await nombres(p.locator(`${ENCIMA}`).filter({ visible: true }).locator('li, button, [role="menuitem"], [role="button"]'))))
  if (!puesto) {
    // Sin ventana para elegir: el campo de archivos que ya está en la página.
    for (const c of await p.locator('input[type="file"]').all()) {
      const acepta = (await c.getAttribute('accept')) || '*'
      pistas.push(`campo ${acepta}`)
      if (visual ? /image/.test(acepta) && /video/.test(acepta) : /^\*/.test(acepta)) {
        await c.setInputFiles(rutas)
        puesto = true
        break
      }
    }
  }
  if (!puesto) {
    if (await p.locator(ENCIMA).filter({ visible: true }).count()) await p.keyboard.press('Escape')
    throw falla('WhatsApp no me dejó elegir el archivo, así que no mandé nada.', pistas)
  }

  let lista = false
  for (let i = 0; i < 200 && !lista; i++) {
    await p.waitForTimeout(100)
    lista = await hayVista()
  }
  if (!lista) {
    pistas.push('sin vista previa', ...(await nombres(p.locator(ENCIMA).filter({ visible: true }))))
    throw falla('WhatsApp no aceptó el archivo, así que no mandé nada. Puede que pese demasiado.', pistas)
  }
  try {
    const escrito = async () => String(await comentario.evaluate((e) => e.innerText).catch(() => '')).replace(/\s+/g, '')
    const hayCaja = await comentario.waitFor({ state: 'visible', timeout: texto ? 4000 : 600 }).then(() => true, () => false)
    if (hayCaja && (texto || (await escrito()))) {
      await comentario.click({ timeout: 3000 })
      if (await escrito()) {
        await p.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A')
        await p.keyboard.press('Delete')
      }
      for (const [i, l] of texto.split('\n').entries()) {
        if (i) await p.keyboard.press('Shift+Enter')
        if (l) await p.keyboard.insertText(l)
      }
    }
    const largo = texto.replace(/[\s\p{Extended_Pictographic}\ufe0f]/gu, '').length
    if (largo && (!hayCaja || (await escrito()).length < largo * 0.8)) throw falla('WhatsApp no tomó el texto, así que no mandé nada.', [...pistas, 'comentario'])
  } catch (e) {
    await cerrar()
    throw e
  }
  if (ensayo) return cerrar()

  const mios = () => p.evaluate(() => [...document.querySelectorAll('#main [data-id]')].map((x) => x.getAttribute('data-id')).slice(-12).join())
  const antes = await mios()
  await mandar.click({ timeout: 4000 })
  for (let i = 0; i < 400; i++) {
    await p.waitForTimeout(150)
    if (!(await hayVista()) && (await mios()) !== antes) return
  }
  throw falla('WhatsApp no confirmó el envío. Revisa el chat antes de mandarlo otra vez.', [...pistas, 'sin confirmar'])
}
