// 1.32.11: una app configurada con http:// cuyo servidor la manda a https:// (mismo dominio) ya no rechaza lo que
// pide la página («Error invoking remote method 'labcel:conectarPC': Error: No permitido» en la Mac de pruebas).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'

const { origenTrasRedireccion } = createRequire(import.meta.url)('../escritorio/origen.cjs')

test('origen tras la redirección: solo http → https del mismo dominio', () => {
  assert.equal(origenTrasRedireccion('http://ia.laboratoriocelular.net', 'https://ia.laboratoriocelular.net/'), 'https://ia.laboratoriocelular.net')
  assert.equal(origenTrasRedireccion('https://ia.laboratoriocelular.net', 'https://ia.laboratoriocelular.net/chat'), 'https://ia.laboratoriocelular.net')
  assert.equal(origenTrasRedireccion('http://ia.laboratoriocelular.net', 'https://otro.ejemplo.com/'), 'http://ia.laboratoriocelular.net', 'otro dominio: no')
  assert.equal(origenTrasRedireccion('https://ia.laboratoriocelular.net', 'http://ia.laboratoriocelular.net/'), 'https://ia.laboratoriocelular.net', 'a http: no')
  assert.equal(origenTrasRedireccion('http://192.168.1.5:8787', 'https://192.168.1.5:9443/'), 'http://192.168.1.5:8787', 'otro puerto: no')
  assert.equal(origenTrasRedireccion('http://192.168.1.5:8787', 'http://192.168.1.5:8787/'), 'http://192.168.1.5:8787')
  assert.equal(origenTrasRedireccion('http://ia.laboratoriocelular.net', 'chrome-error://chromewebdata/'), 'http://ia.laboratoriocelular.net')
})

test('la app usa el origen real tras cargar y el error dice qué no coincide', () => {
  const main = fs.readFileSync(new URL('../escritorio/main.cjs', import.meta.url), 'utf8')
  assert.match(main, /await ventana\.loadURL\(conf\.servidor\)\n[\s\S]{0,120}origenTrasRedireccion\(conf\.servidor, ventana\.webContents\.getURL\(\)\)/)
  assert.match(main, /No permitido: la página viene de/)
})
