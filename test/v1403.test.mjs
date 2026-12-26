// 1.40.3: contraseña olvidada con un código que solo sale en la PC conectada de la persona (con el agente de verdad).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { crearUsuario, nuevoTokenPuente } from '../src/auth.js'
import { abrirBase } from '../src/db.js'
import { armar } from '../src/iniciar.js'
import { crearRecuperar } from '../src/recuperar.js'
const { crearAgente } = createRequire(import.meta.url)('../agente-pc/agente-pc.js')

const esperar = async (f) => { for (let i = 0; i < 200; i++) { if (await f()) return true; await new Promise((r) => setTimeout(r, 25)) } return false }
const codigoDe = (t) => /(\d{4} \d{4})/.exec(t)[1]

test('el código sale en su PC, nunca en la respuesta, y con él entra con la contraseña nueva', async (t) => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-1403-'))
  const db = abrirBase(':memory:')
  const id = crearUsuario(db, { usuario: 'desa', nombre: 'Desa', clave: 'clave-de-desa', rol: 'dev', pc: true })
  const llave = nuevoTokenPuente(db, id)
  const falso = { nombre: 'x', modelo: 'x', chat: async () => ({ texto: '{}', llamadas: [], uso: {} }) }
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor, puente } = armar(config, { db, cabeza: falso, obrero: falso, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const vistos = []
  let cerradas = 0, cerrar
  const agente = crearAgente({ servidor: url, llave, alAprobar: (texto) => new Promise((ok) => { vistos.push(texto); cerrar = ok }), alCerrarAprobacion: () => { cerradas++; cerrar(null) } })
  t.after(() => { agente.detener(); servidor.closeAllConnections(); servidor.close(); fs.rmSync(datos, { recursive: true, force: true }) })
  const pedir = async (ruta, cuerpo, cookie) => {
    const r = await fetch(url + ruta, { method: cuerpo ? 'POST' : 'GET', headers: { 'x-mesa': '1', ...(cookie ? { cookie } : {}) }, body: cuerpo && JSON.stringify(cuerpo) })
    return { status: r.status, cuerpo: await r.json(), cookie: r.headers.get('set-cookie')?.split(';')[0] }
  }
  assert.ok(await esperar(() => puente.conectado(id)))
  const vieja = (await pedir('/api/login', { usuario: 'desa', clave: 'clave-de-desa' })).cookie

  const real = await pedir('/api/recuperar', { usuario: ' Desa ' })
  const nadie = await pedir('/api/recuperar', { usuario: 'no-existe' })
  assert.deepEqual([real.status, Object.keys(real.cuerpo), real.cuerpo.id.length], [nadie.status, Object.keys(nadie.cuerpo), nadie.cuerpo.id.length], 'no dice si el usuario existe')
  assert.ok(await esperar(() => vistos.length))
  const codigo = codigoDe(vistos[0])
  assert.ok(!JSON.stringify(real.cuerpo).includes(codigo.replace(' ', '')))
  assert.equal((await pedir('/api/recuperar/cambiar', { id: real.cuerpo.id, codigo, clave: 'corta' })).status, 400)
  assert.equal((await pedir('/api/recuperar/cambiar', { id: nadie.cuerpo.id, codigo, clave: 'nueva-clave-1' })).status, 400, 'el código solo sirve donde se pidió')
  const bien = await pedir('/api/recuperar/cambiar', { id: real.cuerpo.id, codigo, clave: 'nueva-clave-1' })
  assert.deepEqual([bien.status, bien.cuerpo.usuario.usuario], [200, 'desa'])
  assert.equal((await pedir('/api/yo', null, bien.cookie)).status, 200)
  assert.equal((await pedir('/api/yo', null, vieja)).status, 401, 'las sesiones de antes se cierran')
  assert.equal((await pedir('/api/login', { usuario: 'desa', clave: 'clave-de-desa' })).status, 401)
  assert.equal((await pedir('/api/recuperar/cambiar', { id: real.cuerpo.id, codigo, clave: 'otra-clave-2' })).status, 400, 'un solo uso')
  assert.ok(await esperar(() => cerradas), 'la ventana del código se cierra sola')
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM bitacora').all()).includes(codigo))
})

test('topes: intentos, vencimiento, «No», códigos por hora y PC sin conectar o sin permiso', async () => {
  const db = abrirBase(':memory:')
  const ana = crearUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-de-ana', pc: true })
  crearUsuario(db, { usuario: 'eva', nombre: 'Eva', clave: 'clave-de-eva', pc: false })
  let t = 1e12, conectada = true
  const ordenes = []
  const puente = { conectado: () => conectada, enviar: (u, o) => new Promise((ok) => ordenes.push({ u, ...o, ok })) }
  const r = crearRecuperar({ db, puente, ahora: () => t })
  const ultimo = () => codigoDe(ordenes.at(-1).texto)
  const falla = (x) => assert.throws(() => r.cambiar({ clave: 'nueva-clave-1', ...x }), /no es correcto/)

  let { id } = r.pedir('ana')
  for (let i = 0; i < 5; i++) falla({ id, codigo: 'x' })
  falla({ id, codigo: ultimo() }) // ya se gastaron los intentos
  ;({ id } = r.pedir('ana'))
  t += 10 * 60e3 + 1
  falla({ id, codigo: ultimo() }) // venció
  ;({ id } = r.pedir('ana'))
  ordenes.at(-1).ok({ si: false })
  await new Promise((x) => setTimeout(x, 5))
  falla({ id, codigo: ultimo() }) // la persona dijo que no fue ella
  r.pedir('ana')
  r.pedir('ana')
  r.pedir('ana')
  assert.equal(ordenes.length, 5, 'máximo 5 por hora')
  r.pedir('eva')
  t += 3600e3
  conectada = false
  r.pedir('ana')
  assert.equal(ordenes.length, 5)
  conectada = true
  ;({ id } = r.pedir('ana'))
  assert.equal(ordenes.at(-1).u, ana)
  assert.equal(r.cambiar({ id, codigo: ultimo().replace(' ', ''), clave: 'nueva-clave-1' }), 'ana')
  assert.throws(() => { for (let i = 0; i < 40; i++) r.pedir('nadie') }, /demasiadas/)
})
