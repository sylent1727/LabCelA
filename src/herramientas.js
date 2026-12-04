// Herramientas de los obreros, agrupadas. A cada obrero solo se le dan los GRUPOS que su tarea necesita
// (cada definición de herramienta cuesta tokens en cada vuelta). Los resultados se recortan antes de volver al modelo.
//
// Acciones peligrosas (mandar, pagar, borrar, comandos en la PC, escribir archivos en la PC) piden el «sí»
// de la persona en pantalla antes de hacerse. Sin sí, no se hacen.
import fs from 'node:fs'
import path from 'node:path'
import { buscar } from './conocimiento.js'

export const MAX_RESULTADO = 4000

export function recortar(texto, max = MAX_RESULTADO) {
  const t = String(texto ?? '')
  if (t.length <= max) return t
  const cabeza = Math.floor(max * 0.75)
  return `${t.slice(0, cabeza)}\n…[recortado ${t.length - max} caracteres]…\n${t.slice(-(max - cabeza))}`
}

const RX_PELIGRO = /\b(enviar|env[ií]a|send|publicar|post|pagar|pay|comprar|buy|checkout|transferir|transfer|borrar|eliminar|delete|remove|confirmar|confirm|aceptar|accept|submit|firmar|sign)\b/i
const RX_COMANDO_SEGURO = /^\s*(dir|ls|Get-ChildItem|gci|type|cat|Get-Content|whoami|hostname|Get-Process|tasklist|ipconfig|pwd|Get-Location|Get-Date|date|systeminfo)\b[^;&|><`$]*$/i

function dentroDe(base, ruta) {
  const r = path.resolve(base, ruta || '.')
  const b = path.resolve(base)
  if (r !== b && !r.startsWith(b + path.sep)) throw new Error('Ruta fuera de tu espacio de trabajo.')
  return r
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
    descripcion: 'Lee un archivo de tu espacio de trabajo, o un archivo de apoyo de una skill (ruta absoluta que te dieron).',
    parametros: obj({ ruta: s('ruta relativa al espacio, o ruta de apoyo de skill') }),
    ejecutar: async ({ ruta }, ctx) => {
      let archivo
      const enSkill = path.isAbsolute(ruta) && ctx.carpetasSkills.some((c) => path.resolve(ruta).startsWith(path.resolve(c) + path.sep))
      archivo = enSkill ? path.resolve(ruta) : dentroDe(ctx.espacio, ruta)
      return recortar(fs.readFileSync(archivo, 'utf8'), 8000)
    },
  },
  {
    nombre: 'archivo_escribir',
    grupo: 'archivos',
    descripcion: 'Crea o reemplaza un archivo en tu espacio de trabajo.',
    parametros: obj({ ruta: s('ruta relativa'), contenido: s('texto completo') }),
    ejecutar: async ({ ruta, contenido }, ctx) => {
      const archivo = dentroDe(ctx.espacio, ruta)
      fs.mkdirSync(path.dirname(archivo), { recursive: true })
      fs.writeFileSync(archivo, contenido)
      return `Guardado ${ruta} (${contenido.length} caracteres).`
    },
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
]

function resultadoPc(r, max = MAX_RESULTADO) {
  if (!r) return 'Sin respuesta de la PC.'
  if (r.error) throw new Error(r.error)
  return recortar(r.salida ?? '', max)
}

export const GRUPOS = ['conocimiento', 'archivos', 'navegador', 'pc']

export function herramientasPara(usuario, grupos) {
  const permitidos = new Set(grupos.filter((g) => GRUPOS.includes(g)))
  if (!usuario.puede_navegador) permitidos.delete('navegador')
  if (!usuario.puede_pc) permitidos.delete('pc')
  return HERRAMIENTAS.filter((h) => permitidos.has(h.grupo))
}
