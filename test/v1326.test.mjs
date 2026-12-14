// 1.32.6: las autorizaciones también salen en la pantalla de la PC (ventana encima de todo con Permitir / No), para
// que la persona las vea aunque tenga otra app al frente. Contestar en un lado cierra el otro.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { createRequire } from 'node:module'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'
import { crearPuente } from '../src/puente.js'

const requerir = createRequire(import.meta.url)
const agentePc = requerir('../agente-pc/agente-pc.js')
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

async function montar() {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-1326-'))
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '', solo_consulta: false }
  const db = abrirBase(':memory:')
  const beto = crearUsuario(db, { usuario: 'beto', nombre: 'Beto', clave: 'clave-beto-123', rol: 'admin' })
  let emitidas = 0
  const obrero = proveedorFalso('obrero', (p) => {
    if (p.system.startsWith('Clasifica')) return { texto: '{"ruta":"herramientas","grupos":["archivos"],"skills":[]}' }
    if (!emitidas++) return { llamadas: [{ id: 'w1', nombre: 'archivo_escribir', args: { ruta: 'nota.txt', contenido: 'hola' } }] }
    return { texto: 'Listo.' }
  })
  const puente = crearPuente({ esperaMs: 200 })
  const { servidor } = armar(config, { db, cabeza: proveedorFalso('cabeza', () => ({})), obrero, navegador: {}, puente })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const r = await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario: 'beto', clave: 'clave-beto-123' }) })
  const cookie = r.headers.get('set-cookie').split(';')[0]
  const pedir = (metodo, ruta, cuerpo) =>
    fetch(url + ruta, { method: metodo, headers: { 'content-type': 'application/json', 'x-mesa': '1', cookie }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) })
  const betoId = Number(beto?.id ?? db.prepare("SELECT id FROM usuarios WHERE usuario = 'beto'").get().id)
  const cerrar = () => {
    servidor.closeAllConnections()
    servidor.close()
  }
  return { db, puente, pedir, betoId, cerrar }
}

// PC falsa: siempre hay una espera abierta (como el agente real) y junta las órdenes que llegan.
function pcFalsa(puente, usuarioId) {
  const llegadas = []
  let viva = true
  ;(async () => {
    while (viva) {
      const o = await puente.esperarOrden(usuarioId)
      if (o) llegadas.push(o)
    }
  })()
  return {
    async orden(tipo) {
      for (let i = 0; i < 250; i++) {
        const k = llegadas.findIndex((o) => o.tipo === tipo)
        if (k >= 0) return llegadas.splice(k, 1)[0]
        await dormir(20)
      }
      throw new Error(`no llegó la orden ${tipo}`)
    },
    // Lo que queda sin contestar (p. ej. el cierre) se contesta para no dejar esperas abiertas.
    parar() {
      viva = false
      for (const o of llegadas) puente.entregarResultado(usuarioId, o.id, { salida: 'ok' })
    },
  }
}

test('la autorización sale en la PC y contestar ahí la resuelve (la web se entera)', async () => {
  const { db, puente, pedir, betoId, cerrar } = await montar()
  try {
    const pc = pcFalsa(puente, betoId)
    const conv = await (await pedir('POST', '/api/conversaciones', {})).json()
    const respuesta = pedir('POST', `/api/conversaciones/${conv.id}/preguntar`, { texto: 'guarda nota' }).then((r) => r.text())
    const orden = await pc.orden('aprobar')
    assert.match(orden.texto, /nota\.txt|Guardar|archivo/i)
    assert.ok(orden.aprobacion > 0)
    puente.entregarResultado(betoId, orden.id, { si: true })
    const eventos = await respuesta
    assert.match(eventos, /"tipo":"aprobacion_contestada","id":\d+,"si":true,"donde":"en su PC"/)
    assert.equal(db.prepare('SELECT resultado FROM autorizaciones WHERE id = ?').get(orden.aprobacion).resultado, 'aprobó')
    const cierre = await pc.orden('aprobar_cerrar')
    puente.entregarResultado(betoId, cierre.id, { salida: 'ok' })
    assert.equal(cierre.aprobacion, orden.aprobacion, 'se cierra la ventana de permiso')
    assert.equal(puente.usadaDesde(betoId, 1), false, 'pedir permiso no cuenta como usar la PC')
    pc.parar()
  } finally {
    cerrar()
  }
})

test('si se contesta en la web, la ventana de la PC se cierra', async () => {
  const { db, puente, pedir, betoId, cerrar } = await montar()
  try {
    const pc = pcFalsa(puente, betoId)
    const conv = await (await pedir('POST', '/api/conversaciones', {})).json()
    const respuesta = pedir('POST', `/api/conversaciones/${conv.id}/preguntar`, { texto: 'guarda nota' }).then((r) => r.text())
    const orden = await pc.orden('aprobar')
    assert.equal((await pedir('POST', `/api/aprobaciones/${orden.aprobacion}`, { si: false })).status, 200)
    const cierre = await pc.orden('aprobar_cerrar')
    puente.entregarResultado(betoId, cierre.id, { salida: 'ok' })
    assert.equal(cierre.aprobacion, orden.aprobacion)
    // Lo que conteste tarde la ventana ya no cuenta.
    puente.entregarResultado(betoId, orden.id, { si: true })
    assert.match(await respuesta, /"tipo":"aprobacion_contestada","id":\d+,"si":false/)
    assert.equal(db.prepare('SELECT resultado FROM autorizaciones WHERE id = ?').get(orden.aprobacion).resultado, 'rechazó')
    pc.parar()
  } finally {
    cerrar()
  }
})

test('agente de la PC: muestra la autorización, no da clics mientras espera y la cierra si se contestó en otro lado', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-1326-pc-'))
  const ordenes = [
    { id: 'a1', tipo: 'aprobar', aprobacion: 7, texto: 'Clic en «Enviar»' },
    { id: 'c1', tipo: 'clic', x: 1, y: 1 },
    { id: 'l1', tipo: 'listar', ruta: dir },
    { id: 'z1', tipo: 'aprobar_cerrar', aprobacion: 7 },
  ]
  const resultados = []
  const srv = http.createServer((req, res) => {
    if (req.url === '/api/puente/orden') {
      const sig = ordenes.shift()
      if (!sig) return setTimeout(() => ((res.statusCode = 204), res.end()), 30)
      res.setHeader('content-type', 'application/json')
      return res.end(JSON.stringify(sig))
    }
    let cuerpo = ''
    req.on('data', (d) => (cuerpo += d))
    req.on('end', () => (resultados.push(JSON.parse(cuerpo)), res.end('{}')))
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const pedidos = []
  let cerrada = 0
  let terminar
  const a = agentePc.crearAgente({
    servidor: `http://127.0.0.1:${srv.address().port}`,
    llave: 'pc_prueba',
    esperaLibre: 50,
    alAprobar: (texto) => (pedidos.push(texto), new Promise((r) => (terminar = r))),
    alCerrarAprobacion: () => {
      cerrada++
      terminar(null)
    },
  })
  try {
    for (let i = 0; i < 150 && resultados.length < 4; i++) await dormir(20)
    const de = (id) => resultados.find((r) => r.id === id)?.resultado
    assert.deepEqual(pedidos, ['Clic en «Enviar»'])
    assert.match(de('c1').error, /autorización en la pantalla/, 'no da clics con el permiso abierto')
    assert.ok(Array.isArray(de('l1').archivos) || !de('l1').error, 'leer archivos sí se puede')
    assert.equal(cerrada, 1)
    assert.equal(de('z1').salida, 'ok')
    assert.match(de('a1').error, /sin contestar/)
  } finally {
    a.detener()
    srv.closeAllConnections()
    srv.close()
  }
})

test('la ventana de permiso escapa el texto y solo cambia el título con Permitir / No', () => {
  const { htmlPermiso } = requerir('../escritorio/aviso-control.cjs')
  const h = htmlPermiso('<img src=x onerror=alert(1)> «Enviar»')
  assert.ok(!h.includes('<img src=x'))
  assert.match(h, /&lt;img src=x onerror=alert\(1\)&gt; «Enviar»/)
  assert.match(h, /document\.title='si'/)
  assert.match(h, /document\.title='no'/)
  const main = fs.readFileSync(new URL('../escritorio/main.cjs', import.meta.url), 'utf8')
  assert.match(main, /alAprobar: \(texto\) => elAviso\(\)\.pedirPermiso\(texto\)/)
})
