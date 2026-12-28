// 1.43: compartir pantalla con selector (una app o una pantalla) dentro de la app de escritorio.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'

const { prepararFuentes, crearSelector } = createRequire(import.meta.url)('../escritorio/elegir-pantalla.cjs')
const leer = (r) => fs.readFileSync(new URL(r, import.meta.url), 'utf8')
const foto = (t) => ({ isEmpty: () => !t, toDataURL: () => `data:image/png;base64,${t}` })
const pantalla = (n, display) => ({ id: `screen:${n}:0`, name: `Screen ${n + 1}`, display_id: String(display), thumbnail: foto('P') })
const app = (n, name) => ({ id: `window:${n}:0`, name, display_id: '', thumbnail: foto('A'), appIcon: foto('I') })

test('varias pantallas salen numeradas, con su tamaño real y cuál es la principal; una sola, sin número', () => {
  const pantallas = [{ id: 7, size: { width: 1536, height: 960 }, scaleFactor: 1.25 }, { id: 9, size: { width: 1920, height: 1080 }, scaleFactor: 1 }]
  const r = prepararFuentes([pantalla(0, 7), pantalla(1, 9)], { pantallas, principal: 7 })
  assert.deepEqual(r.pantallas.map((p) => [p.nombre, p.detalle]), [['Pantalla 1', '1920 × 1200 · principal'], ['Pantalla 2', '1920 × 1080']])
  assert.equal(prepararFuentes([pantalla(0, 7)], { pantallas, principal: 7 }).pantallas[0].nombre, 'Toda la pantalla')
  assert.equal(prepararFuentes([pantalla(0, 99)]).pantallas[0].detalle, '', 'pantalla que no se reconoce: sin inventar')
})

test('las apps: sin el propio selector ni ventanas sin nombre', () => {
  const r = prepararFuentes([app(1, 'Excel'), app(2, ' '), app(3, 'Compartir pantalla'), pantalla(0, 7)], { propia: 'window:3:1' })
  assert.deepEqual(r.apps.map((a) => a.nombre), ['Excel'])
  assert.equal(r.apps[0].imagen, 'data:image/png;base64,A')
  assert.equal(r.pantallas.length, 1)
})

function montar() {
  const manejadores = {}
  const ventanas = []
  class BrowserWindow extends EventEmitter {
    constructor(o) {
      super()
      Object.assign(this, { o, cerrada: false, webContents: Object.assign(new EventEmitter(), { setWindowOpenHandler() {} }) })
      ventanas.push(this)
    }
    isDestroyed() { return this.cerrada }
    close() { this.cerrada = true; this.emit('closed') }
    focus() { this.enfocada = true }
    setMenuBarVisibility() {}
    getMediaSourceId() { return 'window:50:1' }
    loadFile() { return Promise.resolve() }
  }
  const pedidos = []
  const elegir = crearSelector({
    BrowserWindow,
    ipcMain: { handle: (c, f) => (manejadores[c] = f) },
    desktopCapturer: { getSources: async (o) => (pedidos.push(o), o.types[0] === 'window' ? [app(1, 'Excel'), app(50, 'Compartir pantalla')] : [pantalla(0, 7)]) },
    screen: { getAllDisplays: () => [], getPrimaryDisplay: () => ({ id: 7 }), getDisplayMatching: () => ({ workAreaSize: { width: 700, height: 500 } }) },
    nativeTheme: {},
  })
  return { elegir, ventanas, manejadores, pedidos, padre: { getBounds: () => ({}) } }
}

test('se comparte solo lo que la persona eligió; cancelar o cerrar no comparte nada', async () => {
  const m = montar()
  let p = m.elegir(m.padre)
  let e = { sender: m.ventanas[0].webContents }
  assert.equal(m.ventanas[0].o.width, 700, 'cabe en pantallas chicas')
  assert.deepEqual((await m.manejadores['pantalla:fuentes'](e, 'apps', false)).map((f) => f.nombre), ['Excel'])
  assert.equal(m.pedidos[0].thumbnailSize.width, 0, 'primero sin fotos')
  await m.manejadores['pantalla:elegir'](e, 'window:1:0')
  assert.equal((await p).name, 'Excel')

  p = m.elegir(m.padre)
  e = { sender: m.ventanas[1].webContents }
  await m.manejadores['pantalla:elegir'](e, 'window:1:0')
  assert.equal(await p, null, 'algo que no estaba en la lista no se comparte')
  p = m.elegir(m.padre)
  await m.manejadores['pantalla:elegir']({ sender: m.ventanas[2].webContents }, null)
  assert.equal(await p, null)
  p = m.elegir(m.padre)
  m.ventanas[3].close()
  assert.equal(await p, null)
})

test('la página del servidor no puede ver la lista ni elegir por la persona; no se abren dos', async () => {
  const m = montar()
  const p = m.elegir(m.padre)
  await assert.rejects(m.manejadores['pantalla:fuentes']({ sender: {} }, 'apps', true), /No permitido/)
  await assert.rejects(m.manejadores['pantalla:elegir']({ sender: {} }, 'screen:0:0'), /No permitido/)
  assert.equal(await m.elegir(m.padre), null)
  assert.equal(m.ventanas.length, 1)
  assert.ok(m.ventanas[0].enfocada)
  m.ventanas[0].close()
  await p
  assert.doesNotMatch(leer('../escritorio/preload.cjs'), /pantalla:/)
})

test('la app usa el selector y la llamada no avisa error al cancelar', () => {
  const main = leer('../escritorio/main.cjs')
  assert.match(main, /elegirPantalla\(ventana\)\.then\(contestar/)
  assert.doesNotMatch(main, /fuentes\[0\]/, 'ya no comparte la pantalla principal sin preguntar')
  assert.match(leer('../public/llamadas.js'), /\['NotAllowedError', 'AbortError'\]\.includes\(e\?\.name\)/)
  assert.match(leer('../escritorio/elegir-pantalla.html'), /default-src 'none'; img-src data:/)
})
