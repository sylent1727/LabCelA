// 1.41: cada puesto elige qué secciones ve. Ventanas y Administración son solo de administradores.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { abrirBase } from '../src/db.js'
import { crearUsuario, nuevoTokenPuente } from '../src/auth.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'
import { crearLlaveBots } from '../src/bots.js'
import { POR_DEFECTO, SECCIONES, limpiarSecciones, seccionesDe } from '../src/secciones.js'
import { chipsSecciones, menuDe } from '../public/puestos-secciones.js'

async function montar() {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-141-'))
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  const ana = crearUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-ana-12', pc: true })
  crearUsuario(db, { usuario: 'leo', nombre: 'Leo', clave: 'clave-leo-12' })
  const falso = proveedorFalso('x', () => ({ texto: '{}' }))
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor } = armar(config, { db, cabeza: falso, obrero: falso, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (usuario, clave) => ({ cookie: (await fetch(url + '/api/login', { method: 'POST', headers: { 'x-mesa': '1' }, body: JSON.stringify({ usuario, clave }) })).headers.get('set-cookie').split(';')[0] })
  const pedir = async (cab, metodo, ruta, cuerpo) => {
    const r = await fetch(url + ruta, { method: metodo, headers: { 'x-mesa': '1', ...cab }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
    return { status: r.status, cuerpo: await r.json().catch(() => null) }
  }
  const bot = { authorization: `Bearer ${crearLlaveBots(db, { nombre: 'PC', usuarioId: 1 }).token}` }
  await pedir(bot, 'POST', '/api/bots/sync', { cuentas: [{ nombre: 'diana', nombre_fb: 'Diana', estado: 'ok', ajustes: {} }], general: {} })
  const m = { db, url, pedir, ana_id: ana, admin: await entrar('brayan', 'clave-brayan-1'), ana: await entrar('ana', 'clave-ana-12'), leo: await entrar('leo', 'clave-leo-12') }
  m.puesto = async (nombre, miembro) => {
    const { id } = (await pedir(m.admin, 'POST', '/api/admin/puestos', { nombre, whatsapp: false })).cuerpo
    await pedir(m.admin, 'POST', `/api/admin/puestos/${id}/asignar`, { tipo: 'miembro', valor: miembro, dar: true })
    return { id, poner: (valor, dar) => pedir(m.admin, 'POST', `/api/admin/puestos/${id}/asignar`, { tipo: 'seccion', valor, dar }) }
  }
  m.yo = async (quien) => (await pedir(quien, 'GET', '/api/yo')).cuerpo
  m.cerrar = () => { servidor.closeAllConnections(); servidor.close(); fs.rmSync(datos, { recursive: true, force: true }) }
  return m
}

test('una base de antes conserva lo que cada puesto ya veía', () => {
  const ruta = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-141b-')), 'mesa.db')
  const vieja = new DatabaseSync(ruta)
  vieja.exec("CREATE TABLE puestos (id INTEGER PRIMARY KEY, nombre TEXT UNIQUE NOT NULL, descripcion TEXT NOT NULL DEFAULT '', whatsapp INTEGER NOT NULL DEFAULT 1); INSERT INTO puestos (nombre) VALUES ('Supervision')")
  vieja.close()
  const db = abrirBase(ruta)
  const id = crearUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-ana-12' })
  assert.deepEqual(seccionesDe(db, { id, rol: 'miembro' }), POR_DEFECTO, 'sin puesto')
  db.prepare('INSERT INTO puesto_miembros VALUES (1, ?)').run(id)
  assert.deepEqual(seccionesDe(db, { id, rol: 'miembro' }), POR_DEFECTO)
  assert.equal(db.prepare('SELECT whatsapp FROM puestos').get().whatsapp, 1)
  db.close()
})

test('ver los bots no es poder cambiarlos, y sin Gastos no se ve lo que cuestan', async () => {
  const m = await montar()
  try {
    const p = await m.puesto('Supervisión', m.ana_id)
    for (const r of ['/api/bots', '/api/bots/resumen', '/api/bots/mensajes', '/api/bots/banco', '/api/bots/mejora', '/api/bots/publicaciones', '/api/bots/platica', '/api/admin/gastos']) assert.equal((await m.pedir(m.ana, 'GET', r)).status, 403, r)
    assert.equal((await m.yo(m.ana)).bots, null)

    assert.deepEqual((await p.poner('bots', true)).cuerpo.secciones, ['bots', ...POR_DEFECTO])
    for (const r of ['/api/bots', '/api/bots/resumen', '/api/bots/mensajes', '/api/bots/banco', '/api/bots/mejora', '/api/bots/publicaciones']) assert.equal((await m.pedir(m.ana, 'GET', r)).status, 200, r)
    assert.equal(typeof (await m.yo(m.ana)).bots, 'number')
    assert.equal((await m.pedir(m.ana, 'GET', '/api/bots/resumen')).cuerpo.gasto, null)
    assert.ok((await m.pedir(m.admin, 'GET', '/api/bots/resumen')).cuerpo.gasto)
    assert.equal((await m.pedir(m.ana, 'GET', '/api/admin/gastos')).status, 403)
    const cambios = [['PUT', '/api/bots/cuentas/diana', { pausada: true }], ['PUT', '/api/bots/general', { ajustes: {} }], ['POST', '/api/bots/perfiles', {}], ['PUT', '/api/bots/perfiles/diana', { accion: 'quitar' }], ['POST', '/api/bots/perfiles/diana/abrir', {}],
      ['POST', '/api/bots/mensajes/diana/c1', { texto: 'hola' }], ['PUT', '/api/bots/mensajes/diana/c1', { vendido: true }], ['POST', '/api/bots/mensajes/diana/c1/borrador', {}], ['DELETE', '/api/bots/salida/1'], ['POST', '/api/bots/banco', {}], ['PUT', '/api/bots/banco/abc', {}],
      ['POST', '/api/bots/mejora/sugerir', {}], ['GET', '/api/bots/platica'], ['POST', '/api/bots/platica', { texto: 'x' }], ['POST', '/api/bots/platica/1/0', {}]]
    for (const [metodo, ruta, cuerpo] of cambios) {
      const r = await m.pedir(m.ana, metodo, ruta, cuerpo)
      assert.equal(r.status, 403, `${metodo} ${ruta}`)
      assert.match(r.cuerpo.error, /puede ver los bots, pero no/)
    }
    await p.poner('bots_cambiar', true)
    assert.equal((await m.pedir(m.ana, 'PUT', '/api/bots/cuentas/diana', { pausada: true })).status, 200)
    for (const [metodo, ruta] of [['POST', '/api/bots/pcs'], ['DELETE', '/api/bots/pcs/PC']]) assert.equal((await m.pedir(m.ana, metodo, ruta, { nombre: 'x' })).status, 403, 'las llaves de las PCs siguen siendo de admin')
    await p.poner('gastos', true)
    assert.equal((await m.pedir(m.ana, 'GET', '/api/admin/gastos')).status, 200)
    assert.equal((await m.pedir(m.ana, 'PUT', '/api/admin/gastos/aviso', { usd: 5 })).status, 403)
    assert.deepEqual((await p.poner('bots', false)).cuerpo.secciones.includes('bots_cambiar'), false, 'sin ver Bots tampoco se cambian')
    assert.equal((await m.pedir(m.ana, 'GET', '/api/bots')).status, 403, 'aplica al momento')
    assert.equal(m.db.prepare("SELECT COUNT(*) AS n FROM bitacora WHERE accion = 'puesto_seccion'").get().n, 4)
  } finally { m.cerrar() }
})

test('Llamadas, Navegador y Mi PC se quitan por puesto; con dos puestos se suman', async () => {
  const m = await montar()
  try {
    const token = nuevoTokenPuente(m.db, m.ana_id)
    const puente = () => fetch(`${m.url}/api/puente/resultado`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: '{}' }).then((r) => r.status)
    const p = await m.puesto('Ventas', m.ana_id)
    assert.equal((await m.pedir(m.ana, 'GET', '/api/llamadas')).status, 200)
    assert.notEqual(await puente(), 401)
    assert.deepEqual([(await m.yo(m.ana)).usuario.puede_pc, (await m.yo(m.ana)).usuario.puede_navegador], [true, true])
    for (const s of POR_DEFECTO) await p.poner(s, false)
    const yo = await m.yo(m.ana)
    assert.deepEqual([yo.secciones, yo.usuario.puede_pc, yo.usuario.puede_navegador], [[], false, false])
    assert.equal((await m.pedir(m.ana, 'GET', '/api/llamadas')).status, 403)
    assert.equal((await m.pedir(m.ana, 'POST', '/api/llamadas', { titulo: 'x' })).status, 403)
    assert.equal((await m.pedir(m.ana, 'POST', '/api/pc/token', {})).status, 403)
    assert.equal(await puente(), 401)
    assert.deepEqual((await m.pedir(m.admin, 'GET', '/api/llamadas/personas')).cuerpo.map((x) => x.nombre), ['Brayan', 'Leo'], 'no se invita a quien no puede contestar')
    const otro = await m.puesto('Llamadas', m.ana_id)
    assert.equal((await m.pedir(m.ana, 'GET', '/api/llamadas')).status, 200, 'se suman')
    await otro.poner('pc', false)
    assert.equal((await m.yo(m.ana)).usuario.puede_pc, false)
    assert.deepEqual((await m.yo(m.admin)).secciones, SECCIONES)
    assert.equal((await m.yo(m.leo)).usuario.puede_pc, false, 'la sección no da el permiso de la persona')
  } finally { m.cerrar() }
})

test('Ventanas y Administración no se pueden dar a un puesto', async () => {
  const m = await montar()
  try {
    const p = await m.puesto('Todo', m.ana_id)
    for (const s of ['ventanas', 'admin', 'dev', '', 'x']) assert.equal((await p.poner(s, true)).status, 400, s)
    for (const s of SECCIONES) await p.poner(s, true)
    m.db.prepare('UPDATE puestos SET secciones = ?').run('["ventanas","admin","bots"]')
    assert.deepEqual((await m.yo(m.ana)).secciones, ['bots'])
    for (const r of ['/api/admin/puestos', '/api/admin/usuarios', '/api/admin/ventanas-accesos', '/api/ventanas/mapa', '/api/dev/ajustes']) assert.equal((await m.pedir(m.ana, 'GET', r)).status, 403, r)
    assert.equal((await m.pedir(m.ana, 'POST', `/api/admin/puestos/${p.id}/asignar`, { tipo: 'seccion', valor: 'gastos', dar: true })).status, 403)
    await m.pedir(m.admin, 'POST', '/api/admin/puestos', { id: p.id, nombre: 'Todo', chat_autorizaciones: 'Grupo' })
    assert.deepEqual((await m.yo(m.ana)).secciones, ['bots'], 'guardar otra cosa del puesto no las borra')
    assert.deepEqual(limpiarSecciones(['bots_cambiar', 'gastos', 'gastos']), ['gastos'])
  } finally { m.cerrar() }
})

test('menú y botones del puesto', () => {
  const yo = (rol, secciones, x = {}) => ({ usuario: { rol }, secciones, whatsapp: 0, ventanas: rol !== 'miembro', ...x })
  const visibles = (y) => Object.entries(menuDe(y)).filter(([, si]) => si).map(([k]) => k)
  assert.deepEqual(visibles(yo('miembro', ['bots', 'llamadas'])), ['chat', 'bots', 'llamadas'])
  assert.deepEqual(visibles(yo('miembro', [], { ventanas: true })), ['chat'])
  assert.deepEqual(visibles(yo('admin', SECCIONES)), ['chat', 'bots', 'llamadas', 'tareas', 'whatsapp', 'gastos', 'navegador', 'pc', 'ventanas', 'admin'])
  const html = chipsSecciones({ secciones: ['llamadas'], whatsapp: true }, (t) => t)
  assert.match(html, /class="chip si" data-seccion="whatsapp"/)
  assert.match(html, /data-seccion="bots_cambiar" aria-pressed="false" hidden/)
  assert.doesNotMatch(html, /Ventanas|Administración/)
})
