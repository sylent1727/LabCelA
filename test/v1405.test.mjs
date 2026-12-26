// 1.40.5: reglas del negocio de los bots: sin precios, enganche siempre «desde $50», crédito 100% aprobado.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { proveedorFalso } from '../src/llm.js'
import { SYSTEM_MEJORA_BOTS, sugerirMejoraBots, ultimaSugerenciaBots } from '../src/bots-mejora.js'
import { SYSTEM_PLATICA, limpiarPropuestas } from '../src/bots-platica.js'
import { SYSTEM_BORRADOR } from '../src/bots-resumen.js'
import { REGLAS_NEGOCIO, contraReglas, traePrecio } from '../src/bots-reglas.js'

test('las reglas van en todo lo que la IA escribe o propone para clientes', () => {
  for (const s of [SYSTEM_MEJORA_BOTS, SYSTEM_PLATICA, SYSTEM_BORRADOR]) assert.ok(s.includes(REGLAS_NEGOCIO))
  assert.match(REGLAS_NEGOCIO, /100% aprobado/)
})

test('qué va contra las reglas y qué no', () => {
  for (const t of ['Enganche desde $50', 'desde 50 pesos de enganche', 'Con 100% aprobado', 'A16 de 128 GB']) assert.ok(!traePrecio(t), t)
  for (const t of ['$50 de enganche', 'pagos de $180', 'desde $500', 'te sale en 2,500 pesos']) assert.ok(traePrecio(t), t)
  for (const t of ['Nunca des precios por mensaje; invita a sucursal', 'Responde y di que el precio se cotiza en sucursal', 'Pagos semanales accesibles', 'Prioriza celulares a crédito con INE vigente, sin buró y pagos semanales accesibles', 'Contesta primero lo que preguntó y pide su ciudad', 'Sin mostrar precios']) assert.ok(!contraReglas(t), t)
  for (const t of ['Muestra el precio de cada equipo', 'Dale el precio según el modelo', 'Publica precios']) assert.ok(contraReglas(t), t)
})

test('Mejora: lo que la IA propuso en contra no se muestra ni se aplica, ni lo que ya estaba guardado', async () => {
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  const usuario = db.prepare('SELECT * FROM usuarios').get()
  const mala = {
    resumen: 'Resumen.',
    ajustes: {
      enfoque: 'Prioriza celulares a crédito con INE vigente, sin buró y pagos semanales accesibles, usando títulos cortos y fotos claras del equipo real.',
      enfoque_mensajes: 'Responde primero lo que preguntó el cliente, indica el precio, enganche y pago semanal confirmados según el modelo, pregunta su ciudad e invítalo a la sucursal con un tono cercano.',
      evitar: ['Crédito 100% aprobado', 'Usar el enganche desde $50 como único atractivo', 'Mándame mensaje para más información como título'],
      modo_mejora: 'aprovechar', copiar_exitosas: true,
    },
    promociones_nuevas: ['Celulares a crédito con INE vigente y sin buró en una misma promoción.', 'Elige tu celular según tu presupuesto semanal, mostrando modelos y pagos reales.', 'Compara dos modelos disponibles con su enganche y pago semanal confirmados.', 'Celulares nuevos a paguitos con entrega hoy en sucursal, según disponibilidad.'],
    motivos: [{ cuenta: 'luis', motivo: 'Va bien.', sugerencia: 'Publica precios.' }],
  }
  const revisar = (s) => {
    assert.deepEqual(Object.keys(s.ajustes).sort(), ['copiar_exitosas', 'enfoque', 'evitar', 'modo_mejora'])
    assert.deepEqual(s.ajustes.evitar, ['Mándame mensaje para más información como título'])
    assert.deepEqual(s.promociones_nuevas, [mala.promociones_nuevas[0], mala.promociones_nuevas[3]])
    assert.deepEqual(s.motivos[0], { cuenta: 'luis', motivo: 'Va bien.', sugerencia: '' })
  }
  revisar(await sugerirMejoraBots(db, { obrero: proveedorFalso('x', () => ({ texto: JSON.stringify(mala) })), usuario, datos: {} }))
  db.prepare("UPDATE bots_mejora SET rendimiento = ? WHERE pc = '*'").run(JSON.stringify({ sugerencia: mala })) // la de antes de esta versión
  revisar(ultimaSugerenciaBots(db))
  const [p] = limpiarPropuestas(db, [{ tipo: 'general', titulo: 'x', ajustes: { titulo_max: 30, enfoque_mensajes: 'Dale el precio exacto', agregar_promociones: ['Paga $180 por semana'] } }])
  assert.deepEqual(p.ajustes, { titulo_max: 30 })
})
