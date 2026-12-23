// 1.37: enlace para entrar a una llamada sin cuenta ni app, clics y personas por publicación de todos los perfiles,
// fotos de los bots de una vez, por qué falta leer un perfil, y la «x» de borrar con títulos largos.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'
import { crearLlaveBots } from '../src/bots.js'
import { SYSTEM_MEJORA_BOTS } from '../src/bots-mejora.js'
import { limpiarClics, porCien, motivosClics, publicacionesBots } from '../src/bots-publicaciones.js'

const espera = (ms) => new Promise((r) => setTimeout(r, ms))
async function montar(responder = () => ({ texto: 'ok' }), extra = {}) {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-137-'))
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  crearUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-ana-12' })
  const falso = proveedorFalso('x', responder)
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '', ...extra }
  const { servidor, llamadas, ajustes } = armar(config, { db, cabeza: falso, obrero: falso, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (usuario, clave) => (await fetch(url + '/api/login', { method: 'POST', headers: { 'x-mesa': '1' }, body: JSON.stringify({ usuario, clave }) })).headers.get('set-cookie').split(';')[0]
  const pedir = async (quien, metodo, ruta, cuerpo) => {
    const cab = typeof quien === 'string' ? { cookie: quien } : quien
    const r = await fetch(url + ruta, { method: metodo, headers: { 'x-mesa': '1', ...cab }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
    return { status: r.status, cuerpo: await r.json().catch(() => null) }
  }
  return { db, falso, servidor, llamadas, ajustes, url, entrar, pedir, cerrar: () => { servidor.closeAllConnections(); servidor.close(); fs.rmSync(datos, { recursive: true, force: true }) } }
}

test('enlace de llamada: entra con su nombre, se conecta con los demás y no ve nada más', async () => {
  const m = await montar()
  try {
    const cB = await m.entrar('brayan', 'clave-brayan-1'), cA = await m.entrar('ana', 'clave-ana-12')
    const { cuerpo: l } = await m.pedir(cB, 'POST', '/api/llamadas', { titulo: 'Ventas', objetivo: 'Cosas internas' })
    assert.equal((await m.pedir(cA, 'POST', `/api/llamadas/${l.id}/enlace`)).status, 403, 'solo quien está invitado saca el enlace')
    const { cuerpo: e1 } = await m.pedir(cB, 'POST', `/api/llamadas/${l.id}/enlace`)
    assert.equal((await m.pedir(cB, 'POST', `/api/llamadas/${l.id}/enlace`)).cuerpo.enlace, e1.enlace, 'copiarlo otra vez no invalida el primero')
    const guardado = m.db.prepare('SELECT * FROM llamadas').get()
    assert.ok(!JSON.stringify(guardado).includes(e1.enlace), 'en la base solo queda la huella')

    const x = { 'x-enlace': e1.enlace }
    assert.equal((await m.pedir({ 'x-enlace': 'inventado-inventado-inventado' }, 'GET', '/api/invitado')).status, 404)
    assert.deepEqual((await m.pedir(x, 'GET', '/api/invitado')).cuerpo, { titulo: 'Ventas', de: 'Brayan', adentro: 0, abierta: false, transcribir: false })
    assert.equal((await m.pedir(x, 'POST', '/api/invitado/entrar', { nombre: 'Rosa' })).status, 425, 'sin nadie del equipo adentro, espera')

    const sB = (await m.pedir(cB, 'GET', `/api/llamadas/${l.id}/sondeo`)).cuerpo
    assert.equal((await m.pedir(x, 'POST', '/api/invitado/entrar', { nombre: '  ' })).status, 400)
    const g = (await m.pedir(x, 'POST', '/api/invitado/entrar', { nombre: ' Rosa <b> ' })).cuerpo
    assert.ok(g.id < 0)
    const cab = { ...x, 'x-invitado': `${g.id}.${g.llave}` }
    assert.equal((await m.pedir({ ...x, 'x-invitado': `${g.id}.otra` }, 'GET', '/api/invitado/sondeo')).status, 410)
    const sG = (await m.pedir(cab, 'GET', '/api/invitado/sondeo')).cuerpo
    const hola = sG.eventos[0]
    assert.deepEqual(hola.otros.map((o) => o.nombre), ['Brayan'])
    assert.deepEqual(hola.llamada, { titulo: 'Ventas', transcribir: false }, 'ni objetivo, ni guía, ni invitados')
    const paso = (await m.pedir(cB, 'GET', `/api/llamadas/${l.id}/sondeo?c=${sB.clave}`)).cuerpo.eventos
    assert.deepEqual([paso[0].tipo, paso[0].nombre, paso[0].id], ['entro', 'Rosa b (invitado)', g.id])

    // Señales en los dos sentidos.
    assert.equal((await m.pedir(cab, 'POST', '/api/invitado/senal', { para: 1, datos: { tipo: 'oferta' } })).status, 200)
    assert.equal((await m.pedir(cB, 'GET', `/api/llamadas/${l.id}/sondeo?c=${sB.clave}`)).cuerpo.eventos[0].de, g.id)
    await m.pedir(cB, 'POST', `/api/llamadas/${l.id}/senal`, { para: g.id, datos: { tipo: 'respuesta' } })
    await m.pedir(cB, 'POST', `/api/llamadas/${l.id}/texto`, { texto: 'dato interno del equipo' })
    await m.pedir(cB, 'POST', `/api/llamadas/${l.id}/transcribir`, { activo: true })
    const vio = (await m.pedir(cab, 'GET', `/api/invitado/sondeo?c=${sG.clave}`)).cuerpo.eventos
    assert.deepEqual(vio.map((e) => e.tipo), ['senal', 'transcribir'], 'la transcripción no le llega')
    // Su entrada no abre nada más de LabCel.
    for (const ruta of ['/api/yo', '/api/llamadas', `/api/llamadas/${l.id}`, `/api/llamadas/${l.id}/sondeo`, '/api/conversaciones']) assert.equal((await m.pedir(cab, 'GET', ruta)).status, 401, ruta)

    // Quitar el enlace saca a quien entró con él.
    const pendiente = m.pedir(cab, 'GET', `/api/invitado/sondeo?c=${sG.clave}`)
    await espera(50)
    await m.pedir(cB, 'DELETE', `/api/llamadas/${l.id}/enlace`)
    assert.equal((await pendiente).cuerpo.eventos.at(-1).tipo, 'fin')
    assert.equal((await m.pedir(x, 'GET', '/api/invitado')).status, 404)
    assert.equal((await m.pedir(cab, 'GET', '/api/invitado/sondeo')).status, 404)
    assert.equal(m.llamadas.salas.get(l.id).size, 1)
    const { cuerpo: e2 } = await m.pedir(cB, 'POST', `/api/llamadas/${l.id}/enlace`)
    assert.notEqual(e2.enlace, e1.enlace)
    await m.pedir(cB, 'POST', `/api/llamadas/${l.id}/terminar`)
    assert.equal((await m.pedir({ 'x-enlace': e2.enlace }, 'GET', '/api/invitado')).status, 404, 'al terminar la llamada deja de servir')
  } finally { m.cerrar() }
})

test('enlace de llamada: cupo, vencimiento, relevo corto y nadie se queda solo adentro', async () => {
  const m = await montar(undefined, { llamadas: { solos_ms: 60 } })
  try {
    m.ajustes.turn = () => ({ urls: ['turn:x'], secreto: 's' })
    const cB = await m.entrar('brayan', 'clave-brayan-1')
    const { cuerpo: l } = await m.pedir(cB, 'POST', '/api/llamadas', { titulo: 'Junta' })
    const x = { 'x-enlace': (await m.pedir(cB, 'POST', `/api/llamadas/${l.id}/enlace`)).cuerpo.enlace }
    const sB = (await m.pedir(cB, 'GET', `/api/llamadas/${l.id}/sondeo`)).cuerpo
    const dentro = []
    for (let i = 0; i < 7; i++) {
      const g = (await m.pedir(x, 'POST', '/api/invitado/entrar', { nombre: `P${i}` })).cuerpo
      const cab = { ...x, 'x-invitado': `${g.id}.${g.llave}` }
      dentro.push({ cab, s: (await m.pedir(cab, 'GET', '/api/invitado/sondeo')).cuerpo })
    }
    assert.equal((await m.pedir(x, 'POST', '/api/invitado/entrar', { nombre: 'Uno más' })).status, 409, 'máximo 8 en total')
    const turno = dentro[0].s.eventos[0].ice.find((i) => i.username)
    assert.ok(Number(turno.username.split(':')[0]) - Date.now() / 1000 < 4.1 * 3600)
    // Sale el equipo: los de fuera también, para que la llamada no quede abierta para siempre.
    const ultimo = m.pedir(dentro[6].cab, 'GET', `/api/invitado/sondeo?c=${dentro[6].s.clave}`)
    await m.pedir(cB, 'POST', `/api/llamadas/${l.id}/soltar`, { clave: sB.clave })
    assert.ok((await ultimo).cuerpo.eventos.some((e) => ['salio', 'sin_equipo'].includes(e.tipo)))
    await espera(150)
    assert.equal(m.llamadas.enCurso(), 0)
    m.db.prepare("UPDATE llamadas SET enlace_vence = '2020-01-01T00:00:00.000Z'").run()
    assert.equal((await m.pedir(x, 'GET', '/api/invitado')).status, 404, 'vencido')
  } finally { m.cerrar() }
})

test('una conexión que se soltó por no preguntar vuelve a entrar en vez de preguntar sin parar', async () => {
  const m = await montar()
  try {
    const cB = await m.entrar('brayan', 'clave-brayan-1')
    const { cuerpo: l } = await m.pedir(cB, 'POST', '/api/llamadas', { titulo: 'x' })
    const s = (await m.pedir(cB, 'GET', `/api/llamadas/${l.id}/sondeo`)).cuerpo
    await m.pedir(cB, 'POST', `/api/llamadas/${l.id}/soltar`, { clave: s.clave })
    assert.equal((await m.pedir(cB, 'GET', `/api/llamadas/${l.id}/sondeo?c=${s.clave}`)).status, 410)
  } finally { m.cerrar() }
})

test('página /unirse: sin sesión, sin código en línea y sin mandar el enlace en la dirección', async () => {
  const m = await montar()
  try {
    const r = await fetch(m.url + '/unirse')
    assert.equal(r.status, 200)
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer')
    assert.equal(r.headers.get('x-frame-options'), 'DENY')
    const html = await r.text()
    assert.doesNotMatch(html, /<script(?![^>]*src=)/)
    for (const a of ['/unirse.js', '/unirse.css', '/camara.js']) assert.equal((await fetch(m.url + a)).status, 200, a)
    const js = fs.readFileSync(new URL('../public/unirse.js', import.meta.url), 'utf8')
    assert.match(js, /location\.hash/)
    assert.match(js, /'x-enlace': enlace/)
    const equipo = fs.readFileSync(new URL('../public/llamadas.js', import.meta.url), 'utf8')
    assert.match(equipo, /\/unirse#\$\{enlace\}/)
  } finally { m.cerrar() }
})

const pub = (cuenta, titulo, clics, personas, mas = {}) => ({ cuenta, titulo, clics, personas, anuncios: 1, fecha: '10/12', del_bot: true, ...mas })

test('publicaciones: clics y personas de todas las PCs, por perfil y por título', async () => {
  let datosIa = ''
  const m = await montar((p) => { if (p.system === SYSTEM_MEJORA_BOTS) datosIa = p.mensajes[0].texto; return { texto: '{"resumen":"ok","ajustes":{},"motivos":[]}' } })
  try {
    const llave = (n) => ({ authorization: `Bearer ${crearLlaveBots(m.db, { nombre: n, usuarioId: 1 }).token}` })
    const cuenta = (nombre, extra) => ({ nombre, estado: 'ok', ...extra })
    const a = llave('A'), b = llave('B')
    await m.pedir(a, 'POST', '/api/bots/sync', { cuentas: [cuenta('ana'), cuenta('luis'), cuenta('nueva')], clics: [pub('ana', 'Celulares a pagos', 200, 10), pub('ana', 'Paguitos', 30, 9), pub('luis', 'Celulares a pagos!', 100, 1), { cuenta: 'mala cuenta', titulo: 'x' }] })
    await m.pedir(b, 'POST', '/api/bots/sync', { cuentas: [cuenta('blanca')], clics: [pub('blanca', 'Teléfonos sin buró', 500, 2), pub('blanca', 'Nuevo', 5, 5)] })
    const cB = await m.entrar('brayan', 'clave-brayan-1')
    const d = (await m.pedir(cB, 'GET', '/api/bots/publicaciones')).cuerpo
    assert.deepEqual(d.publicaciones.map((p) => [p.cuenta, p.clics]), [['blanca', 500], ['ana', 200], ['luis', 100], ['ana', 30], ['blanca', 5]])
    assert.deepEqual(d.total, { publicaciones: 5, clics: 835, personas: 27, por_cien: 3.2 })
    assert.deepEqual(d.perfiles.map((p) => p.cuenta), ['blanca', 'ana', 'luis'])
    assert.deepEqual(d.faltan, ['nueva'], 'el perfil que falta se dice, no se esconde')
    const t = d.titulos.find((x) => x.titulo.startsWith('Celulares'))
    assert.deepEqual([t.clics, t.personas, t.perfiles], [300, 11, ['ana', 'luis']], 'el mismo título en dos perfiles se junta')
    assert.equal((await m.pedir(await m.entrar('ana', 'clave-ana-12'), 'GET', '/api/bots/publicaciones')).status, 403)
    // Un reporte sin clics no borra los que ya había.
    await m.pedir(a, 'POST', '/api/bots/sync', { cuentas: [cuenta('ana'), cuenta('luis'), cuenta('nueva')] })
    assert.equal(publicacionesBots(m.db).total.publicaciones, 5)
    // La IA recibe los números de todos los perfiles.
    await m.pedir(cB, 'POST', '/api/bots/mejora/sugerir')
    for (const c of ['ana', 'luis', 'blanca', 'nueva']) assert.match(datosIa, new RegExp(`"${c}"`), c)
    assert.match(SYSTEM_MEJORA_BOTS, /TODOS los perfiles/)
  } finally { m.cerrar() }
})

test('publicaciones: porcentajes y motivos sin conclusiones apresuradas', () => {
  assert.equal(porCien(5, 200), 2.5)
  assert.equal(porCien(2, 10), null, 'con pocos clics no se calcula')
  assert.equal(porCien(30, 25), null)
  assert.deepEqual(limpiarClics([null, { cuenta: 'ana', titulo: ' ' }, { cuenta: 'ana', titulo: 'Hola', clics: -4, personas: 'x' }]).map((p) => [p.clics, p.personas]), [[0, 0]])
  const perfil = (cuenta, clics, personas) => ({ cuenta, clics, personas, por_cien: porCien(personas, clics) })
  const m = motivosClics({ publicaciones: [pub('ana', 'Paguitos', 400, 1)], perfiles: [perfil('ana', 400, 1), perfil('luis', 200, 20), perfil('blanca', 300, 30), perfil('sinleer', 500, 0)] })
  assert.deepEqual(m.map((x) => [x.cuenta, x.tipo]), [['', 'bien'], ['ana', 'atras']], '«sinleer» tiene 0 personas: puede que sus mensajes no se hayan leído')
})

test('bots: se piden todas las fotos de una vez y se dice cuántas faltan y por qué no se lee un perfil', async () => {
  const m = await montar()
  try {
    const auth = { authorization: `Bearer ${crearLlaveBots(m.db, { nombre: 'OFICINA', usuarioId: 1 }).token}` }
    const fotos = Array.from({ length: 59 }, (_, i) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`foto numero ${i}`)]))
    const sha = (f) => crypto.createHash('sha256').update(f).digest('hex')
    const lista = fotos.map((f, i) => ({ sha: sha(f), nombre: `f${i}.jpg`, tam: f.length }))
    const sin = (estado) => ({ estado, lectura: { modo: 'contesta', estado: 'sin_datos', motivo: 'Espera su turno.' } })
    const cuerpo = { cuentas: [{ nombre: 'ana', ...sin('fuera_horario') }, { nombre: 'luis', ...sin('ok') }, { nombre: 'vieja', estado: 'ok' }], fotos: { lista, usos: {}, error: 'f3.jpg: sin red' }, actualizacion: { resultado: 'revertido', commit: 'abc12345', detalle: 'x' } }
    const r = (await m.pedir(auth, 'POST', '/api/bots/sync', cuerpo)).cuerpo
    assert.equal(r.subir_fotos.length, 59, 'antes eran 8 por minuto')
    assert.equal((await fetch(m.url + '/api/bots/fotos', { method: 'POST', headers: { ...auth, 'x-sha': lista[0].sha, 'x-nombre': 'f0.jpg' }, body: fotos[0] })).status, 200)
    const cB = await m.entrar('brayan', 'clave-brayan-1')
    const banco = (await m.pedir(cB, 'GET', '/api/bots/banco')).cuerpo
    assert.deepEqual([banco.activas, banco.faltan, banco.errores], [59, 58, [{ pc: 'OFICINA', error: 'f3.jpg: sin red' }]])
    const lectura = Object.fromEntries((await m.pedir(cB, 'GET', '/api/bots/mensajes')).cuerpo.lectura.map((c) => [c.cuenta, c]))
    assert.match(lectura.ana.motivo, /fuera de su horario/)
    assert.equal(lectura.luis.motivo, 'Espera su turno.')
    assert.ok(lectura.vieja.version_vieja && !lectura.ana.version_vieja)
    assert.match((await m.pedir(cB, 'GET', '/api/bots/resumen')).cuerpo.problemas[0].titulo, /no pudo instalar el último cambio/)
  } finally { m.cerrar() }
})

test('conversaciones: con un título largo la «x» sigue a la vista', () => {
  const css = fs.readFileSync(new URL('../public/estilo.css', import.meta.url), 'utf8')
  assert.match(css, /\.conv-titulo \{[^}]*min-width: 0;[^}]*text-overflow: ellipsis/)
  assert.match(css, /\.lista-conv li \.x \{ flex: none;/)
  assert.doesNotMatch(css, /\.lista-conv li \.x \{[^}]*visibility: hidden/)
  assert.match(fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8'), /<button type="button" class="x"[^>]*aria-label="Borrar/)
})
