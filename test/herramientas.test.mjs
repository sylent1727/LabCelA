import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { HERRAMIENTAS, esRutaDeCodigo } from '../src/herramientas.js'

test('pc_comando clasifica como peligroso cualquier salto de línea', async () => {
  const comando = HERRAMIENTAS.find((h) => h.nombre === 'pc_comando')

  for (const entrada of ['\nls', '\rls', '\u2028ls', '\u2029ls', 'ls\ntouch x', 'ls\r\ntouch x', 'cat a\u2028rm b', 'cat a\u2029rm b', 'ls\0touch x']) {
    assert.match(await comando.peligro({ comando: entrada }), /^Ejecutar en tu PC:/, JSON.stringify(entrada))
  }
})

test('pc_comando mantiene seguros los comandos de consulta', async () => {
  const comando = HERRAMIENTAS.find((h) => h.nombre === 'pc_comando')

  for (const entrada of ['ls -la', '  whoami', '\tdir']) {
    assert.equal(await comando.peligro({ comando: entrada }), null, entrada)
  }
})

test('pc_comando pide aprobación ante sintaxis ejecutable o caracteres fuera de la lista blanca', async () => {
  const comando = HERRAMIENTAS.find((h) => h.nombre === 'pc_comando')

  for (const entrada of ['Get-ChildItem (Start-Process notepad)', 'Get-ChildItem $(Start-Process notepad)', 'Get-ChildItem; Start-Process notepad', 'Get-ChildItem `$(x)', 'Get-ChildItem *.txt', 'Get-ChildItem "archivo.txt"']) {
    assert.match(await comando.peligro({ comando: entrada }), /^Ejecutar en tu PC:/, entrada)
  }
})

test('los nombres de acciones de mensajería piden aprobación al hacer clic', async () => {
  const clic = HERRAMIENTAS.find((h) => h.nombre === 'navegador_clic')
  for (const nombre of ['Mandar mensaje', 'Enviar mensaje', 'Send message', 'Message']) {
    assert.match(await clic.peligro({ ref: 'e1' }, { navegador: { nombreDe: async () => nombre } }), /Clic en/)
  }
})

test('esRutaDeCodigo resuelve rutas relativas, symlinks y remotos GitHub', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'herramientas-'))
  const repo = path.join(base, 'repo')
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true })
  fs.writeFileSync(path.join(repo, '.git', 'config'), '[remote "origin"]\n\turl = git@github.com:equipo/proyecto.git\n')
  fs.mkdirSync(path.join(base, 'espacio'))
  // Ruta relativa desde dentro de la carpeta temporal: en GitHub (Windows) el repo está en D: y la temporal en C:,
  // y entre unidades distintas no existe ruta relativa.
  const antes = process.cwd()
  process.chdir(path.join(base, 'espacio'))
  try {
    const relativa = path.join('..', 'repo', 'archivo.txt')
    assert.equal(path.isAbsolute(relativa), false)
    assert.equal(esRutaDeCodigo(relativa, { raizHarness: path.join(base, 'harness') }), true)
  } finally {
    process.chdir(antes)
  }
  fs.symlinkSync(repo, path.join(base, 'espacio', 'enlace'))
  assert.equal(esRutaDeCodigo(path.join(base, 'espacio', 'enlace', 'archivo.txt'), { raizHarness: path.join(base, 'harness') }), true)
  assert.equal(esRutaDeCodigo(path.join(base, 'espacio', 'archivo.txt'), { raizHarness: path.join(base, 'harness') }), false)
})

test('esRutaDeCodigo sigue worktrees y configuraciones include e includeIf', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'herramientas-git-'))
  const repo = path.join(base, 'repo')
  const comun = path.join(base, 'comun')
  const gitdir = path.join(base, 'worktrees', 'uno')
  fs.mkdirSync(repo, { recursive: true })
  fs.mkdirSync(path.join(comun, 'config.d'), { recursive: true })
  fs.mkdirSync(gitdir, { recursive: true })
  fs.writeFileSync(path.join(repo, '.git'), `gitdir: ${path.relative(repo, gitdir)}\n`)
  fs.writeFileSync(path.join(gitdir, 'commondir'), path.relative(gitdir, comun))
  fs.writeFileSync(path.join(comun, 'config'), '[include]\n\tpath = config.d/remotos\n')
  fs.writeFileSync(path.join(comun, 'config.d', 'remotos'), '[remote "origin"]\n\turl = git@github.com:equipo/worktree.git\n')
  assert.equal(esRutaDeCodigo(path.join(repo, 'nuevo.txt'), { raizHarness: path.join(base, 'harness') }), true)

  const repoIf = path.join(base, 'repo-if')
  fs.mkdirSync(path.join(repoIf, '.git'), { recursive: true })
  fs.writeFileSync(path.join(repoIf, '.git', 'config'), `[includeIf "gitdir:${repoIf}/**"]\n\tpath = ../../remoto-if\n`)
  fs.writeFileSync(path.join(base, 'remoto-if'), '[remote "origin"]\n\turl = https://github.com/equipo/include-if.git\n')
  assert.equal(esRutaDeCodigo(path.join(repoIf, 'archivo.txt'), { raizHarness: path.join(base, 'harness') }), true)
})

test('un repo se reconoce aunque su carpeta diga «key», «token» o «llave»; un include a secretos sigue sin leerse', () => {
  const pc = createRequire(import.meta.url)('../agente-pc/agente-pc.js')
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'herramientas-monkey-token-llaves-'))
  const armar = (nombre, include) => {
    const repo = path.join(base, nombre)
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true })
    fs.writeFileSync(path.join(repo, '.git', 'config'), `[include]\n\tpath = ${include}\n`)
    return path.join(repo, 'archivo.txt')
  }
  const github = '[remote "origin"]\n\turl = https://github.com/equipo/x.git\n'
  fs.writeFileSync(path.join(base, 'remotos'), github)
  fs.mkdirSync(path.join(base, '.ssh'))
  fs.writeFileSync(path.join(base, '.ssh', 'config'), github)
  const normal = armar('normal', '../../remotos')
  const secreto = armar('secreto', '../../.ssh/config')
  const ctx = { raizHarness: path.join(base, 'harness') }
  for (const revisar of [(r) => esRutaDeCodigo(r, ctx), pc.esRutaDeCodigo]) {
    assert.equal(revisar(normal), true)
    assert.equal(revisar(secreto), false)
  }
})

test('agente de PC bloquea una copia del harness LabCelA sin remoto', () => {
  const require = createRequire(import.meta.url)
  const { esRutaDeCodigo } = require('../agente-pc/agente-pc.js')
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'agente-labcel-'))
  fs.mkdirSync(path.join(base, 'copia'), { recursive: true })
  fs.writeFileSync(path.join(base, 'copia', 'package.json'), JSON.stringify({ name: 'labcel-ia' }))
  assert.equal(esRutaDeCodigo(path.join(base, 'copia', 'src', 'archivo.js')), true)

  const repo = path.join(base, 'worktree')
  const comun = path.join(base, 'comun')
  const gitdir = path.join(base, 'git', 'worktree')
  fs.mkdirSync(repo, { recursive: true })
  fs.mkdirSync(gitdir, { recursive: true })
  fs.mkdirSync(comun, { recursive: true })
  fs.writeFileSync(path.join(repo, '.git'), `gitdir: ${path.relative(repo, gitdir)}\n`)
  fs.writeFileSync(path.join(gitdir, 'commondir'), path.relative(gitdir, comun))
  fs.writeFileSync(path.join(comun, 'config'), '[include]\n\tpath = ../remoto-pc\n')
  fs.writeFileSync(path.join(base, 'remoto-pc'), '[remote "origin"]\n\turl = https://github.com/equipo/pc.git\n')
  assert.equal(esRutaDeCodigo(path.join(repo, 'src', 'archivo.js')), true)
})

test('pc_escribir consulta el puente en modo de solo lectura y, si no responde, lo trata como código', async () => {
  const escribir = HERRAMIENTAS.find((h) => h.nombre === 'pc_escribir')
  const acciones = []
  const ctx = { usuario: { id: 7 }, puente: { enviar: async (id, orden) => (acciones.push({ id, orden }), { salida: 'true' }) } }
  assert.equal(await escribir.construye({ ruta: '/tmp/proyecto/nota.txt' }, ctx), true)
  assert.deepEqual(acciones, [{ id: 7, orden: { tipo: 'comprobar_codigo', ruta: '/tmp/proyecto/nota.txt' } }])
  ctx.puente.enviar = async () => { throw new Error('puente desconectado') }
  assert.equal(await escribir.construye({ ruta: '/tmp/nota.txt' }, ctx), true)
})
