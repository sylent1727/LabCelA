// 1.53: «te están llamando»: suena una vez, se calla al contestar o decir «Ahora no», y sale fuera de la página.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearLlamadas, SUENA_MS } from '../src/llamadas.js'
const { crearLlamadaEntrante, limpiarLlamada } = createRequire(import.meta.url)('../escritorio/llamada-entrante.cjs')

function montar() {
  const db = abrirBase(':memory:')
  const gente = {}
  for (const n of ['ana', 'beto', 'caro', 'dani']) {
    crearUsuario(db, { usuario: n, nombre: n, clave: 'clave-larga-12', rol: 'miembro' })
    gente[n] = db.prepare('SELECT * FROM usuarios WHERE usuario = ?').get(n)
  }
  const reloj = { t: Date.now() }
  const ll = crearLlamadas({ db, ahora: () => reloj.t })
  const eventos = {}
  const cierres = {}
  // Entrar como lo hace la página: la respuesta que no termina.
  const entrar = (u, id, extra = {}) => {
    eventos[u.usuario] = []
    const res = { writeHead() {}, flushHeaders() {}, write: (t) => { for (const m of String(t).matchAll(/^data: (.*)$/gm)) eventos[u.usuario].push(JSON.parse(m[1])); return true }, end() {}, on: (e, f) => { if (e === 'close') cierres[u.usuario] = f } }
    ll.conectar(u, id, { on() {}, socket: {} }, res, '', extra)
  }
  return { ll, reloj, entrar, eventos, cierres, ...gente }
}
const suena = (ll, u) => ll.entrantes(u).map((x) => [x.id, x.quien, !!x.suena])

test('suena a los invitados cuando alguien entra; se calla al contestar, al decir que no o a los 45 s', (t) => {
  const { ll, reloj, entrar, eventos, cierres, ana, beto, caro, dani } = montar()
  t.after(() => Object.values(cierres).forEach((f) => f()))
  const l = ll.crear(ana, { titulo: 'Ventas', invitados: [beto.id, caro.id] })
  assert.deepEqual(suena(ll, beto), [], 'nadie adentro: todavía no suena')
  entrar(ana, l.id)
  assert.deepEqual(suena(ll, beto), [[l.id, 'ana', true]])
  assert.deepEqual(suena(ll, dani), [], 'no lo invitaron')
  assert.throws(() => ll.rechazar(dani, l.id), /No estás invitado/)
  ll.rechazar(caro, l.id)
  assert.deepEqual(suena(ll, caro), [[l.id, 'ana', false]], 'puede entrar después, pero ya no suena')
  assert.ok(eventos.ana.some((e) => e.tipo === 'no_contesta' && e.nombre === 'caro'))
  entrar(beto, l.id)
  assert.deepEqual(suena(ll, beto), [])
  // Llamar otra vez a quien no contestó, y a alguien nuevo.
  ll.invitar(ana, l.id, [caro.id, dani.id, beto.id])
  assert.deepEqual([suena(ll, caro)[0][2], suena(ll, dani)[0][2]], [true, true])
  reloj.t += SUENA_MS + 1
  assert.deepEqual([suena(ll, caro)[0][2], suena(ll, dani)[0][2]], [false, false])
  cierres.beto()
  assert.equal(suena(ll, beto)[0][2], false, 'quien colgó no vuelve a sonar')
  ll.terminar(ana, l.id)
  assert.deepEqual(suena(ll, dani), [])
})

test('si el servidor se reinicia y la página regresa a la llamada, no vuelve a sonar', (t) => {
  const { ll, entrar, cierres, ana, beto } = montar()
  t.after(() => Object.values(cierres).forEach((f) => f()))
  const l = ll.crear(ana, { titulo: 'Ventas', invitados: [beto.id] })
  entrar(ana, l.id, { vez: 'pagina-de-ana', sigue: true })
  assert.deepEqual(suena(ll, beto), [[l.id, 'ana', false]])
})

test('la ventanita: solo lo que se espera, una a la vez, y solo ella puede contestar', () => {
  assert.equal(limpiarLlamada({ id: 'x' }), null)
  assert.deepEqual(limpiarLlamada({ id: 3, quien: ' Ana\n López ', titulo: 'a'.repeat(300), otro: 1 }), { id: 3, quien: 'Ana López', titulo: 'a'.repeat(120) })
  const hechas = []
  class Ventana {
    constructor(o) { Object.assign(this, { o, viva: true, webContents: { setWindowOpenHandler() {}, on() {} } }); hechas.push(this) }
    setAlwaysOnTop() {} setVisibleOnAllWorkspaces() {} on() {} once(_e, f) { f() } showInactive() { this.vista = true }
    loadFile() { return Promise.resolve() } isDestroyed() { return !this.viva } destroy() { this.viva = false }
  }
  const canales = {}
  const dicho = []
  const v = crearLlamadaEntrante({ BrowserWindow: Ventana, ipcMain: { handle: (c, f) => (canales[c] = f) }, nativeTheme: {}, screen: { getCursorScreenPoint: () => ({}), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }) },
    alContestar: (id) => dicho.push(['si', id]), alRechazar: (id) => dicho.push(['no', id]) })
  v.mostrar({ id: 3, quien: 'Ana', titulo: 'Ventas' })
  v.mostrar({ id: 3, quien: 'Ana', titulo: 'Ventas' })
  assert.equal(hechas.length, 1)
  assert.deepEqual([hechas[0].o.x, hechas[0].o.y, hechas[0].o.alwaysOnTop, hechas[0].vista], [1920 - 380 - 16, 1040 - 176 - 16, true, true])
  assert.throws(() => canales['llamada:responder']({ sender: {} }, true), /No permitido/)
  assert.equal(canales['llamada:datos']({ sender: hechas[0].webContents }).quien, 'Ana')
  canales['llamada:responder']({ sender: hechas[0].webContents }, true)
  assert.equal(hechas[0].viva, false)
  v.mostrar({ id: 4 })
  canales['llamada:responder']({ sender: hechas[1].webContents }, false)
  v.mostrar({ id: 5 })
  v.mostrar(null)
  assert.equal(hechas[2].viva, false)
  assert.deepEqual(dicho, [['si', 3], ['no', 4]])
})
