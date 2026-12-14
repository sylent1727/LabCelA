// 1.29: pc_abrir busca el programa de verdad, abre una página EN el navegador pedido y no inventa direcciones.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import nodePath from 'node:path'
const path = nodePath.win32 // el disco falso es de Windows aunque la prueba corra en Mac o Linux
import { createRequire } from 'node:module'
import { HERRAMIENTAS } from '../src/herramientas.js'

const { crearAbridor, tipoDe } = createRequire(import.meta.url)('../agente-pc/abrir.js')

// Disco falso de Windows: Opera GX instalado y unos accesos en el menú Inicio.
function discoFalso(archivos) {
  const norm = (p) => path.normalize(p).toLowerCase()
  const set = new Set(archivos.map(norm))
  const originales = archivos.map((p) => path.normalize(p)) // Windows no distingue mayúsculas, pero las conserva
  const hijos = (dir) => {
    const d = norm(dir) + path.sep
    const r = new Map()
    for (const f of originales) if (f.toLowerCase().startsWith(d)) {
      const resto = f.slice(d.length).split(path.sep)
      r.set(resto[0], resto.length > 1)
    }
    return [...r].map(([name, esDir]) => ({ name, isDirectory: () => esDir }))
  }
  return {
    statSync: (p) => {
      if (!set.has(norm(p))) throw new Error('no existe')
      return { isFile: () => true }
    },
    existsSync: (p) => set.has(norm(p)),
    readdirSync: (dir) => {
      const h = hijos(dir)
      if (!h.length) throw new Error('no existe')
      return h
    },
  }
}
const ENTORNO = { LOCALAPPDATA: 'C:\\U\\AppData\\Local', APPDATA: 'C:\\U\\AppData\\Roaming', ProgramData: 'C:\\ProgramData', ProgramFiles: 'C:\\Program Files' }
const MENU = 'C:\\U\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs'
const disco = discoFalso([
  'C:\\U\\AppData\\Local\\Programs\\Opera GX\\opera.exe',
  `${MENU}\\Opera GX Browser.lnk`,
  `${MENU}\\Microsoft Office\\Excel.lnk`,
  `${MENU}\\WhatsApp.lnk`,
  `${MENU}\\Herramientas\\Desinstalar WhatsApp.lnk`,
  'C:\\Docs\\reporte.pdf',
])

function abridor(extra = {}) {
  const lanzados = []
  const a = crearAbridor({ plataforma: 'win32', entorno: ENTORNO, sistema: disco, lanzar: (c, args) => lanzados.push([c, ...args]), existeComando: (n) => n === 'notepad', ...extra })
  return { a, lanzados }
}

test('tipoDe distingue direcciones, páginas internas, rutas y programas', () => {
  assert.equal(tipoDe('https://mail.google.com'), 'url')
  assert.equal(tipoDe('mailto:ana@x.com'), 'url')
  assert.equal(tipoDe('opera://mail.google.com'), 'interna')
  assert.equal(tipoDe('chrome://settings'), 'interna')
  assert.equal(tipoDe('mail.google.com'), 'web-sin-https')
  assert.equal(tipoDe('C:\\Docs\\reporte.pdf'), 'ruta')
  assert.equal(tipoDe('reporte.pdf'), 'programa')
  assert.equal(tipoDe('Opera GX'), 'programa')
})

test('abre Gmail EN Opera GX con el exe real; los programas salen del menú Inicio', () => {
  const { a, lanzados } = abridor()
  assert.match(a.abrir({ objetivo: 'https://mail.google.com', con: 'Opera GX' }).salida, /con Opera GX \(opera\.exe\)/)
  assert.deepEqual(lanzados.at(-1), ['C:\\U\\AppData\\Local\\Programs\\Opera GX\\opera.exe', 'https://mail.google.com'])
  a.abrir({ objetivo: 'mail.google.com', con: 'opera gx' })
  assert.deepEqual(lanzados.at(-1).slice(1), ['https://mail.google.com'], 'sin https se le agrega')
  a.abrir({ objetivo: 'Excel' })
  assert.deepEqual(lanzados.at(-1), ['cmd.exe', '/c', 'start', '""', `${MENU}\\Microsoft Office\\Excel.lnk`])
  a.abrir({ objetivo: 'whatsapp' })
  assert.equal(lanzados.at(-1)[4], `${MENU}\\WhatsApp.lnk`, 'nunca el de desinstalar')
  a.abrir({ objetivo: 'notepad' })
  assert.deepEqual(lanzados.at(-1), ['cmd.exe', '/c', 'start', '""', 'notepad'])
  a.abrir({ objetivo: 'https://github.com' })
  assert.deepEqual(lanzados.at(-1), ['cmd.exe', '/c', 'start', '""', 'https://github.com'])
  a.abrir({ objetivo: 'C:\\Docs\\reporte.pdf' })
  assert.equal(lanzados.at(-1)[4], 'C:\\Docs\\reporte.pdf')
})

test('dice la verdad cuando no puede: dirección interna, programa que no existe, ruta que no existe', () => {
  const { a, lanzados } = abridor()
  assert.throws(() => a.abrir({ objetivo: 'opera://mail.google.com' }), /no es una dirección web normal[\s\S]*con «Opera GX»/)
  assert.throws(() => a.abrir({ objetivo: 'Opera Neon' }), /No encontré el programa «Opera Neon»[\s\S]*Parecidos en el menú Inicio: Opera GX Browser/)
  assert.throws(() => a.abrir({ objetivo: 'https://x.com', con: 'Safari' }), /No encontré el programa «Safari»/)
  assert.throws(() => a.abrir({ objetivo: 'C:\\Docs\\no.pdf' }), /No existe/)
  assert.throws(() => a.abrir({ objetivo: '' }), /Falta qué abrir/)
  assert.equal(lanzados.length, 0, 'no lanzó nada a ciegas')
})

test('Mac: «con» usa open -a', () => {
  const llamadas = []
  const a = crearAbridor({ plataforma: 'darwin', abrirMac: (args) => llamadas.push(args) })
  a.abrir({ objetivo: 'https://mail.google.com', con: 'Opera GX' })
  a.abrir({ objetivo: 'Safari' })
  assert.deepEqual(llamadas, [['-a', 'Opera GX', 'https://mail.google.com'], ['-a', 'Safari']])
})

test('la herramienta pc_abrir manda «con» y lo muestra en la aprobación', async () => {
  const h = HERRAMIENTAS.find((x) => x.nombre === 'pc_abrir')
  assert.ok(h.parametros.properties.con)
  assert.match(h.descripcion, /Nunca inventes direcciones como opera:\/\//)
  assert.equal(await h.peligro({ objetivo: 'https://mail.google.com', con: 'Opera GX' }), 'Abrir en tu PC: https://mail.google.com con Opera GX')
  let enviado
  const ctx = { usuario: { id: 1 }, puente: { enviar: async (_id, o) => ((enviado = o), { salida: 'ok' }) } }
  await h.ejecutar({ objetivo: 'https://mail.google.com', con: 'Opera GX' }, ctx)
  assert.deepEqual(enviado, { tipo: 'abrir', objetivo: 'https://mail.google.com', con: 'Opera GX' })
})
