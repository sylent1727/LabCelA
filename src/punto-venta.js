// El punto de venta de las tiendas (1.54): ya viene con su dirección y su documentación; un administrador solo pega la llave de
// lectura. Se guarda como una app más (`conectores`), siempre de solo lectura, y se da por puesto como las demás.
// La dirección es fija a propósito: dar de alta una app con OTRA dirección sigue siendo cosa de Modo dev.
export const PUNTO_VENTA = {
  nombre: 'Punto de venta',
  descripcion: 'Ventas, cortes de caja, inventario y movimientos de las sucursales (Aguascalientes, Tepic, Ixtlán…). Úsalo para «cuánto se vendió», «el corte de ayer», «ventas de ags».',
  base_url: 'https://api.169-58-195-69.nip.io/api/lectura',
  cabecera: 'x-api-key',
  documentacion: `Solo GET. Fechas AAAA-MM-DD (la de hoy viene en la pregunta; «ayer» es un día antes).
GET /indice → TODO lo disponible: colecciones, consultas de la app (ahí están los cortes) y registros, con sus parámetros. Empieza por aquí si no sabes qué colección lleva el dato.
GET /<colección>?desde=AAAA-MM-DD&hasta=AAAA-MM-DD&orden=desc&limit=50&contar=1 → registros de una colección (contar=1 agrega el total).
GET /sale?desde=…&hasta=…&orden=desc&contar=1 → ventas.
GET /logventa?orden=desc&limit=50 → log de ventas.
GET /historialventa?desde=AAAA-MM-DDT00:00:00Z&limit=200 → cambios de las ventas (fechas en UTC; sigue con after=nextAfter).
GET /solicitudcorreccion?desde=…&campoFecha=actualizada_en → solicitudes de corrección.
Para contar o sumar (ventas del día, por sucursal, por vendedor) usa api_sumar con esas mismas rutas: revisa todas las páginas. Primero mira un registro con limit=1 para saber cómo se llaman los campos de la sucursal y del total.
«ags» es Aguascalientes. Di siempre de qué fechas y de qué sucursal es el dato, y no compartas teléfonos ni datos de clientes si no los piden.`,
}

export function crearPuntoVenta({ conectores }) {
  const mio = () => conectores.listar().find((c) => c.base_url === PUNTO_VENTA.base_url)
  return {
    estado() {
      const c = mio()
      return { conectado: !!c?.credencial, id: c?.id ?? null, nombre: c?.nombre || PUNTO_VENTA.nombre, para_todos: !!c?.para_todos, puestos: c?.puestos || [] }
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
      conectores.guardar({ ...PUNTO_VENTA, nombre: c?.nombre || PUNTO_VENTA.nombre, id: c?.id, credencial, escritura: false, para_todos: !!c?.para_todos })
      return this.estado()
    },
  }
}
