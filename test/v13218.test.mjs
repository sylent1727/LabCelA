// 1.32.18: medición del panel del navegador (solo admin/dev) para saber por qué va lento.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { crearDiagnostico, causaProbable, VENTANA_MS } from '../src/diagnostico-navegador.js'
import { armar } from '../src/iniciar.js'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'

const sistemaBien = () => ({ nucleos: 4, carga: 0.5, memoriaLibreMB: 4000, memoriaTotalMB: 8000, procesoMB: 100 })

test('cuenta imágenes enviadas, perdidas, KB y espera de la red en los últimos 10 s', () => {
  let t = 0
  const d = crearDiagnostico({ ahora: () => t, sistema: sistemaBien })
  for (let i = 0; i < 8; i++) d.cuadro(1, 10240, true)
  d.cuadro(1, 10240, false)
  d.cuadro(1, 10240, false)
  d.espera(1, 500)
  const v = d.datos(1).video
  assert.equal(v.imagenesPorSegundo, 1)
  assert.equal(v.enviadasPorSegundo, 0.8)
  assert.equal(v.perdidas, 20)
  assert.equal(v.kbPorSegundo, 8)
  assert.equal(v.esperaRedMs, 50)
  // Otra persona no se mezcla, y lo viejo se olvida.
  assert.equal(d.datos(2).video.imagenesPorSegundo, 0)
  t = VENTANA_MS + 1
  assert.equal(d.datos(1).video.imagenesPorSegundo, 0)
})

test('las órdenes se promedian solo del último minuto', () => {
  let t = 0
  const d = crearDiagnostico({ ahora: () => t, sistema: sistemaBien })
  d.orden(1, 'clic', 100)
  d.orden(1, 'clic', 300)
  assert.deepEqual(d.datos(1).ordenes, { cuantas: 2, promedioMs: 200, maximoMs: 300 })
  t = 61_000
  assert.deepEqual(d.datos(1).ordenes, { cuantas: 0, promedioMs: null, maximoMs: null })
})

test('causa probable en palabras sencillas', () => {
  const video = { imagenesPorSegundo: 10, enviadasPorSegundo: 10, perdidas: 0, kbPorSegundo: 100, esperaRedMs: 0 }
  const ordenes = { cuantas: 3, promedioMs: 200, maximoMs: 300 }
  assert.equal(causaProbable({ video, ordenes, servidor: sistemaBien() }), 'Va bien.')
  assert.match(causaProbable({ video, ordenes, servidor: { ...sistemaBien(), carga: 9 } }), /muy ocupado/)
  assert.match(causaProbable({ video, ordenes, servidor: { ...sistemaBien(), memoriaLibreMB: 300 } }), /sin memoria/)
  assert.equal(causaProbable({ video, ordenes, servidor: { ...sistemaBien(), memoriaLibreMB: 300, memoriaFiable: false } }), 'Va bien.', 'Mac: la memoria no cuenta')
  assert.match(causaProbable({ video: { ...video, perdidas: 40 }, ordenes, servidor: sistemaBien() }), /conexión/)
  assert.match(causaProbable({ video: { ...video, esperaRedMs: 400 }, ordenes, servidor: sistemaBien() }), /conexión/)
  assert.match(causaProbable({ video, ordenes: { ...ordenes, promedioMs: 2000 }, servidor: sistemaBien() }), /tarda en hacer los clics/)
  // Una página quieta no manda imágenes: eso no es lentitud.
  assert.equal(causaProbable({ video: { ...video, imagenesPorSegundo: 0, enviadasPorSegundo: 0 }, ordenes, servidor: sistemaBien() }), 'Va bien.')
})

test('la ruta es solo para admin y dev', async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-13218-'))
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-ana-1', rol: 'admin' })
  crearUsuario(db, { usuario: 'luis', nombre: 'Luis', clave: 'clave-luis-1', rol: 'miembro' })
  const { servidor } = armar({ puerto: 0, host: '127.0.0.1', datos, navegador: {}, precios: {}, instrucciones: '' }, { db, navegador: {} })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (u) =>
    (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario: u, clave: `clave-${u}-1` }) })).headers.get('set-cookie').split(';')[0]
  try {
    const admin = await fetch(url + '/api/navegador/diagnostico', { headers: { cookie: await entrar('ana') } })
    assert.equal(admin.status, 200)
    const d = await admin.json()
    assert.equal(typeof d.causa, 'string') // depende de la máquina: en GitHub la Mac está ocupada compilando
    assert.deepEqual(Object.keys(d.video).sort(), ['enviadasPorSegundo', 'esperaRedMs', 'imagenesPorSegundo', 'kbPorSegundo', 'perdidas'])
    assert.ok(d.servidor.memoriaTotalMB > 0)
    const miembro = await fetch(url + '/api/navegador/diagnostico', { headers: { cookie: await entrar('luis') } })
    assert.equal(miembro.status, 403)
  } finally {
    servidor.close()
  }
})

test('la pantalla muestra la línea solo a admin/dev y mide clics y teclas, no ir a direcciones', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
  const srv = fs.readFileSync(new URL('../src/servidor.js', import.meta.url), 'utf8')
  assert.match(html, /id="nav-medida"[^>]*hidden/)
  assert.match(app, /esAdminRol\(yo\?\.usuario\?\.rol\) && Date\.now\(\) - \(nav\.medidaEn \|\| 0\) > 2000/)
  assert.match(app, /\/\\\/\(clic\|tecla\)\$\//)
  assert.match(srv, /ruta\('GET', '\/api\/navegador\/diagnostico', [^\n]+\{ admin: true \}\)/)
  assert.match(srv, /medir\(u, 'clic'/)
  assert.doesNotMatch(srv, /medir\(u, 'ir'/)
})
