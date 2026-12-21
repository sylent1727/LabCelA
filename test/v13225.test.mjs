// 1.32.25: «Permisos de la Mac»: todos los permisos de una vez al abrir la app (antes macOS los pedía uno por uno a media
// tarea), y otra vez si una actualización hizo que macOS olvidara alguno (la app no tiene firma de Apple).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'

const pm = createRequire(import.meta.url)('../escritorio/permisos-mac.cjs')

// Mac simulada: qué tiene dado y qué pasa cuando se pide.
function macFalsa(inicial = {}) {
  const st = { accesibilidad: false, screen: 'not-determined', microphone: 'not-determined', camera: 'not-determined', systemEvents: 'not-determined', carpetas: 'not-determined', ...inicial }
  const log = []
  const d = {
    systemPreferences: {
      isTrustedAccessibilityClient: (preguntar) => (log.push(`ax:${preguntar}`), preguntar && st.alPedirAx && (st.accesibilidad = true), st.accesibilidad),
      getMediaAccessStatus: (m) => st[m],
      askForMediaAccess: async (m) => (log.push(`ask:${m}`), (st[m] = 'granted'), true),
    },
    ejecutar: async (cmd, args) => {
      log.push(`exec:${cmd}`)
      if (cmd === 'screencapture') st.screen = st.alCapturar || st.screen
      if (cmd === 'osascript') {
        if (st.systemEvents === 'not-determined') st.systemEvents = st.alPedirSE || 'granted'
        if (st.systemEvents !== 'granted') throw Object.assign(new Error('-1743'), { code: 1 })
      }
    },
    leerCarpeta: async (r) => {
      log.push(`leer:${r.split(/[\\/]/).pop()}`)
      if (st.carpetas === 'not-determined') st.carpetas = st.alPedirCarpetas || 'granted'
      if (st.carpetas !== 'granted') throw Object.assign(new Error('EPERM'), { code: 'EPERM' })
      return []
    },
    borrar: async () => {},
    abrir: async (url) => log.push(`abrir:${url.split('?')[1]}`),
    casa: '/Users/victoria',
    temporal: '/tmp',
  }
  return { d, st, log }
}

test('la lista cubre lo que usa la app en la Mac', () => {
  assert.deepEqual(pm.PERMISOS.map((p) => p.id), ['accesibilidad', 'pantalla', 'automatizacion', 'carpetas', 'microfono', 'camara'])
  for (const p of pm.PERMISOS) assert.ok(p.nombre && p.para && p.ajustes.startsWith('Privacy_'), p.id)
  assert.deepEqual(pm.CARPETAS, ['Desktop', 'Documents', 'Downloads'])
})

test('revisar al abrir no saca preguntas de macOS', async () => {
  const { d, log } = macFalsa({ accesibilidad: true, screen: 'granted', microphone: 'denied' })
  const r = await pm.revisar(d)
  assert.deepEqual(r, { accesibilidad: 'si', pantalla: 'si', automatizacion: '?', carpetas: '?', microfono: 'no', camara: '?' })
  assert.deepEqual(log, ['ax:false'], 'ni osascript ni carpetas ni preguntas')
  // Ya pedidos antes: se revisan a fondo (ya están decididos, no preguntan).
  const { d: d2 } = macFalsa({ systemEvents: 'granted', carpetas: 'denied' })
  const r2 = await pm.revisar(d2, { aFondo: true })
  assert.equal(r2.automatizacion, 'si')
  assert.equal(r2.carpetas, 'no')
})

test('dar todos: una pregunta tras otra y Ajustes solo al final, en el primero que falte', async () => {
  const { d, log } = macFalsa({ alPedirAx: false, alCapturar: 'granted', alPedirSE: 'granted', alPedirCarpetas: 'granted' })
  const r = await pm.pedirTodos(d)
  assert.deepEqual(r, { accesibilidad: 'no', pantalla: 'si', automatizacion: 'si', carpetas: 'si', microfono: 'si', camara: 'si' })
  assert.deepEqual(log, ['ax:true', 'exec:screencapture', 'exec:osascript', 'leer:Desktop', 'leer:Documents', 'leer:Downloads', 'ask:microphone', 'ask:camera', 'abrir:Privacy_Accessibility'])
})

test('dar todos se salta lo que ya está y no abre Ajustes si todo quedó', async () => {
  const { d, log } = macFalsa({ accesibilidad: true, screen: 'granted', microphone: 'granted', camera: 'granted', alPedirSE: 'granted', alPedirCarpetas: 'granted' })
  const r = await pm.pedirTodos(d, { accesibilidad: 'si', pantalla: 'si', microfono: 'si', camara: 'si' })
  assert.ok(Object.values(r).every((x) => x === 'si'))
  assert.ok(!log.some((x) => x.startsWith('abrir:') || x.startsWith('ax:') || x.startsWith('ask:')))
})

test('uno negado antes: macOS ya no pregunta, se abre Ajustes en su lugar', async () => {
  const { d, log } = macFalsa({ systemEvents: 'denied' })
  assert.equal(await pm.pedir('automatizacion', d), 'no')
  assert.ok(log.includes('abrir:Privacy_Automation'))
  await assert.rejects(pm.pedir('inventado', d), /desconocido/)
})

test('cuándo sale la ventana: la primera vez y si una actualización quitó un permiso', () => {
  const todos = { accesibilidad: 'si', pantalla: 'si', automatizacion: 'si', carpetas: 'si', microfono: 'si', camara: 'si' }
  assert.equal(pm.debeMostrar(undefined, todos), true, 'primera vez')
  const guardado = pm.recordar(undefined, todos)
  assert.equal(guardado.visto, true)
  assert.equal(pm.debeMostrar(guardado, todos), false)
  // Tras actualizar: macOS ya no reconoce Accesibilidad.
  assert.equal(pm.debeMostrar(guardado, { ...todos, accesibilidad: 'no' }), true)
  assert.deepEqual(pm.perdidos(guardado, { ...todos, accesibilidad: 'no' }), ['accesibilidad'])
  // Un permiso que nunca dio no la vuelve a abrir sola cada vez.
  const sinMic = pm.recordar(undefined, { ...todos, microfono: 'no' })
  assert.equal(pm.debeMostrar(sinMic, { ...todos, microfono: 'no' }), false)
  // «Sin revisar» no borra lo que ya se sabía.
  assert.equal(pm.recordar(guardado, { automatizacion: '?' }).tenia.automatizacion, 'si')
})

test('la app la abre al iniciar en Mac, en el menú, y solo esa ventana usa su puente', () => {
  const main = fs.readFileSync(new URL('../escritorio/main.cjs', import.meta.url), 'utf8')
  assert.match(main, /setTimeout\(\(\) => revisarPermisosAlAbrir\(\)\.catch\(\(\) => \{\}\), 3000\)/)
  assert.match(main, /label: 'Permisos de la Mac…', click: \(\) => abrirPermisosMac\(\)/)
  for (const c of ['estado', 'pedirTodos', 'pedir', 'ajustes', 'cerrar']) assert.match(main, new RegExp(`ipcMain\\.handle\\('permisosMac:${c}', async \\(e[^)]*\\) => \\{\\s*if \\(!desdePermisos\\(e\\)\\) throw`), c)
  assert.match(main, /if \(process\.platform !== 'darwin'\) return\s*\n\s*if \(ventanaPermisos/)
  const html = fs.readFileSync(new URL('../escritorio/permisos-mac.html', import.meta.url), 'utf8')
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/)
  assert.match(html, /quítalo con el botón «−»/)
  assert.doesNotMatch(html, /innerHTML/, 'los textos se ponen con textContent')
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  for (const k of ['NSAppleEventsUsageDescription', 'NSDesktopFolderUsageDescription', 'NSDocumentsFolderUsageDescription', 'NSDownloadsFolderUsageDescription', 'NSMicrophoneUsageDescription', 'NSCameraUsageDescription'])
    assert.ok(pkg.build.mac.extendInfo[k], k)
  assert.match(fs.readFileSync(new URL('../build/entitlements.mac.plist', import.meta.url), 'utf8'), /com\.apple\.security\.automation\.apple-events/)
  assert.match(fs.readFileSync(new URL('../agente-pc/pantalla.js', import.meta.url), 'utf8'), /«LabCel IA → Permisos de la Mac…»/)
})
