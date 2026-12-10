// 1.19: memoria del proyecto (.labcel/memoria) y relevo automático de las ventanas de Claude Code.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearAgenteVentanas } from '../src/ventanas.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'

const { crearAgente, ventanaLibre, tokensDe, iniciarMemoria, PROMPT_GUARDAR, PROMPT_RETOMAR } = createRequire(import.meta.url)('../agente-ventanas/ventanas.js')

const linea = (o) => JSON.stringify({ uuid: `u${Math.random().toString(36).slice(2, 8)}`, timestamp: '2026-12-10T18:00:00.000Z', ...o }) + '\n'
const usuario = (texto) => linea({ type: 'user', message: { role: 'user', content: texto } })
const claude = (texto, usage) => linea({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: texto }], ...(usage ? { usage } : {}) } })

test('ventana libre, tamaño de la conversación y crear la memoria sin pisar nada', () => {
  assert.equal(ventanaLibre('● Listo.\n\n╭──────╮\n│ >    │\n╰──────╯\n  ? for shortcuts'), true)
  assert.equal(ventanaLibre('✻ Pensando… (3s · esc to interrupt)\n│ > │'), false)
  assert.equal(ventanaLibre('│ > a medio escribir │'), false)
  assert.equal(ventanaLibre('Do you want to proceed?\n❯ 1. Yes\n  2. No'), false)
  assert.equal(ventanaLibre('mesa@vps:~$ '), false) // no es Claude Code

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-mem-'))
  const archivo = path.join(dir, 's.jsonl')
  fs.writeFileSync(archivo, claude('a', { input_tokens: 10, cache_read_input_tokens: 50000, cache_creation_input_tokens: 1000, output_tokens: 200 }) + usuario('hola') + '{"type":"assistant","roto')
  assert.equal(tokensDe(archivo), 51210)
  assert.equal(tokensDe(path.join(dir, 'no-existe.jsonl')), 0)

  const proyecto = path.join(dir, 'proyecto')
  fs.mkdirSync(path.join(proyecto, '.git', 'info'), { recursive: true })
  fs.mkdirSync(path.join(proyecto, '.labcel', 'memoria'), { recursive: true })
  fs.writeFileSync(path.join(proyecto, '.labcel', 'memoria', 'reglas.md'), 'No tocar producción.')
  fs.writeFileSync(path.join(proyecto, 'CLAUDE.local.md'), 'Mis notas locales')
  fs.writeFileSync(path.join(proyecto, '.git', 'info', 'exclude'), '# git ls-files --others --exclude-from=.git/info/exclude')
  iniciarMemoria(proyecto)
  iniciarMemoria(proyecto) // dos veces: no duplica
  const local = fs.readFileSync(path.join(proyecto, 'CLAUDE.local.md'), 'utf8')
  assert.ok(local.startsWith('Mis notas locales\n'))
  assert.equal(local.split('@.labcel/memoria/pendientes.md').length, 2)
  assert.equal(fs.readFileSync(path.join(proyecto, '.labcel', 'memoria', 'reglas.md'), 'utf8'), 'No tocar producción.')
  assert.match(fs.readFileSync(path.join(proyecto, '.labcel', 'memoria', 'pendientes.md'), 'utf8'), /## EN CURSO/)
  assert.deepEqual(fs.readFileSync(path.join(proyecto, '.git', 'info', 'exclude'), 'utf8').split('\n').slice(1), ['.labcel/', 'CLAUDE.local.md', ''])
  assert.ok(!fs.existsSync(path.join(proyecto, 'CLAUDE.md')), 'no toca el CLAUDE.md del repositorio')
  // Permiso para editar SOLO sus notas, sin perder lo que ya había en los ajustes locales.
  const otro = path.join(dir, 'otro')
  fs.mkdirSync(path.join(otro, '.claude'), { recursive: true })
  fs.writeFileSync(path.join(otro, '.claude', 'settings.local.json'), JSON.stringify({ permissions: { allow: ['Bash(npm test)'] }, model: 'x' }))
  iniciarMemoria(otro)
  iniciarMemoria(otro)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(otro, '.claude', 'settings.local.json'), 'utf8')), {
    permissions: { allow: ['Bash(npm test)', 'Edit(./.labcel/memoria/**)', 'Write(./.labcel/memoria/**)', 'Read(./.labcel/memoria/**)', 'Edit(./.labcel/pagina/**)', 'Write(./.labcel/pagina/**)', 'Read(./.labcel/pagina/**)', 'Edit(./.labcel/tablero.json)', 'Write(./.labcel/tablero.json)', 'Read(./.labcel/tablero.json)'] },
    model: 'x',
  })
  fs.writeFileSync(path.join(otro, '.claude', 'settings.local.json'), '{ roto')
  iniciarMemoria(otro)
  assert.equal(fs.readFileSync(path.join(otro, '.claude', 'settings.local.json'), 'utf8'), '{ roto', 'si no es JSON válido no se toca')
})

test('memoria desde LabCel y relevo: guarda notas → /clear → sigue, solo con la ventana libre', async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-relevo-'))
  const casa = path.join(datos, 'casa')
  const carpeta = path.join(datos, 'proyectos', 'cobranza')
  fs.mkdirSync(carpeta, { recursive: true })
  const proyecto = path.join(casa, '.claude', 'projects', carpeta.replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(proyecto, { recursive: true })
  const sesion = path.join(proyecto, 'sesion-1.jsonl')
  fs.writeFileSync(sesion, usuario('arma el reporte de cobranza') + claude('Voy en el paso 3 de 5.', { input_tokens: 5, cache_read_input_tokens: 118000, cache_creation_input_tokens: 2000, output_tokens: 300 }))

  const db = abrirBase(':memory:')
  const brayan = crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  crearUsuario(db, { usuario: 'julio', nombre: 'Julio', clave: 'clave-julio-1', rol: 'miembro' })
  const obrero = proveedorFalso('obrero', () => ({ texto: 'ok' }))
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor, ventanas } = armar(config, { db, cabeza: obrero, obrero, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (u) =>
    (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario: u, clave: `clave-${u}-1` }) })).headers.get('set-cookie').split(';')[0]
  const como = (cookie) => (metodo, ruta, cuerpo) => fetch(url + ruta, { method: metodo, headers: { cookie, 'content-type': 'application/json', 'x-mesa': '1' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
  const admin = como(await entrar('brayan'))
  const deJulio = como(await entrar('julio'))

  const pane = { texto: '● Voy en el paso 3 de 5.\n│ > │' }
  const tecleado = []
  const tmux = async (args) => {
    if (args[0] === 'list-panes') return ['%4', 'cobranza', 'claude', carpeta, 'claude', 120, 40].join('\t') + '\n'
    if (args[0] === 'capture-pane') return pane.texto
    if (args[0] === 'send-keys') tecleado.push(args.at(-1))
    return ''
  }
  const { token } = crearAgenteVentanas(db, { nombre: 'mesa@vps', usuarioId: brayan })
  const agente = crearAgente({ servidor: url, llave: token, tmux, equipo: 'vps', cuenta: 'mesa', casa, ritmo: { info: 0, relevo: 0, tecla: 0 } })
  const vueltas = async (n) => {
    for (let i = 0; i < n; i++) await agente.ciclo()
  }
  try {
    await vueltas(1)
    const id = (await (await admin('GET', '/api/ventanas')).json())[0].id
    const memoria = async () => (await admin('GET', `/api/ventanas/${id}/4/memoria`)).json()
    let m = await memoria()
    assert.equal(m.contexto, 120305)
    assert.equal(m.activa, false)
    assert.equal(m.notas, null)

    // Crear la memoria (solo admin/dev) → el agente hace las notas; cuando cambian, llegan a LabCel.
    assert.equal((await deJulio('POST', `/api/ventanas/${id}/4/memoria`, {})).status, 403)
    assert.equal((await admin('POST', `/api/ventanas/${id}/4/memoria`, {})).status, 200)
    await vueltas(2)
    fs.writeFileSync(path.join(carpeta, '.labcel', 'memoria', 'pendientes.md'), '## EN CURSO\n- Reporte de cobranza: paso 3 de 5\n')
    await vueltas(1)
    m = await memoria()
    assert.equal(m.activa, true)
    assert.match(m.notas.pendientes, /paso 3 de 5/)
    assert.match(fs.readFileSync(path.join(carpeta, 'CLAUDE.local.md'), 'utf8'), /@\.labcel\/memoria\/contexto\.md/)

    // Los asistentes contestan también con las notas.
    let listo = false
    const pedido = ventanas.pedir('mesa@vps', 'cobranza', { tipo: 'contexto' }).finally(() => (listo = true))
    while (!listo) await vueltas(1)
    assert.match((await pedido).texto, /^NOTAS DE MEMORIA DEL PROYECTO:\n[\s\S]*paso 3 de 5[\s\S]*CONVERSACIÓN RECIENTE:/)

    // Relevo automático a 100k: la ventana pasa de 120k. Ocupada o a medio escribir: espera.
    assert.equal((await deJulio('POST', `/api/ventanas/${id}/4/relevo`, { activo: true })).status, 403)
    assert.equal((await admin('POST', `/api/ventanas/${id}/4/relevo`, { umbral: 60000 })).status, 200)
    assert.equal((await memoria()).relevoActivo, false, 'cambiar solo el tope no lo enciende')
    assert.equal((await admin('POST', `/api/ventanas/${id}/4/relevo`, { activo: true, umbral: 100000 })).status, 200)
    pane.texto = '✻ Trabajando… (5s · esc to interrupt)'
    await vueltas(3)
    pane.texto = '│ > a medio escribir │'
    await vueltas(3)
    assert.deepEqual(tecleado, [])
    pane.texto = '● Listo el paso 3.\n│ > │'
    await vueltas(1)
    assert.deepEqual(tecleado, []) // una vuelta libre no basta: dos seguidas
    await vueltas(1)
    assert.deepEqual(tecleado, [PROMPT_GUARDAR, 'Enter'])
    assert.equal((await memoria()).relevo, 'guardando')

    // Mientras guarda no se limpia; al contestar MEMORIA_LISTA y quedar libre: /clear y luego que siga.
    pane.texto = '✻ Guardando… (2s · esc to interrupt)'
    await vueltas(2)
    fs.appendFileSync(sesion, usuario(PROMPT_GUARDAR) + claude('MEMORIA_LISTA'))
    pane.texto = '● MEMORIA_LISTA\n│ > │'
    await vueltas(2)
    assert.deepEqual(tecleado.slice(2), ['/clear', 'Enter'])
    await vueltas(2)
    assert.deepEqual(tecleado.slice(4), [PROMPT_RETOMAR, 'Enter'])
    assert.equal((await memoria()).relevo, '')
    await vueltas(4)
    assert.equal(tecleado.length, 6, 'no vuelve a relevar enseguida')
    assert.deepEqual(db.prepare("SELECT accion FROM bitacora WHERE accion LIKE 'relevo%' OR accion LIKE 'memoria%' ORDER BY id").all().map((r) => r.accion), ['memoria_iniciar', 'relevo_ajuste', 'relevo_ajuste'])

    // «Relevar ahora» funciona aunque no llegue al tope; si no confirma que guardó, se cancela sin limpiar.
    assert.equal((await admin('POST', `/api/ventanas/${id}/4/relevo`, { ahora: true })).status, 200)
    await vueltas(3)
    assert.deepEqual(tecleado.slice(6), [PROMPT_GUARDAR, 'Enter'])
    await vueltas(31)
    assert.equal(tecleado.length, 8, 'sin MEMORIA_LISTA no hace /clear')
    assert.equal((await memoria()).relevo, '')
  } finally {
    servidor.closeAllConnections()
    servidor.close()
  }
})
