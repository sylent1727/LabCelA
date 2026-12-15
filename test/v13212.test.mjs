// 1.32.12: al bajar una actualización se ve cuánto va y cuánto falta (barra abajo a la izquierda y en el ícono de la
// barra de tareas), en lugar de un aviso que había que cerrar y no decía nada más.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'

const { textoProgreso, tiempoFaltante } = createRequire(import.meta.url)('../escritorio/progreso.cjs')

test('texto del avance: porcentaje, MB y tiempo aproximado', () => {
  assert.equal(textoProgreso({ porcentaje: 45.6, bajado: 55 * 1048576, total: 128 * 1048576, velocidad: 600 * 1024 }), '45 % · 55 de 128 MB · faltan unos 2 min')
  assert.equal(textoProgreso({ porcentaje: 3, bajado: 1048576, total: 128 * 1048576, velocidad: 0 }), '3 % · 1 de 128 MB · calculando el tiempo…')
  assert.equal(textoProgreso({ bajado: 64 * 1048576, total: 128 * 1048576, velocidad: 4 * 1048576 }), '50 % · 64 de 128 MB · faltan menos de un minuto')
  assert.equal(textoProgreso({}), '0 % · calculando el tiempo…')
  assert.equal(tiempoFaltante(3 * 3600 + 600), 'unas 3 h 10 min')
  assert.equal(tiempoFaltante(-1), '')
})

test('la app manda el avance (Windows y Mac) y la página lo pinta', () => {
  const main = fs.readFileSync(new URL('../escritorio/main.cjs', import.meta.url), 'utf8')
  const preload = fs.readFileSync(new URL('../escritorio/preload.cjs', import.meta.url), 'utf8')
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
  assert.match(main, /actualizador\.on\('download-progress'/)
  assert.match(main, /descargarDmg\(base, dmg, \(p\) => avisarProgreso\(p\)\)/, 'Mac también')
  assert.match(main, /setProgressBar/, 'el ícono de la barra de tareas')
  assert.doesNotMatch(main, /te aviso cuando esté lista/, 'ya no el aviso que hay que cerrar')
  assert.match(preload, /alProgresoActualizacion: \(fn\) => ipcRenderer\.on\('labcel:progresoActualizacion'/)
  assert.match(app, /escritorio\.alProgresoActualizacion\(/)
  assert.match(html, /id="actualizacion"[\s\S]*class="act-barra"/)
})
