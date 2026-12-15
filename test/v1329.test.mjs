// 1.32.9: WhatsApp elige bien el chat. Una persona y un grupo con el mismo nombre (p. ej. «Supervision CCF»): sin
// decir nada, la persona; «al grupo», el grupo. Y un número (8671307191) abre directo el chat de ese número aunque en
// la lista salga con el nombre del contacto («Jefe David»): antes el primer intento por número no lo encontraba y la
// IA tenía que buscarlo por nombre y pedir el sí otra vez.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { numeroDeChat, normalChat, elegirCandidato } from '../src/whatsapp.js'
import { HERRAMIENTAS } from '../src/herramientas.js'

test('número de teléfono: 10 dígitos lleva 52 (México); con lada se queda; un nombre no es número', () => {
  assert.equal(numeroDeChat('8671307191'), '528671307191')
  assert.equal(numeroDeChat('867 130 7191'), '528671307191')
  assert.equal(numeroDeChat('+52 1 867 130 7191'), '5218671307191')
  assert.equal(numeroDeChat('Supervision CCF'), '')
  assert.equal(numeroDeChat('Jefe David'), '')
  assert.equal(numeroDeChat('123'), '')
})

test('nombres iguales sin importar acentos ni mayúsculas', () => {
  assert.equal(normalChat('Supervisión  CCF'), normalChat('supervision ccf'))
  assert.notEqual(normalChat('Supervision CCF'), normalChat('Supervision CCF 2'))
})

test('persona y grupo con el mismo nombre: la persona salvo que pidan el grupo', () => {
  const ambos = [{ i: 0, grupo: true }, { i: 3, grupo: false }]
  assert.equal(elegirCandidato(ambos), 3, 'sin decir: la persona')
  assert.equal(elegirCandidato(ambos, 'persona'), 3)
  assert.equal(elegirCandidato(ambos, 'grupo'), 0)
  assert.equal(elegirCandidato([{ i: 1, grupo: false }], 'grupo'), -1, 'pidió el grupo y solo hay persona: no se manda a la persona')
  assert.equal(elegirCandidato([{ i: 2, grupo: null }], 'grupo'), 2, 'si no se sabe, el que hay')
  assert.equal(elegirCandidato([]), -1)
})

test('las herramientas de WhatsApp aceptan número y tipo; enviar al grupo lo dice en el permiso', async () => {
  const enviar = HERRAMIENTAS.find((h) => h.nombre === 'whatsapp_enviar')
  assert.deepEqual(enviar.parametros.properties.tipo.enum, ['persona', 'grupo'])
  assert.deepEqual(enviar.parametros.required, ['puesto', 'chat', 'texto'], 'tipo es opcional')
  assert.match(enviar.parametros.properties.chat.description, /número de teléfono/)
  assert.match(await enviar.peligro({ chat: 'Supervision CCF', texto: 'hola', tipo: 'grupo' }), /«Supervision CCF» \(el grupo\)/)
  assert.doesNotMatch(await enviar.peligro({ chat: 'Supervision CCF', texto: 'hola' }), /grupo/)
  const pedidos = []
  const ctx = { usuario: { id: 1 }, whatsapp: { permitido: () => ({ id: 'yo:1' }), enviar: async (...a) => (pedidos.push(a), 'ok') } }
  await enviar.ejecutar({ puesto: 'mío', chat: '8671307191', texto: 'hola' }, ctx)
  await enviar.ejecutar({ puesto: 'mío', chat: 'Supervision CCF', texto: 'hola', tipo: 'grupo' }, ctx)
  assert.deepEqual(pedidos, [['yo:1', '8671307191', 'hola', ''], ['yo:1', 'Supervision CCF', 'hola', 'grupo']])
  const leer = HERRAMIENTAS.find((h) => h.nombre === 'whatsapp_leer')
  assert.ok(leer.parametros.properties.tipo)
})

// Con Edge real contra una página que imita WhatsApp Web (buscador, persona y grupo con el mismo nombre, y abrir por
// número). Solo con MESA_PRUEBA_NAVEGADOR=1.
test('navegador real: persona o grupo con el mismo nombre, y por número', { skip: process.env.MESA_PRUEBA_NAVEGADOR !== '1' }, async () => {
  const http = await import('node:http')
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const { crearGestorNavegador } = await import('../src/navegador.js')
  const { crearWhatsApp } = await import('../src/whatsapp.js')
  const { abrirBase } = await import('../src/db.js')
  const html = `<!doctype html><meta charset="utf-8"><body>
    <div id="side"><div contenteditable="true" id="buscar"></div></div>
    <div id="pane-side"></div>
    <div id="donde"></div>
    <script>
      const chats = [
        { titulo: 'Supervision CCF', grupo: true, numero: '' },
        { titulo: 'Jefe David', grupo: false, numero: '528671307191' },
        { titulo: 'Supervisión CCF', grupo: false, numero: '528671000000' },
      ]
      const enviados = (window.enviados = [])
      const norm = (t) => t.normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase()
      function abrir(c) {
        document.getElementById('donde').innerHTML = '<div id="main"><header><span title="' + c.titulo + '">' + c.titulo + '</span>' +
          (c.grupo ? '<span title="Ana, Beto, Tú">Ana, Beto, Tú</span>' : '') + '</header><footer><div contenteditable="true" id="caja"></div></footer></div>'
        document.getElementById('caja').addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            enviados.push({ a: c.titulo, grupo: c.grupo, texto: e.target.innerText })
            e.target.innerText = ''
            e.preventDefault()
          }
        })
      }
      function lista(filtro = '') {
        const caja = document.getElementById('pane-side')
        caja.innerHTML = ''
        for (const c of chats.filter((x) => !filtro || norm(x.titulo).includes(norm(filtro)))) {
          const fila = document.createElement('div')
          fila.setAttribute('role', 'listitem')
          fila.innerHTML = '<span title="' + c.titulo + '">' + c.titulo + '</span>'
          fila.firstChild.addEventListener('click', () => abrir(c))
          caja.appendChild(fila)
        }
      }
      lista()
      document.getElementById('buscar').addEventListener('input', (e) => lista(e.target.innerText.trim()))
      const tel = new URLSearchParams(location.search).get('phone')
      if (tel) abrir(chats.find((c) => c.numero === tel) || { titulo: '+' + tel, grupo: false })
    </script>`
  const pagina = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(html)
  })
  await new Promise((r) => pagina.listen(0, '127.0.0.1', r))
  const db = abrirBase(':memory:')
  const pid = Number(db.prepare("INSERT INTO puestos (nombre) VALUES ('Victoria')").run().lastInsertRowid)
  const nav = crearGestorNavegador({ carpetaDatos: fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-1329-')), canal: 'msedge', sinVentana: true })
  const wa = crearWhatsApp({ db, navegador: nav, url: `http://127.0.0.1:${pagina.address().port}/` })
  const enviados = async () => (await nav.pagina({ id: `puesto-${pid}`, usuario: `puesto-${pid}`, mantenerAbierto: true })).evaluate(() => window.enviados)
  try {
    assert.match(await wa.enviar(pid, 'supervision ccf', 'a la persona'), /\(persona\)/)
    assert.deepEqual((await enviados()).at(-1), { a: 'Supervisión CCF', grupo: false, texto: 'a la persona' })
    assert.match(await wa.enviar(pid, 'Supervision CCF', 'al grupo', 'grupo'), /\(grupo\)/)
    assert.deepEqual((await enviados()).at(-1), { a: 'Supervision CCF', grupo: true, texto: 'al grupo' })
    assert.match(await wa.enviar(pid, '8671307191', 'a David por número'), /Jefe David/)
    assert.deepEqual((await enviados()).at(-1), { a: 'Jefe David', grupo: false, texto: 'a David por número' })
  } finally {
    await nav.cerrarTodo()
    pagina.close()
  }
})

// Navegador a un lado del Chat (1.32.9): la misma vista del panel Navegador, en una columna del Chat.
test('navegador a un lado del Chat: columna, botón, se abre solo y la vista en vivo no se queda en blanco', async () => {
  const fs = await import('node:fs')
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
  const nav = fs.readFileSync(new URL('../src/navegador.js', import.meta.url), 'utf8')
  const servidor = fs.readFileSync(new URL('../src/servidor.js', import.meta.url), 'utf8')
  assert.match(html, /<div class="chat-col">[\s\S]*id="ver-nav"[\s\S]*<aside id="chat-nav"/)
  assert.match(app, /function abrirNavEnChat[\s\S]*\$\('#chat-nav'\)\.append\(marco\)/)
  assert.match(app, /if \(usaSuNavegador\(ev\)\) navSolo\(\)/, 'se abre solo cuando la IA usa el navegador')
  assert.match(app, /navVisible = \(\) => !\$\('#p-navegador'\)\.hidden \|\| \(!!nav\.enChat/)
  assert.match(nav, /const abriendo = new Map\(\)/, 'el navegador se abre una sola vez aunque lo pidan dos a la vez')
  assert.match(nav, /for \(const f of refrescos\.get\(usuario\.id\) \|\| \[\]\) f\(\)/, 'al cambiar el tamaño, cuadro nuevo')
  assert.match(servidor, /if \(!detener\) return void res\.end\(\)/, 'si no se engancha, se cierra para reintentar')
})

test('navegador real: dos pedidos a la vez abren UN navegador y la vista en vivo sigue el tamaño', { skip: process.env.MESA_PRUEBA_NAVEGADOR !== '1' }, async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const { crearGestorNavegador } = await import('../src/navegador.js')
  const nav = crearGestorNavegador({ carpetaDatos: fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-1329n-')), canal: 'msedge', sinVentana: true })
  const u = { id: 7, usuario: 'prueba' }
  const http = await import('node:http')
  const pagina = http.createServer((req, res) => res.end('<h1>Hola</h1>'))
  await new Promise((r) => pagina.listen(0, '127.0.0.1', r))
  const cuadros = []
  try {
    const [, , detener] = await Promise.all([nav.ir(u, `http://127.0.0.1:${pagina.address().port}/`), nav.estado(u), nav.video(u, (img) => cuadros.push(img))])
    await nav.tamano(u, 500, 400)
    const inicio = Date.now()
    while (Date.now() - inicio < 5000) {
      const ultimo = cuadros.at(-1)
      // Ancho y alto del JPEG (marcador SOF0/SOF2).
      const i = ultimo ? ultimo.findIndex((b, k) => b === 0xff && (ultimo[k + 1] === 0xc0 || ultimo[k + 1] === 0xc2)) : -1
      if (i > 0 && ultimo.readUInt16BE(i + 7) === 500 && ultimo.readUInt16BE(i + 5) === 400) break
      await new Promise((r) => setTimeout(r, 100))
    }
    const ultimo = cuadros.at(-1)
    const i = ultimo.findIndex((b, k) => b === 0xff && (ultimo[k + 1] === 0xc0 || ultimo[k + 1] === 0xc2))
    assert.deepEqual([ultimo.readUInt16BE(i + 7), ultimo.readUInt16BE(i + 5)], [500, 400])
    detener()
  } finally {
    await nav.cerrarTodo()
    pagina.close()
  }
})
