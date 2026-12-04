// Apps de la empresa conectadas por API: el dev da de alta la URL base, la credencial (cifrada) y una
// documentación corta de las rutas («GET /clientes?buscar=texto → lista de clientes»). El asistente las consulta
// con la herramienta api_consultar. Solo puede ir a rutas DENTRO de la URL base. Leer (GET) es libre;
// escribir (POST/PUT/PATCH/DELETE) solo si la app lo permite y siempre con el «sí» de la persona.
import { recortar } from './herramientas.js'

const METODOS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']

export function crearConectores({ db, ajustes, fetchImpl = (...a) => fetch(...a) }) {
  const fila = (id) => db.prepare('SELECT * FROM conectores WHERE id = ?').get(Number(id))
  const publico = (c) => ({
    id: c.id,
    nombre: c.nombre,
    descripcion: c.descripcion,
    base_url: c.base_url,
    cabecera: c.cabecera,
    credencial: c.credencial ? `···${ajustes.descifrarTexto(c.credencial).slice(-4)}` : '',
    documentacion: c.documentacion,
    escritura: !!c.escritura,
    para_todos: !!c.para_todos,
    puestos: db.prepare('SELECT puesto_id FROM puesto_conectores WHERE conector_id = ?').all(c.id).map((r) => r.puesto_id),
  })

  function de(usuario) {
    if (usuario.rol === 'admin' || usuario.rol === 'dev') return db.prepare('SELECT * FROM conectores ORDER BY nombre').all()
    return db
      .prepare(
        `SELECT c.* FROM conectores c WHERE c.para_todos = 1
           OR c.id IN (SELECT pc.conector_id FROM puesto_conectores pc JOIN puesto_miembros pm ON pm.puesto_id = pc.puesto_id WHERE pm.usuario_id = ?)
         ORDER BY c.nombre`,
      )
      .all(usuario.id)
  }

  async function llamar(c, { metodo = 'GET', ruta = '/', cuerpo }) {
    const m = String(metodo).toUpperCase()
    if (!METODOS.includes(m)) throw new Error(`Método no permitido: ${metodo}`)
    if (m !== 'GET' && !c.escritura) throw new Error(`La app «${c.nombre}» es de solo lectura.`)
    const base = c.base_url.replace(/\/+$/, '') + '/'
    const url = new URL(String(ruta || '').replace(/^\/+/, ''), base)
    if (!url.href.startsWith(base) && url.href !== base.slice(0, -1)) throw new Error('Esa ruta sale de la dirección de la app.')
    const cabeceras = { accept: 'application/json, text/plain;q=0.9, */*;q=0.5', 'user-agent': 'labcel-ia' }
    const cred = ajustes.descifrarTexto(c.credencial)
    if (cred) cabeceras[c.cabecera || 'Authorization'] = cred
    let body
    if (cuerpo !== undefined && cuerpo !== null && m !== 'GET') {
      body = typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo)
      cabeceras['content-type'] = 'application/json'
    }
    const r = await fetchImpl(url.href, { method: m, headers: cabeceras, body, redirect: 'manual', signal: AbortSignal.timeout(20000) })
    let texto = await r.text()
    try {
      texto = JSON.stringify(JSON.parse(texto))
    } catch {}
    return { estado: r.status, texto }
  }

  return {
    de,
    listar: () => db.prepare('SELECT * FROM conectores ORDER BY nombre').all().map(publico),
    guardar(d) {
      const nombre = String(d.nombre || '').trim()
      if (!/^[\p{L}\p{N} ._-]{2,40}$/u.test(nombre)) throw new Error('Nombre inválido (2-40 letras, números, espacios, . _ -)')
      let base
      try {
        base = new URL(String(d.base_url || '').trim())
      } catch {
        throw new Error('La URL base no es válida')
      }
      if (!/^https?:$/.test(base.protocol)) throw new Error('La URL base debe empezar con http:// o https://')
      const datos = {
        nombre,
        descripcion: String(d.descripcion || '').slice(0, 500),
        base_url: base.href.replace(/\/+$/, ''),
        cabecera: String(d.cabecera || 'Authorization').trim() || 'Authorization',
        documentacion: String(d.documentacion || '').slice(0, 6000),
        escritura: d.escritura ? 1 : 0,
        para_todos: d.para_todos ? 1 : 0,
      }
      if (!/^[A-Za-z0-9-]{1,60}$/.test(datos.cabecera)) throw new Error('Nombre de cabecera inválido')
      const previo = d.id ? fila(d.id) : null
      let credencial = previo?.credencial || ''
      if (d.credencial === null || d.borrar_credencial) credencial = ''
      else if (typeof d.credencial === 'string' && d.credencial.trim()) credencial = ajustes.cifrarTexto(d.credencial.trim())
      if (previo) {
        db.prepare(
          `UPDATE conectores SET nombre=?, descripcion=?, base_url=?, cabecera=?, credencial=?, documentacion=?, escritura=?, para_todos=? WHERE id=?`,
        ).run(datos.nombre, datos.descripcion, datos.base_url, datos.cabecera, credencial, datos.documentacion, datos.escritura, datos.para_todos, previo.id)
        return previo.id
      }
      return Number(
        db
          .prepare(`INSERT INTO conectores (nombre, descripcion, base_url, cabecera, credencial, documentacion, escritura, para_todos) VALUES (?,?,?,?,?,?,?,?)`)
          .run(datos.nombre, datos.descripcion, datos.base_url, datos.cabecera, credencial, datos.documentacion, datos.escritura, datos.para_todos).lastInsertRowid,
      )
    },
    borrar: (id) => db.prepare('DELETE FROM conectores WHERE id = ?').run(Number(id)),
    async probar(id, ruta = '/') {
      const c = fila(id)
      if (!c) throw new Error('No existe')
      const inicio = Date.now()
      const r = await llamar(c, { ruta })
      return { estado: r.estado, ms: Date.now() - inicio, muestra: r.texto.slice(0, 300) }
    },
    // Lo que usa la herramienta del asistente.
    async consultar(usuario, { conector, metodo, ruta, cuerpo }) {
      const c = de(usuario).find((x) => x.nombre.toLowerCase() === String(conector || '').toLowerCase())
      if (!c) throw new Error(`No tienes la app «${conector}». Apps disponibles: ${de(usuario).map((x) => x.nombre).join(', ') || 'ninguna'}`)
      const r = await llamar(c, { metodo, ruta, cuerpo })
      return `HTTP ${r.estado}\n${recortar(r.texto, 6000)}`
    },
    esEscritura: (metodo) => String(metodo || 'GET').toUpperCase() !== 'GET',
    // Para el system del obrero cuando su tarea usa el grupo «apis».
    textoPara(usuario) {
      return de(usuario)
        .map((c) => `### App «${c.nombre}»${c.escritura ? '' : ' (solo lectura)'}\n${c.descripcion}\n${recortar(c.documentacion, 3000)}`)
        .join('\n\n')
    },
    indicePara(usuario) {
      return de(usuario)
        .map((c) => `- ${c.nombre}: ${c.descripcion.slice(0, 160)}`)
        .join('\n')
    },
  }
}
