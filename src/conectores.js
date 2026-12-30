// Apps de la empresa conectadas por API: el dev da de alta la URL base, la credencial (cifrada) y una
// documentación corta de las rutas («GET /clientes?buscar=texto → lista de clientes»). El asistente las consulta
// con la herramienta api_consultar. Solo puede ir a rutas DENTRO de la URL base. Leer (GET) es libre;
// escribir (POST/PUT/PATCH/DELETE) solo si la app lo permite y siempre con el «sí» de la persona.
import { recortar } from './herramientas.js'

const plano = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
// «total», «sucursal.nombre» o «productos.precio» (una lista dentro del registro): siempre regresa una lista de valores.
const valores = (o, campo) => String(campo).split('.').reduce((l, k) => l.flatMap((x) => (x && typeof x === 'object' ? (Array.isArray(x[k]) ? x[k] : [x[k]]) : [])), [o]).filter((x) => x !== undefined && x !== null)
const numero = (x) => (typeof x === 'number' ? x : typeof x === 'string' && /^-?\$?\s?-?[\d,]*\.?\d+$/.test(x.trim()) ? Number(x.replace(/[$,\s]/g, '')) : NaN)
export const camposDe = (o, antes = '', nivel = 0) => Object.entries(o || {}).flatMap(([k, v]) => {
  const x = Array.isArray(v) ? v[0] : v
  return x && typeof x === 'object' && nivel < 2 ? camposDe(x, `${antes}${k}.`, nivel + 1) : [antes + k]
})
// La lista de registros de una respuesta: la respuesta misma o su lista más larga.
const listaDe = (j) => (Array.isArray(j) ? j : Object.values(j || {}).filter((v) => Array.isArray(v) && (!v.length || typeof v[0] === 'object')).sort((a, b) => b.length - a.length)[0])

const METODOS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']

// De una respuesta larga, solo los registros que mencionan alguna de esas palabras (1.57). '' = no se pudo o no se pidió.
function quedarse(texto, buscar) {
  const palabras = plano(buscar).split(/[\s,]+/).filter((x) => x.length > 1)
  if (!palabras.length) return ''
  let j
  try { j = JSON.parse(texto) } catch { return '' }
  const listas = Array.isArray(j) ? [['registros', j]] : Object.entries(j || {}).filter(([, v]) => Array.isArray(v))
  if (!listas.length) return ''
  const sale = listas.map(([k, l]) => [k, l.length, l.filter((x) => { const t = plano(typeof x === 'object' ? JSON.stringify(x) : x); return palabras.some((p) => t.includes(p)) })])
  const n = sale.reduce((a, x) => a + x[2].length, 0)
  return `Con «${buscar}»: ${n} de ${sale.reduce((a, x) => a + x[1], 0)} registros de esta página.${j.nextAfter ? ` Hay más páginas: after=${j.nextAfter}` : ''}\n${sale.filter((x) => x[2].length).map(([k, , l]) => `${k}: ${JSON.stringify(l)}`).join('\n')}`
}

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
           OR c.id IN (SELECT conector_id FROM usuario_conectores WHERE usuario_id = ?)
         ORDER BY c.nombre`,
      )
      .all(usuario.id, usuario.id)
  }

  // Lo que conviene saber de una app sin que la IA lo tenga que averiguar cada vez (1.54.1), p. ej. sus sucursales. Se
  // refresca cada 6 horas; si falla, la app sirve igual y se reintenta a los 5 minutos.
  const notas = new Map() // base_url -> { traer, texto, hasta, yendo }
  function refrescar(c) {
    const n = c.credencial && notas.get(c.base_url)
    if (!n || n.yendo || Date.now() < n.hasta) return n?.yendo
    n.yendo = Promise.resolve().then(() => n.traer((ruta) => llamar(c, { ruta }))).then(
      (t) => ((n.texto = String(t || '').slice(0, 9000)), (n.hasta = Date.now() + 6 * 3600e3)),
      () => (n.hasta = Date.now() + 300e3),
    ).finally(() => (n.yendo = null))
    return n.yendo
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
    async consultar(usuario, { conector, metodo, ruta, cuerpo, buscar = '' }) {
      const c = de(usuario).find((x) => x.nombre.toLowerCase() === String(conector || '').toLowerCase())
      if (!c) throw new Error(`No tienes la app «${conector}». Apps disponibles: ${de(usuario).map((x) => x.nombre).join(', ') || 'ninguna'}`)
      const r = await llamar(c, { metodo, ruta, cuerpo })
      return `HTTP ${r.estado}\n${recortar((r.estado === 200 && quedarse(r.texto, buscar)) || r.texto, 6000)}`
    },
    // Prueba una dirección con su llave sin guardar nada.
    verificar: (d, ruta) => llamar({ ...d, credencial: ajustes.cifrarTexto(d.credencial), escritura: 0 }, { ruta }),
    // Cuenta, suma y agrupa TODOS los registros de una consulta (1.54): la IA no puede sumar bien una lista recortada.
    async sumar(usuario, { conector, ruta, sumar = '', agrupar = '', filtro }, { maxPaginas = 40, maxMs = 60000 } = {}) {
      const c = de(usuario).find((x) => x.nombre.toLowerCase() === String(conector || '').toLowerCase())
      if (!c) throw new Error(`No tienes la app «${conector}». Apps disponibles: ${de(usuario).map((x) => x.nombre).join(', ') || 'ninguna'}`)
      const lista = (x) => (Array.isArray(x) ? x : String(x || '').split(',')).map((y) => String(y).trim()).filter(Boolean)
      const [campos, grupos] = [lista(sumar), lista(agrupar).slice(0, 2)]
      if (typeof filtro === 'string' && filtro.trim()) {
        try { filtro = JSON.parse(filtro) } catch { throw new Error('El filtro debe ser JSON, p. ej. {"sucursal":"Centro"}') }
      }
      const filtros = Object.entries(filtro && typeof filtro === 'object' ? filtro : {})
      const fin = Date.now() + maxMs
      const [todos, vistas] = [[], new Set()]
      let [sigue, total, faltan] = ['', null, false]
      for (let i = 0; ; i++) {
        const u = new URL(String(ruta || '').replace(/^\/+/, ''), 'http://x/')
        if (sigue) u.searchParams.set('after', sigue)
        const r = await llamar(c, { ruta: (u.pathname + u.search).slice(1) })
        if (r.estado !== 200) {
          if (!i) return `HTTP ${r.estado}\n${recortar(r.texto, 1500)}`
          faltan = true
          break
        }
        let j
        try { j = JSON.parse(r.texto) } catch { throw new Error('Esa ruta no regresa datos que se puedan sumar.') }
        const l = listaDe(j)
        if (!l) throw new Error(`Esa ruta no regresa una lista. Trae: ${Object.keys(j || {}).slice(0, 20).join(', ')}`)
        todos.push(...l)
        total ??= [j.total, j.count, j.totalCount].find((x) => Number.isFinite(x)) ?? null
        const n = j.nextAfter ? String(j.nextAfter) : ''
        if (!n || !l.length || vistas.has(n)) break
        vistas.add((sigue = n))
        if (i + 1 >= maxPaginas || Date.now() > fin || todos.length > 50000) { faltan = true; break }
      }
      if (total !== null && todos.length < total) faltan = true
      const cuadran = todos.filter((o) => filtros.every(([k, v]) => valores(o, k).some((x) => (typeof x === 'object' ? plano(JSON.stringify(x)) : plano(x)).includes(plano(v)))))
      const suma = (l) => campos.map((k) => {
        const n = l.flatMap((o) => valores(o, k).map(numero)).filter(Number.isFinite)
        return `${k} = ${n.length ? (Math.round(n.reduce((a, b) => a + b, 0) * 100) / 100).toLocaleString('en-US') : 'sin números'}`
      })
      const partes = [
        faltan
          ? `INCOMPLETO: solo revisé ${todos.length}${total !== null ? ` de ${total}` : ''} registros. Agrega limit más grande o pide menos días, y no des estos totales como definitivos.`
          : `Completo: ${todos.length} registros revisados.`,
        ...(filtros.length ? [`Con el filtro ${JSON.stringify(Object.fromEntries(filtros))}: ${cuadran.length}`] : []),
        ...(campos.length ? [`SUMA: ${suma(cuadran).join(' · ')}`] : []),
      ]
      if (grupos.length) {
        const g = new Map()
        for (const o of cuadran) {
          const k = grupos.map((x) => valores(o, x).map((y) => (typeof y === 'object' ? JSON.stringify(y).slice(0, 60) : String(y))).join('/') || '(vacío)').join(' · ')
          g.set(k, [...(g.get(k) || []), o])
        }
        const orden = [...g].sort((a, b) => b[1].length - a[1].length)
        partes.push(`POR ${grupos.join(' y ')}:`, ...orden.slice(0, 60).map(([k, l]) => `- ${k}: ${l.length} registros${campos.length ? ` · ${suma(l).join(' · ')}` : ''}`), ...(orden.length > 60 ? [`(y ${orden.length - 60} grupos más)`] : []))
      }
      if (todos.length) partes.push(`Campos de cada registro: ${[...new Set(camposDe(todos[0]))].slice(0, 90).join(', ')}`)
      return partes.join('\n')
    },
    esEscritura: (metodo) => String(metodo || 'GET').toUpperCase() !== 'GET',
    anotar: (base_url, traer) => notas.set(base_url, { traer, texto: '', hasta: 0, yendo: null }),
    olvidarNota: (base_url) => notas.has(base_url) && Object.assign(notas.get(base_url), { texto: '', hasta: 0 }),
    // Espera un poco a que estén las notas (solo la primera vez).
    listas: (usuario, ms = 4000) => {
      const van = de(usuario).filter((c) => !notas.get(c.base_url)?.texto).map(refrescar).filter(Boolean)
      return van.length ? Promise.race([Promise.all(van), new Promise((r) => setTimeout(r, ms).unref())]) : Promise.resolve()
    },
    // Para el system del obrero cuando su tarea usa el grupo «apis».
    textoPara(usuario) {
      return de(usuario)
        .map((c) => `### App «${c.nombre}»${c.escritura ? '' : ' (solo lectura)'}\n${c.descripcion}\n${recortar(c.documentacion, 5000)}${notas.get(c.base_url)?.texto ? `\n${notas.get(c.base_url).texto}` : ''}`)
        .join('\n\n')
    },
    indicePara(usuario) {
      de(usuario).forEach(refrescar) // de una vez, mientras se clasifica la pregunta
      return de(usuario)
        .map((c) => `- ${c.nombre}: ${c.descripcion.slice(0, 160)}`)
        .join('\n')
    },
  }
}
