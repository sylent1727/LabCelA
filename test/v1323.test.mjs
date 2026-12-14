// 1.32.3: el control de la PC no se corta entre pasos (la IA tarda en pensar): el borde y la ventana se sueltan cuando
// el servidor avisa que la tarea terminó («fin_tanda») o tras 45 s sin órdenes. Correo en Gmail: borrador directo.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { createRequire } from 'node:module'
import { crearPuente } from '../src/puente.js'
import { HERRAMIENTAS } from '../src/herramientas.js'

const agentePc = createRequire(import.meta.url)('../agente-pc/agente-pc.js')
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

test('el borde se mantiene entre pasos y se quita al terminar la tarea', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-1323-'))
  // Dos órdenes con una pausa larga entre ellas (la IA pensando) y al final el aviso de que terminó.
  const ordenes = [
    [0, { id: 1, tipo: 'listar', ruta: dir }],
    [400, { id: 2, tipo: 'listar', ruta: dir }],
    [200, { id: 3, tipo: 'fin_tanda' }],
  ]
  const resultados = []
  const srv = http.createServer((req, res) => {
    if (req.url === '/api/puente/orden') {
      const sig = ordenes.shift()
      if (!sig) return setTimeout(() => ((res.statusCode = 204), res.end()), 30)
      return setTimeout(() => {
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(sig[1]))
      }, sig[0])
    }
    let cuerpo = ''
    req.on('data', (d) => (cuerpo += d))
    req.on('end', () => (resultados.push(JSON.parse(cuerpo)), res.end('{}')))
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const avisos = []
  const a = agentePc.crearAgente({ servidor: `http://127.0.0.1:${srv.address().port}`, llave: 'pc_prueba', alActividad: (activo, texto) => avisos.push([activo, texto]) })
  try {
    for (let i = 0; i < 150 && (avisos.length < 3 || resultados.length < 3); i++) await dormir(20)
    assert.deepEqual(avisos, [[true, 'Revisando archivos'], [true, 'Revisando archivos'], [false, undefined]], 'sin cortes entre los dos pasos; se quita con fin_tanda')
    assert.deepEqual(resultados.map((r) => r.id), [1, 2, 3])
    assert.equal(resultados[2].resultado.salida, 'ok')
  } finally {
    a.detener()
    srv.closeAllConnections()
    srv.close()
  }
})

test('el servidor sabe si la pregunta usó la PC y le avisa al final', () => {
  const p = crearPuente({ esperaMs: 50, limiteOrdenMs: 100 })
  const antes = Date.now()
  assert.equal(p.usadaDesde(5, antes), false)
  p.esperarOrden(5)
  p.enviar(5, { tipo: 'pantalla' }).catch(() => {})
  assert.equal(p.usadaDesde(5, antes), true)
  assert.equal(p.usadaDesde(5, Date.now() + 1000), false)
  const orq = fs.readFileSync(new URL('../src/orquestador.js', import.meta.url), 'utf8')
  assert.match(orq, /if \(puente\?\.usadaDesde\?\.\(args\.usuario\.id, desde\)\) puente\.enviar\(args\.usuario\.id, \{ tipo: 'fin_tanda' \}\)/)
  assert.match(fs.readFileSync(new URL('../agente-pc/agente-pc.js', import.meta.url), 'utf8'), /const ESPERA_LIBRE = 45000/)
})

test('correo en Gmail: la herramienta indica abrir el borrador ya lleno', () => {
  const d = HERRAMIENTAS.find((x) => x.nombre === 'pc_abrir').descripcion
  assert.match(d, /mail\.google\.com\/mail\/\?view=cm&fs=1&to=<correo>&su=<asunto>&body=<texto>/)
  assert.match(d, /«Enviar» \(eso pide permiso/)
})
