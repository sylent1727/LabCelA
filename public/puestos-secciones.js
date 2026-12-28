// Lo que puede ver cada puesto (1.41, src/secciones.js): los botones de Administración → Puestos y el menú de cada quien.
export const NOMBRES = { bots: 'Bots', bots_cambiar: 'Bots: contestar y hacer cambios', llamadas: 'Llamadas', whatsapp: 'WhatsApp', gastos: 'Gastos', navegador: 'Navegador', pc: 'Mi PC' }

export const elegidasDe = (p) => [...(p.secciones || []), ...(p.whatsapp ? ['whatsapp'] : [])]

export function chipsSecciones(p, esc) {
  const si = elegidasDe(p)
  return `<div class="puesto-grupo" data-secciones><small class="tenue">Qué puede ver este puesto</small>
    <div class="chips"><span class="chip si fijo" title="El Chat lo ve todo el equipo">Chat</span>${Object.entries(NOMBRES).map(([k, t]) =>
      `<button type="button" class="chip${si.includes(k) ? ' si' : ''}" data-seccion="${k}" aria-pressed="${si.includes(k)}"${k === 'bots_cambiar' && !si.includes('bots') ? ' hidden' : ''}>${esc(t)}</button>`).join('')}</div>
    <small class="tenue">Navegador y Mi PC también necesitan su casilla en Usuarios.</small></div>`
}

// Qué botones del menú se le muestran a esta persona. El servidor exige lo mismo.
export function menuDe(yo) {
  const ve = new Set(yo.secciones || [])
  const admin = ['admin', 'dev'].includes(yo.usuario.rol)
  return { chat: true, bots: ve.has('bots'), llamadas: ve.has('llamadas'), whatsapp: !!yo.whatsapp || !!yo.whatsapp_propio, gastos: ve.has('gastos'), navegador: ve.has('navegador'), pc: ve.has('pc'), ventanas: admin && !!yo.ventanas, admin, dev: yo.usuario.rol === 'dev' }
}
