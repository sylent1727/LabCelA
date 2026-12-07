// Pruebas sin gastar: modelos falsos. Corre con  npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { createRequire } from 'node:module'
import { abrirBase } from '../src/db.js'
import { crearUsuario, iniciarSesion, usuarioDeToken, nuevoTokenPuente, usuarioDePuente } from '../src/auth.js'
import { crearPaquete, importarRuta, buscar, darPaquete, leerJsonlClaudeCode, agregarDocumento } from '../src/conocimiento.js'
import { cargarSkills, indiceSkills, textoSkill, guardarSkill } from '../src/skills.js'
import { crearOrquestador } from '../src/orquestador.js'
import { proveedorFalso, costoUsd } from '../src/llm.js'
import { crearPuente } from '../src/puente.js'
import { armar } from '../src/iniciar.js'

const require = createRequire(import.meta.url)
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mesa-'))

function base() {
  const db = abrirBase(':memory:')
  const adminId = crearUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-admin-1', rol: 'admin', tope: 10 })
  const vicId = crearUsuario(db, { usuario: 'victoria', nombre: 'Victoria', clave: 'clave-vic-12', tope: 1, pc: true })
  const u = (id) => {
    const f = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id)
    return { ...f, puede_pc: !!f.puede_pc, puede_navegador: !!f.puede_navegador }
  }
  return { db, admin: u(adminId), vic: u(vicId), u }
}

function jsonlFalso(dir) {
  const ruta = path.join(dir, 'sesion.jsonl')
  const lineas = [
    { type: 'user', message: { content: '<system-reminder>RUIDO-SECRETO</system-reminder>¿En qué quedó lo de Roberto con la renovación?' } },
    { type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'PENSAMIENTO' }, { type: 'text', text: 'Roberto pagó 3 de 5 cuotas; se le renueva el lunes 7 por $4,500.' }, { type: 'tool_use', id: 'x', name: 'Bash', input: { command: 'ls' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: 'SALIDA-DE-HERRAMIENTA' }] } },
  ]
  fs.writeFileSync(ruta, lineas.map((l) => JSON.stringify(l)).join('\n'))
  return ruta
}

test('cuentas: login, contraseña mala, sesión y llave de PC', () => {
  const { db, vic } = base()
  assert.equal(iniciarSesion(db, 'victoria', 'mala-clave-xx'), null)
  const s = iniciarSesion(db, 'Victoria', 'clave-vic-12')
  assert.ok(s.token)
  assert.equal(usuarioDeToken(db, s.token).usuario, 'victoria')
  assert.equal(usuarioDeToken(db, 'inventado'), null)
  const llave = nuevoTokenPuente(db, vic.id)
  assert.equal(usuarioDePuente(db, llave).id, vic.id)
  assert.throws(() => crearUsuario(db, { usuario: 'x', nombre: 'x', clave: 'corta' }))
})

test('permisos: puede autorizar se guarda por persona', () => {
  const { db } = base()
  const id = crearUsuario(db, { usuario: 'autorizador', nombre: 'Autorizador', clave: 'clave-autorizador', puedeAutorizar: true })
  assert.equal(db.prepare('SELECT puede_autorizar FROM usuarios WHERE id = ?').get(id).puede_autorizar, 1)
})

test('conocimiento: importa Claude Code sin ruido y respeta permisos', () => {
  const { db, admin, vic } = base()
  const dir = tmp()
  const texto = leerJsonlClaudeCode(jsonlFalso(dir))
  assert.match(texto, /Roberto pagó 3 de 5 cuotas/)
  for (const ruido of ['RUIDO-SECRETO', 'PENSAMIENTO', 'SALIDA-DE-HERRAMIENTA', 'Bash']) assert.ok(!texto.includes(ruido), ruido)

  const subs = crearPaquete(db, 'SUBS')
  importarRuta(db, subs, dir)
  assert.equal(buscar(db, vic, '¿qué pasó con Roberto?').length, 0, 'sin permiso no ve nada')
  assert.equal(buscar(db, admin, 'renovacion de Roberto').length, 1, 'acentos y mayúsculas no importan')
  darPaquete(db, vic.id, subs)
  assert.equal(buscar(db, vic, 'roberto').length, 1)
  // Reimportar no duplica
  importarRuta(db, subs, dir)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM documentos').get().n, 1)
})

test('conocimiento: tope de caracteres aunque el documento sea enorme', () => {
  const { db, admin } = base()
  const p = crearPaquete(db, 'Grande')
  const enorme = Array.from({ length: 3000 }, (_, i) => `Párrafo ${i} sobre conciliación bancaria de la cuenta Banorte.`).join('\n\n')
  agregarDocumento(db, p, { origen: 'x', titulo: 'Grande', texto: enorme })
  const r = buscar(db, admin, 'conciliación Banorte', { k: 5, maxCaracteres: 5000 })
  assert.ok(r.length > 0)
  assert.ok(r.reduce((s, t) => s + t.texto.length, 0) <= 5001)
})

test('skills: formato de Claude, índice compacto y skill nueva basada en texto', () => {
  const dir = tmp()
  guardarSkill(dir, { nombre: 'pedido-semanal', descripcion: 'Rutina del día de pedido', cuerpo: 'Paso 1: pedir listas.' })
  guardarSkill(dir, { nombre: 'asistente-wa', descripcion: 'x'.repeat(500), cuerpo: 'Contestar WhatsApp.' })
  const s = cargarSkills([dir])
  assert.equal(s.size, 2)
  const indice = indiceSkills([...s.values()])
  assert.equal(indice.split('\n').length, 2)
  assert.ok(indice.length < 400, 'el índice no incluye el cuerpo')
  assert.match(textoSkill(s.get('pedido-semanal')), /Paso 1/)
  assert.throws(() => guardarSkill(dir, { nombre: 'Mal Nombre', descripcion: '', cuerpo: '' }))
})

function orquestadorDe(ctx, { triaje, cabeza, obrero, config = {}, conectores = null }) {
  const dir = tmp()
  const obreroF = proveedorFalso('obrero', async (p, n) => {
    if (p.system.startsWith('Clasifica')) return { texto: JSON.stringify(triaje) }
    return obrero(p, n)
  })
  const cabezaF = proveedorFalso('cabeza', cabeza || (() => ({ texto: '{"respuesta":"no debería","tareas":[],"revisar":false}' })))
  const orq = crearOrquestador({
    db: ctx.db,
    cabeza: cabezaF,
    obrero: obreroF,
    obtenerSkills: () => new Map(),
    carpetasSkills: [],
    navegador: null,
    puente: crearPuente(),
    espacioDe: () => dir,
    whatsapp: ctx.whatsapp || null,
    conectores,
    config,
  })
  return { orq, cabezaF, obreroF, dir }
}
const nuevaConv = (db, u) => Number(db.prepare('INSERT INTO conversaciones (usuario_id) VALUES (?)').run(u.id).lastInsertRowid)

test('orquestador: lo simple lo contesta el obrero y NO se llama a la cabeza', async () => {
  const ctx = base()
  const { orq, cabezaF } = orquestadorDe(ctx, { triaje: { ruta: 'directa', grupos: [], skills: [] }, obrero: () => ({ texto: '¡Hola Victoria!' }) })
  const r = await orq.preguntar({ usuario: ctx.vic, conversacionId: nuevaConv(ctx.db, ctx.vic), texto: 'hola' })
  assert.equal(r.texto, '¡Hola Victoria!')
  assert.equal(r.ruta, 'directa')
  assert.equal(cabezaF.llamadas.length, 0)
})

test('orquestador: la cabeza reparte, el obrero usa herramientas y la cabeza no ve resultados crudos', async () => {
  const ctx = base()
  const { orq, cabezaF, obreroF, dir } = orquestadorDe(ctx, {
    triaje: { ruta: 'cabeza', grupos: [], skills: [] },
    cabeza: () => ({ texto: JSON.stringify({ respuesta: '', revisar: false, tareas: [{ objetivo: 'Guarda nota.txt con "hola"', grupos: ['archivos'], skills: [], entrega: 'confirma' }] }) }),
    obrero: (p) => {
      const yaUso = p.mensajes.some((m) => m.rol === 'tool')
      if (!yaUso) return { llamadas: [{ id: 't1', nombre: 'archivo_escribir', args: { ruta: 'nota.txt', contenido: 'hola' } }] }
      return { texto: 'Listo: guardé nota.txt.' }
    },
  })
  const r = await orq.preguntar({ usuario: ctx.vic, conversacionId: nuevaConv(ctx.db, ctx.vic), texto: 'guarda una nota', pedirAprobacion: async () => true })
  assert.equal(fs.readFileSync(path.join(dir, 'nota.txt'), 'utf8'), 'hola')
  assert.match(r.texto, /guardé nota.txt/)
  assert.equal(cabezaF.llamadas.length, 1, 'una sola llamada a la cabeza (revisar=false)')
  assert.equal(cabezaF.llamadas[0].herramientas, undefined, 'la cabeza no recibe herramientas')
  const herramientasObrero = obreroF.llamadas.find((l) => l.herramientas?.length).herramientas.map((h) => h.nombre)
  assert.deepEqual(herramientasObrero.sort(), ['archivo_escribir', 'archivo_leer', 'archivo_listar'], 'solo su grupo')
})

test('orquestador: acción peligrosa pide el sí; si dicen que no, no se hace', async () => {
  const ctx = base()
  const pedidas = []
  const { orq } = orquestadorDe(ctx, {
    triaje: { ruta: 'herramientas', grupos: ['pc'], skills: [] },
    obrero: (p) => {
      const res = p.mensajes.find((m) => m.rol === 'tool')
      if (!res) return { llamadas: [{ id: 'c1', nombre: 'pc_comando', args: { comando: 'Remove-Item C:\\x -Recurse' } }] }
      return { texto: `Resultado: ${res.texto}` }
    },
  })
  const r = await orq.preguntar({
    usuario: ctx.vic,
    conversacionId: nuevaConv(ctx.db, ctx.vic),
    texto: 'borra la carpeta x',
    pedirAprobacion: async (d) => (pedidas.push(d), false),
  })
  assert.equal(pedidas.length, 1)
  assert.match(pedidas[0], /Remove-Item/)
  assert.match(r.texto, /NO aprobó/)
})

test('modo solo consulta bloquea cambios aunque el obrero los pida', async () => {
  const ctx = base()
  const solicitudesSoloConsulta = []
  const { orq, dir } = orquestadorDe(ctx, {
    triaje: { ruta: 'herramientas', grupos: ['archivos'], skills: [] },
    config: { solo_consulta: true },
    obrero: (p) => {
      const resultado = p.mensajes.find((m) => m.rol === 'tool')
      if (!resultado) return { llamadas: [{ id: 'x', nombre: 'archivo_escribir', args: { ruta: path.join(process.cwd(), 'src', 'bloqueado-por-solo-consulta.txt'), contenido: 'no debe guardarse' } }] }
      return { texto: resultado.texto }
    },
  })
  await orq.preguntar({
    usuario: ctx.vic,
    conversacionId: nuevaConv(ctx.db, ctx.vic),
    texto: 'guarda una nota',
    pedirAprobacion: async (_descripcion, meta) => (solicitudesSoloConsulta.push(meta), false),
  })
  assert.equal(fs.existsSync(path.join(dir, 'nota.txt')), false)
  assert.equal(solicitudesSoloConsulta.length, 1, 'la construcción queda registrada sin esperar aprobación')
  assert.equal(solicitudesSoloConsulta[0].soloConsulta, true)
})

test('solo consulta pide aprobación normal para PC/WhatsApp y ejecuta si se aprueba', async () => {
  const ctx = base()
  const accionesPc = []
  let enviosWa = 0
  ctx.whatsapp = {
    puestosDe: () => [{ id: 1, nombre: 'Caja', whatsapp: true }],
    permitido: () => ({ id: 1 }),
    enviar: async () => { enviosWa++; return 'enviado' },
  }
  const dir = tmp()
  const puente = { enviar: async (_id, accion) => { accionesPc.push(accion); return { ok: true, salida: 'hecho' } } }
  let llamadasModelo = 0
  const obrero = proveedorFalso('obrero', async (p) => {
    if (p.system.startsWith('Clasifica')) return { texto: '{"ruta":"herramientas","grupos":["pc","whatsapp","archivos"],"skills":[]}' }
    if (!llamadasModelo++) return { llamadas: [
      { id: 'p1', nombre: 'pc_comando', args: { comando: 'echo hola' } },
      { id: 'p2', nombre: 'pc_escribir', args: { ruta: '/tmp/nota.txt', contenido: 'hola' } },
      { id: 'w1', nombre: 'whatsapp_enviar', args: { puesto: 'Caja', chat: 'Ana', texto: 'hola' } },
    ] }
    return { texto: 'Acciones aprobadas y ejecutadas.' }
  })
  const orq = crearOrquestador({
    db: ctx.db, cabeza: proveedorFalso('cabeza', () => ({})), obrero, obtenerSkills: () => new Map(), carpetasSkills: [],
    navegador: null, puente, espacioDe: () => dir, whatsapp: ctx.whatsapp, config: { solo_consulta: true },
  })
  const aprobaciones = []
  const r = await orq.preguntar({
    usuario: ctx.vic, conversacionId: nuevaConv(ctx.db, ctx.vic), texto: 'ejecuta echo, escribe una nota y manda hola',
    pedirAprobacion: async (descripcion, meta) => (aprobaciones.push({ descripcion, meta }), true),
  })
  assert.match(r.texto, /Acciones aprobadas y ejecutadas/)
  assert.equal(accionesPc.length, 3)
  assert.deepEqual(accionesPc.map((accion) => accion.tipo), ['comando', 'comprobar_codigo', 'escribir'])
  assert.equal(enviosWa, 1)
  assert.equal(aprobaciones.length, 3)
  assert.ok(aprobaciones.every(({ descripcion, meta }) => descripcion && !meta.soloConsulta))
})

test('solo consulta permite archivo normal con aprobación y sigue bloqueando escritura API', async () => {
  const ctx = base()
  const dir = tmp()
  let escriturasApi = 0
  let llamadasModelo = 0
  const conectores = {
    de: () => [{ nombre: 'crm', descripcion: 'CRM', escritura: true, documentacion: '' }],
    esEscritura: (metodo) => String(metodo || 'GET').toUpperCase() !== 'GET',
    consultar: async () => { escriturasApi++; return 'cambiado' },
    textoPara: () => '',
    indicePara: () => '- crm: CRM',
  }
  const obrero = proveedorFalso('obrero', async (p) => {
    if (p.system.startsWith('Clasifica')) return { texto: '{"ruta":"herramientas","grupos":["archivos","apis"],"skills":[]}' }
    if (!llamadasModelo++) return { llamadas: [
      { id: 'f1', nombre: 'archivo_escribir', args: { ruta: 'nota.txt', contenido: 'borrador' } },
      { id: 'a1', nombre: 'api_consultar', args: { conector: 'crm', metodo: 'POST', ruta: '/clientes', cuerpo: '{}' } },
    ] }
    return { texto: 'Las construcciones quedaron bloqueadas.' }
  })
  const orq = crearOrquestador({
    db: ctx.db, cabeza: proveedorFalso('cabeza', () => ({})), obrero, obtenerSkills: () => new Map(), carpetasSkills: [],
    navegador: null, puente: crearPuente(), espacioDe: () => dir, whatsapp: null, conectores,
    config: { solo_consulta: true },
  })
  const registros = []
  await orq.preguntar({
    usuario: ctx.vic, conversacionId: nuevaConv(ctx.db, ctx.vic), texto: 'guarda una nota y actualiza el CRM',
    pedirAprobacion: async (_descripcion, meta) => (registros.push(meta), true),
  })
  assert.equal(fs.readFileSync(path.join(dir, 'nota.txt'), 'utf8'), 'borrador')
  assert.equal(escriturasApi, 0)
  assert.equal(registros.length, 2, 'la nota pide aprobación normal y la API registra el bloqueo')
  assert.equal(registros.filter((meta) => meta.soloConsulta === true).length, 1)
})

test('solo consulta bloquea archivos en repos GitHub, en el harness y al salir con ..', async () => {
  const repo = (base) => {
    const git = path.join(base, '.git')
    fs.mkdirSync(git, { recursive: true })
    fs.writeFileSync(path.join(git, 'config'), '[remote "origin"]\n\turl = https://github.com/equipo/proyecto.git\n')
  }
  const casos = []

  const carpetaRepo = tmp()
  repo(carpetaRepo)
  casos.push({ nombre: 'repo GitHub', espacio: carpetaRepo, ruta: 'nota.txt' })

  const carpetaHarness = tmp()
  casos.push({ nombre: 'raíz del harness', espacio: carpetaHarness, ruta: path.join(process.cwd(), 'test', 'nota-bloqueada.txt') })

  const carpetaPadre = tmp()
  const espacioAnidado = path.join(carpetaPadre, 'espacio')
  const repoVecino = path.join(carpetaPadre, 'repo')
  fs.mkdirSync(espacioAnidado)
  fs.mkdirSync(repoVecino)
  repo(repoVecino)
  casos.push({ nombre: 'salida con .. hacia repo GitHub', espacio: espacioAnidado, ruta: '../repo/nota.txt' })

  for (const caso of casos) {
    let llamadasModelo = 0
    const ctx = base()
    const obrero = proveedorFalso('obrero', async (p) => {
      if (p.system.startsWith('Clasifica')) return { texto: '{"ruta":"herramientas","grupos":["archivos"],"skills":[]}' }
      if (!llamadasModelo++) return { llamadas: [{ id: 'w', nombre: 'archivo_escribir', args: { ruta: caso.ruta, contenido: 'no guardar' } }] }
      return { texto: p.mensajes.at(-1).texto }
    })
    const orq = crearOrquestador({
      db: ctx.db, cabeza: proveedorFalso('cabeza', () => ({})), obrero, obtenerSkills: () => new Map(), carpetasSkills: [],
      navegador: null, puente: crearPuente(), espacioDe: () => caso.espacio, whatsapp: null, config: { solo_consulta: true },
    })
    const solicitudes = []
    await orq.preguntar({
      usuario: ctx.vic, conversacionId: nuevaConv(ctx.db, ctx.vic), texto: `escribe ${caso.nombre}`,
      pedirAprobacion: async (_descripcion, meta) => (solicitudes.push(meta), true),
    })
    assert.equal(solicitudes.length, 1, caso.nombre)
    assert.equal(solicitudes[0].soloConsulta, true, caso.nombre)
  }
})

test('solo consulta permite escribir en carpeta .git sin remoto GitHub si se aprueba', async () => {
  const ctx = base()
  const { orq, dir } = orquestadorDe(ctx, {
    triaje: { ruta: 'herramientas', grupos: ['archivos'], skills: [] },
    config: { solo_consulta: true },
    obrero: (p) => {
      const resultado = p.mensajes.find((m) => m.rol === 'tool')
      if (!resultado) return { llamadas: [{ id: 'w', nombre: 'archivo_escribir', args: { ruta: 'nota.txt', contenido: 'permitido' } }] }
      return { texto: resultado.texto }
    },
  })
  fs.mkdirSync(path.join(dir, '.git'))
  fs.writeFileSync(path.join(dir, '.git', 'config'), '[core]\n\trepositoryformatversion = 0\n')
  const solicitudes = []
  await orq.preguntar({
    usuario: ctx.vic, conversacionId: nuevaConv(ctx.db, ctx.vic), texto: 'escribe una nota',
    pedirAprobacion: async (d, meta) => (solicitudes.push({ d, meta }), true),
  })
  assert.equal(fs.readFileSync(path.join(dir, 'nota.txt'), 'utf8'), 'permitido')
  assert.equal(solicitudes.length, 1)
  assert.equal(solicitudes[0].meta.soloConsulta, undefined)
})

test('orquestador: tope diario frena sin llamar a ningún modelo', async () => {
  const ctx = base()
  ctx.db.prepare(`INSERT INTO consumo (usuario_id, papel, modelo, usd) VALUES (?, 'cabeza', 'x', 5)`).run(ctx.vic.id)
  const { orq, cabezaF, obreroF } = orquestadorDe(ctx, { triaje: { ruta: 'directa' }, obrero: () => ({ texto: 'x' }) })
  const r = await orq.preguntar({ usuario: ctx.vic, conversacionId: nuevaConv(ctx.db, ctx.vic), texto: 'hola' })
  assert.match(r.texto, /tope/)
  assert.equal(cabezaF.llamadas.length + obreroF.llamadas.length, 0)
})

test('orquestador: con historial largo y conocimiento enorme, lo que ve la cabeza sigue chico', async () => {
  const ctx = base()
  const p = crearPaquete(ctx.db, 'Bancos')
  agregarDocumento(ctx.db, p, { origen: 'x', titulo: 'Bancos', texto: Array.from({ length: 4000 }, (_, i) => `Movimiento ${i} Banorte conciliado por Victoria.`).join('\n\n') })
  darPaquete(ctx.db, ctx.vic.id, p)
  const conv = nuevaConv(ctx.db, ctx.vic)
  const ins = ctx.db.prepare('INSERT INTO mensajes (conversacion_id, rol, texto) VALUES (?, ?, ?)')
  for (let i = 0; i < 60; i++) ins.run(conv, i % 2 ? 'assistant' : 'user', `mensaje ${i} `.repeat(300))
  const { orq, cabezaF } = orquestadorDe(ctx, {
    triaje: { ruta: 'cabeza' },
    cabeza: () => ({ texto: '{"respuesta":"Todo conciliado.","tareas":[],"revisar":false}' }),
    obrero: () => ({ texto: 'resumen' }),
  })
  const r = await orq.preguntar({ usuario: ctx.vic, conversacionId: conv, texto: '¿cómo va la conciliación Banorte?' })
  assert.equal(r.texto, 'Todo conciliado.')
  const caracteres = cabezaF.llamadas[0].mensajes[0].texto.length + cabezaF.llamadas[0].system.length
  console.log('cabeza vio', caracteres, 'caracteres'); assert.ok(caracteres < 16000, `la cabeza vio ${caracteres} caracteres (≈${Math.round(caracteres / 4)} tokens)`)
})

test('costos: calcula USD por modelo', () => {
  const usd = costoUsd('claude-opus-5-5', { entrada: 1e6, salida: 0, cache_lectura: 0, cache_escritura: 0 })
  assert.equal(usd, 4)
  assert.ok(costoUsd('deepseek-chat', { entrada: 1000, salida: 1000, cache_lectura: 0, cache_escritura: 0 }) < 0.001)
})

test('puente PC: ida y vuelta, y el agente no entrega secretos', async () => {
  const puente = crearPuente({ esperaMs: 500 })
  const espera = puente.esperarOrden(7)
  assert.ok(puente.conectado(7))
  const resultado = puente.enviar(7, { tipo: 'listar', ruta: 'C:\\' })
  const orden = await espera
  assert.equal(orden.tipo, 'listar')
  puente.entregarResultado(7, orden.id, { salida: 'Windows/' })
  assert.deepEqual(await resultado, { salida: 'Windows/' })
  await assert.rejects(crearPuente().enviar(99, { tipo: 'leer' }), /no está conectada/)

  const { ejecutar } = require('../agente-pc/agente-pc.js')
  const d = tmp()
  fs.writeFileSync(path.join(d, '.env'), 'LLAVE=123')
  fs.writeFileSync(path.join(d, 'notas.txt'), 'hola')
  assert.match((await ejecutar({ tipo: 'leer', ruta: path.join(d, '.env') })).error, /secretos/)
  assert.equal((await ejecutar({ tipo: 'leer', ruta: path.join(d, 'notas.txt') })).salida, 'hola')
  const repo = path.join(d, 'repo')
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true })
  fs.writeFileSync(path.join(repo, '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/equipo/proyecto.git\n')
  assert.deepEqual(await ejecutar({ tipo: 'comprobar_codigo', ruta: path.join(repo, 'nuevo.txt') }), { salida: 'true' })
  assert.deepEqual(await ejecutar({ tipo: 'comprobar_codigo', ruta: path.join(d, 'notas.txt') }), { salida: 'false' })
})

test('HTTP: login, CSRF, permisos de admin y pregunta en vivo (SSE)', async () => {
  const datos = tmp()
  const config = {
    puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')],
    navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '',
  }
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-admin-1', rol: 'admin' })
  crearUsuario(db, { usuario: 'vic', nombre: 'Vic', clave: 'clave-vic-12' })
  const obrero = proveedorFalso('obrero', (p) => (p.system.startsWith('Clasifica') ? { texto: '{"ruta":"directa"}' } : { texto: 'Respuesta de prueba' }))
  const { servidor } = armar(config, { db, cabeza: proveedorFalso('cabeza', () => ({})), obrero, navegador: {} })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const pedir = async (metodo, ruta, cuerpo, cookie, extra = {}) => {
    const r = await fetch(url + ruta, {
      method: metodo,
      headers: { 'content-type': 'application/json', 'x-mesa': '1', ...(cookie ? { cookie } : {}), ...extra },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    })
    return r
  }
  try {
    assert.equal((await pedir('POST', '/api/login', { usuario: 'vic', clave: 'mala-clave' })).status, 401)
    const login = await pedir('POST', '/api/login', { usuario: 'vic', clave: 'clave-vic-12' })
    const cookie = login.headers.get('set-cookie').split(';')[0]
    assert.equal((await pedir('GET', '/api/yo', null, cookie)).status, 200)
    assert.equal((await pedir('GET', '/api/admin/usuarios', null, cookie)).status, 403, 'miembro no entra a admin')
    assert.equal((await pedir('POST', '/api/conversaciones', {}, cookie, { 'x-mesa': '' })).status, 403, 'sin cabecera CSRF')
    const conv = await (await pedir('POST', '/api/conversaciones', {}, cookie)).json()
    const sse = await (await pedir('POST', `/api/conversaciones/${conv.id}/preguntar`, { texto: 'hola' }, cookie)).text()
    const eventos = sse.split('\n\n').filter((b) => b.startsWith('data: ')).map((b) => JSON.parse(b.slice(6)))
    assert.equal(eventos.find((e) => e.tipo === 'respuesta').texto, 'Respuesta de prueba')
    assert.ok(eventos.find((e) => e.tipo === 'uso'))
    // otra persona no ve esa conversación
    const login2 = await pedir('POST', '/api/login', { usuario: 'ana', clave: 'clave-admin-1' })
    const cookie2 = login2.headers.get('set-cookie').split(';')[0]
    assert.equal((await pedir('GET', `/api/conversaciones/${conv.id}/mensajes`, null, cookie2)).status, 404)
    // la interfaz se sirve
    assert.match(await (await fetch(url + '/')).text(), /LabCel IA/)
    assert.equal((await fetch(url + '/../package.json')).status, 404)
  } finally {
    servidor.close()
  }
})

test('autorizaciones HTTP: aprobar una solicitud no aprueba otra del mismo usuario', async () => {
  const datos = tmp()
  const config = {
    puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')],
    navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '', solo_consulta: false,
  }
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'luz', nombre: 'Luz', clave: 'clave-luz-123' })
  crearUsuario(db, { usuario: 'omar', nombre: 'Omar', clave: 'clave-omar-123', puedeAutorizar: true })
  let emitidas = 0
  const obrero = proveedorFalso('obrero', (p) => {
    if (p.system.startsWith('Clasifica')) return { texto: '{"ruta":"herramientas","grupos":["archivos"],"skills":[]}' }
    if (emitidas < 2) {
      const n = ++emitidas
      return { llamadas: [{ id: `w${n}`, nombre: 'archivo_escribir', args: { ruta: `nota-${n}.txt`, contenido: `hola ${n}` } }] }
    }
    return { texto: 'Listo.' }
  })
  const { servidor } = armar(config, { db, cabeza: proveedorFalso('cabeza', () => ({})), obrero, navegador: {} })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (usuario, clave) => {
    const r = await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario, clave }) })
    return r.headers.get('set-cookie').split(';')[0]
  }
  const luz = await entrar('luz', 'clave-luz-123')
  const omar = await entrar('omar', 'clave-omar-123')
  const pedir = (metodo, ruta, cuerpo, cookie) => fetch(url + ruta, {
    method: metodo, headers: { 'content-type': 'application/json', 'x-mesa': '1', cookie }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  })
  let pregunta
  let pregunta2
  try {
    const conv = await (await pedir('POST', '/api/conversaciones', {}, luz)).json()
    const conv2 = await (await pedir('POST', '/api/conversaciones', {}, luz)).json()
    pregunta = await pedir('POST', `/api/conversaciones/${conv.id}/preguntar`, { texto: 'guarda nota' }, luz)
    pregunta2 = await pedir('POST', `/api/conversaciones/${conv2.id}/preguntar`, { texto: 'guarda otra nota' }, luz)
    let visibles
    for (let i = 0; i < 100; i++) {
      visibles = await (await pedir('GET', '/api/aprobaciones', undefined, omar)).json()
      if (visibles.length >= 2) break
      await new Promise((r) => setTimeout(r, 10))
    }
    const propias = await (await pedir('GET', '/api/aprobaciones', undefined, luz)).json()
    assert.equal(visibles.length, 2, 'las dos solicitudes aparecen para quien puede autorizar')
    assert.equal(propias.length, 2, 'el mismo usuario conserva sus dos solicitudes pendientes')
    assert.deepEqual(new Set(propias.map((a) => a.id)), new Set(visibles.map((a) => a.id)), 'ambas listas muestran los mismos IDs')
    assert.equal((await pedir('POST', `/api/aprobaciones/${propias[0].id}`, { si: true }, luz)).status, 403)
    assert.equal((await pedir('POST', `/api/aprobaciones/${visibles[0].id}`, { si: true }, omar)).status, 200)
    const restante = await (await pedir('GET', '/api/aprobaciones', undefined, omar)).json()
    assert.deepEqual(restante.map((a) => a.id), [visibles[1].id], 'aprobar una deja pendiente la segunda solicitud')
    assert.equal(db.prepare('SELECT resultado FROM autorizaciones WHERE id = ?').get(visibles[1].id).resultado, 'pendiente')
    const archivoDos = path.join(datos, 'espacios', 'luz', 'nota-2.txt')
    assert.equal(fs.existsSync(archivoDos), false, 'la segunda escritura aún no ocurrió antes de aprobarla')
    assert.equal((await pedir('POST', `/api/aprobaciones/${visibles[1].id}`, { si: true }, omar)).status, 200)
    for (let i = 0; i < 100 && !fs.existsSync(archivoDos); i++) await new Promise((r) => setTimeout(r, 10))
    assert.equal(fs.existsSync(archivoDos), true, 'la segunda escritura ocurre después de aprobarla')
    const sse = await pregunta.text()
    const sse2 = await pregunta2.text()
    assert.match(sse, /"puedeAutorizar":false/, 'el solicitante sin permiso no recibe acción de aprobar')
    assert.match(sse2, /"puedeAutorizar":false/)
    for (const solicitud of visibles) assert.equal(db.prepare('SELECT resultado FROM autorizaciones WHERE id = ?').get(solicitud.id).resultado, 'aprobó')
    const app = await (await fetch(url + '/app.js')).text()
    assert.match(app, /if \(!ev\.puedeAutorizar\)/)
    assert.match(app, /puedeAutorizar \? `<div class="fila">/)
  } finally {
    const pendientes = await pedir('GET', '/api/aprobaciones', undefined, omar).then((r) => r.json()).catch(() => [])
    for (const a of pendientes) await pedir('POST', `/api/aprobaciones/${a.id}`, { si: false }, omar).catch(() => {})
    servidor.closeAllConnections()
    servidor.close()
  }
})

// Navegador real (Edge/Chrome instalado). Solo corre con MESA_PRUEBA_NAVEGADOR=1.
test('navegador real: foto de texto, escribir y clic peligroso detectado', { skip: process.env.MESA_PRUEBA_NAVEGADOR !== '1' }, async () => {
  const { crearGestorNavegador } = await import('../src/navegador.js')
  const { HERRAMIENTAS } = await import('../src/herramientas.js')
  const pagina = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(req.url.startsWith('/enviado') ? '<h1>Correo enviado</h1>' : '<h1>Redactar</h1><input placeholder="Para"><form action="/enviado"><button>Enviar</button></form><a href="/x">Ayuda</a>')
  })
  await new Promise((r) => pagina.listen(0, '127.0.0.1', r))
  const nav = crearGestorNavegador({ carpetaDatos: tmp(), canal: 'msedge', sinVentana: true })
  const u = { id: 1, usuario: 'prueba' }
  try {
    const foto = await nav.ir(u, `http://127.0.0.1:${pagina.address().port}/`)
    assert.match(foto, /\[e1\] input:text "Para"/)
    assert.match(foto, /button.*"Enviar"/)
    await nav.escribir(u, 'e1', 'ana@ejemplo.com')
    const clic = HERRAMIENTAS.find((h) => h.nombre === 'navegador_clic')
    const ctx = { usuario: u, navegador: nav }
    const refEnviar = /\[(e\d+)\] button[^\n]*"Enviar"/.exec(foto)[1]
    assert.match(await clic.peligro({ ref: refEnviar }, ctx), /Enviar/)
    const refAyuda = /\[(e\d+)\] a "Ayuda"/.exec(foto)[1]
    assert.equal(await clic.peligro({ ref: refAyuda }, ctx), null)
    const despues = await nav.clic(u, refEnviar)
    assert.match(despues, /Correo enviado/)
  } finally {
    await nav.cerrarTodo()
    pagina.close()
  }
})
