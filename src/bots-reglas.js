// Reglas del negocio de los bots (1.40.5). Las lleva TODA instrucción a la IA que escriba o proponga algo para clientes
// (Mejora, Platicar y el borrador de mensajes); los bots tienen las mismas en btfb app/reglas.py. Lo que la IA proponga
// en contra se tira aquí, no solo se le pide.
export const REGLAS_NEGOCIO =
  'REGLAS DEL NEGOCIO (mandan sobre todo lo demás): ' +
  '1) NUNCA se dan precios, pagos ni mensualidades en números, ni en publicaciones ni por mensaje, aunque el cliente los pida o diga el modelo: se cotizan en sucursal. No propongas mostrarlos, confirmarlos ni compararlos. ' +
  '2) El único número permitido es el enganche, siempre «enganche desde $50»: nunca «$50 de enganche», «enganche de $50» ni «solo $50», porque según el equipo puede ser más. Es un buen atractivo: no propongas dejar de usarlo. ' +
  '3) El crédito SÍ es 100% aprobado con su INE y sin buró: se puede y conviene decirlo («crédito 100% aprobado», no «aprobación garantizada»). ' +
  '4) Pagos semanales accesibles, sin cantidad. Marcas: Samsung, Motorola, Redmi, Honor, Infinix y Tecno; sin prometer un modelo exacto, ni iPhone, ni seguro del equipo. ' +
  '5) Los equipos de liquidación sí llevan precio, pero esos los vende una persona: el bot todavía no, así que no los propongas ni copies sus precios. '

const plano = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ')
const MONTO = /(\bdesde )?(?:\$ ?(\d[\d.,]*)|\b(\d[\d.,]*) ?(?:pesos|mxn)\b)/g
const DINERO = '(?:precios?|pagos?(?: semanal(?:es)?)?|mensualidad(?:es)?|enganches?(?: y pagos?(?: semanal(?:es)?)?)?)'
const DAR_PRECIO = [
  new RegExp(`\\b${DINERO} (?:real(?:es)?|exactos?|final(?:es)?|confirmad[oa]s?|segun (?:el|cada) (?:modelo|equipo)|del (?:modelo|equipo)|de cada (?:modelo|equipo))\\b`),
  /\b(?:da|dale|des|dar|di|dile|decir|indica|indicar|indicale|muestra|mostrar|mostrando|menciona|mencionar|incluye|incluir|incluyendo|publica|publicar|confirma|confirmar|pon|poner|pasale|manda|mandale|comparte|compara|comparando) (?:claramente |primero |siempre |tambien )?(?:el |los |su |sus |un |la |las )?(?:precios?|costos?|mensualidad(?:es)?|cuanto cuesta)\b/,
]
const NIEGA = /\b(?:no|nunca|sin|evita|evitar|jamas|en lugar de|en vez de)\b/

export function traePrecio(texto) {
  for (const m of plano(texto).matchAll(MONTO)) if (!m[1] || (m[2] || m[3]).replace(/[.,]+$/, '').replace(/[.,]0+$/, '') !== '50') return true
  return false
}
// ¿Lo que propone la IA pide dar precios? Frase por frase: «nunca des precios» sí respeta la regla.
export function contraReglas(texto) {
  if (traePrecio(texto)) return true
  return plano(texto).split(/[.;,:\n]/).some((f) => !NIEGA.test(f) && !/sucursal/.test(f) && DAR_PRECIO.some((r) => r.test(f)))
}
// En «no usar» no se vale prohibir lo que el negocio sí dice.
const prohibeLoPermitido = (t) => /100 ?% ?aprobad|credito aprobado|desde \$ ?50/.test(plano(t))

// Ajustes propuestos por la IA (los de una persona no pasan por aquí). Regresa solo lo que respeta las reglas.
export function ajustesConReglas(ajustes) {
  const r = { ...ajustes }
  for (const k of ['enfoque', 'enfoque_mensajes']) if (typeof r[k] === 'string' && contraReglas(r[k])) delete r[k]
  for (const [k, malo] of [['evitar', prohibeLoPermitido], ['agregar_promociones', contraReglas], ['textos_grupos', contraReglas], ['respaldo_auto', contraReglas]]) {
    if (!Array.isArray(r[k])) continue
    r[k] = r[k].filter((x) => !malo(x))
    if (!r[k].length) delete r[k]
  }
  return r
}
