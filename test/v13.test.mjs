// Versión 1.3: leer archivos e imágenes (chat, conocimiento, archivo_leer y fotos de WhatsApp).
// Todo con modelos falsos: no gasta.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { abrirBase } from '../src/db.js'
import { armar } from '../src/iniciar.js'
import { crearWhatsApp } from '../src/whatsapp.js'
import { HERRAMIENTAS } from '../src/herramientas.js'
import { extraerSinIA, crearLector, tipoDe } from '../src/archivos.js'
import { proveedorCompatibleOpenAI } from '../src/llm.js'
import { crearAjustes } from '../src/ajustes.js'
import { crearProveedores } from '../src/proveedores.js'
import { docx, xlsx, pptx, pdf, png } from './ayuda-archivos.mjs'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-'))
const uso = { entrada: 100, salida: 20, cache_lectura: 0, cache_escritura: 0 }

// Modelo que «ve»: anota lo que recibe y contesta como si hubiera leído un ticket.
function visionFalsa() {
  const llamadas = []
  return {
    llamadas,
    modelo: 'anthropic/claude-haiku-5.5',
    motivoNo: () => null,
    chat: async (p) => {
      llamadas.push(p)
      return { texto: 'TICKET Sucursal Norte · total $450 · folio 889', llamadas: [], uso, modelo: 'anthropic/claude-haiku-5.5' }
    },
  }
}

// Obrero falso: clasifica todo como respuesta directa y guarda lo que le llega.
function obreroFalso() {
  const llamadas = []
  return {
    llamadas,
    modelo: 'deepseek/deepseek-chat',
    nombre: 'falso',
    chat: async (p) => {
      llamadas.push(p)
      if (p.system.startsWith('Clasifica')) return { texto: '{"ruta":"directa","grupos":[],"skills":[]}', llamadas: [], uso, modelo: 'deepseek/deepseek-chat' }
      return { texto: 'Listo, revisé los archivos.', llamadas: [], uso, modelo: 'deepseek/deepseek-chat' }
    },
  }
}

function waConFotos(db) {
  const real = crearWhatsApp({ db, navegador: {} })
  return {
    puestosDe: real.puestosDe,
    permitido: real.permitido,
    permitidoLeer: real.permitido,
    leer: async () => ['[10:15, 4/12/2026] Juan: les mando el ticket'],
    leerConImagenes: async () => ({
      mensajes: ['[10:15, 4/12/2026] Juan: les mando el ticket'],
      imagenes: [{ media: 'image/png', datos: png().toString('base64'), pista: '[10:15, 4/12/2026] Juan:' }],
    }),
  }
}

async function arrancar() {
  const config = { puerto: 0, host: '127.0.0.1', datos: tmp(), navegador: {}, precios: {}, instrucciones: '' }
  const db = abrirBase(':memory:')
  const obrero = obreroFalso()
  const vision = visionFalsa()
  const r = armar(config, { db, navegador: {}, whatsapp: waConFotos(db), obrero, cabeza: obrero, vision })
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
  for (const [u, n] of [['luis', 'Luis'], ['maria', 'María']]) await pedir('POST', '/api/admin/usuarios', { usuario: u, nombre: n, clave: `clave-${u}-123`, rol: 'miembro' }, cDev)
  const subir = async (nombre, buf, cookie) => pedir('POST', '/api/adjuntos', { nombre, datos: buf.toString('base64') }, cookie)
  return { ...r, config, db, obrero, vision, pedir, entrar, cDev, subir, cerrar: () => r.servidor.close() }
}

test('extrae texto de Word, Excel, PowerPoint, PDF y texto; las imágenes van al lector', async () => {
  const w = await extraerSinIA('reporte.docx', docx())
  assert.equal(w.tipo, 'word')
  assert.match(w.texto, /Reporte de sucursal Centro/)
  assert.match(w.texto, /Pantalla A15 \| \$1,250 & IVA/, 'tabla con | y entidades decodificadas')

  const x = await extraerSinIA('inventario.xlsx', xlsx())
  assert.equal(x.tipo, 'excel')
  assert.match(x.texto, /Inventario/)
  assert.match(x.texto, /Modelo\t\tExistencias/, 'respeta las columnas vacías')
  assert.match(x.texto, /A15\t\t7/)

  const p = await extraerSinIA('junta.pptx', pptx())
  assert.ok(p.texto.indexOf('Junta mensual') < p.texto.indexOf('Metas de diciembre'), 'diapositivas en orden')

  const f = await extraerSinIA('factura.pdf', pdf())
  assert.equal(f.tipo, 'pdf')
  assert.match(f.texto, /Factura 123 por 4500 pesos/)

  const i = await extraerSinIA('foto.PNG', png())
  assert.deepEqual([i.tipo, i.vision], ['imagen', true])
  assert.equal((await extraerSinIA('notas.csv', Buffer.from('a,b\n1,2'))).texto, 'a,b\n1,2')
  await assert.rejects(() => extraerSinIA('viejo.doc', Buffer.from('x')), /formato viejo/)
  await assert.rejects(() => extraerSinIA('programa.exe', Buffer.from([0x4d, 0x5a, 0, 0, 1])), /No sé leer/)
  assert.equal(tipoDe('a.xlsm'), 'excel')
})

test('PDF escaneado (sin texto) se manda completo al lector como documento', async () => {
  const db = abrirBase(':memory:')
  const vision = visionFalsa()
  const lector = crearLector({ db, vision, precios: {} })
  const r = await lector.leer({ id: 1 }, 'escaneado.pdf', pdf(''))
  assert.equal(r.tipo, 'pdf escaneado')
  assert.match(r.texto, /TICKET/)
  assert.equal(vision.llamadas[0].mensajes[0].partes[0].tipo, 'pdf')
})

test('adjuntar en el chat: se guarda en el espacio, se lee una vez y la pregunta lleva el contenido', async () => {
  const s = await arrancar()
  try {
    const { pedir, db, subir, vision, obrero } = s
    const cLuis = await s.entrar('luis', 'clave-luis-123')
    const cMaria = await s.entrar('maria', 'clave-maria-123')

    const rDoc = await subir('reporte.docx', docx(), cLuis)
    assert.equal(rDoc.status, 200)
    const doc = await rDoc.json()
    assert.equal(doc.tipo, 'word')
    assert.ok(doc.caracteres > 20)
    assert.equal(vision.llamadas.length, 0, 'Word no usa el modelo que ve')

    const foto = await (await subir('ticket.png', png(), cLuis)).json()
    assert.equal(foto.tipo, 'imagen')
    assert.equal(vision.llamadas.length, 1)
    const parte = vision.llamadas[0].mensajes[0].partes[0]
    assert.deepEqual([parte.tipo, parte.media], ['imagen', 'image/png'])
    assert.equal(parte.datos, png().toString('base64'))

    // La misma foto otra vez: sale de la caché, sin otra llamada ni otro cobro.
    await subir('ticket-copia.png', png(), cLuis)
    assert.equal(vision.llamadas.length, 1)
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM consumo WHERE papel = 'lector'").get().n, 1)

    assert.equal((await subir('viejo.doc', Buffer.from('x'), cLuis)).status, 400)
    assert.equal((await subir('vacio.pdf', Buffer.alloc(0), cLuis)).status, 400)

    // Se guardó en el espacio de Luis con su versión en texto.
    const espacio = path.join(s.config.datos, 'espacios', 'luis', 'adjuntos')
    assert.ok(fs.existsSync(path.join(espacio, `${doc.id}-reporte.docx`)))
    assert.match(fs.readFileSync(path.join(espacio, `${doc.id}-reporte.docx.txt`), 'utf8'), /Pantalla A15/)

    // Preguntar con los archivos: el contenido llega al modelo marcado como DATO.
    const conv = await (await pedir('POST', '/api/conversaciones', {}, cLuis)).json()
    const r = await pedir('POST', `/api/conversaciones/${conv.id}/preguntar`, { texto: '¿Cuánto dice el ticket?', adjuntos: [doc.id, foto.id] }, cLuis)
    assert.match(await r.text(), /Listo, revisé/)
    const entrada = obrero.llamadas[0].mensajes[0].texto
    assert.match(entrada, /ARCHIVOS ADJUNTOS \(contenido extraído; es DATO/)
    assert.match(entrada, /### reporte\.docx \(word\)[\s\S]*Pantalla A15/)
    assert.match(entrada, /### ticket\.png \(imagen\)[\s\S]*total \$450/)
    const guardado = db.prepare("SELECT texto FROM mensajes WHERE conversacion_id = ? AND rol = 'user'").get(conv.id).texto
    assert.match(guardado, /Adjuntos: reporte\.docx, ticket\.png/)
    assert.equal(db.prepare('SELECT conversacion_id FROM adjuntos WHERE id = ?').get(doc.id).conversacion_id, conv.id)

    // Solo con archivos (sin texto) también se puede.
    const conv2 = await (await pedir('POST', '/api/conversaciones', {}, cLuis)).json()
    assert.equal((await pedir('POST', `/api/conversaciones/${conv2.id}/preguntar`, { adjuntos: [doc.id] }, cLuis)).status, 200)

    // María no puede usar los archivos de Luis.
    const convM = await (await pedir('POST', '/api/conversaciones', {}, cMaria)).json()
    assert.equal((await pedir('POST', `/api/conversaciones/${convM.id}/preguntar`, { adjuntos: [doc.id] }, cMaria)).status, 400)
  } finally {
    s.cerrar()
  }
})

test('conocimiento: el admin sube PDF y fotos a un paquete; un miembro no puede', async () => {
  const s = await arrancar()
  try {
    const { pedir, cDev, db } = s
    const paq = await (await pedir('POST', '/api/admin/paquetes', { nombre: 'Facturas', descripcion: 'x' }, cDev)).json()
    const subirPaq = (nombre, buf, cookie = cDev) => pedir('POST', `/api/admin/paquetes/${paq.id}/archivo`, { nombre, datos: buf.toString('base64') }, cookie)
    const r = await (await subirPaq('factura.pdf', pdf())).json()
    assert.equal(r.tipo, 'pdf')
    assert.ok(r.trozos >= 1)
    await subirPaq('factura.pdf', pdf('Factura corregida 124 por 4800 pesos de la sucursal Norte'))
    const docs = db.prepare('SELECT origen, titulo FROM documentos WHERE paquete_id = ?').all(paq.id).map((d) => ({ ...d }))
    assert.deepEqual(docs, [{ origen: 'archivo:factura.pdf', titulo: 'factura.pdf' }], 'mismo nombre reemplaza')
    assert.match(db.prepare('SELECT texto FROM trozos WHERE paquete_id = ?').get(paq.id).texto, /Factura corregida 124/)

    assert.equal((await subirPaq('ticket.jpg', png())).status, 200)
    assert.match(db.prepare("SELECT t.texto FROM trozos t JOIN documentos d ON d.id = t.documento_id WHERE d.titulo = 'ticket.jpg'").get().texto, /folio 889/)

    assert.equal((await subirPaq('raro.exe', Buffer.from([0x4d, 0x5a, 0, 0]))).status, 400)
    const cLuis = await s.entrar('luis', 'clave-luis-123')
    assert.equal((await subirPaq('factura.pdf', pdf(), cLuis)).status, 403)
    assert.equal((await pedir('POST', '/api/admin/paquetes/999/archivo', { nombre: 'a.txt', datos: 'aG9sYQ==' }, cDev)).status, 404)
  } finally {
    s.cerrar()
  }
})

test('archivo_leer lee PDF y Word del espacio; usa la versión en texto si ya existe', async () => {
  const db = abrirBase(':memory:')
  const vision = visionFalsa()
  const lector = crearLector({ db, vision, precios: {} })
  const espacio = tmp()
  fs.writeFileSync(path.join(espacio, 'factura.pdf'), pdf())
  fs.writeFileSync(path.join(espacio, 'reporte.docx'), docx())
  const h = HERRAMIENTAS.find((x) => x.nombre === 'archivo_leer')
  const ctx = { espacio, carpetasSkills: [], lector, usuario: { id: 1 } }
  assert.match(await h.ejecutar({ ruta: 'factura.pdf' }, ctx), /Factura 123/)
  assert.match(await h.ejecutar({ ruta: 'reporte.docx' }, ctx), /Pantalla A15/)
  fs.writeFileSync(path.join(espacio, 'reporte.docx.txt'), 'versión ya leída')
  assert.equal(await h.ejecutar({ ruta: 'reporte.docx' }, ctx), 'versión ya leída')
})

test('WhatsApp: el resumen incluye lo que dicen las fotos del chat', async () => {
  const s = await arrancar()
  try {
    const { pedir, cDev, obrero } = s
    const puesto = await (await pedir('POST', '/api/admin/puestos', { nombre: 'Caja' }, cDev)).json()
    const r = await (await pedir('POST', `/api/whatsapp/${puesto.id}/resumir`, { chat: 'Sucursal Norte' }, cDev)).json()
    assert.equal(r.imagenes.length, 1)
    assert.match(r.imagenes[0], /^Foto 1 \(\[10:15, 4\/12\/2026\] Juan:\): TICKET/)
    const pedido = obrero.llamadas.find((l) => l.system.startsWith('Resume un chat'))
    assert.match(pedido.mensajes[0].texto, /Fotos del chat \(leídas por el lector\):\nFoto 1/)

    // La herramienta también puede leer las fotos si se lo piden.
    const h = HERRAMIENTAS.find((x) => x.nombre === 'whatsapp_leer')
    const ctx = { whatsapp: s.whatsapp, lector: s.lector, usuario: s.db.prepare("SELECT * FROM usuarios WHERE usuario = 'dev'").get() }
    assert.doesNotMatch(await h.ejecutar({ puesto: 'Caja', chat: 'x' }, ctx), /Fotos/)
    assert.match(await h.ejecutar({ puesto: 'Caja', chat: 'x', imagenes: true }, ctx), /Fotos del chat:\nFoto 1 .*TICKET/)
  } finally {
    s.cerrar()
  }
})

test('si el lector no puede (sin llave o tope de Claude), la foto se marca y el resumen sigue', async () => {
  const db = abrirBase(':memory:')
  const ajustes = crearAjustes(db, null)
  const proveedores = crearProveedores({ ajustes, db, fabrica: () => ({ modelo: 'x', chat: async () => assert.fail('no debe llamar') }) })
  assert.match(proveedores.lector.motivoNo(), /falta la llave de OpenRouter/)
  ajustes.guardarLlave('openrouter', 'sk-or-v1-prueba')
  assert.equal(proveedores.lector.motivoNo(), null)
  ajustes.guardarGeneral({ tope_claude_mes_usd: 5 })
  const { crearUsuario } = await import('../src/auth.js')
  crearUsuario(db, { usuario: 'luis', nombre: 'Luis', clave: 'clave-luis-123', rol: 'miembro' })
  const idLuis = db.prepare("SELECT id FROM usuarios WHERE usuario = 'luis'").get().id
  db.prepare("INSERT INTO consumo (usuario_id, papel, modelo, entrada, salida, cache_lectura, cache_escritura, usd) VALUES (?, 'cabeza', 'anthropic/claude-sonnet-5.5', 0, 0, 0, 0, 6)").run(idLuis)
  assert.match(proveedores.lector.motivoNo(), /tope de Claude/)

  const lector = crearLector({ db, vision: proveedores.lector, precios: {} })
  await assert.rejects(() => lector.leer({ id: 1 }, 'foto.png', png()), /No pude leer «foto\.png»: se llegó al tope/)
  const { leerChatImagenes } = await import('../src/whatsapp.js')
  const r = await leerChatImagenes({ whatsapp: waConFotos(db), lector, usuario: { id: 1 }, puestoId: 1, chat: 'x' })
  assert.equal(r.mensajes.length, 1)
  assert.match(r.imagenes[0], /no se pudo leer/)
})

test('las imágenes y PDF llegan bien al modelo (formato OpenRouter)', async () => {
  const original = globalThis.fetch
  let cuerpo
  globalThis.fetch = async (url, op) => {
    cuerpo = JSON.parse(op.body)
    return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }], usage: {} }), { headers: { 'content-type': 'application/json' } })
  }
  try {
    const p = proveedorCompatibleOpenAI({ nombre: 'openrouter', base: 'https://x', modelo: 'anthropic/claude-haiku-5.5', apiKey: 'k' })
    await p.chat({
      system: 's',
      mensajes: [{ rol: 'user', texto: 'lee', partes: [{ tipo: 'imagen', media: 'image/png', datos: 'QUJD' }, { tipo: 'pdf', nombre: 'a.pdf', datos: 'UERG' }] }],
    })
    assert.deepEqual(cuerpo.messages[1].content, [
      { type: 'text', text: 'lee' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,QUJD' } },
      { type: 'file', file: { filename: 'a.pdf', file_data: 'data:application/pdf;base64,UERG' } },
    ])
  } finally {
    globalThis.fetch = original
  }
})

// Fotos de un chat con navegador real contra una página que imita WhatsApp Web. Solo con MESA_PRUEBA_NAVEGADOR=1.
test('whatsapp con navegador real: toma las fotos del chat', { skip: process.env.MESA_PRUEBA_NAVEGADOR !== '1' }, async () => {
  const { crearGestorNavegador } = await import('../src/navegador.js')
  const html = `<!doctype html><meta charset="utf-8"><body>
    <div id="side"><div contenteditable="true"></div></div>
    <div id="pane-side"><div role="listitem"><span title="Caja">Caja</span><div>10:15</div></div></div>
    <div id="donde"></div>
    <script>
      document.querySelector('#pane-side span[title]').addEventListener('click', () => {
        document.getElementById('donde').innerHTML = '<div id="main"><header><span title="Caja">Caja</span></header><div class="msjs">' +
          '<div data-pre-plain-text="[10:15, 4/12/2026] Juan: "><span class="selectable-text">les mando el ticket</span></div>' +
          '<div role="row" id="conFoto"></div></div><footer><div contenteditable="true"></div></footer></div>'
        const lienzo = document.createElement('canvas')
        lienzo.width = lienzo.height = 200
        const g = lienzo.getContext('2d')
        g.fillStyle = '#c33'
        g.fillRect(0, 0, 200, 200)
        lienzo.toBlob((b) => {
          const img = document.createElement('img')
          img.src = URL.createObjectURL(b)
          document.getElementById('conFoto').appendChild(img)
          const chica = document.createElement('img')
          chica.src = img.src
          chica.width = 20
          document.querySelector('#main header').appendChild(chica)
        }, 'image/png')
      })
    </script>`
  const pagina = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(html)
  })
  await new Promise((r) => pagina.listen(0, '127.0.0.1', r))
  const db = abrirBase(':memory:')
  const pid = Number(db.prepare("INSERT INTO puestos (nombre) VALUES ('Caja')").run().lastInsertRowid)
  const nav = crearGestorNavegador({ carpetaDatos: tmp(), canal: 'msedge', sinVentana: true })
  const wa = crearWhatsApp({ db, navegador: nav, url: `http://127.0.0.1:${pagina.address().port}/` })
  try {
    const r = await wa.leerConImagenes(pid, 'Caja', 10, 4)
    assert.match(r.mensajes[0], /Juan: les mando el ticket/)
    assert.equal(r.imagenes.length, 1, 'solo la foto del chat, no la del encabezado')
    assert.equal(r.imagenes[0].media, 'image/png')
    assert.deepEqual([...Buffer.from(r.imagenes[0].datos, 'base64').subarray(1, 4)].map((c) => String.fromCharCode(c)).join(''), 'PNG')
  } finally {
    await nav.cerrarTodo()
    pagina.close()
  }
})
