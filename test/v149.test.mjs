// 1.49: conversación nueva en OTRA ventana de la misma carpeta, con título, sin parar la de antes; y cerrarla (lo que pidió David).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { armar } from '../src/iniciar.js'
import { proveedorFalso } from '../src/llm.js'
import { crearAgenteVentanas, nombreDeTitulo } from '../src/ventanas.js'

const { crearAgente } = createRequire(import.meta.url)('../agente-ventanas/ventanas.js')
const LIBRE = '────\n❯ \n────\n  ? for shortcuts'
const OCUPADA = '· Pensando… (12s · esc to interrupt)\n❯ '

function tmuxFalso(carpeta) {
  const panes = [{ id: '3', sesion: 't-infra', carpeta, texto: OCUPADA }]
  let buffer = ''
  const tmux = async (args, entrada) => {
    const corte = args.indexOf(';') // varias órdenes en una
    if (corte > 0) { await tmux(args.slice(0, corte), entrada); return tmux(args.slice(corte + 1)) }
    const [cmd] = args
    const valor = (k) => args[args.indexOf(k) + 1]
    const pane = () => panes.find((p) => `%${p.id}` === valor('-t'))
    if (cmd === 'list-panes') return panes.map((p) => [`%${p.id}`, p.sesion, 'claude', p.carpeta, 'claude', 120, 40, 0, p.labcel || '', p.de || ''].join('\t')).join('\n') + '\n'
    if (cmd === 'capture-pane') return pane().texto
    if (cmd === 'new-session') return void panes.push({ id: String(10 + panes.length), sesion: valor('-s'), carpeta: valor('-c'), texto: LIBRE, recibido: '' })
    if (cmd === 'set-option') return void (panes.find((p) => p.sesion === valor('-t'))[args.at(-2) === '@labcel' ? 'labcel' : 'de'] = args.at(-1))
    if (cmd === 'kill-session') return void panes.splice(panes.findIndex((p) => `=${p.sesion}` === valor('-t')), 1)
    if (cmd === 'load-buffer') return void (buffer = entrada)
    if (cmd === 'paste-buffer') return void (pane().recibido += buffer)
    if (cmd === 'send-keys') return void (pane().recibido += args.includes('-l') ? args.at(-1) : `[${args.at(-1)}]`)
    throw new Error(`tmux falso: ${cmd}`)
  }
  return { tmux, panes }
}

test('el título se vuelve un nombre de ventana válido', () => {
  assert.equal(nombreDeTitulo('  Cobranza de Gestorpro: año 2027. '), 'Cobranza-de-Gestorpro-ano-2027')
  assert.equal(nombreDeTitulo('¿?'), '')
  assert.ok(nombreDeTitulo('x '.repeat(60)).length <= 36)
})

test('en otra ventana: la de antes sigue trabajando, la nueva recibe su mensaje y se puede cerrar', async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-v149-'))
  const db = abrirBase(':memory:')
  const david = crearUsuario(db, { usuario: 'david', nombre: 'David', clave: 'clave-david-12', rol: 'admin' })
  crearUsuario(db, { usuario: 'luz', nombre: 'Luz', clave: 'clave-luz-123' })
  const falso = proveedorFalso('x', () => ({ texto: 'ok' }))
  const config = { puerto: 0, host: '127.0.0.1', datos, modo: 'auto', carpetasSkills: [], navegador: {}, precios: {}, cabeza: {}, obrero: {}, instrucciones: '' }
  const { servidor } = armar(config, { db, cabeza: falso, obrero: falso, navegador: {}, actualizaciones: { olvidar() {}, ultimo: async () => ({}) } })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${servidor.address().port}`
  const entrar = async (usuario, clave) => (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesa': '1' }, body: JSON.stringify({ usuario, clave }) })).headers.get('set-cookie').split(';')[0]
  const pedir = async (cookie, metodo, ruta, cuerpo) => {
    const r = await fetch(url + ruta, { method: metodo, headers: { cookie, 'content-type': 'application/json', 'x-mesa': '1' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
    return { status: r.status, cuerpo: await r.json().catch(() => null) }
  }
  const { tmux, panes } = tmuxFalso(datos)
  const { token } = crearAgenteVentanas(db, { nombre: 'mesa', usuarioId: david })
  const agente = crearAgente({ servidor: url, llave: token, tmux, equipo: 'vps', cuenta: 'mesa', casa: datos })
  try {
    const jefe = await entrar('david', 'clave-david-12')
    const luz = await entrar('luz', 'clave-luz-123')
    await agente.ciclo()
    const [{ id }] = (await pedir(jefe, 'GET', '/api/ventanas')).cuerpo
    const base = `/api/ventanas/${id}/3`
    await pedir(jefe, 'GET', `${base}/chat`)
    await agente.ciclo()
    // Aquí mismo no se puede (es lo que le salió a David); aparte sí.
    assert.equal((await pedir(jefe, 'POST', `${base}/conversacion-nueva`, { pedido: 'x' })).status, 409)
    assert.equal((await pedir(luz, 'POST', `${base}/conversacion-aparte`, { titulo: 'x' })).status, 403)
    assert.equal((await pedir(jefe, 'POST', `${base}/conversacion-aparte`, { titulo: ' ¿? ' })).status, 400)
    const r = await pedir(jefe, 'POST', `${base}/conversacion-aparte`, { titulo: 'Gestor pro', resumen: 'Corre en el puerto 3000.', pedido: 'Revisa el arranque' })
    assert.deepEqual(r.cuerpo, { ok: true, nombre: 'Gestor-pro' })
    assert.equal((await pedir(jefe, 'POST', `${base}/conversacion-aparte`, { titulo: 'gestor pro' })).cuerpo.nombre, 'gestor-pro-2', 'nunca dos con el mismo nombre')
    await agente.ciclo()
    await agente.ciclo()
    const nueva = panes.find((p) => p.sesion === 'Gestor-pro')
    assert.equal(nueva.carpeta, datos, 'la misma carpeta')
    for (let i = 0; i < 70 && !nueva.recibido.includes('[Enter]'); i++) { await agente.ciclo(); await new Promise((ok) => setTimeout(ok, 120)) }
    assert.match(nueva.recibido, /ventana aparte, «Gestor-pro»[^]*«t-infra»[^]*No tomes sus pendientes[^]*puerto 3000[^]*Lo que quiero ahora:\nRevisa el arranque\[Enter\]$/)
    assert.equal(panes[0].texto, OCUPADA)
    assert.equal(panes[0].recibido, undefined, 'a Infra no se le tecleó nada')

    // Cerrar: solo las que abrió LabCel.
    const ruta = `/api/ventanas/${id}/${nueva.id}`
    assert.equal((await pedir(jefe, 'GET', `${ruta}/chat`)).cuerpo.cerrable, true)
    assert.equal((await pedir(jefe, 'GET', `${base}/chat`)).cuerpo.cerrable, false)
    assert.equal((await pedir(jefe, 'POST', `${base}/cerrar`)).status, 409)
    assert.equal((await pedir(luz, 'POST', `${ruta}/cerrar`)).status, 403)
    assert.equal((await pedir(jefe, 'POST', `${ruta}/cerrar`)).status, 200)
    await agente.ciclo()
    assert.deepEqual(panes.map((p) => p.sesion), ['t-infra', 'gestor-pro-2'])
  } finally {
    servidor.closeAllConnections?.()
    await new Promise((r) => servidor.close(r))
    fs.rmSync(datos, { recursive: true, force: true })
  }
})
