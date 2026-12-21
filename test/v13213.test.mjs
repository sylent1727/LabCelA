// 1.32.13: en Mac la app se actualiza sola, sin arrastrar nada. Antes había que cerrar la app, arrastrarla a
// Aplicaciones y elegir «Reemplazar» (y si seguía abierta: «el elemento LabCel IA está en uso»).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const { rutaApp, puedeReemplazar, escribirScript } = createRequire(import.meta.url)('../escritorio/mac-actualizar.cjs')
const { textoFallida } = createRequire(import.meta.url)('../escritorio/instalacion.cjs')

test('dónde está la app y si esta cuenta la puede cambiar', () => {
  assert.equal(rutaApp('/Applications/LabCel IA.app/Contents/MacOS/LabCel IA'), '/Applications/LabCel IA.app')
  assert.equal(rutaApp('/Users/vic/Applications/LabCel IA.app/Contents/MacOS/LabCel IA'), '/Users/vic/Applications/LabCel IA.app')
  assert.equal(rutaApp('/Volumes/LabCel IA 1.32.13/LabCel IA.app/Contents/MacOS/LabCel IA'), null, 'abierta desde el dmg: no')
  assert.equal(rutaApp('/usr/local/bin/labcel'), null)
  const si = { accessSync: () => {} }
  const no = { accessSync: () => { throw new Error('EACCES') } }
  assert.equal(puedeReemplazar('/Applications/LabCel IA.app', si), true)
  assert.equal(puedeReemplazar('/Applications/LabCel IA.app', no), false, 'cuenta estándar: a mano')
  assert.equal(puedeReemplazar(null, si), false)
  assert.match(textoFallida({ version: '1.32.13', actual: '1.32.12', sistema: 'darwin' }).detail, /Cmd\+Q/)
})

test('la app ofrece «Reiniciar y actualizar» en Mac y deja corriendo el script', () => {
  const main = fs.readFileSync(new URL('../escritorio/main.cjs', import.meta.url), 'utf8')
  assert.match(main, /buttons: sola \? \['Reiniciar y actualizar', 'Después'\]/)
  assert.match(main, /spawn\('\/bin\/bash', \[script, archivo, appMac, String\(process\.pid\), bitacora, reabrir \? 'si' : 'no'\], \{ detached: true/)
  assert.match(main, /saliendo = true\n\s+app\.quit\(\)/)
})

// El script de verdad, con bash, imitando hdiutil (el dmg es una carpeta), ditto y open.
const hayBash = spawnSync('bash', ['--version']).status === 0
test('script: cambia la app por la nueva, y si algo falla deja la de antes', { skip: !hayBash }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-13213-')).replace(/\\/g, '/')
  const bin = `${dir}/bin`
  fs.mkdirSync(bin)
  const falso = (nombre, cuerpo) => fs.writeFileSync(`${bin}/${nombre}`, `#!/bin/bash\n${cuerpo}\n`, { mode: 0o755 })
  // attach -nobrowse -noautoopen -readonly -mountpoint MNT DMG  → copia el «dmg» (carpeta) al punto de montaje
  falso('hdiutil', 'if [ "$1" = attach ]; then cp -R "$7"/. "$6"/; fi; exit 0')
  falso('ditto', 'cp -R "$1" "$2"')
  falso('ditto-malo', 'exit 1')
  falso('abrir', `echo "$1" >> "${dir}/abiertos.txt"`)
  const dmg = `${dir}/LabCel-IA-1.32.13-arm64.dmg`
  fs.mkdirSync(`${dmg}/LabCel IA.app/Contents`, { recursive: true })
  fs.writeFileSync(`${dmg}/LabCel IA.app/Contents/version`, '1.32.13')
  const destino = `${dir}/Applications/LabCel IA.app`
  const instalarVieja = () => {
    fs.rmSync(destino, { recursive: true, force: true })
    fs.mkdirSync(`${destino}/Contents`, { recursive: true })
    fs.writeFileSync(`${destino}/Contents/version`, '1.32.12')
  }
  const script = escribirScript(`${dir}/script`).replace(/\\/g, '/')
  const correr = (ditto) =>
    spawnSync('bash', [script, dmg, destino, '99999999', `${dir}/bitacora.log`], {
      env: { ...process.env, HDIUTIL: `${bin}/hdiutil`, DITTO: `${bin}/${ditto}`, ABRIR: `${bin}/abrir`, TMPDIR: dir },
      encoding: 'utf8',
    })

  instalarVieja()
  assert.equal(correr('ditto').status, 0, fs.readFileSync(`${dir}/bitacora.log`, 'utf8'))
  assert.equal(fs.readFileSync(`${destino}/Contents/version`, 'utf8'), '1.32.13', 'quedó la nueva')
  assert.ok(!fs.existsSync(`${destino}.vieja`) && !fs.existsSync(`${destino}.nueva`), 'sin restos')
  assert.match(fs.readFileSync(`${dir}/bitacora.log`, 'utf8'), /listo: 1/)

  instalarVieja()
  correr('ditto-malo')
  assert.equal(fs.readFileSync(`${destino}/Contents/version`, 'utf8'), '1.32.12', 'si no se pudo copiar, sigue la de antes')
  assert.match(fs.readFileSync(`${dir}/bitacora.log`, 'utf8'), /listo: 0/)
  assert.equal(fs.readFileSync(`${dir}/abiertos.txt`, 'utf8').trim().split('\n').length, 2, 'en los dos casos se vuelve a abrir la app')
})
