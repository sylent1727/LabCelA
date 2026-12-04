// Versión 1.1: respaldos y restauración, el admin revisa conversaciones del equipo, actualizaciones de la app.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { abrirBase } from '../src/db.js'
import { crearAjustes } from '../src/ajustes.js'
import { crearRespaldos, restaurarRespaldo } from '../src/respaldos.js'
import { crearActualizaciones } from '../src/actualizaciones.js'
import { crearUsuario } from '../src/auth.js'
import { armar } from '../src/iniciar.js'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-'))

test('respaldos: zip con base, clave y skills; copia en otra carpeta; guarda solo los más nuevos; se restaura', () => {
  const datos = tmp()
  const extra = tmp()
  const db = abrirBase(path.join(datos, 'mesa.db'))
  const a = crearAjustes(db, datos)
  a.guardarLlave('openrouter', 'sk-or-v1-respaldo-12345678')
  a.guardarGeneral({ carpeta_respaldo: extra })
  crearUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-ana-123', rol: 'admin' })
  fs.mkdirSync(path.join(datos, 'skills', 'pedido'), { recursive: true })
  fs.writeFileSync(path.join(datos, 'skills', 'pedido', 'SKILL.md'), '---\nname: pedido\ndescription: x\n---\nPasos')
  const r = crearRespaldos({ db, carpetaDatos: datos, ajustes: a, guardar: 2 })
  const uno = r.hacer('prueba')
  assert.ok(fs.existsSync(path.join(datos, 'respaldos', uno.nombre)))
  assert.ok(fs.existsSync(path.join(extra, uno.nombre)), 'también se copia a la carpeta extra')
  r.hacer('prueba')
  r.hacer('prueba')
  assert.equal(r.listar().length, 2, 'guarda solo los 2 más nuevos')
  assert.equal(fs.readdirSync(extra).length, 2)
  assert.ok(a.dato('ultimo_respaldo'))
  assert.equal(r.ruta('../mesa.db'), null, 'no deja descargar otra cosa')

  // Restaurar en una computadora nueva: misma gente, mismas llaves (se descifran con la clave del respaldo).
  const nueva = tmp()
  const zip = path.join(datos, 'respaldos', r.listar()[0].nombre)
  restaurarRespaldo(zip, nueva)
  const db2 = abrirBase(path.join(nueva, 'mesa.db'))
  assert.equal(db2.prepare("SELECT nombre FROM usuarios WHERE usuario = 'ana'").get().nombre, 'Ana')
  assert.equal(crearAjustes(db2, nueva).llave('openrouter'), 'sk-or-v1-respaldo-12345678')
  assert.ok(fs.existsSync(path.join(nueva, 'skills', 'pedido', 'SKILL.md')))
  db2.close()
  db.close()
})

test('conversaciones del equipo: el admin las ve (solo lectura, queda en bitácora); no las del dev; un miembro no', async () => {
  const config = { puerto: 0, host: '127.0.0.1', datos: tmp(), navegador: {}, precios: {}, instrucciones: '' }
  const db = abrirBase(':memory:')
  const { servidor, instalacion } = armar(config, { db, navegador: {} })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const pedir = (metodo, ruta, cuerpo, cookie) =>
    fetch(url + ruta, { method: metodo, headers: { 'content-type': 'application/json', 'x-mesa': '1', ...(cookie ? { cookie } : {}) }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
  const entrar = async (usuario, clave) => (await pedir('POST', '/api/login', { usuario, clave })).headers.get('set-cookie').split(';')[0]
  try {
    await pedir('POST', '/api/instalacion', { codigo: instalacion.codigo, usuario: 'dev', nombre: 'Dev', clave: 'clave-dev-123' })
    const cDev = await entrar('dev', 'clave-dev-123')
    await pedir('PUT', '/api/dev/ajustes', { modo_prueba: true }, cDev)
    await pedir('POST', '/api/admin/usuarios', { usuario: 'ana', nombre: 'Ana', clave: 'clave-ana-123', rol: 'admin' }, cDev)
    await pedir('POST', '/api/admin/usuarios', { usuario: 'luis', nombre: 'Luis', clave: 'clave-luis-123', rol: 'miembro' }, cDev)
    const cLuis = await entrar('luis', 'clave-luis-123')
    const conv = await (await pedir('POST', '/api/conversaciones', {}, cLuis)).json()
    await (await pedir('POST', `/api/conversaciones/${conv.id}/preguntar`, { texto: '¿cuánto cuesta el A15?' }, cLuis)).text()
    const convDev = await (await pedir('POST', '/api/conversaciones', {}, cDev)).json()

    const cAna = await entrar('ana', 'clave-ana-123')
    const idLuis = db.prepare("SELECT id FROM usuarios WHERE usuario = 'luis'").get().id
    const lista = await (await pedir('GET', `/api/admin/usuarios/${idLuis}/conversaciones`, null, cAna)).json()
    assert.equal(lista.length, 1)
    assert.equal(lista[0].mensajes, 2)
    const detalle = await (await pedir('GET', `/api/admin/conversaciones/${conv.id}`, null, cAna)).json()
    assert.match(detalle.mensajes[0].texto, /A15/)
    assert.ok(db.prepare("SELECT 1 FROM bitacora WHERE accion = 'ver_conversacion'").get(), 'queda registrado quién vio')
    assert.equal((await pedir('GET', `/api/admin/conversaciones/${convDev.id}`, null, cAna)).status, 403, 'el admin no ve las del dev')
    assert.equal((await pedir('GET', `/api/admin/conversaciones/${convDev.id}`, null, cDev)).status, 200)
    assert.equal((await pedir('GET', `/api/admin/conversaciones/${conv.id}`, null, cLuis)).status, 403, 'un miembro no ve las de otros')
  } finally {
    servidor.close()
  }
})

test('actualizaciones: el servidor sirve el último Release con el token guardado, sin pasarlo a la app', async () => {
  const db = abrirBase(':memory:')
  const a = crearAjustes(db, null)
  a.guardarLlave('github', 'github_pat_prueba_0000000000')
  const original = globalThis.fetch
  const vistos = []
  globalThis.fetch = async (url, op = {}) => {
    vistos.push({ url: String(url), auth: op.headers?.authorization })
    if (String(url).endsWith('/releases/latest')) {
      return new Response(JSON.stringify({ tag_name: 'v1.1.0', published_at: '2026-12-04', assets: [{ id: 7, name: 'latest.yml', size: 11 }, { id: 8, name: 'LabCel-IA-Setup-1.1.0.exe', size: 3 }] }))
    }
    if (String(url).endsWith('/assets/7')) return new Response('version: 1')
    return new Response('no', { status: 404 })
  }
  try {
    const act = crearActualizaciones({ ajustes: a })
    const r = await act.ultimo()
    assert.equal(r.version, '1.1.0')
    assert.equal(vistos[0].url, 'https://api.github.com/repos/sylent1727/LabCelA/releases/latest')
    assert.equal(vistos[0].auth, 'Bearer github_pat_prueba_0000000000')
    const partes = []
    const res = { writeHead: (c, h) => (res.codigo = c, res.h = h), write: (d) => (partes.push(Buffer.from(d)), true), end: () => (res.fin = true), once() {} }
    await act.enviar('latest.yml', res)
    assert.equal(res.codigo, 200)
    assert.equal(Buffer.concat(partes).toString(), 'version: 1')
    await assert.rejects(act.enviar('../secreto', res), /inválido/)
    await assert.rejects(act.enviar('otro.exe', res), /No existe/)
  } finally {
    globalThis.fetch = original
  }
})
