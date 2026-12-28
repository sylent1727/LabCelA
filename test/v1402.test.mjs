// 1.40.2: la sesión se renueva sola con el uso y se vence tras 14 días sin usar LabCel; contraseña olvidada.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { crearUsuario } from '../src/auth.js'
import { abrirBase } from '../src/db.js'
import { armar } from '../src/iniciar.js'

test('usar LabCel renueva la sesión; lo automático no; vencida o cerrada no revive', async (t) => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-1402-'))
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-ana-12' })
  const falso = { nombre: 'x', modelo: 'x', chat: async () => ({ texto: '{}', llamadas: [], uso: {} }) }
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor } = armar(config, { db, cabeza: falso, obrero: falso, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  t.after(() => { servidor.closeAllConnections(); servidor.close(); fs.rmSync(datos, { recursive: true, force: true }) })
  const pedir = async (metodo, ruta, cookie, { cuerpo, mesa = '1' } = {}) => {
    const r = await fetch(`http://127.0.0.1:${servidor.address().port}${ruta}`, { method: metodo, headers: { ...(mesa ? { 'x-mesa': mesa } : {}), ...(cookie ? { cookie } : {}) }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
    await r.text()
    return { status: r.status, cookie: r.headers.get('set-cookie') }
  }
  const entrada = await pedir('POST', '/api/login', null, { cuerpo: { usuario: 'ana', clave: 'clave-ana-12' } })
  const cookie = entrada.cookie.split(';')[0]
  const dias = () => db.prepare(`SELECT julianday(expira) - julianday('now') AS d FROM sesiones`).get()?.d
  const quedan = (d) => db.prepare(`UPDATE sesiones SET expira = datetime('now', ?)`).run(d)

  assert.equal((await pedir('GET', '/api/yo', cookie)).cookie, null, 'recién entró: no hace falta')
  quedan('+2 days')
  assert.equal((await pedir('GET', '/api/conversaciones', cookie)).cookie, null)
  assert.equal((await pedir('POST', '/api/conversaciones', cookie, { mesa: null })).status, 403)
  assert.ok(dias() < 2.1, 'ni lo automático ni una petición ajena la renuevan')
  const r = await pedir('GET', '/api/yo', cookie)
  assert.equal(r.cookie, entrada.cookie, 'la misma cookie, con los mismos candados')
  assert.ok(dias() > 13.9)
  quedan('+2 days')
  await pedir('PUT', '/api/yo/pc-automatico', cookie, { cuerpo: { activo: false } })
  assert.ok(dias() > 13.9, 'hacer algo también la renueva')

  quedan('-1 minutes')
  assert.equal((await pedir('GET', '/api/yo', cookie)).status, 401)
  assert.ok(dias() < 0, 'vencida no revive')
  quedan('+2 days')
  assert.match((await pedir('POST', '/api/logout', cookie)).cookie, /Max-Age=0/)
  assert.equal((await pedir('GET', '/api/yo', cookie)).status, 401)
})

test('contraseña olvidada: la cambia un admin (la de un dev, solo un dev) y cierra las sesiones', async (t) => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-1402b-'))
  const db = abrirBase(':memory:')
  const ids = {}
  for (const [usuario, rol] of [['ana', 'miembro'], ['jefa', 'admin'], ['desa', 'dev']]) ids[usuario] = crearUsuario(db, { usuario, nombre: usuario, clave: `clave-de-${usuario}`, rol })
  const falso = { nombre: 'x', modelo: 'x', chat: async () => ({ texto: '{}', llamadas: [], uso: {} }) }
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor } = armar(config, { db, cabeza: falso, obrero: falso, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  t.after(() => { servidor.closeAllConnections(); servidor.close(); fs.rmSync(datos, { recursive: true, force: true }) })
  const pedir = (metodo, ruta, cookie, cuerpo) => fetch(`http://127.0.0.1:${servidor.address().port}${ruta}`, { method: metodo, headers: { 'x-mesa': '1', ...(cookie ? { cookie } : {}) }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
  const entrar = async (usuario, clave) => { const r = await pedir('POST', '/api/login', null, { usuario, clave }); return r.ok ? r.headers.get('set-cookie').split(';')[0] : null }
  const ana = await entrar('ana', 'clave-de-ana'), jefa = await entrar('jefa', 'clave-de-jefa'), desa = await entrar('desa', 'clave-de-desa')
  const poner = async (quien, a, clave) => (await pedir('PATCH', `/api/admin/usuarios/${ids[a]}`, quien, { clave })).status

  assert.equal(await poner(ana, 'jefa', 'otra-clave-1'), 403)
  assert.equal(await poner(jefa, 'ana', 'corta'), 400)
  assert.equal(await poner(jefa, 'ana', 'nueva-de-ana'), 200)
  assert.equal((await pedir('GET', '/api/yo', ana)).status, 401)
  assert.equal(await entrar('ana', 'clave-de-ana'), null)
  const ana2 = await entrar('ana', 'nueva-de-ana'), otra = await entrar('ana', 'nueva-de-ana')
  assert.ok(ana2)
  assert.equal(await poner(jefa, 'desa', 'nueva-de-desa'), 403)
  assert.ok(await entrar('desa', 'clave-de-desa'))
  assert.equal(await poner(desa, 'desa', 'nueva-de-desa'), 200, 'quien sigue dentro puede cambiar la suya sin recordar la anterior')
  // Escribir mal la actual lo dice y ya: con 401 la página creía que no había sesión y mandaba a entrar (1.43.2).
  const mal = await pedir('POST', '/api/clave', ana2, { actual: 'no-es-esta', nueva: 'tercera-de-ana' })
  assert.deepEqual([mal.status, (await mal.json()).error], [400, 'La contraseña actual no coincide'])
  assert.deepEqual([(await pedir('GET', '/api/yo', ana2)).status, (await pedir('GET', '/api/yo', otra)).status], [200, 200], 'no cierra ninguna sesión')
  // Cambiar la propia cierra las demás, no esta.
  assert.equal((await pedir('POST', '/api/clave', ana2, { actual: 'nueva-de-ana', nueva: 'tercera-de-ana' })).status, 200)
  assert.deepEqual([(await pedir('GET', '/api/yo', ana2)).status, (await pedir('GET', '/api/yo', otra)).status], [200, 401])
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM bitacora').all()).includes('nueva-de'), 'la contraseña no queda en la bitácora')
})
