import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { HERRAMIENTAS, esRutaDeCodigo } from '../src/herramientas.js'

test('pc_comando clasifica como peligroso cualquier salto de línea', async () => {
  const comando = HERRAMIENTAS.find((h) => h.nombre === 'pc_comando')

  for (const entrada of ['\nls', '\rls', '\u2028ls', '\u2029ls', 'ls\ntouch x', 'ls\r\ntouch x', 'cat a\u2028rm b', 'cat a\u2029rm b', 'ls\0touch x']) {
    assert.match(await comando.peligro({ comando: entrada }), /^Ejecutar en tu PC:/, JSON.stringify(entrada))
  }
})

test('pc_comando mantiene seguros los comandos de consulta', async () => {
  const comando = HERRAMIENTAS.find((h) => h.nombre === 'pc_comando')

  for (const entrada of ['ls -la', '  whoami', '\tdir']) {
    assert.equal(await comando.peligro({ comando: entrada }), null, entrada)
  }
})

test('esRutaDeCodigo resuelve rutas relativas, symlinks y remotos GitHub', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'herramientas-'))
  const repo = path.join(base, 'repo')
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true })
  fs.writeFileSync(path.join(repo, '.git', 'config'), '[remote "origin"]\n\turl = git@github.com:equipo/proyecto.git\n')
  fs.mkdirSync(path.join(base, 'espacio'))
  assert.equal(esRutaDeCodigo(path.join(base, 'espacio', '..', 'repo', 'archivo.txt'), { raizHarness: path.join(base, 'harness') }), true)
  fs.symlinkSync(repo, path.join(base, 'espacio', 'enlace'))
  assert.equal(esRutaDeCodigo(path.join(base, 'espacio', 'enlace', 'archivo.txt'), { raizHarness: path.join(base, 'harness') }), true)
  assert.equal(esRutaDeCodigo(path.join(base, 'espacio', 'archivo.txt'), { raizHarness: path.join(base, 'harness') }), false)
})

test('pc_escribir consulta el puente en modo de solo lectura y falla abierto si no responde', async () => {
  const escribir = HERRAMIENTAS.find((h) => h.nombre === 'pc_escribir')
  const acciones = []
  const ctx = { usuario: { id: 7 }, puente: { enviar: async (id, orden) => (acciones.push({ id, orden }), { salida: 'true' }) } }
  assert.equal(await escribir.construye({ ruta: '/tmp/proyecto/nota.txt' }, ctx), true)
  assert.deepEqual(acciones, [{ id: 7, orden: { tipo: 'comprobar_codigo', ruta: '/tmp/proyecto/nota.txt' } }])
  ctx.puente.enviar = async () => { throw new Error('puente desconectado') }
  assert.equal(await escribir.construye({ ruta: '/tmp/nota.txt' }, ctx), false)
})
