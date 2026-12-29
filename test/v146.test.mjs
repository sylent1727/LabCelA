// 1.46: qué ve cada persona, «Mis tareas» y empezar una conversación nueva en una ventana.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { crearUsuario } from '../src/auth.js'
import { abrirBase } from '../src/db.js'
import { armar } from '../src/iniciar.js'
import { estadoDeTarea } from '../src/orquestador.js'
import { POR_DEFECTO, SECCIONES, seccionesDe } from '../src/secciones.js'
import { crearTareas, leerTareaClaude, textoCuando } from '../src/tareas.js'
import { crearVentanas } from '../src/ventanas.js'
import { chipsPersona, menuDe } from '../public/puestos-secciones.js'

const uso = { entrada: 1000, salida: 100, cache_lectura: 0, cache_escritura: 0 }
const espera = async (f, ms = 4000) => {
  for (const fin = Date.now() + ms; Date.now() < fin; await new Promise((r) => setTimeout(r, 15))) { const v = await f(); if (v) return v }
  assert.fail('no llegó a tiempo')
}
// guion(p) = qué contesta el obrero cuando ya trabaja (el triaje siempre manda a herramientas).
async function montar(guion = () => ({ texto: 'Listo.\nRESULTADO: bien' }), { grupos = ['conocimiento'], tareas } = {}) {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-146-'))
  const db = abrirBase(':memory:')
  const alta = (usuario, x = {}) => crearUsuario(db, { usuario, nombre: usuario, clave: `clave-${usuario}-12`, ...x })
  const ids = { jefe: alta('jefe', { rol: 'admin', puedeAutorizar: true }), julio: alta('julio', { pc: true }), ana: alta('ana') }
  const pedidos = []
  const obrero = { nombre: 'x', modelo: 'deepseek/deepseek-chat', chat: async (p) => {
    if (p.system.startsWith('Clasifica')) return { texto: JSON.stringify({ ruta: 'herramientas', grupos, skills: [] }), llamadas: [], uso, modelo: 'deepseek/deepseek-chat' }
    pedidos.push(p)
    return { texto: '', llamadas: [], uso, modelo: 'deepseek/deepseek-chat', ...(await guion(p, pedidos.length)) }
  } }
  const a = armar({ puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '', solo_consulta: false }, { db, cabeza: obrero, obrero, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) }, tareas })
  await new Promise((r) => a.servidor.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${a.servidor.address().port}`
  const pedir = async (cookie, metodo, ruta, cuerpo) => {
    const r = await fetch(base + ruta, { method: metodo, headers: { 'x-mesa': '1', ...(cookie ? { cookie } : {}) }, body: cuerpo && JSON.stringify(cuerpo) })
    return { status: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0], cuerpo: await r.json().catch(() => null) }
  }
  const entrar = async (u) => (await pedir(null, 'POST', '/api/login', { usuario: u, clave: `clave-${u}-12` })).cookie
  return { ...a, db, ids, pedidos, pedir, base, jefe: await entrar('jefe'), julio: await entrar('julio'), ana: await entrar('ana'), cerrar: () => { a.servidor.closeAllConnections(); a.servidor.close(); fs.rmSync(datos, { recursive: true, force: true }) } }
}

test('lo que se elige para una persona manda sobre su puesto, y se puede regresar', async (t) => {
  const m = await montar()
  t.after(m.cerrar)
  const poner = (seccion, dar, quien = m.ids.julio, con = m.jefe) => m.pedir(con, 'POST', `/api/admin/usuarios/${quien}/seccion`, { seccion, dar })
  const ve = async () => (await m.pedir(m.julio, 'GET', '/api/yo')).cuerpo
  assert.deepEqual((await ve()).secciones, POR_DEFECTO)
  // El caso de Julio: todo menos Ventanas y Administración, sin puesto y sin ser admin.
  for (const s of SECCIONES) await poner(s, true)
  const todo = await ve()
  assert.deepEqual(todo.secciones, SECCIONES)
  assert.equal(todo.usuario.rol, 'miembro')
  assert.equal(todo.whatsapp_propio, true, 'sigue sin puesto: conserva su WhatsApp')
  const menu = menuDe(todo)
  assert.deepEqual([menu.bots, menu.gastos, menu.tareas, menu.ventanas, menu.admin], [true, true, true, false, false])
  assert.equal((await m.pedir(m.julio, 'GET', '/api/bots')).status, 200)
  assert.equal((await m.pedir(m.julio, 'GET', '/api/admin/gastos')).status, 200)
  for (const r of ['/api/admin/usuarios', '/api/ventanas/mapa']) assert.equal((await m.pedir(m.julio, 'GET', r)).status, 403, r)
  for (const s of ['ventanas', 'admin', 'dev', 'whatsapp', '']) assert.equal((await poner(s, true)).status, 400, s)
  assert.equal((await poner('bots', true, m.ids.julio, m.julio)).status, 403, 'nadie se lo da a sí mismo')
  // En un puesto que solo ve Llamadas, manda lo suyo.
  const { id } = (await m.pedir(m.jefe, 'POST', '/api/admin/puestos', { nombre: 'Ventas', secciones: ['llamadas'] })).cuerpo
  await m.pedir(m.jefe, 'POST', `/api/admin/puestos/${id}/asignar`, { tipo: 'miembro', valor: m.ids.julio, dar: true })
  assert.deepEqual((await ve()).secciones, SECCIONES)
  assert.equal((await poner('bots', false)).cuerpo.secciones.includes('bots_cambiar'), false)
  assert.equal((await m.pedir(m.julio, 'GET', '/api/bots')).status, 403, 'aplica al momento')
  const r = (await poner(null)).cuerpo
  assert.deepEqual([r.propias, r.secciones, r.puestos], [false, ['llamadas'], ['Ventas']])
})

test('Navegador y Mi PC: un solo botón da la sección y el permiso, sin soltar a la persona de su puesto', async (t) => {
  const m = await montar()
  t.after(m.cerrar)
  const poner = async (seccion, dar, quien) => (await m.pedir(m.jefe, 'POST', `/api/admin/usuarios/${quien}/seccion`, { seccion, dar })).cuerpo
  assert.ok(!(await m.pedir(m.jefe, 'GET', '/api/admin/usuarios')).cuerpo.find((u) => u.usuario === 'ana').vista.secciones.includes('pc'), 'sin su permiso no la ve')
  const r = await poner('pc', true, m.ids.ana)
  assert.deepEqual([r.secciones.includes('pc'), r.propias], [true, false])
  assert.equal((await m.pedir(m.ana, 'GET', '/api/yo')).cuerpo.usuario.puede_pc, true)
  assert.deepEqual([(await poner('pc', false, m.ids.ana)).propias, (await m.pedir(m.ana, 'GET', '/api/yo')).cuerpo.usuario.puede_pc], [false, false])
  assert.equal((await poner('pc', true, m.ids.jefe)).propias, false, 'a un admin solo se le pone el permiso')
  const html = chipsPersona({ rol: 'miembro', vista: { secciones: ['llamadas'], propias: true, puestos: ['Ventas'] } }, String)
  assert.match(html, /Volver a lo de su puesto/)
  assert.match(html, /data-ver="bots_cambiar" aria-pressed="false" hidden/)
  assert.doesNotMatch(html, /Ventanas|data-ver="whatsapp"/)
})

test('un puesto ya ajustado no cambia solo; los que seguían como venían ven «Mis tareas»', () => {
  const ruta = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-146b-')), 'mesa.db')
  let db = abrirBase(ruta)
  db.exec(`INSERT INTO puestos (nombre, secciones) VALUES ('Igual', '["llamadas","navegador","pc"]'), ('Ajustado', '["bots","llamadas"]'); PRAGMA user_version = 3`)
  db.close()
  db = abrirBase(ruta)
  assert.deepEqual(db.prepare('SELECT secciones FROM puestos ORDER BY id').all().map((p) => JSON.parse(p.secciones)), [POR_DEFECTO, ['bots', 'llamadas']])
  db.close()
})

test('traer la tarea de Claude Code: nombre, instrucciones y sin contraseñas', () => {
  const r = leerTareaClaude('---\nname: reporte-diario\ndescription: x\n---\n\nEntra a https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd/edit\ncontraseña: Secreta123!\nHaz el reporte.', 'SKILL.md')
  assert.equal(r.nombre, 'Reporte diario')
  assert.match(r.texto, /1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd/, 'la dirección de la hoja sigue completa')
  assert.doesNotMatch(r.texto, /Secreta123|description/)
  assert.equal(r.tapado, true)
  assert.equal(leerTareaClaude('Haz esto.', 'cierre_de_caja.txt').nombre, 'Cierre de caja')
  assert.throws(() => leerTareaClaude('---\nname: x\n---\n'), /no trae instrucciones/)
  assert.deepEqual(estadoDeTarea('Hice todo.\n**RESULTADO:** bien'), { texto: 'Hice todo.', estado: 'bien' })
  assert.equal(estadoDeTarea('Pide entrar.\nRESULTADO: falta_sesión').estado, 'falta_sesion')
  assert.equal(estadoDeTarea('Se me acabó').estado, 'revisar', 'si no lo dice, no se da por hecha')
})

test('corre a su hora una sola vez, no por horas que ya pasaron, y avisa si el servidor no estaba', async () => {
  const db = abrirBase(':memory:')
  const id = crearUsuario(db, { usuario: 'julio', nombre: 'Julio', clave: 'clave-julio-12' })
  let t = Date.parse('2026-12-28T13:00:00Z') // lunes 7:00 en México
  const vistos = []
  const orquestador = { preguntar: async (p) => (vistos.push(p), { texto: 'ok', gasto: 0.01, ruta: 'herramientas', estado: 'bien' }) }
  const tareas = crearTareas({ db, orquestador, ahora: () => t })
  const julio = { id }
  const a = tareas.guardar(julio, { nombre: 'Reporte', texto: 'Haz el reporte', dias: ['lunes', 'miércoles'], horas: ['8:00', '06:00'] })
  assert.equal(a.cuando, 'lunes y miércoles, 06:00 y 08:00')
  assert.deepEqual(a.proxima, { dia: '2026-12-28', hora: '08:00', faltan: 0 })
  const vuelta = async (min) => { t += min * 60000; tareas.revisarHora(); await tareas.terminar(); return vistos.length }
  assert.equal(await vuelta(1), 0, 'las 6:00 ya habían pasado al crearla')
  assert.equal(await vuelta(60), 1)
  assert.equal(await vuelta(1), 1, 'una sola vez')
  assert.equal(vistos[0].conversacionId, tareas.lista(julio).tareas[0].conversacion_id)
  assert.equal(await vuelta(24 * 60), 1, 'martes no toca')
  t = Date.parse('2026-12-30T20:00:00Z') // miércoles 14:00: 6 horas tarde
  assert.equal(await vuelta(0), 1)
  assert.equal(tareas.lista(julio).tareas[0].corridas[0].estado, 'omitida')
  assert.equal(tareas.avisos(julio), 1)
  tareas.vistas(julio)
  assert.equal(tareas.avisos(julio), 0)
  // En pausa o sin la sección, no corre.
  tareas.guardar(julio, { activa: false }, a.id)
  t = Date.parse('2027-01-04T14:00:00Z')
  assert.equal(await vuelta(1), 1)
  tareas.guardar(julio, { activa: true, horas: ['08:30'] }, a.id)
  db.prepare("UPDATE usuarios SET secciones = '[\"llamadas\"]' WHERE id = ?").run(id)
  assert.equal(await vuelta(40), 1)
  assert.equal(textoCuando({ dias: [], horas: [] }), 'solo cuando la corras')
  for (const [c, rx] of [[{ dias: [1] }, /Falta la hora/], [{ dias: [1], horas: ['25:00'] }, /08:30/], [{ texto: '' }, /qué tiene que hacer/], [{ tope_usd: 50 }, /tope/]]) assert.throws(() => tareas.guardar(julio, { nombre: 'Otra', texto: 'Haz algo', ...c }), rx)
  // Si el servidor se apagó a media tarea, no se repite sola.
  db.prepare("INSERT INTO tareas_corridas (tarea_id, inicio) VALUES (?, '2027-01-04 14:00:00')").run(a.id)
  assert.equal(crearTareas({ db, orquestador }).lista(julio).tareas[0].corridas[0].estado, 'cortada')
})

test('se pausa sola después de 5 veces seguidas sin salir', async () => {
  const db = abrirBase(':memory:')
  const julio = { id: crearUsuario(db, { usuario: 'julio', nombre: 'Julio', clave: 'clave-julio-12' }) }
  let t = Date.parse('2026-12-28T13:00:00Z')
  const tareas = crearTareas({ db, orquestador: { preguntar: async () => { throw new Error('se cayó') } }, ahora: () => t })
  tareas.guardar(julio, { nombre: 'Reporte', texto: 'Haz el reporte', dias: [0, 1, 2, 3, 4, 5, 6], horas: ['08:00'] })
  t += 3600000
  for (let i = 0; i < 6; i++, t += 86400000) { tareas.revisarHora(); await tareas.terminar() }
  const [f] = tareas.lista(julio).tareas
  assert.deepEqual([f.activa, f.corridas.length, f.corridas[0].resumen], [false, 5, 'se cayó'])
  assert.match(f.nota, /5 veces seguidas/)
})

test('por la pantalla: cada quien ve las suyas, corre con más pasos, sin plática vieja, y se puede detener', async (t) => {
  let suelta
  const m = await montar(async (p, n) => {
    if (n === 1) return { texto: 'Encontré 3 ventas.\nRESULTADO: bien' }
    await new Promise((r) => (suelta = r))
    return p.sinHerramientas ? { texto: 'Alcancé a ver una página.' } : { llamadas: [{ id: `a${n}`, nombre: 'conocimiento_buscar', args: { consulta: 'x' } }] }
  })
  t.after(m.cerrar)
  const { id } = (await m.pedir(m.julio, 'POST', '/api/tareas', { nombre: 'Ventas', texto: 'Cuenta las ventas de hoy' })).cuerpo
  for (const [metodo, ruta] of [['PUT', ''], ['DELETE', ''], ['POST', '/correr'], ['POST', '/detener']]) assert.equal((await m.pedir(m.ana, metodo, `/api/tareas/${id}${ruta}`, { nombre: 'x' })).status, 404, ruta)
  assert.equal((await m.pedir(m.ana, 'GET', '/api/tareas')).cuerpo.tareas.length, 0)
  const ver = async () => (await m.pedir(m.julio, 'GET', '/api/tareas')).cuerpo.tareas[0]
  assert.equal((await m.pedir(m.julio, 'POST', `/api/tareas/${id}/correr`)).status, 200)
  await m.tareas.terminar()
  const v = await ver()
  assert.deepEqual([v.corridas[0].estado, v.corridas[0].resumen, v.corridas[0].manual], ['bien', 'Encontré 3 ventas.', true])
  const msjs = (await m.pedir(m.julio, 'GET', `/api/conversaciones/${v.conversacion_id}/mensajes`)).cuerpo
  assert.deepEqual(msjs.map((x) => x.texto), ['Cuenta las ventas de hoy', 'Encontré 3 ventas.'])
  assert.match(m.pedidos[0].mensajes[0].texto, /tarea programada de esta persona y corre sola/)
  // Otra vez, y a la mitad la detiene. No lleva lo de la vez pasada.
  await m.pedir(m.julio, 'POST', `/api/tareas/${id}/correr`)
  await espera(() => suelta)
  assert.doesNotMatch(m.pedidos[1].mensajes[0].texto, /3 ventas/)
  assert.equal((await m.pedir(m.julio, 'POST', `/api/tareas/${id}/correr`)).status, 409)
  assert.equal((await fetch(`${m.base}/api/servidor/ocupado`).then((r) => r.json()).catch(() => ({ ocupado: 1 }))).ocupado >= 1, true, 'el servidor no se actualiza a media tarea')
  assert.equal((await ver()).corriendo, true)
  assert.equal((await m.pedir(m.julio, 'DELETE', `/api/tareas/${id}`)).status, 409)
  await m.pedir(m.julio, 'POST', `/api/tareas/${id}/detener`)
  const s = suelta; suelta = null; s()
  await espera(() => suelta); suelta()
  await m.tareas.terminar()
  assert.equal((await ver()).corridas[0].estado, 'detenida')
  assert.equal((await m.pedir(m.julio, 'DELETE', `/api/tareas/${id}`)).status, 200)
  // Sin la sección no hay nada.
  await m.pedir(m.jefe, 'POST', `/api/admin/usuarios/${m.ids.julio}/seccion`, { seccion: 'tareas', dar: false })
  assert.equal((await m.pedir(m.julio, 'GET', '/api/tareas')).status, 403)
})

test('la IA crea la tarea solo con el sí de su dueño; una tarea que corre no puede crear otras', async (t) => {
  const args = { nombre: 'Reporte diario', instrucciones: 'Entra a la hoja de ventas y resume el día.', dias: ['lunes', 'viernes'], horas: ['08:30'] }
  const m = await montar((p) => (p.mensajes.some((x) => x.rol === 'tool') ? { texto: 'Hecho.\nRESULTADO: bien' } : { llamadas: [{ id: 'a', nombre: 'tarea_guardar', args }] }), { grupos: ['tareas'] })
  t.after(m.cerrar)
  const conv = (await m.pedir(m.julio, 'POST', '/api/conversaciones', {})).cuerpo.id
  const preguntar = async (si) => {
    const r = await fetch(`${m.base}/api/conversaciones/${conv}/preguntar`, { method: 'POST', headers: { 'x-mesa': '1', cookie: m.julio }, body: JSON.stringify({ texto: 'crea una tarea que haga mi reporte diario' }) })
    let todo = '', tarjeta = null
    for await (const x of r.body.pipeThrough(new TextDecoderStream())) {
      todo += x
      const c = !tarjeta && /\{"tipo":"aprobacion".*?\}/.exec(todo)
      if (!c) continue
      tarjeta = JSON.parse(c[0])
      assert.equal((await m.pedir(m.jefe, 'POST', `/api/aprobaciones/${tarjeta.id}`, { si: true })).status, 403, 'ni un admin lo autoriza por él')
      await m.pedir(m.julio, 'POST', `/api/aprobaciones/${tarjeta.id}`, { si })
    }
    return tarjeta
  }
  assert.match((await preguntar(false)).descripcion, /Crear la tarea programada «Reporte diario» \(lunes y viernes, 08:30\)[^]*hoja de ventas/)
  const lista = async () => (await m.pedir(m.julio, 'GET', '/api/tareas')).cuerpo.tareas
  assert.equal((await lista()).length, 0)
  await preguntar(true)
  const [creada] = await lista()
  assert.deepEqual([creada.nombre, creada.cuando], ['Reporte diario', 'lunes y viernes, 08:30'])
  m.pedidos.length = 0
  await m.pedir(m.julio, 'POST', `/api/tareas/${creada.id}/correr`)
  await m.tareas.terminar()
  assert.ok(!m.pedidos[0].herramientas.some((h) => h.grupo === 'tareas'))
  assert.equal((await lista()).length, 1)
})

test('una tarea que quiere mandar algo espera el sí y se ve en «Mis tareas»', async (t) => {
  const m = await montar((p) => (p.mensajes.some((x) => x.rol === 'tool') ? { texto: `${p.mensajes.at(-1).texto}\nRESULTADO: bien` } : { llamadas: [{ id: 'a', nombre: 'pc_comando', args: { comando: 'del reporte.txt' } }] }), { grupos: ['pc'], tareas: { esperaSiMs: 60000 } })
  t.after(m.cerrar)
  m.db.prepare('UPDATE usuarios SET puede_autorizar = 1 WHERE id = ?').run(m.ids.julio)
  const { id } = (await m.pedir(m.julio, 'POST', '/api/tareas', { nombre: 'Limpiar', texto: 'Borra el reporte viejo de mi PC' })).cuerpo
  await m.pedir(m.julio, 'POST', `/api/tareas/${id}/correr`)
  const e = await espera(async () => { const x = (await m.pedir(m.julio, 'GET', '/api/tareas')).cuerpo.tareas[0]; return x.espera })
  assert.equal((await m.pedir(m.julio, 'GET', '/api/yo')).cuerpo.tareas, 1)
  await m.pedir(m.julio, 'POST', `/api/aprobaciones/${e.id}`, { si: false })
  await m.tareas.terminar()
  assert.match((await m.pedir(m.julio, 'GET', '/api/tareas')).cuerpo.tareas[0].corridas[0].resumen, /NO aprobó/)
})

// ---------- conversación nueva en una ventana (lo que pidió David) ----------
const LIBRE = 'Listo.\n\n────\n❯ \n────\n  ? for shortcuts'
function ventana({ programa = 'claude', pantalla = LIBRE } = {}) {
  const db = abrirBase(':memory:')
  let t = Date.parse('2026-12-29T16:00:00Z')
  const usuario = { id: crearUsuario(db, { usuario: 'david', nombre: 'David', clave: 'clave-david-12', rol: 'admin' }), nombre: 'David', usuario: 'david' }
  const vs = crearVentanas({ db, ahora: () => t })
  const agente = { id: 1, nombre: 'mesa' }
  const m = { db, vs, usuario, programa, pantalla, pasa: (ms) => (t += ms) }
  m.sync = (extra = {}) => vs.sync(agente, { ventanas: [{ pane: '7', sesion: 't-obra', ventana: 'bash', carpeta: '/home/mesa/obra', programa: m.programa, ancho: 80, alto: 24 }], pantallas: { 7: { texto: m.pantalla } }, ...extra }).ordenes.map((o) => o.valor)
  m.sync({ chats: { 7: { reinicio: true, mensajes: [{ id: 'a', quien: 'persona', texto: 'Arma el presupuesto', hora: '2026-12-29T15:00:00.000Z' }, { id: 'b', quien: 'claude', texto: 'Quedó en presupuesto.xlsx; falta Q-2534.', hora: '2026-12-29T15:01:00.000Z' }] } } })
  return m
}

test('conversación nueva con Claude cerrado: lo abre limpio y manda el resumen cuando ya está listo', () => {
  const m = ventana({ programa: 'bash', pantalla: 'mesa@vps:~/obra$' })
  assert.match(m.vs.recienteDe(1, '7').texto, /Arma el presupuesto[^]*Claude: Quedó en presupuesto\.xlsx/)
  m.vs.conversacionNueva(m.usuario, 1, '7', { resumen: 'El presupuesto está en presupuesto.xlsx.', pedido: 'Haz el contrato' })
  assert.deepEqual(m.sync(), ['claude', 'Enter'], 'sin --continue: no lee lo de antes')
  assert.throws(() => m.vs.conversacionNueva(m.usuario, 1, '7', {}), /Ya se está abriendo/)
  assert.equal(m.vs.chat(1, '7', { usuarioId: m.usuario.id }).empezando, true)
  Object.assign(m, { programa: 'claude', pantalla: 'Cargando…' })
  m.pasa(8000)
  assert.deepEqual(m.sync(), [], 'todavía no se ve su caja')
  m.pantalla = LIBRE
  assert.deepEqual(m.sync(), [])
  m.pasa(5000)
  const [texto, enter] = m.sync()
  assert.equal(enter, 'Enter')
  assert.match(texto, /^Conversación nueva\.[^]*presupuesto\.xlsx\.[^]*Lo que quiero ahora:\nHaz el contrato$/)
  assert.deepEqual(m.sync(), [], 'una sola vez')
  const { mensajes } = m.vs.chat(1, '7', {})
  assert.deepEqual(mensajes.map((x) => x.quien), ['persona', 'claude', 'aviso'], 'lo de antes se sigue viendo')
})

test('conversación nueva con Claude abierto: /clear solo si está libre y nadie dejó algo escrito', () => {
  const m = ventana()
  const intenta = (pantalla) => { m.pantalla = pantalla; m.sync(); return () => m.vs.conversacionNueva(m.usuario, 1, '7', { pedido: 'Sigue' }) }
  assert.throws(intenta('· Pensando… (12s · esc to interrupt)\n❯ '), /está trabajando/)
  assert.throws(intenta('¿Permites?\n❯ 1. Yes\n  2. No'), /preguntando algo/)
  assert.throws(intenta('────\n❯ borra lo de ayer\n────'), /escrito sin mandar/)
  assert.deepEqual(m.sync(), [])
  intenta('────\n❯ \x1b[7mh\x1b[0;2maz el reporte\x1b[0m\n────')() // sugerencia tenue de Claude Code: no es de nadie
  assert.deepEqual(m.sync(), ['/clear', 'Enter'])
  m.pasa(3500)
  assert.deepEqual(m.sync(), ['Sigue', 'Enter'], 'sin resumen va solo lo que se pidió')
})

test('si Claude no abre bien, el mensaje regresa a quien lo escribió', () => {
  const m = ventana({ programa: 'bash', pantalla: '$' })
  m.vs.conversacionNueva(m.usuario, 1, '7', { pedido: 'Haz el contrato' })
  m.sync()
  m.pasa(95000)
  assert.deepEqual(m.sync(), [])
  assert.equal(m.vs.chat(1, '7', { usuarioId: 999 }).regresa, undefined)
  assert.equal(m.vs.chat(1, '7', { usuarioId: m.usuario.id }).regresa, 'Haz el contrato')
  assert.equal(m.vs.chat(1, '7', { usuarioId: m.usuario.id }).regresa, undefined)
})
