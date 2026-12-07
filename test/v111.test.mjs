// v1.11: vista en vivo del navegador por transmisión (MJPEG) y versión pública del servidor. No gasta.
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
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9])

async function servidor(navegador) {
  const falso = proveedorFalso('x', async () => ({ texto: 'ok' }))
  const config = { puerto: 0, host: '127.0.0.1', datos: tmp(), navegador: {}, precios: {}, instrucciones: '' }
  const r = armar(config, { db: abrirBase(':memory:'), navegador, whatsapp: null, obrero: falso, cabeza: falso })
  await new Promise((ok) => r.servidor.listen(0, '127.0.0.1', ok))
  const url = `http://127.0.0.1:${r.servidor.address().port}`
  const pedir = (metodo, ruta, cuerpo, cabeceras = {}) =>
    fetch(url + ruta, { method: metodo, headers: { 'content-type': 'application/json', 'x-mesa': '1', ...cabeceras }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) })
  await pedir('POST', '/api/instalacion', { codigo: r.instalacion.codigo, usuario: 'dev', nombre: 'Dev', clave: 'clave-dev-123' })
  const cookie = (await pedir('POST', '/api/login', { usuario: 'dev', clave: 'clave-dev-123' })).headers.get('set-cookie').split(';')[0]
  return { url, pedir, cookie, cerrar: () => r.servidor.close() }
}

test('versión pública del servidor (la app avisa si el servidor va atrás)', async () => {
  const s = await servidor({})
  try {
    const r = await s.pedir('GET', '/api/version')
    assert.equal(r.status, 200)
    const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    assert.deepEqual(await r.json(), { version })
  } finally {
    s.cerrar()
  }
})

test('vista en vivo: manda cuadros como MJPEG y al cerrar la conexión detiene la transmisión', async () => {
  let alCuadro = null
  let detenido = false
  const nav = { video: async (_u, fn) => ((alCuadro = fn), () => (detenido = true)) }
  const s = await servidor(nav)
  try {
    const recibido = await new Promise((listo, falla) => {
      const req = http.get(s.url + '/api/navegador/video', { headers: { cookie: s.cookie } }, (res) => {
        assert.equal(res.headers['content-type'], 'multipart/x-mixed-replace; boundary=cuadro')
        let datos = Buffer.alloc(0)
        res.on('data', (d) => {
          datos = Buffer.concat([datos, d])
          if (datos.includes(JPEG) && datos.lastIndexOf(JPEG) > datos.indexOf(JPEG)) {
            req.destroy()
            listo(datos.toString('latin1'))
          }
        })
      })
      req.on('error', () => {})
      const esperar = setInterval(() => {
        if (!alCuadro) return
        clearInterval(esperar)
        alCuadro(JPEG)
        alCuadro(JPEG)
      }, 10)
      setTimeout(() => falla(new Error('sin cuadros')), 3000)
    })
    assert.match(recibido, /--cuadro\r\nContent-Type: image\/jpeg\r\nContent-Length: 4\r\n\r\n/)
    for (let i = 0; i < 50 && !detenido; i++) await new Promise((r) => setTimeout(r, 20))
    assert.equal(detenido, true, 'se detiene al cerrar el panel')
    // Sin sesión no hay vista.
    assert.equal((await fetch(s.url + '/api/navegador/video')).status, 401)
  } finally {
    s.cerrar()
  }
})

// Navegador real (Edge/Chrome instalado). Solo corre con MESA_PRUEBA_NAVEGADOR=1.
test('navegador real: la transmisión manda cuadros y sigue a la pestaña nueva', { skip: process.env.MESA_PRUEBA_NAVEGADOR !== '1' }, async () => {
  const { crearGestorNavegador } = await import('../src/navegador.js')
  const web = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(`<title>P</title><body><input id="caja" autofocus><p id="t">${req.url}</p>`)
  })
  await new Promise((ok) => web.listen(0, '127.0.0.1', ok))
  const base = `http://127.0.0.1:${web.address().port}`
  const nav = crearGestorNavegador({ carpetaDatos: tmp(), canal: 'msedge', sinVentana: true })
  const u = { id: 1, usuario: 'prueba' }
  let cuadros = 0
  const esperaCuadros = async (n) => {
    const meta = cuadros + n
    for (let i = 0; i < 100 && cuadros < meta; i++) await new Promise((r) => setTimeout(r, 50))
    assert.ok(cuadros >= meta, `llegaron ${cuadros} cuadros`)
  }
  try {
    await nav.ir(u, base + '/uno')
    const detener = await nav.video(u, (img) => {
      assert.equal(img[0], 0xff)
      cuadros++
    })
    await esperaCuadros(1)
    await nav.teclear(u, 'hola')
    await esperaCuadros(1)
    await nav.nuevaPestana(u)
    await nav.ir(u, base + '/dos')
    await esperaCuadros(1)
    detener()
  } finally {
    await nav.cerrarTodo()
    web.close()
  }
})
