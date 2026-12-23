// v1.5: modo ahorro (respuestas cortas, una llamada para lo simple, saludos sin IA, Claude solo con «A fondo»).
// Modelos falsos: no gasta.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearOrquestador, respuestaTrivial } from '../src/orquestador.js'
import { proveedorFalso } from '../src/llm.js'
import { crearPuente } from '../src/puente.js'
import { crearAjustes } from '../src/ajustes.js'
import { armar } from '../src/iniciar.js'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-'))

function preparar({ ahorro = true, triaje, obrero, cabeza } = {}) {
  const db = abrirBase(':memory:')
  const id = crearUsuario(db, { usuario: 'luis', nombre: 'Luis Pérez', clave: 'clave-luis-123', tope: 5 })
  const usuario = { ...db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id) }
  const obreroF = proveedorFalso('obrero', async (p, n) => {
    if (p.system.startsWith('Clasifica')) return { texto: JSON.stringify(triaje) }
    return obrero ? obrero(p, n) : { texto: 'respuesta del obrero' }
  })
  const cabezaF = proveedorFalso('cabeza', cabeza || (() => ({ texto: '{"respuesta":"respuesta de Claude","tareas":[],"revisar":false}' })))
  const orq = crearOrquestador({
    db,
    cabeza: cabezaF,
    obrero: obreroF,
    obtenerSkills: () => new Map(),
    carpetasSkills: [],
    navegador: null,
    puente: crearPuente(),
    espacioDe: () => tmp(),
    config: { ahorro },
  })
  const conv = () => Number(db.prepare('INSERT INTO conversaciones (usuario_id) VALUES (?)').run(usuario.id).lastInsertRowid)
  return { db, usuario, orq, obreroF, cabezaF, conv }
}

test('respuestas sin IA: solo saludos, gracias y «ok»; lo demás va al modelo', () => {
  assert.equal(respuestaTrivial('Hola!', 'Luis Pérez'), '¡Hola, Luis! ¿En qué te ayudo?')
  assert.equal(respuestaTrivial('buenos días'), '¡Hola! ¿En qué te ayudo?')
  assert.match(respuestaTrivial('¡Muchas gracias!'), /De nada/)
  assert.equal(respuestaTrivial('ok'), 'De acuerdo.')
  assert.equal(respuestaTrivial('👍'), 'De acuerdo.')
  assert.equal(respuestaTrivial('hola, ¿cuánto cuesta la pantalla del A54?'), null)
  assert.equal(respuestaTrivial('gracias, ahora mándale el resumen a Ana'), null)
  assert.equal(respuestaTrivial(''), null)
})

test('ahorro: un saludo no llama a ningún modelo, no gasta y queda en la plática', async () => {
  const { db, usuario, orq, obreroF, cabezaF, conv } = preparar({ triaje: { ruta: 'directa' } })
  const c = conv()
  const eventos = []
  const r = await orq.preguntar({ usuario, conversacionId: c, texto: 'Hola', emitir: (e) => eventos.push(e) })
  assert.equal(r.texto, '¡Hola, Luis! ¿En qué te ayudo?')
  assert.equal(r.gasto, 0)
  assert.equal(r.ruta, 'sin_modelo')
  assert.equal(obreroF.llamadas.length + cabezaF.llamadas.length, 0)
  assert.deepEqual(db.prepare('SELECT rol FROM mensajes WHERE conversacion_id = ? ORDER BY id').all(c).map((m) => m.rol), ['user', 'assistant'])
  assert.ok(eventos.some((e) => e.tipo === 'uso' && e.usd === 0))

  // Sin modo ahorro, el saludo sí va al modelo (como antes).
  const sin = preparar({ ahorro: false, triaje: { ruta: 'directa' } })
  await sin.orq.preguntar({ usuario: sin.usuario, conversacionId: sin.conv(), texto: 'Hola' })
  assert.equal(sin.obreroF.llamadas.length, 2)
})

test('ahorro: lo simple se contesta en UNA llamada (el triaje contesta) y pide respuesta corta', async () => {
  const { usuario, orq, obreroF, cabezaF, conv } = preparar({
    triaje: { ruta: 'directa', grupos: [], skills: [], respuesta: 'El A54 cuesta $1,850 de pantalla.' },
  })
  const r = await orq.preguntar({ usuario, conversacionId: conv(), texto: '¿cuánto cuesta la pantalla del A54?' })
  assert.equal(r.texto, 'El A54 cuesta $1,850 de pantalla.')
  assert.equal(obreroF.llamadas.length, 1, 'una sola llamada')
  assert.equal(cabezaF.llamadas.length, 0)
  const [t] = obreroF.llamadas
  assert.match(t.system, /si es directa, contéstala/)
  assert.match(t.mensajes[0].texto, /Contesta corto/)
  assert.ok(t.maxTokens >= 500, 'deja espacio para la respuesta')

  // Si el modelo no trae «respuesta», se pide como antes (no se queda sin contestar).
  const b = preparar({ triaje: { ruta: 'directa', grupos: [], skills: [] }, obrero: () => ({ texto: 'contestó el obrero' }) })
  const r2 = await b.orq.preguntar({ usuario: b.usuario, conversacionId: b.conv(), texto: '¿qué horario tiene la sucursal centro?' })
  assert.equal(r2.texto, 'contestó el obrero')
  assert.equal(b.obreroF.llamadas.length, 2)
})

test('ahorro: sin «A fondo» no se llama a Claude y el obrero tiene menos pasos', async () => {
  const eventos = []
  const { usuario, orq, obreroF, cabezaF, conv } = preparar({
    triaje: { ruta: 'cabeza', grupos: ['archivos'], skills: [], respuesta: '' },
    // Un obrero que nunca termina: siempre pide otra herramienta.
    obrero: (p) => (p.herramientas?.length && !p.sinHerramientas ? { llamadas: [{ id: `x${p.mensajes.length}`, nombre: 'archivo_listar', args: {} }] } : { texto: 'entrego lo que tengo' }),
  })
  const r = await orq.preguntar({ usuario, conversacionId: conv(), texto: 'revisa todos los archivos y decide cuál mandar', emitir: (e) => eventos.push(e) })
  assert.equal(cabezaF.llamadas.length, 0, 'Claude no se usa sin «A fondo»')
  assert.equal(r.ruta, 'herramientas')
  assert.equal(obreroF.llamadas.filter((l) => l.herramientas?.length && !l.sinHerramientas).length, 6, 'máximo 6 pasos en ahorro')
  assert.equal(r.texto, 'entrego lo que tengo')
  assert.ok(eventos.some((e) => e.tipo === 'estado' && /A fondo/.test(e.texto)))
})

test('«A fondo»: salta el triaje y decide Claude con contexto completo', async () => {
  const { db, usuario, orq, obreroF, cabezaF, conv } = preparar({ triaje: { ruta: 'directa', respuesta: 'no debería' } })
  const c = conv()
  for (let i = 1; i <= 10; i++) db.prepare('INSERT INTO mensajes (conversacion_id, rol, texto) VALUES (?, ?, ?)').run(c, i % 2 ? 'user' : 'assistant', `mensaje-${i}`)
  const r = await orq.preguntar({ usuario, conversacionId: c, texto: 'hola', fondo: true })
  assert.equal(r.texto, 'respuesta de Claude', '«hola» con «A fondo» sí va a la IA')
  // (la otra llamada al obrero es el resumen del historial largo, que corre aparte)
  assert.equal(obreroF.llamadas.filter((l) => l.system.startsWith('Clasifica')).length, 0, 'sin triaje')
  assert.equal(cabezaF.llamadas.length, 1)
  const entrada = cabezaF.llamadas[0].mensajes[0].texto
  assert.match(entrada, /mensaje-5/, '6 mensajes recientes')
  assert.doesNotMatch(entrada, /Contesta corto/)
})

test('ahorro: menos historial (4 mensajes) y menos texto de adjuntos', async () => {
  const { db, usuario, orq, obreroF, conv } = preparar({ triaje: { ruta: 'directa', respuesta: 'ok' } })
  const c = conv()
  for (let i = 1; i <= 10; i++) db.prepare('INSERT INTO mensajes (conversacion_id, rol, texto) VALUES (?, ?, ?)').run(c, i % 2 ? 'user' : 'assistant', `mensaje-${i}`)
  const adjunto = { id: 1, nombre: 'lista.txt', tipo: 'texto', ruta: 'adjuntos/lista', texto: 'x'.repeat(20000) }
  await orq.preguntar({ usuario, conversacionId: c, texto: 'resume la lista', adjuntos: [adjunto] })
  const entrada = obreroF.llamadas[0].mensajes[0].texto
  assert.match(entrada, /mensaje-7/)
  assert.doesNotMatch(entrada, /mensaje-6\b/)
  const xs = entrada.match(/x+/g).reduce((m, s) => Math.max(m, s.length), 0)
  assert.equal(xs, 8000, 'adjuntos recortados a 8,000 caracteres')
})

test('ajuste «ahorro»: encendido por defecto, se apaga en Modo dev y llega a la pantalla', async () => {
  const ajustes = crearAjustes(abrirBase(':memory:'), null)
  assert.equal(ajustes.general().ahorro, true)
  assert.equal(ajustes.guardarGeneral({ ahorro: false }).ahorro, false)
  assert.equal(ajustes.guardarGeneral({ modo: 'auto' }).ahorro, false, 'guardar otra cosa no lo prende')
  assert.equal(ajustes.guardarGeneral({ ahorro: true }).ahorro, true)

  // Por la API: /api/yo dice si hay ahorro y «fondo» llega al orquestador.
  const db = abrirBase(':memory:')
  const obrero = proveedorFalso('obrero', async (p) => (p.system.startsWith('Clasifica') ? { texto: '{"ruta":"directa","respuesta":"rápida"}' } : { texto: 'obrero' }))
  const cabeza = proveedorFalso('cabeza', async () => ({ texto: '{"respuesta":"pensada a fondo","tareas":[],"revisar":false}' }))
  const config = { puerto: 0, host: '127.0.0.1', datos: tmp(), navegador: {}, precios: {}, instrucciones: '', ahorro: true }
  const r = armar(config, { db, navegador: {}, whatsapp: null, obrero, cabeza })
  await new Promise((ok) => r.servidor.listen(0, '127.0.0.1', ok))
  const url = `http://127.0.0.1:${r.servidor.address().port}`
  const pedir = (metodo, ruta, cuerpo, cookie) =>
    fetch(url + ruta, {
      method: metodo,
      headers: { 'content-type': 'application/json', 'x-mesa': '1', ...(cookie ? { cookie } : {}) },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    })
  try {
    await pedir('POST', '/api/instalacion', { codigo: r.instalacion.codigo, usuario: 'dev', nombre: 'Dev', clave: 'clave-dev-123' })
    const cookie = (await pedir('POST', '/api/login', { usuario: 'dev', clave: 'clave-dev-123' })).headers.get('set-cookie').split(';')[0]
    assert.equal((await (await pedir('GET', '/api/yo', null, cookie)).json()).ahorro, true)
    const conv = await (await pedir('POST', '/api/conversaciones', {}, cookie)).json()
    const normal = await (await pedir('POST', `/api/conversaciones/${conv.id}/preguntar`, { texto: '¿qué es un IMEI?' }, cookie)).text()
    assert.match(normal, /rápida/)
    const fondo = await (await pedir('POST', `/api/conversaciones/${conv.id}/preguntar`, { texto: '¿qué es un IMEI?', fondo: true }, cookie)).text()
    assert.match(fondo, /pensada a fondo/)
    assert.equal(cabeza.llamadas.length, 1)
  } finally {
    r.servidor.close()
  }
})
