// 1.32.26: (1) actualizaciones sin hacer nada, (2) «Reparar» los permisos que macOS olvida al actualizar,
// (3) el Chat normal consulta cualquier ventana a la que la persona tiene acceso (sin darla de alta como asistente).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { asistentesDe, asistentePara, listarAsistentes, ventanasConsultables, asistenteDeVentana, asistenteOVentana } from '../src/asistentes.js'
import { crearSolicitud, pendientesDeAgente } from '../src/solicitudes.js'

const requerir = createRequire(import.meta.url)
const solo = requerir('../escritorio/actualizar-solo.cjs')
const pm = requerir('../escritorio/permisos-mac.cjs')
const { escribirScript } = requerir('../escritorio/mac-actualizar.cjs')
const leer = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')

// ---------- 1) actualizaciones ----------
test('cuándo se instala sola: sin preguntar, con la computadora quieta y la IA sin usar la PC', () => {
  assert.equal(solo.CADA_BUSCAR_MS, 15 * 60e3)
  assert.equal(solo.instalaSola({ manual: false, local: false }), true)
  assert.equal(solo.instalaSola({ manual: true, local: false }), false, 'del menú: pregunta')
  assert.equal(solo.instalaSola({ manual: false, local: true }), false, 'el servidor: de madrugada')
  assert.equal(solo.instalaSola({ manual: false, local: false, puedeSola: false }), false, 'Mac sin permiso de cambiar la app')
  const ahora = 10_000_000
  const lista = { version: '9.9.9' }
  assert.equal(solo.tocaInstalar({ lista, local: false, inactivoS: 400, ahora, ultimaPc: 0 }), true)
  assert.equal(solo.tocaInstalar({ lista, local: false, inactivoS: 30, ahora, ultimaPc: 0 }), false, 'la persona la está usando')
  assert.equal(solo.tocaInstalar({ lista, local: false, inactivoS: 400, ahora, ultimaPc: ahora - 60e3 }), false, 'la IA usó la PC hace poco')
  assert.equal(solo.tocaInstalar({ lista: null, local: false, inactivoS: 400, ahora, ultimaPc: 0 }), false)
  assert.equal(solo.tocaInstalar({ lista, local: true, inactivoS: 400, ahora, ultimaPc: 0 }), false)
  assert.equal(solo.tocaBuscarAlVolver(ahora, ahora - 60e3), false)
  assert.equal(solo.tocaBuscarAlVolver(ahora, ahora - 6 * 60e3), true)
})

test('la app busca cada 15 min y al volver, instala sola y al salir; la página dice que se instala sola', () => {
  const main = leer('escritorio/main.cjs')
  assert.match(main, /setInterval\(\(\) => buscarActualizacion\(false\), actualizarSolo\.CADA_BUSCAR_MS\)/)
  assert.doesNotMatch(main, /6 \* 3600e3/)
  assert.match(main, /setInterval\(instalarSiNoSeUsa, 60e3\)/)
  assert.match(main, /ventana\.on\('focus', \(\) => \{\s*if \(actualizarSolo\.tocaBuscarAlVolver/)
  assert.match(main, /powerMonitor\.getSystemIdleTime\(\)/)
  assert.match(main, /alActividad: \(activo, texto\) => \{\s*ultimaActividadPc = Date\.now\(\)/)
  assert.match(main, /if \(listaParaInstalar\?\.alSalir\) \{/)
  assert.match(main, /if \(sola\) \{\s*listaParaInstalar = \{ version: i\.version, instalar \}/)
  assert.match(main, /if \(avisada === i\.version \|\| callar\) return/, 'si Windows ya la bloqueó, no se reintenta sola')
  assert.match(leer('public/app.js'), /p\.listo \? p\.detalle \|\| 'Te pregunto si la instalo\.'/)
})

const hayBash = spawnSync('bash', ['--version']).status === 0
test('Mac: al salir se cambia la app sin volver a abrirla', { skip: !hayBash }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-13226-')).replace(/\\/g, '/')
  const bin = `${dir}/bin`
  fs.mkdirSync(bin)
  const falso = (nombre, cuerpo) => fs.writeFileSync(`${bin}/${nombre}`, `#!/bin/bash\n${cuerpo}\n`, { mode: 0o755 })
  falso('hdiutil', 'if [ "$1" = attach ]; then cp -R "$7"/. "$6"/; fi; exit 0')
  falso('ditto', 'cp -R "$1" "$2"')
  falso('abrir', `echo "$1" >> "${dir}/abiertos.txt"`)
  const dmg = `${dir}/nueva.dmg`
  fs.mkdirSync(`${dmg}/LabCel IA.app/Contents`, { recursive: true })
  fs.writeFileSync(`${dmg}/LabCel IA.app/Contents/version`, 'nueva')
  const destino = `${dir}/Applications/LabCel IA.app`
  fs.mkdirSync(`${destino}/Contents`, { recursive: true })
  fs.writeFileSync(`${destino}/Contents/version`, 'vieja')
  const script = escribirScript(`${dir}/script`).replace(/\\/g, '/')
  const r = spawnSync('bash', [script, dmg, destino, '99999999', `${dir}/bitacora.log`, 'no'], {
    env: { ...process.env, HDIUTIL: `${bin}/hdiutil`, DITTO: `${bin}/ditto`, ABRIR: `${bin}/abrir`, TMPDIR: dir },
    encoding: 'utf8',
  })
  assert.equal(r.status, 0, fs.readFileSync(`${dir}/bitacora.log`, 'utf8'))
  assert.equal(fs.readFileSync(`${destino}/Contents/version`, 'utf8'), 'nueva')
  assert.ok(!fs.existsSync(`${dir}/abiertos.txt`), 'no se volvió a abrir')
})

// ---------- 2) permisos de la Mac ----------
function macFalsa({ ax = false, pantalla = 'denied' } = {}) {
  const log = []
  const d = {
    systemPreferences: {
      isTrustedAccessibilityClient: () => ax,
      getMediaAccessStatus: (m) => (m === 'screen' ? pantalla : 'granted'),
      askForMediaAccess: async () => true,
    },
    ejecutar: async (cmd, args) => log.push(`${cmd} ${args.join(' ')}`),
    leerCarpeta: async () => [],
    borrar: async () => {},
    abrir: async (u) => log.push(`abrir ${u.split('?')[1]}`),
    casa: '/Users/x',
    temporal: '/tmp',
    appId: 'mx.labcel.ia',
  }
  return { d, log }
}

test('«Reparar»: borra SOLO el permiso viejo de LabCel IA y lo vuelve a pedir', async () => {
  const { d, log } = macFalsa()
  assert.equal(await pm.pedir('accesibilidad', d), 'no')
  assert.equal(log[0], 'tccutil reset Accessibility mx.labcel.ia')
  assert.ok(log.includes('abrir Privacy_Accessibility'))
  await pm.pedir('pantalla', d)
  assert.ok(log.includes('tccutil reset ScreenCapture mx.labcel.ia'))
  // Si ya está dado, no se toca.
  const { d: d2, log: log2 } = macFalsa({ ax: true, pantalla: 'granted' })
  await pm.pedir('accesibilidad', d2)
  await pm.pedir('pantalla', d2)
  assert.ok(!log2.some((x) => x.startsWith('tccutil')))
  // Los demás permisos nunca se borran.
  const { d: d3, log: log3 } = macFalsa()
  await pm.pedir('microfono', d3)
  assert.ok(!log3.some((x) => x.startsWith('tccutil')))
  const html = leer('escritorio/permisos-mac.html')
  assert.match(html, /const REPARABLES = \['accesibilidad', 'pantalla'\]/)
  assert.match(html, /Si en Ajustes ya aparece activado, es de la versión anterior/)
  assert.match(leer('escritorio/main.cjs'), /appId: 'mx\.labcel\.ia'/)
  assert.equal(JSON.parse(leer('package.json')).build.appId, 'mx.labcel.ia')
})

// ---------- 3) ventanas desde el Chat ----------
function base() {
  const db = abrirBase(':memory:')
  const brayan = crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  const julio = crearUsuario(db, { usuario: 'julio', nombre: 'Julio', clave: 'clave-julio-1', rol: 'miembro' })
  const u = (id) => db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id)
  const ag = Number(db.prepare("INSERT INTO agentes_ventanas (nombre, token_hash, usuario_id) VALUES ('vps', 'x', ?)").run(brayan.id ?? brayan).lastInsertRowid)
  const lista = [{ id: ag, nombre: 'vps', ventanas: [
    { pane: '%1', sesion: 't-construcciones-financiera', carpeta: '/home/labcel/financiera' },
    { pane: '%2', sesion: 't-construcciones-financiera', carpeta: '/home/labcel/financiera' },
    { pane: '%3', sesion: 'consola', carpeta: '/home/labcel' },
  ] }]
  return { db, admin: u(brayan.id ?? brayan), miembro: u(julio.id ?? julio), ag, lista }
}

test('el Chat ve las ventanas con acceso (una por sesión) y las consulta sin darlas de alta', () => {
  const { db, admin, miembro, ag, lista } = base()
  assert.deepEqual(ventanasConsultables(db, admin, lista).map((v) => v.sesion), ['t-construcciones-financiera', 'consola'])
  assert.equal(ventanasConsultables(db, admin, lista)[0].carpeta, 'financiera')
  assert.deepEqual(ventanasConsultables(db, miembro, lista), [], 'un miembro sin acceso no ve ninguna')

  const a = asistenteOVentana(db, admin, 'T-Construcciones-Financiera', lista)
  assert.equal(a.nombre, 't-construcciones-financiera')
  assert.equal(a.tareas, true, 'acepta solicitudes')
  assert.equal(asistenteOVentana(db, admin, 't-construcciones-financiera', lista).id, a.id, 'la misma fila, no se repite')
  // No sale en Administración ni en la lista de asistentes.
  assert.deepEqual(listarAsistentes(db), [])
  assert.deepEqual(asistentesDe(db, admin), [])
  // El botón del Chat manda el id: vale para quien tiene acceso a la ventana, no para los demás.
  assert.equal(asistentePara(db, admin, a.id).id, a.id)
  assert.throws(() => asistentePara(db, miembro, a.id), /No tienes acceso/)
  assert.throws(() => asistenteDeVentana(db, miembro, 'vps', 'consola'), /No tienes acceso a esa ventana/)
  // 1.41: a quien no es admin no se le abre ninguna, aunque antes se la hubieran abierto.
  db.prepare('INSERT INTO ventanas_accesos (usuario_id, agente_id, sesion, permitido) VALUES (?, ?, ?, 1)').run(miembro.id, ag, 't-construcciones-financiera')
  assert.throws(() => asistentePara(db, miembro, a.id), /No tienes acceso/)
  assert.deepEqual(ventanasConsultables(db, miembro, lista), [])

  // La solicitud llega a la terminal de esa ventana por el mismo camino de siempre.
  const s = crearSolicitud(db, admin, a, { texto: '¿Por qué se asignó esta conversación a otra persona?' })
  const p = pendientesDeAgente(db, 'vps')
  assert.equal(p.length, 1)
  assert.equal(p[0].id, s.id)
  assert.equal(p[0].sesion, 't-construcciones-financiera')
  assert.match(p[0].texto, /\[LabCel · Brayan · solicitud #\d+\]/)
})

test('si la ventana ya es un asistente de la persona, se usa ese (con sus reglas) y no se duplica', () => {
  const { db, admin, lista } = base()
  db.prepare("INSERT INTO asistentes (nombre, agente, sesion, todos, fondo, tareas) VALUES ('Financiera', 'vps', 't-construcciones-financiera', 1, 0, 0)").run()
  assert.deepEqual(ventanasConsultables(db, admin, lista).map((v) => v.sesion), ['consola'])
  const a = asistenteDeVentana(db, admin, 'vps', 't-construcciones-financiera')
  assert.equal(a.nombre, 'Financiera')
  assert.equal(a.tareas, false)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM asistentes').get().n, 1)
})

test('el orquestador le pasa las ventanas al obrero y busca por nombre de ventana', () => {
  const o = leer('src/orquestador.js')
  assert.match(o, /asistentes: ventanas \? asistentesDe\(db, usuario\)\.length \+ ventanasDe\(usuario\)\.length : 0/)
  assert.match(o, /VENTANAS a las que tiene acceso/)
  assert.equal((o.match(/asistenteOVentana\(db, usuario, nombre, ventanas \? ventanas\.lista\(\) : \[\]\)/g) || []).length, 2)
  assert.match(o, /por qué su sistema hizo algo, p\. ej\. un CRM/)
})
