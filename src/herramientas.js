// Herramientas de los obreros, agrupadas. A cada obrero solo se le dan los GRUPOS que su tarea necesita
// (cada definición de herramienta cuesta tokens en cada vuelta). Los resultados se recortan antes de volver al modelo.
//
// Acciones peligrosas (mandar, pagar, borrar, comandos en la PC, escribir archivos en la PC) piden el «sí»
// de la persona en pantalla antes de hacerse. Sin sí, no se hacen.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buscar } from './conocimiento.js'
import { tipoDe } from './archivos.js'
import { leerChatImagenes } from './whatsapp.js'
import { listarTickets, leerTicket } from './tickets.js'

export const MAX_RESULTADO = 4000

export function recortar(texto, max = MAX_RESULTADO) {
  const t = String(texto ?? '')
  if (t.length <= max) return t
  const cabeza = Math.floor(max * 0.75)
  return `${t.slice(0, cabeza)}\n…[recortado ${t.length - max} caracteres]…\n${t.slice(-(max - cabeza))}`
}

const RAICES_PELIGRO = ['envi', 'mand', 'send', 'message', 'mensaje', 'borr', 'elimin', 'delet', 'remov', 'pag', 'pay', 'compr', 'buy', 'order', 'book', 'transfer', 'guard', 'save', 'instal', 'config', 'cre', 'upd', 'actual', 'publi', 'post', 'reply', 'tweet', 'share', 'comment', 'comentar', 'responder', 'compartir', 'confirm', 'submit', 'acept', 'accept', 'aprob', 'approv', 'ok-enviar']
function esTextoPeligroso(texto) {
  const original = String(texto ?? '')
  const normalizado = original
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .normalize('NFKD').replace(/[\p{Cf}\p{M}]/gu, '').toLowerCase()
  // Una letra de otro alfabeto puede parecer ASCII (homoglifo); pedir aprobación es seguro.
  return /[^\x00-\x7f]/.test(normalizado) || RAICES_PELIGRO.some((raiz) => normalizado.includes(raiz))
}
// Solo permite nombres y argumentos simples de consulta. Sin comillas, comodines,
// expansiones ni operadores de PowerShell/shell que puedan ejecutar una segunda expresión.
const RX_COMANDO_SEGURO = /^[ \t]*(?:dir|Get-ChildItem|gci|whoami|hostname|Get-Process|tasklist|ipconfig|pwd|Get-Location|Get-Date|systeminfo|ls(?:[ \t]+-la)?|(?:type|cat|Get-Content)[ \t]+[A-Za-z0-9][A-Za-z0-9_./:\\-]*(?:[ \t]+[A-Za-z0-9][A-Za-z0-9_./:\\-]*)*|date(?:[ \t]+\+[A-Za-z0-9%_:+.,/-]+)?)[ \t]*$/i

function dentroDe(base, ruta) {
  const r = path.resolve(base, ruta || '.')
  const b = path.resolve(base)
  if (r !== b && !r.startsWith(b + path.sep)) throw new Error('Ruta fuera de tu espacio de trabajo.')
  return r
}

const RAIZ_HARNESS = fs.realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'))

function rutaRealConAncestroExistente(ruta) {
  let resuelta = path.resolve(ruta)
  const sufijos = []
  while (!fs.existsSync(resuelta)) {
    const padre = path.dirname(resuelta)
    if (padre === resuelta) return null
    sufijos.unshift(path.basename(resuelta))
    resuelta = padre
  }
  try {
    return path.resolve(fs.realpathSync(resuelta), ...sufijos)
  } catch {
    return null
  }
}

function esSubruta(base, ruta) {
  return ruta === base || ruta.startsWith(base + path.sep)
}

function gitConfigEntradas(configuraciones) {
  const remotos = []
  const reescrituras = []
  for (const contenido of configuraciones) {
    let seccion = ''
    for (const linea of contenido.split(/\r?\n/)) {
      const cabecera = /^\s*\[([^\]]+)\]/.exec(linea)
      if (cabecera) { seccion = cabecera[1].trim(); continue }
      const asignacion = /^\s*([\w.-]+)\s*=\s*(.*?)\s*(?:[#;].*)?$/.exec(linea)
      if (!asignacion) continue
      const clave = asignacion[1].toLowerCase()
      const remoto = /^remote\s+"((?:\\.|[^"])*)"$/i.exec(seccion)
      const url = /^url\s+"((?:\\.|[^"])*)"$/i.exec(seccion)
      if (remoto && clave === 'url') remotos.push(asignacion[2].trim())
      if (url && (clave === 'insteadof' || clave === 'pushinsteadof')) {
        const base = url[1].replace(/\\([\\"])/g, '$1')
        for (const prefijo of asignacion[2].split(/\s+/).filter(Boolean)) reescrituras.push({ base, prefijo })
      }
    }
  }
  return { remotos, reescrituras }
}

function remotoGithub(configuraciones) {
  const { remotos, reescrituras } = gitConfigEntradas(Array.isArray(configuraciones) ? configuraciones : [configuraciones])
  return remotos.some((remoto) => {
    let url = remoto
    // Git aplica la regla cuyo prefijo sea más largo; solo se necesita comprobar el destino,
    // nunca registrar ni devolver el URL, que puede contener credenciales.
    const regla = reescrituras.filter((r) => url.startsWith(r.prefijo)).sort((a, b) => b.prefijo.length - a.prefijo.length)[0]
    if (regla) url = regla.base + url.slice(regla.prefijo.length)
    return /(?:^|[@/:])github\.com(?:[/:]|$)/i.test(url)
  })
}

const RUTAS_CONFIG_PROHIBIDAS = /(^|[\\/])(secretos?|\.env[^\\/]*|\.ssh|\.gnupg|\.aws|\.azure|\.kube|\.docker|\.claude[\\/]settings|credentials[^\\/]*|[^\\/]*(token|llave|key)[^\\/]*|[^\\/]*\.(pem|p12|pfx|key)|\.password-store|\.config[\\/](gcloud|gh|1password|bitwarden|keepassxc)|keyrings|[^\\/]*vault[^\\/]*|[^\\/]*keychain[^\\/]*|inferno|whatsapp|telegram|session|sesion)($|[\\/])/i

function configPermitido(ruta) {
  return !RUTAS_CONFIG_PROHIBIDAS.test(path.resolve(ruta))
}

function rutasIncluidas(configPath) {
  const resultado = leerConfiguracionIncluida(configPath)
  return resultado.forzada || remotoGithub(resultado.configuraciones)
}

function leerConfiguracionIncluida(configPath, activos = new Set(), profundidad = 0) {
  if (profundidad >= 10) return { configuraciones: [], forzada: true }
  let real
  try {
    real = fs.realpathSync(configPath)
    if (!configPermitido(real)) return { configuraciones: [], forzada: false }
    if (activos.has(real)) return { configuraciones: [], forzada: true }
    activos.add(real)
  } catch { return { configuraciones: [], forzada: false } }
  let contenido
  try { contenido = fs.readFileSync(real, 'utf8') } catch { activos.delete(real); return { configuraciones: [], forzada: false } }
  const configuraciones = [contenido]
  let seccion = ''
  for (const linea of contenido.split(/\r?\n/)) {
    const cabecera = /^\s*\[([^\]]+)\]/.exec(linea)
    if (cabecera) { seccion = cabecera[1].trim().toLowerCase(); continue }
    if (!/^include(?:if\s+"[^"]*")?\s*$/i.test(seccion)) continue
    const asignacion = /^\s*path\s*=\s*(.*?)\s*(?:[#;].*)?$/i.exec(linea)
    if (!asignacion) continue
    let valor = asignacion[1].trim()
    if (valor.startsWith('"') && valor.endsWith('"')) valor = valor.slice(1, -1).replace(/\\(["\\])/g, '$1')
    if (!valor) continue
    const incluido = path.resolve(path.dirname(real), valor.replace(/^~/, os.homedir()))
    if (!configPermitido(incluido)) continue
    const resultado = leerConfiguracionIncluida(incluido, activos, profundidad + 1)
    configuraciones.push(...resultado.configuraciones)
    if (resultado.forzada) { activos.delete(real); return { configuraciones, forzada: true } }
  }
  activos.delete(real)
  return { configuraciones, forzada: false }
}

function esHarness(actual) {
  try {
    const paquete = JSON.parse(fs.readFileSync(path.join(actual, 'package.json'), 'utf8'))
    return paquete.name === 'labcel-ia' || paquete.labcelHarness === true
  } catch { return false }
}

function directoriosGit(raiz) {
  const git = path.join(raiz, '.git')
  try {
    if (fs.statSync(git).isDirectory()) return [fs.realpathSync(git)]
    if (!fs.statSync(git).isFile()) return []
    const linea = fs.readFileSync(git, 'utf8').trim()
    const m = /^gitdir:\s*(.+)$/i.exec(linea)
    if (!m) return []
    const gitdir = path.resolve(raiz, m[1])
    let comun = gitdir
    try { comun = path.resolve(gitdir, fs.readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim()) } catch {}
    return [...new Set([gitdir, comun])]
  } catch {
    return []
  }
}

// Revisa la configuración Git de los ancestros y sus includes; nunca ejecuta comandos ni expone su contenido.
export function esRutaDeCodigo(ruta, ctx = {}) {
  const destino = rutaRealConAncestroExistente(ruta)
  if (!destino) return false
  const raiz = rutaRealConAncestroExistente(ctx.raizHarness || RAIZ_HARNESS)
  if (raiz && esSubruta(raiz, destino)) return true

  let actual = destino
  while (true) {
    if (esHarness(actual)) return true
    for (const gitdir of directoriosGit(actual)) {
      for (const config of [path.join(gitdir, 'config'), path.join(gitdir, 'config.worktree')]) {
        try { if (configPermitido(config) && fs.statSync(config).isFile() && (remotoGithub(fs.readFileSync(config, 'utf8')) || rutasIncluidas(config))) return true } catch {}
      }
    }
    const padre = path.dirname(actual)
    if (padre === actual) return false
    actual = padre
  }
}

async function esRutaDeCodigoPc(ruta, ctx) {
  try {
    const resultado = await ctx.puente.enviar(ctx.usuario.id, { tipo: 'comprobar_codigo', ruta })
    return resultado?.salida === 'true'
  } catch {
    // Si el puente no puede revisar la PC, no bloqueamos la escritura por modo solo consulta.
    return false
  }
}

const obj = (props, req = Object.keys(props)) => ({ type: 'object', properties: props, required: req, additionalProperties: false })
const s = (d) => ({ type: 'string', description: d })

export const HERRAMIENTAS = [
  // ---------- conocimiento ----------
  {
    nombre: 'buscar_conocimiento',
    grupo: 'conocimiento',
    descripcion: 'Busca en el conocimiento compartido (conversaciones y documentos importados). Devuelve los trozos más parecidos.',
    parametros: obj({ consulta: s('palabras clave') }),
    ejecutar: async ({ consulta }, ctx) => {
      const r = buscar(ctx.db, ctx.usuario, consulta, { k: 4, maxCaracteres: 3500 })
      return r.length ? r.map((t) => t.texto).join('\n---\n') : 'Sin resultados.'
    },
  },

  // ---------- archivos del espacio de trabajo (en el servidor) ----------
  {
    nombre: 'archivo_listar',
    grupo: 'archivos',
    descripcion: 'Lista archivos de tu espacio de trabajo.',
    parametros: obj({ carpeta: s('ruta relativa; "." para la raíz') }),
    ejecutar: async ({ carpeta }, ctx) => {
      const dir = dentroDe(ctx.espacio, carpeta)
      if (!fs.existsSync(dir)) return '(vacío)'
      return fs.readdirSync(dir, { withFileTypes: true }).map((e) => (e.isDirectory() ? e.name + '/' : e.name)).join('\n') || '(vacío)'
    },
  },
  {
    nombre: 'archivo_leer',
    grupo: 'archivos',
    descripcion:
      'Lee un archivo de tu espacio de trabajo (texto, PDF, Word, Excel, PowerPoint o imagen: se convierte a texto), o un archivo de apoyo de una skill (ruta absoluta que te dieron).',
    parametros: obj({ ruta: s('ruta relativa al espacio, o ruta de apoyo de skill') }),
    ejecutar: async ({ ruta }, ctx) => {
      let archivo
      const enSkill = path.isAbsolute(ruta) && ctx.carpetasSkills.some((c) => path.resolve(ruta).startsWith(path.resolve(c) + path.sep))
      archivo = enSkill ? path.resolve(ruta) : dentroDe(ctx.espacio, ruta)
      if (ctx.lector && !['texto', 'otro'].includes(tipoDe(archivo))) {
        // Si ya existe su versión en texto (los adjuntos la tienen), se usa esa: no se vuelve a leer ni a pagar.
        const ya = `${archivo}.txt`
        if (fs.existsSync(ya) && fs.statSync(ya).mtimeMs >= fs.statSync(archivo).mtimeMs) return recortar(fs.readFileSync(ya, 'utf8'), 8000)
        const r = await ctx.lector.leer(ctx.usuario, path.basename(archivo), fs.readFileSync(archivo))
        return recortar(r.texto, 8000)
      }
      return recortar(fs.readFileSync(archivo, 'utf8'), 8000)
    },
  },
  {
    nombre: 'archivo_escribir',
    grupo: 'archivos',
    construye: ({ ruta }, ctx) => esRutaDeCodigo(path.resolve(ctx.espacio, ruta), ctx),
    detalleAutorizacion: ({ ruta }) => `archivo: ${ruta}`,
    descripcion: 'Crea o reemplaza un archivo en tu espacio de trabajo.',
    parametros: obj({ ruta: s('ruta relativa'), contenido: s('texto completo') }),
    peligro: async ({ ruta }) => `Crear o cambiar el archivo ${ruta}`,
    ejecutar: async ({ ruta, contenido }, ctx) => {
      const archivo = dentroDe(ctx.espacio, ruta)
      fs.mkdirSync(path.dirname(archivo), { recursive: true })
      fs.writeFileSync(archivo, contenido)
      return `Guardado ${ruta} (${contenido.length} caracteres).`
    },
  },

  // ---------- tickets locales: lectura dentro de la carpeta configurada ----------
  {
    nombre: 'tickets_listar',
    grupo: 'tickets',
    descripcion: 'Lista tickets de la carpeta compartida de tickets del servidor. Solo lectura; ruta relativa opcional.',
    parametros: obj({ carpeta: s('subcarpeta relativa, opcional; usa . para la raíz') }, []),
    ejecutar: async ({ carpeta }, ctx) => listarTickets(ctx.carpetaTickets, carpeta || '.').join('\n') || '(no hay tickets en esa carpeta)',
  },
  {
    nombre: 'ticket_leer',
    grupo: 'tickets',
    descripcion: 'Lee un ticket de la carpeta compartida del servidor. Solo lectura.',
    parametros: obj({ ruta: s('ruta relativa del ticket, obtenida con tickets_listar') }),
    ejecutar: async ({ ruta }, ctx) => recortar(await leerTicket(ctx.carpetaTickets, ruta, ctx.lector, ctx.usuario), 8000),
  },

  // ---------- navegador ----------
  {
    nombre: 'navegador_ir',
    grupo: 'navegador',
    descripcion: 'Abre una URL en tu navegador (con tus sesiones guardadas) y devuelve la foto de texto de la página.',
    parametros: obj({ url: s('dirección') }),
    ejecutar: async ({ url }, ctx) => ctx.navegador.ir(ctx.usuario, url),
  },
  {
    nombre: 'navegador_ver',
    grupo: 'navegador',
    descripcion: 'Foto de texto de la página actual: elementos clicables numerados [eN] y el texto visible.',
    parametros: obj({}),
    ejecutar: async (_a, ctx) => ctx.navegador.foto(ctx.usuario),
  },
  {
    nombre: 'navegador_clic',
    grupo: 'navegador',
    descripcion: 'Da clic en un elemento por su referencia [eN] de la última foto.',
    parametros: obj({ ref: s('p. ej. e12') }),
    peligro: async ({ ref }, ctx) => {
      const nombre = await ctx.navegador.nombreDe(ctx.usuario, ref)
      return esTextoPeligroso(nombre) ? `Clic en «${nombre}» del navegador` : null
    },
    ejecutar: async ({ ref }, ctx) => ctx.navegador.clic(ctx.usuario, ref),
  },
  {
    nombre: 'navegador_escribir',
    grupo: 'navegador',
    descripcion: 'Escribe texto en un campo [eN]. enter=true presiona Enter al final. Nunca escribas contraseñas.',
    parametros: obj({ ref: s('p. ej. e3'), texto: s('lo que se escribe'), enter: { type: 'boolean' } }),
    peligro: async ({ enter }) => (enter ? 'Escribir y presionar Enter en el navegador (puede enviar un formulario)' : null),
    ejecutar: async ({ ref, texto, enter }, ctx) => ctx.navegador.escribir(ctx.usuario, ref, texto, !!enter),
  },
  {
    nombre: 'navegador_tecla',
    grupo: 'navegador',
    descripcion: 'Presiona una tecla (Enter, Tab, Escape, PageDown…).',
    parametros: obj({ tecla: s('nombre de la tecla') }),
    peligro: async ({ tecla }) => (/enter/i.test(tecla) ? 'Presionar Enter en el navegador (puede enviar un formulario)' : null),
    ejecutar: async ({ tecla }, ctx) => ctx.navegador.tecla(ctx.usuario, tecla),
  },

  // ---------- PC de la persona (agente-pc) ----------
  {
    nombre: 'pc_comando',
    grupo: 'pc',
    detalleAutorizacion: ({ comando }) => `comando: ${comando}`,
    descripcion: 'Ejecuta un comando en la PC de la persona (PowerShell en Windows, bash en Mac/Linux). Devuelve salida.',
    parametros: obj({ comando: s('comando completo') }),
    peligro: async ({ comando }) => (RX_COMANDO_SEGURO.test(comando) ? null : `Ejecutar en tu PC: ${comando}`),
    ejecutar: async ({ comando }, ctx) => resultadoPc(await ctx.puente.enviar(ctx.usuario.id, { tipo: 'comando', comando })),
  },
  {
    nombre: 'pc_leer',
    grupo: 'pc',
    descripcion: 'Lee un archivo de texto de la PC de la persona.',
    parametros: obj({ ruta: s('ruta absoluta') }),
    ejecutar: async ({ ruta }, ctx) => resultadoPc(await ctx.puente.enviar(ctx.usuario.id, { tipo: 'leer', ruta }), 8000),
  },
  {
    nombre: 'pc_listar',
    grupo: 'pc',
    descripcion: 'Lista una carpeta de la PC de la persona.',
    parametros: obj({ ruta: s('ruta absoluta') }),
    ejecutar: async ({ ruta }, ctx) => resultadoPc(await ctx.puente.enviar(ctx.usuario.id, { tipo: 'listar', ruta })),
  },
  {
    nombre: 'pc_escribir',
    grupo: 'pc',
    construye: ({ ruta }, ctx) => esRutaDeCodigoPc(ruta, ctx),
    detalleAutorizacion: ({ ruta }) => `archivo PC: ${ruta}`,
    descripcion: 'Crea o reemplaza un archivo de texto en la PC de la persona.',
    parametros: obj({ ruta: s('ruta absoluta'), contenido: s('texto completo') }),
    peligro: async ({ ruta }) => `Escribir el archivo ${ruta} en tu PC`,
    ejecutar: async ({ ruta, contenido }, ctx) => resultadoPc(await ctx.puente.enviar(ctx.usuario.id, { tipo: 'escribir', ruta, contenido })),
  },
  {
    nombre: 'pc_abrir',
    grupo: 'pc',
    descripcion: 'Abre un programa, archivo o URL en la PC de la persona (con su navegador y sesiones normales).',
    parametros: obj({ objetivo: s('programa, ruta o URL') }),
    peligro: async ({ objetivo }) => `Abrir en tu PC: ${objetivo}`,
    ejecutar: async ({ objetivo }, ctx) => resultadoPc(await ctx.puente.enviar(ctx.usuario.id, { tipo: 'abrir', objetivo })),
  },

  // ---------- WhatsApp del puesto (una sesión compartida por puesto, en el servidor) ----------
  {
    nombre: 'whatsapp_chats',
    grupo: 'whatsapp',
    descripcion: 'Lista los chats recientes del WhatsApp de un puesto: nombre, hora, mensajes no leídos y vista previa del último. No abre ni marca nada como leído.',
    parametros: obj({ puesto: s('nombre del puesto') }),
    ejecutar: async ({ puesto }, ctx) => {
      const p = ctx.whatsapp.permitido(ctx.usuario, puesto)
      const lista = await ctx.whatsapp.chats(p.id, 30)
      return lista.map((c) => `${c.nombre}${c.noLeidos ? ` [${c.noLeidos} sin leer]` : ''} · ${c.hora} · ${c.ultimo}`).join('\n') || 'Sin chats visibles.'
    },
  },
  {
    nombre: 'whatsapp_leer',
    grupo: 'whatsapp',
    descripcion: 'Abre un chat del WhatsApp del puesto y devuelve sus últimos mensajes (con fecha y quién lo dijo). Con imagenes=true también lee las últimas fotos del chat (tickets, comprobantes, equipos). Ojo: lo marca como leído en el teléfono.',
    parametros: obj(
      { puesto: s('nombre del puesto'), chat: s('nombre exacto del chat o grupo'), imagenes: { type: 'boolean', description: 'true para leer también las fotos' } },
      ['puesto', 'chat'],
    ),
    ejecutar: async ({ puesto, chat, imagenes }, ctx) => {
      const p = ctx.whatsapp.permitido(ctx.usuario, puesto)
      if (!imagenes) return (await ctx.whatsapp.leer(p.id, chat, 40)).join('\n') || 'Sin mensajes.'
      const r = await leerChatImagenes({ whatsapp: ctx.whatsapp, lector: ctx.lector, usuario: ctx.usuario, puestoId: p.id, chat })
      return `${r.mensajes.join('\n') || 'Sin mensajes.'}\n\n${r.imagenes.length ? `Fotos del chat:\n${r.imagenes.join('\n')}` : '(sin fotos)'}`
    },
  },
  {
    nombre: 'whatsapp_enviar',
    grupo: 'whatsapp',
    detalleAutorizacion: ({ puesto, chat }) => `destinatario WhatsApp: ${puesto} / ${chat}`,
    descripcion: 'Envía un mensaje por el WhatsApp del puesto a un chat. Siempre pide el sí de la persona antes.',
    parametros: obj({ puesto: s('nombre del puesto'), chat: s('nombre exacto del chat'), texto: s('mensaje completo') }),
    peligro: async ({ chat, texto }) => `Enviar por WhatsApp a «${chat}»:\n${String(texto).slice(0, 500)}`,
    ejecutar: async ({ puesto, chat, texto }, ctx) => {
      const p = ctx.whatsapp.permitido(ctx.usuario, puesto)
      return ctx.whatsapp.enviar(p.id, chat, texto)
    },
  },

  // ---------- apps de la empresa (API) ----------
  {
    nombre: 'api_consultar',
    grupo: 'apis',
    construye: ({ metodo }, ctx) => ctx.conectores.esEscritura(metodo),
    descripcion: 'Consulta una app de la empresa por su API (ver la documentación de cada app en tus instrucciones). GET para leer; otros métodos solo si la app lo permite (piden el sí).',
    parametros: obj(
      {
        conector: s('nombre de la app'),
        metodo: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
        ruta: s('ruta relativa con parámetros, p. ej. /clientes?buscar=juan'),
        cuerpo: s('JSON para POST/PUT/PATCH (opcional)'),
      },
      ['conector', 'ruta'],
    ),
    peligro: async ({ conector, metodo, ruta }, ctx) =>
      ctx.conectores.esEscritura(metodo) ? `Cambiar datos en la app «${conector}»: ${String(metodo).toUpperCase()} ${ruta}` : null,
    ejecutar: async (a, ctx) => {
      let cuerpo = a.cuerpo
      if (typeof cuerpo === 'string' && cuerpo.trim()) {
        try {
          cuerpo = JSON.parse(cuerpo)
        } catch {}
      }
      return ctx.conectores.consultar(ctx.usuario, { ...a, cuerpo })
    },
  },
]

function resultadoPc(r, max = MAX_RESULTADO) {
  if (!r) return 'Sin respuesta de la PC.'
  if (r.error) throw new Error(r.error)
  return recortar(r.salida ?? '', max)
}

export const GRUPOS = ['conocimiento', 'archivos', 'tickets', 'navegador', 'pc', 'whatsapp', 'apis']

// extras: { whatsapp: nº de puestos con WhatsApp de la persona, apis: nº de apps que puede usar }
export function herramientasPara(usuario, grupos, extras = {}) {
  const permitidos = new Set(grupos.filter((g) => GRUPOS.includes(g)))
  if (!usuario.puede_navegador) permitidos.delete('navegador')
  if (!usuario.puede_pc) permitidos.delete('pc')
  if (!extras.whatsapp) permitidos.delete('whatsapp')
  if (!extras.apis) permitidos.delete('apis')
  if (!extras.tickets) permitidos.delete('tickets')
  return HERRAMIENTAS.filter((h) => permitidos.has(h.grupo))
}
