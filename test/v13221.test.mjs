// 1.32.21: receta de compilación con herramientas de Node 24 y un solo Release al final, solo si Windows y Mac
// compilaron (en 1.32.18 y 1.32.19 la Mac falló y salió un Release solo con Windows).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const yml = fs.readFileSync(new URL('../.github/workflows/app.yml', import.meta.url), 'utf8')
const construir = yml.slice(yml.indexOf('  construir:'), yml.indexOf('  publicar:'))
const publicar = yml.slice(yml.indexOf('  publicar:'))

test('herramientas nuevas (sin Node 20)', () => {
  for (const h of ['actions/checkout@v7', 'actions/setup-node@v7', 'actions/upload-artifact@v7', 'actions/download-artifact@v8', 'softprops/action-gh-release@v3'])
    assert.ok(yml.includes(h), h)
  assert.doesNotMatch(yml, /@v4\b|action-gh-release@v2/)
})

test('un solo Release, después de los dos sistemas y con todos sus archivos', () => {
  assert.ok(construir.length > 0 && publicar.length > 0)
  assert.doesNotMatch(construir, /action-gh-release/, 'cada sistema ya no publica por su cuenta')
  assert.match(publicar, /bash despliegue\/esperar-instaladores\.sh/, 'espera Windows y una Mac (1.35.1)')
  assert.match(publicar, /if: startsWith\(github\.ref, 'refs\/tags\/'\)/)
  assert.match(publicar, /name: LabCel-IA-windows-latest[\s\S]*steps\.esperar\.outputs\.mac/)
  for (const f of ["'dist/*.exe'", "'dist/*.dmg'", 'dist/latest.yml', 'dist/latest-mac.yml']) assert.ok(publicar.includes(f), f)
  assert.match(publicar, /fail_on_unmatched_files: true/)
  assert.match(construir, /name: Huella de la app/, 'la huella sigue antes de los instaladores')
})
