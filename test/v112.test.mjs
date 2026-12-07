// v1.12: la IA ve la pantalla de la PC y usa sus apps con clic y teclado (estilo cowork). No gasta: no usa modelos.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { HERRAMIENTAS, herramientasPara } from '../src/herramientas.js'

const require = createRequire(import.meta.url)
const pantalla = require('../agente-pc/pantalla.js')
const { ejecutar } = require('../agente-pc/agente-pc.js')
const h = (n) => HERRAMIENTAS.find((x) => x.nombre === n)

test('teclas: nombres al componente de Windows y a key code (Mac)', () => {
  assert.deepEqual(pantalla._teclaWin('Enter'), { tecla: 'enter', mods: [] })
  assert.deepEqual(pantalla._teclaWin('Control+a'), { tecla: 'a', mods: ['control'] })
  assert.deepEqual(pantalla._teclaWin('ControlOrMeta+S'), { tecla: 's', mods: ['control'] })
  assert.deepEqual(pantalla._teclaWin('Shift+Tab'), { tecla: 'tab', mods: ['shift'] })
  assert.deepEqual(pantalla._teclaWin('Alt+F4'), { tecla: 'f4', mods: ['alt'] })
  assert.throws(() => pantalla._teclaWin('Hiper+a'), /Modificador/)
  assert.throws(() => pantalla._teclaWin('Patata'), /Tecla no válida/)
  assert.deepEqual(pantalla._teclaMac('ControlOrMeta+c'), { letra: 'c', mods: ['command down'] })
  assert.deepEqual(pantalla._teclaMac('ArrowDown'), { codigo: 125, mods: [] })
})

test('captura de Windows: la imagen se reduce a 1366 de ancho y sale como PNG válido', async () => {
  const zlib = await import('node:zlib')
  // Pantalla falsa de 2732x4 en BGRA: mitad izquierda roja, mitad derecha azul.
  const ancho = 2732, alto = 4, paso = ancho * 4
  const bgra = Buffer.alloc(paso * alto)
  for (let y = 0; y < alto; y++) for (let x = 0; x < ancho; x++) bgra.set(x < ancho / 2 ? [0, 0, 255, 255] : [255, 0, 0, 255], y * paso + x * 4)
  const r = pantalla._pngReducido(bgra, ancho, alto, paso)
  assert.deepEqual([r.ancho, r.alto, r.escala], [1366, 2, 2])
  assert.deepEqual([...r.png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  assert.equal(r.png.readUInt32BE(16), 1366)
  // Los datos se descomprimen y el primer punto es rojo, el último azul.
  const ini = r.png.indexOf('IDAT') + 4
  const filas = zlib.inflateSync(r.png.subarray(ini, ini + r.png.readUInt32BE(ini - 8)))
  assert.deepEqual([...filas.subarray(1, 4)], [255, 0, 0])
  assert.deepEqual([...filas.subarray(1366 * 3 - 2, 1366 * 3 + 1)], [0, 0, 255])
})

test('agente: en solo lectura puede ver pero no dar clic ni escribir; «confirmar» pregunta antes del clic', async () => {
  assert.match((await ejecutar({ tipo: 'clic', x: 1, y: 1 }, { soloLectura: true })).error, /solo lectura/)
  assert.match((await ejecutar({ tipo: 'teclear', texto: 'x' }, { soloLectura: true })).error, /solo lectura/)
  const preguntas = []
  const r = await ejecutar({ tipo: 'clic', x: 5, y: 6, nombre: 'Guardar' }, { confirmar: async (d) => (preguntas.push(d), false) })
  assert.match(r.error, /no lo permitió/)
  assert.match(preguntas[0], /clic en tu pantalla sobre «Guardar» \(5, 6\)/)
})

// PC falsa: contesta como el agente y anota las órdenes.
function pcFalsa(foto) {
  const ordenes = []
  return {
    ordenes,
    ctx: (lector = null) => ({
      usuario: { id: 42 },
      lector,
      puente: { enviar: async (_id, o) => (ordenes.push(o), o.tipo === 'pantalla' ? { ...foto, ...(o.imagen ? { imagen: Buffer.from('jpeg').toString('base64'), escala: 1.5 } : {}) } : { salida: 'ok' }) },
    }),
  }
}
const FOTO = {
  ventana: 'Chat con Ana',
  app: 'WhatsApp',
  ancho: 1920,
  alto: 1080,
  elementos: [
    { t: 'Edit', n: 'Escribe un mensaje', x: 900, y: 1000, p: false },
    { t: 'Button', n: 'Enviar', x: 1880, y: 1000, p: false },
    { t: 'Edit', n: 'Contraseña', x: 500, y: 300, p: true },
  ],
}

test('pc_ver_pantalla: lista [pN] con posición; describir usa al lector con la escala', async () => {
  const pc = pcFalsa(FOTO)
  const pistas = []
  const lector = { leer: async (_u, nombre, buf, { pista }) => (pistas.push({ nombre, buf, pista }), { texto: 'Se ve WhatsApp con el chat de Ana.' }) }
  const t = await h('pc_ver_pantalla').ejecutar({ ventana: 'whats', describir: true }, pc.ctx(lector))
  assert.deepEqual(pc.ordenes[0], { tipo: 'pantalla', imagen: true, ventana: 'whats' })
  assert.match(t, /App: WhatsApp · Ventana: Chat con Ana/)
  assert.match(t, /\[p1\] Edit "Escribe un mensaje" \(900,1000\)/)
  assert.match(t, /\[p3\] Edit "Contraseña" \(campo de contraseña: NO escribas aquí\)/)
  assert.match(t, /Lo que se ve en la captura:\nSe ve WhatsApp/)
  assert.equal(pistas[0].nombre, 'pantalla.jpg')
  assert.match(pistas[0].pista, /multiplica sus coordenadas por 1\.5/)
})

test('pc_clic / pc_teclear / pc_tecla: [pN] a posición, piden el sí en lo delicado y no escriben contraseñas', async () => {
  const pc = pcFalsa(FOTO)
  const ctx = pc.ctx()
  await h('pc_ver_pantalla').ejecutar({}, ctx)

  // Clic en el campo: sin aprobación. En «Enviar»: con aprobación.
  assert.equal(await h('pc_clic').peligro({ ref: 'p1' }, ctx), null)
  assert.match(await h('pc_clic').peligro({ ref: 'p2' }, ctx), /Clic en «Enviar» en WhatsApp/)
  // Por coordenadas cerca de «Enviar» también lo reconoce; lejos de todo, en una app de mensajes, también pide el sí.
  assert.match(await h('pc_clic').peligro({ x: 1870, y: 995 }, ctx), /«Enviar»/)
  assert.match(await h('pc_clic').peligro({ x: 50, y: 50 }, ctx), /Clic en la posición \(50, 50\) en WhatsApp/)
  await assert.rejects(h('pc_clic').peligro({ ref: 'p99' }, ctx), /No existe p99/)

  assert.match(await h('pc_clic').ejecutar({ ref: 'p1', doble: true }, ctx), /Clic hecho en «Escribe un mensaje»/)
  assert.deepEqual(pc.ordenes.at(-1), { tipo: 'clic', x: 900, y: 1000, boton: 'left', veces: 2, nombre: 'Escribe un mensaje' })

  // Escribir sí; escribir + Enter en WhatsApp pide el sí (puede mandar el mensaje).
  assert.equal(await h('pc_teclear').peligro({ texto: 'hola' }, ctx), null)
  assert.match(await h('pc_teclear').peligro({ texto: 'hola', enter: true }, ctx), /puede enviar un mensaje/)
  assert.match(await h('pc_teclear').peligro({ texto: 'hola\nadiós' }, ctx), /puede enviar un mensaje/)
  await h('pc_teclear').ejecutar({ texto: 'hola', enter: true }, ctx)
  assert.deepEqual(pc.ordenes.slice(-2), [{ tipo: 'teclear', texto: 'hola' }, { tipo: 'tecla', tecla: 'Enter' }])
  assert.match(await h('pc_tecla').peligro({ tecla: 'Enter' }, ctx), /Presionar Enter en WhatsApp/)
  assert.equal(await h('pc_tecla').peligro({ tecla: 'Control+a' }, ctx), null)

  // Después de dar clic en un campo de contraseña, no escribe.
  await h('pc_clic').ejecutar({ ref: 'p3' }, ctx)
  await assert.rejects(h('pc_teclear').ejecutar({ texto: 'secreta' }, ctx), /campo de contraseña/)

  // En una app que no es de mensajes, Enter no pide el sí; Shift+Delete sí.
  const pc2 = pcFalsa({ ...FOTO, app: 'notepad', ventana: 'Sin título - Bloc de notas' })
  const ctx2 = { ...pc2.ctx(), usuario: { id: 43 } }
  await h('pc_ver_pantalla').ejecutar({}, ctx2)
  assert.equal(await h('pc_tecla').peligro({ tecla: 'Enter' }, ctx2), null)
  assert.match(await h('pc_tecla').peligro({ tecla: 'Shift+Delete' }, ctx2), /puede borrar/)
})

test('las herramientas de pantalla van en el grupo pc (solo con permiso de PC)', () => {
  const nombres = (u) => herramientasPara(u, ['pc']).map((x) => x.nombre)
  assert.ok(['pc_ver_pantalla', 'pc_clic', 'pc_teclear', 'pc_tecla', 'pc_rueda'].every((n) => nombres({ puede_pc: true }).includes(n)))
  assert.deepEqual(nombres({ puede_pc: false }), [])
})

// Windows real: abre una ventana propia de prueba, la ve, da clic en su campo, escribe y presiona su botón.
// Mueve el ratón unos segundos. Solo corre con MESA_PRUEBA_PANTALLA=1.
// El script de la ventana de prueba va en un archivo .ps1 visible (con BOM para que PowerShell 5 lea los acentos).
function escribirScript(texto) {
  const archivo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-ventana-')), 'ventana.ps1')
  fs.writeFileSync(archivo, '﻿' + texto, 'utf8')
  return archivo
}

test('pantalla real en Windows: ver, clic, escribir y botón en una ventana de prueba', { skip: process.platform !== 'win32' || process.env.MESA_PRUEBA_PANTALLA !== '1' }, async () => {
  const salida = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'labcel-pantalla-')), 'salida.txt')
  // Ventana WPF (como las apps modernas, se describe sola a la accesibilidad de Windows).
  const form = [
    'Add-Type -AssemblyName PresentationFramework',
    '$f = New-Object System.Windows.Window',
    "$f.Title = 'LabCel prueba pantalla'; $f.Topmost = $true; $f.WindowStartupLocation = 'CenterScreen'; $f.Width = 460; $f.Height = 220",
    '$p = New-Object System.Windows.Controls.StackPanel; $p.Margin = 20',
    "$c = New-Object System.Windows.Controls.TextBox; [System.Windows.Automation.AutomationProperties]::SetName($c, 'Caja'); $c.Height = 28",
    "$b = New-Object System.Windows.Controls.Button; $b.Content = 'Listo'; $b.Width = 140; $b.Height = 40; $b.Margin = '0,20,0,0'",
    '$b.Add_Click({ [IO.File]::WriteAllText($env:SALIDA, $c.Text, (New-Object System.Text.UTF8Encoding $false)); $f.Close() })',
    '[void]$p.Children.Add($c); [void]$p.Children.Add($b); $f.Content = $p',
    '[void]$f.ShowDialog()',
  ].join('\n')
  const hijo = spawn('powershell.exe', ['-NoProfile', '-STA', '-File', escribirScript(form)], { env: { ...process.env, SALIDA: salida } })
  try {
    let foto = null
    // Espera a que la ventana muestre ya su campo y su botón (al abrir tarda un momento).
    const lista = (f) => f && f.elementos.some((e) => e.t === 'Edit') && f.elementos.some((e) => e.t === 'Button')
    for (let i = 0; i < 40 && !lista(foto); i++) {
      foto = await pantalla.ver({ ventana: 'LabCel prueba pantalla' }).catch((e) => {
        if (/antivirus|componente/.test(e.message)) throw e
        return null
      })
      if (!lista(foto)) await new Promise((r) => setTimeout(r, 250))
    }
    assert.ok(foto, 'se ve la ventana de prueba')
    assert.equal(foto.ventana, 'LabCel prueba pantalla')
    const caja = foto.elementos.find((e) => e.t === 'Edit')
    const boton = foto.elementos.find((e) => e.t === 'Button' && e.n === 'Listo')
    assert.ok(caja && boton, JSON.stringify(foto.elementos))

    const texto = 'Hola ñandú (1+1) {x} 50%'
    await pantalla.clic(caja)
    await pantalla.texto(texto)
    await pantalla.clic(boton)
    for (let i = 0; i < 40 && !fs.existsSync(salida); i++) await new Promise((r) => setTimeout(r, 100))
    assert.equal(fs.readFileSync(salida, 'utf8'), texto)

    const c = await pantalla.captura()
    assert.equal(c.formato, 'png')
    assert.ok(c.ancho <= 1366 && Buffer.from(c.imagen, 'base64')[1] === 0x50, 'captura PNG reducida')
  } finally {
    hijo.kill()
    pantalla.cerrar()
  }
})
