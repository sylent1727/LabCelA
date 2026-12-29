// Empezar una conversación nueva en la carpeta de una ventana (1.46): Claude no vuelve a leer toda la plática de antes;
// solo recibe un resumen corto (que la persona ve y puede cambiar o quitar) y lo que se le pide ahora. Desde la 1.49 puede
// ser en OTRA ventana de la misma carpeta, con su título, mientras la de antes sigue trabajando.
export function iniciarNueva({ api, $, vt, esAdmin, alEmpezar, alAbrirAparte, seguir = async () => false }) {
  const caja = $('#vt-nueva-conv')
  let ronda = 0
  const ruta = (que) => `/api/ventanas/${vt.agente}/${encodeURIComponent(vt.pane)}/${que}`
  const cerrar = () => { ronda++; if (caja.open) caja.close(); caja.innerHTML = '' }
  caja.addEventListener('cancel', cerrar)

  // La ventana tarda unos segundos en aparecer: el cuadro no se cierra (ni se pierde lo escrito) hasta verla.
  async function esperar(agente, nombre, sigue) {
    for (let i = 0; i < 25 && sigue(); i++) {
      await new Promise((r) => setTimeout(r, 1000))
      const a = (await api('GET', '/api/ventanas').catch(() => [])).find((x) => x.id === agente)
      const v = a?.ventanas.find((x) => x.sesion === nombre)
      if (v) return { agente, pane: v.pane, titulo: `${a.nombre} › ${v.sesion}:${v.ventana}` }
      if (a?.aviso && i > 3) throw new Error(`No se pudo abrir: ${a.aviso}`)
    }
    if (sigue()) throw new Error('La ventana todavía no aparece. Revisa la lista en un momento antes de intentar otra vez.')
  }

  async function abrir() {
    if (vt.agente === null) return
    const mia = ++ronda
    caja.innerHTML = `<strong>Conversación nueva en esta carpeta</strong>
      <p class="tenue">Claude empieza limpio, así gasta mucho menos que siguiendo una plática larga. La conversación de antes no se borra: aquí la sigues viendo.</p>
      <fieldset class="vt-donde"${esAdmin() ? '' : ' hidden'}><legend>Dónde</legend>
        <label><input type="radio" name="donde" value="aparte"> <span>En otra ventana<small class="tenue">Con su propio título. Esta sigue trabajando.</small></span></label>
        <label><input type="radio" name="donde" value="misma"> <span>En esta misma<small class="tenue">Claude deja lo que se platicó aquí y empieza de cero.</small></span></label></fieldset>
      <label class="campo" data-titulo>Título, para distinguirla en la lista<input name="titulo" maxlength="36" placeholder="p. ej. Gestorpro" autocomplete="off"></label>
      <p class="tenue" data-cuidado>Las dos usan los mismos archivos y el mismo plan: úsala para otro tema y ciérrala al terminar.</p>
      <label class="campo">Lo que tiene que saber de la conversación de antes (cámbialo, o bórralo si no hace falta)
        <textarea name="resumen" rows="6" disabled placeholder="Preparando el resumen…"></textarea></label>
      <label class="campo">Qué quieres que haga ahora<textarea name="pedido" rows="2"></textarea></label>
      <p class="error" hidden></p>
      <div class="fila"><button type="button" class="primario" data-empezar>Empezar</button><button type="button" data-cancelar>Cancelar</button></div>`
    caja.showModal()
    const resumen = $('[name="resumen"]', caja), pedido = $('[name="pedido"]', caja), mal = $('.error', caja), boton = $('[data-empezar]', caja)
    const titulo = $('[name="titulo"]', caja)
    const aparte = () => $('[name="donde"]:checked', caja)?.value === 'aparte'
    const pintar = () => { for (const q of ['[data-titulo]', '[data-cuidado]']) $(q, caja).hidden = !aparte() }
    $(`[name="donde"][value="${esAdmin() && vt.ocupada ? 'aparte' : 'misma'}"]`, caja).checked = true
    caja.querySelectorAll('[name="donde"]').forEach((x) => x.addEventListener('change', () => { pintar(); mal.hidden = true; if (aparte()) titulo.focus() }))
    pintar()
    pedido.value = $('#vt-texto').value.trim()
    ;(aparte() ? titulo : pedido).focus()
    $('[data-cancelar]', caja).addEventListener('click', cerrar)
    // Si la ventana se cerró y se volvió a abrir mientras se llenaba el cuadro, se manda a la de ahora (1.54.4). El 404 llega
    // antes de hacer nada, así que repetirlo no abre dos.
    const pedir = async (que, cuerpo) => {
      const mandar = () => api('POST', ruta(que), { ...cuerpo, sesion: vt.sesion })
      try {
        return await mandar()
      } catch (e) {
        if (!/ya no existe/.test(e.message) || !(await seguir())) throw e
        return mandar()
      }
    }
    boton.addEventListener('click', async () => {
      boton.disabled = true
      mal.hidden = true
      try {
        if (aparte()) {
          const agente = vt.agente
          if (!titulo.value.trim()) { titulo.focus(); throw new Error('Ponle un título a la conversación, para distinguirla en la lista.') }
          const { nombre } = await pedir('conversacion-aparte', { titulo: titulo.value, resumen: resumen.value, pedido: pedido.value })
          boton.textContent = 'Abriendo la ventana…'
          const v = await esperar(agente, nombre, () => mia === ronda)
          if (mia !== ronda) return
          $('#vt-texto').value = ''
          cerrar()
          return alAbrirAparte(v)
        }
        await pedir('conversacion-nueva', { resumen: resumen.value, pedido: pedido.value })
        if (mia !== ronda) return
        $('#vt-texto').value = ''
        cerrar()
        alEmpezar()
      } catch (e) {
        if (mia !== ronda) return
        mal.textContent = e.message
        mal.hidden = false
        boton.textContent = 'Empezar'
        boton.disabled = false
      }
    })
    try {
      const r = await api('GET', ruta('resumen'))
      if (mia !== ronda) return
      resumen.value = r.texto
      resumen.placeholder = 'Sin resumen: Claude empieza solo con lo que le pidas y las notas de esta carpeta.'
    } catch (e) {
      if (mia !== ronda) return
      resumen.placeholder = `No pude preparar el resumen (${e.message}). Escríbelo tú o empieza sin él.`
    }
    resumen.disabled = false
  }
  $('#vt-nueva-boton').addEventListener('click', abrir)
  return { abrir, cerrar }
}
