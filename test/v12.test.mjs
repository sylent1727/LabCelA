// Versión 1.2: puestos (WhatsApp compartido, herencia de conocimiento/skills/apps), resumen al iniciar sesión,
// apps de la empresa por API.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { abrirBase } from '../src/db.js'
import { armar } from '../src/iniciar.js'
import { crearWhatsApp } from '../src/whatsapp.js'
import { herramientasPara, HERRAMIENTAS } from '../src/herramientas.js'
import { paquetesDe } from '../src/conocimiento.js'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-'))

// WhatsApp falso: los permisos son los reales (por puesto); la página de WhatsApp se simula.
function waFalso(db) {
  const real = crearWhatsApp({ db, navegador: {} })
  const registro = { enviados: [], chats: 0 }
  return {
    registro,
    puestosDe: real.puestosDe,
    permitido: real.permitido,
    permitidoLeer: real.permitido,
    estado: async () => 'vinculado',
    chats: async () => {
      registro.chats++
      return [
        { nombre: 'Sucursal Centro', hora: '10:15', noLeidos: 2, ultimo: '¿Autorizan el cambio de pantalla del cliente?' },
        { nombre: 'Gerencia', hora: 'ayer', noLeidos: 0, ultimo: 'Quedamos en revisar inventario el lunes' },
      ]
    },
    leer: async (id, chat) => [`[10:15, 4/12/2026] Juan: ¿Autorizan el cambio de pantalla? (${chat})`],
    enviar: async (id, chat, texto) => {
      registro.enviados.push({ id, chat, texto })
      return `Enviado a «${chat}».`
    },
    desvincular: async () => {},
  }
}

async function arrancar(extra = {}) {
  const config = { puerto: 0, host: '127.0.0.1', datos: tmp(), navegador: {}, precios: {}, instrucciones: '' }
  const db = abrirBase(':memory:')
  const whatsapp = waFalso(db)
  const r = armar(config, { db, navegador: {}, whatsapp, ...extra })
  await new Promise((ok) => r.servidor.listen(0, '127.0.0.1', ok))
  const url = `http://127.0.0.1:${r.servidor.address().port}`
  const pedir = (metodo, ruta, cuerpo, cookie) =>
    fetch(url + ruta, {
      method: metodo,
      headers: { 'content-type': 'application/json', 'x-mesa': '1', ...(cookie ? { cookie } : {}) },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    })
  const entrar = async (usuario, clave) => (await pedir('POST', '/api/login', { usuario, clave })).headers.get('set-cookie').split(';')[0]
  await pedir('POST', '/api/instalacion', { codigo: r.instalacion.codigo, usuario: 'dev', nombre: 'Dev', clave: 'clave-dev-123' })
  const cDev = await entrar('dev', 'clave-dev-123')
  await pedir('PUT', '/api/dev/ajustes', { modo_prueba: true }, cDev)
  for (const [u, n] of [['luis', 'Luis'], ['maria', 'María']]) await pedir('POST', '/api/admin/usuarios', { usuario: u, nombre: n, clave: `clave-${u}-123`, rol: 'miembro' }, cDev)
  const id = (u) => db.prepare('SELECT id FROM usuarios WHERE usuario = ?').get(u).id
  return { ...r, db, whatsapp, pedir, entrar, cDev, id, cerrar: () => r.servidor.close() }
}

test('puestos: WhatsApp compartido solo para el puesto, herencia de conocimiento, enviar queda en bitácora', async () => {
  const s = await arrancar()
  try {
    const { pedir, cDev, id, db } = s
    const puesto = await (await pedir('POST', '/api/admin/puestos', { nombre: 'Supervisor de sucursales', descripcion: '5 personas' }, cDev)).json()
    const paq = await (await pedir('POST', '/api/admin/paquetes', { nombre: 'SUBS', descripcion: 'x' }, cDev)).json()
    await pedir('POST', `/api/admin/puestos/${puesto.id}/asignar`, { tipo: 'miembro', valor: id('luis'), dar: true }, cDev)
    await pedir('POST', `/api/admin/puestos/${puesto.id}/asignar`, { tipo: 'paquete', valor: paq.id, dar: true }, cDev)
    assert.equal((await pedir('POST', `/api/admin/puestos/${puesto.id}/asignar`, { tipo: 'otra', valor: 1, dar: true }, cDev)).status, 400)

    const lista = await (await pedir('GET', '/api/admin/puestos', null, cDev)).json()
    assert.deepEqual(lista.puestos[0].miembros, [id('luis')])

    // Luis hereda el paquete del puesto; María no.
    assert.deepEqual(paquetesDe(db, { id: id('luis'), rol: 'miembro' }).map((p) => p.nombre), ['SUBS'])
    assert.equal(paquetesDe(db, { id: id('maria'), rol: 'miembro' }).length, 0)

    const cLuis = await s.entrar('luis', 'clave-luis-123')
    const cMaria = await s.entrar('maria', 'clave-maria-123')
    const yoLuis = await (await pedir('GET', '/api/yo', null, cLuis)).json()
    assert.equal(yoLuis.whatsapp, 1)
    assert.equal(yoLuis.puestos[0].nombre, 'Supervisor de sucursales')
    assert.equal((await (await pedir('GET', '/api/yo', null, cMaria)).json()).whatsapp, 0)

    const chats = await (await pedir('GET', `/api/whatsapp/${puesto.id}/chats`, null, cLuis)).json()
    assert.equal(chats[0].noLeidos, 2)
    assert.equal((await pedir('GET', `/api/whatsapp/${puesto.id}/chats`, null, cMaria)).status, 403, 'otra persona no ve el WhatsApp del puesto')
    assert.equal((await pedir('POST', `/api/admin/puestos`, { nombre: 'X' }, cLuis)).status, 403, 'un miembro no crea puestos')

    const borrador = await (await pedir('POST', `/api/whatsapp/${puesto.id}/redactar`, { chat: 'Sucursal Centro', indicaciones: 'di que sí' }, cLuis)).json()
    assert.ok(borrador.borrador, 'redacta un borrador')
    assert.equal(s.whatsapp.registro.enviados.length, 0, 'redactar NO envía')
    assert.equal((await pedir('POST', `/api/whatsapp/${puesto.id}/enviar`, { chat: 'Sucursal Centro', texto: '' }, cLuis)).status, 400)
    const env = await pedir('POST', `/api/whatsapp/${puesto.id}/enviar`, { chat: 'Sucursal Centro', texto: 'Sí, autorizado' }, cLuis)
    assert.equal(env.status, 200)
    assert.deepEqual(s.whatsapp.registro.enviados[0], { id: puesto.id, chat: 'Sucursal Centro', texto: 'Sí, autorizado' })
    assert.match(db.prepare("SELECT detalle FROM bitacora WHERE accion = 'whatsapp_enviado'").get().detalle, /Sucursal Centro: Sí, autorizado/)
    assert.equal((await pedir('POST', `/api/whatsapp/${puesto.id}/desvincular`, {}, cLuis)).status, 403, 'solo el admin cierra la sesión del puesto')
  } finally {
    s.cerrar()
  }
})

test('resumen al iniciar sesión: usa la lista (no abre chats), se guarda ~20 min y se puede forzar', async () => {
  const s = await arrancar()
  try {
    const { pedir, cDev, id } = s
    const puesto = await (await pedir('POST', '/api/admin/puestos', { nombre: 'Victoria' }, cDev)).json()
    await pedir('POST', `/api/admin/puestos/${puesto.id}/asignar`, { tipo: 'miembro', valor: id('luis'), dar: true }, cDev)
    const cLuis = await s.entrar('luis', 'clave-luis-123')
    const r1 = await (await pedir('GET', '/api/whatsapp/resumen', null, cLuis)).json()
    assert.equal(r1.length, 1)
    assert.equal(r1[0].puesto, 'Victoria')
    assert.equal(r1[0].pendientes, 1)
    assert.ok(r1[0].resumen)
    assert.equal(s.whatsapp.registro.chats, 1)
    await pedir('GET', '/api/whatsapp/resumen', null, cLuis)
    assert.equal(s.whatsapp.registro.chats, 1, 'la segunda vez usa el resumen guardado')
    await pedir('GET', '/api/whatsapp/resumen?nuevo=1', null, cLuis)
    assert.equal(s.whatsapp.registro.chats, 2, 'actualizar lo rehace')
    const cMaria = await s.entrar('maria', 'clave-maria-123')
    assert.deepEqual(await (await pedir('GET', '/api/whatsapp/resumen', null, cMaria)).json(), [])
    assert.ok(s.db.prepare("SELECT 1 FROM consumo WHERE papel = 'whatsapp'").get(), 'el resumen cuenta en el consumo')
  } finally {
    s.cerrar()
  }
})

test('apps de la empresa: credencial cifrada, solo rutas dentro de la base, escritura con permiso, por puesto', async () => {
  let recibido = null
  const app = http.createServer((req, res) => {
    recibido = { metodo: req.method, url: req.url, auth: req.headers['x-api-key'] }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ productos: [{ nombre: 'Pantalla A15', existencias: 3 }] }))
  })
  await new Promise((ok) => app.listen(0, '127.0.0.1', ok))
  const base = `http://127.0.0.1:${app.address().port}/api`
  const s = await arrancar()
  try {
    const { pedir, cDev, id, conectores, db } = s
    const r = await pedir('POST', '/api/dev/conectores', { nombre: 'Inventario', base_url: base, cabecera: 'x-api-key', credencial: 'secreto-inventario-9876', descripcion: 'Existencias', documentacion: 'GET /productos?buscar=texto' }, cDev)
    const { id: appId } = await r.json()
    assert.equal((await pedir('POST', '/api/dev/conectores', { nombre: 'Mala', base_url: 'ftp://x' }, cDev)).status, 400)

    const lista = await (await pedir('GET', '/api/dev/conectores', null, cDev)).json()
    assert.equal(lista[0].credencial, '···9876', 'la credencial nunca sale completa')
    assert.ok(!JSON.stringify(db.prepare('SELECT * FROM conectores').all()).includes('secreto-inventario'), 'se guarda cifrada')

    const prueba = await (await pedir('POST', `/api/dev/conectores/${appId}/probar`, { ruta: '/productos' }, cDev)).json()
    assert.equal(prueba.estado, 200)
    assert.deepEqual(recibido, { metodo: 'GET', url: '/api/productos', auth: 'secreto-inventario-9876' })

    const luis = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id('luis'))
    await assert.rejects(conectores.consultar(luis, { conector: 'Inventario', ruta: '/productos' }), /No tienes la app/, 'sin puesto no la tiene')
    assert.equal(herramientasPara(luis, ['apis'], { apis: conectores.de(luis).length }).length, 0)

    const puesto = await (await pedir('POST', '/api/admin/puestos', { nombre: 'Almacén', whatsapp: false }, cDev)).json()
    await pedir('POST', `/api/admin/puestos/${puesto.id}/asignar`, { tipo: 'miembro', valor: id('luis'), dar: true }, cDev)
    await pedir('POST', `/api/admin/puestos/${puesto.id}/asignar`, { tipo: 'conector', valor: appId, dar: true }, cDev)
    assert.match(await conectores.consultar(luis, { conector: 'inventario', ruta: '/productos?buscar=A15' }), /HTTP 200[\s\S]*Pantalla A15/)
    assert.equal(recibido.url, '/api/productos?buscar=A15')
    assert.deepEqual(herramientasPara(luis, ['apis'], { apis: 1 }).map((h) => h.nombre), ['api_consultar', 'api_sumar'])

    await assert.rejects(conectores.consultar(luis, { conector: 'Inventario', ruta: '/../secreto' }), /sale de la dirección/)
    await assert.rejects(conectores.consultar(luis, { conector: 'Inventario', ruta: 'http://otro.ejemplo/x' }), /sale de la dirección/)
    await assert.rejects(conectores.consultar(luis, { conector: 'Inventario', metodo: 'DELETE', ruta: '/productos/1' }), /solo lectura/)

    // La herramienta pide el sí para escribir, no para leer.
    const h = HERRAMIENTAS.find((x) => x.nombre === 'api_consultar')
    const ctx = { conectores }
    assert.equal(await h.peligro({ conector: 'Inventario', metodo: 'GET', ruta: '/productos' }, ctx), null)
    assert.match(await h.peligro({ conector: 'Inventario', metodo: 'POST', ruta: '/productos' }, ctx), /Cambiar datos/)
    // WhatsApp: enviar siempre pide el sí.
    assert.match(await HERRAMIENTAS.find((x) => x.nombre === 'whatsapp_enviar').peligro({ chat: 'Gerencia', texto: 'hola' }), /Gerencia/)
    // Sin WhatsApp en el puesto ni navegador, no hay herramientas de WhatsApp (1.32.7: con navegador, su WhatsApp propio).
    assert.equal(herramientasPara({ ...luis, puede_navegador: false }, ['whatsapp'], { whatsapp: 0 }).length, 0)
    assert.equal(herramientasPara({ ...luis, puede_navegador: true }, ['whatsapp'], { whatsapp: 0 }).length, 4)
  } finally {
    s.cerrar()
    app.close()
  }
})

// WhatsApp con navegador real contra una página que imita WhatsApp Web. Solo con MESA_PRUEBA_NAVEGADOR=1.
test('whatsapp con navegador real: lista, no leídos, leer y enviar', { skip: process.env.MESA_PRUEBA_NAVEGADOR !== '1' }, async () => {
  const { crearGestorNavegador } = await import('../src/navegador.js')
  const html = `<!doctype html><meta charset="utf-8"><body>
    <div id="side"><div contenteditable="true"></div></div>
    <div id="pane-side">
      <div role="listitem"><span title="Sucursal Centro">Sucursal Centro</span><div>10:15</div><div>¿Autorizan el cambio?</div><span aria-label="2 mensajes no leídos">2</span></div>
      <div role="listitem"><span title="Gerencia">Gerencia</span><div>ayer</div><div>Revisar inventario el lunes</div></div>
    </div>
    <div id="donde"></div>
    <script>
      const historial = {}
      document.querySelectorAll('#pane-side span[title]').forEach((s) => s.addEventListener('click', () => {
        const chat = s.title
        historial[chat] ||= [['[10:15, 4/12/2026] Juan: ', '¿Autorizan el cambio de ' + chat + '?']]
        document.getElementById('donde').innerHTML = '<div id="main"><header><span title="' + chat + '">' + chat + '</span></header>' +
          '<div class="msjs"></div><footer><div contenteditable="true" id="caja"></div></footer></div>'
        const pintar = () => {
          const caja = document.querySelector('.msjs')
          caja.innerHTML = ''
          for (const [pre, t] of historial[chat]) {
            const d = document.createElement('div')
            d.setAttribute('data-pre-plain-text', pre)
            d.innerHTML = '<span class="selectable-text"></span>'
            d.firstChild.textContent = t
            caja.appendChild(d)
          }
        }
        pintar()
        document.getElementById('caja').addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            historial[chat].push(['[10:16, 4/12/2026] Yo: ', e.target.innerText])
            e.target.innerText = ''
            e.preventDefault()
            pintar()
          }
        })
      }))
    </script>`
  const pagina = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(html)
  })
  await new Promise((r) => pagina.listen(0, '127.0.0.1', r))
  const db = abrirBase(':memory:')
  const pid = Number(db.prepare("INSERT INTO puestos (nombre) VALUES ('Victoria')").run().lastInsertRowid)
  const nav = crearGestorNavegador({ carpetaDatos: tmp(), canal: 'msedge', sinVentana: true })
  const wa = crearWhatsApp({ db, navegador: nav, url: `http://127.0.0.1:${pagina.address().port}/` })
  try {
    assert.equal(await wa.estado(pid), 'vinculado')
    const chats = await wa.chats(pid, 10)
    assert.equal(chats.length, 2)
    assert.equal(chats[0].nombre, 'Sucursal Centro')
    assert.equal(chats[0].hora, '10:15')
    assert.equal(chats[0].noLeidos, 2)
    assert.match(chats[0].ultimo, /Autorizan/)
    assert.equal(chats[1].noLeidos, 0)
    const msjs = await wa.leer(pid, 'Gerencia', 10)
    assert.match(msjs[0], /Juan: .*Gerencia/)
    await wa.enviar(pid, 'Gerencia', 'Sí, el lunes a las 10')
    const despues = await wa.leer(pid, 'Gerencia', 10)
    assert.match(despues.at(-1), /Yo: Sí, el lunes a las 10/)
  } finally {
    await nav.cerrarTodo()
    pagina.close()
  }
})

test('el asistente usa el WhatsApp del puesto: ve sus puestos y enviar pide el sí', async () => {
  const { crearOrquestador } = await import('../src/orquestador.js')
  const { crearConectores } = await import('../src/conectores.js')
  const { crearAjustes } = await import('../src/ajustes.js')
  const { crearUsuario } = await import('../src/auth.js')
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'luis', nombre: 'Luis', clave: 'clave-luis-123', rol: 'miembro' })
  const luis = db.prepare("SELECT * FROM usuarios WHERE usuario = 'luis'").get()
  const pid = Number(db.prepare("INSERT INTO puestos (nombre) VALUES ('Victoria')").run().lastInsertRowid)
  db.prepare('INSERT INTO puesto_miembros (puesto_id, usuario_id) VALUES (?, ?)').run(pid, luis.id)
  const wa = waFalso(db)
  const uso = { entrada: 10, salida: 5, cache_lectura: 0, cache_escritura: 0 }
  const llamadas = []
  const obrero = {
    modelo: 'deepseek/deepseek-chat',
    chat: async (p) => {
      llamadas.push(p)
      const r = (texto, extra = {}) => ({ texto, llamadas: [], uso, modelo: 'deepseek/deepseek-chat', ...extra })
      if (p.system.startsWith('Clasifica')) return r('{"ruta":"herramientas","grupos":["whatsapp"],"skills":[]}')
      const res = p.mensajes.find((m) => m.rol === 'tool')
      if (!res) return r('', { llamadas: [{ id: 'w1', nombre: 'whatsapp_enviar', args: { puesto: 'Victoria', chat: 'Gerencia', texto: 'Sí, el lunes' } }] })
      return r(`Resultado: ${res.texto}`)
    },
  }
  const orq = crearOrquestador({
    db,
    cabeza: obrero,
    obrero,
    obtenerSkills: () => new Map(),
    carpetasSkills: [],
    navegador: null,
    puente: null,
    espacioDe: () => tmp(),
    whatsapp: wa,
    conectores: crearConectores({ db, ajustes: crearAjustes(db, null) }),
    config: {},
  })
  const conv = () => Number(db.prepare('INSERT INTO conversaciones (usuario_id) VALUES (?)').run(luis.id).lastInsertRowid)
  const pedidas = []
  const r = await orq.preguntar({ usuario: luis, conversacionId: conv(), texto: 'contesta a gerencia que sí', pedirAprobacion: async (d) => (pedidas.push(d), false) })
  assert.match(pedidas[0], /Enviar por WhatsApp a «Gerencia»/)
  assert.equal(wa.registro.enviados.length, 0, 'sin el sí no se envía')
  assert.match(r.texto, /NO aprobó/)
  const conHerramientas = llamadas.find((l) => l.herramientas?.length)
  assert.deepEqual(conHerramientas.herramientas.map((h) => h.nombre).sort(), ['whatsapp_buscar_mensajes', 'whatsapp_chats', 'whatsapp_enviar', 'whatsapp_leer'])
  assert.match(conHerramientas.system, /WhatsApp que puede usar: Victoria/)
  assert.match(llamadas[0].mensajes[0].texto, /WhatsApp de sus puestos: Victoria/, 'el contexto dice qué WhatsApp tiene')

  await orq.preguntar({ usuario: luis, conversacionId: conv(), texto: 'contesta a gerencia que sí', pedirAprobacion: async () => true })
  assert.deepEqual(wa.registro.enviados[0], { id: pid, chat: 'Gerencia', texto: 'Sí, el lunes' })
})

test('perfiles del navegador: en Windows, si la carpeta de datos está muy adentro, van a una carpeta corta', async () => {
  const { carpetaPerfiles } = await import('../src/navegador.js')
  const corta = path.join('C:', 'LabCel', 'datos')
  assert.equal(carpetaPerfiles(corta, 'win32'), path.join(corta, 'navegadores'))
  const larga = path.join('C:', 'x'.repeat(120), 'datos')
  const r = carpetaPerfiles(larga, 'win32')
  assert.ok(r.length < 90 + 30 && !r.startsWith(larga), r)
  assert.equal(carpetaPerfiles(larga, 'win32'), r, 'siempre la misma para la misma carpeta')
  assert.equal(carpetaPerfiles(larga, 'linux'), path.join(larga, 'navegadores'))
})
