// v1.14: revisión de seguridad. (1) En solo consulta, comandos y pantalla de la PC no construyen aunque los aprueben;
// (2) «puede autorizar» decide también para admin/dev; (3) si la PC no puede revisar la ruta, no se escribe;
// (4) comandos de consulta que leen llaves o secretos piden el sí. Sin gastar: modelos falsos.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { HERRAMIENTAS, comandoSinAprobacion } from '../src/herramientas.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'

const h = (n) => HERRAMIENTAS.find((x) => x.nombre === n)
const construye = (n, args, ctx) => (typeof h(n).construye === 'function' ? h(n).construye(args, ctx) : h(n).construye)
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mesa-v114-'))

test('solo consulta: un comando que no es de consulta, abrir un script o usar la pantalla en un editor cuentan como construir', async () => {
  // Comandos: solo los de consulta no construyen.
  for (const c of ['dir', 'Get-ChildItem C:\\proyectos', 'ls -la /Users/ana', 'type C:\\notas\\lista.txt', 'whoami', 'ipconfig /all']) assert.equal(await construye('pc_comando', { comando: c }), false, c)
  for (const c of ['Set-Content C:\\repo\\app.js hola', 'git commit -am x', 'npm install', 'echo hola > a.js', 'dir; Remove-Item x', 'ipconfig /release', 'hostname nuevo', 'date 0101']) assert.equal(await construye('pc_comando', { comando: c }), true, c)
  // Abrir un script lo ejecuta.
  assert.equal(await construye('pc_abrir', { objetivo: 'C:\\repo\\build.bat' }), true)
  assert.equal(await construye('pc_abrir', { objetivo: 'https://labcel.mx' }), false)
  assert.equal(await construye('pc_abrir', { objetivo: 'excel' }), false)

  // Pantalla: sin saber qué app está al frente, o en un editor/terminal, construye; en el Bloc de notas no.
  const fotos = { Code: { app: 'Code', ventana: 'app.js - labcel-ia - Visual Studio Code' }, Notas: { app: 'notepad', ventana: 'Sin título - Bloc de notas' } }
  for (const [usuarioId, foto] of [[501, fotos.Code], [502, fotos.Notas]]) {
    const ctx = { usuario: { id: usuarioId }, puente: { enviar: async () => ({ ...foto, ancho: 1920, alto: 1080, elementos: [] }) } }
    await h('pc_ver_pantalla').ejecutar({}, ctx)
  }
  for (const n of ['pc_clic', 'pc_teclear', 'pc_tecla']) {
    assert.equal(await construye(n, {}, { usuario: { id: 500 } }), true, `${n} sin pantalla vista`)
    assert.equal(await construye(n, {}, { usuario: { id: 501 } }), true, `${n} en VS Code`)
    assert.equal(await construye(n, {}, { usuario: { id: 502 } }), false, `${n} en el Bloc de notas`)
  }
})

test('solo consulta: si la PC no puede revisar la ruta (falla, tarda o app vieja), pc_escribir cuenta como código', async () => {
  const ctx = (enviar) => ({ usuario: { id: 7 }, puente: { enviar } })
  assert.equal(await construye('pc_escribir', { ruta: 'C:\\x.txt' }, ctx(async () => ({ salida: 'false' }))), false)
  assert.equal(await construye('pc_escribir', { ruta: 'C:\\repo\\a.js' }, ctx(async () => ({ salida: 'true' }))), true)
  assert.equal(await construye('pc_escribir', { ruta: 'C:\\x.txt' }, ctx(async () => ({ error: 'Orden desconocida: comprobar_codigo' }))), true, 'app vieja')
  assert.equal(await construye('pc_escribir', { ruta: 'C:\\x.txt' }, ctx(async () => { throw new Error('La PC no respondió') })), true, 'falla o tarda')
})

test('comandos de consulta que tocan llaves o secretos piden el sí; los demás no', async () => {
  const peligro = (c) => h('pc_comando').peligro({ comando: c })
  for (const c of ['type C:\\Users\\ana\\.ssh\\id_rsa', 'Get-Content C:\\app\\.env', 'cat /Users/ana/.aws/credentials', 'dir C:\\Users\\ana\\.ssh', 'type C:\\certs\\servidor.pem', 'cat .env.local']) {
    assert.equal(comandoSinAprobacion(c), false, c)
    assert.match(await peligro(c), /llaves o secretos/, c)
  }
  for (const c of ['type C:\\notas\\envios.txt', 'dir C:\\Users\\ana\\Documents', 'cat reporte-keyboard.txt', 'Get-Content C:\\app\\README.md']) {
    assert.equal(comandoSinAprobacion(c), true, c)
    assert.equal(await peligro(c), null, c)
  }
  assert.match(await peligro('ipconfig /release'), /^Ejecutar en tu PC/)
})

test('puede autorizar: un admin con la casilla apagada ya no aprueba; uno con ella encendida sí', async () => {
  const datos = tmp()
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '', solo_consulta: false }
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'luz', nombre: 'Luz', clave: 'clave-luz-123' })
  crearUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-ana-123', rol: 'admin', puedeAutorizar: false })
  crearUsuario(db, { usuario: 'beto', nombre: 'Beto', clave: 'clave-beto-123', rol: 'admin' }) // admin: encendida por defecto
  let emitidas = 0
  const obrero = proveedorFalso('obrero', (p) => {
    if (p.system.startsWith('Clasifica')) return { texto: '{"ruta":"herramientas","grupos":["archivos"],"skills":[]}' }
    if (!emitidas++) return { llamadas: [{ id: 'w1', nombre: 'archivo_escribir', args: { ruta: 'nota.txt', contenido: 'hola' } }] }
    return { texto: 'Listo.' }
  })
  const { servidor } = armar(config, { db, cabeza: proveedorFalso('cabeza', () => ({})), obrero, navegador: {} })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (usuario, clave) => {
    const r = await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario, clave }) })
    return r.headers.get('set-cookie').split(';')[0]
  }
  const [luz, ana, beto] = [await entrar('luz', 'clave-luz-123'), await entrar('ana', 'clave-ana-123'), await entrar('beto', 'clave-beto-123')]
  const pedir = (metodo, ruta, cuerpo, cookie) =>
    fetch(url + ruta, { method: metodo, headers: { 'content-type': 'application/json', 'x-mesa': '1', cookie }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) })
  try {
    const conv = await (await pedir('POST', '/api/conversaciones', {}, luz)).json()
    const pregunta = pedir('POST', `/api/conversaciones/${conv.id}/preguntar`, { texto: 'guarda nota' }, luz)
    let visibles = []
    for (let i = 0; i < 100 && !visibles.length; i++) {
      visibles = await (await pedir('GET', '/api/aprobaciones', undefined, beto)).json()
      if (!visibles.length) await new Promise((r) => setTimeout(r, 10))
    }
    assert.equal(visibles.length, 1)
    assert.deepEqual(await (await pedir('GET', '/api/aprobaciones', undefined, ana)).json(), [], 'sin la casilla no ve las de otros')
    assert.equal((await pedir('POST', `/api/aprobaciones/${visibles[0].id}`, { si: true }, ana)).status, 403)
    assert.equal((await pedir('POST', `/api/aprobaciones/${visibles[0].id}`, { si: true }, beto)).status, 200)
    await (await pregunta).text()
    const app = await (await fetch(url + '/app.js')).text()
    assert.match(app, /const puedeAutorizar = !!yo\.usuario\.puede_autorizar/)
  } finally {
    servidor.closeAllConnections()
    servidor.close()
  }
})

test('puede autorizar: al actualizar, los admin y dev que ya existían la tienen encendida (una sola vez)', () => {
  const archivo = path.join(tmp(), 'labcel.db')
  // Base «vieja»: un admin, un dev y un miembro con la casilla apagada, sin migraciones corridas.
  abrirBase(archivo).close()
  const vieja = new DatabaseSync(archivo)
  for (const [usuario, rol] of [['ana', 'admin'], ['dev1', 'dev'], ['luz', 'miembro']]) {
    vieja.prepare("INSERT INTO usuarios (usuario, nombre, clave_hash, rol, puede_autorizar) VALUES (?, ?, 'x', ?, 0)").run(usuario, usuario, rol)
  }
  vieja.exec('PRAGMA user_version = 0')
  vieja.close()

  const db = abrirBase(archivo)
  const casilla = (u) => db.prepare('SELECT puede_autorizar FROM usuarios WHERE usuario = ?').get(u).puede_autorizar
  assert.deepEqual([casilla('ana'), casilla('dev1'), casilla('luz')], [1, 1, 0])
  // Si después la apagan, se queda apagada al volver a abrir.
  db.prepare("UPDATE usuarios SET puede_autorizar = 0 WHERE usuario = 'ana'").run()
  db.close()
  const otra = abrirBase(archivo)
  assert.equal(otra.prepare("SELECT puede_autorizar FROM usuarios WHERE usuario = 'ana'").get().puede_autorizar, 0)
  otra.close()
})
