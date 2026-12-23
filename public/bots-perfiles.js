// Bots → Perfiles (1.39): agregar, cambiar de PC, quitar y volver a poner perfiles, y abrir Facebook en su PC.
// Se separa de app.js para poder probarse sin navegador: regresa HTML y lee formularios.
const ABRIR = {
  pendiente: 'Pedido: la ventana se abre en su PC en uno o dos minutos.',
  esperando: 'Se está abriendo en su PC.',
  abierto: 'Abierto en su PC: la persona ya puede entrar en esa ventana.',
  entro: 'Ya entró a Facebook.',
  sin_entrar: 'La ventana se cerró sin iniciar sesión.',
  error: 'No se pudo abrir.',
  vencido: 'La PC no lo abrió. Revisa que esté encendida y vuelve a intentar.',
}
const ESPERANDO = ['pendiente', 'esperando', 'abierto']
export const sabe = (pc, funcion) => !!pc?.funciones?.includes(funcion)

export function lineaAbrir(a, esc) {
  if (!a) return ''
  const mal = ['error', 'vencido', 'sin_entrar'].includes(a.estado)
  return `<p class="${mal ? 'bot-detalle' : 'tenue'}">${esc(ABRIR[a.estado] || '')}${a.detalle ? ` ${esc(a.detalle)}` : ''}</p>`
}

export function botonesPerfil(c, pc, abrir, esc) {
  const n = esc(c.nombre)
  const falta = sabe(pc, 'perfiles') ? '' : ' disabled title="La PC de este perfil todavía no instala esta función. Se actualiza sola."'
  return `<button type="button" data-perfil-abrir="${n}"${falta || (ESPERANDO.includes(abrir?.estado) ? ' disabled' : '')}>Abrir en su PC</button>
    <button type="button" data-perfil-quitar="${n}"${falta}>Quitar</button>`
}

export function listasPerfiles(d, esc, hace) {
  const llegan = (d.por_llegar || []).map((x) => `<div class="bot-tarjeta quieto"><div class="fila"><strong>${esc(x.cuenta)}</strong><span class="bot-chip">Esperando a su PC</span></div>
    <p class="tenue">Lo toma «${esc(x.pc)}» en su siguiente reporte. Después pulsa «Abrir en su PC» para que inicie sesión.</p>
    <div class="fila"><button type="button" data-perfil-quitar="${esc(x.cuenta)}">Quitar</button></div></div>`).join('')
  const quitados = d.quitados || []
  return {
    llegan,
    quitados: quitados.map((x) => `<li><div><strong>${esc(x.cuenta)}</strong><span class="tenue">${esc([x.pc, x.motivo, `lo quitó ${x.por || 'alguien'} ${hace(x.actualizado)}`].filter(Boolean).join(' · '))}</span></div><button type="button" data-perfil-volver="${esc(x.cuenta)}">Volver a poner</button></li>`).join(''),
    n: quitados.length,
  }
}

const opcionesPc = (pcs, actual, esc) => pcs.map((p) => `<option value="${esc(p.nombre)}"${p.nombre === actual ? ' selected' : ''}${sabe(p, 'perfiles') ? '' : ' disabled'}>${esc(p.nombre)}${sabe(p, 'perfiles') ? '' : ' (se está actualizando)'}</option>`).join('')

export function formAgregar(pcs, esc) {
  const lista = pcs.some((p) => sabe(p, 'perfiles'))
  return `<strong>Agregar un perfil</strong>
    ${lista ? '' : '<p class="bot-detalle">Ninguna PC tiene todavía esta función. Se actualizan solas; vuelve a intentar en un rato.</p>'}
    <label>Nombre de la persona<small class="tenue">Así se identifica aquí. Si hay dos iguales, agrega el apellido o la ciudad.</small><input name="nombre" maxlength="40" required autocomplete="off" placeholder="p. ej. María Tepic"></label>
    <label>Su nombre en Facebook<small class="tenue">Tal como sale en su perfil: con eso el bot reconoce sus propios mensajes.</small><input name="nombre_fb" maxlength="80" required autocomplete="off"></label>
    <label>Ciudad con la que empieza en Marketplace<small class="tenue">Cada lunes pasa a la siguiente. En «Editar» eliges entre cuáles rota.</small><select name="ciudad_marketplace">${CIUDADES.map((t) => `<option>${t}</option>`).join('')}</select></label>
    <label>PC donde trabaja<select name="pc" required>${opcionesPc(pcs, '', esc)}</select></label>
    <p class="tenue">Usa la cuenta real de una persona del equipo, con su permiso. Abrir otra cuenta para reemplazar una que Facebook dio de baja suele terminar igual. Después pulsa «Abrir en su PC»: ahí la persona escribe su contraseña. LabCel no la pide ni la guarda.</p>
    <div class="fila bots-botones"><button type="button" data-accion="cancelar">Cancelar</button><button class="primario" value="agregar"${lista ? '' : ' disabled'}>Agregar</button></div>`
}
export const leerAgregar = (f) => ({ nombre: f.nombre.value.trim(), pc: f.pc.value, ajustes: { nombre_fb: f.nombre_fb.value.trim(), ciudad_marketplace: f.ciudad_marketplace.value.trim() } })

// Ciudades (1.39.1): el perfil publica en una por semana y cada lunes pasa a la siguiente de las marcadas.
export const CIUDADES = ['Nuevo Laredo', 'Aguascalientes', 'Tepic']
export function lineaCiudad(c) {
  const x = c.ciudades
  if (!x) return c.ciudad || ''
  if (!x.esta) return 'cambia de ciudad cada día'
  return x.siguiente === x.esta ? `siempre en ${x.esta}` : `esta semana en ${x.esta}, el lunes en ${x.siguiente}`
}
export function campoCiudades(c, a, esc) {
  const x = c.ciudades
  if (!x) return `<label>Ciudad de Marketplace<input name="ciudad_marketplace" value="${esc(a.ciudad_marketplace || '')}"></label>`
  const marcadas = elegidasDe(c, a)
  return `<fieldset class="bots-ciudades"><legend>Ciudades de Marketplace</legend>
    <p class="tenue">Publica en una ciudad por semana y cada lunes pasa a la siguiente de las marcadas. Si marcas una sola, siempre publica en esa.</p>
    <div class="fila">${x.opciones.map((t) => `<label class="bot-casilla"><input type="checkbox" data-ciudad value="${esc(t)}"${marcadas.includes(t) ? ' checked' : ''}><span>${esc(t)}</span></label>`).join('')}</div>
    <label>Esta semana publica en<select name="ciudad_semana">${x.esta ? '' : '<option value="">La que menos se haya usado</option>'}${x.opciones.map((t) => `<option${t === x.esta ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label></fieldset>`
}
const elegidasDe = (c, a) => { const e = c.ciudades.opciones.filter((t) => (a.ciudades_marketplace || []).includes(t)); return e.length ? e : c.ciudades.opciones }
// Lo que cambió. ciudad_marketplace es con cuál EMPEZÓ la rotación: se calcula para que esta semana toque la elegida.
export function leerCiudades(f, c, a) {
  const x = c.ciudades
  if (!x) { const v = f.ciudad_marketplace.value.trim() || null; return v === (a.ciudad_marketplace || null) ? {} : { ciudad_marketplace: v } }
  const marcadas = [...f.querySelectorAll('[data-ciudad]:checked')].map((i) => i.value)
  if (!marcadas.length) throw new Error('Marca por lo menos una ciudad')
  const mismas = JSON.stringify(marcadas) === JSON.stringify(elegidasDe(c, a))
  const esta = f.ciudad_semana.value
  if (mismas && esta === x.esta) return {}
  const cambios = mismas ? {} : { ciudades_marketplace: marcadas.length === x.opciones.length ? null : marcadas }
  if (!esta) return cambios
  if (!marcadas.includes(esta)) throw new Error(`«${esta}» no está marcada. Elige para esta semana una de las ciudades marcadas.`)
  const n = marcadas.length
  return { ...cambios, ciudad_marketplace: marcadas[(((marcadas.indexOf(esta) - x.semana) % n) + n) % n] }
}

export function campoPc(c, pcs, esc) {
  if (pcs.length < 2) return ''
  const puede = sabe(pcs.find((p) => p.nombre === c.pc), 'perfiles')
  return `<label>PC donde trabaja<small class="tenue">${puede ? 'Si la cambias, hay que iniciar sesión otra vez en la PC nueva.' : 'Se puede cambiar cuando su PC se actualice.'}</small><select name="pc"${puede ? '' : ' disabled'}>${opcionesPc(pcs, c.pc, esc)}</select></label>`
}

export function formQuitar(c, esc) {
  return `<strong>Quitar «${esc(c.nombre_fb || c.nombre)}»</strong>
    <p>El bot deja de abrir su Facebook y ya no cuenta en los avisos. No se borra nada: sus mensajes y su sesión se quedan, y puedes volver a ponerlo cuando quieras.</p>
    <label>Motivo (opcional)<input name="motivo" maxlength="200" autocomplete="off" value="${c.estado === 'inhabilitada' ? 'Facebook dio de baja la cuenta' : ''}"></label>
    <div class="fila bots-botones"><button type="button" data-accion="cancelar">Cancelar</button><button class="primario" value="quitar">Quitar</button></div>`
}
