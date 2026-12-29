// 1.50: actualizar sin cortar el trabajo ni las llamadas. El script del VPS se prueba en v115.test.mjs.
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'

import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearLlamadas } from '../src/llamadas.js'
import { apagar, armar } from '../src/iniciar.js'
import { proveedorFalso } from '../src/llm.js'
import { crearAguante, esDeOtra, marcar, nuevaVez } from '../public/aguante.js'

const A = 'a'.repeat(24), B = 'b'.repeat(24), C = 'c'.repeat(24)

test('el servidor se reinicia a media llamada: reconoce a las mismas páginas, al invitado, el enlace y el audio combinado', async () => {
  const db = abrirBase(':memory:')
  const ana = { id: crearUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-ana-123' }), nombre: 'Ana', rol: 'usuario' }
  const luz = { id: crearUsuario(db, { usuario: 'luz', nombre: 'Luz', clave: 'clave-luz-123' }), nombre: 'Luz', rol: 'usuario' }
  const cifrado = { cifrar: (t) => `c:${Buffer.from(t).toString('hex')}`, descifrar: (t) => Buffer.from(t.slice(2), 'hex').toString() }
  const entrar = async (ll, u, id, vez, sigue) => { const r = await ll.sondeo(u, id, '', null, '', { vez, sigue }); return { clave: r.clave, hola: r.eventos.find((e) => e.tipo === 'hola') } }

  const uno = crearLlamadas({ db, ...cifrado })
  const l = uno.crear(ana, { titulo: 'Junta', invitados: [luz.id] })
  const a1 = await entrar(uno, ana, l.id, A, false)
  assert.equal(a1.hola.sigue, false)
  await entrar(uno, luz, l.id, B, false)
  const { enlace } = uno.enlace(ana, l.id)
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM llamadas').all()).includes(enlace), 'el enlace no se guarda en claro')
  const inv = uno.invitado.entrar(enlace, 'Pepe')
  await uno.invitado.sondeo(enlace, inv.id, inv.llave, '', null, '', { vez: C })
  uno.juntar(ana, l.id, { personas: [ana.id, luz.id], bocina: ana.id })
  assert.equal(uno.enCurso(), 1)
  assert.equal(uno.seCortarian(), 0)
  // Se cayó solo su conexión (el servidor sigue): a los demás se les avisó que salió, así que se vuelve a llamar.
  assert.equal((await entrar(uno, ana, l.id, A, true)).hola.sigue, false)

  const dos = crearLlamadas({ db, ...cifrado }) // «reiniciado»
  const a2 = await entrar(dos, ana, l.id, A, true)
  assert.equal(a2.hola.sigue, true)
  assert.deepEqual(a2.hola.otros, [])
  const l2 = await entrar(dos, luz, l.id, B, true)
  assert.deepEqual(l2.hola.otros.map((o) => [o.id, o.vez]), [[ana.id, A]])
  assert.deepEqual(l2.hola.lugares, [{ bocina: ana.id, personas: [ana.id, luz.id] }])
  const eventos = (await dos.sondeo(ana, l.id, a2.clave)).eventos
  assert.equal(eventos.find((e) => e.tipo === 'entro').vez, B)
  const p2 = await dos.invitado.sondeo(enlace, inv.id, inv.llave, '', null, '', { vez: C, sigue: true })
  assert.equal(p2.eventos[0].sigue, true)
  assert.equal(p2.eventos[0].yo, inv.id, 'el invitado conserva su lugar')
  assert.ok(dos.invitado.entrar(enlace, 'Otro').id < inv.id, 'nadie nuevo toma su número')
  assert.equal(dos.enlace(luz, l.id).enlace, enlace, 'el mismo enlace, sin sacar a quien ya entró con él')

  // Una pantalla de antes de la 1.50 no trae marca: esa sí se cortaría.
  await entrar(dos, luz, l.id, '', false)
  assert.equal(dos.seCortarian(), 1)
  dos.terminar(ana, l.id)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM llamada_fuera').get().n, 0)
  assert.equal(db.prepare('SELECT grupos FROM llamadas').get().grupos, '')
})

test('la página conserva las conexiones vivas de las mismas páginas y rehace las demás', async () => {
  assert.match(nuevaVez(), /^[0-9a-f]{24}$/)
  const pares = new Map()
  const hecho = []
  const lugares = []
  const crear = (o, llamo) => { const p = { pc: { connectionState: 'new', remoteDescription: null }, vez: o.vez, estado: o.estado }; pares.set(o.id, p); hecho.push(`${llamo ? 'llama' : 'espera'} ${o.id}`); return p }
  const quitar = (id) => { if (pares.delete(id)) hecho.push(`quita ${id}`) }
  const g = crearAguante({ pares: () => pares, crear, quitar, lugares: (l) => lugares.push(l), esperaMs: 60, ofertaMs: 40 })
  const pasos = () => hecho.splice(0)
  const conectar = () => { for (const p of pares.values()) p.pc = { connectionState: 'connected', remoteDescription: {} } }
  const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

  g.hola({ otros: [{ id: 1, vez: A }, { id: 2, vez: B }, { id: 3, vez: C }], lugares: [] })
  assert.deepEqual(pasos(), ['llama 1', 'llama 2', 'llama 3'])
  conectar()
  // Tras reiniciar: 1 ya volvió, 2 todavía no, 3 recargó su página.
  g.hola({ sigue: true, otros: [{ id: 1, vez: A }, { id: 3, vez: 'otra-pagina' }], lugares: [] })
  assert.deepEqual(pasos(), ['quita 3', 'llama 3'])
  assert.equal(lugares.length, 1, 'el audio combinado no se deshace mientras falta alguien')
  g.lugares([{ bocina: 1, personas: [1, 2] }])
  assert.equal(g.entro({ id: 2, vez: B }), true)
  assert.deepEqual(pasos(), [])
  assert.deepEqual(lugares.at(-1), [{ bocina: 1, personas: [1, 2] }])
  // Quien no vuelve sale de la pantalla.
  conectar()
  g.hola({ sigue: true, otros: [{ id: 1, vez: A }, { id: 3, vez: 'otra-pagina' }], lugares: [] })
  assert.deepEqual(pasos(), [])
  await dormir(100)
  assert.deepEqual(pasos(), ['quita 2'])
  // Aquí se había caído y allá no: como no nos llama, llamamos nosotros.
  pares.get(1).pc.connectionState = 'failed'
  assert.equal(g.entro({ id: 1, vez: A }), false)
  assert.deepEqual(pasos(), ['quita 1', 'espera 1'])
  await dormir(80)
  assert.deepEqual(pasos(), ['quita 1', 'llama 1'])
  // Se cayó su internet (el servidor sigue): todo de nuevo, como siempre.
  conectar()
  g.hola({ sigue: false, otros: [{ id: 1, vez: A }], lugares: [] })
  assert.deepEqual(pasos().sort(), ['llama 1', 'quita 1', 'quita 3'])
  g.cerrar()

  const par = marcar({})
  assert.equal(esDeOtra(par, { serie: 'x1' }), false)
  par.remota = 'x1'
  assert.equal(esDeOtra(par, { serie: 'x1' }), false)
  assert.equal(esDeOtra(par, { serie: 'x2' }), true)
  assert.equal(esDeOtra(par, {}), false, 'una página vieja no trae número')
})

test('al apagarse termina lo que ya le habían pedido y no recibe más', async () => {
  const falso = proveedorFalso('x', () => ({ texto: 'ok' }))
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-ana-123' })
  const { servidor, llamadas } = armar({ puerto: 0, host: '127.0.0.1', datos: '.', modo: 'auto', carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }, { db, cabeza: falso, obrero: falso, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const { port } = servidor.address()
  // La actualización del VPS no espera a las llamadas que siguen solas; la app de escritorio sí.
  llamadas.enCurso = () => 2
  llamadas.seCortarian = () => 0
  const ocupado = async (q) => (await (await fetch(`http://127.0.0.1:${port}/api/servidor/ocupado${q}`)).json()).ocupado
  assert.equal(await ocupado(''), 2)
  assert.equal(await ocupado('?llamadas=siguen'), 0)
  // Una petición a medio mandar cuando llega la orden de apagarse.
  const cuerpo = JSON.stringify({ usuario: 'ana', clave: 'clave-ana-123' })
  const respuesta = new Promise((ok, no) => {
    const q = http.request({ port, host: '127.0.0.1', path: '/api/login', method: 'POST', headers: { 'x-mesa': '1', 'content-length': cuerpo.length } }, (r) => { r.resume(); ok(r.statusCode) }).on('error', no)
    q.write(cuerpo.slice(0, 5))
    setTimeout(() => q.end(cuerpo.slice(5)), 250)
  })
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(servidor.aMedias(), 1)
  await apagar(servidor)
  assert.equal(await respuesta, 200)
  assert.equal(servidor.aMedias(), 0)
  await assert.rejects(fetch(`http://127.0.0.1:${port}/api/version`))
  servidor.closeAllConnections()
})

test('la app espera a que vuelva en vez de enseñar el 502, y no toca los errores propios', async () => {
  const pedidos = []
  let caido = true
  const respuesta = (status, tipo) => new Response(tipo ? '{}' : '', { status, headers: tipo ? { 'content-type': tipo } : {} })
  const avisos = []
  globalThis.document = { createElement: () => ({ setAttribute() {}, remove() { avisos.push('quita') } }), body: { append: () => avisos.push('pone') } }
  globalThis.window = { fetch: async (que, o) => { pedidos.push(`${o?.method || 'GET'} ${que}`); return que === '/api/propio' ? respuesta(503, 'application/json') : caido ? respuesta(502) : respuesta(200, 'application/json') } }
  try {
    await import('../public/red.js')
    setTimeout(() => (caido = false), 900)
    const [uno, dos] = await Promise.all([window.fetch('/api/x', { method: 'POST', body: 'hola' }), window.fetch('/api/y')])
    assert.deepEqual([uno.status, dos.status], [200, 200])
    assert.deepEqual(avisos, ['pone', 'quita'], 'un solo aviso')
    assert.equal(pedidos.filter((p) => p === 'POST /api/x').length, 2)
    pedidos.length = 0
    assert.equal((await window.fetch('/api/propio')).status, 503)
    assert.equal(pedidos.length, 1)
  } finally {
    delete globalThis.document
    delete globalThis.window
  }
})
