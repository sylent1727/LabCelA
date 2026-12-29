// v1.15: el servidor se actualiza solo. Prueba el script real del VPS (despliegue/actualizar.sh) con un repo Git local
// como «GitHub», un systemctl falso y un servidor falso. No toca systemd ni internet.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import net from 'node:net'
import path from 'node:path'
import { spawnSync, execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BASH = process.platform === 'win32' ? ['C:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/usr/bin/bash.exe'].find((b) => fs.existsSync(b)) : '/bin/bash'
const barras = (p) => p.replace(/\\/g, '/')

const puertoLibre = () =>
  new Promise((ok) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => ok(port))
    })
  })

// Servidor falso: contesta la versión de su package.json (o «rota» si la versión viene marcada para fallar) y si está ocupado.
const SERVIDOR_FALSO = `
const fs = require('fs'), http = require('http')
const p = JSON.parse(fs.readFileSync('package.json', 'utf8'))
const conf = JSON.parse(fs.readFileSync('config.json', 'utf8'))
fs.writeFileSync('.pid', String(process.pid))
http.createServer((req, res) => {
  if (req.url === '/api/version') return res.end(JSON.stringify({ version: p.romper ? 'rota' : p.version }))
  if (req.url === '/api/servidor/ocupado?llamadas=siguen') return res.end(JSON.stringify({ ocupado: Number(fs.readFileSync(process.env.OCUPADO_ARCHIVO, 'utf8')) }))
  res.statusCode = 404; res.end()
}).listen(conf.puerto, '127.0.0.1')
`
// systemctl falso: start/stop/restart del servidor falso (el proceso escribe su pid en .pid).
const SYSTEMCTL_FALSO = `#!/usr/bin/env bash
cd "$LABCEL_DIR" || exit 1
echo "$*" >> ../systemctl.log
case "$2" in *.timer) exit 0 ;; esac
parar() { node -e "try { process.kill(Number(require('fs').readFileSync('.pid', 'utf8'))) } catch {}"; rm -f .pid; sleep 0.3; }
case "$1" in
  stop) parar ;;
  start|restart) parar; node "$SERVIDOR_FALSO" > /dev/null 2>&1 < /dev/null & ;;
esac
`

test('VPS: se actualiza sola a la última versión, espera si está ocupada y regresa si la nueva no arranca', { skip: !BASH && 'sin bash' }, async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-act-'))
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=prueba@labcel.test', '-c', 'user.name=Prueba', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'pipe' }).toString().trim()

  // «GitHub»: versiones 1.0.0, 1.1.0 y 1.2.0 (esta última no arranca).
  const origen = path.join(base, 'origen')
  fs.mkdirSync(origen)
  git(origen, 'init', '-q')
  for (const [version, extra] of [['1.0.0', {}], ['1.1.0', {}], ['1.2.0', { romper: true }]]) {
    fs.writeFileSync(path.join(origen, 'package.json'), JSON.stringify({ name: 'labcel-ia', version, ...extra }))
    fs.mkdirSync(path.join(origen, 'despliegue'), { recursive: true })
    fs.writeFileSync(path.join(origen, 'despliegue', 'labcel-ia-actualizar.timer'), 'cada 3 minutos\n')
    git(origen, 'add', '.')
    git(origen, 'commit', '-q', '-m', `v${version}`)
    git(origen, 'tag', `v${version}`)
  }
  // El VPS: instalado en la 1.0.0, con su config y su base.
  const dir = path.join(base, 'labcel-ia')
  git(base, 'clone', '-q', origen, dir)
  git(dir, '-c', 'advice.detachedHead=false', 'checkout', '-q', 'v1.0.0')
  const puerto = await puertoLibre()
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ puerto, datos: './datos' }))
  fs.mkdirSync(path.join(dir, 'datos'))
  fs.writeFileSync(path.join(dir, 'datos', 'mesa.db'), 'base de prueba')
  fs.writeFileSync(path.join(base, 'servidor-falso.cjs'), SERVIDOR_FALSO)
  fs.writeFileSync(path.join(base, 'systemctl.sh'), SYSTEMCTL_FALSO)
  const ocupado = path.join(base, 'ocupado.txt')
  // El temporizador instalado es el viejo (de madrugada): el script pone el nuevo solo.
  const unidades = path.join(base, 'systemd')
  fs.mkdirSync(unidades)
  fs.writeFileSync(path.join(unidades, 'labcel-ia-actualizar.timer'), 'de madrugada\n')

  const env = {
    ...process.env,
    LABCEL_DIR: barras(dir),
    LABCEL_USUARIO: os.userInfo().username,
    LABCEL_SYSTEMCTL: `bash ${barras(path.join(base, 'systemctl.sh'))}`,
    // «Instalar» deja la versión en node_modules y pregunta si la de antes sigue contestando mientras tanto.
    LABCEL_INSTALAR: `mkdir -p node_modules && cp package.json node_modules/de.json && curl -s http://127.0.0.1:${puerto}/api/version >> ../../mientras.txt`,
    LABCEL_ESPERA: '8',
    LABCEL_ESPERA_LIBRE: '2',
    SERVIDOR_FALSO: barras(path.join(base, 'servidor-falso.cjs')),
    OCUPADO_ARCHIVO: barras(ocupado),
    LABCEL_UNIDADES: barras(unidades),
  }
  const correr = (tag) => spawnSync(BASH, [barras(path.join(RAIZ, 'despliegue', 'actualizar.sh'))], { env: { ...env, LABCEL_ULTIMA_TAG: tag }, encoding: 'utf8', timeout: 90000 })
  const mientras = () => fs.readFileSync(path.join(base, 'mientras.txt'), 'utf8')
  const dependencias = () => JSON.parse(fs.readFileSync(path.join(dir, 'node_modules', 'de.json'), 'utf8')).version
  const version = () => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version
  const corriendo = async () => {
    for (let i = 0; i < 40; i++) {
      try {
        return (await (await fetch(`http://127.0.0.1:${puerto}/api/version`)).json()).version
      } catch {
        await new Promise((r) => setTimeout(r, 150))
      }
    }
    return null
  }
  const estado = () => JSON.parse(fs.readFileSync(path.join(dir, 'datos', 'actualizacion-servidor.json'), 'utf8'))

  try {
    fs.writeFileSync(ocupado, '0')
    spawnSync(BASH, ['-c', `${env.LABCEL_SYSTEMCTL} start`], { env, timeout: 15000 })
    assert.equal(await corriendo(), '1.0.0')

    // Alguien la está usando: no toca nada.
    fs.writeFileSync(ocupado, '2')
    let r = correr('v1.1.0')
    assert.equal(r.status, 0, r.stdout + r.stderr)
    assert.match(r.stdout, /2 pregunta\(s\) o aprobación\(es\) en curso/)
    assert.equal(fs.readFileSync(path.join(unidades, 'labcel-ia-actualizar.timer'), 'utf8').trim(), 'cada 3 minutos')
    assert.match(fs.readFileSync(path.join(base, 'systemctl.log'), 'utf8'), /daemon-reload\nrestart labcel-ia-actualizar\.timer/)
    assert.equal(version(), '1.0.0')
    assert.equal(await corriendo(), '1.0.0')

    // …pero ya la dejó preparada, con la 1.0.0 contestando.
    assert.equal(mientras(), '{"version":"1.0.0"}')
    assert.equal(fs.readFileSync(path.join(dir, '.nueva', 'lista'), 'utf8').trim(), 'v1.1.0')
    assert.equal(fs.existsSync(path.join(dir, 'node_modules')), false)

    // Libre: se actualiza, guarda una copia de la base y lo anota.
    fs.writeFileSync(ocupado, '0')
    r = correr('v1.1.0')
    assert.equal(r.status, 0, r.stdout + r.stderr)
    assert.match(r.stdout, /Listo: corre la 1\.1\.0/)
    assert.equal(mientras(), '{"version":"1.0.0"}', 'no la preparó dos veces')
    assert.equal(dependencias(), '1.1.0')
    assert.equal(fs.existsSync(path.join(dir, '.nueva')), false)
    assert.equal(version(), '1.1.0')
    assert.equal(await corriendo(), '1.1.0')
    assert.equal(fs.readFileSync(path.join(dir, 'datos', 'antes-de-actualizar', '1.0.0-mesa.db'), 'utf8'), 'base de prueba')
    assert.deepEqual([estado().resultado, estado().de, estado().a], ['actualizada', '1.0.0', '1.1.0'])

    // Ya está al día: no hace nada (y no llena el registro cada 3 minutos).
    r = correr('v1.1.0')
    assert.equal(r.status, 0, r.stdout + r.stderr)
    assert.equal(r.stdout, '')
    assert.equal(version(), '1.1.0')

    // La 1.2.0 no arranca: regresa sola a la 1.1.0 y lo anota.
    r = correr('v1.2.0')
    assert.equal(r.status, 1, r.stdout + r.stderr)
    assert.match(r.stdout, /Regresando a 1\.1\.0/)
    assert.equal(version(), '1.1.0')
    assert.equal(await corriendo(), '1.1.0')
    assert.equal(estado().resultado, 'falló')
    assert.match(estado().detalle, /no respondió .* Se regresó a la 1\.1\.0/)
    assert.equal(dependencias(), '1.1.0', 'con las dependencias de antes')
    // Y no la vuelve a intentar cada 3 minutos (cada intento apagaría el servicio).
    r = correr('v1.2.0')
    assert.equal(r.status, 0, r.stdout + r.stderr)
    assert.equal(r.stdout, '')

    // Una «versión» rara no hace nada.
    r = correr('v1.3.0; rm -rf /')
    assert.equal(r.status, 0)
    assert.match(r.stdout, /No pude saber la última versión/)
  } finally {
    spawnSync(BASH, ['-c', `${env.LABCEL_SYSTEMCTL} stop`], { env, timeout: 15000 })
  }
})

test('servidor: dice si está ocupado solo a la misma computadora (no detrás del proxy) y Modo dev ve la última actualización', async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-ocupado-'))
  fs.writeFileSync(path.join(datos, 'actualizacion-servidor.json'), JSON.stringify({ cuando: '2026-12-09T09:20:00.000Z', resultado: 'actualizada', de: '1.14.0', a: '1.15.0', detalle: '' }))
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '', solo_consulta: false }
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'luz', nombre: 'Luz', clave: 'clave-luz-123' })
  crearUsuario(db, { usuario: 'dev1', nombre: 'Dev', clave: 'clave-dev-123', rol: 'dev' })
  let emitidas = 0
  const obrero = proveedorFalso('obrero', (p) => {
    if (p.system.startsWith('Clasifica')) return { texto: '{"ruta":"herramientas","grupos":["archivos"],"skills":[]}' }
    if (!emitidas++) return { llamadas: [{ id: 'w1', nombre: 'archivo_escribir', args: { ruta: 'nota.txt', contenido: 'hola' } }] }
    return { texto: 'Listo.' }
  })
  const actualizaciones = { olvidar() {}, ultimo: async () => ({ version: '1.15.0', publicada: '2026-12-08T17:20:00.000Z', archivos: [] }) }
  const { servidor } = armar(config, { db, cabeza: proveedorFalso('cabeza', () => ({})), obrero, navegador: {}, actualizaciones })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (usuario, clave) =>
    (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario, clave }) })).headers.get('set-cookie').split(';')[0]
  const pedir = (metodo, ruta, cuerpo, cookie, extra = {}) =>
    fetch(url + ruta, { method: metodo, headers: { 'content-type': 'application/json', 'x-mesa': '1', ...(cookie ? { cookie } : {}), ...extra }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) })
  try {
    assert.deepEqual(await (await pedir('GET', '/api/servidor/ocupado')).json(), { ocupado: 0, preguntas: 0, aprobaciones: 0, descargas: 0, llamadas: 0 })
    // Lo que llega por Caddy/nginx (con X-Forwarded-For) no cuenta como «la misma computadora».
    assert.equal((await pedir('GET', '/api/servidor/ocupado', undefined, null, { 'x-forwarded-for': '203.0.113.9' })).status, 403)

    // Mientras alguien pregunta y espera una aprobación, está ocupado.
    const luz = await entrar('luz', 'clave-luz-123')
    const dev = await entrar('dev1', 'clave-dev-123')
    const conv = await (await pedir('POST', '/api/conversaciones', {}, luz)).json()
    const pregunta = pedir('POST', `/api/conversaciones/${conv.id}/preguntar`, { texto: 'guarda nota' }, luz)
    let o = { ocupado: 0 }
    for (let i = 0; i < 100 && o.aprobaciones !== 1; i++) {
      o = await (await pedir('GET', '/api/servidor/ocupado')).json()
      if (o.aprobaciones !== 1) await new Promise((r) => setTimeout(r, 10))
    }
    assert.deepEqual(o, { ocupado: 2, preguntas: 1, aprobaciones: 1, descargas: 0, llamadas: 0 })
    const [pendiente] = await (await pedir('GET', '/api/aprobaciones', undefined, dev)).json()
    await pedir('POST', `/api/aprobaciones/${pendiente.id}`, { si: true }, dev)
    await (await pregunta).text()
    assert.deepEqual(await (await pedir('GET', '/api/servidor/ocupado')).json(), { ocupado: 0, preguntas: 0, aprobaciones: 0, descargas: 0, llamadas: 0 })

    const act = await (await pedir('GET', '/api/dev/actualizaciones', undefined, dev)).json()
    assert.deepEqual(act.servidor, { cuando: '2026-12-09T09:20:00.000Z', resultado: 'actualizada', de: '1.14.0', a: '1.15.0', detalle: '' })
  } finally {
    servidor.closeAllConnections()
    servidor.close()
  }
})

test('terminal: conecta el Claude Code de la misma máquina (VPS) sin la app y sin mostrar la llave', async () => {
  const { conexionDeToken } = await import('../src/conexiones.js')
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-cc-'))
  const casa = path.join(base, 'casa')
  fs.mkdirSync(path.join(casa, '.claude'), { recursive: true })
  // Un ajuste propio de la persona que no se debe perder.
  fs.writeFileSync(path.join(casa, '.claude', 'settings.json'), JSON.stringify({ model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mio' }] }] } }))
  fs.writeFileSync(path.join(base, 'config.json'), JSON.stringify({ puerto: 8799, datos: './datos' }))
  const cli = (...args) => spawnSync(process.execPath, [path.join(RAIZ, 'src', 'cli.js'), ...args], { env: { ...process.env, LABCEL_CONFIG: path.join(base, 'config.json') }, encoding: 'utf8' })
  cli('dev', 'brayan', 'Brayan')
  cli('usuario', 'luz', 'Luz')

  let r = cli('claude-code', '--cuenta', 'agentes', '--carpeta', casa, '--usuario', 'luz', '--paquete', 'Agentes VPS')
  assert.equal(r.status, 1)
  assert.match(r.stderr, /admin o dev/)

  r = cli('claude-code', '--cuenta', 'agentes', '--carpeta', casa, '--usuario', 'brayan', '--paquete', 'Agentes VPS')
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /sube cada sesión al paquete «Agentes VPS»/)
  assert.doesNotMatch(r.stdout + r.stderr, /cc_/)
  const script = fs.readFileSync(path.join(casa, '.labcel', 'subir-sesion-claude.sh'), 'utf8')
  assert.match(script, /^SERVIDOR='http:\/\/127\.0\.0\.1:8799'$/m)
  const token = /^TOKEN='(cc_[\w-]+)'$/m.exec(script)[1]
  const ajustes = JSON.parse(fs.readFileSync(path.join(casa, '.claude', 'settings.json'), 'utf8'))
  assert.equal(ajustes.model, 'opus')
  assert.equal(ajustes.hooks.Stop.length, 2)
  assert.match(ajustes.hooks.SessionEnd[0].hooks[0].command, /subir-sesion-claude\.sh/)

  const db = abrirBase(path.join(base, 'datos', 'mesa.db'))
  assert.equal(conexionDeToken(db, token, 'code').usuario.usuario, 'brayan')
  db.close()

  // Correrlo otra vez cambia la llave; --quitar la desconecta y deja lo demás.
  r = cli('claude-code', '--cuenta', 'agentes', '--carpeta', casa, '--quitar')
  assert.equal(r.status, 0, r.stderr)
  assert.equal(fs.existsSync(path.join(casa, '.labcel', 'subir-sesion-claude.sh')), false)
  const despues = JSON.parse(fs.readFileSync(path.join(casa, '.claude', 'settings.json'), 'utf8'))
  assert.deepEqual(despues, { model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mio' }] }] } })
  const db2 = abrirBase(path.join(base, 'datos', 'mesa.db'))
  assert.equal(conexionDeToken(db2, token, 'code'), null)
  db2.close()
})

test('actualizar.sh: ninguna variable pegada a una letra con acento o «…» (el bash viejo de Mac la lee como parte del nombre)', () => {
  const texto = fs.readFileSync(path.join(RAIZ, 'despliegue', 'actualizar.sh'), 'utf8')
  const malas = texto.split('\n').filter((l) => /\$[A-Za-z_]\w*[^\x00-\x7f]/.test(l))
  assert.deepEqual(malas, [])
})
