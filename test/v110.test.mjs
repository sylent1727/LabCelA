// v1.10: el panel del navegador se usa como un navegador normal (pestañas, atrás/adelante, rueda, teclado directo,
// tamaño del panel y ventana real en la misma computadora). No gasta: no usa modelos.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { abrirBase } from '../src/db.js'
import { armar } from '../src/iniciar.js'
import { proveedorFalso } from '../src/llm.js'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-'))

// Navegador falso: anota cada orden que le llega.
function navegadorFalso() {
  const llamadas = []
  const anota = (nombre) => async (_u, ...args) => {
    llamadas.push([nombre, ...args])
  }
  return {
    llamadas,
    captura: async () => Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    estado: async () => ({ url: 'https://ejemplo.com/', titulo: 'Ejemplo', pestanas: [{ titulo: 'Ejemplo', url: 'https://ejemplo.com/', activa: true }], ventana: false }),
    ir: anota('ir'),
    clicXY: anota('clicXY'),
    mover: anota('mover'),
    rueda: anota('rueda'),
    teclear: anota('teclear'),
    teclaManual: anota('tecla'),
    atras: anota('atras'),
    adelante: anota('adelante'),
    recargar: anota('recargar'),
    tamano: async (_u, ancho, alto) => (llamadas.push(['tamano', ancho, alto]), { width: ancho, height: alto }),
    pestana: anota('pestana'),
    nuevaPestana: anota('nuevaPestana'),
    cerrarPestana: anota('cerrarPestana'),
    ventana: async (_u, visible) => (llamadas.push(['ventana', visible]), { ventana: visible }),
  }
}

async function servidor(navegador) {
  const db = abrirBase(':memory:')
  const falso = proveedorFalso('x', async () => ({ texto: 'ok' }))
  const config = { puerto: 0, host: '127.0.0.1', datos: tmp(), navegador: {}, precios: {}, instrucciones: '' }
  const r = armar(config, { db, navegador, whatsapp: null, obrero: falso, cabeza: falso })
  await new Promise((ok) => r.servidor.listen(0, '127.0.0.1', ok))
  const url = `http://127.0.0.1:${r.servidor.address().port}`
  const pedir = (metodo, ruta, cuerpo, cabeceras = {}) =>
    fetch(url + ruta, {
      method: metodo,
      headers: { 'content-type': 'application/json', 'x-mesa': '1', ...cabeceras },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    })
  await pedir('POST', '/api/instalacion', { codigo: r.instalacion.codigo, usuario: 'dev', nombre: 'Dev', clave: 'clave-dev-123' })
  const cookie = (await pedir('POST', '/api/login', { usuario: 'dev', clave: 'clave-dev-123' })).headers.get('set-cookie').split(';')[0]
  const como = (metodo, ruta, cuerpo) => pedir(metodo, ruta, cuerpo, { cookie })
  return { db, como, pedir, cookie, cerrar: () => r.servidor.close() }
}

test('panel del navegador: estado, historial, rueda, pestañas, tamaño y ventana real solo en la misma computadora', async () => {
  const nav = navegadorFalso()
  const s = await servidor(nav)
  try {
    const estado = await (await s.como('GET', '/api/navegador/estado')).json()
    assert.equal(estado.url, 'https://ejemplo.com/')
    assert.equal(estado.local, true, 'la prueba corre en la misma computadora')

    for (const accion of ['atras', 'adelante', 'recargar']) assert.equal((await s.como('POST', '/api/navegador/historial', { accion })).status, 200)
    await s.como('POST', '/api/navegador/clic', { x: 10, y: 20, veces: 2 })
    await s.como('POST', '/api/navegador/clic', { x: 5, y: 6, boton: 'right' })
    await s.como('POST', '/api/navegador/rueda', { x: 100, y: 100, dx: 0, dy: 300 })
    await s.como('POST', '/api/navegador/mover', { x: 50, y: 60 })
    await s.como('POST', '/api/navegador/pestana', { accion: 'nueva' })
    await s.como('POST', '/api/navegador/pestana', { indice: 0 })
    await s.como('POST', '/api/navegador/pestana', { accion: 'cerrar', indice: 1 })
    assert.deepEqual(await (await s.como('POST', '/api/navegador/tamano', { ancho: 900, alto: 600 })).json(), { width: 900, height: 600 })
    assert.equal((await s.como('POST', '/api/navegador/ventana', { visible: true })).status, 200)

    assert.deepEqual(nav.llamadas, [
      ['atras'],
      ['adelante'],
      ['recargar'],
      ['clicXY', 10, 20, { boton: undefined, veces: 2 }],
      ['clicXY', 5, 6, { boton: 'right', veces: undefined }],
      ['rueda', 100, 100, 0, 300],
      ['mover', 50, 60],
      ['nuevaPestana'],
      ['pestana', 0],
      ['cerrarPestana', 1],
      ['tamano', 900, 600],
      ['ventana', true],
    ])

    // Sin sesión no hay navegador, y sin la cabecera propia no se manda nada (CSRF).
    assert.equal((await s.pedir('GET', '/api/navegador/estado')).status, 401)
    assert.equal((await s.pedir('POST', '/api/navegador/historial', { accion: 'atras' }, { cookie: s.cookie, 'x-mesa': '' })).status, 403)

    // Sin permiso de navegador: 403.
    s.db.prepare('UPDATE usuarios SET puede_navegador = 0').run()
    assert.equal((await s.como('GET', '/api/navegador/estado')).status, 403)
  } finally {
    s.cerrar()
  }
})

// Navegador real (Edge/Chrome instalado). Solo corre con MESA_PRUEBA_NAVEGADOR=1.
test('navegador real: pestañas, atrás/adelante, rueda, teclas y tamaño del panel', { skip: process.env.MESA_PRUEBA_NAVEGADOR !== '1' }, async () => {
  const { crearGestorNavegador } = await import('../src/navegador.js')
  const web = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    const titulo = req.url === '/b' ? 'Página B' : 'Página A'
    res.end(`<title>${titulo}</title><body style="height:4000px"><input id="caja" autofocus><a href="/b" id="ir">a B</a>`)
  })
  await new Promise((ok) => web.listen(0, '127.0.0.1', ok))
  const base = `http://127.0.0.1:${web.address().port}`
  const nav = crearGestorNavegador({ carpetaDatos: tmp(), canal: 'msedge', sinVentana: true })
  const u = { id: 1, usuario: 'prueba' }
  try {
    assert.deepEqual(await nav.tamano(u, 900, 600), { width: 900, height: 600 })
    await nav.ir(u, base + '/')
    const p = await nav.pagina(u)
    assert.deepEqual(p.viewportSize(), { width: 900, height: 600 }, 'la página toma el tamaño del panel')

    // Teclado directo: texto y teclas especiales; una tecla que no existe se rechaza.
    await p.click('#caja')
    await nav.teclear(u, 'hola')
    await nav.teclaManual(u, 'Backspace')
    await nav.teclaManual(u, 'ControlOrMeta+a')
    await nav.teclear(u, 'mundo')
    assert.equal(await p.inputValue('#caja'), 'mundo')
    await assert.rejects(nav.teclaManual(u, 'rm -rf'), /Tecla no válida/)

    // Rueda: baja la página.
    await nav.rueda(u, 100, 100, 0, 800)
    await p.waitForFunction(() => window.scrollY > 0)

    // Atrás / adelante.
    await p.click('#ir')
    await p.waitForURL(base + '/b')
    await nav.atras(u)
    await p.waitForURL(base + '/')
    await nav.adelante(u)
    await p.waitForURL(base + '/b')

    // Pestañas: nueva, cambiar, cerrar (siempre queda una). La nueva también toma el tamaño del panel.
    await nav.nuevaPestana(u)
    let e = await nav.estado(u)
    assert.equal(e.pestanas.length, 2)
    assert.equal(e.pestanas[1].activa, true)
    assert.deepEqual((await nav.pagina(u)).viewportSize(), { width: 900, height: 600 })
    await nav.pestana(u, 0)
    e = await nav.estado(u)
    assert.equal(e.titulo, 'Página B')
    await nav.cerrarPestana(u, 1)
    await nav.cerrarPestana(u, 0)
    e = await nav.estado(u)
    assert.equal(e.pestanas.length, 1)
    assert.equal(e.url, 'about:blank')
    assert.equal(e.ventana, false)

    // Ventana real: se abre con el mismo perfil; si la persona la cierra con la ×, se vuelve al panel.
    await nav.ir(u, base + '/b')
    assert.deepEqual(await nav.ventana(u, true), { ventana: true })
    e = await nav.estado(u)
    assert.equal(e.ventana, true)
    assert.equal(e.url, base + '/b', 'sigue en la misma página')
    await (await nav.pagina(u)).context().close() // como si la persona cerrara la ventana
    e = await nav.estado(u)
    assert.equal(e.ventana, false, 'cerrar la ventana regresa al panel, no la vuelve a abrir')
  } finally {
    await nav.cerrarTodo()
    web.close()
  }
})

// En Mac la carpeta temporal /var es un enlace a /private/var: la lista de tickets debe salir igual si la carpeta
// configurada pasa por un enlace (aquí se simula con un enlace de carpeta).
test('tickets: rutas correctas aunque la carpeta configurada sea un enlace (como /var en Mac)', async () => {
  const { listarTickets } = await import('../src/tickets.js')
  const real = tmp()
  fs.mkdirSync(path.join(real, '2026'))
  fs.writeFileSync(path.join(real, '2026', 'folio-1.txt'), 'Pantalla no enciende')
  const enlace = path.join(tmp(), 'tickets')
  fs.symlinkSync(real, enlace, 'junction')
  assert.deepEqual(listarTickets(enlace), ['2026/folio-1.txt'])
  assert.deepEqual(listarTickets(enlace, '2026'), ['2026/folio-1.txt'])
})

// ---------- «mis carpetas» va a la PC de la persona, no al espacio del servidor ----------
test('archivo_*: una ruta de computadora (C:\\…, /Users/…, ~) no se busca en el espacio y manda a usar la PC', async () => {
  const { HERRAMIENTAS, esRutaDeComputadora } = await import('../src/herramientas.js')
  for (const r of [String.raw`C:\Users\Ana\Documents\trabajo`, 'c:/x', String.raw`\\servidor\compartida`, '/Users/ana/proyectos', '~/proyectos', '~']) assert.equal(esRutaDeComputadora(r), true, r)
  for (const r of ['proyectos', '.', 'notas/hoy.txt', '']) assert.equal(esRutaDeComputadora(r), false, r)
  const listar = HERRAMIENTAS.find((h) => h.nombre === 'archivo_listar')
  const espacio = tmp()
  await assert.rejects(listar.ejecutar({ carpeta: String.raw`C:\Users\Ana\Documents\trabajo` }, { espacio }), /pc_listar/)
  assert.equal(await listar.ejecutar({ carpeta: '.' }, { espacio }), '(vacío)')
})

test('con la PC conectada, si el triaje elige «archivos» el obrero también recibe las herramientas de la PC', async () => {
  const { crearOrquestador, DESCRIPCION_GRUPOS } = await import('../src/orquestador.js')
  const { crearUsuario } = await import('../src/auth.js')
  const db = abrirBase(':memory:')
  const id = crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', tope: 2, pc: true })
  const fila = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id)
  const usuario = { ...fila, puede_pc: !!fila.puede_pc, puede_navegador: !!fila.puede_navegador }
  const ordenes = []
  let conectada = true
  const puente = { conectado: () => conectada, enviar: async (_id, orden) => (ordenes.push(orden), { salida: 'labcel-ia/\nvigia-pc/' }) }
  const llamadas = []
  const RUTA = String.raw`C:\Users\Brayan\Documents\trabajo`
  const obrero = proveedorFalso('obrero', async (p) => {
    llamadas.push(p)
    if (p.system.startsWith('Clasifica')) return { texto: JSON.stringify({ ruta: 'herramientas', grupos: ['archivos'], skills: [] }) }
    if (!p.mensajes.some((m) => m.rol === 'tool')) return { llamadas: [{ id: 'l1', nombre: 'pc_listar', args: { ruta: RUTA } }] }
    return { texto: '```json\n' + JSON.stringify({ ruta: RUTA }) + '\n```\nTienes 2 carpetas: labcel-ia y vigia-pc.' }
  })
  const orq = crearOrquestador({
    db, cabeza: proveedorFalso('cabeza', async () => ({ texto: '{}' })), obrero, obtenerSkills: () => new Map(), carpetasSkills: [],
    navegador: null, puente, espacioDe: () => tmp(), whatsapp: null, conectores: null, config: {},
  })
  const conv = () => Number(db.prepare('INSERT INTO conversaciones (usuario_id) VALUES (?)').run(id).lastInsertRowid)
  const r = await orq.preguntar({ usuario, conversacionId: conv(), texto: `y en ${RUTA}?`, pedirAprobacion: async () => true })

  assert.ok(llamadas[0].system.includes(DESCRIPCION_GRUPOS), 'el triaje sabe qué es cada grupo')
  assert.match(DESCRIPCION_GRUPOS, /pc: la COMPUTADORA/)
  const nombres = llamadas.find((p) => p.herramientas?.length).herramientas.map((h) => h.nombre)
  assert.ok(nombres.includes('pc_listar') && nombres.includes('archivo_listar'), nombres.join(','))
  assert.deepEqual(ordenes, [{ tipo: 'listar', ruta: RUTA }])
  assert.equal(r.texto, 'Tienes 2 carpetas: labcel-ia y vigia-pc.', 'sin los argumentos pegados en la entrega')

  // Sin la PC conectada no se agregan (el obrero no gasta en herramientas que fallarían).
  conectada = false
  llamadas.length = 0
  await orq.preguntar({ usuario, conversacionId: conv(), texto: 'lista mis archivos', pedirAprobacion: async () => true })
  const sinPc = llamadas.find((p) => p.herramientas?.length).herramientas.map((h) => h.nombre)
  assert.equal(sinPc.includes('pc_listar'), false)
})

test('limpiarEntrega quita argumentos pegados pero no deja vacía una entrega', async () => {
  const { limpiarEntrega } = await import('../src/orquestador.js')
  assert.equal(limpiarEntrega('json\n{"carpeta":"proyectos"}\nNo tienes carpetas en "proyectos".'), 'No tienes carpetas en "proyectos".')
  assert.equal(limpiarEntrega('```json\n{"a":1}\n```\nListo.'), 'Listo.')
  assert.equal(limpiarEntrega('{"a":1}'), '{"a":1}', 'si solo hay eso, se deja')
  assert.equal(limpiarEntrega('Total: 3 equipos.'), 'Total: 3 equipos.')
})
