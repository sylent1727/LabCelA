// 1.34: llamadas del equipo (señales en vivo, invitados, transcripción por persona, guía, resumen y preguntas a la IA)
// y videos/llamadas de páginas web que se abren en la computadora (el panel Navegador no tiene sonido ni cámara).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'
import { SYSTEM_GUIA, SYSTEM_RESUMEN, SYSTEM_PREGUNTA_LLAMADA } from '../src/llamadas.js'

function eventos(url, ruta, cookie) {
  const lista = []
  const esperando = []
  let resto = ''
  const req = http.get(url + ruta, { headers: { cookie } }, (res) => {
    res.setEncoding('utf8')
    res.on('data', (t) => {
      resto += t
      let i
      while ((i = resto.indexOf('\n\n')) >= 0) {
        const bloque = resto.slice(0, i)
        resto = resto.slice(i + 2)
        const linea = bloque.split('\n').find((l) => l.startsWith('data: '))
        if (!linea) continue
        const ev = JSON.parse(linea.slice(6))
        lista.push(ev)
        for (const w of [...esperando]) if (w.tipo === ev.tipo && w.filtro(ev)) { esperando.splice(esperando.indexOf(w), 1); w.ok(ev) }
      }
    })
  })
  return {
    lista,
    esperar: (tipo, filtro = () => true) => {
      const ya = lista.find((e) => e.tipo === tipo && filtro(e))
      if (ya) return Promise.resolve(ya)
      return new Promise((ok, mal) => {
        esperando.push({ tipo, filtro, ok })
        setTimeout(() => mal(new Error(`no llegó «${tipo}»`)), 3000)
      })
    },
    cerrar: () => req.destroy(),
  }
}

test('llamadas: invitados, señales, transcripción, guía, resumen y terminar', async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-134-'))
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  const anaId = crearUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-ana-12', rol: 'miembro' })
  crearUsuario(db, { usuario: 'beto', nombre: 'Beto', clave: 'clave-beto-12', rol: 'miembro' })
  const frases = ['Revisemos las ventas de la semana', 'Gracias por ver', 'Yo mando el reporte el lunes']
  const oyente = { modelo: 'falso', motivoNo: () => null, transcribir: async () => ({ texto: frases.shift() || '', segundos: 2, usd: 0.0001, modelo: 'falso' }) }
  const falso = proveedorFalso('x', (p) => {
    if (p.system === SYSTEM_GUIA) return { texto: '```json\n{"puntos":[{"texto":"Ventas de la semana","hecho":true},{"texto":"Quién manda el reporte","hecho":false}],"siguiente":"Decidir quién manda el reporte"}\n```' }
    if (p.system === SYSTEM_RESUMEN) return { texto: '{"resumen":"Se revisaron las ventas.","decisiones":["Mandar reporte el lunes"],"pendientes":[{"quien":"Ana","texto":"Mandar el reporte"}]}' }
    if (p.system === SYSTEM_PREGUNTA_LLAMADA) return { texto: 'Ana manda el reporte el lunes.' }
    return { texto: 'ok' }
  })
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor } = armar(config, { db, cabeza: falso, obrero: falso, oyente, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const abiertos = []
  try {
    const entrar = async (usuario, clave) => (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario, clave }) })).headers.get('set-cookie').split(';')[0]
    const cBrayan = await entrar('brayan', 'clave-brayan-1')
    const cAna = await entrar('ana', 'clave-ana-12')
    const cBeto = await entrar('beto', 'clave-beto-12')
    const pedir = async (cookie, metodo, ruta, cuerpo) => {
      const r = await fetch(url + ruta, { method: metodo, headers: { cookie, 'content-type': 'application/json', 'x-mesa': '1' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
      return { status: r.status, cuerpo: await r.json() }
    }

    const personas = (await pedir(cAna, 'GET', '/api/llamadas/personas')).cuerpo
    assert.deepEqual(personas.map((p) => p.nombre), ['Ana', 'Beto', 'Brayan'])
    const { cuerpo: l } = await pedir(cBrayan, 'POST', '/api/llamadas', { titulo: 'Ventas', objetivo: 'Revisar ventas y repartir pendientes', invitados: [anaId] })
    assert.equal(l.titulo, 'Ventas')
    assert.deepEqual(l.invitados.map((i) => i.nombre), ['Ana'])
    // Beto no está invitado: no la ve ni entra.
    assert.equal((await pedir(cBeto, 'GET', `/api/llamadas/${l.id}`)).status, 403)
    assert.deepEqual((await pedir(cBeto, 'GET', '/api/llamadas')).cuerpo.activas, [])
    assert.equal((await fetch(`${url}/api/llamadas/${l.id}/eventos`, { headers: { cookie: cBeto } })).status, 403)

    const eB = eventos(url, `/api/llamadas/${l.id}/eventos`, cBrayan)
    abiertos.push(eB)
    const holaB = await eB.esperar('hola')
    assert.deepEqual(holaB.otros, [])
    assert.ok(holaB.ice[0].urls.length)
    // Ana tiene una llamada esperándola.
    const listaAna = (await pedir(cAna, 'GET', '/api/llamadas')).cuerpo
    assert.deepEqual(listaAna.entrantes.map((x) => [x.id, x.quien]), [[l.id, 'Brayan']])
    // Con gente en una llamada el servidor no se reinicia para actualizarse.
    assert.equal((await pedir(cBrayan, 'GET', '/api/servidor/ocupado')).cuerpo.llamadas, 1)

    const eA = eventos(url, `/api/llamadas/${l.id}/eventos`, cAna)
    abiertos.push(eA)
    const holaA = await eA.esperar('hola')
    assert.deepEqual(holaA.otros.map((o) => o.nombre), ['Brayan'])
    await eB.esperar('entro', (e) => e.nombre === 'Ana')
    assert.deepEqual((await pedir(cAna, 'GET', '/api/llamadas')).cuerpo.entrantes, [])

    // Señales: solo le llegan a quien van.
    assert.equal((await pedir(cAna, 'POST', `/api/llamadas/${l.id}/senal`, { para: holaA.otros[0].id, datos: { tipo: 'oferta', sdp: { type: 'offer', sdp: 'v=0' } } })).status, 200)
    const s = await eB.esperar('senal')
    assert.equal(s.de, anaId)
    assert.equal(s.datos.tipo, 'oferta')
    assert.ok(!eA.lista.some((e) => e.tipo === 'senal'))
    assert.equal((await pedir(cBeto, 'POST', `/api/llamadas/${l.id}/senal`, { para: anaId, datos: {} })).status, 403)
    await pedir(cAna, 'POST', `/api/llamadas/${l.id}/estado`, { camara: false, micro: true })
    assert.equal((await eB.esperar('estado')).estado.camara, false)

    // Transcripción: apagada no recibe audio; encendida, cada quien manda su voz.
    const wav = Buffer.from('RIFF....WAVEfmt ').toString('base64')
    assert.equal((await pedir(cAna, 'POST', `/api/llamadas/${l.id}/audio`, { datos: wav, formato: 'wav' })).status, 409)
    await pedir(cBrayan, 'POST', `/api/llamadas/${l.id}/transcribir`, { activo: true })
    assert.equal((await eA.esperar('transcribir')).activo, true)
    const r1 = await pedir(cBrayan, 'POST', `/api/llamadas/${l.id}/audio`, { datos: wav, formato: 'wav' })
    assert.equal(r1.cuerpo.linea.nombre, 'Brayan')
    assert.equal((await eA.esperar('texto')).linea.texto, 'Revisemos las ventas de la semana')
    const r2 = await pedir(cAna, 'POST', `/api/llamadas/${l.id}/audio`, { datos: wav, formato: 'wav' })
    assert.equal(r2.cuerpo.linea, null, 'lo que Whisper inventa en silencio no se guarda')
    await pedir(cAna, 'POST', `/api/llamadas/${l.id}/audio`, { datos: wav, formato: 'wav' })
    await pedir(cAna, 'POST', `/api/llamadas/${l.id}/texto`, { texto: 'mi llave es sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789' })
    const det = (await pedir(cAna, 'GET', `/api/llamadas/${l.id}`)).cuerpo
    assert.deepEqual(det.lineas.map((x) => x.nombre), ['Brayan', 'Ana', 'Ana'])
    assert.ok(!det.lineas[2].texto.includes('sk-ant'), 'los secretos se tapan')
    assert.ok(db.prepare("SELECT COUNT(*) n FROM consumo WHERE papel = 'voz'").get().n >= 2, 'la voz cuenta en el consumo de cada quien')

    // Guía, preguntas y resumen con la IA.
    const guia = (await pedir(cAna, 'POST', `/api/llamadas/${l.id}/guia`, {})).cuerpo
    assert.deepEqual(guia.puntos.map((p) => p.hecho), [true, false])
    assert.equal((await eB.esperar('guia')).guia.siguiente, 'Decidir quién manda el reporte')
    assert.equal((await pedir(cBrayan, 'POST', `/api/llamadas/${l.id}/preguntar`, { pregunta: '¿Quién manda el reporte?' })).cuerpo.texto, 'Ana manda el reporte el lunes.')
    const pidio = falso.llamadas.find((p) => p.system === SYSTEM_PREGUNTA_LLAMADA).mensajes[0].texto
    assert.match(pidio, /Ana: Yo mando el reporte el lunes/)
    assert.match(pidio, /\[x\] Ventas de la semana/)
    const resumen = (await pedir(cBrayan, 'POST', `/api/llamadas/${l.id}/resumen`)).cuerpo
    assert.deepEqual(resumen.pendientes, [{ quien: 'Ana', texto: 'Mandar el reporte' }])
    assert.ok(db.prepare("SELECT COUNT(*) n FROM consumo WHERE papel = 'llamada'").get().n >= 3)

    // Solo quien la creó (o admin) la termina para todos.
    assert.equal((await pedir(cAna, 'POST', `/api/llamadas/${l.id}/terminar`)).status, 403)
    assert.equal((await pedir(cBrayan, 'POST', `/api/llamadas/${l.id}/terminar`)).status, 200)
    assert.equal((await eA.esperar('fin')).por, 'Brayan')
    const despues = (await pedir(cAna, 'GET', '/api/llamadas')).cuerpo
    assert.deepEqual(despues.activas, [])
    assert.deepEqual(despues.anteriores.map((x) => [x.titulo, x.lineas, x.resumen]), [['Ventas', 3, true]])
    assert.equal((await pedir(cBrayan, 'GET', '/api/servidor/ocupado')).cuerpo.llamadas, 0)
    assert.equal((await fetch(`${url}/api/llamadas/${l.id}/eventos`, { headers: { cookie: cAna } })).status, 409)
  } finally {
    abiertos.forEach((e) => e.cerrar())
    servidor.close()
    fs.rmSync(datos, { recursive: true, force: true })
  }
})

test('videos y llamadas de páginas web se abren en la computadora; la pestaña Llamadas está en la página', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
  const linea = app.split('\n').find((l) => l.startsWith('const RX_SITIO_MEDIOS = '))
  const rx = new Function(`return ${linea.replace('const RX_SITIO_MEDIOS = ', '')}`)()
  for (const u of ['https://www.youtube.com/watch?v=abc', 'https://youtu.be/abc', 'https://meet.google.com/abc-defg-hij', 'https://us02web.zoom.us/j/123', 'https://teams.microsoft.com/l/meetup-join/x', 'https://open.spotify.com/track/1'])
    assert.ok(rx.test(u), u)
  for (const u of ['https://www.youtube.com/results?search_query=cro', 'https://mail.google.com/', 'https://www.google.com/search?q=meet'])
    assert.ok(!rx.test(u), u)
  assert.match(html, /id="nav-afuera"/)
  assert.match(app, /window\.open\(url, '_blank', 'noopener'\)/)
  assert.match(html, /<button data-pestana="llamadas">Llamadas<\/button>/)
  assert.match(html, /id="ll-entrante"/)
  assert.match(html, /id="ll-sala"/)
  assert.match(app, /iniciarLlamadas\(/)
  const orq = fs.readFileSync(new URL('../src/orquestador.js', import.meta.url), 'utf8')
  assert.match(orq, /Videos, música y videollamadas .* NO van en el panel Navegador/)
  const main = fs.readFileSync(new URL('../escritorio/main.cjs', import.meta.url), 'utf8')
  assert.match(main, /setDisplayMediaRequestHandler/)
  assert.match(main, /'display-capture'/)
})

test('la IA dentro de la llamada: cuándo contesta, en voz de «LabCel IA», y la guía saca pendientes y lo que falta ver', async () => {
  const { motivoIa, SYSTEM_IA_EN_LLAMADA } = await import('../src/llamadas.js')
  assert.equal(motivoIa('LabCel, ¿cuánto cuesta un envío a Tepic?'), 'directa')
  assert.equal(motivoIa('oye asistente dime el horario de la sucursal'), 'directa')
  assert.equal(motivoIa('no sé, la verdad'), 'nadie_sabe')
  assert.equal(motivoIa('¿Cuál es el horario de diciembre?'), 'pregunta')
  assert.equal(motivoIa('qué bien'), null, 'frases cortas no son preguntas para la IA')
  assert.equal(motivoIa('Yo mando el reporte el lunes'), null)

  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-134b-'))
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  const falso = proveedorFalso('x', (p) => {
    if (p.system === SYSTEM_IA_EN_LLAMADA) return { texto: `Respuesta a: ${p.mensajes[0].texto.split('PREGUNTA (de ')[1]}` }
    if (p.system === SYSTEM_GUIA) return { texto: '{"puntos":[{"texto":"Horario","hecho":false}],"siguiente":"Horario","pendientes":[{"quien":"Brayan","texto":"Mandar el reporte"}],"por_ver":["Quién cubre el sábado"]}' }
    return { texto: 'ok' }
  })
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '', llamadas: { silencio_ms: 150 } }
  const { servidor } = armar(config, { db, cabeza: falso, obrero: falso, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  let ev
  try {
    const cookie = (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario: 'brayan', clave: 'clave-brayan-1' }) })).headers.get('set-cookie').split(';')[0]
    const pedir = async (metodo, ruta, cuerpo) => {
      const r = await fetch(url + ruta, { method: metodo, headers: { cookie, 'content-type': 'application/json', 'x-mesa': '1' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
      return { status: r.status, cuerpo: await r.json() }
    }
    const { cuerpo: l } = await pedir('POST', '/api/llamadas', { titulo: 'Junta', objetivo: 'Horario de diciembre' })
    ev = eventos(url, `/api/llamadas/${l.id}/eventos`, cookie)
    await ev.esperar('hola')
    const ia = () => ev.lista.filter((e) => e.tipo === 'texto' && e.linea.usuario_id === 0).map((e) => e.linea.texto)

    // Apagada: no contesta aunque le hablen.
    await pedir('POST', `/api/llamadas/${l.id}/texto`, { texto: 'LabCel, ¿qué día es hoy?' })
    await new Promise((r) => setTimeout(r, 250))
    assert.deepEqual(ia(), [])

    assert.equal((await pedir('POST', `/api/llamadas/${l.id}/ia`, { activo: true })).cuerpo.activo, true)
    assert.equal((await ev.esperar('ia')).activo, true)
    // Le hablan: contesta al momento.
    await pedir('POST', `/api/llamadas/${l.id}/texto`, { texto: 'LabCel, ¿cuánto cuesta un envío a Tepic?' })
    await ev.esperar('texto', (e) => e.linea.usuario_id === 0)
    assert.match(ia()[0], /Brayan\): LabCel, ¿cuánto cuesta un envío a Tepic\?/)
    assert.equal(ev.lista.find((e) => e.tipo === 'texto' && e.linea.usuario_id === 0).linea.nombre, 'LabCel IA')
    // Pregunta y luego «no sé»: contesta la pregunta.
    await pedir('POST', `/api/llamadas/${l.id}/texto`, { texto: '¿Cuál es el horario de diciembre?' })
    await pedir('POST', `/api/llamadas/${l.id}/texto`, { texto: 'no sé' })
    await ev.esperar('texto', (e) => e.linea.usuario_id === 0 && /horario de diciembre/.test(e.linea.texto))
    // Pregunta que nadie contesta: espera el silencio y contesta.
    await pedir('POST', `/api/llamadas/${l.id}/texto`, { texto: '¿Quién cubre el turno del sábado?' })
    await ev.esperar('texto', (e) => e.linea.usuario_id === 0 && /sábado/.test(e.linea.texto))
    // Si alguien contesta antes del silencio, la IA no se mete.
    const antes = ia().length
    await pedir('POST', `/api/llamadas/${l.id}/texto`, { texto: '¿Dónde quedó la caja de cargadores?' })
    await pedir('POST', `/api/llamadas/${l.id}/texto`, { texto: 'En la bodega de atrás' })
    await new Promise((r) => setTimeout(r, 300))
    assert.equal(ia().length, antes)
    // «Que conteste la IA» con una pregunta escrita.
    const r = await pedir('POST', `/api/llamadas/${l.id}/ia/contestar`, { pregunta: '¿Cómo se dice garantía en inglés?' })
    assert.match(r.cuerpo.linea.texto, /garantía en inglés/)
    // La guía saca pendientes y lo que falta ver.
    const g = (await pedir('POST', `/api/llamadas/${l.id}/guia`, {})).cuerpo
    assert.deepEqual(g.pendientes, [{ quien: 'Brayan', texto: 'Mandar el reporte' }])
    assert.deepEqual(g.por_ver, ['Quién cubre el sábado'])
    // Apagarla cancela una pregunta esperando.
    await pedir('POST', `/api/llamadas/${l.id}/texto`, { texto: '¿Cuántos equipos llegaron hoy?' })
    await pedir('POST', `/api/llamadas/${l.id}/ia`, { activo: false })
    const n = ia().length
    await new Promise((r) => setTimeout(r, 300))
    assert.equal(ia().length, n)
  } finally {
    ev?.cerrar()
    servidor.close()
    fs.rmSync(datos, { recursive: true, force: true })
  }
})

test('bots: banco de fotos, mensajes de los perfiles con respuesta desde LabCel, y mejora con motivos y sugerencias de la IA', async () => {
  const crypto = await import('node:crypto')
  const { SYSTEM_MEJORA_BOTS, motivosBots } = await import('../src/bots-mejora.js')
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-134c-'))
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  crearUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-ana-12', rol: 'miembro' })
  const falso = proveedorFalso('x', (p) => {
    if (p.system === SYSTEM_MEJORA_BOTS) return { texto: '{"resumen":"Luis va atrás.","ajustes":{"modo_mejora":"aprovechar","copiar_exitosas":true,"titulo_max":25},"promociones_nuevas":["Estrena celular esta Navidad"],"motivos":[{"cuenta":"luis","motivo":"Pocos chats","sugerencia":"Copiar títulos"}]}' }
    return { texto: 'ok' }
  })
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor } = armar(config, { db, cabeza: falso, obrero: falso, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  try {
    const entrar = async (usuario, clave) => (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario, clave }) })).headers.get('set-cookie').split(';')[0]
    const cookie = await entrar('brayan', 'clave-brayan-1')
    const cAna = await entrar('ana', 'clave-ana-12')
    const pedir = async (metodo, ruta, cuerpo, c = cookie) => {
      const r = await fetch(url + ruta, { method: metodo, headers: { cookie: c, 'content-type': 'application/json', 'x-mesa': '1' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
      return { status: r.status, cuerpo: await r.json() }
    }
    const { cuerpo: llave } = await pedir('POST', '/api/bots/pcs', { nombre: 'PC OFICINA' })
    const bot = { authorization: `Bearer ${llave.token}` }
    // Como el bot real: cada reporte trae sus cuentas.
    const cuentasPc = [{ nombre: 'luis', estado: 'ok' }, { nombre: 'karina', estado: 'ok' }, { nombre: 'blanca', estado: 'sesion' }]
    const sync = async (cuerpo) => (await fetch(url + '/api/bots/sync', { method: 'POST', headers: { ...bot, 'content-type': 'application/json' }, body: JSON.stringify({ cuentas: cuentasPc, ...cuerpo }) })).json()
    const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('foto del codigo de los bots')])
    const shaJpg = crypto.createHash('sha256').update(jpg).digest('hex')

    // 1) La PC reporta sus fotos, mensajes nuevos y rendimiento; se le pide subir la foto que aquí no se puede ver.
    let r = await sync({
      pc: 'OFICINA', cuentas: [{ nombre: 'luis', estado: 'ok' }, { nombre: 'karina', estado: 'ok' }, { nombre: 'blanca', estado: 'sesion' }],
      fotos: { lista: [{ nombre: 'promo.jpeg', sha: shaJpg, tam: jpg.length, origen: 'repo' }, { nombre: 'mala', sha: 'x' }], usos: { 'promo.jpeg': { n: 5, cuentas: 3, ultima: '2026-12-20' } } },
      mensajes: [
        { cuenta: 'luis', conv_id: '111', autor: 'Cliente · Celulares a pagos', texto: '¿Precio?', hash: 'h1', compra: true, categoria: 'precio', direccion: 'in', ts: '2026-12-21 10:00:00' },
        { cuenta: 'luis', conv_id: '111', autor: '', texto: 'Hola, crédito con INE', hash: 'h2', direccion: 'out', categoria: 'auto', ts: '2026-12-21 10:01:00' },
        { cuenta: 'karina', conv_id: '222', autor: 'Cliente · Paguitos', texto: 'mi clave es sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789', hash: 'h3', ts: '2026-12-21 11:00:00' },
        { cuenta: 'NO VALIDA!', conv_id: '1', texto: 'x' },
      ],
      rendimiento: {
        dias: 14,
        cuentas: { luis: { publicaciones: 4, chats: 3, chats_de_publicaciones: 1, compras: 0 }, karina: { publicaciones: 4, chats: 20, chats_de_publicaciones: 12, compras: 3 }, blanca: { publicaciones: 0, chats: 0, chats_de_publicaciones: 0, compras: 0 } },
        angulos: { 'no revisan buró': { publicaciones: 5, chats: 12 }, 'seguro gratis': { publicaciones: 4, chats: 0 } },
        ranking: [['Celulares a paguitos', 90]],
        publicaciones: [{ cuenta: 'karina', titulo: 'Paguitos', angulo: 'no revisan buró', ciudad: 'Tepic', ts: '2026-12-20 15:00:00', chats: 4 }],
        manual: { resumen: 'Los títulos cortos traen más chats', consejos: ['Contesta rápido'] },
      },
    })
    assert.deepEqual(r.subir_fotos, [shaJpg])
    assert.deepEqual(r.control.fotos, { activas: [], quitadas: [] })
    // Sube la foto (con su llave; la huella tiene que coincidir).
    const subir = (buf, sha) => fetch(url + '/api/bots/fotos', { method: 'POST', headers: { ...bot, 'x-sha': sha, 'x-nombre': encodeURIComponent('promo.jpeg') }, body: buf })
    assert.equal((await subir(Buffer.from('no es foto ni de chiste'), shaJpg)).status, 400)
    assert.equal((await subir(jpg, 'a'.repeat(64))).status, 400)
    assert.equal((await subir(jpg, shaJpg)).status, 200)
    assert.deepEqual((await sync({ pc: 'OFICINA', fotos: { lista: [{ nombre: 'promo.jpeg', sha: shaJpg, tam: 1, origen: 'repo' }] } })).subir_fotos, [], 'ya no se pide otra vez')
    // Se ve con la sesión de un admin, no de un miembro ni sin nada.
    assert.equal((await fetch(`${url}/api/bots/fotos/${shaJpg}`, { headers: { cookie } })).headers.get('content-type'), 'image/jpeg')
    assert.equal((await fetch(`${url}/api/bots/fotos/${shaJpg}`, { headers: { cookie: cAna } })).status, 401)
    assert.equal((await fetch(`${url}/api/bots/fotos/${shaJpg}`)).status, 401)

    // 2) Banco: agregar una foto aquí (la bajan las PCs) y quitar otra (dejan de usarla).
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('foto nueva navidad')])
    assert.equal((await pedir('POST', '/api/bots/banco', { nombre: 'x.exe', datos: Buffer.from('MZ ejecutable que no es foto').toString('base64') })).status, 400)
    assert.equal((await pedir('POST', '/api/bots/banco', { nombre: 'navidad.png', datos: png.toString('base64') }, cAna)).status, 403)
    const { cuerpo: nueva } = await pedir('POST', '/api/bots/banco', { nombre: '../navidad.png', datos: png.toString('base64') })
    await pedir('PUT', `/api/bots/banco/${shaJpg}`, { quitada: true })
    const banco = (await pedir('GET', '/api/bots/banco')).cuerpo
    assert.deepEqual(banco.fotos.map((f) => [f.nombre, f.origen, f.quitada]), [['navidad.png', 'labcel', false], ['promo.jpeg', 'repo', true]])
    assert.deepEqual(banco.fotos[1].usos, { n: 5, cuentas: 3, ultima: '2026-12-20' })
    r = await sync({ pc: 'OFICINA' })
    assert.deepEqual(r.control.fotos, { activas: [{ sha: nueva.sha, nombre: 'navidad.png' }], quitadas: [shaJpg] })
    assert.deepEqual(Buffer.from(await (await fetch(`${url}/api/bots/fotos/${nueva.sha}`, { headers: bot })).arrayBuffer()), png, 'la PC la baja con su llave')

    // 3) Mensajes: lista de chats, conversación, responder desde LabCel → la PC lo manda y avisa.
    const chats = (await pedir('GET', '/api/bots/mensajes')).cuerpo
    assert.deepEqual(chats.chats.map((c) => [c.cuenta, c.conv_id, c.autor, c.compra]), [['karina', '222', 'Cliente · Paguitos', false], ['luis', '111', 'Cliente · Celulares a pagos', true]])
    assert.ok(!chats.chats[0].ultimo_texto.includes('sk-ant'), 'los secretos se tapan')
    assert.deepEqual((await pedir('GET', '/api/bots/mensajes?compras=1')).cuerpo.chats.map((c) => c.cuenta), ['luis'])
    assert.deepEqual((await pedir('GET', '/api/bots/mensajes?q=crédito')).cuerpo.chats.map((c) => c.cuenta), ['luis'])
    const hilo = (await pedir('GET', '/api/bots/mensajes/luis/111')).cuerpo
    assert.deepEqual(hilo.mensajes.map((m) => m.direccion), ['in', 'out'])
    assert.equal((await pedir('POST', '/api/bots/mensajes/luis/999', { texto: 'hola' })).status, 404)
    assert.equal((await pedir('POST', '/api/bots/mensajes/luis/111', { texto: 'hola' }, cAna)).status, 403)
    const { cuerpo: s1 } = await pedir('POST', '/api/bots/mensajes/luis/111', { texto: 'Sí, el enganche es desde $50' })
    const { cuerpo: s2 } = await pedir('POST', '/api/bots/mensajes/luis/111', { texto: 'Mejor no' })
    await pedir('DELETE', `/api/bots/salida/${s2.id}`)
    r = await sync({ pc: 'OFICINA' })
    assert.deepEqual(r.control.salida, [{ id: s1.id, cuenta: 'luis', conv_id: '111', texto: 'Sí, el enganche es desde $50' }])
    r = await sync({ pc: 'OFICINA', salida_resultados: [{ id: s1.id, ok: true, error: '' }] })
    assert.deepEqual(r.control.salida, [])
    const despues = (await pedir('GET', '/api/bots/mensajes/luis/111')).cuerpo
    assert.equal(despues.mensajes.at(-1).texto, 'Sí, el enganche es desde $50')
    assert.equal(despues.mensajes.at(-1).autor, 'LabCel · Brayan')
    assert.deepEqual(despues.salida.map((x) => x.estado), ['cancelado'])

    // 4) Mejora: rendimiento, motivos y sugerencias de la IA; ajustes nuevos con límites.
    const m = (await pedir('GET', '/api/bots/mejora')).cuerpo
    assert.equal(m.rend.cuentas.karina.por_publicacion, 3)
    assert.equal(m.rend.angulos['no revisan buró'].por_publicacion, 2.4)
    const textos = m.motivos.map((x) => `${x.cuenta}: ${x.motivo}`)
    assert.ok(textos.some((t) => t.startsWith('luis: Sus publicaciones traen menos personas')), textos.join('\n'))
    assert.ok(textos.some((t) => t.startsWith('blanca: Está detenida')))
    assert.ok(textos.some((t) => t.includes('«no revisan buró» es la que más personas trae')))
    assert.ok(textos.some((t) => t.includes('«seguro gratis» no ha traído a nadie')))
    assert.equal(m.rend.manual.resumen, 'Los títulos cortos traen más chats')
    const sug = (await pedir('POST', '/api/bots/mejora/sugerir')).cuerpo
    assert.equal(sug.ajustes.modo_mejora, 'aprovechar')
    assert.match(falso.llamadas.at(-1).mensajes[0].texto, /no revisan buró/)
    assert.equal((await pedir('GET', '/api/bots/mejora')).cuerpo.sugerencia.resumen, 'Luis va atrás.')
    assert.ok(db.prepare("SELECT COUNT(*) n FROM consumo WHERE papel = 'bots'").get().n >= 1)
    assert.equal((await pedir('PUT', '/api/bots/general', { ajustes: { titulo_max: 5 } })).status, 400)
    assert.equal((await pedir('PUT', '/api/bots/general', { ajustes: { modo_mejora: 'loco' } })).status, 400)
    const { cuerpo: control } = await pedir('PUT', '/api/bots/general', { ajustes: sug.ajustes })
    assert.deepEqual(control.general, { modo_mejora: 'aprovechar', copiar_exitosas: true, titulo_max: 25 })
    assert.deepEqual(motivosBots({ cuentas: {}, angulos: {} }), [])
  } finally {
    servidor.close()
    fs.rmSync(datos, { recursive: true, force: true })
  }
})

test('llamadas sin eventos en vivo (un proxy los retiene): no se comprimen, y la página puede preguntar cada momento', async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-134d-'))
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  const anaId = crearUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-ana-12', rol: 'miembro' })
  const falso = proveedorFalso('x', () => ({ texto: 'ok' }))
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor } = armar(config, { db, cabeza: falso, obrero: falso, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const abiertos = []
  try {
    const entrar = async (usuario, clave) => (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario, clave }) })).headers.get('set-cookie').split(';')[0]
    const cBrayan = await entrar('brayan', 'clave-brayan-1')
    const cAna = await entrar('ana', 'clave-ana-12')
    const pedir = async (cookie, metodo, ruta, cuerpo) => {
      const r = await fetch(url + ruta, { method: metodo, headers: { cookie, 'content-type': 'application/json', 'x-mesa': '1' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
      return { status: r.status, cuerpo: await r.json() }
    }
    const { cuerpo: l } = await pedir(cBrayan, 'POST', '/api/llamadas', { titulo: 'Prueba', invitados: [anaId] })

    // Eventos en vivo: «no-transform» (Caddy con encode gzip y Cloudflare no los comprimen ni retienen) y relleno al inicio.
    const cabeceras = await new Promise((ok) => {
      const req = http.get(`${url}/api/llamadas/${l.id}/eventos`, { headers: { cookie: cBrayan } }, (res) => {
        res.setEncoding('utf8')
        res.once('data', (t) => { ok({ cc: res.headers['cache-control'], primero: t.length }); req.destroy() })
      })
    })
    assert.match(cabeceras.cc, /no-transform/)
    assert.ok(cabeceras.primero >= 2048, `relleno de ${cabeceras.primero}`)
    await new Promise((r) => setTimeout(r, 100))

    // Quien cierra los eventos en vivo (cierra la app, se cae la red) deja de contar como adentro.
    const eA0 = eventos(url, `/api/llamadas/${l.id}/eventos`, cAna)
    await eA0.esperar('hola')
    const eB0 = eventos(url, `/api/llamadas/${l.id}/eventos`, cBrayan)
    await eB0.esperar('hola')
    eA0.cerrar()
    assert.ok(await eB0.esperar('salio', (e) => e.id === anaId))
    eB0.cerrar()
    await new Promise((r) => setTimeout(r, 150))
    assert.deepEqual((await pedir(cBrayan, 'GET', '/api/llamadas')).cuerpo.activas[0].conectados, [])

    // Brayan con eventos en vivo; Ana preguntando cada momento.
    const eB = eventos(url, `/api/llamadas/${l.id}/eventos`, cBrayan)
    abiertos.push(eB)
    await eB.esperar('hola')
    const r1 = (await pedir(cAna, 'GET', `/api/llamadas/${l.id}/sondeo`)).cuerpo
    assert.equal(r1.eventos[0].tipo, 'hola')
    assert.deepEqual(r1.eventos[0].otros.map((o) => o.nombre), ['Brayan'])
    assert.equal((await eB.esperar('entro')).nombre, 'Ana')
    // Una señal de Brayan le llega a Ana en su siguiente pregunta (la pregunta espera a que haya algo).
    const esperando = pedir(cAna, 'GET', `/api/llamadas/${l.id}/sondeo?c=${r1.clave}`)
    await new Promise((r) => setTimeout(r, 150))
    await pedir(cBrayan, 'POST', `/api/llamadas/${l.id}/senal`, { para: anaId, datos: { tipo: 'oferta', sdp: { type: 'offer', sdp: 'v=0' } } })
    const r2 = (await esperando).cuerpo
    assert.deepEqual(r2.eventos.map((e) => [e.tipo, e.datos?.tipo]), [['senal', 'oferta']])
    // Ana también manda señales y estado.
    assert.equal((await pedir(cAna, 'POST', `/api/llamadas/${l.id}/senal`, { para: 1, datos: { tipo: 'respuesta' } })).status, 200)
    assert.equal((await eB.esperar('senal')).datos.tipo, 'respuesta')
    assert.equal((await pedir(cBrayan, 'GET', '/api/servidor/ocupado')).cuerpo.llamadas, 1)
    // Clave que no existe: entrar de nuevo.
    assert.equal((await pedir(cAna, 'GET', `/api/llamadas/${l.id}/sondeo?c=nada`)).status, 410)
    // Colgar: Brayan ve que salió.
    await pedir(cAna, 'POST', `/api/llamadas/${l.id}/soltar`, { clave: r1.clave })
    assert.ok(await eB.esperar('salio', (e) => e.id === anaId))
    // Vuelve a entrar y Brayan termina: a Ana le llega «fin».
    const r3 = (await pedir(cAna, 'GET', `/api/llamadas/${l.id}/sondeo`)).cuerpo
    await pedir(cBrayan, 'POST', `/api/llamadas/${l.id}/terminar`)
    const r4 = (await pedir(cAna, 'GET', `/api/llamadas/${l.id}/sondeo?c=${r3.clave}`)).cuerpo
    assert.ok(r4.eventos.some((e) => e.tipo === 'fin'))
    assert.equal((await pedir(cAna, 'GET', `/api/llamadas/${l.id}/sondeo`)).status, 409)
  } finally {
    for (const a of abiertos) a.cerrar()
    servidor.close()
    fs.rmSync(datos, { recursive: true, force: true })
  }
})

test('llamadas: elegir micrófono, bocina y cámara; respaldo si los eventos en vivo no llegan', () => {
  const js = fs.readFileSync(new URL('../public/llamadas.js', import.meta.url), 'utf8')
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
  for (const id of ['ll-dispositivos-boton', 'll-sel-micro', 'll-sel-salida', 'll-sel-camara']) assert.ok(html.includes(`id="${id}"`), id)
  assert.match(js, /setSinkId/)
  assert.match(js, /localStorage\.setItem\('ll-dispositivos'/)
  assert.match(js, /usarSondeo\(s\)/)
  assert.match(js, /\/sondeo/)
  assert.match(js, /data-ll-terminar-lista/)
})

test('llamadas con relevo (TURN): claves que vencen, el secreto nunca sale, y el script de instalación es seguro', async () => {
  const crypto = await import('node:crypto')
  const { claveTurn, HORAS_TURN } = await import('../src/llamadas.js')
  // Clave al estilo coturn «use-auth-secret»: usuario = vence:id, clave = HMAC-SHA1 en base64.
  const c = claveTurn('secreto-de-prueba-123456', 7, 1_000_000_000_000)
  assert.equal(c.username, `${1_000_000_000 + HORAS_TURN * 3600}:7`)
  assert.equal(c.credential, crypto.createHmac('sha1', 'secreto-de-prueba-123456').update(c.username).digest('base64'))

  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-134t-'))
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  const falso = proveedorFalso('x', () => ({ texto: 'ok' }))
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor, ajustes } = armar(config, { db, cabeza: falso, obrero: falso, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  try {
    assert.throws(() => ajustes.guardarTurn({ urls: ['http://x'], secreto: 'a'.repeat(32) }), /direcciones/)
    assert.throws(() => ajustes.guardarTurn({ urls: ['turn:x:3478'], secreto: 'corto' }), /secreto/)
    const cookie = (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario: 'brayan', clave: 'clave-brayan-1' }) })).headers.get('set-cookie').split(';')[0]
    const pedir = async (metodo, ruta, cuerpo) => (await fetch(url + ruta, { method: metodo, headers: { cookie, 'content-type': 'application/json', 'x-mesa': '1' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })).json()
    const l = await pedir('POST', '/api/llamadas', { titulo: 'Relevo' })
    // Sin relevo: solo STUN.
    assert.ok((await pedir('GET', `/api/llamadas/${l.id}`)).ice.every((x) => !x.username))
    const secreto = 'f'.repeat(64)
    ajustes.guardarTurn({ urls: ['turn:ia.ejemplo.com:3478?transport=udp', 'turn:ia.ejemplo.com:3478?transport=tcp'], secreto })
    assert.ok(!db.prepare("SELECT valor FROM ajustes WHERE clave = 'turn'").get().valor.includes(secreto), 'guardado cifrado')
    const d = await pedir('GET', `/api/llamadas/${l.id}`)
    const relevo = d.ice.find((x) => x.username)
    assert.deepEqual(relevo.urls, ['turn:ia.ejemplo.com:3478?transport=udp', 'turn:ia.ejemplo.com:3478?transport=tcp'])
    assert.match(relevo.username, /^\d+:1$/)
    assert.ok(!JSON.stringify(d).includes(secreto), 'el secreto nunca sale')
    ajustes.guardarTurn(null)
    assert.equal(ajustes.turn(), null)
  } finally {
    servidor.close()
    fs.rmSync(datos, { recursive: true, force: true })
  }

  const sh = fs.readFileSync(new URL('../despliegue/instalar-turn.sh', import.meta.url), 'utf8')
  assert.match(sh, /use-auth-secret/)
  for (const rango of ['10.0.0.0-10.255.255.255', '127.0.0.0-127.255.255.255', '172.16.0.0-172.31.255.255', '192.168.0.0-192.168.255.255', '169.254.0.0-169.254.255.255']) assert.ok(sh.includes(`denied-peer-ip=${rango}`), rango)
  assert.ok(!/echo[^\n]*\$SECRETO|log[^\n]*\$SECRETO/.test(sh), 'el secreto no se imprime')
  assert.match(sh, /--secreto-de -/)
  // Con sudo, «node» puede ser el del sistema (viejo): usa el Node del servicio de LabCel o /opt/labcel-node.
  assert.match(sh, /systemctl show -p ExecStart/)
  assert.match(sh, /\/opt\/labcel-node\/bin\/node/)
  assert.match(sh, /-lt 22/)
  assert.match(fs.readFileSync(new URL('../public/llamadas.js', import.meta.url), 'utf8'), /instalar-turn\.sh/)
})
