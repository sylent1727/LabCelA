// 1.40.6: textos y grupos cambian solos con la ciudad de la semana (lo hace el bot; aquí se guarda y se muestra).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CAMPOS_CUENTA, limpiarAjustes } from '../src/bots.js'
import { SYSTEM_PLATICA } from '../src/bots-platica.js'
import { camposDonde, leerDonde, lineaDonde } from '../public/bots-grupos.js'

const esc = (t) => String(t).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
const U = (x) => `https://www.facebook.com/groups/${x}/`
const op = ['Nuevo Laredo', 'Aguascalientes', 'Tepic']
const cuenta = (g = {}) => ({ ciudades: { opciones: op, elegidas: op, esta: 'Nuevo Laredo', siguiente: 'Aguascalientes' }, grupos: { ciudad: 'Nuevo Laredo', usa: 1, solos: true, motivo: '', ultimas: [], lista: [{ url: U('nl'), nombre: 'Ventas <b>NLD', ciudad: 'Nuevo Laredo' }, { url: U('a'), nombre: 'Ags', ciudad: 'Aguascalientes' }, { url: U('x'), nombre: 'Bazar', ciudad: '' }], ...g } })

test('los grupos salen separados por ciudad, primero la de esta semana', () => {
  const html = camposDonde(cuenta(), { publicar_en: 'grupos', grupos_elegidos: [U('a'), U('x')] }, esc)
  const donde = ['Nuevo Laredo</strong><span class="tenue">, esta semana', 'Ventas &#60;b&#62;NLD', 'Aguascalientes</strong><span class="tenue">, desde el lunes', 'Tepic</strong>', 'no está en ningún grupo', 'no dice la ciudad', 'Bazar'].map((t) => html.indexOf(t))
  assert.ok(donde.every((n, i) => n > 0 && (!i || n > donde[i - 1])), JSON.stringify(donde))
  assert.match(html, /groups\/a\/" checked/)
  assert.match(html, /value="falta" selected/, 'marcado de antes, pero no se sabe de qué ciudad es')
  assert.match(camposDonde(cuenta(), { publicar_en: 'grupos', grupos_elegidos: [U('x')], grupos_ciudad: [`Tepic|${U('x')}`] }, esc), /value="Tepic" selected/)
  const { ciudad, ...viejo } = cuenta().grupos
  assert.doesNotMatch(camposDonde({ ...cuenta(), grupos: viejo }, { publicar_en: 'grupos' }, esc), /cambia solo|data-grupo-ciudad/, 'su PC todavía no lo sabe hacer')
})

test('se guarda la ciudad de los que no la dicen, y solo si algo cambió', () => {
  const form = (marcados, dichos) => ({ publicar_en: { value: 'grupos' }, textos_grupos: { value: 'uno' }, grupos_max_dia: { value: '1' },
    querySelectorAll: (q) => (/data-grupo\]/.test(q) ? marcados.map((value) => ({ value })) : dichos.map(([value, u]) => ({ value, dataset: { grupoCiudad: u } }))) })
  const a = { publicar_en: 'grupos', textos_grupos: ['uno'], grupos_elegidos: [U('x'), U('a')], grupos_ciudad: [`Tepic|${U('x')}`] }
  assert.deepEqual(leerDonde(form([U('a')], [['Tepic', U('x')], ['', U('y')]]), a), {}, 'en otro orden es lo mismo')
  assert.deepEqual(leerDonde(form([U('a')], [['*', U('x')]]), a), { grupos_ciudad: [`*|${U('x')}`] })
  assert.deepEqual(leerDonde(form([U('a')], [['', U('x')]]), a), { grupos_elegidos: [U('a')], grupos_ciudad: null })
  assert.deepEqual(leerDonde(form([], [['falta', U('x')]]), { ...a, grupos_elegidos: [U('x')], grupos_ciudad: [] }), {})
  assert.throws(() => leerDonde(form(Array.from({ length: 31 }, (_, i) => U(i)), []), a), /caben 30/)
  assert.deepEqual(limpiarAjustes(CAMPOS_CUENTA, { grupos_ciudad: [`Tepic|${U('x')}`] }), { grupos_ciudad: [`Tepic|${U('x')}`] })
})

test('la tarjeta y la IA lo saben', () => {
  assert.match(lineaDonde(cuenta(), { publicar_en: 'ensayo_grupos' }, esc, String), /Esta semana usa 1 grupo de Nuevo Laredo, elegidos por el bot/)
  assert.doesNotMatch(lineaDonde(cuenta(), { publicar_en: 'nada' }, esc, String), /Esta semana/)
  assert.match(SYSTEM_PLATICA, /grupos_segun_su_ciudad/)
})
