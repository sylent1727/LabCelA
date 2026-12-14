import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { proveedorCodex } from '../src/llm.js'
import { listarTickets, leerTicket } from '../src/tickets.js'

test('proveedor Codex usa el CLI aislado y recibe las herramientas que ya filtró el orquestador (1.28)', async () => {
  let llamada
  const proveedor = proveedorCodex({
    comando: '/usr/bin/codex-falso',
    modo: 'exec',
    ejecutar: async (comando, args, opciones) => {
      llamada = { comando, args, opciones }
      assert.ok(fs.existsSync(opciones.cwd))
      return { stdout: JSON.stringify({ texto: 'Leído', llamadas: [{ nombre: 'pc_leer', args: { ruta: '/tmp/nota.txt' } }] }) }
    },
  })
  const resultado = await proveedor.chat({
    system: 'Prompt fijo.',
    mensajes: [{ rol: 'user', texto: 'Lee la nota.' }],
    herramientas: [
      { nombre: 'pc_leer', descripcion: 'Lee PC', parametros: {} },
      { nombre: 'whatsapp_enviar', descripcion: 'Envía', parametros: {} },
    ],
  })
  assert.equal(llamada.comando, '/usr/bin/codex-falso')
  assert.deepEqual(llamada.args.slice(0, 5), ['exec', '--sandbox', 'read-only', '--ask-for-approval', 'never'])
  assert.match(llamada.args.at(-1), /pc_leer/)
  assert.match(llamada.args.at(-1), /whatsapp_enviar/) // la aprobación la pide el orquestador al ejecutar
  assert.equal(resultado.texto, 'Leído')
  assert.deepEqual(resultado.llamadas[0].args, { ruta: '/tmp/nota.txt' })
  assert.equal(fs.existsSync(llamada.opciones.cwd), false, 'limpia la carpeta temporal al acabar')
})

test('proveedor Codex rechaza llamadas fuera de la lista que recibió', async () => {
  const proveedor = proveedorCodex({ ejecutar: async () => ({ stdout: '{"llamadas":[{"nombre":"whatsapp_enviar","args":{}}]}' }) })
  await assert.rejects(
    proveedor.chat({ system: 'Prompt.', mensajes: [], herramientas: [{ nombre: 'pc_leer' }] }),
    /herramienta no autorizada/,
  )
})

test('proveedor Codex lee el evento final en modo JSON del CLI', async () => {
  const proveedor = proveedorCodex({ modo: 'exec-json', ejecutar: async (_cmd, args) => {
    assert.ok(args.includes('--json'))
    return { stdout: JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '{"texto":"Listo","llamadas":[]}' } }) }
  } })
  const resultado = await proveedor.chat({ system: 'Prompt.', mensajes: [] })
  assert.equal(resultado.texto, 'Listo')
})

test('tickets: lista y lee solo dentro de la carpeta configurada', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tickets-test-'))
  const sub = path.join(base, '2026')
  fs.mkdirSync(sub)
  fs.writeFileSync(path.join(sub, 'folio-1.txt'), 'Pantalla no enciende')
  const fuera = fs.mkdtempSync(path.join(os.tmpdir(), 'tickets-fuera-'))
  fs.writeFileSync(path.join(fuera, 'privado.txt'), 'Fuera')
  fs.symlinkSync(path.join(fuera, 'privado.txt'), path.join(sub, 'enlace.txt'))
  try {
    assert.deepEqual(listarTickets(base), ['2026/folio-1.txt'])
    assert.equal(await leerTicket(base, '2026/folio-1.txt'), 'Pantalla no enciende')
    assert.throws(() => listarTickets(base, '../tickets-fuera'), /fuera/i)
    await assert.rejects(leerTicket(base, path.join(fuera, 'privado.txt')), /fuera/i)
    assert.deepEqual(listarTickets(base), ['2026/folio-1.txt'], 'la lista omite symlinks que salen de la carpeta')
    await assert.rejects(leerTicket(base, '2026/enlace.txt'), /fuera/i, 'la lectura rechaza el symlink hacia fuera')
    assert.equal(fs.readFileSync(path.join(sub, 'folio-1.txt'), 'utf8'), 'Pantalla no enciende', 'la lectura no modifica el ticket')
  } finally {
    fs.rmSync(base, { recursive: true, force: true })
    fs.rmSync(fuera, { recursive: true, force: true })
  }
})
