// 1.23: los pendientes se llenan solos: el obrero lee la conversación de la ventana y anota lo nuevo y lo terminado.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearAgenteVentanas } from '../src/ventanas.js'
import { yaEsta, SYSTEM_AUTOTABLERO } from '../src/autotablero.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'

const { crearAgente } = createRequire(import.meta.url)('../agente-ventanas/ventanas.js')

test('no repite lo que ya está en el tablero aunque cambie la redacción', () => {
  const lista = [{ texto: 'Mandar a Vanessa el reporte de cobranza' }, { texto: 'Revisar pagos de octubre' }]
  assert.equal(yaEsta('mandar a vanessa el reporte de cobranza.', lista), true)
  assert.equal(yaEsta('Mandar el reporte de cobranza a Vanessa', lista), true)
  assert.equal(yaEsta('Revisar los pagos de octubre', lista), true)
  assert.equal(yaEsta('Llamar al banco por la conciliación', lista), false)
})

test('llenado automático: anota lo nuevo, marca lo terminado, no repite y se puede apagar', async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-auto-'))
  const casa = path.join(datos, 'casa')
  const carpeta = path.join(datos, 'proyectos', 'cobranza')
  fs.mkdirSync(path.join(carpeta, '.labcel'), { recursive: true })
  fs.writeFileSync(
    path.join(carpeta, '.labcel', 'tablero.json'),
    JSON.stringify({ pendientes: [{ id: 'p1', texto: 'Revisar pagos de octubre', quien: 'claude', estado: 'pendiente' }, { id: 'p2', texto: 'Subir el corte', quien: 'brayan', estado: 'hecho' }] }),
  )
  const dir = path.join(casa, '.claude', 'projects', carpeta.replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(dir, { recursive: true })
  const conv = path.join(dir, 's.jsonl')
  const linea = (rol, texto) => JSON.stringify({ type: rol, timestamp: new Date().toISOString(), message: { role: rol, content: rol === 'user' ? texto : [{ type: 'text', text: texto }] } }) + '\n'
  fs.writeFileSync(conv, linea('user', 'Ya revisé los pagos de octubre. Julio, mándale a Vanessa el reporte de cobranza.') + linea('assistant', 'Listo, pagos revisados.'))

  const db = abrirBase(':memory:')
  const brayan = crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  crearUsuario(db, { usuario: 'julio', nombre: 'Julio', clave: 'clave-julio-1', rol: 'miembro' })
  let respuesta = {
    agregar: [
      { texto: 'Mandar a Vanessa el reporte de cobranza', quien: 'Julio' },
      { texto: 'Revisar los pagos de octubre', quien: 'claude' }, // ya está: no se repite
    ],
    estados: [
      { id: 'p1', estado: 'hecho' },
      { id: 'p2', estado: 'en_curso' }, // ya estaba hecho: no se reabre
      { id: 'nada', estado: 'hecho' },
    ],
  }
  const vistos = []
  const obrero = proveedorFalso('obrero', (p) => {
    if (p.system !== SYSTEM_AUTOTABLERO) return { texto: 'ok' }
    vistos.push(p.mensajes[0].texto)
    return { texto: JSON.stringify(respuesta) }
  })
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor, autotablero } = armar(config, { db, cabeza: obrero, obrero, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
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
  const tmux = async (args) => (args[0] === 'list-panes' ? ['%2', 'cobranza', 'claude', carpeta, 'claude', 120, 40].join('\t') + '\n' : '')
  const { token } = crearAgenteVentanas(db, { nombre: 'mesa@vps', usuarioId: brayan })
  const agente = crearAgente({ servidor: url, llave: token, tmux, equipo: 'vps', cuenta: 'mesa', casa, ritmo: { info: 0, relevo: 0, consumo: 0 } })
  // El agente contesta las órdenes (contexto) mientras el autotablero espera.
  let sigue = true
  const vueltas = (async () => {
    while (sigue) {
      await agente.ciclo().catch(() => {})
      await new Promise((r) => setTimeout(r, 30))
    }
  })()
  try {
    // Con la computadora ocupada el agente tarda más en reportarse: se espera a que aparezca, no un tiempo fijo.
    let equipo
    for (let i = 0; i < 100 && !equipo?.ventanas?.length; i++) {
      await new Promise((r) => setTimeout(r, 100))
      equipo = (await admin('GET', '/api/ventanas')).datos[0]
    }
    const id = equipo.id
    let t = (await admin('GET', `/api/ventanas/${id}/2/pendientes`)).datos
    assert.deepEqual(t.auto, { activo: true, revisado: null, error: '', cambios: 0 })

    assert.equal(await autotablero.revisar(), 2)
    assert.match(vistos[0], /EQUIPO: Brayan/)
    assert.match(vistos[0], /"id":"p1"/)
    assert.match(vistos[0], /mándale a Vanessa/)
    t = (await admin('GET', `/api/ventanas/${id}/2/pendientes`)).datos
    const nuevo = t.lista.find((p) => /Vanessa/.test(p.texto))
    assert.equal(nuevo.quien, 'Julio')
    assert.equal(nuevo.por, 'LabCel IA')
    assert.equal(t.lista.find((p) => p.id === 'p1').estado, 'hecho')
    assert.equal(t.lista.find((p) => p.id === 'p2').estado, 'hecho')
    assert.equal(t.lista.length, 3)
    assert.equal(t.auto.cambios, 2)
    assert.ok(t.auto.revisado)
    // También llega al archivo de la carpeta (lo escribe el agente).
    for (let i = 0; i < 50 && !fs.readFileSync(path.join(carpeta, '.labcel', 'tablero.json'), 'utf8').includes('Vanessa'); i++) await new Promise((r) => setTimeout(r, 50))
    assert.match(fs.readFileSync(path.join(carpeta, '.labcel', 'tablero.json'), 'utf8'), /Vanessa/)
    // Lo de Julio le aparece en «Mis pendientes».
    assert.ok((await deJulio('GET', '/api/pendientes/mios')).datos.some((p) => /Vanessa/.test(p.texto)))
    // Gasto del obrero anotado aparte.
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM consumo WHERE papel = 'pendientes'").get().n, 1)
    assert.ok(db.prepare("SELECT COUNT(*) AS n FROM bitacora WHERE accion = 'pendiente_auto_agregar'").get().n >= 1)

    // Sin movimiento en la conversación: no se vuelve a revisar.
    assert.equal(await autotablero.revisar(), 0)
    assert.equal(vistos.length, 1)
    // Se mueve, pero no han pasado 10 minutos: tampoco.
    fs.appendFileSync(conv, linea('assistant', 'Sigo con la conciliación.'))
    await new Promise((r) => setTimeout(r, 200))
    assert.equal(autotablero.porRevisar().length, 0)
    // «Revisar ahora» (admin) sí; Julio no puede.
    respuesta = { agregar: [{ texto: 'Mandar el reporte de cobranza a Vanessa', quien: 'Julio' }], estados: [] }
    assert.equal((await deJulio('POST', `/api/ventanas/${id}/2/pendientes/auto`, { ahora: true })).status, 403)
    const r = (await admin('POST', `/api/ventanas/${id}/2/pendientes/auto`, { ahora: true })).datos
    assert.equal(r.nuevos, 0, 'lo mismo con otras palabras no se repite')
    // Apagado: se sigue leyendo (para la ficha del mapa) pero el tablero no se toca.
    assert.equal((await admin('POST', `/api/ventanas/${id}/2/pendientes/auto`, { activo: false })).datos.activo, false)
    db.prepare('UPDATE tableros_auto SET ultimo = 0, visto = 0').run()
    respuesta = { ficha: { proyecto: 'Cobranza de tiendas', area: 'Financiera', resumen: 'Revisa pagos', esperando: [] }, agregar: [{ texto: 'Llamar al banco por la conciliación', quien: '' }], estados: [] }
    assert.equal(await autotablero.revisar(), 0)
    assert.equal((await admin('GET', `/api/ventanas/${id}/2/pendientes`)).datos.lista.length, 3)
    assert.equal(db.prepare('SELECT proyecto FROM fichas_ventanas').get().proyecto, 'Cobranza de tiendas')
    assert.equal((await admin('POST', `/api/ventanas/${id}/2/pendientes/auto`, { activo: true })).datos.activo, true)
    db.prepare('UPDATE tableros_auto SET ultimo = 0, visto = 0').run()
    assert.equal(autotablero.porRevisar().length, 1)
    // Si el modelo falla, queda el error a la vista y no se rompe nada.
    respuesta = null
    obrero.chat = async () => ({ texto: 'no sé', uso: { entrada: 1, salida: 1, cache_lectura: 0, cache_escritura: 0 }, modelo: 'falso' })
    assert.equal(await autotablero.revisar(), 0)
    assert.match((await admin('GET', `/api/ventanas/${id}/2/pendientes`)).datos.auto.error, /JSON/)
  } finally {
    sigue = false
    await vueltas
    await new Promise((r) => servidor.close(r))
  }
})
