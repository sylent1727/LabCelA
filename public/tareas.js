// «Mis tareas» (1.46, src/tareas.js): lo que LabCel hace solo ciertos días a cierta hora. Cada quien ve y cambia las suyas.
const DIAS = [[1, 'Lun'], [2, 'Mar'], [3, 'Mié'], [4, 'Jue'], [5, 'Vie'], [6, 'Sáb'], [0, 'Dom']]
const MAX_HORAS = 4

export function iniciarTareas({ api, $, esc, irA, abrirConv, pedirleALaIA, activas }) {
  const panel = $('#p-tareas')
  let datos = null // { max, avisos, tareas }
  let editando = null // null | {} (nueva) | tarea
  let reloj = null
  const abiertos = new Set() // historiales abiertos
  const visible = () => !panel.hidden

  const hora = (sql) => new Date(`${String(sql).replace(' ', 'T')}Z`).toLocaleString('es-MX', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
  const proxima = (p) => (!p ? '' : p.faltan === 0 ? `hoy a las ${p.hora}` : p.faltan === 1 ? `mañana a las ${p.hora}` : `${new Date(`${p.dia}T12:00:00`).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'short' })}, ${p.hora}`)
  const dinero = (n) => (!n ? '' : n < 0.01 ? 'menos de $0.01' : `$${n.toFixed(2)}`)
  const chipEstado = (c) => `<span class="bot-chip ${c.estado === 'bien' ? 'ok' : ['detenida', 'corriendo', 'revisar'].includes(c.estado) ? '' : 'mal'}">${esc(c.estado_txt)}</span>`

  function pintarNumero(n) {
    const b = $('#pestana-tareas')
    $('.contador', b)?.remove()
    if (n) b.insertAdjacentHTML('beforeend', `<b class="contador" title="Tareas que necesitan que las veas">${n}</b>`)
  }

  function tarjeta(t) {
    const u = t.corridas.find((c) => c.estado !== 'corriendo')
    const viejas = t.corridas.filter((c) => c.estado !== 'corriendo')
    return `<article class="tarjeta tarea" data-tarea="${t.id}">
      <div class="tarea-cabeza"><div><h3>${esc(t.nombre)}</h3>
        <span class="tenue">${esc(t.cuando.charAt(0).toUpperCase() + t.cuando.slice(1))}${t.proxima ? ` · sigue ${esc(proxima(t.proxima))}` : ''}</span></div>
        ${t.corriendo ? '<span class="bot-chip trabajando">Corriendo</span>' : !t.activa ? '<span class="bot-chip">En pausa</span>' : ''}</div>
      ${t.nota ? `<p class="tarea-nota">${esc(t.nota)}</p>` : ''}
      ${t.espera ? `<div class="aprobar"><strong>${t.espera.puede ? 'Espera tu permiso' : 'Espera a una persona autorizada'}</strong><div class="aprobar-contenido">${esc(t.espera.texto)}${t.espera.contenido ? `\n\n${esc(t.espera.contenido)}` : ''}</div>
        ${t.espera.puede ? `<div class="fila"><button class="primario" data-permiso="1" data-id="${t.espera.id}">Sí, hazlo</button><button data-permiso="0" data-id="${t.espera.id}">No</button></div>` : ''}</div>`
        : t.corriendo ? `<p class="tenue tarea-paso">${esc(t.paso)}</p>` : ''}
      ${u && !t.corriendo ? `<div class="tarea-ultima">${chipEstado(u)} <span class="tenue">${esc(hora(u.inicio))}</span><p>${esc(u.resumen.slice(0, 320))}${u.resumen.length > 320 ? '…' : ''}</p></div>` : !u && !t.corriendo ? '<p class="tenue">Todavía no ha corrido.</p>' : ''}
      <div class="fila">
        ${t.corriendo ? '<button data-accion="detener">Detener</button>' : '<button class="primario" data-accion="correr">Correr ahora</button>'}
        ${u?.estado === 'falta_sesion' && !t.corriendo ? '<button data-accion="navegador">Iniciar sesión en Navegador</button>' : ''}
        <button data-accion="editar">Editar</button>
        <button data-accion="ia">Pedirle un cambio a la IA</button>
        ${t.conversacion_id ? '<button data-accion="conversacion">Ver lo que hizo</button>' : ''}
        ${t.horas.length ? `<button data-accion="pausa">${t.activa ? 'Pausar' : 'Activar'}</button>` : ''}
        <button data-accion="borrar" ${t.corriendo ? 'disabled' : ''}>Borrar</button>
      </div>
      ${viejas.length > 1 ? `<details data-historial ${abiertos.has(t.id) ? 'open' : ''}><summary>Historial</summary><ul class="tarea-historial">${viejas.map((c) => `<li>${chipEstado(c)} <span>${esc(hora(c.inicio))}</span> <span class="tenue">${c.manual ? 'a mano' : 'a su hora'}${c.usd ? ` · ${dinero(c.usd)}` : ''}</span><p class="tenue">${esc(c.resumen.slice(0, 200))}</p></li>`).join('')}</ul></details>` : ''}
    </article>`
  }

  function pintar() {
    if (!datos || editando) return
    const n = datos.tareas.length
    panel.innerHTML = `<div class="hoja">
      <div class="tarea-titulo"><div><h2 class="titular">Mis tareas</h2>
        <p class="tenue titular-nota">Lo que LabCel hace solo, a la hora que le digas, aunque tu computadora esté apagada. Antes de mandar, publicar o borrar algo espera tu permiso.</p></div>
        ${n ? '<button class="primario" data-nueva>Nueva tarea</button>' : ''}</div>
      ${n ? `<div class="tareas">${datos.tareas.map(tarjeta).join('')}</div>` : `<div class="tarjeta"><strong>Todavía no tienes tareas</strong>
        <p class="tenue">Puedes traer una tarea programada de Claude Code, escribirla tú o pedírsela a la IA en el Chat: «todos los días a las 8 revisa la hoja de ventas y dime qué falta».</p>
        <div class="fila"><button class="primario" data-nueva>Nueva tarea</button><button data-traer>Traer de Claude Code</button></div></div>`}</div>`
  }

  async function cargar() {
    clearTimeout(reloj)
    try {
      datos = await api('GET', '/api/tareas')
      pintarNumero(datos.avisos)
      if (visible()) pintar()
    } catch {}
    // Mientras corre algo se ve en vivo; si no, basta con revisar de vez en cuando (el número del menú).
    const corre = datos?.tareas.some((t) => t.corriendo)
    reloj = setTimeout(() => (activas() ? cargar() : null), visible() && corre ? 3000 : 45000)
  }

  function renglonHora(h = '') {
    return `<span class="tarea-hora"><input type="time" name="hora" value="${esc(h)}" aria-label="Hora"><button type="button" data-quitar-hora aria-label="Quitar esta hora">Quitar</button></span>`
  }
  function formulario(t = {}, traer = false) {
    editando = t
    const horas = t.horas?.length ? t.horas : ['']
    panel.innerHTML = `<div class="hoja"><h2 class="titular">${t.id ? 'Editar tarea' : 'Nueva tarea'}</h2>
      <form class="tarjeta tarea-form">
        <details ${traer ? 'open' : ''}><summary>Traer una tarea de Claude Code</summary>
          <p class="tenue">En la computadora donde la tenías, abre tu carpeta de usuario, luego <code>.claude</code>, <code>scheduled-tasks</code> y la carpeta de la tarea. El archivo se llama <code>SKILL.md</code>. Si no la ves, activa «Elementos ocultos» en el Explorador. También puedes copiar el texto y pegarlo abajo en las instrucciones.</p>
          <label class="tarea-archivo">Elegir el archivo <input type="file" accept=".md,.txt,.markdown" data-archivo></label></details>
        <label class="campo">Nombre <input name="nombre" maxlength="80" required value="${esc(t.nombre || '')}" placeholder="Reporte de la mañana"></label>
        <label class="campo">Qué tiene que hacer <textarea name="texto" rows="9" maxlength="12000" required placeholder="Entra a esta página, revisa tal cosa y dime qué falta.">${esc(t.texto || '')}</textarea></label>
        <p class="tenue">No escribas contraseñas. Si usa una página con cuenta, inicia sesión una vez en «Navegador» y LabCel la reutiliza; si se cierra, te avisa aquí.</p>
        <p class="tenue tarea-aviso" hidden></p>
        <fieldset class="tarea-dias"><legend>Días</legend>${DIAS.map(([n, d]) => `<button type="button" class="chip ${t.dias?.includes(n) ? 'si' : ''}" data-dia="${n}" aria-pressed="${!!t.dias?.includes(n)}">${d}</button>`).join('')}
          <button type="button" data-dias="1,2,3,4,5">Lunes a viernes</button><button type="button" data-dias="0,1,2,3,4,5,6">Todos</button><button type="button" data-dias="">Ninguno</button></fieldset>
        <fieldset class="tarea-horas"><legend>A qué hora (centro de México)</legend><span data-horas>${horas.map(renglonHora).join('')}</span><button type="button" data-otra-hora>Agregar otra hora</button></fieldset>
        <p class="tenue">Sin días ni hora, solo corre cuando tú le des «Correr ahora».</p>
        <label class="campo tarea-tope">Lo más que puede gastar cada vez, en dólares <input name="tope" type="number" min="0.01" max="10" step="0.01" required value="${t.tope_usd ?? 0.5}"></label>
        <p class="error"></p>
        <div class="fila"><button class="primario">Guardar</button><button type="button" data-cancelar>Cancelar</button></div>
      </form></div>`
    if (!t.id && !traer) $('[name="nombre"]', panel).focus()
    panel.scrollTop = 0
  }

  panel.addEventListener('submit', async (ev) => {
    ev.preventDefault()
    const f = ev.target
    const boton = $('button.primario', f)
    const cuerpo = {
      nombre: f.nombre.value, texto: f.texto.value, tope_usd: Number(f.tope.value),
      dias: [...f.querySelectorAll('[data-dia].si')].map((b) => Number(b.dataset.dia)),
      horas: [...f.querySelectorAll('[name="hora"]')].map((i) => i.value).filter(Boolean),
    }
    boton.disabled = true
    try {
      const r = await api(editando.id ? 'PUT' : 'POST', `/api/tareas${editando.id ? `/${editando.id}` : ''}`, cuerpo)
      editando = null
      await cargar()
      if (r.tapado) alert('Quité algo que parecía contraseña o llave. Si la tarea entra a una página, inicia sesión en «Navegador».')
    } catch (e) {
      $('.error', f).textContent = e.message
      boton.disabled = false
    }
  })
  panel.addEventListener('change', async (ev) => {
    const archivo = ev.target.matches('[data-archivo]') && ev.target.files[0]
    if (!archivo) return
    const f = ev.target.form
    try {
      if (archivo.size > 200000) throw new Error('Ese archivo es muy grande para ser una tarea')
      const r = await api('POST', '/api/tareas/leer', { archivo: archivo.name, texto: await archivo.text() })
      f.nombre.value = r.nombre
      f.texto.value = r.texto
      const avisos = ['Listo, ya la traje. Revísala: si menciona archivos o programas de esa computadora, dilo de otra forma o quítalo. Falta elegir días y hora.']
      if (r.tapado) avisos.push('Quité algo que parecía contraseña o llave.')
      if (r.recortado) avisos.push('Era muy larga y se cortó el final.')
      $('.tarea-aviso', f).textContent = avisos.join(' ')
      $('.tarea-aviso', f).hidden = false
      $('.error', f).textContent = ''
    } catch (e) {
      $('.error', f).textContent = e.message
    }
    ev.target.value = ''
  })
  panel.addEventListener('toggle', (ev) => {
    if (!ev.target.matches('[data-historial]')) return
    const id = Number(ev.target.closest('[data-tarea]').dataset.tarea)
    ev.target.open ? abiertos.add(id) : abiertos.delete(id)
  }, true)
  panel.addEventListener('click', async (ev) => {
    const b = ev.target.closest('button')
    if (!b) return
    const d = b.dataset
    if ('nueva' in d) return formulario()
    if ('traer' in d) return formulario({}, true)
    if ('cancelar' in d) { editando = null; return pintar() }
    const ponerDia = (x, si) => { x.classList.toggle('si', si); x.setAttribute('aria-pressed', String(si)) }
    if ('dia' in d) return ponerDia(b, !b.classList.contains('si'))
    if ('dias' in d) return panel.querySelectorAll('[data-dia]').forEach((x) => ponerDia(x, d.dias.split(',').includes(x.dataset.dia)))
    const caja = $('[data-horas]', panel)
    if ('otraHora' in d) {
      if (caja.children.length < MAX_HORAS) caja.insertAdjacentHTML('beforeend', renglonHora())
      b.hidden = caja.children.length >= MAX_HORAS
      return
    }
    if ('quitarHora' in d) {
      if (caja.children.length > 1) b.parentElement.remove()
      else $('input', caja).value = ''
      $('[data-otra-hora]', panel).hidden = false
      return
    }
    const t = datos?.tareas.find((x) => x.id === Number(b.closest('[data-tarea]')?.dataset.tarea))
    if (!t) return
    try {
      if ('permiso' in d) {
        b.disabled = true
        await api('POST', `/api/aprobaciones/${d.id}`, { si: d.permiso === '1' })
      } else if (d.accion === 'editar') return formulario(t)
      else if (d.accion === 'navegador') return irA('navegador')
      else if (d.accion === 'conversacion') return abrirConv(t.conversacion_id)
      else if (d.accion === 'ia') return pedirleALaIA(`Cambia mi tarea programada «${t.nombre}»: `)
      else if (d.accion === 'pausa') await api('PUT', `/api/tareas/${t.id}`, { activa: !t.activa })
      else if (d.accion === 'borrar') {
        if (!confirm(`¿Borrar la tarea «${t.nombre}»? Lo que ya hizo se queda en su conversación.`)) return
        await api('DELETE', `/api/tareas/${t.id}`)
      } else await api('POST', `/api/tareas/${t.id}/${d.accion}`)
    } catch (e) {
      alert(e.message)
    }
    await cargar()
  })

  return {
    vigilar: cargar, // al entrar: el número del menú
    async abrir() {
      await cargar()
      // Ya las vio: el número se queda solo con las que esperan su permiso.
      if (datos?.avisos) await api('POST', '/api/tareas/vistas').then(cargar, () => {})
    },
  }
}
