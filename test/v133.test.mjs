// 1.33: control de los bots de Facebook (repo btfb) desde LabCel: cada PC reporta cómo va cada perfil y recibe
// pausas, mensajes y promociones cambiados aquí. Solo admin/dev.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'
import { PC_CAIDA_MS, panelBots, alertasBots } from '../src/bots.js'

const reporte = (extra = {}) => ({
  pc: 'OFICINA-01',
  version: 'abc123 2026-12-21 cambio',
  cuentas: [
    { nombre: 'maritza', nombre_fb: 'maritza lopez', ciudad: 'Tepic', en_horario: true, estado: 'ok', detalle: 'Terminó bien', ultima: '2026-12-21 10:05:00',
      hoy: { mensajes: 12, compras: 3, publicaciones: 1 }, ajustes: { contexto: 'Contesta amable', mensajes_bot: true, hora_inicio: 9, hora_fin: 21, proxy: 'no debe pasar' },
      lineas: ['2026-12-21 10:05:00 === FIN CICLO maritza ==='] },
    { nombre: 'luis', estado: 'sesion', detalle: 'Facebook cerró la sesión: MARKETPLACE SESION FALLO luis', hoy: {} },
    { nombre: '../malo', estado: 'ok' },
  ],
  general: { angulos: ['enfócate en el enganche desde $50'], bienvenida: ['Hola'] },
  log: ['2026-12-21 10:07:00 MARKETPLACE SESION FALLO luis', 'token sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789'],
  ...extra,
})

test('bots: llave por PC, reporte, alertas, pausas y mensajes de ida y vuelta', async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-133-'))
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  crearUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-ana-12', rol: 'miembro' })
  const falso = proveedorFalso('x', () => ({ texto: 'ok' }))
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor } = armar(config, { db, cabeza: falso, obrero: falso, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  try {
    const entrar = async (usuario, clave) => (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario, clave }) })).headers.get('set-cookie').split(';')[0]
    const brayan = await entrar('brayan', 'clave-brayan-1')
    const ana = await entrar('ana', 'clave-ana-12')
    const pedir = async (cookie, metodo, ruta, cuerpo) => {
      const r = await fetch(url + ruta, { method: metodo, headers: { cookie, 'content-type': 'application/json', 'x-mesa': '1' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
      return { status: r.status, cuerpo: await r.json() }
    }
    const sync = async (llave, cuerpo) => {
      const r = await fetch(url + '/api/bots/sync', { method: 'POST', headers: { authorization: `Bearer ${llave}`, 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) })
      return { status: r.status, cuerpo: await r.json() }
    }

    // Solo admin/dev.
    assert.equal((await pedir(ana, 'GET', '/api/bots')).status, 403)
    assert.equal((await pedir(ana, 'GET', '/api/yo')).cuerpo.bots, null)
    assert.equal((await pedir(brayan, 'GET', '/api/yo')).cuerpo.bots, 0)

    const { cuerpo: llave } = await pedir(brayan, 'POST', '/api/bots/pcs', { nombre: 'PC bots oficina' })
    assert.match(llave.token, /^bt_/)
    assert.equal(db.prepare('SELECT COUNT(*) n FROM bots_pcs WHERE token_hash = ?').get(llave.token).n, 0, 'solo el hash')
    assert.equal((await sync('bt_otra', reporte())).status, 401)
    // Sin reporte todavía: la PC cuenta como caída.
    assert.equal(alertasBots(db), 1)

    const r1 = await sync(llave.token, reporte())
    assert.equal(r1.status, 200)
    assert.deepEqual(r1.cuerpo.control, { pausadas: [], general: {}, cuentas: {}, fotos: { activas: [], quitadas: [] }, salida: [], perfiles: { agregados: [], quitados: [] }, abrir: [] })
    let panel = (await pedir(brayan, 'GET', '/api/bots')).cuerpo
    assert.equal(panel.pcs.length, 1)
    assert.equal(panel.pcs[0].caida, false)
    assert.equal(panel.pcs[0].equipo, 'OFICINA-01')
    assert.deepEqual(panel.cuentas.map((c) => c.nombre), ['luis', 'maritza'], 'el nombre raro no entra')
    const maritza = panel.cuentas.find((c) => c.nombre === 'maritza')
    assert.deepEqual(maritza.hoy, { mensajes: 12, compras: 3, publicaciones: 1 })
    assert.equal(maritza.ajustes.proxy, undefined)
    assert.equal(maritza.ajustes.contexto, 'Contesta amable')
    assert.ok(!JSON.stringify(panel.pcs[0].log).includes('sk-ant-api03'), 'la bitácora va con los secretos tapados')
    assert.equal(panel.alertas, 1, 'luis con la sesión cerrada')
    assert.equal((await pedir(brayan, 'GET', '/api/yo')).cuerpo.bots, 1)
    assert.deepEqual(panel.eventos.map((e) => [e.cuenta, e.estado]), [['luis', 'sesion']])
    assert.deepEqual(panel.general.actual.angulos, ['enfócate en el enganche desde $50'])

    // Pausar a luis y cambiar mensajes: le llega a la PC en el siguiente reporte.
    assert.equal((await pedir(brayan, 'PUT', '/api/bots/cuentas/luis', { pausada: true })).status, 200)
    assert.equal((await pedir(brayan, 'PUT', '/api/bots/cuentas/maritza', { ajustes: { contexto: 'Contesta corto', respaldo_auto: ['Hola, ¿de qué ciudad?', ' '], hora_fin: 20 } })).status, 200)
    assert.equal((await pedir(brayan, 'PUT', '/api/bots/cuentas/maritza', { ajustes: { proxy: 'x' } })).status, 400)
    assert.equal((await pedir(brayan, 'PUT', '/api/bots/cuentas/maritza', { ajustes: { hora_fin: 30 } })).status, 400)
    assert.equal((await pedir(brayan, 'PUT', '/api/bots/general', { ajustes: { angulos: ['enfócate en el Buen Fin'] } })).status, 200)
    assert.equal((await pedir(ana, 'PUT', '/api/bots/cuentas/luis', { pausada: false })).status, 403)

    // luis vuelve a estar bien: se anota el cambio; ya no cuenta como alerta.
    const r2 = await sync(llave.token, reporte({ cuentas: [{ nombre: 'maritza', estado: 'ok' }, { nombre: 'luis', estado: 'ok' }] }))
    assert.deepEqual(r2.cuerpo.control, {
      pausadas: ['luis'],
      general: { angulos: ['enfócate en el Buen Fin'] },
      cuentas: { maritza: { contexto: 'Contesta corto', respaldo_auto: ['Hola, ¿de qué ciudad?'], hora_fin: 20 } },
      fotos: { activas: [], quitadas: [] },
      salida: [], perfiles: { agregados: [], quitados: [] }, abrir: [],
    })
    panel = (await pedir(brayan, 'GET', '/api/bots')).cuerpo
    assert.equal(panel.alertas, 0)
    assert.deepEqual(panel.eventos.map((e) => [e.cuenta, e.estado]), [['luis', 'ok'], ['luis', 'sesion']])
    assert.equal(panel.cuentas.find((c) => c.nombre === 'luis').pausada, true)
    assert.deepEqual(panel.general.cambiado, { angulos: ['enfócate en el Buen Fin'] })

    // Regresar a lo original (null) quita el cambio.
    await pedir(brayan, 'PUT', '/api/bots/cuentas/maritza', { ajustes: { contexto: null, respaldo_auto: null, hora_fin: null } })
    await pedir(brayan, 'PUT', '/api/bots/cuentas/luis', { pausada: false })
    assert.deepEqual((await sync(llave.token, reporte())).cuerpo.control.cuentas, {})

    // PC sin reportar más de 5 minutos = caída.
    const despues = panelBots(db, { ahora: Date.now() + PC_CAIDA_MS + 1000 })
    assert.equal(despues.pcs[0].caida, true)
    assert.ok(despues.cuentas.every((c) => c.pc_caida))
    assert.equal(alertasBots(db, Date.now() + PC_CAIDA_MS + 1000), 1)

    // Crear otra vez con el mismo nombre cambia la llave; quitar la PC la apaga.
    const { cuerpo: llave2 } = await pedir(brayan, 'POST', '/api/bots/pcs', { nombre: 'PC bots oficina' })
    assert.equal((await sync(llave.token, reporte())).status, 401)
    assert.equal((await sync(llave2.token, reporte())).status, 200)
    assert.equal((await pedir(brayan, 'DELETE', `/api/bots/pcs/${encodeURIComponent('PC bots oficina')}`)).cuerpo.ok, true)
    assert.equal((await sync(llave2.token, reporte())).status, 401)
    const bitacora = db.prepare("SELECT accion FROM bitacora WHERE accion LIKE 'bots_%' ORDER BY id").all().map((f) => f.accion)
    assert.ok(bitacora.includes('bots_pausar') && bitacora.includes('bots_ajustes') && bitacora.includes('bots_pc_quitada'))
  } finally {
    servidor.close()
    fs.rmSync(datos, { recursive: true, force: true })
  }
})

test('bots: la pestaña está en la página', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
  assert.match(html, /data-pestana="bots" id="pestana-bots" hidden/)
  assert.match(html, /id="p-bots"/)
  assert.match(html, /id="bots-dialogo"/)
  assert.match(app, /pintarPestanaBots\(yo\.bots\)/)
  assert.match(app, /'\/api\/bots\/general'/)
  assert.match(app, /LABCEL_LLAVE=/)
  // Enter guarda: «Cancelar» no puede ser botón de enviar (era el primero y Enter cerraba sin crear la llave).
  assert.doesNotMatch(app, /value="cancelar"/)
  assert.match(app, /data-accion="cancelar"/)
})
