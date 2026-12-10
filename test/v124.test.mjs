// 1.24: recordatorios por WhatsApp: se preparan solos con los pendientes de cada persona; se mandan a mano.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearRecordatorios, textoRecordatorio, limpiarNumero } from '../src/recordatorios.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'

test('número y texto del recordatorio', () => {
  assert.equal(limpiarNumero('+52 1 (81) 1234-5678'), '5218112345678')
  assert.equal(limpiarNumero(''), '')
  assert.throws(() => limpiarNumero('12ab'), /lada/)
  const t = textoRecordatorio('Julio César', [
    { sesion: 'cobranza', texto: 'Mandar el reporte a Vanessa', estado: 'en_curso' },
    { sesion: 'bancos', texto: 'Llamar al banco', estado: 'pendiente' },
  ])
  assert.match(t, /^Hola Julio, buen día/)
  assert.match(t, /• cobranza: Mandar el reporte a Vanessa \(en curso\)/)
  assert.match(t, /• bancos: Llamar al banco\n/)
})

test('se preparan solos a la hora, uno por persona y día, y nunca se mandan solos', () => {
  const db = abrirBase(':memory:')
  const julio = crearUsuario(db, { usuario: 'julio', nombre: 'Julio', clave: 'clave-julio-1', rol: 'miembro' })
  crearUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-ana-1', rol: 'miembro' })
  let pendientes = [{ sesion: 'cobranza', texto: 'Mandar el reporte', estado: 'pendiente' }]
  const ventanas = { misPendientes: (u) => (u.usuario === 'julio' ? pendientes : []) }
  let reloj = new Date(2026, 11, 10, 8, 0) // jueves 8:00
  const r = crearRecordatorios({ db, ventanas, ahora: () => reloj })
  assert.equal(r.toca(), false, 'antes de las 8:30')
  reloj = new Date(2026, 11, 10, 8, 31)
  assert.equal(r.toca(), true)
  assert.equal(r.preparar(), 1)
  assert.equal(r.toca(), false, 'ya se prepararon hoy')
  let l = r.lista()
  assert.equal(l.recordatorios.length, 1)
  assert.equal(l.recordatorios[0].nombre, 'Julio')
  assert.equal(l.recordatorios[0].estado, 'listo')
  // Volver a preparar el mismo día lo pone al día, sin duplicar.
  pendientes = [...pendientes, { sesion: 'bancos', texto: 'Llamar al banco', estado: 'pendiente' }]
  r.preparar()
  l = r.lista()
  assert.equal(l.recordatorios.length, 1)
  assert.equal(l.recordatorios[0].pendientes, 2)
  // Lo manda una persona: queda como enviado y ya no se cambia ese día.
  r.marcar({ id: julio }, l.recordatorios[0].id, { estado: 'enviado', texto: 'Hola Julio, ¿cómo vas con el reporte?' })
  r.preparar()
  l = r.lista()
  assert.equal(l.recordatorios[0].estado, 'enviado')
  assert.equal(l.recordatorios[0].texto, 'Hola Julio, ¿cómo vas con el reporte?')
  assert.equal(r.cuantosListos(), 0)
  // Domingo no toca; apagado tampoco.
  reloj = new Date(2026, 11, 13, 9, 0)
  assert.equal(r.toca(), false)
  reloj = new Date(2026, 11, 14, 9, 0)
  assert.equal(r.toca(), true)
  r.cambiarAjustes({ id: julio }, { activo: false })
  assert.equal(r.toca(), false)
  assert.throws(() => r.cambiarAjustes({ id: julio }, { hora: '25:00' }), /08:30/)
  // Lo que nadie mandó el día anterior queda vencido.
  r.cambiarAjustes({ id: julio }, { activo: true })
  db.prepare("UPDATE recordatorios SET estado = 'listo'").run()
  r.preparar()
  assert.equal(db.prepare("SELECT estado FROM recordatorios WHERE dia = '2026-12-10'").get().estado, 'vencido')
})

test('recordatorios en LabCel: solo admin/dev, con número de WhatsApp por persona', async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-rec-'))
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  const julio = crearUsuario(db, { usuario: 'julio', nombre: 'Julio', clave: 'clave-julio-1', rol: 'miembro' })
  // Un tablero con algo para Julio.
  db.prepare('INSERT INTO tableros (agente, carpeta, sesion, lista) VALUES (?, ?, ?, ?)').run(
    'mesa@vps',
    '/p/cobranza',
    'cobranza',
    JSON.stringify([{ id: 'a', texto: 'Mandar el reporte a Vanessa', quien: 'Julio', estado: 'pendiente' }]),
  )
  const obrero = proveedorFalso('obrero', () => ({ texto: 'ok' }))
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor } = armar(config, { db, cabeza: obrero, obrero, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (u) =>
    (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario: u, clave: `clave-${u}-1` }) })).headers.get('set-cookie').split(';')[0]
  const como = (cookie) => async (metodo, ruta, cuerpo) => {
    const r = await fetch(url + ruta, { method: metodo, headers: { cookie, 'content-type': 'application/json', 'x-mesa': '1' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
    return { status: r.status, datos: await r.json().catch(() => null) }
  }
  const admin = como(await entrar('brayan'))
  const deJulio = como(await entrar('julio'))
  try {
    assert.equal((await deJulio('GET', '/api/recordatorios')).status, 403)
    assert.equal((await deJulio('GET', '/api/yo')).datos.recordatorios, null)
    assert.equal((await admin('GET', '/api/yo')).datos.recordatorios, 0)
    assert.equal((await admin('POST', '/api/recordatorios/preparar', {})).datos.listos, 1)
    assert.equal((await admin('GET', '/api/yo')).datos.recordatorios, 1)
    let l = (await admin('GET', '/api/recordatorios')).datos
    assert.equal(l.preparado, true)
    const rec = l.recordatorios[0]
    assert.match(rec.texto, /cobranza: Mandar el reporte a Vanessa/)
    assert.equal(rec.whatsapp, '')
    // El número se guarda limpio; uno malo se rechaza.
    assert.equal((await admin('PATCH', `/api/admin/usuarios/${julio}`, { whatsapp: '12' })).status, 400)
    assert.equal((await admin('PATCH', `/api/admin/usuarios/${julio}`, { whatsapp: '+52 1 81 1234 5678' })).status, 200)
    l = (await admin('GET', '/api/recordatorios')).datos
    assert.equal(l.recordatorios[0].whatsapp, '5218112345678')
    // Lo marca quien lo abrió en WhatsApp; queda en la bitácora.
    assert.equal((await deJulio('POST', `/api/recordatorios/${rec.id}`, { estado: 'enviado' })).status, 403)
    assert.equal((await admin('POST', `/api/recordatorios/${rec.id}`, { estado: 'enviado' })).status, 200)
    l = (await admin('GET', '/api/recordatorios')).datos
    assert.equal(l.recordatorios[0].estado, 'enviado')
    assert.equal(l.recordatorios[0].atendio, 'Brayan')
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM bitacora WHERE accion = 'recordatorio_enviado'").get().n, 1)
    assert.equal((await admin('POST', '/api/recordatorios/ajustes', { hora: '07:45' })).datos.hora, '07:45')
  } finally {
    await new Promise((r) => servidor.close(r))
  }
})
