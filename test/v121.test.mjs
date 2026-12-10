// 1.21: pendientes del equipo por ventana (.labcel/tablero.json), en vivo, desde la ventana, el asistente y «Mis pendientes».
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearAgenteVentanas, esDeUsuario, aplicarCambioTablero } from '../src/ventanas.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'

const { crearAgente, leerTablero, cambiarTablero, aplicarCambio, normalizarTablero } = createRequire(import.meta.url)('../agente-ventanas/ventanas.js')

test('tablero: forma, cambios, archivo roto intacto y de quién es cada pendiente', () => {
  const lista = normalizarTablero({ pendientes: [{ texto: ' Conciliar banco ', quien: 'vanessa', estado: 'en curso' }, { texto: '' }, { id: 'x1', texto: 'Script diario', quien: 'codex', estado: 'raro' }] })
  assert.equal(lista.length, 2)
  assert.match(lista[0].id, /^h[0-9a-f]{8}$/)
  assert.equal(lista[0].texto, 'Conciliar banco')
  assert.equal(lista[0].estado, 'en_curso')
  assert.equal(lista[1].estado, 'pendiente')
  assert.throws(() => normalizarTablero({ otra: 1 }), /pendientes/)

  let l = aplicarCambio([], { accion: 'agregar', id: 'a1', texto: 'Llamar a Ruiz', quien: 'brayan', por: 'brayan' }, 't0')
  l = aplicarCambio(l, { accion: 'estado', id: 'a1', estado: 'hecho', por: 'julio' }, 't1')
  assert.deepEqual(l, [{ id: 'a1', texto: 'Llamar a Ruiz', quien: 'brayan', estado: 'hecho', actualizado: 't1', por: 'julio' }])
  assert.throws(() => aplicarCambio(l, { accion: 'estado', id: 'no', estado: 'hecho' }), /ya no está/)
  assert.deepEqual(aplicarCambio(l, { accion: 'borrar', id: 'a1' }), [])
  // La copia del servidor hace lo mismo.
  assert.deepEqual(aplicarCambioTablero(l, { accion: 'estado', id: 'a1', estado: 'en_curso', por: 'x' }, 't2')[0].estado, 'en_curso')

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-tab-'))
  assert.equal(leerTablero(dir), null)
  cambiarTablero(dir, { accion: 'agregar', id: 'b1', texto: 'Revisar depósito', quien: 'vanessa' })
  assert.equal(leerTablero(dir).lista[0].texto, 'Revisar depósito')
  fs.writeFileSync(path.join(dir, '.labcel', 'tablero.json'), '{ roto')
  assert.match(leerTablero(dir).error, /JSON válido/)
  assert.throws(() => cambiarTablero(dir, { accion: 'agregar', id: 'b2', texto: 'otro' }), /JSON válido/)
  assert.equal(fs.readFileSync(path.join(dir, '.labcel', 'tablero.json'), 'utf8'), '{ roto', 'no se pisa lo que escribió Claude')

  const vane = { usuario: 'vane', nombre: 'Vanessa López' }
  assert.ok(esDeUsuario('vane', vane))
  assert.ok(esDeUsuario('Vanessa', vane))
  assert.ok(esDeUsuario('vanessa lópez', vane))
  assert.ok(!esDeUsuario('codex', vane))
  assert.ok(!esDeUsuario('', vane))
})

test('pendientes en vivo: ventana, archivo, asistente y «Mis pendientes»', async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-pend-'))
  const carpeta = path.join(datos, 'proyectos', 'financiera')
  fs.mkdirSync(carpeta, { recursive: true })
  const db = abrirBase(':memory:')
  const brayan = crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  crearUsuario(db, { usuario: 'vane', nombre: 'Vanessa López', clave: 'clave-vane-1', rol: 'miembro' })
  crearUsuario(db, { usuario: 'julio', nombre: 'Julio', clave: 'clave-julio-1', rol: 'miembro' })
  const obrero = proveedorFalso('obrero', () => ({ texto: 'ok' }))
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor, ventanas } = armar(config, { db, cabeza: obrero, obrero, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (u) =>
    (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario: u, clave: `clave-${u}-1` }) })).headers.get('set-cookie').split(';')[0]
  const como = (cookie) => async (metodo, ruta, cuerpo) => {
    const r = await fetch(url + ruta, { method: metodo, headers: { cookie, 'content-type': 'application/json', 'x-mesa': '1' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
    return { status: r.status, datos: await r.json().catch(() => null) }
  }
  const admin = como(await entrar('brayan'))
  const deVane = como(await entrar('vane'))
  const deJulio = como(await entrar('julio'))

  const tmux = async (args) => {
    if (args[0] === 'list-panes') return ['%5', 'financiera', 'claude', carpeta, 'claude', 120, 40].join('\t') + '\n'
    if (args[0] === 'capture-pane') return '│ > │'
    return ''
  }
  const { token } = crearAgenteVentanas(db, { nombre: 'mesa@vps', usuarioId: brayan })
  const agente = crearAgente({ servidor: url, llave: token, tmux, equipo: 'vps', cuenta: 'mesa', casa: path.join(datos, 'casa'), ritmo: { info: 0, relevo: 0, tecla: 0 } })
  const vueltas = async (n) => {
    for (let i = 0; i < n; i++) await agente.ciclo()
  }
  const archivo = path.join(carpeta, '.labcel', 'tablero.json')
  try {
    await vueltas(1)
    const id = (await admin('GET', '/api/ventanas')).datos[0].id
    const base = `/api/ventanas/${id}/5/pendientes`
    let t = (await admin('GET', base)).datos
    assert.deepEqual(t.lista, [])
    assert.deepEqual(t.equipo.map((u) => u.usuario), ['brayan'])

    // Agregar desde LabCel: se ve al momento y el agente lo escribe en el archivo (con instrucciones para Claude).
    assert.equal((await admin('POST', base, { accion: 'agregar', texto: '' })).status, 400)
    const nuevo = (await admin('POST', base, { accion: 'agregar', texto: 'Pedir referencia del depósito de $480', quien: 'vane' })).datos
    assert.equal((await admin('GET', base)).datos.lista[0].texto, 'Pedir referencia del depósito de $480')
    await vueltas(1)
    assert.equal(JSON.parse(fs.readFileSync(archivo, 'utf8')).pendientes[0].id, nuevo.id)
    assert.match(fs.readFileSync(path.join(carpeta, 'CLAUDE.local.md'), 'utf8'), /\.labcel\/tablero\.json/)
    assert.ok(JSON.parse(fs.readFileSync(path.join(carpeta, '.claude', 'settings.local.json'), 'utf8')).permissions.allow.includes('Edit(./.labcel/tablero.json)'))

    // Claude reparte trabajo a un ayudante: edita el archivo y llega solo a LabCel.
    const enArchivo = JSON.parse(fs.readFileSync(archivo, 'utf8'))
    enArchivo.pendientes.push({ id: 'c1', texto: 'Script de conciliación diaria', quien: 'codex', estado: 'en_curso', por: 'claude' })
    fs.writeFileSync(archivo, JSON.stringify(enArchivo))
    await vueltas(2)
    t = (await admin('GET', base)).datos
    assert.deepEqual(t.lista.map((p) => [p.quien, p.estado]), [['vane', 'pendiente'], ['codex', 'en_curso']])

    // Los asistentes contestan también con el tablero.
    let listo = false
    const pedido = ventanas.pedir('mesa@vps', 'financiera', { tipo: 'contexto' }).finally(() => (listo = true))
    while (!listo) await vueltas(1)
    assert.match((await pedido).texto, /PENDIENTES DEL EQUIPO[\s\S]*\[en curso\] codex: Script de conciliación diaria/)

    // Vanessa y Julio usan el asistente «Financiera» (sin acceso a la ventana).
    assert.equal((await deVane('GET', base)).status, 403)
    const asis = (await admin('POST', '/api/admin/asistentes', { nombre: 'Financiera', agente: 'mesa@vps', sesion: 'financiera', todos: true })).datos.id
    const deAsis = `/api/asistentes/${asis}/pendientes`
    assert.equal((await deVane('GET', deAsis)).datos.lista.length, 2)
    // Julio no puede marcar lo de Vanessa ni borrar; Vanessa sí marca lo suyo; nadie que no sea admin borra.
    assert.equal((await deJulio('POST', deAsis, { accion: 'estado', id: nuevo.id, estado: 'hecho' })).status, 403)
    assert.equal((await deVane('POST', deAsis, { accion: 'estado', id: 'c1', estado: 'hecho' })).status, 403)
    assert.equal((await deVane('POST', deAsis, { accion: 'borrar', id: nuevo.id })).status, 403)
    assert.equal((await deVane('POST', deAsis, { accion: 'estado', id: nuevo.id, estado: 'en_curso' })).status, 200)
    assert.equal((await deJulio('POST', deAsis, { accion: 'agregar', texto: 'Revisar factura 120', quien: 'julio' })).status, 200)

    // «Mis pendientes»: lo de cada quien en todas las ventanas, con su asistente.
    const mios = (await deVane('GET', '/api/pendientes/mios')).datos
    assert.deepEqual(mios.map((p) => [p.texto, p.estado, p.asistente?.nombre]), [['Pedir referencia del depósito de $480', 'en_curso', 'Financiera']])
    assert.equal((await deJulio('POST', '/api/pendientes/mios', { agente: 'mesa@vps', carpeta, id: nuevo.id, estado: 'hecho' })).status, 403)
    assert.equal((await deVane('POST', '/api/pendientes/mios', { agente: 'mesa@vps', carpeta, id: nuevo.id, estado: 'hecho' })).status, 200)
    assert.deepEqual((await deVane('GET', '/api/pendientes/mios')).datos, [])
    await vueltas(2)
    const final = JSON.parse(fs.readFileSync(archivo, 'utf8')).pendientes
    assert.deepEqual(final.map((p) => [p.texto, p.estado, p.por]), [
      ['Pedir referencia del depósito de $480', 'hecho', 'vane'],
      ['Script de conciliación diaria', 'en_curso', 'claude'],
      ['Revisar factura 120', 'pendiente', 'julio'],
    ])

    // Borrar: solo admin/dev.
    assert.equal((await admin('POST', base, { accion: 'borrar', id: 'c1' })).status, 200)
    await vueltas(2)
    assert.equal(JSON.parse(fs.readFileSync(archivo, 'utf8')).pendientes.length, 2)

    // Si Claude deja el archivo roto: se avisa y no se cambia nada hasta que lo arregle.
    fs.writeFileSync(archivo, '{ "pendientes": [ roto')
    await vueltas(2)
    assert.match((await admin('GET', base)).datos.error, /JSON válido/)
    assert.equal((await admin('POST', base, { accion: 'agregar', texto: 'algo' })).status, 409)
    assert.equal(fs.readFileSync(archivo, 'utf8'), '{ "pendientes": [ roto')

    const acciones = db.prepare("SELECT accion FROM bitacora WHERE accion LIKE 'pendiente_%' ORDER BY id").all().map((r) => r.accion)
    assert.deepEqual(acciones, ['pendiente_agregar', 'pendiente_estado', 'pendiente_agregar', 'pendiente_estado', 'pendiente_borrar'])
  } finally {
    await new Promise((r) => servidor.close(r))
  }
})
