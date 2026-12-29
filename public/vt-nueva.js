// Empezar una conversación nueva en la carpeta de una ventana (1.46): Claude no vuelve a leer toda la plática de antes;
// solo recibe un resumen corto (que la persona ve y puede cambiar o quitar) y lo que se le pide ahora.
export function iniciarNueva({ api, $, vt, alEmpezar }) {
  const caja = $('#vt-nueva-conv')
  let ronda = 0
  const ruta = (que) => `/api/ventanas/${vt.agente}/${encodeURIComponent(vt.pane)}/${que}`
  const cerrar = () => { ronda++; if (caja.open) caja.close(); caja.innerHTML = '' }
  caja.addEventListener('cancel', cerrar)

  async function abrir() {
    if (vt.agente === null) return
    const mia = ++ronda
    caja.innerHTML = `<strong>Conversación nueva en esta carpeta</strong>
      <p class="tenue">Claude empieza limpio, así gasta mucho menos que siguiendo una plática larga. La conversación de antes no se borra: aquí la sigues viendo.</p>
      <label class="campo">Lo que tiene que saber de la conversación de antes (cámbialo, o bórralo si no hace falta)
        <textarea name="resumen" rows="6" disabled placeholder="Preparando el resumen…"></textarea></label>
      <label class="campo">Qué quieres que haga ahora<textarea name="pedido" rows="2"></textarea></label>
      <p class="error" hidden></p>
      <div class="fila"><button type="button" class="primario" data-empezar>Empezar</button><button type="button" data-cancelar>Cancelar</button></div>`
    caja.showModal()
    const resumen = $('[name="resumen"]', caja), pedido = $('[name="pedido"]', caja), mal = $('.error', caja), boton = $('[data-empezar]', caja)
    pedido.value = $('#vt-texto').value.trim()
    pedido.focus()
    $('[data-cancelar]', caja).addEventListener('click', cerrar)
    boton.addEventListener('click', async () => {
      boton.disabled = true
      mal.hidden = true
      try {
        await api('POST', ruta('conversacion-nueva'), { resumen: resumen.value, pedido: pedido.value })
        if (mia !== ronda) return
        $('#vt-texto').value = ''
        cerrar()
        alEmpezar()
      } catch (e) {
        if (mia !== ronda) return
        mal.textContent = e.message
        mal.hidden = false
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
