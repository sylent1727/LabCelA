// 1.31.1: si Windows bloquea el instalador (Control inteligente de aplicaciones), la app ya no pide
// «Reiniciar y actualizar» una y otra vez: lo nota al volver a abrir, lo explica una vez y deja de insistir.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'

const i = createRequire(import.meta.url)('../escritorio/instalacion.cjs')

test('instalación bloqueada: se nota al volver a abrir y esa versión ya no se ofrece sola', () => {
  const ahora = 1_800_000_000_000
  const conf = {}
  assert.equal(i.revisarIntento(conf, '1.30.1', ahora).resultado, 'ninguno')
  i.anotarIntento(conf, '1.30.1', '1.31.0', ahora)
  // Windows lo bloqueó: la app abre otra vez en la 1.30.1.
  assert.deepEqual(i.revisarIntento(conf, '1.30.1', ahora + 60e3), { resultado: 'fallida', version: '1.31.0', veces: 1 })
  assert.equal(conf.actualizando, undefined)
  assert.equal(i.callarAviso(conf, '1.31.0'), true)
  assert.equal(i.callarAviso(conf, '1.31.1'), false, 'una versión más nueva sí se ofrece')
  // Lo intenta otra vez desde el menú y vuelve a fallar: se cuenta.
  i.anotarIntento(conf, '1.30.1', '1.31.0', ahora + 120e3)
  assert.equal(i.revisarIntento(conf, '1.30.1', ahora + 180e3).veces, 2)
  // Al fin se instala: se limpia todo.
  i.anotarIntento(conf, '1.30.1', '1.31.0', ahora + 200e3)
  assert.equal(i.revisarIntento(conf, '1.31.0', ahora + 260e3).resultado, 'actualizada')
  assert.deepEqual(conf, {})
  // Un intento viejo (más de un día) no cuenta como bloqueo.
  i.anotarIntento(conf, '1.30.1', '1.31.0', ahora)
  assert.equal(i.revisarIntento(conf, '1.30.1', ahora + 2 * 24 * 3600e3).resultado, 'ninguno')
  assert.equal(conf.bloqueada, undefined)
})

test('el aviso explica la causa y la app lo usa', () => {
  const t = i.textoFallida({ version: '1.31.0', actual: '1.30.1', controlInteligente: true })
  assert.match(t.message, /No se pudo instalar LabCel IA 1\.31\.0/)
  assert.match(t.detail, /Control inteligente de aplicaciones/)
  assert.match(t.detail, /Sigues en la 1\.30\.1/)
  assert.doesNotMatch(i.textoFallida({ version: '1.31.0', actual: '1.30.1', controlInteligente: false }).detail, /Control inteligente/)
  const main = fs.readFileSync(new URL('../escritorio/main.cjs', import.meta.url), 'utf8')
  assert.match(main, /instalacion\.callarAviso\(conf, i\.version\)/)
  assert.match(main, /guardarConf\(instalacion\.anotarIntento\(conf, app\.getVersion\(\), i\.version\)\)/)
  assert.match(main, /revisarInstalacion\(\)\.catch/)
})
