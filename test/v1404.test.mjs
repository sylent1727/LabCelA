// 1.40.4: en Platicar una propuesta vieja se cierra sola, «sí, adelante» la aplica y la IA ve cómo publican los mejores.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { proveedorFalso } from '../src/llm.js'
import { controlPara, crearLlaveBots, syncBots } from '../src/bots.js'
import { datosPlatica, decidirPropuesta, esUnSi, platicar, verPlatica } from '../src/bots-platica.js'
import { fechaSql } from '../src/zona.js'

function montar() {
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  const u = db.prepare("SELECT * FROM usuarios WHERE usuario = 'brayan'").get()
  crearLlaveBots(db, { nombre: 'PC', usuarioId: u.id })
  const cuentas = ['diana', 'johana', 'liz'].map((nombre) => ({ nombre, nombre_fb: `${nombre} flores`, estado: 'ok', ajustes: { publicar_en: 'marketplace' }, grupos: { lista: [] } }))
  syncBots(db, db.prepare('SELECT * FROM bots_pcs').get(), {
    cuentas, general: { angulos: ['promo A'] },
    clics: [
      { cuenta: 'liz', titulo: 'Liquidación tablet', clics: 69, personas: 13, del_bot: true, angulo: 'Solo INE', texto: 'Hola, me quedan 3.\nMándame mensaje.' },
      { cuenta: 'liz', titulo: 'Con muchos clics', clics: 300, personas: 1, del_bot: false },
    ],
  })
  const ia = { propuestas: [], respuesta: 'Yo haría esto.', pedido: '', veces: 0 }
  const obrero = proveedorFalso('x', (p) => { ia.veces++; ia.pedido = p.mensajes[0].texto; return { texto: JSON.stringify({ respuesta: ia.respuesta, propuestas: ia.propuestas }) } })
  const decir = (texto, extra = {}) => platicar(db, { obrero, usuario: u, texto, ...extra })
  return { db, u, ia, decir, estados: () => verPlatica(db).mensajes.flatMap((m) => m.propuestas.map((p) => p.estado)) }
}
const ensayo = (perfiles, mas = {}) => ({ tipo: 'perfil', titulo: 'Ensayar en grupos', perfiles, ajustes: { publicar_en: 'ensayo_grupos', grupos_max_dia: 1, ...mas } })
const codigo = (titulo) => ({ tipo: 'codigo', titulo, texto: 'Que el bot haga algo nuevo.' })

test('la propuesta vieja se cierra cuando llega otra de lo mismo, y no se puede aplicar por error', async () => {
  const m = montar()
  m.ia.propuestas = [ensayo(['diana', 'johana']), codigo('Aprender de Xesca')]
  const id = (await m.decir('¿qué hago?')).mensajes.at(-1).id
  m.ia.propuestas = [codigo('Aprender de Luis'), ensayo(['diana'], { textos_grupos: ['Hola'] })]
  await m.decir('¿y si copiamos a Luis?')
  assert.deepEqual(m.estados(), ['propuesta', 'reemplazada', 'propuesta', 'propuesta'], 'a Johana todavía no le toca una nueva')
  m.ia.propuestas = [ensayo(['johana'])]
  await m.decir('falta Johana')
  assert.deepEqual(m.estados(), ['reemplazada', 'reemplazada', 'propuesta', 'propuesta', 'propuesta'])
  assert.throws(() => decidirPropuesta(m.db, m.u, id, 0, { accion: 'aplicar' }), /más nueva/)
  m.ia.propuestas = []
  await m.decir('gracias')
  assert.match(m.ia.pedido, /«Aprender de Xesca» \(cambiada por otra más nueva\)/)
})

test('si los perfiles ya están así, la tarjeta se cierra sola', async () => {
  const m = montar()
  m.ia.propuestas = [ensayo(['diana'])]
  const id = (await m.decir('¿qué hago?')).mensajes.at(-1).id
  assert.deepEqual(m.estados(), ['propuesta'])
  m.db.prepare("UPDATE bots_pcs SET reporte = replace(reporte, '\"publicar_en\":\"marketplace\"', '\"publicar_en\":\"ensayo_grupos\",\"grupos_max_dia\":1')").run()
  assert.deepEqual(m.estados(), ['lista'])
  assert.equal(JSON.parse(m.db.prepare('SELECT propuestas FROM bots_platica WHERE id = ?').get(id).propuestas)[0].estado, 'propuesta', 'solo se calcula al leer')
})

test('«sí, adelante» aplica lo que se acaba de proponer, con lo corregido, y se puede deshacer', async () => {
  for (const t of ['si adelante', 'Sí, entonces hazlo así', 'dale', 'sí por favor', 'aplícalo']) assert.ok(esUnSi(t), t)
  for (const t of ['ok', 'sí, pero con Liz', 'no', '¿sí?', 'no lo hagas', 'gracias', 'si no funciona qué']) assert.ok(!esUnSi(t), t)
  const m = montar()
  m.ia.propuestas = [ensayo(['diana', 'johana'], { textos_grupos: ['uno', 'dos'] }), codigo('Historias')]
  const id = (await m.decir('¿qué hago?')).mensajes.at(-1).id
  const r = await m.decir('si entonces hazlo asi', { tarjetas: { 0: { textos_grupos: ['corregido'] } }, revisarTope: () => { throw new Error('un sí no gasta IA') } })
  assert.equal(m.ia.veces, 1)
  assert.match(r.mensajes.at(-1).texto, /ya apliqué «Ensayar en grupos».*«Historias» es un cambio de programación/)
  for (const c of ['diana', 'johana']) assert.deepEqual(controlPara(m.db).cuentas[c], { publicar_en: 'ensayo_grupos', grupos_max_dia: 1, textos_grupos: ['corregido'] })
  assert.equal(r.mensajes.find((x) => x.id === id).propuestas[0].por, 'Brayan')
  decidirPropuesta(m.db, m.u, id, 0, { accion: 'deshacer' })
  assert.ok(!controlPara(m.db).cuentas.diana?.publicar_en)

  // Si la IA terminó preguntando, o no hay nada abierto, el «sí» es para ella.
  m.ia.propuestas = [ensayo(['diana'])]
  m.ia.respuesta = '¿Agrego también a Liz?'
  await m.decir('otra vez')
  await m.decir('sí')
  assert.equal(m.ia.veces, 3)
  assert.ok(!controlPara(m.db).cuentas.diana?.publicar_en)
})

test('la IA ve cómo publican los que más gente traen y los que se mencionan', () => {
  const m = montar()
  const ahora = Date.now()
  const msg = m.db.prepare("INSERT INTO bots_mensajes (pc, cuenta, conv_id, autor, texto, hash, compra, categoria, direccion, ts) VALUES ('PC', 'liz', ?, 'Ana', 'precio', ?, 0, 'precio', 'in', ?)")
  for (const n of [1, 2]) msg.run(`c${n}`, `h${n}`, fechaSql(ahora - n * 3600e3))
  const d = datosPlatica(m.db, 'como diana', ahora).como_publican_los_mejores
  assert.deepEqual(d.map((x) => x.perfil), ['liz', 'diana'])
  assert.equal(d[0].ultimos_30_dias.interesadas, 2)
  assert.deepEqual(d[0].publicaciones.map((p) => [p.titulo, p.la_puso]), [['Liquidación tablet', 'el bot'], ['Con muchos clics', 'la persona']], 'primero la que trajo personas')
  assert.equal(d[0].publicaciones[0].texto, 'Hola, me quedan 3.\nMándame mensaje.')
})

test('sin ventana de Claude el pedido de programación se copia completo', async () => {
  const m = montar()
  m.ia.propuestas = [codigo('Historias')]
  const r = await m.decir('quiero historias')
  assert.equal(r.ventana, false)
  assert.match(r.mensajes.at(-1).propuestas[0].copiar, /btfb[\s\S]*Que el bot haga algo nuevo[\s\S]*pruebas/)
})
