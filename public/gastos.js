// Gastos (1.36, src/gastos.js): cuánto va hoy, en la semana y en el mes, en qué y quién. Quien tenga Gastos en su puesto lo ve; el aviso lo pone un admin.
export function iniciarGastos({ api, $, esc, esAdmin }) {
  const dinero = (n) => (n > 0 && n < 0.01 ? 'menos de $0.01' : `$${Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
  const dia = (d, largo) => new Date(`${d}T12:00:00`).toLocaleDateString('es-MX', largo ? { weekday: 'long', day: 'numeric', month: 'long' } : { day: 'numeric', month: 'short' })

  const cuantas = (n) => `${n} ${n === 1 ? 'vez' : 'veces'}`
  function barras(lista) {
    const max = Math.max(...lista.map((x) => x.mes), 0)
    return lista.map((x) => `<div class="g-fila"><span>${esc(x.nombre)}</span><span class="g-riel"><span style="width:${max ? Math.max(1, (x.mes / max) * 100) : 0}%"></span></span><strong>${dinero(x.mes)}</strong></div>`).join('')
  }
  const tabla = (titulo, lista) => (lista.length ? `<table class="bot-tabla g-tabla"><thead><tr><th>${titulo}</th><th>Hoy</th><th>7 días</th><th>Este mes</th><th>Veces en el mes</th></tr></thead><tbody>${lista.map((x) => `<tr><td>${esc(x.nombre)}</td><td>${dinero(x.hoy)}</td><td>${dinero(x.semana)}</td><td>${dinero(x.mes)}</td><td>${x.llamadas}</td></tr>`).join('')}</tbody></table>` : '')

  function frase(g) {
    if (g.aviso_mes && g.mes >= g.aviso_mes) return [`Este mes ya se pasó de los ${dinero(g.aviso_mes)} que pusiste`, `Van ${dinero(g.mes)}. Nada se detiene solo: es un aviso.`]
    if (g.aviso_mes && g.parte_mes >= 80) return [`El gasto se acerca a los ${dinero(g.aviso_mes)} del mes`, `Van ${dinero(g.mes)}, el ${g.parte_mes}%.`]
    if (!g.mes) return ['Este mes todavía no hay gasto de IA', 'Lo que va en el plan de Codex o Claude no se cobra por uso.']
    return [`Este mes van ${dinero(g.mes)} de IA`, g.aviso_mes ? `Es el ${g.parte_mes}% de los ${dinero(g.aviso_mes)} que pusiste como aviso.` : 'Puedes poner un aviso para que LabCel te diga cuando se acerque a una cantidad.']
  }

  // El crédito mensual que ya viene en los planes de Claude y ChatGPT: lo que no se use se pierde.
  const creditos = (lista) => (lista?.length ? `<div class="tarjeta"><strong>Crédito mensual de los planes</strong><p class="tenue">Ya viene pagado en los planes de Claude y ChatGPT, y lo que no se usa se pierde cuando se renueva.</p>
    ${lista.map((x) => `<div class="g-fila"><span>${esc(x.nombre)}</span><span class="g-riel"><span style="width:${x.usd ? Math.min(100, (x.gastado / x.usd) * 100) : 0}%"></span></span><strong>${dinero(x.gastado)} de ${dinero(x.usd)}</strong></div>
      <p class="tenue">${x.sin_saldo ? 'La cuenta dice que no tiene crédito ahora. LabCel vuelve a intentar solo cada 6 horas.' : x.error ? `Ahora no contesta: ${esc(x.error)}` : x.renueva ? `Se renueva el ${dia(x.renueva)}.` : 'Cuenta los últimos 31 días. Se renueva solo.'}</p>`).join('')}</div>` : '')
  // Qué IA contesta ahora y, si el crédito mensual no se está usando, por qué (1.40.4: lo ve cualquier administrador).
  const cualIa = (ia, lista) => {
    if (!ia || lista?.length) return ''
    const porque = !ia.gestor?.hay ? 'El crédito mensual de Claude no se está usando: este servidor no encuentra el programa que lo reparte (el gestor de IAs).'
      : ia.gestor.error === 'llave' ? 'El crédito mensual de Claude todavía no se usa: el gestor de IAs del servidor pide dar de alta a LabCel. Lo hace quien administra el servidor: registra el proyecto «labcel-ia» y guarda su llave.'
        : ia.gestor.error === 'sin crédito' ? 'El gestor de IAs está conectado, pero no ofrece Claude ni OpenAI.'
          : ia.gestor.error ? `El gestor de IAs del servidor falló: ${ia.gestor.error}.` : 'El crédito mensual está apagado. Lo enciende alguien con «Modo dev».'
    return `<div class="tarjeta"><strong>Ahora contesta ${ia.nombre === 'Codex' ? 'el plan de Codex, que no se cobra por pregunta' : esc(ia.nombre)}</strong><p class="tenue">${esc(porque)}</p></div>`
  }
  // El plan de Codex no se cobra por pregunta, pero tiene un límite: en qué se va.
  const plan = (lista) => (lista?.length ? `<table class="bot-tabla g-tabla"><thead><tr><th>Preguntas al plan de Codex</th><th>Hoy</th><th>7 días</th></tr></thead><tbody>${lista.map((x) => `<tr><td>${esc(x.nombre)}</td><td>${x.hoy}</td><td>${x.semana}</td></tr>`).join('')}</tbody></table>` : '')

  async function abrir() {
    const caja = $('#p-gastos')
    let g
    try {
      g = await api('GET', '/api/admin/gastos')
    } catch (e) {
      caja.innerHTML = `<div class="hoja"><p class="error">${esc(e.message)}</p></div>`
      return
    }
    const [titulo, nota] = frase(g)
    const max = Math.max(...g.dias.map((d) => d.usd), 0)
    const usos = [...g.usos, ...g.bots.map((b) => ({ ...b, nombre: `Bots: ${b.nombre.charAt(0).toLowerCase()}${b.nombre.slice(1)}` }))].sort((a, b) => b.mes - a.mes)
    const hoy = g.dias[g.dias.length - 1]
    const linea = (d) => `${dia(d.dia, true)}: ${dinero(d.usd)}${d.bots ? ` (equipo ${dinero(d.labcel)}, bots ${dinero(d.bots)})` : ''}`
    caja.innerHTML = `<div class="hoja">
      <h2 class="titular">${titulo}</h2><p class="tenue titular-nota">${nota}</p>
      <div class="mosaicos">
        <div class="mosaico"><span class="tenue">Hoy</span><strong>${dinero(g.hoy)}</strong></div>
        <div class="mosaico"><span class="tenue">Últimos 7 días</span><strong>${dinero(g.semana)}</strong></div>
        <div class="mosaico"><span class="tenue">Este mes</span><strong>${dinero(g.mes)}</strong>${g.aviso_mes ? `<span class="medidor${g.parte_mes >= 100 ? ' mal' : ''}"><span style="width:${Math.min(100, g.parte_mes)}%"></span></span><small class="tenue">${g.parte_mes}% de ${dinero(g.aviso_mes)}</small>` : ''}</div>
      </div>
      ${g.topes.length || g.sin_precio.length || !g.bots_reportan ? `<div class="tarjeta"><strong>Para tener en cuenta</strong><ul class="atencion">
        ${g.topes.map((t) => `<li><div><strong>${esc(t.nombre)} ${t.hoy >= t.tope ? 'llegó a su tope de hoy' : 'está por llegar a su tope de hoy'}</strong><span class="tenue">${dinero(t.hoy)} de ${dinero(t.tope)}. Se reinicia a medianoche; el tope se cambia en Administración → Usuarios.</span></div></li>`).join('')}
        ${g.sin_precio.map((s) => `<li><div><strong>No se sabe cuánto cuesta «${esc(s.modelo || 'un modelo')}»</strong><span class="tenue">Se usó ${cuantas(s.llamadas)} y aquí cuenta como $0: el gasto real es mayor.</span></div></li>`).join('')}
        ${g.bots_reportan ? '' : '<li><div><strong>Todavía no se ve el gasto de los bots</strong><span class="tenue">Empieza a llegar cuando sus PCs se actualicen solas; lo de antes no se guardó.</span></div></li>'}</ul></div>` : ''}
      ${creditos(g.creditos)}${cualIa(g.ia, g.creditos)}
      <div class="tarjeta"><div class="fila"><strong>Gasto por día, últimos 30 días</strong><span id="g-dia" class="tenue g-dia">Hoy: ${dinero(hoy.usd)}</span></div>
        ${max ? `<div class="barras g-dias">${g.dias.map((d, i) => `<button type="button" class="barra" data-g-dia="${i}" aria-label="${esc(linea(d))}"><span style="height:${d.usd ? Math.max(2, (d.usd / max) * 100) : 0}%"></span></button>`).join('')}</div>
        <div class="g-eje tenue"><span>${dia(g.dias[0].dia)}</span><span>El día más alto: ${dinero(max)}</span><span>hoy</span></div>` : '<p class="tenue">Sin gasto en estos días.</p>'}</div>
      <div class="dos">
        <div class="tarjeta"><strong>En qué se va, este mes</strong>${usos.length ? barras(usos) : '<p class="tenue">Nada todavía.</p>'}</div>
        <div class="tarjeta"><strong>Quién lo usa, este mes</strong>${g.personas.length ? barras(g.personas) : '<p class="tenue">Nadie todavía.</p>'}</div>
      </div>
      <form id="g-aviso" class="tarjeta fila"${esAdmin() ? '' : ' hidden'}><label class="fila">Avisarme cuando el mes se acerque a <input type="number" name="usd" min="0" max="100000" step="0.5" value="${g.aviso_mes || ''}" placeholder="sin aviso"> dólares</label><button>Guardar</button>
        <span class="tenue">Solo avisa, no detiene nada. Vacío o 0 lo quita.</span></form>
      <details class="tarjeta"><summary>Ver detalle</summary>
        ${tabla('Uso', g.usos)}${tabla('Bots de Facebook', g.bots)}${tabla('Persona', g.personas)}${plan(g.plan)}
        <table class="bot-tabla g-tabla"><thead><tr><th>Día</th><th>Equipo</th><th>Bots</th><th>Total</th></tr></thead><tbody>${[...g.dias].reverse().filter((d) => d.usd).map((d) => `<tr><td>${dia(d.dia)}</td><td>${dinero(d.labcel)}</td><td>${dinero(d.bots)}</td><td>${dinero(d.usd)}</td></tr>`).join('')}</tbody></table>
        ${g.ventanas.semana ? `<p class="tenue">Aparte, las ventanas de Claude equivalen a ${dinero(g.ventanas.hoy)} hoy y ${dinero(g.ventanas.semana)} en 7 días. Eso va en el plan: no se cobra y no está sumado arriba.</p>` : ''}
        <p class="tenue">Cantidades en dólares. El día cuenta de medianoche a medianoche, hora del centro de México.</p></details>
    </div>`
    const mostrar = (ev) => { const b = ev.target.closest('[data-g-dia]'); if (b) $('#g-dia').textContent = linea(g.dias[b.dataset.gDia]) }
    caja.querySelector('.g-dias')?.addEventListener('pointerover', mostrar)
    caja.querySelector('.g-dias')?.addEventListener('focusin', mostrar)
    $('#g-aviso').addEventListener('submit', async (ev) => {
      ev.preventDefault()
      try {
        await api('PUT', '/api/admin/gastos/aviso', { usd: Number(ev.target.usd.value || 0) })
        abrir()
      } catch (e) {
        alert(e.message)
      }
    })
  }
  return { abrir }
}
