// Herramientas de los obreros, agrupadas. A cada obrero solo se le dan los GRUPOS que su tarea necesita
// (cada definición de herramienta cuesta tokens en cada vuelta). Los resultados se recortan antes de volver al modelo.
//
// Acciones peligrosas (mandar, pagar, borrar, comandos en la PC, escribir archivos en la PC) piden el «sí»
// de la persona en pantalla antes de hacerse. Sin sí, no se hacen.
import { puedeSeccion } from './secciones.js'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buscar } from './conocimiento.js'
import { tipoDe } from './archivos.js'
import { leerChatImagenes } from './whatsapp.js'
// Parámetro «puesto» de las herramientas de WhatsApp (1.32.7: también el WhatsApp propio).
// A qué chat (1.32.9): por nombre o por número; si una persona y un grupo se llaman igual, «tipo» decide.
const CHAT_WA = 'nombre del chat como sale en WhatsApp, o el número de teléfono si la persona dio un número (10 dígitos en México)'
const TIPO_WA = { type: 'string', enum: ['persona', 'grupo'], description: 'si una persona y un grupo se llaman igual: «grupo» SOLO si la persona dijo «al grupo»; si no, persona' }
const MAX_GRUPO = 24000 // letras de un grupo compartido por lectura
// Lo que se dijo en unos días, avisando si no están todos: con eso se cuentan cosas.
function textoDias(r, titulo) {
  let texto = r.mensajes.join('\n')
  const cortado = texto.length > MAX_GRUPO
  if (cortado) texto = texto.slice(-MAX_GRUPO).replace(/^[^\n]*\n/, '')
  const dia = (t) => (t ? new Date(t).toLocaleDateString('es-MX', { day: 'numeric', month: 'long' }) : 'una fecha que no se ve')
  const nota = cortado ? 'OJO: eran demasiados mensajes y aquí solo están los más recientes; dilo.' : r.hueco ? 'OJO: WhatsApp no dejó ver algunos mensajes de en medio, así que un total puede salir corto; dilo.' : r.completo ? '' : `OJO: WhatsApp solo dejó ver desde ${dia(r.desde)}; si pidió más atrás, dilo.`
  return `${titulo}. ${r.mensajes.length} mensajes (las fotos y audios no se leen). ${nota}\n${texto || 'Sin mensajes en esos días.'}`
}
const PUESTO_WA = 'nombre del puesto, o «mío» para el WhatsApp de la persona, si tiene'
import { listarTickets, leerTicket } from './tickets.js'
import { textoCuando } from './tareas.js'
import { registrar } from './db.js'
import { buscarEnVentanas, textoHallazgos } from './averiguar.js'

export const MAX_RESULTADO = 4000

export function recortar(texto, max = MAX_RESULTADO) {
  const t = String(texto ?? '')
  if (t.length <= max) return t
  const cabeza = Math.floor(max * 0.75)
  return `${t.slice(0, cabeza)}\n…[recortado ${t.length - max} caracteres]…\n${t.slice(-(max - cabeza))}`
}

const RX_PELIGRO = /\b(mandar|mensaje|message|enviar|env[ií]a|send|publicar|post|pagar|pay|comprar|buy|checkout|transferir|transfer|borrar|eliminar|delete|remove|confirmar|confirm|aceptar|accept|submit|firmar|sign|guardar|save|actualizar|update|crear|create|instalar|install|configurar|configure)\b/i
// Comandos de solo consulta que corren sin pedir el sí. Sin comillas, comodines, expansiones ni operadores de
// PowerShell/shell que puedan ejecutar una segunda expresión. Solo listar (dir/ls) y leer (type/cat/Get-Content)
// llevan argumentos (rutas y opciones simples); los demás van solos, porque con argumentos algunos cambian cosas
// (ipconfig /release corta la red, hostname <nombre> o date <fecha> cambian el equipo).
const ARG_SEGURO = String.raw`[A-Za-z0-9_.~:\\/-]+`
const RX_COMANDO_SEGURO = new RegExp(
  String.raw`^[ \t]*(?:(?:dir|ls|Get-ChildItem|gci|type|cat|Get-Content)(?:[ \t]+${ARG_SEGURO})*|whoami|hostname|Get-Process|tasklist|ipconfig(?:[ \t]+/all)?|pwd|Get-Location|Get-Date|date|systeminfo)[ \t]*$`,
  'i'
)
// Rutas de llaves y secretos: aunque el comando sea de consulta, leerlas o listarlas pide el sí (lo leído va al modelo).
const RX_SECRETO_EN_COMANDO = /(^|[\s\\/:])(\.env[\w.-]*|id_rsa[\w.-]*|id_ed25519[\w.-]*|[\w.-]*\.(pem|key|p12|pfx|kdbx)|credentials?(\.json)?|\.npmrc|\.pypirc|\.netrc|\.git-credentials|\.ssh|\.gnupg|\.aws|\.azure|\.kube|\.docker|\.labcel-pc\.json|secreto\.key)(?=$|[\s\\/])/i
export const comandoSinAprobacion = (comando) => RX_COMANDO_SEGURO.test(String(comando ?? '')) && !RX_SECRETO_EN_COMANDO.test(String(comando ?? ''))
// Apps donde escribir o dar clic puede cambiar código o correr comandos (editores, terminales, Git).
const RX_APP_CODIGO = /\b(code|cursor|devenv|visual studio|idea|pycharm|webstorm|rider|android studio|xcode|sublime|notepad\+\+|vim|nvim|emacs|windowsterminal|terminal|iterm|powershell|pwsh|cmd|conhost|github desktop|sourcetree|gitkraken|git bash|mintty)\b/i
// En modo solo consulta, usar la pantalla cuenta como «construir» si la app al frente es de código o no se sabe cuál es.
const pantallaConstruye = (ctx) => {
  const foto = fotosPc.get(ctx.usuario.id)
  return !foto || RX_APP_CODIGO.test(`${foto.app} ${foto.ventana}`)
}

// Ruta de una computadora (C:\…, \\servidor\…, /Users/…, ~/…), venga de Windows o de Mac/Linux. En un servidor Mac o
// Linux, «C:\Users\…» no parece absoluta y se buscaría DENTRO del espacio (salía «vacío»): se reconoce aparte.
export const esRutaDeComputadora = (ruta) => /^([A-Za-z]:[\\/]|\\\\|~([\\/]|$))/.test(String(ruta || '').trim()) || path.isAbsolute(String(ruta || '').trim())

function dentroDe(base, ruta) {
  if (esRutaDeComputadora(ruta)) {
    throw new Error('Esa es una ruta de una computadora, no de tu espacio de trabajo (en el servidor). Para carpetas y archivos de la PC de la persona usa pc_listar / pc_leer.')
  }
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

function remotoGithub(config) {
  return /(?:^|\s)url\s*=\s*[^\r\n]*github\.com(?:[/:]|\s|$)/im.test(config)
}

const RUTAS_CONFIG_PROHIBIDAS = /(^|[\\/])(secretos?|\.env[^\\/]*|\.ssh|\.gnupg|\.aws|\.azure|\.kube|\.docker|\.claude[\\/]settings|credentials[^\\/]*|[^\\/]*(token|llave|key)[^\\/]*|[^\\/]*\.(pem|p12|pfx|key)|\.password-store|\.config[\\/](gcloud|gh|1password|bitwarden|keepassxc)|keyrings|[^\\/]*vault[^\\/]*|[^\\/]*keychain[^\\/]*|inferno|whatsapp|telegram|session|sesion|auth)($|[\\/])/i

// Se mira a dónde lleva desde la configuración del repo, no la ruta completa (1.43.1): con un proyecto en «monkey» o la
// cuenta «Keyla», «key» en la carpeta de arriba hacía que el repo no se reconociera como código.
function configPermitido(ruta, base) {
  return !RUTAS_CONFIG_PROHIBIDAS.test(path.relative(base, path.resolve(ruta)))
}

function rutasIncluidas(configPath, base, vistos = new Set()) {
  const encontrados = []
  let real
  try {
    real = fs.realpathSync(configPath)
    if (!configPermitido(real, base) || vistos.has(real)) return encontrados
    vistos.add(real)
  } catch {
    return encontrados
  }
  let contenido
  try { contenido = fs.readFileSync(real, 'utf8') } catch { return encontrados }
  let seccion = ''
  for (const linea of contenido.split(/\r?\n/)) {
    const cabecera = /^\s*\[([^\]]+)\]/.exec(linea)
    if (cabecera) {
      seccion = cabecera[1].trim().toLowerCase()
      continue
    }
    if (!/^include(?:if\s+"[^"]*")?\s*$/i.test(seccion)) continue
    const asignacion = /^\s*path\s*=\s*(.*?)\s*(?:[#;].*)?$/.exec(linea)
    if (!asignacion) continue
    let valor = asignacion[1].trim()
    if (valor.startsWith('"') && valor.endsWith('"')) valor = valor.slice(1, -1).replace(/\\(["\\])/g, '$1')
    if (!valor) continue
    const incluido = path.resolve(path.dirname(real), valor.replace(/^~/, os.homedir()))
    if (!configPermitido(incluido, base)) continue
    encontrados.push(incluido, ...rutasIncluidas(incluido, base, vistos))
  }
  return encontrados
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
    for (const gitdir of directoriosGit(actual)) {
      const base = rutaRealConAncestroExistente(gitdir) || gitdir
      for (const config of [path.join(gitdir, 'config'), path.join(gitdir, 'config.worktree')]) {
        for (const candidato of [config, ...rutasIncluidas(config, base)]) {
          try { if (fs.statSync(candidato).isFile() && remotoGithub(fs.readFileSync(candidato, 'utf8'))) return true } catch {}
        }
      }
    }
    const padre = path.dirname(actual)
    if (padre === actual) return false
    actual = padre
  }
}

// Solo dice «no es código» cuando la PC lo revisó y contestó exactamente eso. Si la revisión falla, tarda, o la app es
// vieja y no la conoce («Orden desconocida»), se trata como código: en modo solo consulta, la escritura no pasa.
async function esRutaDeCodigoPc(ruta, ctx) {
  try {
    const resultado = await ctx.puente.enviar(ctx.usuario.id, { tipo: 'comprobar_codigo', ruta })
    return resultado?.salida !== 'false'
  } catch {
    return true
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
      return RX_PELIGRO.test(nombre) ? `Clic en «${nombre}» del navegador` : null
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
    // Un comando que no es de consulta puede cambiar código: en modo solo consulta no corre (aunque alguien lo apruebe).
    construye: ({ comando }) => !RX_COMANDO_SEGURO.test(String(comando ?? '')),
    detalleAutorizacion: ({ comando }) => `comando: ${comando}`,
    descripcion: 'Ejecuta un comando en la PC de la persona (PowerShell en Windows, bash en Mac/Linux). Devuelve salida.',
    parametros: obj({ comando: s('comando completo') }),
    peligro: async ({ comando }) => {
      if (comandoSinAprobacion(comando)) return null
      if (RX_COMANDO_SEGURO.test(String(comando ?? ''))) return `Leer en tu PC algo que parece de llaves o secretos: ${comando}`
      return `Ejecutar en tu PC: ${comando}`
    },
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
    // Abrir un script lo ejecuta: en modo solo consulta no se permite.
    construye: ({ objetivo }) => RX_SCRIPT_PC.test(String(objetivo ?? '').trim()),
    descripcion:
      'Abre un programa, archivo o página web en la PC de la persona (con sus sesiones normales). Programa: su nombre como en el menú Inicio (p. ej. «Opera GX», «Excel»). Página en un navegador en particular: objetivo = la dirección https://… y con = el navegador (p. ej. objetivo «https://mail.google.com», con «Opera GX»). Nunca inventes direcciones como opera:// o chrome://. Para escribir un correo en Gmail abre directo el borrador ya lleno: objetivo «https://mail.google.com/mail/?view=cm&fs=1&to=<correo>&su=<asunto>&body=<texto>» (asunto y texto codificados para URL) con el navegador; luego mira la pantalla y da clic en «Enviar» (eso pide permiso a la persona). Si dice que no lo encontró, usa uno de los nombres parecidos que da. Después espera y míralo con pc_ver_pantalla.',
    parametros: obj({ objetivo: s('programa, ruta o dirección https://…'), con: s('opcional: con qué programa abrirlo (p. ej. el navegador)') }, ['objetivo']),
    // Modo automático (lo enciende la persona en «Mi PC»): abrir programas y páginas no pide el sí; scripts sí.
    peligro: async ({ objetivo, con }, ctx) =>
      ctx?.usuario?.pc_automatico && !seEjecuta(objetivo) && !seEjecuta(con)
        ? null
        : `Abrir en tu PC: ${objetivo}${con ? ` con ${con}` : ''}`,
    ejecutar: async ({ objetivo, con }, ctx) => resultadoPc(await ctx.puente.enviar(ctx.usuario.id, { tipo: 'abrir', objetivo, ...(con ? { con: String(con) } : {}) })),
  },

  // ---------- pantalla de la PC (estilo cowork): ver la app al frente y usarla con clic y teclado ----------
  {
    nombre: 'pc_ver_pantalla',
    grupo: 'pc',
    descripcion:
      'Mira una app de la PC de la persona (no LabCel): lista de elementos [pN] (botones, campos, menús, textos) con su posición. Con ventana="…" la LEE SIN TRAERLA AL FRENTE: así revisas algo (p. ej. el correo) mientras la persona sigue trabajando en lo suyo. pc_clic/pc_teclear/pc_tecla sí la traen al frente: úsalos solo si hace falta. describir=true agrega una descripción de una captura (pone la ventana al frente; solo si la lista no basta, p. ej. imágenes o apps sin elementos).',
    parametros: obj(
      {
        ventana: s('opcional: parte del título o de la app a usar (p. ej. "Excel"); vacío = la que está al frente'),
        describir: { type: 'boolean', description: 'true = también describir una captura (más caro)' },
      },
      []
    ),
    ejecutar: async ({ describir, ventana }, ctx) => {
      const r = await ctx.puente.enviar(ctx.usuario.id, { tipo: 'pantalla', imagen: !!describir, ventana: String(ventana || '') })
      if (!r) return 'Sin respuesta de la PC.'
      if (r.error) throw new Error(r.error)
      const elementos = (Array.isArray(r.elementos) ? r.elementos : []).slice(0, 150).map((e, i) => ({
        ref: `p${i + 1}`,
        t: String(e.t || '').slice(0, 30),
        n: String(e.n || '').slice(0, 80),
        x: Math.round(Number(e.x) || 0),
        y: Math.round(Number(e.y) || 0),
        p: !!e.p,
      }))
      const foto = { app: String(r.app || ''), ventana: String(r.ventana || '').slice(0, 120), elementos }
      fotosPc.set(ctx.usuario.id, foto)
      const lineas = elementos.map((e) => `[${e.ref}] ${e.t} "${e.n}"${e.p ? ' (campo de contraseña: NO escribas aquí)' : ''} (${e.x},${e.y})`)
      let texto = `App: ${foto.app} · Ventana: ${foto.ventana}\nPantalla: ${r.ancho}x${r.alto}\n\nElementos:\n${lineas.join('\n') || '(esta app no muestra sus elementos; usa describir: true)'}`
      if (describir) {
        if (!r.imagen) texto += `\n\n(No se pudo tomar la captura${r.errorImagen ? `: ${r.errorImagen}` : ''}.)`
        else if (!ctx.lector) texto += '\n\n(No hay un modelo que vea configurado para describir la captura.)'
        else {
          const l = await ctx.lector.leer(ctx.usuario, `pantalla.${r.formato === 'png' ? 'png' : 'jpg'}`, Buffer.from(r.imagen, 'base64'), {
            pista: `Captura de la pantalla de una computadora. La pantalla mide ${r.ancho}x${r.alto}; la imagen está reducida: multiplica sus coordenadas por ${r.escala || 1}. Di qué app y ventana se ven y lista los botones, campos y textos importantes con su posición aproximada (x,y) en coordenadas de PANTALLA.`,
          })
          texto += `\n\nLo que se ve en la captura:\n${l.texto}`
        }
      }
      return recortar(texto, MAX_RESULTADO)
    },
  },
  {
    nombre: 'pc_clic',
    grupo: 'pc',
    construye: (_a, ctx) => pantallaConstruye(ctx),
    descripcion: 'Da clic en la PC de la persona: en un elemento [pN] de la última pc_ver_pantalla, o en coordenadas de pantalla x,y. doble=true para doble clic; boton="derecho" para clic derecho.',
    parametros: obj(
      {
        ref: s('p. ej. p12 (o vacío si usas x,y)'),
        x: { type: 'number', description: 'x de pantalla (si no hay ref)' },
        y: { type: 'number', description: 'y de pantalla (si no hay ref)' },
        doble: { type: 'boolean', description: 'doble clic' },
        boton: { type: 'string', enum: ['izquierdo', 'derecho'] },
      },
      []
    ),
    peligro: async (a, ctx) => {
      const { el, foto, x, y } = puntoPc(a, ctx)
      const donde = foto?.app ? ` en ${foto.app}` : ' en tu PC'
      // Dar clic en un campo de texto no hace nada por sí solo; en botones, menús y enlaces se revisa el nombre.
      const campo = el && /^(Edit|Document|Text|TextField|TextArea|ComboBox)$/i.test(el.t)
      if (el && !campo && RX_PELIGRO.test(el.n)) return `Clic en «${el.n}»${donde}`
      if (!el && (!foto || RX_APP_MENSAJES.test(`${foto.app} ${foto.ventana}`))) return `Clic en la posición (${x}, ${y})${donde}`
      return null
    },
    ejecutar: async (a, ctx) => {
      const { el, foto, x, y } = puntoPc(a, ctx)
      const orden = { tipo: 'clic', x, y, boton: a.boton === 'derecho' ? 'right' : 'left', veces: a.doble ? 2 : 1, nombre: el?.n || '' }
      resultadoPc(await ctx.puente.enviar(ctx.usuario.id, orden))
      if (foto) foto.ultimo = el // para no escribir en un campo de contraseña
      return `Clic hecho${el ? ` en «${el.n}»` : ''} (${x}, ${y}). Para ver el resultado usa pc_ver_pantalla.`
    },
  },
  {
    nombre: 'pc_teclear',
    grupo: 'pc',
    construye: (_a, ctx) => pantallaConstruye(ctx),
    descripcion: 'Escribe texto en la app al frente de la PC de la persona (donde está el cursor; antes da clic en el campo). enter=true presiona Enter al final. Nunca escribas contraseñas. Para ir a una dirección web usa mejor pc_abrir (objetivo = la dirección, con = el navegador); si la escribes, da clic antes en la barra de direcciones.',
    parametros: obj({ texto: s('texto a escribir'), enter: { type: 'boolean', description: 'presionar Enter al final' } }, ['texto']),
    peligro: async ({ texto, enter }, ctx) => {
      const foto = fotosPc.get(ctx.usuario.id)
      // Un salto de línea también es un Enter (en WhatsApp manda el mensaje).
      if (enter && RX_SOLO_DIRECCION.test(String(texto ?? '')) && enBarraDeDirecciones(foto)) return null
      if ((enter || /[\r\n]/.test(String(texto ?? ''))) && (!foto || RX_APP_MENSAJES.test(`${foto.app} ${foto.ventana}`))) return `Escribir y presionar Enter${foto?.app ? ` en ${foto.app}` : ' en tu PC'} (puede enviar un mensaje): «${String(texto).slice(0, 120)}»`
      return null
    },
    ejecutar: async ({ texto, enter }, ctx) => {
      if (fotosPc.get(ctx.usuario.id)?.ultimo?.p) throw new Error('Ese es un campo de contraseña: la persona debe escribirla ella misma. Detente y avísale.')
      resultadoPc(await ctx.puente.enviar(ctx.usuario.id, { tipo: 'teclear', texto: String(texto ?? '') }))
      if (enter) resultadoPc(await ctx.puente.enviar(ctx.usuario.id, { tipo: 'tecla', tecla: 'Enter' }))
      return `Escrito (${String(texto ?? '').length} caracteres)${enter ? ' y Enter' : ''}.`
    },
  },
  {
    nombre: 'pc_tecla',
    grupo: 'pc',
    construye: (_a, ctx) => pantallaConstruye(ctx),
    descripcion: 'Presiona una tecla o atajo en la app al frente de la PC de la persona: Enter, Tab, Escape, Backspace, flechas (ArrowDown…), PageDown, F5, Control+s, Alt+F4, Shift+Tab… (en Mac Control+… se vuelve Cmd con «ControlOrMeta+…»).',
    parametros: obj({ tecla: s('p. ej. Enter, Control+c, ControlOrMeta+s') }),
    peligro: async ({ tecla }, ctx) => {
      const foto = fotosPc.get(ctx.usuario.id)
      const donde = foto?.app ? ` en ${foto.app}` : ' en tu PC'
      if (tecla === 'Enter' && enBarraDeDirecciones(foto)) return null
      if (/(^|\+)Enter$/i.test(tecla) && (!foto || RX_APP_MENSAJES.test(`${foto.app} ${foto.ventana}`))) return `Presionar Enter${donde} (puede enviar un mensaje)`
      if (/(^|\+)Delete$/i.test(tecla) && (/Shift/i.test(tecla) || /explorer|finder/i.test(foto?.app || ''))) return `Presionar ${tecla}${donde} (puede borrar lo seleccionado)`
      return null
    },
    ejecutar: async ({ tecla }, ctx) => {
      resultadoPc(await ctx.puente.enviar(ctx.usuario.id, { tipo: 'tecla', tecla: String(tecla) }))
      return `Tecla ${tecla} presionada.`
    },
  },
  {
    nombre: 'pc_rueda',
    grupo: 'pc',
    descripcion: 'Mueve la rueda del ratón sobre un elemento [pN] o en x,y de la PC de la persona. muescas > 0 baja, < 0 sube.',
    parametros: obj({ ref: s('p. ej. p3 (o vacío si usas x,y)'), x: { type: 'number' }, y: { type: 'number' }, muescas: { type: 'number' } }, []),
    ejecutar: async (a, ctx) => {
      const { x, y } = puntoPc(a, ctx)
      resultadoPc(await ctx.puente.enviar(ctx.usuario.id, { tipo: 'rueda', x, y, muescas: Number(a.muescas) || 3 }))
      return 'Listo. Usa pc_ver_pantalla para ver lo nuevo.'
    },
  },

  // ---------- WhatsApp del puesto (una sesión compartida por puesto, en el servidor) o el de la persona (1.32.7) ----------
  {
    nombre: 'whatsapp_chats',
    grupo: 'whatsapp',
    descripcion: 'Lista los chats recientes del WhatsApp de un puesto (o «mío»: el de la persona): nombre, hora, mensajes no leídos y vista previa del último. No abre ni marca nada como leído.',
    parametros: obj({ puesto: s(PUESTO_WA), buscar: s('para encontrar un chat o grupo por su nombre, aunque no sea reciente (una o dos palabras, p. ej. «horas extras»)') }, ['puesto']),
    ejecutar: async ({ puesto, buscar }, ctx) => {
      const p = ctx.whatsapp.permitidoLeer(ctx.usuario, puesto)
      const lista = String(buscar || '').trim() ? await ctx.whatsapp.buscar(p.id, buscar) : await ctx.whatsapp.chats(p.id, 30)
      if (!lista.length && buscar) return `No hay chats con «${buscar}» en el nombre. Prueba con una sola palabra.`
      return lista.map((c) => `${c.nombre}${c.noLeidos ? ` [${c.noLeidos} sin leer]` : ''} · ${c.hora} · ${c.ultimo}`).join('\n') || 'Sin chats visibles.'
    },
  },
  {
    nombre: 'whatsapp_leer',
    grupo: 'whatsapp',
    maximo: MAX_GRUPO + 1000,
    descripcion: 'Abre un chat del WhatsApp del puesto y devuelve sus últimos mensajes (con fecha y quién lo dijo). Para contar o sumar lo que se dijo en un periodo, usa «dias»: trae TODOS los de esos días. Con imagenes=true también lee las últimas fotos del chat (tickets, comprobantes, equipos). Ojo: lo marca como leído en el teléfono.',
    parametros: obj(
      { puesto: s(PUESTO_WA), chat: s(CHAT_WA), tipo: TIPO_WA, imagenes: { type: 'boolean', description: 'true para leer también las fotos' }, dias: { type: 'integer', description: 'cuántos días hacia atrás (1 a 60; si pide 2 semanas, 14)' } },
      ['puesto', 'chat'],
    ),
    ejecutar: async ({ puesto, chat, imagenes, tipo, dias }, ctx) => {
      const p = ctx.whatsapp.permitidoLeer(ctx.usuario, puesto)
      if (dias && !imagenes) return textoDias(await ctx.whatsapp.leerDesde(p.id, chat, dias, tipo || ''), `Chat «${chat}»`)
      if (!imagenes) return (await ctx.whatsapp.leer(p.id, chat, 40, tipo || '')).join('\n') || 'Sin mensajes.'
      const r = await leerChatImagenes({ whatsapp: ctx.whatsapp, lector: ctx.lector, usuario: ctx.usuario, puestoId: p.id, chat })
      return `${r.mensajes.join('\n') || 'Sin mensajes.'}\n\n${r.imagenes.length ? `Fotos del chat:\n${r.imagenes.join('\n')}` : '(sin fotos)'}`
    },
  },
  {
    nombre: 'whatsapp_buscar_mensajes',
    grupo: 'whatsapp',
    maximo: MAX_GRUPO,
    descripcion: 'Busca una palabra o frase en los MENSAJES de TODOS los chats de un WhatsApp (un nombre, folio, modelo, monto, cliente, tema) cuando no se sabe en qué chat está. Dice el chat, cuándo y el pedazo que coincide; luego abre ese chat con whatsapp_leer. Con «chat» busca solo dentro de ese (sirve para lo de hace meses). Sin «chat» no marca nada como leído.',
    parametros: obj({ puesto: s(PUESTO_WA), chat: s('opcional: ' + CHAT_WA), texto: s('una o dos palabras clave, como las escribiría la gente; si no sale, prueba con otra forma de decirlo') }, ['puesto', 'texto']),
    ejecutar: async ({ puesto, texto, chat }, ctx) => {
      const p = ctx.whatsapp.permitidoLeer(ctx.usuario, puesto)
      if (chat) {
        const { resultados, fin } = await ctx.whatsapp.buscarEn(p.id, chat, texto)
        return resultados.length ? `${resultados.length} mensajes con «${texto}» en «${chat}»${fin ? '' : ' (hay más viejos)'}:\n${resultados.map((m) => `${m.fecha} · ${m.texto}`).join('\n')}` : `Ningún mensaje con «${texto}» en «${chat}».`
      }
      const r = await ctx.whatsapp.buscarMensajes(p.id, texto)
      if (!r.mensajes.length) return `Ningún mensaje con «${texto}». Prueba con otra palabra más corta o distinta.`
      return `${r.mensajes.length} resultados de «${texto}»${r.fin ? '' : ' (hay más: usa palabras más precisas)'}:\n${r.mensajes.map((m) => `${m.chat} · ${m.hora} · ${m.texto}`).join('\n')}`
    },
  },
  {
    nombre: 'whatsapp_grupo_compartido',
    grupo: 'whatsapp',
    maximo: MAX_GRUPO + 1000, // sin el recorte de siempre: quitaría mensajes de en medio y las sumas saldrían mal
    descripcion: 'Lee los mensajes de los últimos días de un grupo de WhatsApp que le compartieron a la persona (solo leer; la lista de grupos está en tus instrucciones). Úsalo para contestar con lo que se dijo ahí: horas extras, avisos, pendientes.',
    parametros: obj({ grupo: s('nombre del grupo compartido'), dias: { type: 'integer', description: 'cuántos días hacia atrás (1 a 60; si pide 2 semanas, 14)' } }, ['grupo', 'dias']),
    ejecutar: async ({ grupo, dias }, ctx) => {
      const r = await ctx.whatsapp.leerCompartido(ctx.usuario, grupo, dias)
      registrar(ctx.db, ctx.usuario.id, 'whatsapp_grupo_leido', `${r.chat} (de ${r.de})`)
      return textoDias(r, `Grupo «${r.chat}», del WhatsApp de ${r.de}`)
    },
  },
  {
    nombre: 'whatsapp_enviar',
    grupo: 'whatsapp',
    // Desde su propio WhatsApp (sin puesto) el sí lo da su dueño.
    esPropio: ({ puesto }, ctx) => !!ctx.whatsapp.permitido(ctx.usuario, puesto).propio,
    detalleAutorizacion: ({ puesto, chat, tipo }) => `destinatario WhatsApp: ${puesto} / ${chat}${tipo === 'grupo' ? ' (grupo)' : ''}`,
    descripcion: 'Envía un mensaje por WhatsApp a un chat: el de un puesto o «mío» (el de la persona; úsalo cuando dice «mi WhatsApp»). Busca el chat por su nombre. Siempre pide el sí de la persona antes.',
    parametros: obj({ puesto: s(PUESTO_WA), chat: s(CHAT_WA), tipo: TIPO_WA, texto: s('mensaje completo') }, ['puesto', 'chat', 'texto']),
    peligro: async ({ chat, texto, tipo }) => `Enviar por WhatsApp a «${chat}»${tipo === 'grupo' ? ' (el grupo)' : ''}:\n${String(texto).slice(0, 500)}`,
    ejecutar: async ({ puesto, chat, texto, tipo }, ctx) => {
      const p = ctx.whatsapp.permitido(ctx.usuario, puesto)
      return ctx.whatsapp.enviar(p.id, chat, texto, tipo || '')
    },
  },

  // ---------- bots de Facebook (1.57, solo leer) ----------
  {
    nombre: 'bots_consultar',
    grupo: 'bots',
    maximo: 14000,
    descripcion: 'Lee cómo van los bots de Facebook/Marketplace: perfiles y su estado, qué publican, personas, contestadas, interesadas, vendidas, problemas, o los MENSAJES con clientes (con «buscar»). Solo lee: no publica, no contesta ni cambia nada.',
    parametros: obj({ pregunta: s('lo que se quiere saber, con el nombre del perfil si lo dijo'), buscar: s('opcional: palabra o nombre a buscar en los mensajes con clientes'), perfil: s('opcional: nombre corto del perfil para ver solo sus mensajes') }, ['pregunta']),
    ejecutar: async ({ pregunta, buscar = '', perfil = '' }, ctx) => (await import('./bots-consulta.js')).leerBots(ctx.db, { pregunta, buscar, perfil, conGasto: puedeSeccion(ctx.db, ctx.usuario, 'gastos') }),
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
        buscar: s('opcional: deja solo los registros que mencionen alguna de estas palabras o ids; úsalo con índices y listas largas, que si no llegan recortados'),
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
  {
    nombre: 'api_sumar',
    grupo: 'apis',
    maximo: 9000,
    descripcion: 'Cuenta, suma y agrupa TODOS los registros de una consulta GET de una app de la empresa (ventas del día, por sucursal, por vendedor). Úsala siempre que haya que contar o sumar: api_consultar recorta las listas largas y la suma saldría mal. También dice qué campos trae cada registro.',
    parametros: obj(
      {
        conector: s('nombre de la app'),
        ruta: s('ruta relativa con sus fechas, p. ej. /sale?desde=2026-09-01&hasta=2026-09-01&limit=200&contar=1'),
        sumar: s('campos a sumar separados por coma, p. ej. total o productos.precio (vacío = solo contar)'),
        agrupar: s('campo para separar los totales, p. ej. sucursal (opcional; máximo dos, con coma)'),
        filtro: s('JSON con lo que debe cumplir cada registro, p. ej. {"sucursal":"Centro"} (opcional)'),
      },
      ['conector', 'ruta'],
    ),
    ejecutar: (a, ctx) => ctx.conectores.sumar(ctx.usuario, a),
  },

  // ---------- asistentes del servidor (solo consulta: nunca escribe en su ventana) ----------
  {
    nombre: 'ventanas_buscar',
    grupo: 'asistentes',
    descripcion: 'Busca en TODO lo que ya se habló en las ventanas del equipo (gratis y al momento). Úsala antes que consultar_asistente y que internet.',
    parametros: obj({ palabras: s('2 a 6 palabras clave de lo que buscas') }),
    ejecutar: async ({ palabras }, ctx) => textoHallazgos(buscarEnVentanas(ctx.db, ctx.usuario, palabras, { minimo: 0.3 })) || 'No se ha hablado de eso en las ventanas que esta persona puede ver. Si es información general, sigue con web_buscar.',
  },
  {
    nombre: 'web_buscar',
    grupo: 'web',
    descripcion: 'Busca en internet y contesta con sus ligas (tarda medio minuto; una sola búsqueda con la pregunta completa). No entra a cuentas: para eso es el navegador.',
    parametros: obj({ pregunta: s('la pregunta completa y clara, sin datos personales') }),
    ejecutar: async ({ pregunta }, ctx) => ctx.averiguador.web(ctx.usuario, pregunta),
  },
  {
    nombre: 'imagen_crear',
    grupo: 'imagenes',
    descripcion: 'Hace UNA imagen (tarda como un minuto y gasta mucho del plan: una sola vez). Regresa una línea ![Imagen](…): cópiala tal cual en tu entrega para que se vea.',
    parametros: obj({ pedido: s('qué debe salir, estilo, forma y el texto exacto si lleva') }),
    ejecutar: async ({ pedido }, ctx) => {
      const linea = await ctx.averiguador.imagen(ctx.usuario, pedido, { conversacionId: ctx.conversacionId })
      ctx.imagenes?.push(linea)
      return linea
    },
  },
  {
    nombre: 'consultar_asistente',
    grupo: 'asistentes',
    descripcion:
      'Pregúntale algo a un asistente o a una ventana del servidor (listas en tus instrucciones): pendientes, avances, qué hizo, cómo va algo, por qué su sistema hizo algo. Contesta con su conversación reciente; a_fondo=true le pregunta a una copia de solo lectura de su sesión (tarda 1 a 3 min; úsalo solo si lo normal no alcanzó).',
    parametros: obj({ asistente: s('nombre del asistente'), pregunta: s('la pregunta, completa y clara'), a_fondo: { type: 'boolean' } }, ['asistente', 'pregunta']),
    ejecutar: async ({ asistente, pregunta, a_fondo }, ctx) => recortar(await ctx.consultarAsistente(asistente, String(pregunta || ''), !!a_fondo), 6000),
  },
  {
    nombre: 'proponer_solicitud',
    grupo: 'asistentes',
    descripcion:
      'Propón mandar a la terminal de un asistente que «acepta solicitudes» o de una ventana algo para HACER o INVESTIGAR con sus datos reales (construir, cambiar, arreglar, revisar a fondo, averiguar por qué pasó algo). No se manda sola: aparece un botón y la persona decide. Escribe la solicitud completa y clara, como se la diría la persona.',
    parametros: obj({ asistente: s('nombre del asistente'), texto: s('la solicitud completa') }, ['asistente', 'texto']),
    ejecutar: async ({ asistente, texto }, ctx) => ctx.proponerSolicitud(asistente, texto),
  },
  // ---------- tareas programadas de la persona (src/tareas.js) ----------
  {
    nombre: 'tareas_ver',
    grupo: 'tareas',
    descripcion: 'Las tareas programadas de la persona: id, cuándo corren, sus instrucciones completas y cómo salió la última vez.',
    parametros: { type: 'object', properties: {} },
    ejecutar: async (_a, ctx) => {
      const { tareas } = ctx.tareas.lista(ctx.usuario)
      if (!tareas.length) return 'No tiene tareas programadas.'
      return recortar(tareas.map((t) => `#${t.id} «${t.nombre}» · ${t.cuando}${t.activa ? '' : ' · EN PAUSA'}${t.corridas[0] ? ` · última vez: ${t.corridas[0].estado_txt}: ${t.corridas[0].resumen.slice(0, 300)}` : ' · no ha corrido'}\nInstrucciones:\n${t.texto}`).join('\n\n'), 14000)
    },
  },
  {
    nombre: 'tarea_guardar',
    grupo: 'tareas',
    descripcion: 'Crea una tarea programada, o cambia una si pones su id (lo que no mandes se queda igual). Le pide el sí a la persona.',
    parametros: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Solo para cambiar una que ya existe (de tareas_ver)' },
        nombre: { type: 'string' },
        instrucciones: { type: 'string', description: 'Completas: qué hacer, en qué páginas, qué entregar. Sin contraseñas.' },
        dias: { type: 'array', items: { type: 'string', enum: ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'] } },
        horas: { type: 'array', items: { type: 'string' }, description: 'De 24 horas, p. ej. ["08:30"]' },
        activa: { type: 'boolean', description: 'false = en pausa' },
      },
    },
    peligro: ({ id, instrucciones, ...a }, ctx) => {
      const t = ctx.tareas.revisar(ctx.usuario, { ...a, texto: instrucciones }, id)
      return `${id ? 'Cambiar' : 'Crear'} la tarea programada «${t.nombre}» (${textoCuando(t)}${t.activa ? '' : ', en pausa'}).\n\n${t.texto.slice(0, 1500)}${t.texto.length > 1500 ? '…' : ''}`
    },
    esPropio: () => true, // es suya: el sí lo da ella aunque no pueda autorizar otras cosas
    detallePropio: 'Guardar una de sus tareas programadas',
    ejecutar: async ({ id, instrucciones, ...a }, ctx) => {
      const t = ctx.tareas.guardar(ctx.usuario, { ...a, texto: instrucciones }, id)
      return `Guardada «${t.nombre}»: ${t.cuando}. Está en «Mis tareas».${t.tapado ? ' Se quitó algo que parecía contraseña: díselo.' : ''}`
    },
  },
]

// ---------- pantalla de la PC ----------
// Última pantalla vista por persona (para convertir [pN] en posición y saber en qué se da clic).
const fotosPc = new Map() // usuarioId -> { app, ventana, elementos: [{ ref, t, n, x, y, p }], ultimo }
// Apps donde Enter o un clic «a ciegas» puede mandar un mensaje: ahí se pide el sí.
const RX_APP_MENSAJES = /whatsapp|telegram|outlook|thunderbird|\bmail\b|correo|teams|slack|discord|messenger|signal|skype|gmail|zoom|wechat|line\b/i
// Enter en la barra de direcciones de un navegador solo abre una página (no manda nada), aunque la pestaña sea Gmail o
// WhatsApp Web: no pide el sí si se escribió en ESA barra (último clic) una dirección web de una sola línea.
const RX_NAVEGADOR = /opera|chrome|msedge|\bedge\b|firefox|brave|vivaldi|navegador|browser/i
const RX_BARRA_DIRECCION = /direcci[oó]n|address|\burl\b|omnibox|buscar o (introducir|escribir)|search or (enter|type)/i
const RX_SOLO_DIRECCION = /^\s*(https?:\/\/)?[\w-]+(\.[\w-]+)+(:\d+)?([\/?#]\S*)?\s*$/i
function enBarraDeDirecciones(foto) {
  const el = foto?.ultimo
  return !!el && RX_NAVEGADOR.test(`${foto.app} ${foto.ventana}`) && /^(Edit|ComboBox|Text|TextField)$/i.test(el.t || '') && RX_BARRA_DIRECCION.test(el.n || '')
}
function puntoPc({ ref, x, y }, ctx) {
  const foto = fotosPc.get(ctx.usuario.id) || null
  if (ref && String(ref).trim()) {
    const el = foto?.elementos.find((e) => e.ref === String(ref).trim())
    if (!el) throw new Error(`No existe ${ref}; mira la pantalla de nuevo con pc_ver_pantalla.`)
    return { el, foto, x: el.x, y: el.y }
  }
  if (!Number.isFinite(Number(x)) || !Number.isFinite(Number(y))) throw new Error('Indica ref (pN) o x,y.')
  const X = Math.round(Number(x))
  const Y = Math.round(Number(y))
  // El elemento más cercano (a 30 px o menos) dice qué hay en ese punto.
  let el = null
  let d = 31
  for (const e of foto?.elementos || []) {
    const dd = Math.hypot(e.x - X, e.y - Y)
    if (dd < d) [d, el] = [dd, e]
  }
  return { el, foto, x: X, y: Y }
}

// Abrir un script lo ejecuta: en modo solo consulta no se permite.
const RX_SCRIPT_PC = /\.(bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|sh|command|py|msi|reg)$/i
// En modo automático, abrir un archivo que se ejecuta (script o programa por ruta) sigue pidiendo el sí.
const RX_EJECUTA_PC = /\.(bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|sh|command|py|msi|reg|exe|scr|lnk|hta|jar|pif|cpl)$/i
const seEjecuta = (t) => { const v = String(t ?? '').trim(); return !/^(https?|mailto):/i.test(v) && RX_EJECUTA_PC.test(v) }
function resultadoPc(r, max = MAX_RESULTADO) {
  if (!r) return 'Sin respuesta de la PC.'
  if (r.error) throw new Error(r.error)
  return recortar(r.salida ?? '', max)
}

export const GRUPOS = ['web', 'imagenes', 'conocimiento', 'archivos', 'tickets', 'navegador', 'pc', 'whatsapp', 'apis', 'asistentes', 'tareas', 'bots']

// extras: { whatsapp: nº de puestos con WhatsApp de la persona, apis: nº de apps que puede usar, asistentes: nº de asistentes }
export function herramientasPara(usuario, grupos, extras = {}) {
  const permitidos = new Set(grupos.filter((g) => GRUPOS.includes(g)))
  if (!usuario.puede_navegador) permitidos.delete('navegador')
  if (!usuario.puede_pc) permitidos.delete('pc')
  // Sin puesto con WhatsApp: el suyo (wa_mio lo dice whatsapp.mioDe; si no viene, con navegador lo tiene ahí).
  // Con grupos compartidos y sin WhatsApp propio, del grupo whatsapp solo queda leer esos.
  const sinWa = !extras.whatsapp && !(extras.wa_mio ?? usuario.puede_navegador)
  if (sinWa && !extras.wa_compartidos && !extras.wa_consulta) permitidos.delete('whatsapp')
  if (!extras.apis) permitidos.delete('apis')
  if (!extras.bots) permitidos.delete('bots')
  if (!extras.tickets) permitidos.delete('tickets')
  if (!extras.asistentes) permitidos.delete('asistentes')
  if (!extras.tareas) permitidos.delete('tareas')
  if (!extras.web) for (const g of ['web', 'imagenes']) permitidos.delete(g)
  // Con el WhatsApp de otro puesto solo para consultar (1.57): todo lo de leer, nada de enviar.
  const deWa = (h) => (h.nombre === 'whatsapp_grupo_compartido' ? !!extras.wa_compartidos : !sinWa || (!!extras.wa_consulta && h.nombre !== 'whatsapp_enviar'))
  return HERRAMIENTAS.filter((h) => permitidos.has(h.grupo) && (h.grupo !== 'whatsapp' || deWa(h)))
}
