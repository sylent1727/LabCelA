// 1.44: video en grande en las llamadas, el permiso para mandar sale con botón y cambiar el rol de una persona.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { crearUsuario } from '../src/auth.js'
import { abrirBase } from '../src/db.js'
import { armar } from '../src/iniciar.js'
import { crearOrquestador, loEscrito, pidePermisoPorEscrito } from '../src/orquestador.js'
import { crearEleccion, tiraAbajo } from '../public/video-grande.js'

const yo = (pantalla = false) => ({ id: 'yo', propio: true, pantalla })
const de = (id, pantalla = false) => ({ id, propio: false, pantalla })

test('la pantalla que comparte otro sale en grande sola y se quita al terminar; la propia no', () => {
  const e = crearEleccion()
  assert.equal(e.actualizar([yo(), de('julio')]), null)
  assert.equal(e.actualizar([yo(), de('julio', true)]), 'julio')
  assert.equal(e.actualizar([yo(), de('julio')]), null, 'al dejar de compartir, todos iguales')
  assert.equal(e.actualizar([yo(true), de('julio')]), null, 'la mía no: se vería a sí misma')
  // Ya estaba compartiendo cuando entré.
  assert.equal(crearEleccion().actualizar([yo(), de('eva'), de('julio', true)]), 'julio')
})

test('lo que elige la persona se respeta hasta que alguien más comparta', () => {
  const e = crearEleccion()
  e.actualizar([yo(), de('eva'), de('julio', true)])
  e.elegir(null)
  assert.equal(e.actualizar([yo(), de('eva'), de('julio', true)]), null, 'prefirió verlos iguales')
  e.elegir('eva')
  assert.equal(e.actualizar([yo(), de('eva'), de('julio')]), 'eva', 'que Julio deje de compartir no la quita')
  assert.equal(e.actualizar([yo(), de('eva'), de('julio', true)]), 'julio')
  assert.equal(e.actualizar([yo(), de('eva', true), de('julio', true)]), 'eva', 'la última que se comparte')
  assert.equal(e.actualizar([yo(), de('julio', true)]), 'julio', 'si sale de la llamada, queda la otra pantalla')
  assert.equal(e.actualizar([yo()]), null)
  // Un clic en quien está compartiendo: al terminar de compartir se quita igual.
  e.actualizar([yo(), de('eva'), de('julio', true)])
  e.elegir('julio')
  assert.equal(e.actualizar([yo(), de('eva'), de('julio')]), null)
})

test('la tira va abajo, o a un lado si la ventana es muy ancha; la app y los invitados usan lo mismo', () => {
  assert.equal(tiraAbajo(1235, 975), true)
  assert.equal(tiraAbajo(390, 640), true)
  assert.equal(tiraAbajo(1900, 700), false)
  const leer = (f) => fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8')
  for (const [js, html] of [['llamadas.js', 'index.html'], ['unirse.js', 'unirse.html']]) {
    assert.match(leer(js), /crearVideoGrande\(/)
    assert.match(leer(js), /contentHint = 'detail'/)
    assert.match(leer(html), /href="\/video-grande\.css"/)
  }
})

test('el permiso para mandar se pide con el botón, no por escrito, y muestra qué se manda', async (t) => {
  // Lo que pasó: «¿Me autorizas a enviarlo?» en el chat y ningún botón.
  const pregunta = 'Te propongo este correo de prueba:\nAsunto: Prueba\n¿Me autorizas a enviarlo?'
  assert.ok(pidePermisoPorEscrito(pregunta, 'Puedes mandar un correo a ana@example.com de prueba'))
  assert.ok(pidePermisoPorEscrito('Listo el texto. ¿Lo envío?', 'sí, mándalo'))
  assert.ok(!pidePermisoPorEscrito('Aquí está. ¿Quieres que lo envíe?', 'hazme el borrador de un correo para Ana'), 'solo pidió el borrador')
  assert.ok(!pidePermisoPorEscrito('Aquí está. ¿Quieres que lo envíe?', 'manda un correo a Ana pero primero enséñame'))
  assert.ok(!pidePermisoPorEscrito('¿A qué correo lo mando y con qué texto?', 'manda un correo'), 'le falta un dato: sí puede preguntar')
  assert.ok(!pidePermisoPorEscrito('Ya quedó enviado.', 'manda un correo a ana@example.com'))

  const db = abrirBase(':memory:')
  const id = crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin', pc: true })
  db.prepare('UPDATE usuarios SET puede_navegador = 1, pc_automatico = 1 WHERE id = ?').run(id)
  const usuario = { ...db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id), puede_pc: true, puede_navegador: true }
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-144-'))
  t.after(() => fs.rmSync(carpeta, { recursive: true, force: true }))
  const uso = { entrada: 0, salida: 0, cache_lectura: 0, cache_escritura: 0 }
  for (const triaje of [{ ruta: 'directa', grupos: [], skills: [], respuesta: pregunta }, { ruta: 'herramientas', grupos: ['navegador'], skills: [] }]) {
    const clics = []
    const pasos = [
      ...(triaje.ruta === 'directa' ? [] : [{ texto: pregunta }]),
      { llamadas: [{ id: 'a', nombre: 'navegador_escribir', args: { ref: 'e2', texto: 'Hola, Ana. Es una prueba.' } }] },
      { llamadas: [{ id: 'b', nombre: 'navegador_clic', args: { ref: 'e3' } }] },
      { texto: 'No se mandó: no lo permitiste.' },
    ]
    const obrero = { nombre: 'x', modelo: 'x', chat: async (p) => ({ texto: '', llamadas: [], uso, modelo: 'x', ...(p.system.startsWith('Clasifica') ? { texto: JSON.stringify(triaje) } : pasos.shift()) }) }
    const orq = crearOrquestador({
      db, cabeza: obrero, obrero, obtenerSkills: () => new Map(), carpetasSkills: [], puente: null, espacioDe: () => carpeta, config: { ahorro: true },
      navegador: { nombreDe: async () => 'Enviar', escribir: async () => 'ok', clic: async () => clics.push(1) },
    })
    const conv = Number(db.prepare('INSERT INTO conversaciones (usuario_id) VALUES (?)').run(id).lastInsertRowid)
    const pedidos = []
    const r = await orq.preguntar({ usuario, conversacionId: conv, texto: 'Puedes mandar un correo a ana@example.com de prueba', pedirAprobacion: async (d, meta) => { pedidos.push([d, meta.contenido]); return false } })
    assert.deepEqual(pedidos, [['Clic en «Enviar» del navegador', 'Hola, Ana. Es una prueba.']], triaje.ruta)
    assert.equal(clics.length, 0, 'sin su sí no se manda')
    assert.equal(r.texto, 'No se mandó: no lo permitiste.')
  }
  assert.equal(loEscrito({ nombre: 'pc_abrir', args: { objetivo: 'https://mail.google.com/mail/?view=cm&fs=1&to=ana%40example.com&bcc=eva%40example.com&su=Prueba&body=Hola' } }), 'Para: ana@example.com\nCopia oculta: eva@example.com\nAsunto: Prueba\nHola')
  assert.equal(loEscrito({ nombre: 'pc_abrir', args: { objetivo: 'Excel' } }), '')
})

test('un admin cambia el rol de otros, nunca el suyo ni el de un dev', async (t) => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-144r-'))
  const db = abrirBase(':memory:')
  const alta = (usuario, rol) => crearUsuario(db, { usuario, nombre: usuario, clave: `clave-${usuario}-12`, rol })
  const [ana, luis, dev] = [alta('ana', 'admin'), alta('luis', 'admin'), alta('dora', 'dev')]
  const falso = { nombre: 'x', modelo: 'x', chat: async () => ({ texto: '{}', llamadas: [], uso: {} }) }
  const { servidor } = armar({ puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }, { db, cabeza: falso, obrero: falso, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  t.after(() => { servidor.closeAllConnections(); servidor.close(); fs.rmSync(datos, { recursive: true, force: true }) })
  const pedir = async (metodo, ruta, cookie, cuerpo) => {
    const r = await fetch(`http://127.0.0.1:${servidor.address().port}${ruta}`, { method: metodo, headers: { 'x-mesa': '1', ...(cookie ? { cookie } : {}) }, body: cuerpo && JSON.stringify(cuerpo) })
    await r.text()
    return r
  }
  const entrar = async (u) => (await pedir('POST', '/api/login', null, { usuario: u, clave: `clave-${u}-12` })).headers.get('set-cookie').split(';')[0]
  const [cAna, cLuis] = [await entrar('ana'), await entrar('luis')]
  const rol = (id) => db.prepare('SELECT rol FROM usuarios WHERE id = ?').get(id).rol
  assert.equal((await pedir('PATCH', `/api/admin/usuarios/${luis}`, cAna, { rol: 'miembro' })).status, 200)
  assert.equal(rol(luis), 'miembro')
  assert.equal((await pedir('GET', '/api/admin/usuarios', cLuis)).status, 403, 'deja de ser admin al momento')
  assert.equal((await pedir('PATCH', `/api/admin/usuarios/${ana}`, cAna, { rol: 'miembro' })).status, 400)
  assert.equal((await pedir('PATCH', `/api/admin/usuarios/${dev}`, cAna, { rol: 'miembro' })).status, 403)
  assert.deepEqual([rol(ana), rol(dev)], ['admin', 'dev'])
})
