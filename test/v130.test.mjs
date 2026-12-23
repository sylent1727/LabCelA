// 1.30: hablar con una ventana desde el Chat. Es pantalla (usa las mismas rutas de Ventanas, ya probadas en
// v117/v1171); aquí se revisa que las piezas existan y estén conectadas. Revisión a mano: servidor de prueba en el navegador.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
const css = fs.readFileSync(new URL('../public/estilo.css', import.meta.url), 'utf8')

test('el Chat tiene la lista de ventanas y el lugar donde se abre la ventana', () => {
  assert.match(html, /<details id="ventanas-lateral"[^>]*hidden/)
  assert.match(html, /id="ventanas-filtro"/)
  // El lugar para la ventana va dentro del panel del Chat.
  const chat = html.slice(html.indexOf('<section id="p-chat"'), html.indexOf('</section>', html.indexOf('<section id="p-chat"')))
  assert.match(chat, /id="chat-ventana"/)
  assert.match(css, /#p-chat\.en-ventana \.chat-col > :not\(#chat-ventana\) \{ display: none !important; \}/)
  // Con muchas ventanas (25+) los botones no se aplastan: conservan su alto y la lista se desplaza (1.30.1).
  assert.match(css, /\.ventanas-lateral #ventanas-lista > \* \{ flex-shrink: 0; \}/)
  assert.match(app, /const desplazado = centro\.scrollTop/)
})

test('la vista se muda al Chat y regresa a Ventanas; una sola vuelta de lectura', () => {
  assert.match(app, /function abrirVentanaEnChat\(/)
  assert.match(app, /function devolverVistaVentana\(/)
  assert.match(app, /const vtVisible = \(\) => !\$\('#p-ventanas'\)\.hidden \|\| \(!!vt\.enChat && !\$\('#p-chat'\)\.hidden\)/)
  assert.match(app, /while \(vt\.ronda === ronda && vt\.agente === agente/)
  // Abrir una conversación, una nueva o un asistente sale de la ventana.
  for (const f of ['async function abrirConv(id) {', "$('#nueva').addEventListener('click', async () => {", 'async function nuevaConAsistente(a) {'])
    assert.match(app.slice(app.indexOf(f), app.indexOf(f) + 120), /if \(vt\.enChat\) devolverVistaVentana\(\)/, f)
  // La lista sale de /api/ventanas (solo lo que la persona puede ver) y solo si tiene ventanas.
  assert.match(app, /if \(!yo\?\.ventanas\) \{\s*caja\.hidden = true/)
  assert.match(app, /pintarAsistentesLateral\(\)\s*pintarVentanasLateral\(\)/)
})
