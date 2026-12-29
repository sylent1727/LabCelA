// 1.32.8: «sha512 checksum mismatch» al actualizar. La app baja el instalador por el servidor del equipo; el servidor se
// reiniciaba para actualizarse a media descarga (no contaba las descargas como trabajo) y el archivo llegaba cortado.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import { crearActualizaciones } from '../src/actualizaciones.js'

const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

// «GitHub» falso: el instalador llega en pedazos; `cortar` hace que falle a la mitad.
function githubFalso({ cortar = false } = {}) {
  const original = globalThis.fetch
  globalThis.fetch = async (url, opciones) => {
    const u = String(url)
    if (u.startsWith('http://127.0.0.1')) return original(url, opciones) // nuestro servidor de prueba
    if (u.endsWith('/releases/latest')) return new Response(null, { status: 302, headers: { location: 'https://github.com/org/app/releases/tag/v9.9.9' } })
    if (u.endsWith('/latest.yml')) return new Response('version: 9.9.9\nfiles:\n  - url: App-Setup-9.9.9.exe\n    sha512: x\n    size: 30\nreleaseDate: \'2026-12-14T00:00:00.000Z\'\n')
    if (u.endsWith('/latest-mac.yml')) return new Response('', { status: 404 })
    if (u.endsWith('/App-Setup-9.9.9.exe')) {
      let n = 0
      return new Response(
        new ReadableStream({
          async pull(c) {
            await dormir(60)
            if (cortar && n === 1) return c.error(new Error('se cayó la conexión con GitHub'))
            if (n++ === 3) return c.close()
            c.enqueue(new TextEncoder().encode('0123456789'.slice(0, n === 3 ? 10 : 10)))
          },
        }),
      )
    }
    return new Response('', { status: 404 })
  }
  return () => (globalThis.fetch = original)
}

async function montar(act) {
  const srv = http.createServer((req, res) => act.enviar(req.url.slice(1), res).catch((e) => (res.headersSent ? res.destroy() : res.end(String(e.message)))))
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  return { url: `http://127.0.0.1:${srv.address().port}`, cerrar: () => (srv.closeAllConnections(), srv.close()) }
}
const ajustes = { general: () => ({ repo_actualizaciones: 'org/app' }), llave: () => null }

test('mientras alguien baja el instalador, el servidor está ocupado (no se reinicia a media descarga)', async () => {
  const quitar = githubFalso()
  const act = crearActualizaciones({ ajustes })
  const s = await montar(act)
  try {
    assert.equal(act.descargas(), 0)
    const bajando = fetch(`${s.url}/App-Setup-9.9.9.exe`).then((r) => r.arrayBuffer())
    let visto = 0
    for (let i = 0; i < 40 && !visto; i++) {
      visto = act.descargas()
      await dormir(10)
    }
    assert.equal(visto, 1, 'cuenta la descarga en curso')
    assert.equal((await bajando).byteLength, 30)
    for (let i = 0; i < 50 && act.descargas(); i++) await dormir(10)
    assert.equal(act.descargas(), 0, 'al terminar ya no')
    // latest.yml no cuenta (es chiquito).
    await fetch(`${s.url}/latest.yml`).then((r) => r.text())
    assert.equal(act.descargas(), 0)
  } finally {
    s.cerrar()
    quitar()
  }
})

test('si GitHub se corta a media descarga, la app recibe un error (no un archivo incompleto que parezca bueno)', async () => {
  const quitar = githubFalso({ cortar: true })
  const act = crearActualizaciones({ ajustes })
  const s = await montar(act)
  try {
    await assert.rejects(fetch(`${s.url}/App-Setup-9.9.9.exe`).then((r) => r.arrayBuffer()))
    for (let i = 0; i < 20 && act.descargas(); i++) await dormir(10)
    assert.equal(act.descargas(), 0)
  } finally {
    s.cerrar()
    quitar()
  }
})

test('una descarga parada se corta sola y deja de detener la actualización del servidor', async () => {
  const original = globalThis.fetch
  const quitar = githubFalso()
  const conRelease = globalThis.fetch
  // un instalador grande que la app deja de recibir a la mitad
  globalThis.fetch = async (url, o) => String(url).endsWith('/latest.yml') ? new Response('version: 9.9.9\nfiles:\n  - url: App-Setup-9.9.9.exe\n    sha512: x\n    size: 900000000\n') : String(url).endsWith('.exe') ? new Response(new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(1 << 20)) })) : conRelease(url, o)
  const act = crearActualizaciones({ ajustes, paradaMs: 300 })
  const s = await montar(act)
  try {
    const u = new URL(s.url)
    const cliente = http.get({ host: u.hostname, port: u.port, path: '/App-Setup-9.9.9.exe' }, (r) => r.pause())
    cliente.on('error', () => {})
    for (let i = 0; i < 100 && !act.descargas(); i++) await dormir(10)
    await dormir(150)
    assert.equal(act.descargas(), 1, 'todavía cuenta: puede ser una red lenta')
    for (let i = 0; i < 300 && act.descargas(); i++) await dormir(10)
    assert.equal(act.descargas(), 0)
    cliente.destroy()
  } finally {
    s.cerrar()
    quitar()
    globalThis.fetch = original
  }
})

test('el servidor cuenta las descargas en «ocupado» y la app reintenta directo de GitHub si la descarga falla', () => {
  const servidor = fs.readFileSync(new URL('../src/servidor.js', import.meta.url), 'utf8')
  assert.match(servidor, /ocupado: preguntasEnCurso \+ aprobaciones\.size \+ descargas/)
  const main = fs.readFileSync(new URL('../escritorio/main.cjs', import.meta.url), 'utf8')
  assert.match(main, /if \(!reintentoDirecto\) \{\s*reintentoDirecto = true\s*actualizador\.setFeedURL\(\{ provider: 'generic', url: `https:\/\/github\.com\/\$\{REPO_PUBLICO\}\/releases\/latest\/download` \}\)/)
})
