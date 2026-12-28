// 1.25: mapa de ventanas: ficha de cada ventana (proyecto, área, en qué va, decisiones que espera), su código (git),
// contestar decisiones con un botón y preguntarle a todas las ventanas a la vez. Cada quien ve solo sus ventanas.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearAgenteVentanas } from '../src/ventanas.js'
import { SYSTEM_AUTOTABLERO, limpiarFicha } from '../src/autotablero.js'
import { SYSTEM_MAPA } from '../src/mapa.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'

const { crearAgente, repoDe, limpiarRemoto } = createRequire(import.meta.url)('../agente-ventanas/ventanas.js')

test('ficha recortada y git leído sin llaves', async () => {
  const f = limpiarFicha({ proyecto: '  Compra   de equipos ', area: 'Bancos', resumen: 'x'.repeat(900), esperando: [{ quien: 'David', pregunta: '¿Completo a 66?', opciones: [{ letra: '', texto: 'Sí' }, { texto: '' }] }, { pregunta: '' }] })
  assert.equal(f.proyecto, 'Compra de equipos')
  assert.equal(f.resumen.length, 400)
  assert.deepEqual(f.esperando, [{ quien: 'David', pregunta: '¿Completo a 66?', opciones: [{ letra: 'a', texto: 'Sí' }] }])
  assert.equal(limpiarRemoto('https://x-access-token:ghs_123@github.com/org/repo.git'), 'https://github.com/org/repo.git')
  const git = async (args) => {
    if (args.includes('status')) return '## main...origin/main [ahead 2]\n M src/a.js\n?? nuevo.txt\n'
    if (args.includes('log')) return 'abc1234\x1fArreglo de cobranza\x1fJulio\x1f2026-12-10T10:00:00-06:00\n'
    if (args.includes('remote')) return 'https://user:secreto@github.com/org/repo.git\n'
    return ''
  }
  const r = await repoDe('/p', git)
  assert.equal(r.rama, 'main')
  assert.equal(r.adelante, 2)
  assert.equal(r.totalCambios, 2)
  assert.deepEqual(r.cambios[1], { estado: '??', archivo: 'nuevo.txt' })
  assert.equal(r.commits[0].mensaje, 'Arreglo de cobranza')
  assert.equal(r.remoto, 'https://github.com/org/repo.git')
  assert.equal(await repoDe('/p', async () => { throw new Error('not a git repository') }), null)
})

test('mapa: tarjetas por área, decisiones con botón, código y preguntas a todas, cada quien lo suyo', async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-mapa-'))
  const casa = path.join(datos, 'casa')
  const bancos = path.join(datos, 'proyectos', 'bancos')
  const infra = path.join(datos, 'proyectos', 'infra')
  for (const c of [bancos, infra]) fs.mkdirSync(c, { recursive: true })
  const dir = path.join(casa, '.claude', 'projects', bancos.replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(dir, { recursive: true })
  const linea = (rol, texto) => JSON.stringify({ type: rol, timestamp: new Date().toISOString(), message: { role: rol, content: rol === 'user' ? texto : [{ type: 'text', text: texto }] } }) + '\n'
  fs.writeFileSync(path.join(dir, 's.jsonl'), linea('user', 'arma la compra') + linea('assistant', 'David decide: ¿Completo la compra a 66 equipos? a) Completar a 66 equipos b) Dejar en 53'))

  const db = abrirBase(':memory:')
  const brayan = crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  const julio = crearUsuario(db, { usuario: 'julio', nombre: 'Julio', clave: 'clave-julio-1', rol: 'miembro' })
  crearUsuario(db, { usuario: 'ana', nombre: 'Ana', clave: 'clave-ana-1', rol: 'miembro' })
  const preguntas = []
  const obrero = proveedorFalso('obrero', (p) => {
    if (p.system === SYSTEM_AUTOTABLERO)
      return {
        texto: JSON.stringify({
          ficha: {
            proyecto: 'Compra de equipos para tiendas',
            area: 'Bancos',
            resumen: 'La compra de 53 equipos está armada; falta decidir si se completa a 66.',
            esperando: [{ quien: 'David', pregunta: '¿Completo la compra a 66 equipos?', opciones: [{ letra: 'a', texto: 'Completar a 66 equipos' }, { letra: 'b', texto: 'Dejar en 53' }] }],
          },
          agregar: [],
          estados: [],
        }),
      }
    if (p.system === SYSTEM_MAPA) {
      preguntas.push(p.mensajes[0].texto)
      return { texto: 'La compra de equipos la ve «bancos».' }
    }
    return { texto: 'ok' }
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
  const deAna = como(await entrar('ana'))
  const teclas = []
  const tmux = async (args) => {
    if (args[0] === 'list-panes')
      return [['%2', 'bancos', 'claude', bancos, 'claude', 120, 40].join('\t'), ['%3', 'infra', 'claude', infra, 'claude', 120, 40].join('\t')].join('\n') + '\n'
    if (args[0] === 'send-keys') teclas.push(args)
    return ''
  }
  const git = async (args) => {
    if (!args.includes(bancos)) throw new Error('not a git repository')
    if (args.includes('status')) return '## main...origin/main\n M compra.js\n'
    if (args.includes('log')) return 'abc1234\x1fCompra armada a 53\x1fClaude\x1f2026-12-10T10:00:00-06:00\n'
    if (args.includes('remote')) return 'https://token@github.com/org/compras.git\n'
    return ''
  }
  const { token } = crearAgenteVentanas(db, { nombre: 'mesa@vps', usuarioId: brayan })
  const agente = crearAgente({ servidor: url, llave: token, tmux, git, equipo: 'vps', cuenta: 'mesa', casa, ritmo: { info: 0, relevo: 0, consumo: 0, repo: 0 } })
  let sigue = true
  const vueltas = (async () => {
    while (sigue) {
      await agente.ciclo().catch(() => {})
      await new Promise((r) => setTimeout(r, 30))
    }
  })()
  try {
    await new Promise((r) => setTimeout(r, 400))
    const id = (await admin('GET', '/api/ventanas')).datos[0].id
    assert.equal(await autotablero.revisar(), 0) // solo «bancos» tiene conversación; no hay pendientes nuevos, sí ficha
    let m = (await admin('GET', '/api/ventanas/mapa')).datos
    assert.equal(m.total, 2)
    assert.equal(m.sinFicha, 1)
    assert.deepEqual(m.areas.map((a) => a.area), ['Bancos', ''])
    const t = m.areas[0].ventanas[0]
    assert.equal(t.sesion, 'bancos')
    assert.equal(t.proyecto, 'Compra de equipos para tiendas')
    assert.equal(t.estado, 'trabajando') // su conversación se movió hace nada
    assert.equal(t.repo.rama, 'main')
    assert.equal(t.repo.totalCambios, 1)
    assert.equal(t.repo.commits[0].mensaje, 'Compra armada a 53')
    assert.equal(t.repo.remoto, 'https://github.com/org/compras.git')
    assert.equal(m.areas[1].ventanas[0].repo, null, 'infra no es repositorio')
    assert.equal(t.gastoHoy, 0)
    assert.equal(m.decisiones.length, 1)
    assert.equal(m.decisiones[0].quien, 'David')
    assert.equal(m.decisiones[0].opciones[0].texto, 'Completar a 66 equipos')

    // Ana no tiene ventanas (no es admin, 1.41); Julio es un admin con reglas: solo «bancos».
    assert.equal((await deAna('GET', '/api/ventanas/mapa')).status, 403)
    db.prepare('INSERT INTO ventanas_accesos (usuario_id, agente_id, sesion, permitido) VALUES (?, ?, ?, 1)').run(julio, id, 'bancos')
    assert.equal((await deJulio('GET', '/api/ventanas/mapa')).status, 403, 'un acceso de antes no cuenta sin ser admin')
    db.prepare("UPDATE usuarios SET rol = 'admin' WHERE id = ?").run(julio)
    m = (await deJulio('GET', '/api/ventanas/mapa')).datos
    assert.equal(m.total, 1)
    assert.equal(m.areas[0].ventanas[0].gastoHoy, 0)

    // Julio contesta la decisión: se escribe en la ventana con Enter y sale de la lista.
    assert.equal((await deJulio('POST', `/api/ventanas/${id}/3/decision`, { pregunta: 'x', letra: 'a', texto: 'Sí' })).status, 403)
    const r = await deJulio('POST', `/api/ventanas/${id}/2/decision`, { pregunta: '¿Completo la compra a 66 equipos?', letra: 'a', texto: 'Completar a 66 equipos' })
    assert.equal(r.status, 200)
    for (let i = 0; i < 50 && teclas.length < 2; i++) await new Promise((r) => setTimeout(r, 30))
    assert.deepEqual(teclas[0].slice(-1), ['a) Completar a 66 equipos'])
    assert.deepEqual(teclas[1].slice(-1), ['Enter'])
    assert.equal((await deJulio('GET', '/api/ventanas/mapa')).datos.decisiones.length, 0)
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM bitacora WHERE accion = 'decision_contestada' AND usuario_id = ?").get(julio).n, 1)

    // Preguntarle a todas: el obrero recibe solo las ventanas que Julio puede ver.
    const p = await deJulio('POST', '/api/ventanas/mapa/preguntar', { pregunta: '¿Quién ve la compra de equipos?' })
    assert.equal(p.datos.texto, 'La compra de equipos la ve «bancos».')
    assert.match(preguntas[0], /«bancos»; área: Bancos; proyecto: Compra de equipos para tiendas/)
    assert.match(preguntas[0], /rama main, 1 archivos sin commit/)
    assert.doesNotMatch(preguntas[0], /«infra»/)
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM consumo WHERE papel = 'mapa' AND usuario_id = ?").get(julio).n, 1)
    assert.equal((await deJulio('POST', '/api/ventanas/mapa/preguntar', { pregunta: ' ' })).status, 400)
  } finally {
    sigue = false
    await vueltas
    await new Promise((r) => servidor.close(r))
  }
})
