// 1.32.27: el chat de cada ventana guarda su historial en la base. Antes solo se veían los últimos 300 pasos (en
// memoria), se soltaban si nadie miraba la ventana y se borraban al reiniciarse Claude: lo de hace una hora ya no salía.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearAgenteVentanas, POR_PAGINA_CHAT, TEXTO_COMPACTADO } from '../src/ventanas.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'

const { crearAgente } = createRequire(import.meta.url)('../agente-ventanas/ventanas.js')
const linea = (o) => JSON.stringify(o) + '\n'
const hora = (i) => new Date(Date.UTC(2026, 11, 21, 12, 0, i)).toISOString()

test('historial: sin huecos aunque nadie mire, por páginas, con el resumen de Claude como aviso', async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-13227-'))
  const casa = path.join(datos, 'casa')
  const proyecto = path.join(casa, '.claude', 'projects', '-home-mesa-infra')
  fs.mkdirSync(proyecto, { recursive: true })
  let texto = ''
  for (let i = 0; i < 260; i++) {
    texto += i % 2
      ? linea({ type: 'assistant', uuid: `a${i}`, timestamp: hora(i), message: { role: 'assistant', content: [{ type: 'text', text: `respuesta ${i}` }] } })
      : linea({ type: 'user', uuid: `u${i}`, timestamp: hora(i), message: { role: 'user', content: `pregunta ${i}` } })
  }
  fs.writeFileSync(path.join(proyecto, 's1.jsonl'), texto)

  const db = abrirBase(':memory:')
  const brayan = crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  // Un mensaje viejo (más de 30 días) de una ventana que ya no existe: la limpieza debe quitarlo.
  db.prepare("INSERT INTO chat_ventanas (agente, sesion, pane, clave, quien, texto, creado) VALUES ('mesa@vps', 't-cerrada', '9', 'viejo', 'claude', 'viejo', datetime('now', '-40 days'))").run()
  const falso = proveedorFalso('x', () => ({ texto: 'ok' }))
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor } = armar(config, { db, cabeza: falso, obrero: falso, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const cookie = (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario: 'brayan', clave: 'clave-brayan-1' }) })).headers.get('set-cookie').split(';')[0]
  const pedir = async (ruta) => (await fetch(url + ruta, { headers: { cookie } })).json()
  const tmux = async (args) => {
    if (args[0] === 'list-panes') return ['%3', 't-infra', 'claude', '/home/mesa/infra', 'claude', 120, 40, 999].join('\t') + '\n'
    if (args[0] === 'capture-pane') return '> '
    return ''
  }
  const { token } = crearAgenteVentanas(db, { nombre: 'mesa@vps', usuarioId: brayan })
  const agente = crearAgente({ servidor: url, llave: token, tmux, equipo: 'vps', cuenta: 'mesa', casa })
  try {
    // Nadie abre la ventana: igual se guarda.
    await agente.ciclo()
    await agente.ciclo()
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM chat_ventanas WHERE sesion = 't-cerrada'").get().n, 0)
    const guardados = () => db.prepare("SELECT COUNT(*) AS n FROM chat_ventanas WHERE sesion = 't-infra'").get().n
    assert.equal(guardados(), 260, 'se guardó aunque nadie la veía (y se borró el viejo de hace 40 días)')

    const id = (await pedir('/api/ventanas'))[0].id
    const d = await pedir(`/api/ventanas/${id}/3/chat?c=0&p=0`)
    assert.equal(d.mensajes.length, POR_PAGINA_CHAT)
    assert.equal(d.mas, true)
    assert.equal(d.mensajes.at(-1).texto, 'respuesta 259')
    assert.equal(d.mensajes[0].texto, 'pregunta 60')
    const ant = await pedir(`/api/ventanas/${id}/3/chat/anteriores?antes=${d.mensajes[0].n}`)
    assert.equal(ant.mas, false)
    assert.equal(ant.mensajes.length, 60)
    assert.equal(ant.mensajes[0].texto, 'pregunta 0')
    assert.equal(ant.mensajes.at(-1).texto, 'respuesta 59')

    // Claude se reinicia (conversación nueva) y compacta: lo de antes sigue, el resumen sale como aviso corto.
    const s2 = path.join(proyecto, 's2.jsonl')
    fs.writeFileSync(s2,
      linea({ type: 'user', uuid: 'c1', timestamp: hora(300), message: { role: 'user', content: '<artifact-content-authored-by-others/>\nThis session is being continued from a previous conversation that ran out of context. Summary: …' } }) +
      linea({ type: 'user', uuid: 'c2', timestamp: hora(301), message: { role: 'user', content: 'sigamos' } }))
    fs.utimesSync(s2, new Date(), new Date(Date.now() + 5000))
    await agente.ciclo()
    await agente.ciclo()
    const d2 = await pedir(`/api/ventanas/${id}/3/chat?c=0&p=0`)
    assert.deepEqual(d2.mensajes.slice(-3).map((m) => [m.quien, m.texto]), [['claude', 'respuesta 259'], ['aviso', TEXTO_COMPACTADO], ['persona', 'sigamos']])
    assert.equal(guardados(), 262)
  } finally {
    servidor.closeAllConnections()
    servidor.close()
  }
})

test('la pantalla junta los mensajes, sube a ver los anteriores y separa por día', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
  assert.match(app, /function vtJuntar\(nuevos, mas, primera = 0\)/)
  assert.match(app, /\/chat\/anteriores\?antes=\$\{antes\}/)
  assert.match(app, /data-vt-anteriores>\$\{vt\.cargandoAnteriores \? 'Cargando…' : 'Ver mensajes anteriores'\}/)
  assert.match(app, /ev\.currentTarget\.scrollTop < 40\) vtCargarAnteriores\(\)/)
  assert.match(app, /caja\.scrollTop = caja\.scrollHeight - desdeAbajo/, 'se queda viendo lo mismo al cargar lo de antes')
  assert.match(app, /if \(g\.quien === 'aviso'\) return/)
  assert.match(app, /class="vt-dia"/)
  assert.match(fs.readFileSync(new URL('../public/estilo.css', import.meta.url), 'utf8'), /\.vt-dia::before/)
})
