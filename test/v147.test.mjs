// 1.47: antes de decir «no sé», el Chat busca en lo que ya se habló en las ventanas y en internet; y hace imágenes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { crearUsuario } from '../src/auth.js'
import { buscarEnVentanas, crearAveriguador, indexarTanda, textoHallazgos } from '../src/averiguar.js'
import { abrirBase } from '../src/db.js'
import { armar } from '../src/iniciar.js'

const { codexConModo, sacarImagen } = createRequire(import.meta.url)('../agente-ventanas/ventanas.js')
const uso = { entrada: 100, salida: 10, cache_lectura: 0, cache_escritura: 0 }
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(300, 7)])

function base(db = abrirBase(':memory:')) {
  const alta = (usuario, x = {}) => crearUsuario(db, { usuario, nombre: usuario, clave: `clave-${usuario}-12`, ...x })
  const ids = { jefe: alta('jefe', { rol: 'admin' }), julio: alta('julio'), ana: alta('ana') }
  db.prepare("INSERT INTO agentes_ventanas (nombre, token_hash, usuario_id) VALUES ('mesa', 'x', ?)").run(ids.jefe)
  let n = 0
  const decir = (sesion, quien, texto, hora = '2026-12-20T18:00:00.000Z') =>
    Number(db.prepare("INSERT INTO chat_ventanas (agente, sesion, pane, clave, quien, texto, hora, autor) VALUES ('mesa', ?, '1', ?, ?, ?, ?, '')").run(sesion, `k${++n}`, quien, texto, hora).lastInsertRowid)
  const quien = (id) => db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id)
  return { db, ids, decir, jefe: quien(ids.jefe), julio: quien(ids.julio), ana: quien(ids.ana) }
}
const relleno = (b, n = 60) => { for (let i = 0; i < n; i++) b.decir('infra', 'claude', `Avance ${i}: revisé el respaldo del servidor y quedó la información lista para saber como va el trabajo`) }

test('encuentra lo hablado aunque cambien acentos y plurales, y dice ventana, día y quién', () => {
  const b = base()
  relleno(b)
  b.decir('t-peptidos', 'claude', 'Los PÉPTIDOS se reconstituyen con agua bacteriostática; lo saqué de la ficha del proveedor.')
  b.decir('t-peptidos', 'herramienta', 'peptidos reconstituyen: salida de una herramienta')
  const r = buscarEnVentanas(b.db, b.jefe, 'De donde sacas la informacion para saber como se reconstituyen los peptidos')
  assert.equal(r.length, 1)
  assert.match(textoHallazgos(r), /^- \[t-peptidos, 2026-12-20, Claude\] Los PÉPTIDOS .*ficha del proveedor/)
  assert.equal(buscarEnVentanas(b.db, b.jefe, 'cómo reconstituir un péptido').length, 1)
  // Lo que no se ha hablado no mete relleno al contexto (eso sí gastaría), y nada raro lo tumba.
  for (const q of ['cuál es la capital de Mongolia', 'hola', '', '"" OR * NEAR(', 'el de la que']) assert.deepEqual(buscarEnVentanas(b.db, b.jefe, q), [], q)
})

test('cada quien solo encuentra lo de sus ventanas o sus asistentes', () => {
  const b = base()
  b.decir('t-peptidos', 'claude', 'El péptido se reconstituye con agua bacteriostática')
  b.decir('secreta', 'claude', 'El péptido se reconstituye según el contrato confidencial')
  const de = (u) => buscarEnVentanas(b.db, u, 'reconstituye péptido').map((x) => x.ventana).sort()
  assert.deepEqual(de(b.jefe), ['secreta', 't-peptidos'])
  assert.deepEqual(de(b.julio), [], 'sin ventanas ni asistentes, nada')
  b.db.prepare("INSERT INTO asistentes (nombre, agente, sesion, todos) VALUES ('Péptidos', 'mesa', 't-peptidos', 1)").run()
  assert.deepEqual(de(b.julio), ['t-peptidos'])
  // Un admin con ventanas contadas.
  const agente = b.db.prepare('SELECT id FROM agentes_ventanas').get().id
  b.db.prepare("INSERT INTO ventanas_accesos (usuario_id, agente_id, sesion, permitido) VALUES (?, ?, 't-peptidos', 1)").run(b.ids.jefe, agente)
  assert.deepEqual(de(b.jefe), ['t-peptidos'])
})

test('el índice sigue a los mensajes: cambian, se borran y los de antes entran por tandas', () => {
  const b = base()
  const id = b.decir('v', 'claude', 'cotización del zafiro')
  const hay = (q) => buscarEnVentanas(b.db, b.jefe, q).length
  assert.equal(hay('zafiro'), 1)
  b.db.prepare("UPDATE chat_ventanas SET texto = 'cotización del topacio' WHERE id = ?").run(id)
  assert.deepEqual([hay('zafiro'), hay('topacio')], [0, 1])
  b.db.prepare('DELETE FROM chat_ventanas WHERE id = ?').run(id)
  assert.equal(hay('topacio'), 0)
  // Una base de antes de la 1.47: hay mensajes y el índice está vacío.
  for (let i = 0; i < 25; i++) b.decir('v', 'claude', `mensaje viejo ${i} del rubí`)
  b.db.exec('DELETE FROM ventanas_fts')
  let vueltas = 0
  while (indexarTanda(b.db, 10)) vueltas++
  assert.equal(vueltas, 3)
  assert.equal(b.db.prepare('SELECT COUNT(*) AS n FROM ventanas_fts').get().n, 25)
  b.db.exec('DELETE FROM ventanas_fts_avance')
  while (indexarTanda(b.db, 10));
  assert.equal(b.db.prepare('SELECT COUNT(*) AS n FROM ventanas_fts').get().n, 25, 'no se duplica')
})

// ---------- el Chat completo ----------
async function montar({ triaje, obrero: guion = () => ({ texto: 'hecho' }), conCodex = true, codex } = {}) {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-147-'))
  const b = base()
  const llamadas = []
  const ordenes = []
  const real = (await import('../src/ventanas.js')).crearVentanas({ db: b.db })
  const ventanas = Object.assign(real, {
    agentesConCodex: () => (conCodex ? ['mesa'] : []),
    pedirAgente: async (agente, o) => {
      ordenes.push(o)
      return codex ? codex(o) : o.modo === 'imagen' ? { ok: true, modo: 'imagen', texto: 'LISTO', media: 'image/png', datos: PNG.toString('base64') } : { ok: true, modo: 'web', texto: 'Con agua estéril.\n[Guía](https://ejemplo.org/guia)' }
    },
  })
  const obrero = { nombre: 'codex', modelo: 'codex-plan', chat: async (p) => {
    llamadas.push(p)
    if (p.system.startsWith('Clasifica')) return { texto: JSON.stringify({ skills: [], respuesta: '', ...(typeof triaje === 'function' ? triaje(p) : triaje) }), llamadas: [], uso, modelo: 'codex-plan' }
    return { texto: '', llamadas: [], uso, modelo: 'codex-plan', ...(await guion(p)) }
  } }
  const a = armar({ puerto: 0, host: '127.0.0.1', datos, modo: 'auto', ahorro: true, carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '', solo_consulta: false }, { db: b.db, cabeza: { modelo: 'c', chat: async () => assert.fail('no usa la cabeza') }, obrero, ventanas })
  await new Promise((r) => a.servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${a.servidor.address().port}`
  const entrar = async (u) => (await fetch(`${url}/api/login`, { method: 'POST', headers: { 'x-mesa': '1' }, body: JSON.stringify({ usuario: u, clave: `clave-${u}-12` }) })).headers.get('set-cookie').split(';')[0]
  const convs = {}
  const preguntar = async (u, texto) => {
    const eventos = []
    convs[u.id] ??= Number(b.db.prepare("INSERT INTO conversaciones (usuario_id, titulo) VALUES (?, 'x')").run(u.id).lastInsertRowid)
    await a.orquestador.preguntar({ usuario: u, conversacionId: convs[u.id], texto, emitir: (e) => eventos.push(e), pedirAprobacion: async () => true })
    return { eventos, final: b.db.prepare("SELECT texto FROM mensajes WHERE rol = 'assistant' ORDER BY id DESC LIMIT 1").get().texto }
  }
  return { ...a, ...b, llamadas, ordenes, url, entrar, preguntar, cerrar: () => { a.servidor.closeAllConnections(); a.servidor.close(); b.db.close(); fs.rmSync(datos, { recursive: true, force: true }) } }
}

test('la pregunta de Julio: no está en el contexto, así que se busca en internet con una sola llamada más', async (t) => {
  const m = await montar({ triaje: { ruta: 'herramientas', grupos: ['web'], pedido: 'Con qué se reconstituyen los péptidos y cuál es la fuente' } })
  t.after(m.cerrar)
  const { final, eventos } = await m.preguntar(m.julio, 'De donde sacas la informacion para saber como se reconstituyen los peptidos')
  assert.match(final, /agua estéril[\s\S]*https:\/\/ejemplo\.org\/guia/)
  assert.equal(m.llamadas.length, 1, 'el triaje y ya: no se paga otra vuelta para repetir lo encontrado')
  assert.deepEqual(m.ordenes.map((o) => [o.modo, o.prompt]), [['web', 'Con qué se reconstituyen los péptidos y cuál es la fuente']], 'a internet solo sale la pregunta, no la plática ni el contexto')
  assert.ok(eventos.some((e) => /Buscando en internet/.test(e.texto || '')))
  assert.match(m.llamadas[0].system, /no es directa ni contestes que no está ahí/)
})

test('si ya se habló en una ventana, va en el contexto y se contesta sin buscar afuera', async (t) => {
  const m = await montar({ triaje: { ruta: 'directa', grupos: [], respuesta: 'Con agua bacteriostática (ventana t-peptidos).' } })
  t.after(m.cerrar)
  relleno(m)
  m.decir('t-peptidos', 'claude', 'Los péptidos se reconstituyen con agua bacteriostática, según la ficha del proveedor.')
  const { final } = await m.preguntar(m.jefe, 'cómo se reconstituyen los péptidos')
  assert.match(final, /t-peptidos/)
  assert.deepEqual([m.llamadas.length, m.ordenes.length], [1, 0])
  assert.match(m.llamadas[0].mensajes[0].texto, /LO QUE YA SE HABLÓ EN LAS VENTANAS[\s\S]*\[t-peptidos, 2026-12-20, Claude\]/)
  await m.preguntar(m.julio, 'cómo se reconstituyen los péptidos')
  assert.doesNotMatch(m.llamadas.at(-1).mensajes[0].texto, /VENTANAS DEL EQUIPO/, 'Julio no tiene esa ventana')
})

test('una imagen: se ve en el Chat, solo la abre su dueño o un admin, y «hazla azul» parte de la misma', async (t) => {
  const m = await montar({ triaje: { ruta: 'herramientas', grupos: ['imagenes'], pedido: 'Un celular naranja' } })
  t.after(m.cerrar)
  const { final } = await m.preguntar(m.julio, 'hazme una imagen de un celular naranja')
  const ruta = /^!\[Imagen\]\((\/api\/adjuntos\/\d+\/imagen)\)$/.exec(final)?.[1]
  assert.ok(ruta, final)
  const ver = async (u) => { const r = await fetch(m.url + ruta, { headers: u ? { cookie: await m.entrar(u) } : {} }); return [r.status, r.headers.get('content-type'), Buffer.from(await r.arrayBuffer())] }
  const [estado, tipo, buf] = await ver('julio')
  assert.deepEqual([estado, tipo, buf.equals(PNG)], [200, 'image/png', true])
  assert.deepEqual([(await ver('ana'))[0], (await ver('jefe'))[0], (await ver(null))[0]], [404, 200, 401])
  assert.equal(m.ordenes[0].imagenes, undefined)
  await m.preguntar(m.julio, 'hazla azul')
  assert.equal(m.ordenes[1].imagenes[0].datos, PNG.toString('base64'))
  await m.preguntar(m.julio, 'ahora una imagen de un gato')
  assert.equal(m.ordenes[2].imagenes, undefined, 'una nueva no arrastra la anterior')
})

test('topes de imágenes y búsquedas, por persona y por equipo', async (t) => {
  const b = base()
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-147-'))
  t.after(() => fs.rmSync(datos, { recursive: true, force: true }))
  const ventanas = { agentesConCodex: () => ['mesa'], pedirAgente: async (a, o) => ({ modo: o.modo, texto: 'ok', media: 'image/png', datos: PNG.toString('base64') }) }
  const x = crearAveriguador({ db: b.db, ventanas, espacioDe: (u) => path.join(datos, u.usuario), topes: { imagenes: 2, imagenesEquipo: 3, web: 1 } })
  await Promise.all([x.imagen(b.julio, 'a'), x.imagen(b.julio, 'b')])
  await assert.rejects(x.imagen(b.julio, 'c'), /tus 2 imágenes de hoy/)
  await x.imagen(b.ana, 'd')
  await assert.rejects(x.imagen(b.ana, 'e'), /el equipo ya llegó/)
  await x.web(b.julio, 'algo')
  await assert.rejects(x.web(b.julio, 'algo'), /tus 1 búsquedas/)
  // El servidor de las ventanas todavía sin actualizar contesta sin «modo»: no se toma como búsqueda.
  ventanas.pedirAgente = async () => ({ texto: 'no lo menciona el mensaje' })
  await assert.rejects(x.web(b.ana, 'algo'), /todavía no tiene esta función/)
})

test('sin Codex conectado lo dice claro, y si falla la búsqueda no se queda callado', async (t) => {
  const sin = await montar({ triaje: { ruta: 'herramientas', grupos: ['imagenes'] }, conCodex: false })
  t.after(sin.cerrar)
  assert.match((await sin.preguntar(sin.julio, 'haz un logo')).final, /no puedo hacer imágenes/)
  const falla = await montar({ triaje: { ruta: 'herramientas', grupos: ['web'] }, codex: () => { throw new Error('usage limit') } })
  t.after(falla.cerrar)
  falla.julio.puede_navegador = 0 // con navegador lo intenta por ahí
  assert.match((await falla.preguntar(falla.julio, 'qué es un péptido')).final, /No pude buscar en internet: usage limit/)
})

test('con varios pasos: el obrero busca en ventanas y la imagen que hizo siempre sale en la entrega', async (t) => {
  let n = 0
  const m = await montar({
    triaje: { ruta: 'herramientas', grupos: ['asistentes', 'imagenes'] },
    obrero: () => [{ llamadas: [{ id: '1', nombre: 'ventanas_buscar', args: { palabras: 'zafiro' } }] }, { llamadas: [{ id: '2', nombre: 'imagen_crear', args: { pedido: 'un zafiro' } }] }, { texto: 'Listo, ahí está.' }][n++],
  })
  t.after(m.cerrar)
  m.db.prepare("INSERT INTO asistentes (nombre, agente, sesion) VALUES ('Joyas', 'mesa', 'joyas')").run()
  m.decir('joyas', 'claude', 'El zafiro cuesta más que el topacio')
  const { final } = await m.preguntar(m.jefe, 'busca lo del cliente y haz la portada')
  assert.match(final, /Listo, ahí está\.\n\n!\[Imagen\]\(\/api\/adjuntos\/\d+\/imagen\)/)
  assert.match(JSON.stringify(m.llamadas.at(-1).mensajes), /\[joyas, 2026-12-20, Claude\]/)
})

test('Codex: sin terminal en internet e imágenes, y solo toma la imagen de su propia conversación', async () => {
  const vistos = []
  const correr = async (o) => (vistos.push(o.extra.join(' ')), { codigo: 0, salida: 'ok', errores: '' })
  await codexConModo({ modo: 'web' }, correr)
  await codexConModo({ modo: 'imagen' }, correr)
  for (const v of vistos) assert.match(v, /--disable shell_tool --disable unified_exec/)
  assert.match(vistos[0], /web_search="cached".*gpt-6-luna/)
  assert.match(vistos[1], /web_search="disabled"/)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-img-'))
  try {
    const id = '01a2c295-67b8-7c63-a679-101256af7d72'
    for (const x of [id, 'de-otra-persona']) { fs.mkdirSync(path.join(dir, x)); fs.writeFileSync(path.join(dir, x, 'a.png'), x === id ? PNG : 'otra') }
    const evento = (i) => `{"type":"thread.started","thread_id":"${i}"}\n`
    assert.equal(sacarImagen(evento(id), dir).datos, PNG.toString('base64'))
    assert.deepEqual(fs.readdirSync(dir), ['de-otra-persona'], 'la suya ya no se queda; la ajena no se toca')
    for (const malo of ['', evento('../../etc/passwd'), evento(id)]) assert.equal(sacarImagen(malo, dir), null)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('en el Chat las ligas se pueden abrir y solo se ven imágenes guardadas en LabCel', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
  const md = new Function(`${/^const esc = .*$/m.exec(app)[0]}\n${/^function md\(texto\) \{[\s\S]*?^\}/m.exec(app)[0]}\nreturn md`)()
  assert.match(md('[Guía](https://x.org/a?b=1&c=2)'), /<a href="https:\/\/x\.org\/a\?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">Guía<\/a>/)
  assert.match(md('mira https://x.org/a.'), /<a href="https:\/\/x\.org\/a"[^>]*>https:\/\/x\.org\/a<\/a>\./)
  assert.match(md('![Imagen](/api/adjuntos/7/imagen)'), /<img src="\/api\/adjuntos\/7\/imagen"/)
  assert.doesNotMatch(md('![x](https://malo.org/espia.png)'), /<img/)
  assert.doesNotMatch(md('[x](javascript:alert(1))'), /<a /)
  assert.doesNotMatch(md('[x](https://a.org/"onmouseover=alert(1))'), /"onmouseover/)
})

test('si el triaje elige solo «asistentes», también puede seguir en internet; sin ventanas va directo', async (t) => {
  let n = 0
  const m = await montar({
    triaje: { ruta: 'herramientas', grupos: ['asistentes', 'web'], pedido: 'Fuentes de reconstitución de péptidos' },
    obrero: (p) => (n++ ? { texto: 'hecho' } : { llamadas: [{ id: '1', nombre: p.herramientas.some((h) => h.nombre === 'web_buscar') ? 'web_buscar' : 'nada', args: { pregunta: 'péptidos' } }] }),
  })
  t.after(m.cerrar)
  const { final } = await m.preguntar(m.julio, 'de dónde sale cómo se reconstituyen los péptidos')
  assert.match(final, /ejemplo\.org/)
  assert.deepEqual([m.llamadas.length, m.ordenes[0].prompt], [1, 'Fuentes de reconstitución de péptidos'], 'Julio no tiene ventanas: una sola llamada')
  const solo = await montar({ triaje: { ruta: 'herramientas', grupos: ['asistentes'] }, obrero: (p) => { assert.match(p.system, /sin haber usado web_buscar/); return { texto: 'hecho' } } })
  t.after(solo.cerrar)
  for (const u of [solo.julio, solo.jefe]) {
    if (u === solo.jefe) solo.db.prepare("INSERT INTO asistentes (nombre, agente, sesion) VALUES ('P', 'mesa', 'p')").run()
    assert.equal((await solo.preguntar(u, 'algo de péptidos')).final, 'hecho')
    assert.ok(solo.llamadas.at(-1).herramientas.some((h) => h.nombre === 'web_buscar'), u.usuario)
  }
})

test('mientras el servidor de la IA se reinicia, el Chat lo dice en vez de pedir una llave', async () => {
  const { crearProveedores } = await import('../src/proveedores.js')
  const { crearAjustes } = await import('../src/ajustes.js')
  const b = base()
  const x = crearProveedores({ ajustes: crearAjustes(b.db, null), db: b.db, ventanas: { agentesConCodex: () => [] } })
  await assert.rejects(x.obrero.chat({ system: '', mensajes: [{ rol: 'user', texto: 'hola' }] }), /no está conectada ahorita/)
  b.db.exec('DELETE FROM agentes_ventanas')
  await assert.rejects(x.obrero.chat({ system: '', mensajes: [{ rol: 'user', texto: 'hola' }] }), /Falta la llave/)
})

test('si las ventanas no lo saben, sigue en internet sin repetir consultas ni ir «a fondo» por su cuenta', async (t) => {
  const usados = []
  const pasos = [
    { llamadas: [{ id: '1', nombre: 'ventanas_buscar', args: { palabras: 'péptidos' } }] },
    { llamadas: [{ id: '2', nombre: 'consultar_asistente', args: { asistente: 'P', pregunta: 'fuentes', a_fondo: true } }, { id: '3', nombre: 'consultar_asistente', args: { asistente: 'p ', pregunta: 'otra vez', a_fondo: true } }] },
    { texto: 'No pude confirmar de dónde salen las instrucciones.' },
    { llamadas: [{ id: '4', nombre: 'web_buscar', args: { pregunta: 'fuentes' } }] },
    { texto: 'En la ventana no está. En internet: https://ejemplo.org/guia' },
  ]
  const m = await montar({ triaje: { ruta: 'herramientas', grupos: ['asistentes'] }, obrero: (p) => { if (!p.herramientas) return { texto: 'x' }; usados.push(p); return pasos[usados.length - 1] } })
  t.after(m.cerrar)
  m.db.prepare("INSERT INTO asistentes (nombre, agente, sesion, fondo) VALUES ('P', 'mesa', 'p', 1)").run()
  const { final, eventos } = await m.preguntar(m.jefe, 'de dónde sale cómo se reconstituyen los péptidos')
  assert.match(final, /ejemplo\.org/)
  assert.equal(usados.length, 5)
  const dicho = JSON.stringify(usados.at(-1).mensajes)
  assert.match(dicho, /Ya le preguntaste a/)
  assert.match(dicho, /todavía no buscas en internet/)
  assert.ok(!eventos.some((e) => /fondo/i.test(e.texto || '')), 'no gastó el plan de Claude')
  // Algo interno: se le avisa una sola vez y se respeta su respuesta.
  let n = 0
  const i = await montar({ triaje: { ruta: 'herramientas', grupos: ['asistentes'] }, obrero: () => (n++ ? { texto: 'No encontré el corte de hoy.' } : { llamadas: [{ id: '1', nombre: 'ventanas_buscar', args: { palabras: 'corte' } }] }) })
  t.after(i.cerrar)
  i.db.prepare("INSERT INTO asistentes (nombre, agente, sesion) VALUES ('P', 'mesa', 'p')").run()
  assert.equal((await i.preguntar(i.jefe, 'cómo salió el corte')).final, 'No encontré el corte de hoy.')
  assert.equal(n, 3)
})
