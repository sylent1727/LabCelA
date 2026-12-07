import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HERRAMIENTAS } from '../src/herramientas.js'

test('pc_comando clasifica como peligroso cualquier salto de línea', async () => {
  const comando = HERRAMIENTAS.find((h) => h.nombre === 'pc_comando')

  for (const entrada of ['ls\ntouch x', 'ls\r\ntouch x', 'cat a\u2028rm b', 'cat a\u2029rm b', 'ls\0touch x']) {
    assert.equal(comando.construye({ comando: entrada }), true, JSON.stringify(entrada))
    assert.match(await comando.peligro({ comando: entrada }), /^Ejecutar en tu PC:/, JSON.stringify(entrada))
  }
})

test('pc_comando mantiene seguros los comandos de consulta', async () => {
  const comando = HERRAMIENTAS.find((h) => h.nombre === 'pc_comando')

  for (const entrada of ['ls -la', 'whoami']) {
    assert.equal(comando.construye({ comando: entrada }), false, entrada)
    assert.equal(await comando.peligro({ comando: entrada }), null, entrada)
  }
})
