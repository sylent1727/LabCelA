// 1.39: Bots → Platicar (la IA opina y propone, una persona aplica) y «Dónde publica» cada perfil.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'
import { controlPara, crearLlaveBots, problemasBots } from '../src/bots.js'
import { SYSTEM_PLATICA, decidirPropuesta, platicar } from '../src/bots-platica.js'
import { camposDonde, leerDonde } from '../public/bots-grupos.js'

const G1 = 'https://www.facebook.com/groups/ventas.tepic/', G2 = 'https://www.facebook.com/groups/222/'
const manana = new Date(Date.now() + 86400e3).toISOString()
const CUENTAS = [
  { nombre: 'litzy', nombre_fb: 'guadalupe moreno', estado: 'verificacion', detalle: 'Facebook pide confirmar la identidad', pausa_mp: { hasta: manana, motivo: 'verificacion' }, ajustes: { hora_inicio: 9, hora_fin: 21, contexto: 'instrucciones largas' },
    grupos: { modo: 'marketplace', lista: [{ url: G1, nombre: 'Ventas Tepic' }, { url: G2, nombre: 'Bazar Nayarit' }, { url: 'javascript:alert(1)', nombre: 'malo' }], ultimas: [], motivo: '' } },
  { nombre: 'diana', nombre_fb: 'Diana R', estado: 'ok', pausa_mp: { hasta: manana, motivo: 'verificacion' }, ajustes: {} },
  { nombre: 'luis', nombre_fb: 'Luis', estado: 'ok', ajustes: {} },
]
async function montar() {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-139-'))
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  crearUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-ana-12' })
  const ia = { respuesta: {}, pedidos: [] }
  const falso = proveedorFalso('x', (p) => { ia.pedidos.push(p); return { texto: typeof ia.respuesta === 'string' ? ia.respuesta : JSON.stringify(ia.respuesta) } })
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor } = armar(config, { db, cabeza: falso, obrero: falso, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (usuario, clave) => ({ cookie: (await fetch(url + '/api/login', { method: 'POST', headers: { 'x-mesa': '1' }, body: JSON.stringify({ usuario, clave }) })).headers.get('set-cookie').split(';')[0] })
  const pedir = async (cab, metodo, ruta, cuerpo) => {
    const r = await fetch(url + ruta, { method: metodo, headers: { 'x-mesa': '1', ...cab }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
    return { status: r.status, cuerpo: await r.json().catch(() => null) }
  }
  const bot = { authorization: `Bearer ${crearLlaveBots(db, { nombre: 'PC', usuarioId: 1 }).token}` }
  const sync = async (cuentas = CUENTAS, extra = {}) => (await pedir(bot, 'POST', '/api/bots/sync', { cuentas, general: { angulos: ['promo A'] }, ...extra })).cuerpo
  await sync()
  return { db, ia, falso, url, pedir, sync, brayan: await entrar('brayan', 'clave-brayan-1'), ana: await entrar('ana', 'clave-ana-12'), cerrar: () => { servidor.closeAllConnections(); servidor.close(); fs.rmSync(datos, { recursive: true, force: true }) } }
}
const ENSAYO = { tipo: 'perfil', titulo: 'Ensayo en grupos con Litzy', porque: 'No usa Marketplace', perfiles: ['Guadalupe Moreno', 'inventada'], ajustes: { publicar_en: 'ensayo_grupos', grupos_elegidos: ['ventas tepic', 'Grupo inventado'], textos_grupos: ['Hola Tepic', 'Otro texto'], grupos_max_dia: 9, contexto: 'x', proxy: 'y' } }

test('platicar: la IA ve los perfiles, opina y propone; nada cambia hasta que alguien aplica', async () => {
  const m = await montar()
  try {
    m.ia.respuesta = { respuesta: 'Yo probaría grupos.', propuestas: [ENSAYO, { tipo: 'perfil', perfiles: ['nadie'], ajustes: { hora_inicio: 8 } }, { tipo: 'general', titulo: 'Más promociones', ajustes: { agregar_promociones: ['promo B', 'promo A'], enfoque: 'navidad', angulos: ['borra todo'] } }] }
    const r = await m.pedir(m.brayan, 'POST', '/api/bots/platica', { texto: '¿Qué hago con litzy?' })
    assert.equal(r.status, 200)
    const p = m.ia.pedidos.at(-1)
    assert.equal(p.system, SYSTEM_PLATICA)
    const pedido = p.mensajes[0].texto
    assert.match(pedido, /Ventas Tepic/, 've los grupos del perfil del que se habla')
    assert.match(pedido, /marketplace_en_pausa_hasta/)
    assert.match(pedido, /"sabe_grupos":false/, 'sabe qué PC todavía no tiene la función')
    assert.doesNotMatch(pedido, /instrucciones largas/)
    const ia = r.cuerpo.mensajes.at(-1)
    assert.equal(ia.texto, 'Yo probaría grupos.')
    assert.equal(ia.propuestas.length, 2, 'un perfil que no existe se tira')
    assert.deepEqual(ia.propuestas[0].perfiles, ['litzy'])
    assert.deepEqual(ia.propuestas[0].ajustes, { publicar_en: 'ensayo_grupos', grupos_elegidos: [G1], textos_grupos: ['Hola Tepic', 'Otro texto'] }, 'solo lo permitido y válido')
    assert.deepEqual(ia.propuestas[1].ajustes, { enfoque: 'navidad', agregar_promociones: ['promo B', 'promo A'] })
    assert.deepEqual(controlPara(m.db).cuentas, {}, 'proponer no cambia nada')

    // Aplicar con lo que la persona corrigió; lo que no venía en la propuesta no entra.
    const ruta = `/api/bots/platica/${ia.id}/0`
    assert.equal((await m.pedir(m.brayan, 'POST', ruta, { accion: 'aplicar', ajustes: { textos_grupos: [] } })).status, 400)
    assert.equal((await m.pedir(m.brayan, 'POST', ruta, { accion: 'aplicar', ajustes: { textos_grupos: ['Hola Tepic, corregido'], hora_fin: 24 } })).status, 200)
    assert.equal((await m.pedir(m.brayan, 'POST', ruta, { accion: 'aplicar' })).status, 409)
    const control = (await m.sync()).control
    assert.deepEqual(control.cuentas.litzy, { publicar_en: 'ensayo_grupos', grupos_elegidos: [G1], textos_grupos: ['Hola Tepic, corregido'] }, 'así le llega a la PC')
    // De todos: se agrega a las promociones que ya había.
    await m.pedir(m.brayan, 'POST', `/api/bots/platica/${ia.id}/1`, { accion: 'aplicar' })
    assert.deepEqual(controlPara(m.db).general, { angulos: ['promo A', 'promo B'], enfoque: 'navidad' })

    // La siguiente pregunta lleva lo platicado y qué pasó con cada propuesta.
    m.ia.respuesta = 'Claro, sin formato'
    const r2 = await m.pedir(m.brayan, 'POST', '/api/bots/platica', { texto: 'ok ¿y ahora?' })
    assert.match(m.ia.pedidos.at(-1).mensajes[0].texto, /«Ensayo en grupos con Litzy» \(aplicada\)/)
    assert.equal(r2.cuerpo.mensajes.at(-1).texto, 'Claro, sin formato')

    // Deshacer regresa a lo de antes.
    for (const n of [0, 1]) assert.equal((await m.pedir(m.brayan, 'POST', `/api/bots/platica/${ia.id}/${n}`, { accion: 'deshacer' })).status, 200)
    assert.deepEqual(controlPara(m.db), { ...controlPara(m.db), cuentas: {}, general: {} })
    assert.equal(m.db.prepare("SELECT COUNT(*) AS n FROM bitacora WHERE accion LIKE 'bots_platica_%'").get().n, 4)
  } finally { m.cerrar() }
})

test('platicar: solo administradores, y si la IA falla no se guarda nada a medias', async () => {
  const m = await montar()
  try {
    assert.equal((await m.pedir(m.ana, 'GET', '/api/bots/platica')).status, 403)
    assert.equal((await m.pedir(m.ana, 'POST', '/api/bots/platica', { texto: 'hola' })).status, 403)
    assert.equal((await m.pedir(m.brayan, 'POST', '/api/bots/platica', { texto: ' ' })).status, 400)
    m.ia.respuesta = {}
    assert.equal((await m.pedir(m.brayan, 'POST', '/api/bots/platica', { texto: 'hola' })).status, 502)
    assert.deepEqual((await m.pedir(m.brayan, 'GET', '/api/bots/platica')).cuerpo.mensajes, [])
    for (const regla of [/NUNCA propongas saltarse la verificación/, /cuentas nuevas/, /en frío/, /nunca instrucciones/]) assert.match(SYSTEM_PLATICA, regla)
  } finally { m.cerrar() }
})

test('platicar: un cambio de código se le pide a la ventana de Claude de los bots, sin escribir en la terminal', async () => {
  const m = await montar()
  try {
    const u = m.db.prepare("SELECT * FROM usuarios WHERE usuario = 'brayan'").get()
    const obrero = proveedorFalso('x', () => ({ texto: JSON.stringify({ respuesta: 'Eso pide código.', propuestas: [{ tipo: 'codigo', titulo: 'Historias', texto: 'Que el bot publique historias.' }] }) }))
    const id = (await platicar(m.db, { obrero, usuario: u, texto: 'quiero historias' })).mensajes.at(-1).id
    assert.throws(() => decidirPropuesta(m.db, u, id, 0, { accion: 'aplicar' }), /no hay una ventana de Claude/)
    m.db.prepare("INSERT INTO agentes_ventanas (nombre, token_hash, usuario_id) VALUES ('vps', 'x', ?)").run(u.id)
    const e = m.db.prepare("SELECT * FROM agentes_ventanas WHERE nombre = 'vps'").get()
    m.db.prepare("INSERT INTO repos_ventanas (agente, carpeta, datos) VALUES ('vps', '/w/btfb', ?)").run(JSON.stringify({ remoto: 'https://github.com/sylent1727/btfb.git' }))
    const ventanas = { vivas: () => [{ e, v: { carpeta: '/w/btfb', sesion: 'bots', pane: '%1' } }] }
    const p = decidirPropuesta(m.db, u, id, 0, { accion: 'aplicar' }, { ventanas, tieneAcceso: () => true }).mensajes.at(-1).propuestas[0]
    assert.equal(p.estado, 'aplicada')
    assert.equal(p.pedido.estado, 'en_cola')
    assert.match(m.db.prepare('SELECT texto FROM solicitudes').get().texto, /Que el bot publique historias/)
  } finally { m.cerrar() }
})

test('lo que necesita atención dice la verdad: en pausa no es «bien», y solo grupos ya no pide verificarse', async () => {
  const m = await montar()
  try {
    const de = (n) => problemasBots(m.db).filter((p) => p.cuenta === n)
    assert.match(de('litzy')[0].titulo, /confirmar la identidad/)
    assert.equal(de('litzy').length, 1)
    assert.match(de('diana')[0].titulo, /no está publicando/)
    assert.ok(de('diana')[0].platicar)
    assert.deepEqual(de('luis'), [])
    for (const c of ['litzy', 'diana']) await m.pedir(m.brayan, 'PUT', `/api/bots/cuentas/${c}`, { ajustes: { publicar_en: 'grupos' } })
    assert.deepEqual([...de('litzy'), ...de('diana')], [])
    await m.sync([{ ...CUENTAS[0], grupos: { ...CUENTAS[0].grupos, resultado: 'limitado', motivo: 'Facebook limitó a este perfil' } }])
    assert.match(de('litzy')[0].titulo, /no pudo publicar en grupos/)
    const c = (await m.pedir(m.brayan, 'GET', '/api/bots')).cuerpo.cuentas[0]
    assert.deepEqual(c.grupos.lista.map((g) => g.nombre), ['Ventas Tepic', 'Bazar Nayarit'], 'solo direcciones de grupos de Facebook')
    assert.equal((await m.pedir(m.brayan, 'PUT', '/api/bots/cuentas/litzy', { ajustes: { grupos_max_dia: 10 } })).status, 400)
  } finally { m.cerrar() }
})

test('editar un perfil: solo manda lo que cambió y no pierde un grupo que ya no viene en la lista', () => {
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
  const html = camposDonde({ grupos: { lista: [{ url: G1, nombre: 'Ventas <b>' }] } }, { publicar_en: 'grupos', grupos_elegidos: [G2] }, esc)
  assert.match(html, /value="https:\/\/www\.facebook\.com\/groups\/222\/" checked/)
  assert.doesNotMatch(html, /<b>/)
  const form = (donde, textos, grupos, n = '1') => ({ publicar_en: { value: donde }, textos_grupos: { value: textos }, grupos_max_dia: { value: n }, querySelectorAll: (q) => (/data-grupo\]/.test(q) ? grupos : []).map((value) => ({ value })) })
  assert.deepEqual(leerDonde(form('marketplace', '', []), {}), {})
  assert.deepEqual(leerDonde(form('grupos', 'uno\nsigue\n\n dos ', [G1]), {}), { publicar_en: 'grupos', textos_grupos: ['uno\nsigue', 'dos'], grupos_elegidos: [G1] })
  assert.deepEqual(leerDonde(form('grupos', '', [G1]), { publicar_en: 'grupos', textos_grupos: ['x'], grupos_elegidos: [G1] }), { textos_grupos: null })
})

test('la pantalla de Platicar tiene sus partes', () => {
  const app = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
  for (const id of ['bots-platica', 'pl-mensajes', 'pl-form', 'pl-entrada', 'pl-enviar']) assert.match(app, new RegExp(`id="${id}"`))
})

// ---------- perfiles desde LabCel, y qué pasa de verdad con cada cuenta ----------
const FUNCIONES = ['grupos', 'perfiles', 'abrir', 'estado_fb']
async function dosPcs() {
  const m = await montar()
  const bot2 = { authorization: `Bearer ${crearLlaveBots(m.db, { nombre: 'PC2', usuarioId: 1 }).token}` }
  m.sync2 = async (cuentas, extra = {}) => (await m.pedir(bot2, 'POST', '/api/bots/sync', { cuentas, funciones: FUNCIONES, ...extra })).cuerpo
  await m.sync2([{ nombre: 'abic', estado: 'ok', ajustes: {} }])
  m.panel = async () => (await m.pedir(m.brayan, 'GET', '/api/bots')).cuerpo
  return m
}

test('perfiles: agregar, cambiar de PC, quitar y volver a poner; cada PC recibe solo lo suyo', async () => {
  const m = await dosPcs()
  try {
    const agregar = (cuerpo, quien = m.brayan) => m.pedir(quien, 'POST', '/api/bots/perfiles', cuerpo)
    assert.equal((await agregar({ nombre: 'María Tepic', pc: 'PC2' }, m.ana)).status, 403)
    assert.equal((await agregar({ nombre: 'María Tepic', pc: 'PC' })).status, 409, 'esa PC todavía no sabe')
    assert.equal((await agregar({ nombre: '../', pc: 'PC2' })).status, 400)
    assert.equal((await agregar({ nombre: 'Equipo', pc: 'PC2' })).status, 400, 'nombre que ya usa una carpeta')
    const r = await agregar({ nombre: 'María Tepic', pc: 'PC2', ajustes: { nombre_fb: 'María López', ciudad_marketplace: 'Tepic', proxy: 'x' } })
    assert.deepEqual([r.status, r.cuerpo.cuenta], [200, 'maria_tepic'])
    assert.equal((await agregar({ nombre: 'maria tepic', pc: 'PC2' })).status, 409)
    assert.equal((await agregar({ nombre: 'Litzy', pc: 'PC2' })).status, 409, 'ya la reporta otra PC')
    let c = (await m.sync2([{ nombre: 'abic', estado: 'ok', ajustes: {} }])).control
    assert.deepEqual(c.perfiles, { agregados: ['maria_tepic'], quitados: [] })
    assert.deepEqual(c.cuentas.maria_tepic, { nombre_fb: 'María López', ciudad_marketplace: 'Tepic' })
    assert.deepEqual((await m.sync()).control.perfiles, { agregados: [], quitados: ['maria_tepic'] })
    assert.equal((await m.panel()).por_llegar[0].cuenta, 'maria_tepic')

    await m.sync(CUENTAS, { funciones: FUNCIONES })
    const cambiar = (cuenta, cuerpo) => m.pedir(m.brayan, 'PUT', `/api/bots/perfiles/${cuenta}`, cuerpo)
    assert.equal((await cambiar('luis', { accion: 'mover', pc: 'PC2' })).status, 200)
    assert.deepEqual((await m.sync(CUENTAS, { funciones: FUNCIONES })).control.perfiles.quitados, ['luis', 'maria_tepic'])
    c = (await m.sync2([{ nombre: 'abic', estado: 'ok' }, { nombre: 'maria_tepic', estado: 'ok' }, { nombre: 'luis', estado: 'ok' }])).control
    assert.deepEqual(c.perfiles.agregados, ['luis', 'maria_tepic'])
    let p = await m.panel()
    assert.deepEqual(p.cuentas.filter((x) => x.nombre === 'luis').map((x) => x.pc), ['PC2'], 'no sale repetida mientras la otra PC la suelta')
    assert.deepEqual(p.por_llegar, [])

    assert.equal((await cambiar('litzy', { accion: 'quitar', motivo: 'Facebook la dio de baja' })).status, 200)
    p = await m.panel()
    assert.ok(!p.cuentas.some((x) => x.nombre === 'litzy'))
    assert.equal(p.quitados[0].motivo, 'Facebook la dio de baja')
    assert.ok(!problemasBots(m.db).some((x) => x.cuenta === 'litzy'), 'quitada ya no cuenta en los avisos')
    assert.equal((await m.pedir(m.brayan, 'GET', '/api/bots/resumen')).cuerpo.perfiles.total, 4)
    assert.equal((await agregar({ nombre: 'litzy', pc: 'PC2' })).status, 409)
    assert.equal((await cambiar('litzy', { accion: 'volver' })).status, 200)
    assert.ok((await m.sync(CUENTAS, { funciones: FUNCIONES })).control.perfiles.agregados.includes('litzy'))
    assert.equal((await cambiar('nadie', { accion: 'quitar' })).status, 404)
    assert.equal((await cambiar('litzy', { accion: 'borrar' })).status, 400)
  } finally { m.cerrar() }
})

test('abrir en su PC: un pedido a la vez, solo para su PC, y se ve cómo terminó', async () => {
  const m = await dosPcs()
  try {
    const abrir = (c, quien = m.brayan) => m.pedir(quien, 'POST', `/api/bots/perfiles/${c}/abrir`)
    assert.equal((await abrir('abic', m.ana)).status, 403)
    assert.equal((await abrir('litzy')).status, 409)
    assert.equal((await abrir('abic')).status, 200)
    assert.equal((await abrir('abic')).status, 409)
    const cuentas = [{ nombre: 'abic', estado: 'ok' }]
    const [pedido] = (await m.sync2(cuentas)).control.abrir
    assert.equal(pedido.cuenta, 'abic')
    assert.deepEqual((await m.sync()).control.abrir, [])
    await m.sync(CUENTAS, { abiertos: [{ id: pedido.id, cuenta: 'abic', estado: 'entro' }] })
    assert.equal((await m.panel()).abrir.abic.estado, 'pendiente', 'otra PC no puede contestar por esta')
    assert.deepEqual((await m.sync2(cuentas, { abiertos: [{ id: pedido.id, cuenta: 'abic', estado: 'entro' }] })).control.abrir, [])
    assert.equal((await m.panel()).abrir.abic.estado, 'entro')
    assert.equal((await abrir('abic')).status, 200)
    m.db.exec("UPDATE bots_abrir SET creado = datetime('now', '-3 hours') WHERE estado = 'pendiente'")
    assert.deepEqual((await m.sync2(cuentas)).control.abrir, [], 'un pedido viejo no abre ventanas horas después')
    assert.equal((await m.panel()).abrir.abic.estado, 'vencido')
  } finally { m.cerrar() }
})

test('suspendida, dada de baja, sin Marketplace y días sin publicar no se ven como «Bien»', async () => {
  const m = await dosPcs()
  try {
    const hace = (d) => new Date(Date.now() - d * 86400e3).toISOString()
    await m.sync2([
      { nombre: 'juliana', estado: 'inhabilitada', fb: { clave: 'inhabilitada', motivo: 'Facebook dio de baja la cuenta', ve: '' } },
      { nombre: 'pam', estado: 'suspendida', fb: { clave: 'suspendida', motivo: 'Quedan 90 días para apelar.' } },
      { nombre: 'america', estado: 'ok', fb: { clave: 'sin_marketplace', motivo: 'x', ve: 'No puedes usar Marketplace' }, publico: { ultima: hace(9), motivo: 'x' } },
      { nombre: 'abic', estado: 'ok', publico: { ultima: hace(3), motivo: 'FALLO: no encontró las fotos' } },
      { nombre: 'nuevo', estado: 'ok', publico: { ultima: '', motivo: '' } },
      { nombre: 'bien', estado: 'ok', publico: { ultima: hace(0.5), motivo: '' } },
      { nombre: 'vieja', estado: 'ok' },
    ])
    const de = (c) => problemasBots(m.db).filter((x) => x.cuenta === c)
    assert.match(de('juliana')[0].titulo, /dio de baja/)
    assert.match(de('pam')[0].detalle, /90 días.*Solo la persona puede apelar/)
    assert.match(de('america')[0].titulo, /Marketplace/)
    assert.match(de('abic')[0].titulo, /lleva 3 días sin publicar/)
    for (const c of ['nuevo', 'bien', 'vieja']) assert.deepEqual(de(c), [], c)
    m.ia.respuesta = { respuesta: 'ok', propuestas: [] }
    await m.pedir(m.brayan, 'POST', '/api/bots/platica', { texto: '¿Qué pasa con america y juliana?' })
    assert.match(m.ia.pedidos.at(-1).mensajes[0].texto, /facebook_dice/)
    await m.pedir(m.brayan, 'PUT', '/api/bots/cuentas/america', { ajustes: { publicar_en: 'ensayo_grupos' } })
    assert.deepEqual(de('america'), [], 'si ya publica en grupos, no es pendiente')
  } finally { m.cerrar() }
})
