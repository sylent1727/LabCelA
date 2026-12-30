// El punto de venta de las tiendas (1.54): ya viene con su dirección y su documentación; un administrador solo pega la llave de
// lectura. Se guarda como una app más (`conectores`), siempre de solo lectura, y se da por puesto como las demás.
// La dirección es fija a propósito: dar de alta una app con OTRA dirección sigue siendo cosa de Modo dev.
import { camposDe } from './conectores.js'

export const PUNTO_VENTA = {
  nombre: 'Punto de venta',
  descripcion: 'Ventas, cortes de caja, inventario y movimientos de las sucursales (Aguascalientes, Tepic, Ixtlán…). Úsalo para «cuánto se vendió», «el corte de ayer», «ventas de ags».',
  base_url: 'https://api.169-58-195-69.nip.io/api/lectura',
  cabecera: 'x-api-key',
  documentacion: `Solo GET. Fechas AAAA-MM-DD (la de hoy viene en la pregunta; «ayer» es un día antes).
GET /indice → TODO lo disponible: colecciones, consultas de la app (ahí están los cortes) y registros, con sus parámetros. Empieza por aquí si no sabes qué colección lleva el dato.
GET /<colección>?desde=AAAA-MM-DD&hasta=AAAA-MM-DD&orden=desc&limit=50&contar=1 → registros de una colección (contar=1 agrega el total).
GET /sale?desde=…&hasta=…&orden=desc&contar=1 → ventas. franchiseLocation es el id de la sucursal.
GET /cashsession?desde=…&hasta=…&campoFecha=closeDateTime&orden=desc&limit=50&contar=1 → cortes (cierres de caja) del día en que se cerraron.
GET /franchiselocation?limit=100 → sucursales (name y _id).
EQUIVALENCIAS (si piden las tablas de «la oficina», el dato está aquí): cruce_cortes = /cashsession; pv_cierre = closing_cash_mxn (efectivo de cierre); pv_tarjeta = card_amount; tabla ventas = /sale.
En /sale, «concept» es el tipo: CashSale = contado, Liquidation = liquidación, Hitch = enganche, Parciality = abono, Accessory = accesorio, Other = otro. «finance» es la financiera: Payjoy, Lespago. Para un tipo usa el filtro {"concept":"Hitch"}, y agrupa por franchiseLocation,finance. Di cuántos son y cuánto suman (amount).
Puede haber dos cortes de la misma sucursal el mismo día: dilo y enséñalos por separado. La bitácora y las decisiones de David no están en esta app: haz lo demás y di que eso faltó.
GET /logventa?orden=desc&limit=50 → log de ventas.
GET /historialventa?desde=AAAA-MM-DDT00:00:00Z&limit=200 → cambios de las ventas (fechas en UTC; sigue con after=nextAfter).
GET /solicitudcorreccion?desde=…&campoFecha=actualizada_en → solicitudes de corrección.
Para contar o sumar (ventas del día, por sucursal, por vendedor) usa api_sumar con esas mismas rutas: revisa todas las páginas. Para una sola sucursal, filtro {"franchiseLocation":"<su id>"}; para comparar, agrupa por franchiseLocation.
Si abajo ya vienen las SUCURSALES y los CAMPOS, úsalos: no pidas /indice, /franchiselocation ni un registro de muestra. Junta en una misma vuelta todas las consultas que necesites. Si dos sucursales se parecen, di cuál usaste.
«ags» es Aguascalientes. Di siempre de qué fechas y de qué sucursal es el dato, y no compartas teléfonos ni datos de clientes si no los piden.`,
}

// Una pregunta de ventas, cortes o inventario que solo consulta: va directo a la app, sin gastar una vuelta en clasificarla.
export const PREGUNTA_DE_VENTAS = (t) =>
  t.length < 300 &&
  /(?<!\p{L})(ventas?|vend(i[oó]|ieron|imos|ido|e|en)|cortes?|inventario|existencias?|punto de venta)(?!\p{L})/iu.test(t) &&
  /(cu[aá]nt|qu[eé]|cu[aá]l|qui[eé]n|\b(total|dame|dime|hubo|fue|fueron|hay|de cu[aá]ndo|ind[ií]ca\w*|mu[eé]stra\w*|p[aá]same|ens[eé][nñ]a\w*)(?!\p{L}))/iu.test(t) &&
  !/\b(manda|m[aá]nda|env[ií]a|escr[ií]be|cr[eé]a|programa|av[ií]sa|publica|genera|haz|hazme|imagen|foto|excel|archivo|whats\w*|correo|grupos?|chats?|bots?|facebook|marketplace|internet|navegador|ventanas?|recu[eé]rda)/i.test(t)

export const HABLA_DE_VENTAS = /(?<!\p{L})(ventas?|vend(i[oó]|ieron|imos|ido)|cortes?|inventario|existencias?|punto de venta|cruce_cortes|pv_\w+)(?!\p{L})/iu

// Las sucursales y cómo se llaman los campos (solo los nombres, ningún dato): lo que la IA tenía que averiguar en cada pregunta.
async function loDeSiempre(pedir) {
  const lista = async (ruta) => {
    const r = await pedir(ruta)
    const j = r.estado === 200 ? JSON.parse(r.texto) : null
    return Array.isArray(j) ? j : Object.values(j || {}).find((x) => Array.isArray(x)) || []
  }
  const [sucursales, ventas, cortes] = await Promise.all(['franchiselocation?limit=100', 'sale?orden=desc&limit=1', 'cashsession?orden=desc&limit=1'].map((r) => lista(r).catch(() => [])))
  if (!sucursales.length) throw new Error('sin sucursales')
  const campos = (l) => [...new Set(camposDe(l[0]))].slice(0, 80).join(', ')
  return [
    `SUCURSALES (nombre = id): ${sucursales.filter((s) => s.name && s._id).map((s) => `${String(s.name).slice(0, 50)} = ${s._id}`).join('; ')}`,
    ventas.length && `CAMPOS de /sale: ${campos(ventas)}`,
    cortes.length && `CAMPOS de /cashsession: ${campos(cortes)}`,
  ].filter(Boolean).join('\n')
}

export function crearPuntoVenta({ db, conectores }) {
  const mio = () => conectores.listar().find((c) => c.base_url === PUNTO_VENTA.base_url)
  conectores.anotar(PUNTO_VENTA.base_url, loDeSiempre)
  // La documentación mejora con cada versión: la guardada se pone al día sola.
  const ya = mio()
  if (ya && ya.documentacion !== PUNTO_VENTA.documentacion) conectores.guardar({ ...PUNTO_VENTA, nombre: ya.nombre, id: ya.id, escritura: false, para_todos: ya.para_todos })
  return {
    estado() {
      const c = mio()
      return { conectado: !!c?.credencial, id: c?.id ?? null, nombre: c?.nombre || PUNTO_VENTA.nombre, para_todos: !!c?.para_todos, puestos: c?.puestos || [] }
    },
    // Quién lo puede consultar: por = todos | admin | puesto | persona | '' (nadie se lo ha dado).
    personas() {
      const c = mio()
      return db.prepare('SELECT * FROM usuarios ORDER BY nombre').all().map((u) => {
        const suyo = !!c && !!db.prepare('SELECT 1 FROM usuario_conectores WHERE usuario_id = ? AND conector_id = ?').get(u.id, c.id)
        const puede = !!c && conectores.de(u).some((x) => x.id === c.id)
        return { id: u.id, nombre: u.nombre, por: !puede ? '' : u.rol !== 'miembro' ? 'admin' : c.para_todos ? 'todos' : suyo ? 'persona' : 'puesto' }
      })
    },
    darA(usuarioId, dar) {
      const c = mio()
      if (!c?.credencial) throw new Error('Primero conecta el punto de venta con su llave.')
      const u = db.prepare('SELECT id, usuario FROM usuarios WHERE id = ?').get(Number(usuarioId))
      if (!u) throw new Error('No existe esa persona')
      if (dar) db.prepare('INSERT OR IGNORE INTO usuario_conectores (usuario_id, conector_id) VALUES (?, ?)').run(u.id, c.id)
      else db.prepare('DELETE FROM usuario_conectores WHERE usuario_id = ? AND conector_id = ?').run(u.id, c.id)
      return { app: c.nombre, usuario: u.usuario }
    },
    // La llave se prueba ANTES de guardarla.
    async conectar(llave) {
      const credencial = String(llave || '').trim()
      if (!/^[\x21-\x7e]{16,200}$/.test(credencial)) throw new Error('Pega la llave completa, sin espacios.')
      const r = await conectores.verificar({ ...PUNTO_VENTA, credencial }, '/indice').catch(() => null)
      if (!r) throw new Error('El punto de venta no contestó. Inténtalo otra vez en un momento.')
      if (r.estado === 401 || r.estado === 403) throw new Error('El punto de venta no aceptó esa llave.')
      if (r.estado !== 200) throw new Error(`El punto de venta contestó con un error (${r.estado}).`)
      const c = mio()
      conectores.olvidarNota(PUNTO_VENTA.base_url)
      conectores.guardar({ ...PUNTO_VENTA, nombre: c?.nombre || PUNTO_VENTA.nombre, id: c?.id, credencial, escritura: false, para_todos: !!c?.para_todos })
      return this.estado()
    },
  }
}
