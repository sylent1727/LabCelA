// Lo que puede ver cada puesto o cada persona (1.41 y 1.46, src/secciones.js): los botones de Administración y el menú de cada quien.
export const NOMBRES = { bots: 'Bots', bots_cambiar: 'Bots: contestar y hacer cambios', llamadas: 'Llamadas', tareas: 'Mis tareas', whatsapp: 'WhatsApp', gastos: 'Gastos', navegador: 'Navegador', pc: 'Mi PC' }

export const elegidasDe = (p) => [...(p.secciones || []), ...(p.whatsapp ? ['whatsapp'] : [])]

export function chipsSecciones(p, esc) {
  const si = elegidasDe(p)
  return `<div class="puesto-grupo" data-secciones><small class="tenue">Qué puede ver este puesto</small>
    <div class="chips"><span class="chip si fijo" title="El Chat lo ve todo el equipo">Chat</span>${Object.entries(NOMBRES).map(([k, t]) =>
      `<button type="button" class="chip${si.includes(k) ? ' si' : ''}" data-seccion="${k}" aria-pressed="${si.includes(k)}"${k === 'bots_cambiar' && !si.includes('bots') ? ' hidden' : ''}>${esc(t)}</button>`).join('')}</div>
    <small class="tenue">Navegador y Mi PC también necesitan su casilla en Usuarios.</small></div>`
}

// Los mismos botones para UNA persona (Administración → Usuarios). Aquí Navegador y Mi PC son también su permiso.
export function chipsPersona(u, esc) {
  const v = u.vista
  if (['admin', 'dev'].includes(u.rol)) {
    return `<div data-ve><small class="tenue">Un admin ve todo el menú.</small><div class="chips">${['navegador', 'pc'].map((k) => chip(k, v.secciones.includes(k), u)).join('')}</div></div>`
  }
  const de = v.propias ? 'Elegido para esta persona' : v.puestos.length ? `Según su puesto: ${v.puestos.map(esc).join(', ')}` : 'Lo de siempre (sin puesto)'
  return `<div data-ve><small class="tenue">${de}</small><div class="chips"><span class="chip si fijo" title="El Chat lo ve todo el equipo">Chat</span>${Object.keys(NOMBRES).filter((k) => k !== 'whatsapp').map((k) =>
    chip(k, v.secciones.includes(k), u, k === 'bots_cambiar' && !v.secciones.includes('bots'))).join('')}</div>${
    v.propias ? `<button type="button" class="enlace" data-ve-puesto>${v.puestos.length ? 'Volver a lo de su puesto' : 'Volver a lo de siempre'}</button>` : ''}</div>`
}
const chip = (k, si, u, oculto = false) => `<button type="button" class="chip${si ? ' si' : ''}" data-ver="${k}" aria-pressed="${si}"${oculto ? ' hidden' : ''}>${NOMBRES[k]}${k === 'pc' && u.pc_conectada ? ' (conectada)' : ''}</button>`

// Qué botones del menú se le muestran a esta persona. El servidor exige lo mismo.
export function menuDe(yo) {
  const ve = new Set(yo.secciones || [])
  const admin = ['admin', 'dev'].includes(yo.usuario.rol)
  return { chat: true, bots: ve.has('bots'), llamadas: ve.has('llamadas'), tareas: ve.has('tareas'), whatsapp: admin || !!yo.whatsapp || !!yo.whatsapp_propio, gastos: ve.has('gastos'), navegador: ve.has('navegador'), pc: ve.has('pc'), ventanas: admin && !!yo.ventanas, admin, dev: yo.usuario.rol === 'dev' }
}
