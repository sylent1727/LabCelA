// 1.32.24: un mensaje largo llega a Claude Code como texto pegado y lo guarda envuelto en <pasted_content …>. LabCel no
// lo reconocía como el que se mandó: se veía dos veces (una con «enviando…») y sin autor.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearAgenteVentanas, sinPegado } from '../src/ventanas.js'
import { proveedorFalso } from '../src/llm.js'
import { armar } from '../src/iniciar.js'

const { crearAgente } = createRequire(import.meta.url)('../agente-ventanas/ventanas.js')
const linea = (o) => JSON.stringify(o) + '\n'

test('quita la marca de texto pegado', () => {
  assert.equal(sinPegado('<pasted_content id="8b52">\nhola\n</pasted_content id="8b52">'), 'hola')
  assert.equal(sinPegado('antes <pasted_content id="a1">x</pasted_content> después'), 'antes x después')
  assert.equal(sinPegado('sin marca'), 'sin marca')
  assert.equal(sinPegado(undefined), '')
})

test('un mensaje largo pegado se reconoce como el que se mandó, sin la marca', async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-13224-'))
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
    const largo = 'Ahora el bot ya no te manda todas las etiquetas.\n\nOtra cosa: ¿de dónde sacas el campo cuenta?'
    assert.equal((await pedir('POST', `/api/ventanas/${id}/7/teclas`, { texto: largo, chat: true })).status, 200)
    fs.appendFileSync(path.join(proyecto, 's.jsonl'), linea({ type: 'user', message: { role: 'user', content: `<pasted_content id="8b52">\n${largo}\n</pasted_content id="8b52">` } }))
    await agente.ciclo()
    const d = await chat()
    const ultimo = d.mensajes.at(-1)
    assert.equal(ultimo.texto, largo, 'sin la marca')
    assert.equal(ultimo.autor, 'Brayan', 'se sabe que lo mandó él')
    // La pantalla lo compara normalizando espacios: con la marca quitada coincide y se quita el «enviando…».
    const normal = (x) => x.replace(/\s+/g, ' ').trim()
    assert.equal(normal(ultimo.texto), normal(largo))
  } finally {
    servidor.close()
  }
})

