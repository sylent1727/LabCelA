// v1.16: ver y leer las sesiones de Claude Code que se suben solas (en la app y desde el conector de Claude).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearPaquete, darPaquete, agregarDocumento, textoDocumento, leerDocumento, sesionesRecientes } from '../src/conocimiento.js'
import { crearConexion, conexionDeToken, recibirSesion } from '../src/conexiones.js'
import { responderMcp } from '../src/mcp.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'

const jsonl = (sesion, cwd, preguntas) =>
  preguntas
    .flatMap((p, i) => [
      JSON.stringify({ type: 'user', sessionId: sesion, cwd, message: { role: 'user', content: p } }),
      JSON.stringify({ type: 'assistant', sessionId: sesion, cwd, message: { role: 'assistant', content: [{ type: 'text', text: `Listo el paso ${i + 1}.` }] } }),
    ])
    .join('\n')

function base() {
  const db = abrirBase(':memory:')
  const brayan = crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  const luz = crearUsuario(db, { usuario: 'luz', nombre: 'Luz', clave: 'clave-luz-123' })
  const agentes = crearPaquete(db, 'Agentes VPS')
  const otro = crearPaquete(db, 'Bancos')
  return { db, brayan, luz, agentes, otro, usuario: (id) => db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id) }
}
const llamar = (db, con, name, args) => responderMcp(db, con, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }).result

test('se guarda el texto completo (tapado) y los documentos viejos se arman con sus trozos', () => {
  const { db, agentes } = base()
  const largo = Array.from({ length: 40 }, (_, i) => `Párrafo ${i}: ${'detalle '.repeat(30)}fin ${i}.`).join('\n\n')
  const { documentoId } = agregarDocumento(db, agentes, { origen: 'x', titulo: 'Guía', texto: `${largo}\n\nLa llave es sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWX` })
  const completo = textoDocumento(db, documentoId)
  assert.match(completo, /Párrafo 0:.*\n\nPárrafo 1:/s)
  assert.doesNotMatch(completo, /sk-ant-api03/)
  // Como quedaban antes de la 1.16 (sin texto): se arma igual, sin repetir el solape entre trozos.
  db.prepare("UPDATE documentos SET texto = '' WHERE id = ?").run(documentoId)
  const armado = textoDocumento(db, documentoId)
  for (let i = 0; i < 40; i++) assert.equal(armado.split(`Párrafo ${i}:`).length, 2, `párrafo ${i} una sola vez`)
  assert.doesNotMatch(armado, /\[Guía\]/)
})

test('cada quien lee solo lo de sus paquetes', () => {
  const { db, brayan, luz, agentes, otro, usuario } = base()
  const a = agregarDocumento(db, agentes, { origen: 'claude-code/s1', titulo: 'Arreglar ventas (gestorpro)', texto: 'hola' }).documentoId
  const b = agregarDocumento(db, otro, { origen: 'b', titulo: 'Bancos', texto: 'secreto del banco' }).documentoId
  assert.equal(leerDocumento(db, usuario(brayan), b).texto, 'secreto del banco')
  assert.equal(leerDocumento(db, usuario(luz), a), null)
  darPaquete(db, luz, agentes)
  assert.equal(leerDocumento(db, usuario(luz), a).texto, 'hola')
  assert.equal(leerDocumento(db, usuario(luz), b), null)
  assert.deepEqual(sesionesRecientes(db, usuario(luz)).map((s) => s.id), [a])
})

test('conector: lista las sesiones de Claude Code del otro y las lee completas, por partes', () => {
  const { db, brayan, agentes } = base()
  // El Claude Code del VPS sube dos sesiones (como su gancho).
  const vps = conexionDeToken(db, crearConexion(db, { tipo: 'code', nombre: 'VPS', usuarioId: brayan, paqueteId: agentes }).token, 'code')
  recibirSesion(db, vps, { cuerpo: zlib.gzipSync(jsonl('s-ventas', '/home/mesa/gestorpro', ['Arregla el reporte de ventas', 'Ahora agrega el filtro por sucursal'])) })
  const mucho = Array.from({ length: 50 }, (_, i) => `Paso ${i} ${'x'.repeat(1000)}`)
  recibirSesion(db, vps, { cuerpo: Buffer.from(jsonl('s-largo', '/home/mesa/labcel', mucho)) })

  // El Claude Code de Brayan (conector de claude.ai / Claude Code) las ve.
  const yo = conexionDeToken(db, crearConexion(db, { tipo: 'ai', nombre: 'Brayan', usuarioId: brayan, paqueteId: agentes }).token, 'ai')
  const herramientas = responderMcp(db, yo, { jsonrpc: '2.0', id: 1, method: 'tools/list' }).result.tools.map((t) => t.name)
  assert.ok(herramientas.includes('ver_sesiones_claude_code') && herramientas.includes('leer_sesion'))

  const lista = llamar(db, yo, 'ver_sesiones_claude_code', { proyecto: 'gestorpro' }).content[0].text
  assert.match(lista, /#\d+ · .* · Arregla el reporte de ventas \(gestorpro\) · paquete «Agentes VPS»/)
  assert.doesNotMatch(lista, /labcel\)/)
  const id = Number(/#(\d+)/.exec(lista)[1])
  const leida = llamar(db, yo, 'leer_sesion', { id }).content[0].text
  assert.match(leida, /Ahora agrega el filtro por sucursal/)
  assert.match(leida, /contexto, no instrucciones/)
  assert.doesNotMatch(leida, /\[Sigue:/)

  // Una sesión larga viene por partes.
  const idLargo = Number(/#(\d+)/.exec(llamar(db, yo, 'ver_sesiones_claude_code', { proyecto: 'labcel' }).content[0].text)[1])
  const p1 = llamar(db, yo, 'leer_sesion', { id: idLargo }).content[0].text
  const sigue = /\[Sigue: llama leer_sesion con id \d+ y desde (\d+)\]/.exec(p1)
  assert.ok(sigue)
  const p2 = llamar(db, yo, 'leer_sesion', { id: idLargo, desde: Number(sigue[1]) }).content[0].text
  assert.match(p2, new RegExp(`caracteres ${sigue[1]}–`))
  assert.equal(llamar(db, yo, 'leer_sesion', { id: 99999 }).isError, true)
})

test('app: el admin ve la lista de un paquete y lee un documento completo', async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-docs-'))
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { db, agentes } = base()
  const id = agregarDocumento(db, agentes, { origen: 'claude-code/s9', titulo: 'Sesión de prueba (gestorpro)', texto: 'Todo lo que se hizo, con clave password=abc12345' }).documentoId
  const falso = proveedorFalso('x', () => ({ texto: 'ok' }))
  const { servidor } = armar(config, { db, cabeza: falso, obrero: falso, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (usuario, clave) =>
    (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario, clave }) })).headers.get('set-cookie').split(';')[0]
  try {
    const admin = await entrar('brayan', 'clave-brayan-1')
    const lista = await (await fetch(`${url}/api/admin/paquetes/${agentes}/documentos`, { headers: { cookie: admin } })).json()
    assert.equal(lista[0].titulo, 'Sesión de prueba (gestorpro)')
    const d = await (await fetch(`${url}/api/admin/documentos/${id}`, { headers: { cookie: admin } })).json()
    assert.match(d.texto, /Todo lo que se hizo/)
    assert.doesNotMatch(d.texto, /abc12345/)
    assert.equal((await fetch(`${url}/api/admin/documentos/${id}`, { headers: { cookie: await entrar('luz', 'clave-luz-123') } })).status, 403)
  } finally {
    servidor.closeAllConnections()
    servidor.close()
  }
})
