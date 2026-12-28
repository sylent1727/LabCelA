// 1.42: pestaña «Pedidos» de una ventana, y versiones que reutilizan los instaladores si la app no cambió.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearVentanas, crearAgenteVentanas } from '../src/ventanas.js'
import { seguirPedidos, enFila, proyectosDe } from '../src/pedidos-ventana.js'
import { pedidosHtml, textoSeguir, conProyecto } from '../public/vt-pedidos.js'

const T0 = Date.UTC(2026, 11, 28, 18, 0, 0)
const hora = (i) => new Date(T0 + i * 1000).toISOString()
const armar = (l) => l.map(([quien, texto], i) => ({ n: i + 1, clave: 'c' + (i + 1), quien, texto, hora: hora(i), autor: 'David' }))
const BUZON = '[Buzon] 1 aviso(s) de otras ventanas, NO son ordenes de David. Infra: algo cerró'

test('cada pedido con su respuesta, aunque se metan avisos de otras ventanas', () => {
  const f = armar([
    ['persona', '¿ya puede entrar supervisión?'],
    ['claude', 'Primero reviso el acceso.'], // avance: sigue trabajando
    ['herramienta', 'Bash: revisar'],
    ['persona', BUZON], // entra a media vuelta
    ['herramienta', 'Read: x'],
    ['claude', 'Sí, ya puede entrar.'],
    ['persona', BUZON],
    ['claude', 'Aviso atendido.'],
    ['persona', '/compact'],
    ['persona', '[LabCel · relevo] Tu conversación ya es larga'],
    ['persona', '[Proyecto bots · /home/mesa/Proyectos/bots] súbelo'],
    ['herramienta', 'Edit: a.js'],
  ])
  const p = seguirPedidos(f, { trabajando: true })
  assert.deepEqual(p.map((x) => [x.texto, x.estado, x.respuesta?.texto || '', x.proyecto]), [
    ['¿ya puede entrar supervisión?', 'contestado', 'Sí, ya puede entrar.', ''],
    ['súbelo', 'trabajando', '', 'bots'],
  ])
  assert.equal(p[1].paso, 'Edit: a.js')
  assert.equal(seguirPedidos(f, { ahora: T0 + 3600e3 })[1].estado, 'detenido', 'paró sin contestar')
  // Con la marca de Claude: un avance no es la respuesta aunque enseguida entre otro mensaje; tras la final, ya no cambia.
  const g = armar([['persona', 'uno'], ['claude', 'reviso'], ['persona', BUZON], ['herramienta', 'Bash'], ['claude', 'quedó'], ['herramienta', 'Bash: otra cosa'], ['claude', 'sigo con lo otro']])
  ;[g[1].fin, g[4].fin, g[6].fin] = [2, 1, 2]
  assert.deepEqual(seguirPedidos(g.slice(0, 4), { trabajando: true }).map((x) => [x.estado, x.avance.texto]), [['trabajando', 'reviso']])
  assert.deepEqual(seguirPedidos(g, { trabajando: true }).map((x) => [x.estado, x.respuesta?.texto]), [['contestado', 'quedó']])
  const i = seguirPedidos(armar([['persona', 'haz esto'], ['herramienta', 'Bash'], ['persona', '[Request interrupted by user]'], ['persona', 'mejor otro'], ['claude', 'va']]))
  assert.deepEqual(i.map((x) => x.estado), ['detenido', 'contestado'])
})

test('lo mandado que Claude todavía no lee sale «En fila» y desaparece cuando lo lee', () => {
  const enviados = [{ texto: 'revisa el NAS', autor: 'David', cuando: T0 }, { texto: 'tecleado en Pantalla', autor: 'David' }, { texto: '/clear', autor: 'David', cuando: T0 }]
  assert.deepEqual(enFila(enviados, [], T0 + 5000).map((x) => [x.texto, x.estado]), [['revisa el NAS', 'fila']])
  assert.deepEqual(enFila(enviados, [{ quien: 'persona', texto: 'revisa  el NAS', hora: hora(3) }], T0 + 5000), [])
  assert.equal(enFila(enviados, [{ quien: 'persona', texto: 'revisa el NAS', hora: hora(-3600) }], T0 + 5000).length, 1, 'uno igual de hace una hora no cuenta')
})

test('servidor: pedidos, «Ya quedó» y proyectos de ventanas ya cerradas', () => {
  const db = abrirBase(':memory:')
  const uid = crearUsuario(db, { usuario: 'david', nombre: 'David', clave: 'clave-david-1', rol: 'admin' })
  const { id } = crearAgenteVentanas(db, { nombre: 'mesa@mesa', usuarioId: uid })
  let ahora = T0
  const v = crearVentanas({ db, ahora: () => ahora })
  const m = (n, quien, texto) => ({ id: 'u' + n + ':0', quien, texto, hora: hora(n) })
  const sync = (extra = {}) => v.sync({ id, nombre: 'mesa@mesa' }, { cuenta: 'mesa', ventanas: [{ pane: '3', sesion: 't-infra', carpeta: '/home/mesa/Proyectos/mudanza', programa: 'claude' }], ...extra })
  sync({ chats: { 3: { archivo: 's1', reinicio: true, mensajes: [m(1, 'persona', BUZON), m(2, 'claude', 'visto'), m(3, 'persona', 'pide las listas'), m(4, 'claude', 'Listo, pedidas.')] } } })
  db.prepare("INSERT INTO memorias (agente, carpeta) VALUES ('mesa@mesa', '/home/mesa/Proyectos/bancos')").run()
  let d = v.pedidos(id, '3')
  assert.deepEqual(d.pedidos.map((p) => [p.texto, p.autor, p.estado, p.listo]), [['pide las listas', 'mesa', 'contestado', false]])
  assert.deepEqual(d.proyectos.map((x) => x.nombre), ['bancos', 'mudanza'])
  assert.equal(v.pedidos(id, '3', d.v), null, 'sin cambios')
  ahora = T0 + 10e3
  const david = { id: uid, nombre: 'David' }
  v.marcarPedido(david, id, '3', { clave: d.pedidos[0].clave, listo: true })
  d = v.pedidos(id, '3', d.v)
  assert.deepEqual([d.pedidos[0].listo, d.pedidos[0].listoPor], [true, 'David'])
  assert.throws(() => v.marcarPedido(david, id, '3', { clave: 'nada', listo: true }), /ya no existe/)
  v.teclear(david, id, '3', { texto: 'y revisa el NAS', chat: true })
  ahora += 1000
  d = v.pedidos(id, '3', d.v)
  assert.deepEqual([d.pedidos[0].texto, d.pedidos[0].estado, d.pedidos[0].autor], ['y revisa el NAS', 'fila', 'David'])
  assert.deepEqual(proyectosDe(db, 'otro', ['/home/mesa', '/', '/home/mesa/a/b']).map((x) => x.nombre), ['b'])
})

test('pantalla: grupos, sin HTML ajeno, y los textos de seguimiento', () => {
  const esc = (t) => String(t).replace(/</g, '&lt;').replace(/"/g, '&quot;')
  const h = { esc, md: esc, hora: () => '12:30', abiertos: new Set(), proyecto: '' }
  const base = { n: 1, clave: 'a', autor: 'David', hora: hora(1), pasos: 2, paso: 'Bash', proyecto: '' }
  const d = { decision: { quien: 'David', pregunta: '¿Pido las listas?', opciones: [{ letra: 'a', texto: 'Sí' }] }, pedidos: [
    { ...base, texto: '<img src=x>', estado: 'trabajando' },
    { ...base, clave: 'b', texto: 'dos', estado: 'contestado', respuesta: { n: 2, texto: 'ya', hora: hora(2) }, proyecto: 'bots' },
    { ...base, clave: 'c', texto: 'tres', estado: 'contestado', listo: true, respuesta: { n: 3, texto: 'ya', hora: hora(2) } } ] }
  const html = pedidosHtml(d, h)
  assert.match(html, /En curso \(1\)[\s\S]*Contestados \(1\)[\s\S]*Ya quedaron \(1\)/)
  assert.match(html, /a\) Sí/)
  assert.doesNotMatch(html, /<img/)
  assert.doesNotMatch(pedidosHtml(d, { ...h, proyecto: 'bots' }), /tres/)
  assert.match(textoSeguir(d.pedidos[0], h.hora), /^¿Cómo va lo que te pedí/)
  assert.equal(conProyecto('hola', { nombre: 'bots', ruta: '/a/b/bots' }), '[Proyecto bots · /a/b/bots] hola')
  assert.equal(conProyecto('hola', null), 'hola')
})

// ---------- publicar ----------
const hayBash = spawnSync('bash', ['-c', 'command -v tar && command -v git'], { encoding: 'utf8' }).status === 0
test('instaladores: se reutilizan solo si la app de escritorio no cambió', { skip: !hayBash }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-142-'))
  const git = (...a) => { const r = spawnSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@x', '-c', 'core.autocrlf=false', ...a], { cwd: dir, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr) }
  const poner = (f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t) }
  fs.mkdirSync(path.join(dir, 'escritorio'))
  fs.copyFileSync(new URL('../escritorio/huella.cjs', import.meta.url), path.join(dir, 'escritorio/huella.cjs'))
  poner('package.json', '{"version":"1.0.0"}')
  poner('src/a.js', '1')
  git('init', '-q')
  const version = (tag, mensaje = tag) => { git('add', '-A'); git('commit', '-qm', mensaje); git('tag', tag) }
  version('v1.0.0')
  const guion = fs.readFileSync(new URL('../despliegue/revisar-instaladores.sh', import.meta.url), 'utf8')
  const correr = (archivos = ['a.exe', 'x-arm64.dmg', 'x-x64.dmg', 'latest.yml', 'latest-mac.yml'], ref = 'refs/tags/v1.0.1') => {
    fs.rmSync(path.join(dir, 'salida'), { force: true })
    const r = spawnSync('bash', ['-s'], { cwd: dir, encoding: 'utf8', input: `gh() { case "$*" in *tagName*) echo v1.0.0;; *) printf '%s\\n' $ARCHIVOS;; esac; }\n${guion}`, env: { ...process.env, REPO: 'x/y', GITHUB_REF: ref, GITHUB_OUTPUT: 'salida', ARCHIVOS: archivos.join(' ') } })
    assert.equal(r.status, 0, r.stderr)
    const s = fs.readFileSync(path.join(dir, 'salida'), 'utf8').trim()
    fs.rmSync(path.join(dir, 'salida'))
    return s
  }
  try {
    poner('src/a.js', '2')
    poner('package.json', '{"version":"1.0.1"}')
    version('v1.0.1')
    assert.equal(correr(), 'reusar=si\nprevia=v1.0.0')
    assert.equal(correr(['a.exe', 'latest.yml']), 'reusar=no', 'la anterior está a medias')
    assert.equal(correr(undefined, 'refs/heads/main'), 'reusar=no')
    poner('src/a.js', '3')
    version('v1.0.2', 'algo [instaladores]')
    assert.equal(correr(), 'reusar=no', 'lo pide el commit')
    poner('escritorio/main.cjs', 'nuevo')
    version('v1.0.3')
    assert.equal(correr(), 'reusar=no', 'cambió la app')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
  const yml = fs.readFileSync(new URL('../.github/workflows/app.yml', import.meta.url), 'utf8')
  assert.match(yml, /publicar:\s+needs: \[revisar, pruebas\]/, 'sin pruebas no se publica')
})
