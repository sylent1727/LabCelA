// Fotos, stickers, videos, audios y archivos de WhatsApp (1.53.2). Se piden de uno en uno a la página de WhatsApp Web y se
// guardan unos días en `<datos>/whatsapp-medios/<sesión>/`, para no volver a bajarlos ni ocupar la página del puesto.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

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

const RX_BAJAR = /^\s*(descargar|download|guardar como|save as)(…|\.\.\.)?\s*$/i
const FILA = '[data-labcel-medio]'

// Marca el mensaje para trabajar solo con él. false = WhatsApp no lo tiene cargado (está más arriba).
export const marcarMensaje = (p, id) =>
  p.evaluate((id) => {
    for (const x of document.querySelectorAll('[data-labcel-medio]')) x.removeAttribute('data-labcel-medio')
    const n = [...document.querySelectorAll('#main [data-id]')].find((x) => x.getAttribute('data-id') === id)
    if (!n) return false
    const f = n.closest('[role="row"]') || n
    f.setAttribute('data-labcel-medio', '1')
    f.scrollIntoView({ block: 'center' })
    return true
  }, id)

// Foto o sticker del mensaje marcado, ya en buena calidad: antes de bajarla, WhatsApp enseña una miniatura borrosa (data:).
export const traerImagen = (p, esperaMs = 15000) =>
  p.evaluate(
    async ({ sel, esperaMs }) => {
      const fin = Date.now() + esperaMs
      let pedida = false
      while (Date.now() < fin) {
        const f = document.querySelector(sel)
        if (!f) return null
        const bajar = f.querySelector('[data-icon*="download"]')
        if (bajar && !pedida) {
          pedida = true
          ;(bajar.closest('button, [role="button"]') || bajar).click()
        }
        const img = [...f.querySelectorAll('img')].filter((i) => i.src.startsWith('blob:') && i.naturalWidth >= 60).sort((a, b) => b.naturalWidth - a.naturalWidth)[0]
        if (img && !bajar) {
          const datos = await fetch(img.src).then((r) => r.blob()).catch(() => null)
          if (datos?.size)
            return await new Promise((ok) => {
              const l = new FileReader()
              l.onload = () => ok(String(l.result).split(',')[1])
              l.onerror = () => ok(null)
              l.readAsDataURL(datos)
            })
        }
        await new Promise((r) => setTimeout(r, 200))
      }
      return null
    },
    { sel: FILA, esperaMs },
  )

// Video, audio o archivo del mensaje marcado: lo baja con el botón de WhatsApp y devuelve la descarga de Playwright.
// Si no encuentra cómo, el error lleva `pistas` (solo nombres de iconos y opciones del menú, nada de la plática).
export async function traerArchivo(p, tipo, { esperaMs = 60000 } = {}) {
  const fila = p.locator(FILA).first()
  const descarga = p.waitForEvent('download', { timeout: esperaMs }).catch(() => null)
  const opcion = () => p.getByText(RX_BAJAR).filter({ visible: true }).last()
  const visible = (l, ms) => l.waitFor({ state: 'visible', timeout: ms }).then(() => true, () => false)
  const medio = fila.locator('img, video, [data-icon*="audio"], [data-icon*="ptt"], [data-icon*="document"], [data-icon*="video"], [data-icon*="play"]').first()
  const sobre = (await medio.count()) ? medio : fila
  const pistas = []

  if (tipo === 'archivo') {
    const boton = fila.locator('[role="button"][title^="Descargar" i], [role="button"][title^="Download" i], button[title^="Descargar" i], button[title^="Download" i], [title^="Descargar" i], [title^="Download" i], [aria-label^="Descargar" i], [aria-label^="Download" i]').first()
    if (await boton.count()) {
      await boton.click({ timeout: 5000 }).catch(() => {})
      const d = await descarga
      if (d) return d
      throw new Error('WhatsApp no entregó el archivo. Si es viejo, puede que ya no esté en el teléfono.')
    }
  }
  const menuAbierto = () => p.locator('[role="application"], [role="menu"]').filter({ visible: true }).count()
  for (const abrir of [
    async () => {
      await sobre.hover({ timeout: 3000, force: true })
      const flecha = fila.locator('[data-icon*="chevron"], [data-icon*="down-context"], [aria-label*="menú" i], [aria-label*="context menu" i]').last()
      if (await visible(flecha, 1200)) await flecha.click({ timeout: 3000 })
    },
    () => sobre.click({ button: 'right', timeout: 3000, force: true }),
  ]) {
    await abrir().catch(() => {})
    if (await visible(opcion(), 1500)) {
      await opcion().click({ timeout: 3000 })
      const d = await descarga
      if (d) return d
      throw new Error('WhatsApp no terminó de bajarlo. Inténtalo otra vez en un momento.')
    }
    if (await menuAbierto()) {
      pistas.push(...(await p.locator('[role="application"] li, [role="menu"] [role="menuitem"]').allInnerTexts().catch(() => [])).map((t) => t.trim().slice(0, 25)))
      await p.keyboard.press('Escape') // solo con un menú abierto: sin él, Escape cierra el chat
    }
  }
  if (tipo === 'video') {
    // El visor de WhatsApp: ahí el botón de descargar siempre está a la vista.
    await sobre.click({ timeout: 3000, force: true }).catch(() => {})
    const boton = p.locator('[data-icon*="download"], [aria-label="Descargar" i], [aria-label="Download" i], [title="Descargar" i], [title="Download" i]').filter({ visible: true }).and(p.locator(':not(#main *)')).first()
    if (await visible(boton, 3000)) {
      await boton.click({ timeout: 3000 }).catch(() => {})
      const d = await descarga
      await p.keyboard.press('Escape')
      if (d) return d
    }
  }
  pistas.unshift(...(await fila.locator('[data-icon]').evaluateAll((l) => l.map((x) => x.getAttribute('data-icon'))).catch(() => [])))
  throw Object.assign(new Error('No encontré cómo descargarlo de WhatsApp; ábrelo en «Ver la página completa».'), { pistas: [...new Set(pistas)].slice(0, 40) })
}
