// 1.32.16: aviso «Hay una versión nueva, Recargar» cuando el servidor se actualiza con la pantalla abierta (con lo nuevo
// de novedades.json), y la pestaña WhatsApp sin el espacio vacío arriba (el estilo .barra de la gráfica la estiraba).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { abrirBase } from '../src/db.js'
import { armar } from '../src/iniciar.js'
import { novedadesDesde } from '../src/servidor.js'

const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version

test('novedades: solo las más nuevas que la página y no más nuevas que el servidor', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-13216-')), 'novedades.json')
  fs.writeFileSync(f, JSON.stringify({ '1.32.9': 'a', '1.32.10': 'b', '1.32.11': 'c', '99.0.0': 'futuro' }))
  assert.deepEqual(novedadesDesde('1.32.9', f).map((n) => n.version), ['1.32.11', '1.32.10'], 'orden por versión, no por texto')
  assert.deepEqual(novedadesDesde(VERSION, f), [])
  assert.deepEqual(novedadesDesde('1.0.0', path.join(os.tmpdir(), 'no-existe-13216.json')), [])
  // El archivo de verdad se puede leer y trae la versión actual.
  assert.ok(novedadesDesde('0.0.1').some((n) => n.version === VERSION), 'novedades.json tiene una línea para esta versión')
})

test('/api/version con ?desde manda lo nuevo', async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-13216s-'))
  const { servidor } = armar({ puerto: 0, host: '127.0.0.1', datos, navegador: {}, precios: {}, instrucciones: '' }, { db: abrirBase(':memory:'), navegador: {} })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}/api/version`
  try {
    assert.deepEqual(await (await fetch(url)).json(), { version: VERSION })
    const v = await (await fetch(`${url}?desde=1.32.14`)).json()
    assert.equal(v.version, VERSION)
    assert.ok(v.novedades.length >= 1 && v.novedades[0].texto)
  } finally {
    servidor.close()
  }
})

test('pantalla: aviso con Recargar, espera a que termine la respuesta y guarda lo escrito', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
  assert.match(html, /<main class="principal">\s*<div id="aviso-version"/)
  assert.match(app, /setInterval\(revisarVersion, 3 \* 60 \* 1000\)/)
  assert.match(app, /if \(!ocupado\) return recargarYa\(\)/)
  assert.match(app, /sessionStorage\.setItem\('entrada-guardada'/)
})

test('WhatsApp: la barra de botones ya no se estira y el vínculo se detecta solo', () => {
  const css = fs.readFileSync(new URL('../public/estilo.css', import.meta.url), 'utf8')
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
  assert.doesNotMatch(css, /^\.barra \{ position: relative;/m, 'el estilo de la gráfica solo dentro de .barras')
  assert.match(css, /^\.barras \.barra \{/m)
  assert.match(app, /img\.onerror = \(\) => setTimeout\(cargar, 1200\)\s+img\.onload = \(\) => \{[^}]*setTimeout\(cargar, 1200\)\s+\}/, 'imágenes en cadena, sin amontonar')
  assert.doesNotMatch(app, /relojWa = setInterval/, 'el estado también en cadena (1.51)')
  assert.match(app, /if \(!sigue\(\)\) return\s+if \(r\?\.estado === 'vinculado'\) return estadoWa\(\)/, 'pasa solo a los chats al escanear')
})
