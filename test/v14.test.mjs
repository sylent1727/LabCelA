// Versión 1.4: voz (dictar, conversación), cámara (pista al lector) y PDF escaneados largos por partes.
// Todo con modelos falsos: no gasta.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { abrirBase } from '../src/db.js'
import { armar } from '../src/iniciar.js'
import { crearLector } from '../src/archivos.js'
import { transcriptorOpenRouter } from '../src/llm.js'
import { crearAjustes } from '../src/ajustes.js'
import { crearProveedores } from '../src/proveedores.js'
import { aWav, bajarFrecuencia, textoParaLeer, partirFrases } from '../public/voz.js'
import { png } from './ayuda-archivos.mjs'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-'))
const uso = { entrada: 100, salida: 20, cache_lectura: 0, cache_escritura: 0 }

function visionFalsa() {
  const llamadas = []
  return {
    llamadas,
    modelo: 'anthropic/claude-haiku-5.5',
    motivoNo: () => null,
    chat: async (p) => {
      llamadas.push(p)
      return { texto: `visto (${p.mensajes[0].texto.split('\n').slice(1).join(' ')})`, llamadas: [], uso, modelo: 'anthropic/claude-haiku-5.5' }
    },
  }
}
function obreroFalso() {
  const llamadas = []
  return {
    llamadas,
    modelo: 'deepseek/deepseek-chat',
    nombre: 'falso',
    chat: async (p) => {
      llamadas.push(p)
      if (p.system.startsWith('Clasifica')) return { texto: '{"ruta":"directa","grupos":[],"skills":[]}', llamadas: [], uso, modelo: 'deepseek/deepseek-chat' }
      return { texto: 'Sí, la pantalla está rota.', llamadas: [], uso, modelo: 'deepseek/deepseek-chat' }
    },
  }
}
function oyenteFalso() {
  const llamadas = []
  let motivo = null
  return {
    llamadas,
    modelo: 'openai/whisper-large-v3-turbo',
    motivoNo: () => motivo,
    ponerMotivo: (m) => (motivo = m),
    transcribir: async (p) => {
      llamadas.push(p)
      return { texto: '¿Qué tiene este celular?', segundos: 3.2, usd: 0.00001, modelo: 'openai/whisper-large-v3-turbo' }
    },
  }
}

async function arrancar() {
  const config = { puerto: 0, host: '127.0.0.1', datos: tmp(), navegador: {}, precios: {}, instrucciones: '' }
  const db = abrirBase(':memory:')
  const obrero = obreroFalso()
  const vision = visionFalsa()
  const oyente = oyenteFalso()
  const r = armar(config, { db, navegador: {}, whatsapp: null, obrero, cabeza: obrero, vision, oyente })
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
  await pedir('POST', '/api/admin/usuarios', { usuario: 'luis', nombre: 'Luis', clave: 'clave-luis-123', rol: 'miembro' }, cDev)
  return { ...r, db, obrero, vision, oyente, pedir, entrar, cDev, cerrar: () => r.servidor.close() }
}

async function pdfEscaneado(paginas) {
  const doc = await PDFDocument.create()
  for (let i = 0; i < paginas; i++) doc.addPage([300, 400])
  return Buffer.from(await doc.save())
}

test('pantalla: WAV correcto, baja a 16 kHz y prepara el texto para leerlo en voz alta', () => {
  const wav = aWav(new Float32Array([0, 0.5, -0.5, 1, -1]), 16000)
  const v = new DataView(wav.buffer)
  assert.equal(String.fromCharCode(...wav.subarray(0, 4)), 'RIFF')
  assert.equal(String.fromCharCode(...wav.subarray(8, 12)), 'WAVE')
  assert.equal(v.getUint32(24, true), 16000)
  assert.equal(v.getUint16(22, true), 1, 'mono')
  assert.equal(wav.length, 44 + 5 * 2)
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => v.getInt16(44 + i * 2, true)), [0, 16383, -16384, 32767, -32768])
  assert.equal(bajarFrecuencia(new Float32Array(48000).fill(0.2), 48000).length, 16000)

  const t = textoParaLeer('## Resumen\n- **Pantalla** rota\n- Ver `folio 12`\n\n| Modelo | Precio |\n|---|---|\n| A15 | 1250 |\n\n```js\nx()\n```\nMás en https://x.com')
  assert.doesNotMatch(t, /[#*`|]/)
  assert.match(t, /Pantalla rota/)
  assert.match(t, /A15, 1250/)
  assert.match(t, /el código está en la pantalla/)
  assert.match(t, /el enlace en pantalla/)
  const frases = partirFrases('Hola. '.repeat(100), 120)
  assert.ok(frases.every((f) => f.length <= 120))
  assert.equal(frases.join(' ').match(/Hola/g).length, 100)
})

test('transcripción por OpenRouter: endpoint, cuerpo y costo', async () => {
  const original = globalThis.fetch
  let url, op
  globalThis.fetch = async (u, o) => {
    url = u
    op = o
    return new Response(JSON.stringify({ text: ' hola equipo ', usage: { seconds: 2.5, cost: 0.000008 } }), { headers: { 'content-type': 'application/json' } })
  }
  try {
    const t = transcriptorOpenRouter({ modelo: 'openai/whisper-large-v3-turbo', apiKey: 'k', idioma: 'es' })
    const r = await t.transcribir({ datos: 'UklGRg==', formato: 'wav' })
    assert.equal(url, 'https://openrouter.ai/api/v1/audio/transcriptions')
    assert.equal(op.headers.authorization, 'Bearer k')
    assert.deepEqual(JSON.parse(op.body), { model: 'openai/whisper-large-v3-turbo', input_audio: { data: 'UklGRg==', format: 'wav' }, language: 'es' })
    assert.deepEqual(r, { texto: 'hola equipo', segundos: 2.5, usd: 0.000008, modelo: 'openai/whisper-large-v3-turbo' })
    await assert.rejects(() => transcriptorOpenRouter({ apiKey: '' }).transcribir({ datos: 'x' }), /Falta la llave/)
  } finally {
    globalThis.fetch = original
  }
})

test('voz en el servidor: transcribe, anota el consumo, respeta topes y avisa si falta la llave', async () => {
  const s = await arrancar()
  try {
    const { pedir, db, oyente } = s
    const cLuis = await s.entrar('luis', 'clave-luis-123')
    const wav = Buffer.from(aWav(new Float32Array(16000)))
    const r = await pedir('POST', '/api/voz/transcribir', { datos: wav.toString('base64'), formato: 'wav' }, cLuis)
    assert.equal(r.status, 200)
    assert.equal((await r.json()).texto, '¿Qué tiene este celular?')
    assert.equal(oyente.llamadas[0].formato, 'wav')
    assert.equal(oyente.llamadas[0].datos, wav.toString('base64'), 'el audio llega igual')
    const c = db.prepare("SELECT modelo, entrada, usd FROM consumo WHERE papel = 'voz'").get()
    assert.deepEqual({ ...c }, { modelo: 'openai/whisper-large-v3-turbo', entrada: 3, usd: 0.00001 })

    assert.equal((await pedir('POST', '/api/voz/transcribir', { datos: '', formato: 'wav' }, cLuis)).status, 400)
    assert.equal((await pedir('POST', '/api/voz/transcribir', { datos: 'aGk=', formato: 'exe' }, cLuis)).status, 400)
    assert.equal((await pedir('POST', '/api/voz/transcribir', { datos: 'aGk=' })).status, 401, 'sin sesión no')

    oyente.ponerMotivo('falta la llave de OpenRouter para entender la voz')
    const sinLlave = await pedir('POST', '/api/voz/transcribir', { datos: 'aGk=', formato: 'wav' }, cLuis)
    assert.match((await sinLlave.json()).error, /No puedo escucharte: falta la llave/)
    oyente.ponerMotivo(null)

    // Tope diario de la persona.
    db.prepare("UPDATE usuarios SET tope_diario_usd = 0.001 WHERE usuario = 'luis'").run()
    db.prepare("INSERT INTO consumo (usuario_id, papel, modelo, entrada, salida, cache_lectura, cache_escritura, usd) SELECT id, 'obrero', 'x', 0, 0, 0, 0, 1 FROM usuarios WHERE usuario = 'luis'").run()
    assert.match((await (await pedir('POST', '/api/voz/transcribir', { datos: 'aGk=', formato: 'wav' }, cLuis)).json()).error, /tope de hoy/)
  } finally {
    s.cerrar()
  }
})

test('conversación por voz: la pregunta pide respuesta corta y la foto de la cámara lleva la pregunta al lector', async () => {
  const s = await arrancar()
  try {
    const { pedir, obrero, vision } = s
    const cLuis = await s.entrar('luis', 'clave-luis-123')
    const foto = await (await pedir('POST', '/api/adjuntos', { nombre: 'camara-101010.jpg', datos: png().toString('base64'), pista: '¿Qué tiene este celular?' }, cLuis)).json()
    assert.match(vision.llamadas[0].mensajes[0].texto, /La persona pregunta: ¿Qué tiene este celular\?/)
    assert.match(foto.muestra, /visto/)

    const conv = await (await pedir('POST', '/api/conversaciones', {}, cLuis)).json()
    const r = await pedir('POST', `/api/conversaciones/${conv.id}/preguntar`, { texto: '¿Qué tiene este celular?', adjuntos: [foto.id], voz: true }, cLuis)
    assert.match(await r.text(), /la pantalla está rota/)
    const entrada = obrero.llamadas[0].mensajes[0].texto
    assert.match(entrada, /se le leerá en voz alta: contesta breve/)
    assert.match(entrada, /### camara-101010\.jpg \(imagen\)/)

    // Escribiendo (sin voz) no se pide respuesta corta.
    const conv2 = await (await pedir('POST', '/api/conversaciones', {}, cLuis)).json()
    await (await pedir('POST', `/api/conversaciones/${conv2.id}/preguntar`, { texto: 'hola' }, cLuis)).text()
    assert.doesNotMatch(obrero.llamadas.at(-2).mensajes[0].texto, /voz alta/)
  } finally {
    s.cerrar()
  }
})

test('PDF escaneado largo: se lee de 3 en 3 páginas, en orden, con tope de 60 y caché', async () => {
  const db = abrirBase(':memory:')
  const vision = visionFalsa()
  const lector = crearLector({ db, vision, precios: {} })
  // El mismo archivo (pdf-lib pone la hora de creación: dos PDF hechos en segundos distintos no son iguales).
  const contrato = await pdfEscaneado(10)
  const r = await lector.leer({ id: 1 }, 'contrato.pdf', contrato)
  assert.equal(r.tipo, 'pdf escaneado')
  assert.equal(vision.llamadas.length, 4)
  assert.ok(vision.llamadas.every((l) => l.maxTokens === 4000 && l.mensajes[0].partes[0].tipo === 'pdf'))
  const titulos = r.texto.match(/^## .+$/gm)
  assert.deepEqual(titulos, ['## Páginas 1–3', '## Páginas 4–6', '## Páginas 7–9', '## Página 10'])
  assert.match(r.texto, /## Páginas 4–6\nvisto \(Páginas 4–6 de un PDF escaneado de 10 páginas\.\)/)
  // Cada tanda es un PDF de verdad con sus páginas.
  const tanda = await PDFDocument.load(Buffer.from(vision.llamadas[0].mensajes[0].partes[0].datos, 'base64'))
  assert.equal(tanda.getPageCount(), 3)

  await lector.leer({ id: 1 }, 'contrato-copia.pdf', Buffer.from(contrato))
  assert.equal(vision.llamadas.length, 4, 'el mismo PDF sale de la caché')

  const largo = await lector.leer({ id: 1 }, 'archivo-muerto.pdf', await pdfEscaneado(64))
  assert.equal(vision.llamadas.length, 4 + 20)
  assert.match(largo.texto, /Solo se leyeron las primeras 60 de 64 páginas/)

  // Uno corto sigue siendo una sola llamada.
  await lector.leer({ id: 1 }, 'ticket.pdf', await pdfEscaneado(2))
  assert.equal(vision.llamadas.length, 25)
})

test('ajustes de voz: solo OpenRouter, idioma de 2 letras; en modo prueba no gasta', async () => {
  const db = abrirBase(':memory:')
  const ajustes = crearAjustes(db, null)
  assert.equal(ajustes.general().voz.modelo, 'openai/whisper-large-v3-turbo')
  assert.throws(() => ajustes.guardarGeneral({ voz: { proveedor: 'deepseek' } }), /OpenRouter/)
  assert.throws(() => ajustes.guardarGeneral({ voz: { idioma: 'español' } }), /2 letras/)
  assert.equal(ajustes.guardarGeneral({ voz: { idioma: 'EN' } }).voz.idioma, 'en')
  const proveedores = crearProveedores({ ajustes, db, fabricaVoz: () => assert.fail('no debe llamar') })
  assert.match(proveedores.oyente.motivoNo(), /falta la llave de OpenRouter/)
  ajustes.guardarGeneral({ modo_prueba: true })
  assert.equal(proveedores.oyente.motivoNo(), null)
  assert.match((await proveedores.oyente.transcribir({ datos: 'x' })).texto, /Modo prueba/)
})
