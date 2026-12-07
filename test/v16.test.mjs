// v1.6: respuestas guardadas (la respuesta oficial a lo que siempre preguntan; se contesta sin IA).
// Modelos falsos: no gasta.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearOrquestador, fechaHora } from '../src/orquestador.js'
import { proveedorFalso } from '../src/llm.js'
import { crearPuente } from '../src/puente.js'
import { armar } from '../src/iniciar.js'
import { crearAjustes } from '../src/ajustes.js'
import { claves, puntaje, buscarGuardadas, guardarRespuesta, listarGuardadas, borrarRespuesta } from '../src/respuestas.js'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-'))

const HORARIO = {
  pregunta: '¿Cuál es el horario de la sucursal Centro?',
  variantes: 'a qué hora abren en Centro\na qué hora cierran Centro',
  respuesta: 'Centro abre de lunes a sábado de 10 a 20 h y domingo de 11 a 17 h.',
}
const GARANTIA = {
  pregunta: '¿Cuánto dura la garantía de una pantalla?',
  respuesta: 'Las pantallas tienen 90 días de garantía; no cubre golpes ni humedad.',
}

function base() {
  const db = abrirBase(':memory:')
  const id = crearUsuario(db, { usuario: 'luis', nombre: 'Luis', clave: 'clave-luis-123', tope: 5 })
  const otroId = crearUsuario(db, { usuario: 'sara', nombre: 'Sara', clave: 'clave-sara-123', tope: 5 })
  const u = (i) => ({ ...db.prepare('SELECT * FROM usuarios WHERE id = ?').get(i) })
  return { db, luis: u(id), sara: u(otroId) }
}

test('comparar: sin acentos, sin relleno y con plurales; las preguntas distintas no se confunden', () => {
  assert.deepEqual([...claves('¿Cuánto dura la garantía de las pantallas?')].sort(), ['dura', 'garantia', 'pantalla'])
  assert.equal(puntaje('horario sucursal centro', '¿Cuál es el HORARIO de la Sucursal Centro?'), 1)
  assert.ok(puntaje('garantía de pantalla', '¿cuánto cuesta una pantalla?') < 0.8)
  assert.equal(puntaje('', 'algo'), 0)
})

test('buscar: contesta sola si es la misma pregunta (o una de sus formas); si se parece, va de contexto', () => {
  const { db, luis } = base()
  guardarRespuesta(db, HORARIO)
  guardarRespuesta(db, GARANTIA)

  const a = buscarGuardadas(db, luis, 'oye, ¿cuál es el horario de la sucursal centro?')
  assert.equal(a.directa?.pregunta, HORARIO.pregunta)

  const b = buscarGuardadas(db, luis, 'A que hora abren en centro')
  assert.equal(b.directa?.pregunta, HORARIO.pregunta, 'por una de sus otras formas')

  const c = buscarGuardadas(db, luis, '¿la garantía de pantalla cubre si se moja el equipo nuevo?')
  assert.equal(c.directa, null, 'se parece pero pide algo más')
  assert.equal(c.parecidas[0]?.pregunta, GARANTIA.pregunta)

  const d = buscarGuardadas(db, luis, '¿tienen fundas para iPhone 15?')
  assert.deepEqual(d, { directa: null, parecidas: [] })

  // Una pregunta muy larga no se contesta sola aunque contenga las palabras.
  const larga = 'horario sucursal centro ' + 'y además necesito que me expliques con detalle varias cosas del inventario '.repeat(4)
  assert.equal(buscarGuardadas(db, luis, larga).directa, null)
})

test('buscar: respeta puestos e inactivas', () => {
  const { db, luis, sara } = base()
  const puesto = Number(db.prepare("INSERT INTO puestos (nombre) VALUES ('Técnicos')").run().lastInsertRowid)
  db.prepare('INSERT INTO puesto_miembros (puesto_id, usuario_id) VALUES (?, ?)').run(puesto, luis.id)
  const id = guardarRespuesta(db, { ...GARANTIA, puesto_id: puesto })
  const q = '¿cuánto dura la garantía de una pantalla?'
  assert.ok(buscarGuardadas(db, luis, q).directa, 'Luis es del puesto')
  assert.equal(buscarGuardadas(db, sara, q).directa, null, 'Sara no')
  assert.ok(buscarGuardadas(db, null, q).directa, 'al probar (admin) se ven todas')
  guardarRespuesta(db, { ...GARANTIA, id, puesto_id: puesto, activa: false })
  assert.equal(buscarGuardadas(db, luis, q).directa, null, 'inactiva no contesta')
})

test('guardar: valida, edita, lista y borra', () => {
  const { db } = base()
  assert.throws(() => guardarRespuesta(db, { pregunta: 'x', respuesta: 'y' }), /3 y 300/)
  assert.throws(() => guardarRespuesta(db, { pregunta: '¿qué es eso?', respuesta: 'y' }), /palabra clave/)
  assert.throws(() => guardarRespuesta(db, { pregunta: 'horario centro', respuesta: '' }), /respuesta/)
  assert.throws(() => guardarRespuesta(db, { ...HORARIO, puesto_id: 999 }), /puesto no existe/)
  const id = guardarRespuesta(db, { ...HORARIO, variantes: '  a qué hora abren  \n\n\nhorario centro  ' })
  assert.equal(listarGuardadas(db)[0].variantes, 'a qué hora abren\nhorario centro')
  guardarRespuesta(db, { ...HORARIO, id, respuesta: 'Nuevo horario: 9 a 21 h.' })
  assert.equal(listarGuardadas(db)[0].respuesta, 'Nuevo horario: 9 a 21 h.')
  borrarRespuesta(db, id)
  assert.equal(listarGuardadas(db).length, 0)
  assert.throws(() => borrarRespuesta(db, id), /No existe/)
})

function orquestador(db, { guardadas = true } = {}) {
  const obrero = proveedorFalso('obrero', async (p) =>
    p.system.startsWith('Clasifica') ? { texto: '{"ruta":"directa","grupos":[],"skills":[]}' } : { texto: 'contestó la IA' },
  )
  const cabeza = proveedorFalso('cabeza', async () => ({ texto: '{"respuesta":"contestó Claude","tareas":[],"revisar":false}' }))
  const orq = crearOrquestador({
    db,
    cabeza,
    obrero,
    obtenerSkills: () => new Map(),
    carpetasSkills: [],
    navegador: null,
    puente: crearPuente(),
    espacioDe: () => tmp(),
    config: { guardadas },
  })
  return { orq, obrero, cabeza }
}

test('apagadas (así vienen): aunque haya guardadas, contesta la IA y no se le pasan', async () => {
  const { db, luis } = base()
  guardarRespuesta(db, HORARIO)
  const { orq, obrero } = orquestador(db, { guardadas: false })
  const conv = Number(db.prepare('INSERT INTO conversaciones (usuario_id) VALUES (?)').run(luis.id).lastInsertRowid)
  const r = await orq.preguntar({ usuario: luis, conversacionId: conv, texto: '¿Cuál es el horario de la sucursal Centro?' })
  assert.equal(r.texto, 'contestó la IA')
  assert.doesNotMatch(obrero.llamadas.at(-1).mensajes[0].texto, /OFICIALES/)
  assert.equal(db.prepare('SELECT usos FROM respuestas_guardadas').get().usos, 0)

  const ajustes = crearAjustes(abrirBase(':memory:'), null)
  assert.equal(ajustes.general().respuestas_guardadas, false, 'apagadas por defecto')
  assert.equal(ajustes.guardarGeneral({ respuestas_guardadas: true }).respuestas_guardadas, true)
})

test('chat: la guardada contesta sin modelo, cuenta el uso, y «no es lo que buscaba» pregunta a la IA', async () => {
  const { db, luis } = base()
  const id = guardarRespuesta(db, HORARIO)
  const { orq, obrero, cabeza } = orquestador(db)
  const conv = Number(db.prepare('INSERT INTO conversaciones (usuario_id) VALUES (?)').run(luis.id).lastInsertRowid)

  const eventos = []
  const r = await orq.preguntar({ usuario: luis, conversacionId: conv, texto: '¿Cuál es el horario de la sucursal Centro?', emitir: (e) => eventos.push(e) })
  assert.equal(r.texto, HORARIO.respuesta)
  assert.equal(r.ruta, 'guardada')
  assert.equal(r.gasto, 0)
  assert.equal(obrero.llamadas.length + cabeza.llamadas.length, 0)
  assert.equal(eventos.find((e) => e.tipo === 'respuesta').guardada.id, id)
  assert.equal(db.prepare('SELECT usos FROM respuestas_guardadas WHERE id = ?').get(id).usos, 1)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM consumo').get().n, 0, 'no gasta')

  const otra = await orq.preguntar({ usuario: luis, conversacionId: conv, texto: '¿Cuál es el horario de la sucursal Centro?', sinGuardadas: true })
  assert.equal(otra.texto, 'contestó la IA')

  // Con «A fondo» tampoco se usa la guardada.
  const fondo = await orq.preguntar({ usuario: luis, conversacionId: conv, texto: '¿Cuál es el horario de la sucursal Centro?', fondo: true })
  assert.equal(fondo.texto, 'contestó Claude')
})

test('chat: si solo se parece, la IA la recibe como respuesta oficial', async () => {
  const { db, luis } = base()
  guardarRespuesta(db, GARANTIA)
  const { orq, obrero } = orquestador(db)
  const conv = Number(db.prepare('INSERT INTO conversaciones (usuario_id) VALUES (?)').run(luis.id).lastInsertRowid)
  const r = await orq.preguntar({ usuario: luis, conversacionId: conv, texto: '¿la garantía de pantalla cubre si se moja el equipo nuevo?' })
  assert.equal(r.texto, 'contestó la IA')
  const entrada = obrero.llamadas[0].mensajes[0].texto
  assert.match(entrada, /Respuestas OFICIALES guardadas/)
  assert.match(entrada, /90 días de garantía/)
})

test('fecha: la IA sabe qué día y hora es (para horarios), en el mensaje y no en el system', async () => {
  assert.equal(fechaHora(new Date(2026, 11, 6, 20, 5)), 'FECHA: hoy es domingo, 6 de diciembre de 2026 (2026-12-06), son las 20:05.')
  const { db, luis } = base()
  const { orq, obrero } = orquestador(db, { guardadas: false })
  const conv = Number(db.prepare('INSERT INTO conversaciones (usuario_id) VALUES (?)').run(luis.id).lastInsertRowid)
  await orq.preguntar({ usuario: luis, conversacionId: conv, texto: '¿quién abre Centro mañana?' })
  const hoy = new Date()
  const iso = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`
  for (const l of obrero.llamadas) {
    assert.match(l.mensajes[0].texto, new RegExp(`FECHA: hoy es .*\\(${iso}\\)`))
    assert.doesNotMatch(l.system, /FECHA/, 'el system no cambia (caché)')
  }
})

test('API: solo administradores; guardar, probar y borrar', async () => {
  const db = abrirBase(':memory:')
  const obrero = proveedorFalso('obrero', async (p) => (p.system.startsWith('Clasifica') ? { texto: '{"ruta":"directa"}' } : { texto: 'IA' }))
  const config = { puerto: 0, host: '127.0.0.1', datos: tmp(), navegador: {}, precios: {}, instrucciones: '', guardadas: true }
  const r = armar(config, { db, navegador: {}, whatsapp: null, obrero, cabeza: obrero })
  await new Promise((ok) => r.servidor.listen(0, '127.0.0.1', ok))
  const url = `http://127.0.0.1:${r.servidor.address().port}`
  const pedir = (metodo, ruta, cuerpo, cookie) =>
    fetch(url + ruta, {
      method: metodo,
      headers: { 'content-type': 'application/json', 'x-mesa': '1', ...(cookie ? { cookie } : {}) },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    })
  const entrar = async (usuario, clave) => (await pedir('POST', '/api/login', { usuario, clave })).headers.get('set-cookie').split(';')[0]
  try {
    await pedir('POST', '/api/instalacion', { codigo: r.instalacion.codigo, usuario: 'dev', nombre: 'Dev', clave: 'clave-dev-123' })
    const cDev = await entrar('dev', 'clave-dev-123')
    await pedir('POST', '/api/admin/usuarios', { usuario: 'luis', nombre: 'Luis', clave: 'clave-luis-123', rol: 'miembro' }, cDev)
    const cLuis = await entrar('luis', 'clave-luis-123')

    assert.equal((await pedir('POST', '/api/admin/respuestas', HORARIO, cLuis)).status, 403, 'un miembro no puede')
    assert.equal((await pedir('POST', '/api/admin/respuestas', { pregunta: 'x', respuesta: '' }, cDev)).status, 400)
    const { id } = await (await pedir('POST', '/api/admin/respuestas', HORARIO, cDev)).json()
    const lista = await (await pedir('GET', '/api/admin/respuestas', null, cDev)).json()
    assert.equal(lista.respuestas[0].pregunta, HORARIO.pregunta)

    const prueba = await (await pedir('POST', '/api/admin/respuestas/probar', { texto: 'a qué hora abren en centro' }, cDev)).json()
    assert.equal(prueba.directa.id, id)

    // En el chat de Luis contesta la guardada, y con sin_guardadas contesta la IA.
    const conv = await (await pedir('POST', '/api/conversaciones', {}, cLuis)).json()
    const sse = await (await pedir('POST', `/api/conversaciones/${conv.id}/preguntar`, { texto: 'a qué hora abren en Centro' }, cLuis)).text()
    assert.match(sse, /"ruta":"guardada"/)
    assert.match(sse, /10 a 20 h/)
    const sse2 = await (await pedir('POST', `/api/conversaciones/${conv.id}/preguntar`, { texto: 'a qué hora abren en Centro', sin_guardadas: true }, cLuis)).text()
    assert.doesNotMatch(sse2, /"ruta":"guardada"/)

    assert.equal((await pedir('DELETE', `/api/admin/respuestas/${id}`, null, cDev)).status, 200)
    assert.equal((await pedir('DELETE', `/api/admin/respuestas/${id}`, null, cDev)).status, 404)
    const bita = db.prepare("SELECT accion FROM bitacora WHERE accion LIKE 'respuesta_%' ORDER BY id").all().map((b) => b.accion)
    assert.deepEqual(bita, ['respuesta_guardada', 'respuesta_borrada'])
  } finally {
    r.servidor.close()
  }
})
