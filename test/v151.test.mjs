// 1.51: compartir UN grupo de WhatsApp para que otras personas (y su IA) lo consulten, sin darles nada más.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { crearUsuario } from '../src/auth.js'
import { abrirBase } from '../src/db.js'
import { HERRAMIENTAS, herramientasPara } from '../src/herramientas.js'
import { armar } from '../src/iniciar.js'
import { crearGestorNavegador } from '../src/navegador.js'
import { conMesPrimero, crearWhatsApp, fechaDeMensaje } from '../src/whatsapp.js'

const uso = { entrada: 0, salida: 0, cache_lectura: 0, cache_escritura: 0 }
const persona = (db, id) => db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id)
const alta = (db, usuario, rol = 'miembro') => crearUsuario(db, { usuario, nombre: usuario, clave: `clave-${usuario}-12`, rol })
const ddmm = (haceDias) => {
  const f = new Date(Date.now() - haceDias * 86400000)
  return `${f.getDate()}/${f.getMonth() + 1}/${f.getFullYear()}`
}

test('la fecha de un mensaje, con el día o el mes primero', () => {
  const f = (t, m) => { const n = fechaDeMensaje(t, m); return n ? new Date(n).toDateString() : 0 }
  assert.equal(f('[10:15 a. m., 4/12/2026] Juan: hola'), new Date(2026, 11, 4).toDateString())
  assert.equal(f('[10:15 AM, 12/4/2026] Juan: hola', true), new Date(2026, 11, 4).toDateString())
  assert.equal(f('hola 4/12/2026'), 0)
  assert.equal(conMesPrimero(['[10:15, 12/28/2026] A: x']), true)
  assert.equal(conMesPrimero(['[10:15, 28/12/2026] A: 1/20/2026']), false)
})

test('quién comparte, quién lee y qué herramientas le tocan', async (t) => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-151-'))
  const db = abrirBase(':memory:')
  const [jefe, julio, ana, luis] = [alta(db, 'jefe', 'admin'), alta(db, 'julio'), alta(db, 'ana'), alta(db, 'luis')]
  const ventas = Number(db.prepare("INSERT INTO puestos (nombre, whatsapp) VALUES ('Ventas', 1)").run().lastInsertRowid)
  for (const id of [luis, ana]) db.prepare('INSERT INTO puesto_miembros (puesto_id, usuario_id) VALUES (?, ?)').run(ventas, id)
  const pagina = { url: () => 'https://web.whatsapp.com/', waitForTimeout: async () => {}, getByRole: () => ({ count: async () => 0 }), locator: (s) => ({ count: async () => (s === '#pane-side' ? 1 : 0) }), evaluate: async () => [] }
  const nav = { pagina: async () => pagina, borrarPerfil: async () => {}, cerrar: async () => {} }
  const real = crearWhatsApp({ db, navegador: nav })
  // Compartir de verdad abre el grupo para comprobarlo (eso va en la prueba con navegador): aquí se guarda directo.
  const wa = { ...real, async compartir(o, chat, dueno, quienes) { await real.compartir(o, chat, dueno, []); for (const q of quienes) db.prepare('INSERT INTO whatsapp_compartidos (clave, puesto_id, dueno_id, chat, usuario_id) VALUES (?, ?, ?, ?, ?)').run(real.claveDe(o), typeof o.id === 'string' ? null : o.id, dueno, chat, q) } }
  const sistemas = []
  const falso = { nombre: 'x', modelo: 'x', chat: async (p) => (sistemas.push(JSON.stringify(p)), { texto: '{}', llamadas: [], uso }) }
  const { servidor } = armar({ puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }, { db, cabeza: falso, obrero: falso, navegador: nav, whatsapp: wa })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  t.after(() => { servidor.closeAllConnections(); servidor.close(); fs.rmSync(datos, { recursive: true, force: true }) })
  const pedir = async (metodo, ruta, cookie, cuerpo) => {
    const r = await fetch(`http://127.0.0.1:${servidor.address().port}${ruta}`, { method: metodo, headers: { 'x-mesa': '1', ...(cookie ? { cookie } : {}) }, body: cuerpo && JSON.stringify(cuerpo) })
    return { status: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0], cuerpo: await r.json().catch(() => null) }
  }
  const entrar = async (u) => (await pedir('POST', '/api/login', null, { usuario: u, clave: `clave-${u}-12` })).cookie
  const [cJefe, cJulio, cLuis] = [await entrar('jefe'), await entrar('julio'), await entrar('luis')]

  // El administrador tiene en la pestaña los puestos y además el suyo.
  assert.deepEqual((await pedir('GET', '/api/whatsapp/puestos', cJefe)).cuerpo.map((p) => p.id), [ventas, 'propio'])
  assert.equal(real.permitido(persona(db, jefe), 'propio').id, `wa:${jefe}`)
  assert.throws(() => real.permitido(persona(db, luis), 'propio'), /No tienes acceso/, 'con puesto, solo el del puesto')

  // El de un puesto lo comparte un administrador; el propio, su dueño.
  assert.equal((await pedir('POST', `/api/whatsapp/${ventas}/compartir`, cLuis, { chat: 'Horas Extras', personas: [julio] })).status, 403)
  assert.equal((await pedir('POST', '/api/whatsapp/mio/compartir', cJefe, { chat: 'Horas Extras', personas: [julio] })).status, 400, 'el del panel Navegador no se comparte')
  assert.deepEqual(real.compartidosCon(persona(db, julio)), [])
  assert.equal((await pedir('POST', '/api/whatsapp/propio/compartir', cJefe, { chat: 'Horas Extras', personas: [julio, jefe, 999] })).cuerpo.personas, 1)
  const lista = (await pedir('GET', '/api/whatsapp/propio/compartir?chat=Horas%20Extras', cJefe)).cuerpo.personas
  assert.deepEqual(lista.map((x) => [x.nombre, x.tiene]), [['ana', false], ['julio', true], ['luis', false]])
  assert.deepEqual(real.compartidosCon(persona(db, julio)).map((x) => [x.chat, x.de]), [['Horas Extras', 'jefe']])
  assert.equal((await pedir('GET', '/api/whatsapp/propio/chats', cJulio)).cuerpo.length, 0, 'el suyo, no el del jefe')
  assert.equal((await pedir('GET', `/api/whatsapp/wa:${jefe}/chats`, cJulio)).status, 403, 'los demás chats siguen cerrados')
  await assert.rejects(real.leerCompartido(persona(db, julio), 'Gerencia', 7), /No le han compartido el grupo «Gerencia». Tiene: «Horas Extras»/)
  await assert.rejects(real.leerCompartido(persona(db, ana), 'Horas Extras', 7), /No le han compartido/)

  // Herramientas: con un grupo compartido se agrega leerlo; sin WhatsApp propio, es lo único.
  const nombres = (x) => herramientasPara({ puede_navegador: 0 }, ['whatsapp'], x).map((h) => h.nombre)
  assert.deepEqual(nombres({ wa_compartidos: 1 }), ['whatsapp_grupo_compartido'])
  assert.deepEqual(nombres({ wa_mio: true }), ['whatsapp_chats', 'whatsapp_leer', 'whatsapp_buscar_mensajes', 'whatsapp_enviar'])
  assert.equal(nombres({ wa_mio: true, wa_compartidos: 2 }).length, 5)
  assert.deepEqual(nombres({}), [])

  // La IA de Julio sabe que lo tiene; la de los demás no.
  const preguntar = async (c) => { sistemas.length = 0; const conv = (await pedir('POST', '/api/conversaciones', c, {})).cuerpo.id; await fetch(`http://127.0.0.1:${servidor.address().port}/api/conversaciones/${conv}/preguntar`, { method: 'POST', headers: { 'x-mesa': '1', cookie: c }, body: JSON.stringify({ texto: 'cuantas horas extras lleva carolina' }) }).then((r) => r.text()); return sistemas.join('\n') }
  assert.match(await preguntar(cJulio), /Grupos de WhatsApp que le compartieron para consultar: «Horas Extras» \(de jefe\)/)
  assert.doesNotMatch(await preguntar(cLuis), /Horas Extras/)

  // Quitarlo, y cerrar el WhatsApp de donde salía, lo cortan al momento.
  await pedir('POST', '/api/whatsapp/propio/compartir', cJefe, { chat: 'Horas Extras', personas: [] })
  assert.deepEqual(real.compartidosCon(persona(db, julio)), [])
  await pedir('POST', `/api/whatsapp/${ventas}/compartir`, cJefe, { chat: 'Avisos', personas: [julio] })
  assert.equal(real.compartidosCon(persona(db, julio))[0].de, 'Ventas')
  db.prepare('UPDATE puestos SET whatsapp = 0 WHERE id = ?').run(ventas)
  assert.deepEqual(real.compartidosCon(persona(db, julio)), [], 'el puesto dejó de usar WhatsApp')
  db.prepare('UPDATE puestos SET whatsapp = 1 WHERE id = ?').run(ventas)
  await real.desvincular(ventas)
  assert.deepEqual(real.compartidosCon(persona(db, julio)), [], 'el siguiente teléfono puede ser otro')
})

test('preguntar varias veces si ya cargó no hace fila', async () => {
  const db = abrirBase(':memory:')
  const id = Number(db.prepare("INSERT INTO puestos (nombre, whatsapp) VALUES ('Ventas', 1)").run().lastInsertRowid)
  let veces = 0
  const pagina = { url: () => 'https://web.whatsapp.com/', waitForTimeout: async () => {}, getByRole: () => ({ count: async () => 0 }), locator: (s) => ({ count: async () => (s === '#pane-side' ? 1 : 0) }) }
  const wa = crearWhatsApp({ db, navegador: { pagina: async () => (veces++, await new Promise((r) => setTimeout(r, 40)), pagina) } })
  assert.deepEqual(await Promise.all([1, 2, 3, 4, 5].map(() => wa.estado(id))), Array(5).fill('vinculado'))
  assert.equal(veces, 1)
  // Desde 1.53.2 la siguiente contesta de memoria, pero igual vuelve a preguntar por detrás.
  assert.equal(await wa.estado(id), 'vinculado')
  await new Promise((r) => setTimeout(r, 80))
  assert.equal(veces, 2, 'la siguiente vez sí vuelve a preguntar')
  // Un clic atrasado no se da: la página ya pudo ser otra.
  const clics = []
  pagina.mouse = { click: async (x, y) => clics.push([x, y]) }
  await wa.clic(id, 5, 6)
  const ahora = Date.now
  const tarde = wa.clic(id, 7, 8)
  Date.now = () => ahora() + 5000
  try { await assert.rejects(tarde, /vuelve a hacer clic/) } finally { Date.now = ahora }
  assert.deepEqual(clics, [[5, 6]])
})

test('con navegador real: solo grupos, sube hasta la fecha pedida y nunca abre otro chat', { skip: process.env.MESA_PRUEBA_NAVEGADOR !== '1' }, async (t) => {
  // Imita WhatsApp Web: la plática trae 12 mensajes y va cargando los anteriores al subir (y quita los de abajo).
  const todos = Array.from({ length: 60 }, (_, i) => [`[10:15, ${ddmm(29 - Math.floor(i / 2))}] ${i % 2 ? 'Carolina' : 'Pedro'}: `, `reporte ${i + 1}`])
  const html = `<!doctype html><meta charset="utf-8"><body>
    <div id="side"><div contenteditable="true"></div></div>
    <div id="pane-side">${['Horas Extras', 'Horas Extras Norte', 'Carolina'].map((n) => `<div role="listitem"><span title="${n}">${n}</span></div>`).join('')}</div>
    <div id="donde"></div>
    <script>
      const todos = ${JSON.stringify(todos)}
      document.querySelectorAll('#pane-side span[title]').forEach((s) => s.addEventListener('click', () => {
        const grupo = s.title !== 'Carolina'
        document.getElementById('donde').innerHTML = '<div id="main"><header><span title="' + s.title + '">' + s.title + '</span>' + (grupo ? '<div>info. del grupo</div>' : '') + '</header><div class="caja" style="height:200px;overflow-y:auto"></div><footer><div contenteditable="true"></div></footer></div>'
        const caja = document.querySelector('.caja')
        let desde = todos.length - 12
        const pintar = () => {
          caja.innerHTML = ''
          for (const [pre, texto] of todos.slice(desde, desde + 24)) {
            const d = document.createElement('div')
            d.style.height = '40px'
            d.setAttribute('data-pre-plain-text', pre)
            d.innerHTML = '<span class="selectable-text"></span>'
            d.firstChild.textContent = s.title + ' ' + texto
            caja.appendChild(d)
          }
        }
        pintar()
        caja.scrollTop = 9999
        caja.addEventListener('scroll', () => { if (caja.scrollTop < 5 && desde > 0) setTimeout(() => { desde = Math.max(0, desde - 10); pintar(); caja.scrollTop = 200 }, 150) })
      }))
    </script>`
  const pagina = http.createServer((req, res) => (res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }), res.end(html)))
  await new Promise((r) => pagina.listen(0, '127.0.0.1', r))
  const db = abrirBase(':memory:')
  const [jefe, julio] = [alta(db, 'jefe', 'admin'), alta(db, 'julio')]
  const nav = crearGestorNavegador({ carpetaDatos: fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-151n-')), canal: 'msedge', sinVentana: true })
  t.after(async () => { await nav.cerrarTodo?.(); pagina.closeAllConnections(); pagina.close() })
  const wa = crearWhatsApp({ db, navegador: nav, url: `http://127.0.0.1:${pagina.address().port}/` })
  const suyo = wa.permitido(persona(db, jefe), 'propio')
  await assert.rejects(wa.compartir(suyo, 'Carolina', jefe, [julio]), /un grupo/, 'una plática con una persona no se comparte')
  await assert.rejects(wa.compartir(suyo, 'Horas', jefe, [julio]), /No encontré/, 'ni uno que solo se parezca')
  await wa.compartir(suyo, 'Horas Extras', jefe, [julio])
  const u = persona(db, julio)
  const r = await wa.leerCompartido(u, 'horas extras', 14)
  assert.equal(r.completo, true)
  assert.ok(r.mensajes.every((m) => /: Horas Extras reporte \d+$/.test(m)), 'solo de ese grupo')
  const n = r.mensajes.map((m) => Number(/(\d+)$/.exec(m)[1]))
  assert.deepEqual(n, Array.from({ length: n.length }, (_, i) => 60 - n.length + 1 + i), 'en orden, sin huecos ni repetidos')
  assert.ok(n.length >= 28 && n.length <= 32, `14 días = ${n.length} mensajes`)
  const todo = await wa.leerCompartido(u, 'Horas Extras', 60)
  assert.deepEqual([todo.completo, todo.mensajes.length], [false, 60], 'dice que no llegó hasta la fecha')
  const h = HERRAMIENTAS.find((x) => x.nombre === 'whatsapp_grupo_compartido')
  assert.match(await h.ejecutar({ grupo: 'Horas Extras', dias: 60 }, { db, usuario: u, whatsapp: wa }), /60 mensajes .*OJO: WhatsApp solo dejó ver desde/)
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM bitacora WHERE accion = 'whatsapp_grupo_leido'").get().n, 1, 'queda en la bitácora')
})
