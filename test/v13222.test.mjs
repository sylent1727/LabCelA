// 1.32.22: si en la ventana ya no está Claude Code (la terminal sola, «bash»), el chat lo avisa y no manda el mensaje.
// Antes el chat seguía mostrando la última conversación guardada y lo escrito se tecleaba en la terminal: se quedaba en
// «enviando…» y cada renglón se intentaba correr como comando.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearAgenteVentanas, ES_TERMINAL_SOLA } from '../src/ventanas.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'

const { crearAgente } = createRequire(import.meta.url)('../agente-ventanas/ventanas.js')
const linea = (o) => JSON.stringify(o) + '\n'

test('qué cuenta como terminal sola', () => {
  for (const p of ['bash', '-bash', 'zsh', 'sh', 'fish']) assert.ok(ES_TERMINAL_SOLA.test(p), p)
  for (const p of ['claude', 'claude-real', 'node', 'vim', 'bashtop', '']) assert.ok(!ES_TERMINAL_SOLA.test(p), p)
})

test('con la terminal sola el chat avisa y no manda; en «Pantalla» sí se teclea', async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-13222-'))
  const casa = path.join(datos, 'casa')
  const proyecto = path.join(casa, '.claude', 'projects', '-home-mesa-financiera')
  fs.mkdirSync(proyecto, { recursive: true })
  fs.writeFileSync(path.join(proyecto, 's.jsonl'), linea({ type: 'user', message: { role: 'user', content: 'hola' } }))

  const db = abrirBase(':memory:')
  const brayan = crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-1', rol: 'admin' })
  const falso = proveedorFalso('x', () => ({ texto: 'ok' }))
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [path.join(datos, 'skills')], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor } = armar(config, { db, cabeza: falso, obrero: falso, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const cookie = (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario: 'brayan', clave: 'clave-brayan-1' }) })).headers.get('set-cookie').split(';')[0]
  const pedir = (metodo, ruta, cuerpo) => fetch(url + ruta, { method: metodo, headers: { cookie, 'content-type': 'application/json', 'x-mesa': '1' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })

  let programa = 'claude'
  const tecleado = []
  const tmux = async (args) => {
    if (args[0] === 'list-panes') return ['%7', 't-financiera', 'bash', '/home/mesa/financiera', programa, 120, 40, 999].join('\t') + '\n'
    if (args[0] === 'capture-pane') return '$ '
    if (args[0] === 'send-keys' || args[0] === 'paste-buffer' || args[0] === 'load-buffer') tecleado.push(args.join(' '))
    return ''
  }
  const { token } = crearAgenteVentanas(db, { nombre: 'mesa@vps', usuarioId: brayan })
  const agente = crearAgente({ servidor: url, llave: token, tmux, equipo: 'vps', cuenta: 'mesa', casa })
  try {
    await agente.ciclo()
    const id = (await (await pedir('GET', '/api/ventanas')).json())[0].id
    const chat = async () => (await pedir('GET', `/api/ventanas/${id}/7/chat?c=0&p=0`)).json()
    await chat()
    await agente.ciclo()
    await agente.ciclo()
    // Con Claude abierto: normal.
    let d = await chat()
    assert.equal(d.sinClaude, false)
    assert.equal((await pedir('POST', `/api/ventanas/${id}/7/teclas`, { texto: 'hola Claude', chat: true })).status, 200)

    // Claude se cerró: la ventana tiene bash.
    programa = 'bash'
    await agente.ciclo()
    d = await chat()
    assert.equal(d.sinClaude, true)
    assert.equal(d.programa, 'bash')
    assert.ok(d.mensajes.length >= 1, 'la conversación guardada se sigue viendo')
    const r = await pedir('POST', `/api/ventanas/${id}/7/teclas`, { texto: 'Otra cosa: revisa\nlas etiquetas', chat: true })
    assert.equal(r.status, 409)
    assert.match((await r.json()).error, /Claude Code no está abierto en esta ventana/)
    assert.equal((await pedir('POST', `/api/ventanas/${id}/7/teclas`, { tecla: 'Enter', chat: true })).status, 409)
    // Desde «Pantalla» (sin chat) sí se teclea, p. ej. para abrir Claude.
    assert.equal((await pedir('POST', `/api/ventanas/${id}/7/teclas`, { texto: 'claude --continue' })).status, 200)
    tecleado.length = 0
    await agente.ciclo()
    assert.ok(tecleado.some((t) => t.includes('claude --continue')))
    assert.ok(!tecleado.some((t) => t.includes('etiquetas')), 'lo rechazado nunca llegó a la terminal')
  } finally {
    servidor.close()
  }
})

test('pantalla: aviso con «Abrir Claude», no manda con la terminal sola y no pierde lo escrito', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
  assert.match(app, /const enChat = vt\.modo === 'chat' \|\| vt\.modo === 'pedidos'\s*if \(enChat && vt\.sinClaude\) \{\s*\/\/ La ventana tiene la terminal sola/, 'en «Pantalla» no se bloquea')
  assert.match(app, /vtMandar\(\{ texto, chat: enChat \}\)/)
  assert.match(app, /vtMandar\(\{ tecla: 'Enter', chat: enChat \}\)/)
  assert.match(app, /vtMandar\(\{ texto: 'claude --continue' \}\)/)
  assert.match(app, /if \(!\$\('#vt-texto'\)\.value\.trim\(\)\) \$\('#vt-texto'\)\.value = escrito/)
  assert.match(app, /todavía no aparece en la conversación/)
  assert.match(app, /sinClaude: false, memoria: null/)
})
