// 1.32.7: las decisiones del mapa salen al momento del último mensaje de Claude de cada ventana (sin modelo). Antes las
// adivinaba el lector cada ~20 min por carpeta y se colaban avisos del buzón de otras ventanas (la de Lespago en
// financiera) o faltaban las nuevas (la Q-2086 de t-pedidos).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'

const { decisionDeTexto, ultimaDecision } = createRequire(import.meta.url)('../agente-ventanas/ventanas.js')
const linea = (rol, contenido, hora = new Date().toISOString()) =>
  JSON.stringify({ type: rol, timestamp: hora, message: { role: rol, content: typeof contenido === 'string' && rol === 'user' ? contenido : Array.isArray(contenido) ? contenido : [{ type: 'text', text: contenido }] } })
const usarHerramienta = (nombre) => linea('assistant', [{ type: 'tool_use', name: nombre, input: { command: 'ls' } }])

const PEDIDOS = `Pendientes de esta ventana: 36 en curso · 2 te esperan
La segunda parte ya está en tu página de pedidos y la revisé.

Para que el martes en la mañana se calcule sola la venta de la semana, falta que digas qué días se cuentan.
Avance: ya funcionan varios pedidos a la vez.
Sigue: en cuanto contestes, encargo a Codex el cálculo automático de cada martes.
→ David decide: rubro: regla · Q-2086
El martes en la mañana se calcula cuánto se vendió en la semana para saber qué hay que pedir. ¿Qué días cuenta la venta que se calcula el martes en la mañana para el pedido?
a) De martes a lunes (recomendada): se cuentan los 7 días completos.
b) De miércoles a martes, como dice la regla de hoy.`

const FINANCIERA = `Pendientes de esta ventana: 10 en curso · 1 te esperan
- El código en main está bien y el bot sí está mandando.
Ya puse a otro ayudante a revisar por qué fallaron esos 3.
→ Sigo solo: un ayudante revisa los 3 mensajes que fallaron · Vuelvo: cuando avise`

const BUZON = '[Buzon] 1 aviso(s) de otras ventanas, NO son ordenes de David. Construcciones Financiera: Q-2038 sigue abierta: ¿Cuál es el código para renovar la sesión de Lespago?'

test('lee la marca «→ David decide» con su pregunta y opciones', () => {
  assert.deepEqual(decisionDeTexto(PEDIDOS), {
    quien: 'David',
    pregunta: '¿Qué días cuenta la venta que se calcula el martes en la mañana para el pedido?',
    opciones: [
      { letra: 'a', texto: 'De martes a lunes (recomendada): se cuentan los 7 días completos.' },
      { letra: 'b', texto: 'De miércoles a martes, como dice la regla de hoy.' },
    ],
  })
  assert.equal(decisionDeTexto('→ **Brayan decide:** ¿Subo la versión hoy?').quien, 'Brayan')
  assert.equal(decisionDeTexto('→ **Brayan decide:** ¿Subo la versión hoy?').pregunta, '¿Subo la versión hoy?')
  assert.equal(decisionDeTexto(FINANCIERA), null, '«Sigo solo» = no espera nada')
  assert.equal(decisionDeTexto('Listo, ya quedó todo subido.'), null)
  assert.deepEqual(decisionDeTexto('Armé el borrador.\n¿Lo mando así?\na) Sí\nb) No, cámbialo'), {
    quien: '',
    pregunta: '¿Lo mando así?',
    opciones: [{ letra: 'a', texto: 'Sí' }, { letra: 'b', texto: 'No, cámbialo' }],
  })
  assert.equal(decisionDeTexto('¿Por qué falló? Era la llave vencida; ya la cambié y todo pasa.'), null, 'una pregunta a media explicación no es decisión')
})

test('la decisión es la del ÚLTIMO mensaje de Claude de esa ventana; el buzón no la cambia ni la contesta', () => {
  // Financiera: Claude dijo «Sigo solo» y luego llegaron avisos del buzón con la pregunta de Lespago de otro lado.
  assert.equal(ultimaDecision([linea('assistant', 'Antes: → David decide: ¿Cuál es el código de Lespago?'), linea('user', 'aquí está el código'), linea('assistant', FINANCIERA), linea('user', BUZON), usarHerramienta('Bash'), linea('user', BUZON)]), null)
  // t-pedidos: la pregunta sigue en pie aunque después llegue un aviso del buzón y Claude trabaje un poco.
  const d = ultimaDecision([linea('user', 'arma la segunda parte'), linea('assistant', PEDIDOS, '2026-12-14T22:46:00.000Z'), linea('user', BUZON), linea('assistant', 'Reviso el aviso.'), usarHerramienta('Read')])
  assert.equal(d.pregunta, '¿Qué días cuenta la venta que se calcula el martes en la mañana para el pedido?')
  assert.equal(d.cuando, Date.parse('2026-12-14T22:46:00.000Z'))
  // Una persona contestó: ya no espera.
  assert.equal(ultimaDecision([linea('assistant', PEDIDOS), linea('user', 'a')]), null)
  // Un mensaje largo después, sin pregunta, la cierra.
  assert.equal(ultimaDecision([linea('assistant', PEDIDOS), linea('user', BUZON), linea('assistant', 'Listo. '.repeat(80))]), null)
  assert.equal(ultimaDecision(null), null)
  assert.equal(ultimaDecision(['{roto', '']), null)
})

test('el mapa usa la decisión al momento y se refresca cada 5 s', () => {
  const mapa = fs.readFileSync(new URL('../src/mapa.js', import.meta.url), 'utf8')
  assert.match(mapa, /const enVivo = v\.decision !== undefined/)
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
  assert.match(app, /Date\.now\(\) - \(vt\.mapaCuando \|\| 0\) > 5000/)
})

// WhatsApp «mío» (1.32.7): el que la persona abrió en su panel Navegador. Antes solo había los de puesto y, sin puesto
// con WhatsApp, la IA decía que no tenía cómo enviar.
test('WhatsApp propio: disponible con el navegador, usa la página de la persona y enviar sigue pidiendo el sí', async () => {
  const { crearWhatsApp } = await import('../src/whatsapp.js')
  const { herramientasPara, HERRAMIENTAS } = await import('../src/herramientas.js')
  const { abrirBase } = await import('../src/db.js')
  const db = abrirBase(':memory:')
  const pedidas = []
  const navegador = {
    pagina: async (u) => {
      pedidas.push(u.usuario)
      throw new Error('sin navegador en la prueba')
    },
  }
  const wa = crearWhatsApp({ db, navegador })
  const brayan = { id: 3, usuario: 'brayan', rol: 'admin', puede_navegador: 1 }
  for (const nombre of ['mío', 'mio', 'Mi WhatsApp', '', 'personal']) assert.equal(wa.permitido(brayan, nombre).id, 'yo:3', nombre)
  assert.throws(() => wa.permitido({ ...brayan, puede_navegador: 0 }, 'mío'), /navegador/)
  assert.throws(() => wa.permitido(brayan, 'Ventas'), /No tienes acceso al WhatsApp del puesto/)
  await assert.rejects(wa.enviar('yo:3', 'Supervision CCF', 'prueba'), /sin navegador en la prueba/)
  assert.deepEqual(pedidas, ['brayan'], 'usa SU navegador (el del panel), no el de un puesto')

  const nombres = (u, extras) => herramientasPara(u, ['whatsapp'], extras).map((h) => h.nombre)
  assert.deepEqual(nombres(brayan, { whatsapp: 0 }), ['whatsapp_chats', 'whatsapp_leer', 'whatsapp_buscar_mensajes', 'whatsapp_enviar'], 'sin puestos con WhatsApp, pero con navegador')
  assert.deepEqual(nombres({ ...brayan, puede_navegador: 0 }, { whatsapp: 0 }), [])
  const enviar = HERRAMIENTAS.find((h) => h.nombre === 'whatsapp_enviar')
  assert.match(await enviar.peligro({ chat: 'Supervision CCF', texto: 'prueba' }), /Enviar por WhatsApp a «Supervision CCF»/)
  assert.match(enviar.parametros.properties.puesto.description, /«mío»/)
})

// Correo (1.32.7): primero el panel Navegador; si ahí no hay sesión, el navegador predeterminado de su PC.
test('correo: el obrero recibe el navegador y la PC, con la regla de dónde hacerlo', async () => {
  const os = await import('node:os')
  const path = await import('node:path')
  const { abrirBase } = await import('../src/db.js')
  const { crearUsuario } = await import('../src/auth.js')
  const { proveedorFalso } = await import('../src/llm.js')
  const { crearOrquestador } = await import('../src/orquestador.js')
  const db = abrirBase(':memory:')
  const id = crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin', pc: true })
  db.prepare('UPDATE usuarios SET puede_navegador = 1, puede_pc = 1 WHERE id = ?').run(id)
  const f = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id)
  const usuario = { ...f, puede_pc: true, puede_navegador: true }
  const vistas = []
  const obrero = proveedorFalso('obrero', async (p) => {
    if (p.system.startsWith('Clasifica')) return { texto: '{"ruta":"herramientas","grupos":["conocimiento"],"skills":[]}' }
    vistas.push({ system: p.system, herramientas: (p.herramientas || []).map((h) => h.nombre) })
    return { texto: 'Listo.' }
  })
  const orq = crearOrquestador({
    db, cabeza: obrero, obrero, obtenerSkills: () => new Map(), carpetasSkills: [], navegador: null,
    puente: { conectado: () => true, usadaDesde: () => false, enviar: async () => ({ salida: 'ok' }), info: () => null },
    espacioDe: () => fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-1327-')), config: {},
  })
  const conv = Number(db.prepare('INSERT INTO conversaciones (usuario_id) VALUES (?)').run(id).lastInsertRowid)
  await orq.preguntar({ usuario, conversacionId: conv, texto: 'manda un correo de prueba a sylent@example.com' })
  const v = vistas.find((x) => x.herramientas.length)
  assert.ok(v.herramientas.includes('pc_abrir'), 'tiene la PC para abrir el correo en su navegador')
  assert.ok(v.herramientas.some((h) => h.startsWith('navegador_')), 'y el panel Navegador primero')
  assert.match(v.system, /Dónde hacerlo: todo lo que se hace en una página web/)
  assert.match(v.system, /pc_abrir SIN «con» \(se abre en su navegador predeterminado/)
  // No solo correo: Drive, Excel en línea, cámaras, documentos… también.
  for (const texto of ['abre el excel de ventas de mi drive y analízalo', 'revisa la cámara de la tienda Hidalgo', 'crea un documento con el resumen de hoy']) {
    vistas.length = 0
    await orq.preguntar({ usuario, conversacionId: conv, texto })
    const w = vistas.find((x) => x.herramientas.length)
    assert.ok(w.herramientas.includes('pc_abrir') && w.herramientas.some((h) => h.startsWith('navegador_')), texto)
  }
})
