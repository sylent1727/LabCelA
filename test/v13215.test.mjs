// 1.32.15: la app solo se actualiza cuando la versión nueva cambia algo de la app. Si solo cambia el servidor (pantalla,
// chat, IA), eso ya llega solo y no hace falta que todos bajen el instalador de ~130 MB.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { abrirBase } from '../src/db.js'
import { armar } from '../src/iniciar.js'

const { calcularHuella, huellaPropia, necesitaApp } = createRequire(import.meta.url)('../escritorio/huella.cjs')
const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version

function repoFalso() {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-13215-'))
  const escribir = (rel, txt) => (fs.mkdirSync(path.dirname(path.join(r, rel)), { recursive: true }), fs.writeFileSync(path.join(r, rel), txt))
  escribir('escritorio/main.cjs', 'uno\n')
  escribir('agente-pc/pc.js', 'dos\n')
  escribir('build/icon.png', Buffer.from([0x89, 0x50, 0x0d, 0x0a]))
  escribir('src/servidor.js', 'servidor\n')
  escribir('public/app.js', 'pantalla\n')
  escribir('package.json', JSON.stringify({ name: 'x', version: '1.0.0', dependencies: { a: '1' } }))
  escribir('package-lock.json', JSON.stringify({ name: 'x', version: '1.0.0', packages: { '': { version: '1.0.0' } } }))
  return { r, escribir }
}

test('la huella cambia solo con lo que va en la app', () => {
  const { r, escribir } = repoFalso()
  const base = calcularHuella(r)
  escribir('src/servidor.js', 'servidor nuevo\n')
  escribir('public/app.js', 'pantalla nueva\n')
  escribir('package.json', JSON.stringify({ name: 'x', version: '1.0.1', dependencies: { a: '1' } }))
  escribir('package-lock.json', JSON.stringify({ name: 'x', version: '1.0.1', packages: { '': { version: '1.0.1' } } }))
  escribir('escritorio/huella-app.json', '{"huella":"vieja"}')
  assert.equal(calcularHuella(r), base, 'servidor, pantalla y número de versión no cuentan')
  escribir('escritorio/main.cjs', 'uno\r\n')
  assert.equal(calcularHuella(r), base, 'saltos de línea de Windows tampoco')
  escribir('escritorio/main.cjs', 'uno cambiado\n')
  assert.notEqual(calcularHuella(r), base, 'escritorio/ sí')
  escribir('escritorio/main.cjs', 'uno\n')
  escribir('package.json', JSON.stringify({ name: 'x', version: '1.0.1', dependencies: { a: '2' } }))
  assert.notEqual(calcularHuella(r), base, 'una dependencia nueva sí')
})

test('solo se salta la descarga con la misma huella', () => {
  assert.equal(necesitaApp({ version: '2', huellaApp: 'abc' }, 'abc'), false)
  assert.equal(necesitaApp({ version: '2', huellaApp: 'abc' }, 'xyz'), true)
  assert.equal(necesitaApp({ version: '2' }, 'abc'), true, 'servidor viejo o de otra versión: se actualiza como antes')
  assert.equal(necesitaApp({ version: '2', huellaApp: 'abc' }, null), true, 'app sin huella: se actualiza')
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-13215h-'))
  fs.writeFileSync(path.join(d, 'huella-app.json'), JSON.stringify({ version: '1', huella: 'abc' }))
  assert.equal(huellaPropia(d), 'abc')
  assert.equal(huellaPropia(os.tmpdir() + '/no-existe-13215'), null)
})

test('el servidor manda la huella solo si ya está en esa versión', async () => {
  const otra = { version: '0.0.1' }
  let ultimo = { version: VERSION }
  const actualizaciones = { ultimo: async () => ({ ...ultimo, publicada: '', archivos: [] }), descargas: () => 0 }
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-13215s-'))
  const { servidor } = armar({ puerto: 0, host: '127.0.0.1', datos, navegador: {}, precios: {}, instrucciones: '' }, { db: abrirBase(':memory:'), navegador: {}, actualizaciones })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}/api/actualizaciones/info`
  try {
    const a = await (await fetch(url)).json()
    assert.equal(a.huellaApp, calcularHuella(path.join(import.meta.dirname, '..')))
    ultimo = otra
    const b = await (await fetch(url)).json()
    assert.equal(b.huellaApp, undefined)
  } finally {
    servidor.close()
  }
})

test('la app y la construcción usan la huella', () => {
  const main = fs.readFileSync(new URL('../escritorio/main.cjs', import.meta.url), 'utf8')
  const flujo = fs.readFileSync(new URL('../.github/workflows/app.yml', import.meta.url), 'utf8')
  assert.match(main, /if \(!local && !huella\.necesitaApp\(info, huella\.huellaPropia\(\)\)\)/)
  assert.ok(flujo.indexOf('node escritorio/huella.cjs') < flujo.indexOf('electron-builder --win'), 'antes de armar el instalador')
  assert.match(fs.readFileSync(new URL('../.gitignore', import.meta.url), 'utf8'), /escritorio\/huella-app\.json/)
})
