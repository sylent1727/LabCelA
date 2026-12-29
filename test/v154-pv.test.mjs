// Punto de venta (1.54): un administrador pega la llave de lectura, y la IA suma listas completas.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { crearAjustes } from '../src/ajustes.js'
import { crearUsuario } from '../src/auth.js'
import { crearConectores } from '../src/conectores.js'
import { abrirBase } from '../src/db.js'
import { armar } from '../src/iniciar.js'
import { PUNTO_VENTA } from '../src/punto-venta.js'

const LLAVE = `prueba_${crypto.randomBytes(12).toString('hex')}`
const VENTAS = Array.from({ length: 450 }, (_, i) => ({ _id: i, total: i % 2 ? 100.5 : '$1,000.00', sucursal: { nombre: i % 3 ? 'Aguascalientes' : 'Tepic' }, productos: [{ precio: 2 }, { precio: 3 }], cliente: { telefono: '000' } }))
function api(pedidas) {
  return async (u, x) => {
    const url = new URL(u)
    pedidas.push([x.method, url.pathname + url.search])
    const di = (j, estado = 200) => new Response(typeof j === 'string' ? j : JSON.stringify(j), { status: estado })
    if (x.headers['x-api-key'] !== LLAVE) return di({ error: 'llave' }, 401)
    if (url.pathname.endsWith('/indice')) return di({ colecciones: [{ nombre: 'sale' }] })
    const a = Number(url.searchParams.get('after') || 0)
    if (url.pathname.endsWith('/sale')) return di({ total: 450, items: VENTAS.slice(a, a + 200), nextAfter: a + 200 < 450 ? a + 200 : null })
    if (url.pathname.endsWith('/corta')) return di({ total: 450, items: VENTAS.slice(0, 50) })
    if (url.pathname.endsWith('/necia')) return di({ items: VENTAS.slice(0, 1), nextAfter: 'igual' })
    if (url.pathname.endsWith('/caida')) return a ? di('no', 500) : di({ items: VENTAS.slice(0, 5), nextAfter: 5 })
    return di({ uno: 1 })
  }
}

test('suma, agrupa y filtra todas las páginas; y si no las vio todas lo dice', async () => {
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'jefa', nombre: 'jefa', clave: crypto.randomBytes(9).toString('hex'), rol: 'admin' })
  const jefa = db.prepare('SELECT * FROM usuarios').get()
  const pedidas = []
  const con = crearConectores({ db, ajustes: crearAjustes(db, null), fetchImpl: api(pedidas) })
  con.guardar({ ...PUNTO_VENTA, credencial: LLAVE })
  const sumar = (x, o) => con.sumar(jefa, { conector: 'punto de venta', ...x }, o)
  const r = await sumar({ ruta: '/sale?limit=200&contar=1', sumar: 'total, productos.precio', agrupar: 'sucursal.nombre' })
  assert.match(r, /^Completo: 450 registros/)
  assert.match(r, /SUMA: total = 247,612\.5 · productos\.precio = 2,250/)
  assert.match(r, /- Aguascalientes: 300 registros[\s\S]*- Tepic: 150 registros/)
  assert.match(r, /Campos de cada registro: _id, total, sucursal\.nombre, productos\.precio, cliente\.telefono/)
  assert.deepEqual(pedidas.map((x) => x[1]), ['', '&after=200', '&after=400'].map((x) => `/api/lectura/sale?limit=200&contar=1${x}`))
  assert.match(await sumar({ ruta: 'sale', filtro: '{"sucursal":"aguascalíentes"}' }), /Con el filtro .*: 300/)
  assert.match(await sumar({ ruta: 'corta', sumar: 'total' }), /^INCOMPLETO: solo revisé 50 de 450/)
  assert.match(await sumar({ ruta: 'sale' }, { maxPaginas: 1 }), /^INCOMPLETO/)
  assert.match(await sumar({ ruta: 'caida' }), /^INCOMPLETO: solo revisé 5 /)
  assert.match(await sumar({ ruta: 'necia' }), /^Completo: 2 /, 'una página que se repite no lo deja dando vueltas')
  await assert.rejects(sumar({ ruta: 'otra' }), /no regresa una lista/)
  await assert.rejects(sumar({ ruta: 'sale', filtro: 'sucursal=x' }), /JSON/)
  await assert.rejects(sumar({ ruta: 'sale', conector: 'nada' }), /No tienes la app/)
  assert.ok(pedidas.every((x) => x[0] === 'GET'))
})

test('la llave la pega un administrador, se prueba antes de guardarse y nunca regresa', async (t) => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'pv154-'))
  const db = abrirBase(':memory:')
  const claves = {}
  for (const [usuario, rol] of [['jefa', 'admin'], ['mayra', 'miembro']]) crearUsuario(db, { usuario, nombre: usuario, clave: (claves[usuario] = crypto.randomBytes(9).toString('hex')), rol })
  const pedidas = []
  const falso = { nombre: 'x', modelo: 'x', chat: async () => ({ texto: '', llamadas: [], uso: {} }) }
  const { servidor, conectores } = armar({ puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }, { db, cabeza: falso, obrero: falso, fetch: api(pedidas) })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  t.after(() => servidor.close())
  const base = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (usuario) => (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'x-mesa': '1' }, body: JSON.stringify({ usuario, clave: claves[usuario] }) })).headers.get('set-cookie').split(';')[0]
  const pedir = async (cookie, metodo, cuerpo) => {
    const r = await fetch(`${base}/api/admin/punto-venta`, { method: metodo, headers: { cookie, 'x-mesa': '1' }, body: cuerpo && JSON.stringify(cuerpo) })
    return [r.status, await r.text()]
  }
  const [jefa, mayra] = [await entrar('jefa'), await entrar('mayra')]
  assert.equal((await pedir(mayra, 'POST', { llave: LLAVE }))[0], 403)
  assert.equal((await pedir(mayra, 'GET'))[0], 403)
  const mala = await pedir(jefa, 'POST', { llave: 'x'.repeat(30) })
  assert.deepEqual([mala[0], /no aceptó esa llave/.test(mala[1])], [400, true])
  assert.equal(conectores.listar().length, 0, 'una llave mala no se guarda')
  const buena = await pedir(jefa, 'POST', { llave: ` ${LLAVE} ` })
  assert.equal(buena[0], 200)
  const c = conectores.listar()[0]
  assert.deepEqual([c.base_url, c.escritura], [PUNTO_VENTA.base_url, false])
  // Se da por puesto, y cambiar la llave no lo quita ni lo duplica.
  const u = db.prepare("SELECT * FROM usuarios WHERE usuario = 'mayra'").get()
  assert.equal(conectores.de(u).length, 0)
  const puesto = Number(db.prepare("INSERT INTO puestos (nombre) VALUES ('Ventas')").run().lastInsertRowid)
  db.prepare('INSERT INTO puesto_miembros (puesto_id, usuario_id) VALUES (?, ?)').run(puesto, u.id)
  db.prepare('INSERT INTO puesto_conectores (puesto_id, conector_id) VALUES (?, ?)').run(puesto, c.id)
  await pedir(jefa, 'POST', { llave: LLAVE })
  assert.equal(conectores.listar().length, 1)
  assert.match(await conectores.sumar(u, { conector: 'Punto de venta', ruta: '/sale' }), /Completo: 450/)
  await assert.rejects(conectores.consultar(u, { conector: 'Punto de venta', metodo: 'POST', ruta: '/liquidacion', cuerpo: {} }), /solo lectura/)
  for (const x of [buena[1], (await pedir(jefa, 'GET'))[1], JSON.stringify(db.prepare('SELECT * FROM conectores').all()), JSON.stringify(db.prepare('SELECT * FROM bitacora').all())]) assert.ok(!x.includes(LLAVE))
})

test('a una persona sin puesto se le puede dar solo el punto de venta (1.54.1)', async () => {
  const db = abrirBase(':memory:')
  const { crearPuntoVenta } = await import('../src/punto-venta.js')
  const { crearConectores } = await import('../src/conectores.js')
  const conectores = crearConectores({ db, ajustes: { cifrarTexto: (x) => x, descifrarTexto: (x) => x }, fetchImpl: async () => new Response('{}') })
  const pv = crearPuntoVenta({ db, conectores })
  const id = Number(crearUsuario(db, { usuario: 'mayra', nombre: 'Mayra', clave: crypto.randomBytes(9).toString('hex'), rol: 'miembro' })?.id ?? db.prepare("SELECT id FROM usuarios WHERE usuario = 'mayra'").get().id)
  const u = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id)
  assert.throws(() => pv.darA(id, true), /Primero conecta/)
  await pv.conectar('l'.repeat(30))
  assert.deepEqual([pv.personas()[0].por, conectores.de(u).length], ['', 0])
  pv.darA(id, true)
  assert.deepEqual([pv.personas()[0].por, conectores.de(u).length], ['persona', 1])
  pv.darA(id, false)
  assert.equal(conectores.de(u).length, 0)
  pv.darA(id, true)
  db.prepare('DELETE FROM usuarios WHERE id = ?').run(id)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM usuario_conectores').get().n, 0, 'los id se reutilizan: no se hereda')
})
