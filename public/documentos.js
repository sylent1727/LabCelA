// Documentos (1.58, src/documentos.js): subir, crear y editar Word, Excel, PowerPoint, PDF… sin instalar nada. El editor es Collabora
// Online dentro de un marco; se platica con él por postMessage (guardar, saber si ya abrió).
const SE_EDITA = /\.(docx?|docm|dotx?|odt|rtf|txt|md|xls[xmb]?|xltx|ods|csv|tsv|ppt[xm]?|ppsx|potx|odp|odg|pdf|pages|numbers|key)$/i
export const seEdita = (nombre) => SE_EDITA.test(String(nombre || ''))

const TIPO = [
  [/^(docx?|docm|dotx?|odt|rtf|txt|md|pages|wps|wpd)$/, 'doc', 'Texto'],
  [/^(xls[xmb]?|xltx|ods|csv|tsv|numbers)$/, 'hoja', 'Hoja'],
  [/^(ppt[xm]?|ppsx|potx|odp|key)$/, 'pres', 'Presentación'],
  [/^pdf$/, 'pdf', 'PDF'],
]
const tipoDe = (ext) => TIPO.find(([rx]) => rx.test(ext)) || [null, 'otro', 'Archivo']
const CONVERTIR = { pdf: 'Editar el texto', pages: 'Pasar a Word', wps: 'Pasar a Word', wpd: 'Pasar a Word', numbers: 'Pasar a Excel', key: 'Pasar a PowerPoint' }
const enPdf = (ext) => /^(doc|hoja|pres)$/.test(tipoDe(ext)[1]) || ext === 'odg'
const peso = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`)

export function iniciarDocumentos({ api, $, esc, irA }) {
  const panel = $('#p-documentos')
  let datos = null // { listo, tipos, documentos, equipo }
  let abierto = null // { id, nombre, marco, listo, guardado }
  let [buscado, verPapelera, detalle, subiendo] = ['', false, null, 0] // detalle = { id, que: 'compartir' | 'versiones', versiones }

  panel.innerHTML = `<div class="docs-lista">
      <div class="fila docs-cabeza"><strong>Documentos</strong><span class="tenue">Word, Excel, PowerPoint, PDF y más. Se editan aquí, sin instalar nada.</span></div>
      <div class="fila"><button type="button" class="primario" data-hacer="subir">Subir archivo</button>
        <button type="button" data-nuevo="word">Nuevo Word</button><button type="button" data-nuevo="excel">Nuevo Excel</button><button type="button" data-nuevo="powerpoint">Nuevo PowerPoint</button>
        <input type="search" id="docs-buscar" placeholder="Buscar por nombre" aria-label="Buscar documento"><input type="file" id="docs-archivo" multiple hidden></div>
      <p id="docs-nota" class="tenue" role="status"></p><div id="docs-filas"></div></div>
    <div class="docs-editor" hidden><div class="docs-barra"><button type="button" data-hacer="cerrar">Volver</button><b></b><span class="tenue" role="status"></span>
      <button type="button" data-hacer="guardar">Guardar</button><button type="button" data-hacer="bajar">Descargar</button><button type="button" data-hacer="pdf">Bajar en PDF</button><button type="button" data-hacer="convertir" hidden></button></div>
      <iframe name="docs-marco" title="Editor de documentos" allow="clipboard-read *; clipboard-write *" hidden></iframe><p class="docs-espera tenue">Abriendo el documento…</p></div>`
  const [lista, editor] = panel.children
  const filas = $('#docs-filas')
  const estado = $('.docs-barra [role=status]', editor)
  const nota = (t = '') => ($('#docs-nota').textContent = t)
  const doc = (id) => datos?.documentos.find((d) => d.id === Number(id))
  const cuando = (ms) => new Date(ms).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
  const bajar = (id, extra = '') => {
    const a = Object.assign(document.createElement('a'), { href: `/api/documentos/${id}/archivo${extra}`, download: '' })
    document.body.append(a)
    a.click()
    a.remove()
  }

  function pintar() {
    if (!datos) return
    const q = buscado.toLowerCase()
    const l = datos.documentos.filter((d) => !!d.borrado === verPapelera && d.nombre.toLowerCase().includes(q))
    const borrados = datos.documentos.filter((d) => d.borrado).length
    filas.innerHTML = `${datos.listo ? '' : '<p class="aviso">El editor no está encendido en este servidor. Puedes guardar y descargar archivos, pero no editarlos aquí.</p>'}
      ${l.map((d) => fila(d)).join('') || `<p class="tenue docs-nada">${verPapelera ? 'La papelera está vacía.' : q ? 'No hay documentos con ese nombre.' : 'Todavía no tienes documentos. Sube uno, arrástralo aquí o crea uno nuevo.'}</p>`}
      ${borrados || verPapelera ? `<button type="button" class="enlace" data-hacer="papelera">${verPapelera ? 'Volver a mis documentos' : `Papelera (${borrados})`}</button>` : ''}`
  }
  function fila(d) {
    const [, clase, nombre] = tipoDe(d.ext)
    const mio = d.permiso === 'dueno'
    const de = mio ? (d.compartido.length ? `Compartido con ${d.compartido.map((c) => c.nombre).join(', ')}` : '') : `De ${d.dueno}${d.permiso === 'ver' ? ' · solo para ver' : ''}`
    const botones = d.borrado
      ? '<button type="button" data-hacer="recuperar">Recuperar</button>'
      : `<button type="button" data-hacer="bajar">Descargar</button><button type="button" data-hacer="versiones">Versiones</button>
        ${mio ? '<button type="button" data-hacer="compartir">Compartir</button><button type="button" data-hacer="renombrar">Cambiar nombre</button><button type="button" data-hacer="borrar">Borrar</button>' : ''}`
    return `<article class="docs-fila" data-doc="${d.id}"><button type="button" class="docs-abrir" data-hacer="abrir"${d.borrado ? ' disabled' : ''}><span class="docs-tipo ${clase}">${esc(d.ext.toUpperCase() || nombre)}</span>
      <span class="docs-datos"><b>${esc(d.nombre)}</b><small>${esc([d.borrado ? `Borrado el ${cuando(d.borrado)}; se quita a los 30 días` : `${cuando(d.modificado)}${d.por ? ` · ${d.por}` : ''}`, peso(d.bytes), de].filter(Boolean).join(' · '))}</small></span></button>
      <span class="fila docs-botones">${botones}</span>${detalle?.id === d.id ? pintarDetalle(d) : ''}</article>`
  }
  function pintarDetalle(d) {
    if (detalle.que === 'versiones')
      return `<div class="docs-detalle">${detalle.versiones.length ? detalle.versiones.map((v) => `<div class="fila"><span>Como estaba antes del ${esc(cuando(v.v))}</span><small class="tenue">${peso(v.bytes)}</small><button type="button" data-hacer="bajar-version" data-v="${v.v}">Descargar</button>${d.permiso === 'ver' ? '' : `<button type="button" data-hacer="regresar" data-v="${v.v}">Regresar a esta</button>`}</div>`).join('') : '<p class="tenue">Todavía no hay versiones anteriores. Se guarda una copia cada vez que lo cambias.</p>'}</div>`
    return `<div class="docs-detalle">${datos.equipo.map((p) => {
      const c = d.compartido.find((x) => x.id === p.id)
      const como = c ? (c.escribir ? 'editar' : 'ver') : 'no'
      return `<label class="fila"><span>${esc(p.nombre)}</span><select data-persona="${p.id}">${[['no', 'No lo ve'], ['ver', 'Solo puede verlo'], ['editar', 'Puede editarlo']].map(([v, t]) => `<option value="${v}"${v === como ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`
    }).join('') || '<p class="tenue">No hay nadie más en el equipo.</p>'}</div>`
  }

  async function cargar() {
    try {
      datos = await api('GET', '/api/documentos')
      pintar()
    } catch (e) {
      nota(e.message)
    }
  }
  async function subir(archivos) {
    let ultimo = null
    const n = archivos.length
    for (const a of archivos) {
      nota(`Subiendo ${a.name}…`)
      subiendo++
      try {
        const r = await fetch('/api/documentos', { method: 'POST', headers: { 'x-mesa': '1', 'x-nombre': encodeURIComponent(a.name), 'content-type': 'application/octet-stream' }, body: a })
        const j = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(j.error || `Error ${r.status}`)
        ultimo = j
        nota()
      } catch (e) {
        nota(`${a.name}: ${e.message}`)
        ultimo = null
      } finally {
        subiendo--
      }
    }
    await cargar()
    if (n === 1 && ultimo && datos?.listo && seEdita(ultimo.nombre)) abrirDoc(ultimo.id)
  }

  // ---------- el editor ----------
  const decir = (id, valores = {}) => abierto?.marco.contentWindow?.postMessage(JSON.stringify({ MessageId: id, SendTime: Date.now(), Values: valores }), location.origin)
  async function abrirDoc(id) {
    nota('Abriendo…')
    try {
      const r = await api('POST', `/api/documentos/${id}/abrir`, {})
      nota()
      const viejo = $('iframe', editor)
      const marco = viejo.cloneNode()
      viejo.replaceWith(marco)
      abierto = { id: Number(id), nombre: r.nombre, marco, listo: false, cambios: false }
      lista.hidden = true
      editor.hidden = false
      marco.hidden = false
      panel.classList.add('editando')
      $('.docs-barra b', editor).textContent = r.nombre
      estado.textContent = r.editar ? '' : 'Solo para ver'
      const ext = r.nombre.split('.').pop().toLowerCase()
      $('[data-hacer=guardar]', editor).hidden = !r.editar
      $('[data-hacer=pdf]', editor).hidden = !enPdf(ext)
      const c = $('[data-hacer=convertir]', editor)
      c.hidden = !CONVERTIR[ext]
      c.textContent = CONVERTIR[ext] || ''
      const espera = $('.docs-espera', editor)
      espera.hidden = false
      espera.textContent = 'Abriendo el documento…'
      const este = abierto
      setTimeout(() => este === abierto && !este.listo && (espera.textContent = 'Está tardando. Si no abre, pulsa «Volver» e inténtalo otra vez.'), 25_000)
      // La llave va en un formulario, no en la dirección.
      const f = Object.assign(document.createElement('form'), { method: 'post', action: r.accion, target: 'docs-marco', hidden: true })
      for (const [k, v] of [['access_token', r.llave], ['access_token_ttl', r.vence], ['ui_defaults', 'UIMode=tabbed;TextSidebar=false;SpreadsheetSidebar=false;PresentationSidebar=false']]) f.append(Object.assign(document.createElement('input'), { type: 'hidden', name: k, value: v }))
      document.body.append(f)
      f.submit()
      f.remove()
    } catch (e) {
      nota(e.message)
    }
  }
  addEventListener('message', (ev) => {
    if (!abierto || ev.origin !== location.origin || ev.source !== abierto.marco.contentWindow) return
    let m
    try { m = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data } catch { return }
    const v = m?.Values || {}
    if (m?.MessageId === 'App_LoadingStatus') {
      if (v.Status === 'Frame_Ready') decir('Host_PostmessageReady')
      if (v.Status === 'Document_Loaded' || v.Status === 'Failed') (abierto.listo = true), ($('.docs-espera', editor).hidden = true)
    }
    if (m?.MessageId === 'Doc_ModifiedStatus') {
      abierto.cambios = !!v.Modified
      estado.textContent = v.Modified ? 'Con cambios; se guarda solo' : 'Guardado'
    }
    if (m?.MessageId === 'Action_Save_Resp') {
      if (v.success === false && v.result !== 'unmodified') estado.textContent = 'No se pudo guardar. Inténtalo otra vez.'
      abierto.alGuardar?.()
    }
  })
  // Guarda y espera la respuesta: descargar o convertir justo después lleva lo último que se escribió.
  const guardar = () => new Promise((r) => {
    if (!abierto?.listo || !abierto.cambios) return r()
    const este = abierto
    const t = setTimeout(r, 8000)
    este.alGuardar = () => (clearTimeout(t), (este.alGuardar = null), setTimeout(r, 300))
    decir('Action_Save', { DontTerminateEdit: true, DontSaveIfUnmodified: true, Notify: true })
  })
  async function cerrar() {
    if (!abierto) return
    estado.textContent = abierto.cambios ? 'Guardando…' : estado.textContent
    await guardar()
    abierto = null
    $('iframe', editor).src = 'about:blank'
    editor.hidden = true
    lista.hidden = false
    panel.classList.remove('editando')
    cargar()
  }

  // ---------- botones ----------
  const HACER = {
    subir: () => $('#docs-archivo').click(),
    papelera: () => ((verPapelera = !verPapelera), pintar()),
    abrir: (id) => (datos.listo ? abrirDoc(id) : bajar(id)),
    bajar: async (id) => (abierto && (await guardar()), bajar(id)),
    pdf: async (id) => (await guardar(), bajar(id, '?como=pdf')),
    guardar: async () => (await guardar(), abierto && !abierto.cambios && (estado.textContent = 'Guardado')),
    cerrar,
    async convertir(id) {
      estado.textContent = 'Convirtiendo…'
      await guardar()
      const d = await api('POST', `/api/documentos/${id}/editable`, {})
      abrirDoc(d.id)
    },
    async borrar(id) {
      if (!confirm(`¿Mandar «${doc(id).nombre}» a la papelera? Puedes recuperarlo durante 30 días.`)) return
      await api('POST', `/api/documentos/${id}/papelera`, { si: true })
      await cargar()
    },
    recuperar: async (id) => (await api('POST', `/api/documentos/${id}/papelera`, { si: false }), cargar()),
    renombrar(id, b) {
      const f = Object.assign(document.createElement('form'), { className: 'fila docs-nombre' })
      f.innerHTML = `<input value="${esc(doc(id).nombre)}" maxlength="150" aria-label="Nombre nuevo"><button class="primario">Guardar</button>`
      b.closest('.docs-fila').append(f)
      b.disabled = true
      f.firstChild.select()
      f.addEventListener('submit', async (ev) => {
        ev.preventDefault()
        if (f.firstChild.value.trim()) await api('PATCH', `/api/documentos/${id}`, { nombre: f.firstChild.value }).catch((e) => nota(e.message))
        cargar()
      })
    },
    compartir: (id) => ((detalle = detalle?.id === id && detalle.que === 'compartir' ? null : { id, que: 'compartir' }), pintar()),
    async versiones(id) {
      detalle = detalle?.id === id && detalle.que === 'versiones' ? null : { id, que: 'versiones', versiones: await api('GET', `/api/documentos/${id}/versiones`) }
      pintar()
    },
    'bajar-version': (id, b) => bajar(id, `?v=${b.dataset.v}`),
    async regresar(id, b) {
      if (!confirm('¿Regresar el documento a como estaba? Lo de ahora queda guardado como otra versión.')) return
      await api('POST', `/api/documentos/${id}/regresar`, { v: Number(b.dataset.v) })
      detalle = null
      await cargar()
    },
  }
  panel.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-hacer], [data-nuevo]')
    if (!b || b.disabled) return
    const id = Number(b.closest('[data-doc]')?.dataset.doc) || abierto?.id
    try {
      if (b.dataset.nuevo) {
        b.disabled = true
        nota('Creando…')
        const d = await api('POST', '/api/documentos/nuevo', { tipo: b.dataset.nuevo }).finally(() => (b.disabled = false))
        await cargar()
        return void abrirDoc(d.id)
      }
      await HACER[b.dataset.hacer]?.(id, b)
    } catch (e) {
      ;(abierto ? estado : $('#docs-nota')).textContent = e.message
    }
  })
  panel.addEventListener('change', async (ev) => {
    if (ev.target.id === 'docs-archivo') {
      const l = [...ev.target.files]
      ev.target.value = ''
      return subir(l)
    }
    const s = ev.target.closest('[data-persona]')
    if (!s) return
    const id = Number(s.closest('[data-doc]').dataset.doc)
    try {
      const d = await api('POST', `/api/documentos/${id}/compartir`, { usuario_id: Number(s.dataset.persona), como: s.value })
      doc(id).compartido = d.compartido
      nota('Listo.')
    } catch (e) {
      nota(e.message)
    }
    pintar()
  })
  $('#docs-buscar').addEventListener('input', (ev) => ((buscado = ev.target.value.trim()), pintar()))
  lista.addEventListener('dragover', (ev) => (ev.preventDefault(), lista.classList.add('soltar')))
  lista.addEventListener('dragleave', (ev) => !lista.contains(ev.relatedTarget) && lista.classList.remove('soltar'))
  lista.addEventListener('drop', (ev) => {
    ev.preventDefault()
    lista.classList.remove('soltar')
    if (ev.dataTransfer.files.length) subir([...ev.dataTransfer.files])
  })
  addEventListener('beforeunload', (ev) => (abierto?.cambios || subiendo) && ev.preventDefault())

  return {
    abrir: () => !abierto && cargar(),
    // Desde el Chat o WhatsApp: se guarda una copia aquí y se abre.
    async traer(de) {
      const d = await api('POST', '/api/documentos/desde', de)
      if (abierto) await cerrar()
      irA('documentos')
      await cargar()
      abrirDoc(d.id)
    },
  }
}
