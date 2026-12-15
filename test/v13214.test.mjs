// 1.32.14: una línea larga sin espacios en lo que hace la IA (p. ej. la dirección de un borrador de Gmail) ensanchaba la
// columna principal y empujaba el navegador del Chat fuera de la ventana (se veía cortado, sin los botones de cerrar).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

test('la columna principal no crece con el texto largo', () => {
  const css = fs.readFileSync(new URL('../public/estilo.css', import.meta.url), 'utf8')
  assert.match(css, /\.app \{ display: grid; grid-template-columns: 260px minmax\(0, 1fr\);/)
  assert.match(css, /\.principal \{[^}]*min-width: 0;/)
  assert.match(css, /\.progreso \{[^}]*overflow-wrap: anywhere;/)
  assert.doesNotMatch(css, /\.app \{ grid-template-columns: 1fr; \}/, 'tampoco en pantallas angostas')
})
