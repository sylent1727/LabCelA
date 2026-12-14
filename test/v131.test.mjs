// 1.31: modo automático de la PC (sin pedir el sí para abrir), aviso naranja mientras la usa, ratón a la vista,
// leer ventanas sin traerlas al frente, y capturas leídas con el plan de Codex (sin llave de OpenRouter).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { createRequire } from 'node:module'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearAgenteVentanas } from '../src/ventanas.js'
import { armar } from '../src/iniciar.js'
import { crearAjustes } from '../src/ajustes.js'
import { crearProveedores } from '../src/proveedores.js'
import { proveedorCodex } from '../src/llm.js'
import { HERRAMIENTAS } from '../src/herramientas.js'

const requerir = createRequire(import.meta.url)
const { crearAgente: crearAgenteVentanasLocal } = requerir('../agente-ventanas/ventanas.js')
const agentePc = requerir('../agente-pc/agente-pc.js')
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms))
const herramienta = (n) => HERRAMIENTAS.find((h) => h.nombre === n)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

test('modo automático: abrir programas y páginas ya no pide el sí; lo que se ejecuta sí', async () => {
  const abrir = herramienta('pc_abrir')
  const normal = { usuario: { id: 1, pc_automatico: false } }
  const auto = { usuario: { id: 1, pc_automatico: true } }
  assert.match(await abrir.peligro({ objetivo: 'https://mail.google.com', con: 'Opera GX' }, normal), /Abrir en tu PC/)
  assert.equal(await abrir.peligro({ objetivo: 'https://mail.google.com', con: 'Opera GX' }, auto), null)
  assert.equal(await abrir.peligro({ objetivo: 'Excel' }, auto), null)
  for (const objetivo of ['C:\\Descargas\\instalador.exe', 'limpiar.bat', 'algo.ps1', 'acceso.lnk']) assert.match(await abrir.peligro({ objetivo }, auto), /Abrir en tu PC/, objetivo)
  assert.match(await abrir.peligro({ objetivo: 'x.txt', con: 'C:\\raro\\programa.exe' }, auto), /Abrir en tu PC/)
  // Lo delicado no cambia: comandos y guardar archivos siempre piden el sí.
  assert.ok(await herramienta('pc_escribir').peligro({ ruta: 'C:\\x.txt' }, auto))
  // Solo consulta sigue igual: un .exe no se cuenta como script.
  assert.equal(abrir.construye({ objetivo: 'C:\\Programas\\opera.exe' }), false)
  assert.equal(abrir.construye({ objetivo: 'limpiar.bat' }), true)
  // Leer ventanas sin traerlas al frente: la descripción se lo dice al modelo.
  assert.match(herramienta('pc_ver_pantalla').descripcion, /SIN TRAERLA AL FRENTE/)
})

test('modo automático: cada persona lo prende en Mi PC y llega en /api/yo', async () => {
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'julio', nombre: 'Julio', clave: 'clave-julio-1', rol: 'miembro', pc: true })
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-131-'))
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const app = armar(config, { db, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => app.servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${app.servidor.address().port}`
  try {
    const login = await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario: 'julio', clave: 'clave-julio-1' }) })
    const cookie = login.headers.get('set-cookie').split(';')[0]
    const pedir = (metodo, ruta, cuerpo) => fetch(url + ruta, { method: metodo, headers: { cookie, 'content-type': 'application/json', 'x-mesa': '1' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
    assert.equal((await (await pedir('GET', '/api/yo')).json()).usuario.pc_automatico, false)
    assert.equal((await pedir('PUT', '/api/yo/pc-automatico', { activo: true })).status, 200)
    assert.equal((await (await pedir('GET', '/api/yo')).json()).usuario.pc_automatico, true)
    assert.equal(db.prepare("SELECT COUNT(*) n FROM bitacora WHERE accion = 'pc_automatico'").get().n, 1)
    assert.equal((await pedir('PUT', '/api/yo/pc-automatico', { activo: 'sí' })).status, 200)
    assert.equal((await (await pedir('GET', '/api/yo')).json()).usuario.pc_automatico, false, 'solo true lo prende')
  } finally {
    app.servidor.closeAllConnections()
    app.servidor.close()
  }
})

test('Codex ve imágenes con --image (servidor); PDF da un aviso claro', async () => {
  let visto = null
  const p = proveedorCodex({
    ejecutar: async (_c, args, op) => {
      const i = args.indexOf('--image')
      visto = { args, existe: i > 0 && fs.existsSync(args[i + 1]), imagenes: op.imagenes.length, ultimo: args.at(-1) }
      return { stdout: JSON.stringify({ texto: 'Bandeja de Gmail con 3 correos' }) }
    },
  })
  const r = await p.chat({ system: 'Lee', mensajes: [{ rol: 'user', texto: 'captura', partes: [{ tipo: 'imagen', media: 'image/png', datos: PNG.toString('base64') }] }] })
  assert.equal(r.texto, 'Bandeja de Gmail con 3 correos')
  assert.equal(visto.args[0], 'exec')
  assert.equal(visto.args[1], '--image', 'va justo después de exec')
  assert.ok(visto.existe)
  assert.equal(visto.imagenes, 1)
  assert.match(visto.ultimo, /Lee/, 'el prompt sigue al final')
  await assert.rejects(p.chat({ system: 's', mensajes: [{ rol: 'user', texto: 'x', partes: [{ tipo: 'pdf', nombre: 'a.pdf', datos: 'AA==' }] }] }), /Codex no lee PDF/)
})

test('sin llave: el lector (capturas y fotos) usa el plan de Codex y manda la imagen al agente', async () => {
  const db = abrirBase(':memory:')
  const ajustes = crearAjustes(db, null)
  ajustes.guardarGeneral({ modo_prueba: false })
  const pedidos = []
  const ventanas = {
    agentesConCodex: () => ['mesa@vps'],
    async pedirAgente(agente, orden) {
      pedidos.push({ agente, orden })
      return { texto: JSON.stringify({ texto: 'Se ve Gmail: 3 correos de GitHub' }) }
    },
  }
  const p = crearProveedores({ ajustes, db, ventanas })
  assert.equal(p.lector.motivoNo(), null)
  assert.equal(p.lector.modelo, 'codex-plan')
  const r = await p.lector.chat({ system: 'Lee', mensajes: [{ rol: 'user', texto: 'Archivo: pantalla.png', partes: [{ tipo: 'imagen', media: 'image/png', datos: PNG.toString('base64') }] }] })
  assert.equal(r.texto, 'Se ve Gmail: 3 correos de GitHub')
  assert.equal(pedidos[0].orden.tipo, 'codex')
  assert.equal(pedidos[0].orden.imagenes.length, 1)
  assert.equal(pedidos[0].orden.imagenes[0].datos, PNG.toString('base64'))
  // Con llave se queda con el lector elegido.
  ajustes.guardarLlave('openrouter', 'sk-or-v1-prueba-no-real')
  assert.notEqual(p.lector.modelo, 'codex-plan')
})

test('el agente de ventanas pasa las imágenes a Codex', async () => {
  const db = abrirBase(':memory:')
  const id = crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-131v-'))
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const app = armar(config, { db, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => app.servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${app.servidor.address().port}`
  const recibido = []
  const correrCodex = async (o) => (recibido.push(o), { codigo: 0, salida: 'visto', errores: '' })
  const { token } = crearAgenteVentanas(db, { nombre: 'mesa@vps', usuarioId: id })
  const tmux = async (args) => (args[0] === 'list-panes' ? ['%7', 'orquestador', 'claude', '/home/mesa/o', 'claude', 120, 40].join('\t') + '\n' : '')
  const agente = crearAgenteVentanasLocal({ servidor: url, llave: token, tmux, equipo: 'vps', cuenta: 'mesa', casa: datos, codex: true, correrCodex, ritmo: { tecla: 0, solicitud: 0, info: 0 } })
  try {
    await agente.ciclo()
    let listo = false
    const p = app.ventanas.pedirAgente('mesa@vps', { tipo: 'codex', prompt: 'mira', imagenes: [{ media: 'image/png', datos: PNG.toString('base64') }, { datos: 5 }] }, 5000).finally(() => (listo = true))
    while (!listo) {
      await agente.ciclo()
      await dormir(10)
    }
    assert.equal((await p).texto, 'visto')
    assert.equal(recibido[0].imagenes.length, 1, 'lo que no es base64 se descarta')
    assert.equal(recibido[0].imagenes[0].datos, PNG.toString('base64'))
  } finally {
    agente.detener?.()
    app.servidor.closeAllConnections()
    app.servidor.close()
  }
})

test('el agente de la PC avisa cuando trabaja y cuando termina (borde naranja de la app)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-131p-'))
  fs.writeFileSync(path.join(dir, 'nota.txt'), 'hola')
  let entregada = false
  const resultados = []
  const srv = http.createServer((req, res) => {
    if (req.url === '/api/puente/orden') {
      if (!entregada) {
        entregada = true
        res.setHeader('content-type', 'application/json')
        return res.end(JSON.stringify({ id: 7, tipo: 'listar', ruta: dir }))
      }
      return setTimeout(() => (res.statusCode = 204, res.end()), 30)
    }
    let cuerpo = ''
    req.on('data', (d) => (cuerpo += d))
    req.on('end', () => (resultados.push(JSON.parse(cuerpo)), res.end('{}')))
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const avisos = []
  const a = agentePc.crearAgente({ servidor: `http://127.0.0.1:${srv.address().port}`, llave: 'pc_prueba', alActividad: (activo, texto) => avisos.push([activo, texto]), esperaLibre: 60 })
  try {
    for (let i = 0; i < 100 && avisos.length < 2; i++) await dormir(20)
    assert.deepEqual(avisos, [[true, 'Revisando archivos'], [false, undefined]])
    assert.equal(resultados[0].id, 7)
  } finally {
    a.detener()
    srv.closeAllConnections()
    srv.close()
  }
  assert.equal(agentePc.textoAviso({ tipo: 'pantalla', ventana: 'Opera GX' }), 'Revisando «Opera GX»')
  assert.equal(agentePc.textoAviso({ tipo: 'clic', nombre: 'Redactar' }), 'Clic en «Redactar»')
})

test('aviso naranja, ratón a la vista y regresar la ventana: revisión del código', () => {
  const aviso = fs.readFileSync(new URL('../escritorio/aviso-control.cjs', import.meta.url), 'utf8')
  assert.match(aviso, /setIgnoreMouseEvents\(true\)/, 'los clics pasan a lo de abajo')
  assert.match(aviso, /setContentProtection\(true\)/, 'no sale en las capturas del agente')
  assert.match(aviso, /focusable: false/)
  const { htmlPastilla, htmlBorde } = requerir('../escritorio/aviso-control.cjs')
  assert.match(htmlPastilla(), /Detener/)
  assert.match(htmlBorde(), /border:4px solid #e8743b/)
  const main = fs.readFileSync(new URL('../escritorio/main.cjs', import.meta.url), 'utf8')
  assert.match(main, /alActividad: \(activo, texto\)/)
  const pantalla = fs.readFileSync(new URL('../agente-pc/pantalla.js', import.meta.url), 'utf8')
  assert.match(pantalla, /async function moverWin\(/)
  assert.match(pantalla, /await moverWin\(n, o\.x, o\.y\)/)
  assert.match(pantalla, /devolverFoco\(\)/)
  assert.match(pantalla, /if \(alFrente\) await alFrenteWin\(\)/)
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
  assert.match(html, /id="pc-automatico"/)
})
