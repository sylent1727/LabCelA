// Conector de claude.ai (MCP por HTTP, JSON-RPC sin flujo): en claude.ai → Personalizar → Conectores → Agregar
// conector personalizado → https://<servidor>/api/mcp/<llave ca_…>. Así el Claude normal puede buscar en el
// conocimiento de LabCel y guardar ahí lo que se decida («guarda esto en LabCel»), sin exportar .zip.
// Todo lo que se guarda pasa por taparSecretos (agregarDocumento).
import { buscar, agregarDocumento, paquetesDe } from './conocimiento.js'
import { marcarUso } from './conexiones.js'

const VERSIONES = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

const HERRAMIENTAS = [
  {
    name: 'buscar_en_labcel',
    title: 'Buscar en LabCel IA',
    description:
      'Busca en el conocimiento del equipo de LabCel (chats de Claude Code y claude.ai, documentos, precios, procesos). Úsala antes de contestar algo sobre cómo trabaja la empresa.',
    inputSchema: { type: 'object', properties: { consulta: { type: 'string', description: 'Qué buscar, en pocas palabras' } }, required: ['consulta'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'guardar_en_labcel',
    title: 'Guardar en LabCel IA',
    description:
      'Guarda una nota en el conocimiento del equipo de LabCel (decisiones, procesos, precios, resúmenes de esta conversación). Escribe la nota completa y clara, para que la entienda alguien que no vio esta plática. Si ya existe una nota con el mismo título en ese paquete, se reemplaza.',
    inputSchema: {
      type: 'object',
      properties: {
        titulo: { type: 'string', description: 'Título corto y claro' },
        texto: { type: 'string', description: 'La nota completa' },
        paquete: { type: 'string', description: 'Nombre del paquete (opcional; si no, el de esta conexión). Ver ver_paquetes.' },
      },
      required: ['titulo', 'texto'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'ver_paquetes',
    title: 'Paquetes de LabCel IA',
    description: 'Lista los paquetes de conocimiento de LabCel (temas) para elegir dónde guardar.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
]

const texto = (t, error = false) => ({ content: [{ type: 'text', text: t }], ...(error ? { isError: true } : {}) })
const slug = (t) =>
  String(t)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80)

function llamar(db, con, nombre, args = {}) {
  if (nombre === 'buscar_en_labcel') {
    const r = buscar(db, con.usuario, String(args.consulta || ''), { k: 6, maxCaracteres: 8000 })
    marcarUso(db, con.id)
    return texto(r.length ? r.map((x, i) => `[${i + 1}] ${x.texto}`).join('\n\n') : 'No encontré nada sobre eso en LabCel.')
  }
  if (nombre === 'ver_paquetes') {
    const ps = paquetesDe(db, con.usuario)
    return texto(ps.map((p) => `- ${p.nombre}${p.id === con.paquete_id ? ' (el de esta conexión)' : ''}${p.descripcion ? `: ${p.descripcion}` : ''}`).join('\n') || 'No hay paquetes.')
  }
  if (nombre === 'guardar_en_labcel') {
    const titulo = String(args.titulo || '').trim().slice(0, 200)
    const cuerpo = String(args.texto || '').trim()
    if (!titulo || !cuerpo) return texto('Faltan el título o el texto.', true)
    let paqueteId = con.paquete_id
    if (args.paquete) {
      const p = paquetesDe(db, con.usuario).find((x) => x.nombre.toLowerCase() === String(args.paquete).trim().toLowerCase())
      if (!p) return texto(`No existe el paquete «${args.paquete}». Usa ver_paquetes.`, true)
      paqueteId = p.id
    }
    const r = agregarDocumento(db, paqueteId, { origen: `claude-ai/${slug(titulo) || Date.now()}`, titulo, texto: cuerpo })
    marcarUso(db, con.id)
    const nombrePaq = db.prepare('SELECT nombre FROM paquetes WHERE id = ?').get(paqueteId)?.nombre
    return texto(`Guardado en LabCel, paquete «${nombrePaq}» (${r.trozos} trozo(s)). Las llaves o contraseñas que tuviera se taparon.`)
  }
  return texto(`No existe la herramienta ${nombre}.`, true)
}

// Un mensaje JSON-RPC → su respuesta (o null si era una notificación).
export function responderMcp(db, con, msj, { version = '0' } = {}) {
  if (!msj || msj.jsonrpc !== '2.0' || typeof msj.method !== 'string') return { jsonrpc: '2.0', id: msj?.id ?? null, error: { code: -32600, message: 'Petición inválida' } }
  const esNotificacion = msj.id === undefined || msj.id === null
  const ok = (result) => (esNotificacion ? null : { jsonrpc: '2.0', id: msj.id, result })
  const mal = (code, message) => (esNotificacion ? null : { jsonrpc: '2.0', id: msj.id, error: { code, message } })
  const p = msj.params || {}
  switch (msj.method) {
    case 'initialize':
      return ok({
        protocolVersion: VERSIONES.includes(p.protocolVersion) ? p.protocolVersion : VERSIONES[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'labcel-ia', title: 'LabCel IA', version },
        instructions:
          'Conocimiento del equipo de LabCel. Busca aquí (buscar_en_labcel) antes de contestar sobre procesos, precios o decisiones de la empresa. Cuando la persona lo pida o se decida algo importante, guárdalo con guardar_en_labcel.',
      })
    case 'ping':
      return ok({})
    case 'tools/list':
      return ok({ tools: HERRAMIENTAS })
    case 'tools/call':
      try {
        return ok(llamar(db, con, p.name, p.arguments || {}))
      } catch (e) {
        return ok(texto(`Error: ${e.message}`, true))
      }
    default:
      if (msj.method.startsWith('notifications/')) return null
      return mal(-32601, `Método no soportado: ${msj.method}`)
  }
}
