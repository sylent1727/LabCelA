// 1.32.17: el cuadro de escribir usa todo el ancho cuando la columna del chat es angosta (navegador abierto a un lado,
// aunque la ventana sea grande), y los adjuntos tienen estilos propios (compartían .chips/.chip con los permisos).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const css = fs.readFileSync(new URL('../public/estilo.css', import.meta.url), 'utf8')
const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')

test('cuadro de escribir según el ancho de la columna del chat', () => {
  assert.match(css, /\.chat-col \{ container-type: inline-size; \}/)
  assert.match(css, /@container \(max-width: 720px\) \{\s*\.caja textarea \{ order: -1; flex-basis: 100%; \}/)
})

test('adjuntos con nombre propio, sin chocar con los chips de permisos', () => {
  assert.match(html, /id="adjuntos-chat" class="adjuntos-chat"/)
  assert.match(app, /<span class="adjunto \$\{a\.estado\}"/)
  assert.match(css, /^\.adjuntos-chat \{/m)
  assert.match(css, /^\.adjunto \{/m)
  // Cada nombre de estilo suelto se define una sola vez (los choques así rompían WhatsApp y los adjuntos).
  for (const nombre of ['.chips', '.chip', '.barra', '.adjunto', '.adjuntos-chat'])
    assert.equal(css.split('\n').filter((l) => l.startsWith(`${nombre} {`)).length, 1, nombre)
})
