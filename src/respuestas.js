// Respuestas guardadas: las preguntas de siempre (precios, horarios, garantías, políticas) con la respuesta oficial.
// Un administrador la escribe una vez; si alguien pregunta lo mismo, se contesta SIN IA (gratis, al instante y
// siempre igual). Si se parece pero no tanto, va como contexto para que la IA la use.
//
// La comparación es por palabras clave (sin acentos, sin palabras de relleno, plurales simples), sin modelo:
//   puntaje = 2·comunes / (claves de la guardada + claves de la pregunta)   (coeficiente de Dice)
//   ≥ UMBRAL_DIRECTA  → se contesta con la guardada
//   ≥ UMBRAL_PARECIDA → se le pasa a la IA como «respuesta oficial»

export const UMBRAL_DIRECTA = 0.8
export const UMBRAL_PARECIDA = 0.45
const MAX_PREGUNTA_DIRECTA = 220 // una pregunta muy larga casi siempre pide algo más que la respuesta guardada

const RELLENO = new Set(
  `a al ante aqui asi bien bueno cada como con cual cuales cuando de del donde dime e el ella ellos en entonces era es esa ese eso esta este esto estoy fue ha hay hola la las le les lo los me mi mis mucho muy necesito ni no nos o oye para pero podria podrias por porfa porque puede puedes puedo que quien quiero saber se segun ser si sin sobre su sus tambien te tengo ti tiene tienen tu tus un una unas uno unos usted ustedes y ya yo favor gracias buenas buenos dias tardes noches cuanto cuanta cuantos cuantas`.split(
    /\s+/,
  ),
)

export function normalizar(texto) {
  return String(texto || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9ñ]+/g, ' ')
    .trim()
}

// Plural simple: «garantias» → «garantia», «celulares» → «celular». Basta para comparar.
const raiz = (p) => (p.length > 5 && p.endsWith('es') ? p.slice(0, -2) : p.length > 3 && p.endsWith('s') ? p.slice(0, -1) : p)

export function claves(texto) {
  return new Set(
    normalizar(texto)
      .split(' ')
      .filter((p) => p.length > 1 && !RELLENO.has(p))
      .map(raiz),
  )
}

// Cuánto se parecen dos textos: dice (las dos se parecen entre sí) y cobertura (cuántas claves de «a» están en «b»).
function comparar(a, b) {
  const ka = a instanceof Set ? a : claves(a)
  const kb = b instanceof Set ? b : claves(b)
  if (!ka.size || !kb.size) return { dice: 0, cobertura: 0, comunes: 0 }
  let comunes = 0
  for (const p of ka) if (kb.has(p)) comunes++
  return { dice: (2 * comunes) / (ka.size + kb.size), cobertura: comunes / ka.size, comunes }
}

export function puntaje(a, b) {
  return comparar(a, b).dice
}

const frasesDe = (r) => [r.pregunta, ...String(r.variantes || '').split('\n')].map((s) => s.trim()).filter(Boolean)

// Las que puede usar esta persona: las de todos y las de sus puestos. usuario = null → todas (para probar).
function visibles(db, usuario) {
  if (!usuario)
    return db.prepare('SELECT * FROM respuestas_guardadas WHERE activa = 1').all()
  return db
    .prepare(
      `SELECT * FROM respuestas_guardadas WHERE activa = 1 AND (puesto_id IS NULL OR puesto_id IN
         (SELECT puesto_id FROM puesto_miembros WHERE usuario_id = ?))`,
    )
    .all(usuario.id)
}

// { directa: la que contesta sola (o null), parecidas: hasta 3 para dar como contexto }
export function buscarGuardadas(db, usuario, texto) {
  const kt = claves(texto)
  if (!kt.size) return { directa: null, parecidas: [] }
  const evaluadas = visibles(db, usuario)
    .map((r) => {
      let mejor = { dice: 0, cobertura: 0, comunes: 0 }
      let frase = r.pregunta
      for (const f of frasesDe(r)) {
        const c = comparar(claves(f), kt)
        if (c.dice > mejor.dice || (c.dice === mejor.dice && c.cobertura > mejor.cobertura)) [mejor, frase] = [c, f]
      }
      // Parecida: se parecen en conjunto, o la pregunta trae casi todas las claves de la guardada (y pide algo más).
      const parecida = mejor.dice >= UMBRAL_PARECIDA || (mejor.comunes >= 2 && mejor.cobertura >= 0.6)
      return { id: r.id, pregunta: r.pregunta, respuesta: r.respuesta, frase, puntaje: Number(mejor.dice.toFixed(3)), cobertura: mejor.cobertura, parecida }
    })
    .filter((r) => r.parecida)
    .sort((a, b) => b.puntaje - a.puntaje || b.cobertura - a.cobertura)
    .map(({ parecida, cobertura, ...r }) => r)
  const primera = evaluadas[0]
  // Si dos guardadas distintas empatan arriba, no se adivina: que decida la IA con las dos.
  const empate = primera && evaluadas[1] && evaluadas[1].puntaje === primera.puntaje
  const directa = primera && primera.puntaje >= UMBRAL_DIRECTA && !empate && String(texto).length <= MAX_PREGUNTA_DIRECTA ? primera : null
  return { directa, parecidas: directa ? [] : evaluadas.slice(0, 3) }
}

export function anotarUso(db, id) {
  db.prepare("UPDATE respuestas_guardadas SET usos = usos + 1, ultimo_uso = datetime('now') WHERE id = ?").run(id)
}

// Texto para el contexto de la IA cuando hay guardadas parecidas.
export function bloqueGuardadas(parecidas) {
  if (!parecidas.length) return ''
  return (
    'Respuestas OFICIALES guardadas por la empresa (si alguna contesta la petición, úsala tal cual; si no aplica, ignórala):\n' +
    parecidas.map((r) => `P: ${r.pregunta}\nR: ${r.respuesta.slice(0, 1500)}`).join('\n---\n')
  )
}

export function listarGuardadas(db) {
  return db
    .prepare(
      `SELECT r.*, p.nombre AS puesto FROM respuestas_guardadas r LEFT JOIN puestos p ON p.id = r.puesto_id
       ORDER BY r.activa DESC, r.usos DESC, r.pregunta`,
    )
    .all()
    .map((r) => ({ ...r, activa: !!r.activa }))
}

export function guardarRespuesta(db, datos, usuarioId = null) {
  const pregunta = String(datos.pregunta || '').replace(/\s+/g, ' ').trim()
  const respuesta = String(datos.respuesta || '').trim()
  const variantes = String(datos.variantes || '')
    .split('\n')
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 20)
    .join('\n')
  if (pregunta.length < 3 || pregunta.length > 300) throw new Error('La pregunta debe tener entre 3 y 300 caracteres')
  if (!claves(pregunta).size) throw new Error('La pregunta necesita al menos una palabra clave (p. ej. «horario», «garantía»)')
  if (!respuesta || respuesta.length > 4000) throw new Error('La respuesta debe tener entre 1 y 4,000 caracteres')
  const puesto = datos.puesto_id ? Number(datos.puesto_id) : null
  if (puesto && !db.prepare('SELECT id FROM puestos WHERE id = ?').get(puesto)) throw new Error('Ese puesto no existe')
  const activa = datos.activa === false ? 0 : 1
  const id = Number(datos.id) || null
  if (id) {
    const r = db
      .prepare(
        `UPDATE respuestas_guardadas SET pregunta = ?, variantes = ?, respuesta = ?, puesto_id = ?, activa = ?,
         actualizado = datetime('now') WHERE id = ?`,
      )
      .run(pregunta, variantes, respuesta, puesto, activa, id)
    if (!r.changes) throw new Error('No existe')
    return id
  }
  return Number(
    db
      .prepare('INSERT INTO respuestas_guardadas (pregunta, variantes, respuesta, puesto_id, activa, creado_por) VALUES (?, ?, ?, ?, ?, ?)')
      .run(pregunta, variantes, respuesta, puesto, activa, usuarioId).lastInsertRowid,
  )
}

export function borrarRespuesta(db, id) {
  const r = db.prepare('DELETE FROM respuestas_guardadas WHERE id = ?').run(Number(id))
  if (!r.changes) throw new Error('No existe')
}
