// 1.32.19: tope de imágenes por segundo en la vista en vivo del navegador. Sin él, una página con algo animado
// mandaba ~75 por segundo (~4 MB/s por persona). Se confirma cada imagen a Chrome con retraso: Chrome no manda la
// siguiente hasta la confirmación, así hace menos y la última igual llega.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { IMAGENES_POR_SEGUNDO, esperaConfirmar } from '../src/navegador.js'

test('a lo más 15 imágenes por segundo', () => {
  assert.equal(IMAGENES_POR_SEGUNDO, 15)
  assert.equal(esperaConfirmar(1000, 1000), 67, 'recién confirmada: espera un quinceavo de segundo')
  assert.equal(esperaConfirmar(1040, 1000), 27)
  assert.equal(esperaConfirmar(5000, 1000), 0, 'página quieta hace rato: la primera imagen nueva se confirma al momento')
  assert.equal(esperaConfirmar(1000, 1000, 5), 200)
})

test('la imagen se entrega al momento y solo la confirmación espera', () => {
  const src = fs.readFileSync(new URL('../src/navegador.js', import.meta.url), 'utf8')
  const manejador = src.slice(src.indexOf("sesion.on('Page.screencastFrame'"), src.indexOf("await cdp.send('Page.startScreencast'"))
  assert.ok(manejador.indexOf('alCuadro(') < manejador.indexOf('setTimeout('), 'primero se muestra, luego se confirma')
  assert.match(manejador, /setTimeout\(\(\) => sesion\.send\('Page\.screencastFrameAck', \{ sessionId \}\)/)
  assert.doesNotMatch(src, /cdp\.send\('Page\.screencastFrameAck'/, 'ninguna confirmación al instante')
})
