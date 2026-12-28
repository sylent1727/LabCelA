// 1.45: WhatsApp propio para quien no tiene puesto; con puesto, solo el del puesto.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { crearUsuario } from '../src/auth.js'
import { abrirBase } from '../src/db.js'
import { armar } from '../src/iniciar.js'
import { crearGestorNavegador } from '../src/navegador.js'
import { crearWhatsApp } from '../src/whatsapp.js'
import { menuDe } from '../public/puestos-secciones.js'

const uso = { entrada: 0, salida: 0, cache_lectura: 0, cache_escritura: 0 }
const persona = (db, id) => db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id)
function equipo(db) {
  const alta = (usuario, rol, x = {}) => crearUsuario(db, { usuario, nombre: usuario, clave: `clave-${usuario}-12`, rol, ...x })
  const ids = { ana: alta('ana', 'miembro'), luis: alta('luis', 'miembro'), rita: alta('rita', 'miembro'), jefe: alta('jefe', 'admin', { puedeAutorizar: true }) }
  const puesto = (nombre, wa, quien) => {
    const id = Number(db.prepare('INSERT INTO puestos (nombre, whatsapp) VALUES (?, ?)').run(nombre, wa).lastInsertRowid)
    db.prepare('INSERT INTO puesto_miembros (puesto_id, usuario_id) VALUES (?, ?)').run(id, quien)
    return id
  }
  return { ...ids, ventas: puesto('Ventas', 1, ids.luis), bodega: puesto('Bodega', 0, ids.rita) }
}
// Un navegador que solo anota qué perfil le piden.
function navFalso() {
  const n = { abiertos: [], borrados: [], cerrados: [] }
  const p = {
    url: () => 'https://web.whatsapp.com/', waitForTimeout: async () => {}, getByRole: () => ({ count: async () => 0 }),
    locator: (s) => ({ count: async () => (s === '#pane-side' ? 1 : 0) }), evaluate: async () => [], screenshot: async () => Buffer.from('foto'),
  }
  return { ...n, pagina: async (u) => (n.abiertos.push(u.usuario), p), borrarPerfil: async (u) => n.borrados.push(u.usuario), cerrar: async (u) => n.cerrados.push(u.usuario) }
}

test('sin puesto usa el suyo; con puesto, solo el del puesto', () => {
  const db = abrirBase(':memory:')
  const e = equipo(db)
  const wa = crearWhatsApp({ db, navegador: navFalso() })
  const [ana, luis, rita, jefe] = [e.ana, e.luis, e.rita, e.jefe].map((id) => persona(db, id))
  assert.deepEqual([ana, luis, rita, jefe].map((u) => wa.mioDe(u)), ['propio', '', '', 'navegador'])
  assert.equal(wa.permitido(ana, 'mío').id, `wa:${e.ana}`)
  assert.equal(wa.permitido({ ...ana, puede_navegador: 0 }, 'mi WhatsApp').propio, true, 'no necesita el permiso del navegador')
  assert.throws(() => wa.permitido(ana, 'Ventas'), /No tienes acceso/)
  assert.throws(() => wa.permitido(ana, `wa:${e.luis}`), /No tienes acceso/, 'ni el de otra persona')
  assert.equal(wa.permitido(luis, 'Ventas').id, e.ventas)
  assert.throws(() => wa.permitido(luis, 'mío'), /usa el WhatsApp del puesto: «Ventas»/)
  assert.throws(() => wa.permitido(rita, 'mío'), /ese puesto no usa WhatsApp/)
  assert.throws(() => wa.permitido(jefe, `wa:${e.ana}`), /No tienes acceso/, 'un admin no entra al de otro')
  const menu = (x) => menuDe({ usuario: { rol: 'miembro' }, secciones: [], ...x }).whatsapp
  assert.deepEqual([menu({ whatsapp_propio: true }), menu({ whatsapp: 1 }), menu({ whatsapp: 0 })], [true, true, false])
})

test('la pestaña: cada quien abre su perfil, lo cierra él, y al entrar a un puesto o borrarlo se suelta', async (t) => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-145-'))
  const db = abrirBase(':memory:')
  const e = equipo(db)
  const nav = navFalso()
  const falso = { nombre: 'x', modelo: 'x', chat: async () => ({ texto: '{}', llamadas: [], uso }) }
  const { servidor } = armar({ puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }, { db, cabeza: falso, obrero: falso, navegador: nav, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  t.after(() => { servidor.closeAllConnections(); servidor.close(); fs.rmSync(datos, { recursive: true, force: true }) })
  const pedir = async (metodo, ruta, cookie, cuerpo) => {
    const r = await fetch(`http://127.0.0.1:${servidor.address().port}${ruta}`, { method: metodo, headers: { 'x-mesa': '1', ...(cookie ? { cookie } : {}) }, body: cuerpo && JSON.stringify(cuerpo) })
    const texto = await r.text()
    return { status: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0], cuerpo: /json/.test(r.headers.get('content-type') || '') ? JSON.parse(texto) : texto }
  }
  const entrar = async (u) => (await pedir('POST', '/api/login', null, { usuario: u, clave: `clave-${u}-12` })).cookie
  const [ana, luis, rita, jefe] = await Promise.all(['ana', 'luis', 'rita', 'jefe'].map(entrar))
  const lista = async (c) => (await pedir('GET', '/api/whatsapp/puestos', c)).cuerpo.map((p) => p.nombre)
  assert.deepEqual([await lista(ana), await lista(luis), await lista(rita)], [['Mi WhatsApp'], ['Ventas'], []])
  assert.equal((await pedir('GET', '/api/yo', ana)).cuerpo.whatsapp_propio, true)
  assert.equal((await pedir('GET', '/api/yo', luis)).cuerpo.whatsapp_propio, false)

  assert.equal((await pedir('GET', '/api/whatsapp/mio/estado', ana)).cuerpo.estado, 'vinculado')
  assert.equal((await pedir('GET', '/api/whatsapp/mio/captura', ana)).cuerpo, 'foto')
  assert.deepEqual([...new Set(nav.abiertos)], [`wa+${e.ana}`], 'un perfil aparte, no el del panel Navegador')
  assert.equal((await pedir('GET', '/api/whatsapp/mio/estado', luis)).status, 403, 'con puesto no vincula el suyo')
  assert.equal((await pedir('GET', `/api/whatsapp/wa:${e.ana}/chats`, jefe)).status, 403)

  await pedir('POST', '/api/whatsapp/mio/cerrar', ana, {})
  assert.deepEqual(nav.borrados, [`wa+${e.ana}`])
  await pedir('POST', `/api/admin/puestos/${e.ventas}/asignar`, jefe, { tipo: 'miembro', valor: e.ana, dar: true })
  assert.deepEqual(await lista(ana), ['Ventas'], 'cambia al momento')
  assert.equal((await pedir('GET', '/api/whatsapp/mio/chats', ana)).status, 403)
  assert.deepEqual(nav.cerrados, [`wa+${e.ana}`])
  assert.equal((await pedir('DELETE', `/api/admin/usuarios/${e.ana}`, jefe)).status, 200)
  assert.equal(nav.borrados.length, 2, 'su sesión no se queda para quien herede su número')
})

test('la IA manda desde el WhatsApp propio solo con el sí de su dueño, aunque no pueda autorizar otras cosas', async (t) => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-145b-'))
  const db = abrirBase(':memory:')
  const e = equipo(db)
  const enviados = []
  const real = crearWhatsApp({ db, navegador: navFalso() })
  const wa = { ...real, enviar: async (id, chat) => (enviados.push([id, chat]), 'Enviado.') }
  let puesto = 'mío'
  const sistemas = []
  const obrero = { nombre: 'x', modelo: 'x', chat: async (p) => {
    if (p.system.startsWith('Clasifica')) return { texto: '{"ruta":"herramientas","grupos":["whatsapp"],"skills":[]}', llamadas: [], uso, modelo: 'x' }
    sistemas.push(p.system)
    const res = p.mensajes.find((m) => m.rol === 'tool')
    return res ? { texto: res.texto, llamadas: [], uso, modelo: 'x' } : { texto: '', llamadas: [{ id: 'a', nombre: 'whatsapp_enviar', args: { puesto, chat: 'Mamá', texto: 'Ya voy' } }], uso, modelo: 'x' }
  } }
  const { servidor } = armar({ puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }, { db, cabeza: obrero, obrero, navegador: navFalso(), whatsapp: wa, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  t.after(() => { servidor.closeAllConnections(); servidor.close(); fs.rmSync(datos, { recursive: true, force: true }) })
  const base = `http://127.0.0.1:${servidor.address().port}`
  const pedir = (metodo, ruta, cookie, cuerpo) => fetch(base + ruta, { method: metodo, headers: { 'x-mesa': '1', ...(cookie ? { cookie } : {}) }, body: cuerpo && JSON.stringify(cuerpo) })
  const entrar = async (u) => (await pedir('POST', '/api/login', null, { usuario: u, clave: `clave-${u}-12` })).headers.get('set-cookie').split(';')[0]
  const [ana, luis, jefe] = [await entrar('ana'), await entrar('luis'), await entrar('jefe')]
  // Pregunta, espera la tarjeta y la contesta con `quien`. Regresa lo que vio cada uno.
  const preguntar = async (cookie, quien) => {
    const conv = (await (await pedir('POST', '/api/conversaciones', cookie, {})).json()).id
    const r = await pedir('POST', `/api/conversaciones/${conv}/preguntar`, cookie, { texto: 'manda un whatsapp a mamá: ya voy' })
    let todo = ''
    let tarjeta = null
    const visto = {}
    for await (const trozo of r.body.pipeThrough(new TextDecoderStream())) {
      todo += trozo
      const m = !tarjeta && /\{"tipo":"aprobacion".*?\}/.exec(todo)
      if (!m) continue
      tarjeta = JSON.parse(m[0])
      visto.jefe = (await (await pedir('GET', '/api/aprobaciones', jefe)).json()).length
      visto.ajeno = quien === jefe ? null : (await pedir('POST', `/api/aprobaciones/${tarjeta.id}`, jefe, { si: true })).status
      visto.quien = (await pedir('POST', `/api/aprobaciones/${tarjeta.id}`, quien, { si: true })).status
    }
    return { tarjeta, ...visto }
  }
  const mio = await preguntar(ana, ana)
  assert.equal(mio.tarjeta.puedeAutorizar, true)
  assert.match(mio.tarjeta.descripcion, /Mamá[^]*Ya voy/)
  assert.deepEqual([mio.jefe, mio.ajeno, mio.quien], [0, 403, 200], 'nadie más lo ve ni lo autoriza')
  assert.deepEqual(enviados, [[`wa:${e.ana}`, 'Mamá']])
  assert.equal(db.prepare('SELECT detalle FROM autorizaciones').get().detalle, 'Mandar un mensaje desde su propio WhatsApp')
  assert.match(sistemas[0], /WhatsApp que puede usar: «mío» \(su propio WhatsApp, el que vinculó en la pestaña/)
  // Con el del puesto sigue como antes: lo autoriza quien tiene ese permiso.
  puesto = 'Ventas'
  const dePuesto = await preguntar(luis, jefe)
  assert.deepEqual([dePuesto.tarjeta.puedeAutorizar, dePuesto.jefe, dePuesto.quien], [false, 1, 200])
  assert.equal(enviados[1][0], e.ventas)
  assert.doesNotMatch(sistemas.at(-1), /«mío»/)
})

test('navegador real: su WhatsApp queda en su propia carpeta y se puede borrar', { skip: process.env.MESA_PRUEBA_NAVEGADOR ? false : 'pon MESA_PRUEBA_NAVEGADOR=1' }, async (t) => {
  const pagina = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end('<div id="pane-side"><div role="row"><span title="Mamá">Mamá</span><div>10:15</div><div>¿Ya comiste?</div></div></div>') })
  await new Promise((r) => pagina.listen(0, '127.0.0.1', r))
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-145n-'))
  const nav = crearGestorNavegador({ carpetaDatos: carpeta, sinVentana: true })
  t.after(async () => { await nav.cerrarTodo(); pagina.close(); fs.rmSync(carpeta, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }) })
  const wa = crearWhatsApp({ db: abrirBase(':memory:'), navegador: nav, url: `http://127.0.0.1:${pagina.address().port}/` })
  assert.equal(await wa.estado('wa:7'), 'vinculado')
  assert.equal((await wa.chats('wa:7', 5))[0].nombre, 'Mamá')
  const { carpetaPerfiles } = await import('../src/navegador.js')
  const dir = path.join(carpetaPerfiles(carpeta), 'wa+7')
  assert.ok(fs.existsSync(dir))
  await wa.desvincularPropio(7)
  assert.ok(!fs.existsSync(dir))
})
