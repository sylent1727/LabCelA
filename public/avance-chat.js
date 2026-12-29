// El avance de una pregunta en el Chat (1.54.1): un solo renglón que dice en palabras qué se está haciendo y se quita al llegar
// la respuesta. Los nombres de las herramientas y sus datos no le sirven a quien pregunta.
const HACE = [
  [/^api_/, (a) => `Consultando ${a.conector ? `«${a.conector}»` : 'los datos de la empresa'}…`],
  [/^whatsapp_/, () => 'Revisando WhatsApp…'],
  [/^navegador_/, () => 'Usando el navegador…'],
  [/^pc_/, () => 'Usando tu computadora…'],
  [/^web_/, () => 'Buscando en internet…'],
  [/imagen/, () => 'Haciendo la imagen…'],
  [/^(ventanas_|consultar_asistente|proponer_solicitud)/, () => 'Buscando en el trabajo del equipo…'],
  [/^(archivo|ticket|carpeta)/, () => 'Leyendo archivos…'],
  [/^(conocimiento|buscar_conocimiento)/, () => 'Buscando en el conocimiento de la empresa…'],
  [/^tarea/, () => 'Viendo tus tareas…'],
]
const TECNICO = /^(Modo ahorro|Clasificando|Pensando|Trabajando|Contestando|Decidió|Paso )/i

// Regresa el texto, o '' si ese aviso no cambia lo que se ve.
export function fraseDeAvance(ev) {
  if (ev.tipo === 'estado') return TECNICO.test(ev.texto || '') ? '' : String(ev.texto || '')
  if (ev.tipo === 'plan') return 'Repartiendo el trabajo…'
  if (ev.tipo !== 'herramienta') return ''
  const conector = /"conector":"([^"]{1,40})"/.exec(ev.args || '')?.[1]
  return HACE.find(([rx]) => rx.test(ev.nombre))?.[1]({ conector }) || 'Trabajando en eso…'
}

// Se queda siempre hasta abajo mientras llega lo nuevo; si la persona sube a leer, no la mueve hasta que vuelva a bajar.
export function seguirAbajo(caja) {
  let pegado = true
  let alto = 0
  const bajar = () => pegado && (caja.scrollTop = caja.scrollHeight)
  caja.addEventListener('scroll', () => {
    // Si lo que cambió fue el alto (llegó texto o cargó una foto), no fue la persona la que se movió.
    if (caja.scrollHeight === alto) pegado = alto - caja.scrollTop - caja.clientHeight < 80
    alto = caja.scrollHeight
  }, { passive: true })
  const alCambiar = () => (bajar(), (alto = caja.scrollHeight))
  new MutationObserver(alCambiar).observe(caja, { childList: true, subtree: true, characterData: true })
  caja.addEventListener('load', alCambiar, true)
  new ResizeObserver(bajar).observe(caja) // la caja de escribir creció, o se abrió algo a un lado
  return { ya: () => ((pegado = true), alCambiar()) }
}
