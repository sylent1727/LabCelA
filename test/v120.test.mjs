// 1.20: página de cada ventana (.labcel/pagina): el equipo la consulta sin preguntarle a la ventana.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearAgenteVentanas, mdAHtml, limpiarUrl } from '../src/ventanas.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'

const { crearAgente, leerPagina, iniciarMemoria, PROMPT_PAGINA } = createRequire(import.meta.url)('../agente-ventanas/ventanas.js')

test('leer la página, markdown seguro, direcciones válidas y el bloque de CLAUDE.local.md al día', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-pag-'))
  assert.equal(leerPagina(dir), null)
  fs.mkdirSync(path.join(dir, '.labcel', 'pagina'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.labcel', 'pagina', 'index.md'), '# Hola')
  assert.equal(leerPagina(dir).tipo, 'md')
  fs.writeFileSync(path.join(dir, '.labcel', 'pagina', 'index.html'), '<h1>Hola</h1>')
  assert.equal(leerPagina(dir).tipo, 'html', 'el HTML gana si hay los dos')
  fs.writeFileSync(path.join(dir, '.labcel', 'pagina', 'index.html'), 'x'.repeat(1.6 * 1024 * 1024))
  assert.match(leerPagina(dir).error, /máximo/)

  const html = mdAHtml('# Avance\n- **Julio**: <script>alert(1)</script>\n```\nnpm test\n```')
  assert.match(html, /<h1>Avance<\/h1>/)
  assert.match(html, /<li><strong>Julio<\/strong>: &lt;script&gt;/)
  assert.ok(!html.includes('<script>'))
  assert.match(html, /<pre>npm test<\/pre>/)

  assert.equal(limpiarUrl(' https://financiera.example.com/obra '), 'https://financiera.example.com/obra')
  assert.equal(limpiarUrl(''), '')
  assert.throws(() => limpiarUrl('javascript:alert(1)'), /http/)
  assert.throws(() => limpiarUrl('https://yo:clave@x.com'), /contraseña/)

  // Una memoria de la 1.19: el bloque se cambia por el nuevo (con la página) sin tocar lo demás.
  const viejo = path.join(dir, 'viejo')
  fs.mkdirSync(viejo)
  fs.writeFileSync(path.join(viejo, 'CLAUDE.local.md'), 'Antes\n\n<!-- LabCel: memoria del proyecto -->\nbloque viejo\n<!-- /LabCel -->\nDespués\n')
  iniciarMemoria(viejo)
  iniciarMemoria(viejo)
  const local = fs.readFileSync(path.join(viejo, 'CLAUDE.local.md'), 'utf8')
  assert.ok(local.startsWith('Antes\n\n<!-- LabCel: memoria del proyecto -->'))
  assert.ok(local.endsWith('<!-- /LabCel -->\nDespués\n'))
  assert.ok(!local.includes('bloque viejo'))
  assert.equal(local.split('.labcel/pagina/index.html').length, 2)
})

test('página desde LabCel: pedirla, verla aislada, y el asistente la muestra sin gastar', async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-pagina-'))
  const carpeta = path.join(datos, 'proyectos', 'financiera')
  fs.mkdirSync(carpeta, { recursive: true })
  const db = abrirBase(':memory:')
  const brayan = crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  crearUsuario(db, { usuario: 'julio', nombre: 'Julio', clave: 'clave-julio-1', rol: 'miembro' })
  let llamadas = 0
  const obrero = proveedorFalso('obrero', () => (llamadas++, { texto: 'ok' }))
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor } = armar(config, { db, cabeza: obrero, obrero, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (u) =>
    (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario: u, clave: `clave-${u}-1` }) })).headers.get('set-cookie').split(';')[0]
  const como = (cookie) => (metodo, ruta, cuerpo) => fetch(url + ruta, { method: metodo, headers: { cookie, 'content-type': 'application/json', 'x-mesa': '1' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
  const admin = como(await entrar('brayan'))
  const deJulio = como(await entrar('julio'))

  const tecleado = []
  const tmux = async (args) => {
    if (args[0] === 'list-panes') return ['%7', 'financiera', 'claude', carpeta, 'claude', 120, 40].join('\t') + '\n'
    if (args[0] === 'capture-pane') return '│ > │'
    if (args[0] === 'send-keys') tecleado.push(args.at(-1))
    return ''
  }
  const { token } = crearAgenteVentanas(db, { nombre: 'mesa@vps', usuarioId: brayan })
  const agente = crearAgente({ servidor: url, llave: token, tmux, equipo: 'vps', cuenta: 'mesa', casa: path.join(datos, 'casa'), ritmo: { info: 0, relevo: 0, tecla: 0 } })
  const vueltas = async (n) => {
    for (let i = 0; i < n; i++) await agente.ciclo()
  }
  try {
    await vueltas(1)
    const id = (await (await admin('GET', '/api/ventanas')).json())[0].id
    const base = `/api/ventanas/${id}/7/pagina`
    let p = await (await admin('GET', base)).json()
    assert.equal(p.tiene, false)
    assert.equal(p.url, '')

    // Pedirla (solo admin/dev): se escribe en la ventana, con permiso para la carpeta de la página.
    assert.equal((await deJulio('POST', base, { pedir: true })).status, 403)
    assert.equal((await admin('POST', base, { pedir: true })).status, 200)
    await vueltas(1)
    assert.deepEqual(tecleado, [PROMPT_PAGINA, 'Enter'])
    assert.ok(fs.existsSync(path.join(carpeta, '.labcel', 'pagina')))
    assert.ok(JSON.parse(fs.readFileSync(path.join(carpeta, '.claude', 'settings.local.json'), 'utf8')).permissions.allow.includes('Write(./.labcel/pagina/**)'))

    // Claude la escribe → llega sola a LabCel (con llaves tapadas) y se ve aislada.
    fs.writeFileSync(path.join(carpeta, '.labcel', 'pagina', 'index.html'), '<h1>Construcciones Financiera</h1><p>Avance 70%. Llave sk-or-v1-abcdefabcdefabcdefabcdefabcdef1234</p><script>document.title="x"</script>')
    await vueltas(1)
    p = await (await admin('GET', base)).json()
    assert.equal(p.tiene, true)
    assert.equal(p.tipo, 'html')
    assert.equal(p.html, undefined, 'la info no trae el contenido')
    const ver = await admin('GET', base + '/ver')
    assert.match(ver.headers.get('content-security-policy'), /^sandbox allow-scripts/)
    assert.match(ver.headers.get('content-security-policy'), /default-src 'none'/)
    const html = await ver.text()
    assert.match(html, /Avance 70%/)
    assert.ok(!html.includes('sk-or-v1-abcdef'), 'las llaves se tapan')
    // Julio no ve la ventana (cerrado por defecto).
    assert.equal((await deJulio('GET', base + '/ver')).status, 403)

    // Dirección de una página que ya existe: solo http(s).
    assert.equal((await admin('POST', base, { url: 'javascript:alert(1)' })).status, 400)
    assert.equal((await admin('POST', base, { url: 'https://financiera.example.com' })).status, 200)
    assert.equal((await (await admin('GET', base)).json()).url, 'https://financiera.example.com/')

    // El asistente de esa ventana: Julio ve su página desde el Chat, sin gastar modelo.
    const { id: asis } = await (await admin('POST', '/api/admin/asistentes', { nombre: 'Financiera', agente: 'mesa@vps', sesion: 'financiera', todos: true })).json()
    const yo = await (await deJulio('GET', '/api/yo')).json()
    assert.deepEqual(yo.asistentes.map((a) => [a.nombre, a.pagina]), [['Financiera', true]])
    const pa = await (await deJulio('GET', `/api/asistentes/${asis}/pagina`)).json()
    assert.equal(pa.tiene, true)
    assert.equal(pa.url, 'https://financiera.example.com/')
    assert.match(await (await deJulio('GET', `/api/asistentes/${asis}/pagina/ver`)).text(), /Construcciones Financiera/)
    assert.equal(llamadas, 0, 'consultar la página no usa el modelo')

    // Cambia el archivo → se actualiza; si se borra, desaparece.
    fs.writeFileSync(path.join(carpeta, '.labcel', 'pagina', 'index.html'), '<h1>Avance 80%</h1>')
    await vueltas(1)
    assert.match(await (await admin('GET', base + '/ver')).text(), /Avance 80%/)
    fs.rmSync(path.join(carpeta, '.labcel', 'pagina', 'index.html'))
    await vueltas(1)
    assert.equal((await (await admin('GET', base)).json()).tiene, false)
    assert.match(await (await admin('GET', base + '/ver')).text(), /todavía no tiene página/)

    // Bitácora
    const acciones = db.prepare("SELECT accion FROM bitacora WHERE accion LIKE 'pagina_%' ORDER BY id").all().map((r) => r.accion)
    assert.deepEqual(acciones, ['pagina_pedir', 'pagina_enlace'])
  } finally {
    await new Promise((r) => servidor.close(r))
  }
})
