// Documentos (1.58): abrir y editar Word, Excel, PowerPoint, PDF… dentro de LabCel. El editor es Collabora Online, instalado en el
// mismo servidor (despliegue/instalar-documentos.sh) y escuchando solo en 127.0.0.1: la pantalla llega a él por /office/, que
// pasa por aquí y pide la sesión. Collabora pide y guarda cada archivo con el protocolo WOPI (/api/wopi/files/:id) y una llave que
// vale para UNA persona y UN documento. Las llaves van en la base: si LabCel se actualiza a media edición, lo escrito se guarda.
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

const HORAS_LLAVE = 12
const MAX_VERSIONES = 20
const CADA_VERSION_MS = 10 * 60_000
const DIAS_PAPELERA = 30
export const MAX_ARCHIVO = 100 * 1024 * 1024
const MAX_PERSONA = 2 * 1024 * 1024 * 1024
export const NUEVOS = { word: ['docx', 'Documento'], excel: ['xlsx', 'Hoja de cálculo'], powerpoint: ['pptx', 'Presentación'] }

const error = (codigo, mensaje) => Object.assign(new Error(mensaje), { codigo })
const SIN_EDITOR = 'El editor de documentos no está encendido en este servidor. Puedes descargar el archivo.'
const huella = (t) => crypto.createHash('sha256').update(String(t)).digest('hex')
export const extension = (n) => (/\.([a-z0-9]{1,8})$/i.exec(String(n)) || [])[1]?.toLowerCase() || ''
export const limpiarNombre = (n) => path.basename(String(n || '').replace(/\\/g, '/')).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().slice(-150) || 'Documento'

// Lo que el editor solo deja ver se puede pasar a uno que sí se edita (los de Mac, y el texto de un PDF como dibujo).
export const A_EDITABLE = { pdf: 'odg', pages: 'docx', wps: 'docx', wpd: 'docx', numbers: 'xlsx', key: 'pptx' }

// Lo que el editor sabe abrir, dicho por él: { docx: { ruta, editar } }. Un PDF se abre para leer y comentar (view_comment).
export function leerDescubrimiento(xml) {
  const r = {}
  for (const m of String(xml).matchAll(/<action\b([^>]*)>/g)) {
    const dato = (k) => new RegExp(`\\b${k}="([^"]*)"`).exec(m[1])?.[1] || ''
    const ext = dato('ext').toLowerCase()
    const url = dato('urlsrc').replace(/&amp;/g, '&')
    if (!ext || !url) continue
    const editar = ['edit', 'view_comment'].includes(dato('name'))
    if (r[ext]?.editar && !editar) continue
    try { r[ext] = { ruta: new URL(url, 'http://x').pathname, editar } } catch {}
  }
  return r
}

export function crearDocumentos({ db, carpeta, url = null, ahora = () => Date.now(), puerto = () => 8787 }) {
  const base = path.join(carpeta, 'documentos')
  const lugar = (id, n = 'actual') => path.join(base, String(Number(id)), String(n))
  let formatos = { hasta: 0, datos: {} }

  async function obtenerFormatos() {
    if (!url) return {}
    if (ahora() < formatos.hasta) return formatos.datos
    let datos = {}
    try {
      const r = await fetch(`${url}/office/hosting/discovery`, { signal: AbortSignal.timeout(4000) })
      if (r.ok) datos = leerDescubrimiento(await r.text())
    } catch {}
    formatos = { datos, hasta: ahora() + (Object.keys(datos).length ? 5 * 60_000 : 15_000) }
    return datos
  }

  // ---------- quién puede qué ----------
  const fila = (id) => db.prepare('SELECT d.*, u.nombre AS dueno FROM docs d JOIN usuarios u ON u.id = d.usuario_id WHERE d.id = ?').get(Number(id))
  function permiso(u, d) {
    if (!d || !u) return ''
    if (d.usuario_id === u.id) return 'dueno'
    if (d.borrado) return ''
    const c = db.prepare('SELECT escribir FROM docs_compartidos WHERE doc_id = ? AND usuario_id = ?').get(d.id, u.id)
    return c ? (c.escribir ? 'editar' : 'ver') : ''
  }
  // Uno ajeno contesta igual que uno que no existe.
  function buscar(u, id, { dueno = false, papelera = false } = {}) {
    const d = fila(id)
    const p = permiso(u, d)
    if (!p || (d.borrado && !papelera)) throw error(404, 'Ese documento no existe o ya no lo compartieron contigo')
    if (dueno && p !== 'dueno') throw error(403, 'Solo quien lo subió puede hacer eso')
    return { d, p }
  }
  const publicar = (d, p) => ({
    id: d.id, nombre: d.nombre, ext: extension(d.nombre), bytes: d.bytes, modificado: d.modificado, por: d.por || '', dueno: d.dueno, permiso: p,
    ...(d.borrado && { borrado: d.borrado }),
    ...(p === 'dueno' && { compartido: db.prepare('SELECT c.usuario_id AS id, u.nombre, c.escribir FROM docs_compartidos c JOIN usuarios u ON u.id = c.usuario_id WHERE c.doc_id = ? ORDER BY u.nombre').all(d.id) }),
  })

  function lista(u) {
    const q = `SELECT d.*, u.nombre AS dueno, (SELECT nombre FROM usuarios WHERE id = d.modificado_por) AS por FROM docs d JOIN usuarios u ON u.id = d.usuario_id`
    return [
      ...db.prepare(`${q} WHERE d.usuario_id = ?`).all(u.id),
      ...db.prepare(`${q} JOIN docs_compartidos c ON c.doc_id = d.id WHERE c.usuario_id = ? AND d.borrado = 0`).all(u.id),
    ].map((d) => publicar(d, permiso(u, d))).sort((a, b) => b.modificado - a.modificado)
  }

  // ---------- guardar ----------
  function crear(u, nombre, buf) {
    if (buf.length > MAX_ARCHIVO) throw error(413, 'El archivo pesa más de 100 MB')
    const lleva = db.prepare('SELECT COALESCE(SUM(bytes), 0) AS n FROM docs WHERE usuario_id = ?').get(u.id).n
    if (lleva + buf.length > MAX_PERSONA) throw error(413, 'Ya llenaste tus 2 GB de documentos. Borra alguno que no uses.')
    const id = Number(db.prepare('INSERT INTO docs (usuario_id, nombre, bytes, modificado, modificado_por) VALUES (?, ?, ?, ?, ?)').run(u.id, limpiarNombre(nombre), buf.length, ahora(), u.id).lastInsertRowid)
    fs.mkdirSync(path.join(base, String(id)), { recursive: true })
    fs.writeFileSync(lugar(id), buf)
    return publicar(fila(id), 'dueno')
  }
  const versionesDe = (id) => {
    try {
      return fs.readdirSync(path.join(base, String(Number(id)))).filter((x) => /^v\d+$/.test(x)).map((x) => Number(x.slice(1))).sort((a, b) => b - a)
    } catch { return [] }
  }
  // Antes de cambiarlo queda una copia de como estaba (una cada 10 minutos como mucho, las 20 más nuevas).
  function guardar(d, usuarioId, buf, { siempre = false } = {}) {
    const vs = versionesDe(d.id)
    if (d.bytes && fs.existsSync(lugar(d.id)) && (siempre || !vs.length || ahora() - vs[0] > CADA_VERSION_MS)) {
      fs.copyFileSync(lugar(d.id), lugar(d.id, `v${Math.max(ahora(), (vs[0] || 0) + 1)}`))
      for (const v of versionesDe(d.id).slice(MAX_VERSIONES)) fs.rmSync(lugar(d.id, `v${v}`), { force: true })
    }
    const nuevo = lugar(d.id, `nuevo-${crypto.randomBytes(4).toString('hex')}`)
    fs.writeFileSync(nuevo, buf)
    fs.renameSync(nuevo, lugar(d.id)) // de un golpe: nunca queda un archivo a medias
    const cuando = Math.max(ahora(), d.modificado + 1)
    db.prepare('UPDATE docs SET bytes = ?, modificado = ?, modificado_por = ? WHERE id = ?').run(buf.length, cuando, usuarioId, d.id)
    return cuando
  }

  // ---------- pasar a otro tipo (y los que nacen en blanco: un archivo vacío convertido a su mismo tipo) ----------
  async function pasarA(ext, nombre, buf) {
    if (!url) throw error(503, SIN_EDITOR)
    const f = new FormData()
    f.append('data', new Blob([buf]), `archivo.${extension(nombre)}`)
    let r
    try { r = await fetch(`${url}/office/cool/convert-to/${ext}`, { method: 'POST', body: f, signal: AbortSignal.timeout(90_000) }) } catch { throw error(503, SIN_EDITOR) }
    const sale = r.ok ? Buffer.from(await r.arrayBuffer()) : null
    if (!sale?.length) throw error(422, 'No se pudo convertir ese archivo. Puede estar dañado o tener contraseña.')
    return sale
  }
  async function nuevo(u, tipo, nombre) {
    const n = NUEVOS[tipo]
    if (!n) throw error(400, 'Elige Word, Excel o PowerPoint')
    return crear(u, `${String(nombre || '').trim() || n[1]}.${n[0]}`, await pasarA(n[0], `x.${n[0]}`, Buffer.alloc(0)))
  }
  async function editable(u, id) {
    const { d } = buscar(u, id)
    const ext = A_EDITABLE[extension(d.nombre)]
    if (!ext) throw error(400, 'Ese archivo no hace falta convertirlo')
    return crear(u, d.nombre.replace(/\.[^.]+$/, `${ext === 'odg' ? ' (para editar)' : ''}.${ext}`), await pasarA(ext, d.nombre, fs.readFileSync(lugar(d.id))))
  }
  async function enPdf(u, id) {
    const { d } = buscar(u, id)
    return { nombre: d.nombre.replace(/( \(para editar\))?\.[^.]+$/, '.pdf'), buf: await pasarA('pdf', d.nombre, fs.readFileSync(lugar(d.id))) }
  }

  // ---------- abrir ----------
  async function abrir(u, id) {
    const { d, p } = buscar(u, id)
    const todos = await obtenerFormatos()
    if (!Object.keys(todos).length) throw error(503, SIN_EDITOR)
    const f = todos[extension(d.nombre)]
    if (!f) throw error(415, `Este tipo de archivo (.${extension(d.nombre) || '?'}) no se puede abrir aquí. Puedes descargarlo.`)
    const llave = crypto.randomBytes(32).toString('hex')
    const vence = ahora() + HORAS_LLAVE * 3600_000
    db.prepare('DELETE FROM docs_llaves WHERE vence < ?').run(ahora())
    db.prepare('INSERT INTO docs_llaves (huella, doc_id, usuario_id, vence) VALUES (?, ?, ?, ?)').run(huella(llave), d.id, u.id, vence)
    const src = `http://127.0.0.1:${puerto()}/api/wopi/files/${d.id}`
    return { accion: `${f.ruta}?WOPISrc=${encodeURIComponent(src)}&lang=es-MX&closebutton=0`, llave, vence, nombre: d.nombre, editar: f.editar && p !== 'ver' }
  }
  // La llave dice quién y cuál, pero el permiso se mira cada vez: si se deja de compartir, ya no guarda ni lee.
  function deLlave(id, llave) {
    const l = db.prepare('SELECT * FROM docs_llaves WHERE huella = ? AND doc_id = ? AND vence > ?').get(huella(llave || ''), Number(id), ahora())
    const u = l && db.prepare('SELECT id, nombre FROM usuarios WHERE id = ?').get(l.usuario_id)
    const d = l && fila(id)
    const p = permiso(u, d)
    if (!p || d.borrado) throw error(401, 'Llave del documento vencida')
    return { d, u, escribir: p !== 'ver' }
  }
  const fecha = (ms) => new Date(ms).toISOString()
  const wopi = {
    async info(id, llave) {
      const { d, u, escribir } = deLlave(id, llave)
      const editable = escribir && (await obtenerFormatos())[extension(d.nombre)]?.editar !== false
      return {
        BaseFileName: d.nombre, Size: d.bytes, OwnerId: String(d.usuario_id), UserId: String(u.id), UserFriendlyName: u.nombre, LastModifiedTime: fecha(d.modificado),
        UserCanWrite: editable, UserCanNotWriteRelative: true, SupportsUpdate: true, SupportsLocks: false, EnableOwnerTermination: false, HideUserList: 'desktop', DisableInactiveMessages: false,
      }
    },
    leer: (id, llave) => fs.readFileSync(lugar(deLlave(id, llave).d.id)),
    // `antes` = la fecha que el editor cree que tiene el archivo; si cambió por fuera (se regresó una versión), él pregunta qué hacer.
    guardar(id, llave, buf, antes) {
      const { d, u, escribir } = deLlave(id, llave)
      if (!escribir) throw error(403, 'Este documento es solo para ver')
      if (!buf.length) throw error(400, 'Llegó vacío')
      if (antes && Date.parse(antes) !== d.modificado) return { choque: true }
      return { LastModifiedTime: fecha(guardar(d, u.id, buf)) }
    },
  }

  // ---------- lo demás ----------
  const compartir = (u, id, usuarioId, como) => {
    const { d } = buscar(u, id, { dueno: true })
    const otro = db.prepare('SELECT id FROM usuarios WHERE id = ?').get(Number(usuarioId))
    if (!otro || otro.id === u.id) throw error(400, 'Elige a otra persona del equipo')
    if (como === 'no') db.prepare('DELETE FROM docs_compartidos WHERE doc_id = ? AND usuario_id = ?').run(d.id, otro.id)
    else db.prepare('INSERT INTO docs_compartidos (doc_id, usuario_id, escribir) VALUES (?, ?, ?) ON CONFLICT(doc_id, usuario_id) DO UPDATE SET escribir = excluded.escribir').run(d.id, otro.id, como === 'editar' ? 1 : 0)
    return publicar(fila(d.id), 'dueno')
  }
  function renombrar(u, id, nombre) {
    const { d } = buscar(u, id, { dueno: true })
    const ext = extension(d.nombre)
    const n = limpiarNombre(nombre)
    db.prepare('UPDATE docs SET nombre = ? WHERE id = ?').run(ext && extension(n) !== ext ? `${n}.${ext}` : n, d.id) // el tipo no cambia por el nombre
    return publicar(fila(d.id), 'dueno')
  }
  const papelera = (u, id, si) => {
    const { d } = buscar(u, id, { dueno: true, papelera: true })
    db.prepare('UPDATE docs SET borrado = ? WHERE id = ?').run(si ? ahora() : 0, d.id)
  }
  const versiones = (u, id) => versionesDe(buscar(u, id).d.id).map((v) => ({ v, bytes: fs.statSync(lugar(id, `v${v}`)).size }))
  function archivo(u, id, v) {
    const { d } = buscar(u, id)
    if (v && !versionesDe(d.id).includes(Number(v))) throw error(404, 'Esa versión ya no está')
    return { nombre: d.nombre, ruta: lugar(d.id, v ? `v${Number(v)}` : 'actual') }
  }
  function regresar(u, id, v) {
    const { d, p } = buscar(u, id)
    if (p === 'ver') throw error(403, 'Este documento es solo para ver')
    guardar(d, u.id, fs.readFileSync(archivo(u, id, v).ruta), { siempre: true })
    return publicar(fila(d.id), p)
  }
  // Lo que lleva 30 días en la papelera se borra de verdad, y también los archivos de una persona que ya no existe.
  function limpiar() {
    db.prepare('DELETE FROM docs WHERE borrado > 0 AND borrado < ?').run(ahora() - DIAS_PAPELERA * 86400_000)
    if (!fs.existsSync(base)) return
    for (const x of fs.readdirSync(base)) if (/^\d+$/.test(x) && !fila(x)) fs.rmSync(path.join(base, x), { recursive: true, force: true })
  }

  // ---------- paso hacia el editor ----------
  // Solo lo que la pantalla necesita, y solo con documentos de LabCel: nada de convertir archivos sueltos ni su consola.
  function permitida(ruta) {
    if (!/^\/office\/(browser|cool)\//.test(ruta) || /^\/office\/cool\/(convert-to|adminws|getMetrics|extract|transform)/i.test(ruta)) return false
    let t = ruta
    try { t = decodeURIComponent(decodeURIComponent(ruta)) } catch { return false }
    return !/\.\.\//.test(t.split('?')[0]) && [...t.matchAll(/https?:\/\/[^\s?&]+/g)].every((m) => m[0].startsWith(`http://127.0.0.1:${puerto()}/api/wopi/files/`))
  }
  const cabecerasPara = (req) => {
    const { cookie, ...c } = req.headers // la sesión de LabCel no le toca al editor
    return c
  }
  function pasar(req, res) {
    if (!url || !permitida(req.url)) return res.writeHead(404).end('No existe')
    const u = new URL(url)
    const r = http.request({ host: u.hostname, port: u.port, method: req.method, path: req.url, headers: cabecerasPara(req) }, (x) => {
      res.writeHead(x.statusCode, x.headers)
      x.pipe(res)
    })
    r.on('error', () => (res.headersSent ? res.destroy() : res.writeHead(502).end('El editor no contestó')))
    res.on('close', () => r.destroy())
    req.pipe(r)
  }
  function pasarVivo(req, socket, cabeza) {
    if (!url || !permitida(req.url)) return socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')
    const u = new URL(url)
    const r = http.request({ host: u.hostname, port: u.port, method: 'GET', path: req.url, headers: cabecerasPara(req) })
    const cerrar = () => (r.destroy(), socket.destroy())
    r.on('upgrade', (x, otro, primero) => {
      const lineas = []
      for (let i = 0; i < x.rawHeaders.length; i += 2) lineas.push(`${x.rawHeaders[i]}: ${x.rawHeaders[i + 1]}`)
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lineas.join('\r\n')}\r\n\r\n`)
      if (primero.length) socket.write(primero)
      if (cabeza.length) otro.write(cabeza)
      socket.setNoDelay(true)
      otro.setNoDelay(true)
      socket.pipe(otro).pipe(socket)
      for (const [a, b] of [[socket, otro], [otro, socket]]) a.on('error', () => b.destroy()).on('close', () => b.destroy())
    })
    r.on('response', cerrar)
    r.on('error', cerrar)
    socket.on('error', cerrar)
    r.end()
  }

  return { lista, crear, nuevo, editable, enPdf, abrir, wopi, compartir, renombrar, papelera, versiones, archivo, regresar, limpiar, pasar, pasarVivo, obtenerFormatos, permitida }
}
