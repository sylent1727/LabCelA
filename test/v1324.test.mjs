// 1.32.4: decisiones solo de la propia ventana (no avisos de buzón), «Trabajando ahora» arriba, y las decisiones llevan
// al Chat con el tema resaltado y aceptan una respuesta escrita aunque tengan opciones.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { SYSTEM_AUTOTABLERO } from '../src/autotablero.js'

test('el lector no toma como decisión los avisos que llegan de otras ventanas', () => {
  assert.match(SYSTEM_AUTOTABLERO, /SOLO las que pregunta el Claude de ESTA ventana/)
  assert.match(SYSTEM_AUTOTABLERO, /«\[Buzon\]»/)
})

test('pantalla: trabajando arriba, decisiones al Chat con el tema resaltado y respuesta libre', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
  assert.match(app, /Trabajando ahora/)
  assert.match(app, /a\.ventanas\.filter\(\(t\) => pasa\(t\) && !t\.reciente\)/, 'las de arriba no se repiten abajo')
  assert.match(app, /irAVentanaEnChat\(\{ agenteId: x\.agenteId, pane: x\.pane, titulo: [^)]*\}, `Sobre «\$\{x\.pregunta\}»: `, x\.pregunta\)/)
  assert.match(app, /function vtResaltar\(caja\)/)
  assert.match(app, /if \(vtResaltar\(caja\)\) return/)
  assert.match(app, /'O escribe otra respuesta…' : 'Tu respuesta…'/)
  assert.match(app, /Comparte la carpeta con/)
  assert.match(fs.readFileSync(new URL('../public/estilo.css', import.meta.url), 'utf8'), /\.msj\.vt-resaltado/)
})
