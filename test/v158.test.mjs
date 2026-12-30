// Documentos (1.58): cada quien los suyos, compartir, versiones, papelera y el paso hacia el editor (simulado).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { crearUsuario } from '../src/auth.js'
import { abrirBase } from '../src/db.js'
import { crearDocumentos, leerDescubrimiento, limpiarNombre } from '../src/documentos.js'
import { armar } from '../src/iniciar.js'
import { proveedorFalso } from '../src/llm.js'
import { seEdita } from '../public/documentos.js'

const XML = '<x><action default="true" ext="docx" name="edit" urlsrc="https://ia.x/office/browser/abc/cool.html?"/><action ext="docx" name="view" urlsrc="https://ia.x/office/browser/abc/cool.html?permission=readonly&amp;"/><action ext="pdf" name="view" urlsrc="https://ia.x/office/browser/abc/cool.html?"/><action ext="pdf" name="view_comment" urlsrc="https://ia.x/office/browser/abc/cool.html?"/><action ext="pages" name="view" urlsrc="https://ia.x/office/browser/abc/cool.html?"/></x>'

test('qué abre el editor y nombres seguros', () => {
  const f = leerDescubrimiento(XML)
  assert.deepEqual(f.docx, { ruta: '/office/browser/abc/cool.html', editar: true })
  assert.equal(f.pdf.editar, true, 'un PDF se comenta')
  assert.equal(f.pages.editar, false)
  assert.equal(limpiarNombre('../../etc/pa<s>.docx'), 'pa_s_.docx')
  assert.equal(limpiarNombre('C:\\x\\Corte.xlsx'), 'Corte.xlsx')
  assert.ok(seEdita('a.XLSX') && seEdita('b.pdf') && !seEdita('c.mp4') && !seEdita(''))
})

async function preparar(t) {
  const visto = []
  const editor = http.createServer((q, r) => {
    const partes = []
    q.on('data', (d) => partes.push(d)).on('end', () => {
      visto.push({ url: q.url, cookie: q.headers.cookie })
      if (q.url === '/office/hosting/discovery') return r.end(XML)
      const a = /convert-to\/(\w+)$/.exec(q.url)
      if (a) return r.end(`${a[1]}:${Buffer.concat(partes).length > 0}`)
      r.end(`editor ${q.method}`)
    })
  })
  editor.on('upgrade', (q, s) => (visto.push({ url: q.url, vivo: true, cookie: q.headers.cookie }), s.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n'), s.on('data', (d) => s.write(`eco:${d}`)).on('end', () => s.end())))
  await new Promise((r) => editor.listen(0, '127.0.0.1', r))
  const db = abrirBase(':memory:')
  const clave = 'x'.repeat(12)
  for (const n of ['ana', 'beto', 'caro']) crearUsuario(db, { usuario: n, nombre: n, clave, rol: 'miembro' })
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-'))
  const f = proveedorFalso('x', () => ({ texto: 'ok' }))
  const { servidor } = armar({ puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '', documentos: `http://127.0.0.1:${editor.address().port}` }, { db, cabeza: f, obrero: f, navegador: {} })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  t.after(() => (servidor.close(), servidor.closeAllConnections(), editor.close(), editor.closeAllConnections()))
  const base = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (usuario) => {
    const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'x-mesa': '1' }, body: JSON.stringify({ usuario, clave }) })
    const cookie = r.headers.get('set-cookie').split(';')[0]
    const pedir = async (metodo, ruta, cuerpo, mas = {}) => {
      const x = await fetch(base + ruta, { method: metodo, headers: { cookie, 'x-mesa': '1', ...mas }, body: cuerpo === undefined ? undefined : Buffer.isBuffer(cuerpo) ? cuerpo : JSON.stringify(cuerpo) })
      const texto = await x.text()
      let j = null
      try { j = JSON.parse(texto) } catch {}
      return { estado: x.status, j, texto, cabeceras: x.headers }
    }
    return { cookie, pedir, subir: (nombre, t2) => pedir('POST', '/api/documentos', Buffer.from(t2), { 'x-nombre': encodeURIComponent(nombre) }) }
  }
  return { db, datos, base, visto, puerto: servidor.address().port, ana: await entrar('ana'), beto: await entrar('beto'), caro: await entrar('caro') }
}
const llaveDe = (a) => `access_token=${a.j.llave}`

test('subir, abrir, guardar, compartir, versiones y papelera', async (t) => {
  const { db, datos, base, ana, beto, caro, puerto } = await preparar(t)
  const d = (await ana.subir('Horario año.docx', 'uno')).j
  assert.equal(d.nombre, 'Horario año.docx')
  // Nadie más lo ve ni lo toca, y se contesta como si no existiera.
  const vacia = await beto.pedir('GET', '/api/documentos')
  assert.equal(vacia.j.documentos?.length, 0, vacia.texto)
  for (const [m, r] of [['POST', 'abrir'], ['GET', 'archivo'], ['GET', 'versiones'], ['POST', 'papelera'], ['POST', 'compartir']]) assert.equal((await beto.pedir(m, `/api/documentos/${d.id}/${r}`, m === 'POST' ? {} : undefined)).estado, 404, r)

  const a = await ana.pedir('POST', `/api/documentos/${d.id}/abrir`, {})
  assert.equal(new URL(a.j.accion, base).searchParams.get('WOPISrc'), `http://127.0.0.1:${puerto}/api/wopi/files/${d.id}`)
  assert.ok(!a.j.accion.includes(a.j.llave), 'la llave no va en la dirección')
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM docs_llaves WHERE huella = ?').get(a.j.llave).n, 0, 'en la base solo su huella')
  const w = `${base}/api/wopi/files/${d.id}`
  const info = await (await fetch(`${w}?${llaveDe(a)}`)).json()
  assert.deepEqual([info.BaseFileName, info.Size, info.UserCanWrite, info.UserFriendlyName], ['Horario año.docx', 3, true, 'ana'])
  assert.equal(await (await fetch(`${w}/contents?${llaveDe(a)}`)).text(), 'uno')
  // Sin llave, con la de otro documento o desde afuera del servidor: nada.
  assert.equal((await fetch(w)).status, 401)
  assert.equal((await fetch(`${base}/api/wopi/files/${d.id + 1}?${llaveDe(a)}`)).status, 401)
  assert.equal((await fetch(`${w}?${llaveDe(a)}`, { headers: { 'x-forwarded-for': '1.2.3.4' } })).status, 404)

  const poner = (llave, texto, antes) => fetch(`${w}/contents?${llave}`, { method: 'POST', body: texto, headers: antes ? { 'x-cool-wopi-timestamp': antes } : {} })
  const g = await (await poner(llaveDe(a), 'dos', info.LastModifiedTime)).json()
  assert.ok(Date.parse(g.LastModifiedTime) > Date.parse(info.LastModifiedTime))
  const choque = await poner(llaveDe(a), 'tres', info.LastModifiedTime)
  assert.deepEqual([choque.status, (await choque.json()).COOLStatusCode], [409, 1010], 'cambió por fuera: el editor pregunta')
  assert.equal((await poner(llaveDe(a), '')).status, 400, 'nunca se queda vacío')
  assert.equal((await ana.pedir('GET', `/api/documentos/${d.id}/archivo`)).texto, 'dos')

  // Compartido solo para ver: abre pero no guarda; al quitarlo, su llave deja de servir.
  const idDe = (n) => db.prepare('SELECT id FROM usuarios WHERE usuario = ?').get(n).id
  await ana.pedir('POST', `/api/documentos/${d.id}/compartir`, { usuario_id: idDe('beto'), como: 'ver' })
  assert.equal((await beto.pedir('GET', '/api/documentos')).j.documentos[0].permiso, 'ver')
  const b = await beto.pedir('POST', `/api/documentos/${d.id}/abrir`, {})
  assert.equal(b.j.editar, false)
  assert.equal((await (await fetch(`${w}?${llaveDe(b)}`)).json()).UserCanWrite, false)
  assert.equal((await poner(llaveDe(b), 'x')).status, 403)
  assert.equal((await beto.pedir('PATCH', `/api/documentos/${d.id}`, { nombre: 'z' })).estado, 403)
  await ana.pedir('POST', `/api/documentos/${d.id}/compartir`, { usuario_id: idDe('beto'), como: 'editar' })
  assert.equal((await poner(llaveDe(b), 'de beto')).status, 200)
  await ana.pedir('POST', `/api/documentos/${d.id}/compartir`, { usuario_id: idDe('beto'), como: 'no' })
  assert.equal((await poner(llaveDe(b), 'x')).status, 401)

  const vs = (await ana.pedir('GET', `/api/documentos/${d.id}/versiones`)).j
  assert.equal(vs.length, 1, 'una copia cada 10 minutos como mucho')
  await ana.pedir('POST', `/api/documentos/${d.id}/regresar`, { v: vs[0].v })
  assert.equal((await ana.pedir('GET', `/api/documentos/${d.id}/archivo`)).texto, 'uno')
  assert.equal((await ana.pedir('GET', `/api/documentos/${d.id}/versiones`)).j.length, 2, 'lo de ahora también queda')
  assert.equal((await ana.pedir('GET', `/api/documentos/${d.id}/archivo?v=../../mesa`)).estado, 404)

  assert.equal((await ana.pedir('PATCH', `/api/documentos/${d.id}`, { nombre: 'Otro' })).j.nombre, 'Otro.docx')
  await ana.pedir('POST', `/api/documentos/${d.id}/papelera`, { si: true })
  assert.equal((await ana.pedir('POST', `/api/documentos/${d.id}/abrir`, {})).estado, 404)
  assert.equal((await poner(llaveDe(a), 'x')).status, 401)
  await ana.pedir('POST', `/api/documentos/${d.id}/papelera`, { si: false })
  assert.equal((await ana.pedir('GET', `/api/documentos/${d.id}/archivo`)).texto, 'uno')

  // A los 30 días en la papelera se borra de verdad.
  await ana.pedir('POST', `/api/documentos/${d.id}/papelera`, { si: true })
  const otro = (await caro.subir('b.txt', 'b')).j
  crearDocumentos({ db, carpeta: datos, ahora: () => Date.now() + 31 * 86400_000 }).limpiar()
  assert.deepEqual(fs.readdirSync(path.join(datos, 'documentos')), [String(otro.id)])
})

test('nuevos, convertir y el paso al editor: solo con sesión y solo lo suyo', async (t) => {
  const { base, visto, ana, puerto } = await preparar(t)
  const n = (await ana.pedir('POST', '/api/documentos/nuevo', { tipo: 'excel' })).j
  assert.equal(n.nombre, 'Hoja de cálculo.xlsx')
  assert.equal((await ana.pedir('GET', `/api/documentos/${n.id}/archivo`)).texto, 'xlsx:true')
  assert.equal((await ana.pedir('POST', '/api/documentos/nuevo', { tipo: 'virus' })).estado, 400)
  const pdf = (await ana.subir('Contrato.pdf', 'p')).j
  assert.equal((await ana.pedir('POST', `/api/documentos/${pdf.id}/editable`, {})).j.nombre, 'Contrato (para editar).odg')
  const baja = await ana.pedir('GET', `/api/documentos/${n.id}/archivo?como=pdf`)
  assert.match(baja.cabeceras.get('content-disposition'), /\.pdf/)
  assert.equal((await ana.pedir('POST', `/api/documentos/${(await ana.subir('v.mp4', 'v')).j.id}/abrir`, {})).estado, 415)

  assert.equal((await ana.pedir('GET', '/office/browser/abc/cool.html')).texto, 'editor GET')
  assert.ok(visto.every((v) => !v.cookie), 'la sesión nunca le llega al editor')
  assert.equal((await fetch(`${base}/office/browser/abc/cool.html`)).status, 401)
  const src = (u) => encodeURIComponent(encodeURIComponent(u))
  for (const r of ['/office/cool/convert-to/pdf', '/office/cool/adminws', '/office/hosting/discovery', `/office/cool/${src('http://127.0.0.1:1/x')}/ws`, `/office/cool/${src(`http://127.0.0.1:${puerto}/api/yo`)}/ws`]) assert.equal((await ana.pedir('GET', r)).estado, 404, r)

  const vivo = (cookie) => new Promise((r) => {
    const s = net.connect(puerto, '127.0.0.1')
    let junto = ''
    s.on('data', (d) => { junto += d; if (/101 .*\r\n\r\n$/s.test(junto)) s.write('hola'); if (junto.includes('eco:hola')) (s.destroy(), r(junto)) })
    s.on('close', () => r(junto))
    s.write(`GET /office/cool/${src(`http://127.0.0.1:${puerto}/api/wopi/files/1`)}/ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n${cookie ? `Cookie: ${cookie}\r\n` : ''}\r\n`)
  })
  assert.match(await vivo(ana.cookie), /eco:hola/)
  assert.match(await vivo(''), /^HTTP\/1\.1 401/)
  assert.ok(!visto.find((v) => v.vivo).cookie)
})
