// 1.32.10: contestar un pendiente con «Ir» lo marca hecho al momento. Antes el texto llegaba a la ventana, pero el
// pendiente seguía en «Mis pendientes» hasta que el lector automático (cada 10-20 min) lo marcaba, y a veces nunca.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { abrirBase } from '../src/db.js'
import { crearUsuario } from '../src/auth.js'
import { crearAgenteVentanas, crearVentanas, pendienteContestado } from '../src/ventanas.js'

test('pendienteContestado: solo con respuesta', () => {
  assert.equal(pendienteContestado('Sobre el pendiente «Confirmar las cuentas y si caro sigue activa»: sí, algunas están en mi PC'), 'Confirmar las cuentas y si caro sigue activa')
  assert.equal(pendienteContestado('Sobre el pendiente «Revisar»: '), '', 'sin respuesta no cuenta')
  assert.equal(pendienteContestado('Sobre el pendiente «Revisar»:\n ok listo'), 'Revisar')
  assert.equal(pendienteContestado('revisa el pendiente de caro'), '')
})

test('contestar con «Ir» marca hecho SOLO el pendiente de quien contesta', () => {
  const db = abrirBase(':memory:')
  crearUsuario(db, { usuario: 'brayan', nombre: 'Brayan', clave: 'clave-brayan-123', rol: 'admin' })
  crearUsuario(db, { usuario: 'luz', nombre: 'Luz', clave: 'clave-luz-123', rol: 'admin' })
  const brayan = db.prepare("SELECT * FROM usuarios WHERE usuario = 'brayan'").get()
  const luz = db.prepare("SELECT * FROM usuarios WHERE usuario = 'luz'").get()
  crearAgenteVentanas(db, { nombre: 'mesa@mesa', usuarioId: brayan.id })
  const agente = db.prepare("SELECT * FROM agentes_ventanas WHERE nombre = 'mesa@mesa'").get()
  const ventanas = crearVentanas({ db })
  const carpeta = '/home/mesa/Proyectos/financiera'
  const lista = [
    { id: 'p1', texto: 'Confirmar las cuentas de Facebook de las vendedoras y si caro sigue activa', quien: 'Brayan', estado: 'pendiente' },
    { id: 'p2', texto: 'Revisar los pagos', quien: 'Luz', estado: 'pendiente' },
  ]
  const r = ventanas.sync(agente, { ventanas: [{ pane: '5', sesion: 't-construcciones-financiera', ventana: 'claude-real', carpeta }], tableros: { [carpeta]: { lista } } })
  assert.ok(r)
  assert.equal(ventanas.misPendientes(brayan).length, 1)

  // Luz contesta el de Brayan: no se marca (no es suyo).
  ventanas.teclear(luz, agente.id, '5', { texto: 'Sobre el pendiente «Confirmar las cuentas de Facebook de las vendedoras y si caro sigue activa»: no sé' })
  assert.equal(ventanas.misPendientes(brayan).length, 1)
  // Sin respuesta (solo el texto que deja «Ir»): no se marca.
  ventanas.teclear(brayan, agente.id, '5', { texto: 'Sobre el pendiente «Confirmar las cuentas de Facebook de las vendedoras y si caro sigue activa»: ' })
  assert.equal(ventanas.misPendientes(brayan).length, 1)
  // Brayan contesta: hecho al momento, y el agente recibe el cambio para el archivo.
  ventanas.teclear(brayan, agente.id, '5', { texto: 'Sobre el pendiente «Confirmar las cuentas de Facebook de las vendedoras y si caro sigue activa»: algunas están en mi PC y otras en la de Jeho' })
  assert.equal(ventanas.misPendientes(brayan).length, 0)
  assert.equal(ventanas.misPendientes(luz).length, 1, 'el de Luz sigue')
  const orden = ventanas.sync(agente, {}).ordenes.find((o) => o.tipo === 'tablero')
  assert.deepEqual(orden.cambio, { accion: 'estado', id: 'p1', estado: 'hecho', por: 'brayan' })
})
