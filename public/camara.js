// Abrir la cámara en las llamadas (1.35): si otra app la está soltando, se intenta otra vez; y el aviso en español.
const OCUPADA = ['NotReadableError', 'AbortError']

export async function abrirCamaraConReintento(pedir, video, { esperas = [600, 1500], esperar = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  for (let i = 0; ; i++) {
    try {
      return (await pedir(video)).getVideoTracks()[0]
    } catch (e) {
      if (!OCUPADA.includes(e?.name) || i >= esperas.length) throw e
      await esperar(esperas[i])
    }
  }
}

export function motivoCamara(e) {
  if (OCUPADA.includes(e?.name)) return 'La cámara está ocupada: ciérrala en otras apps (Cámara, Teams, Zoom, WhatsApp u otra pestaña), revisa que no tenga la tapa puesta y pulsa el botón de cámara para intentarlo otra vez.'
  if (e?.name === 'NotAllowedError') return 'No hay permiso para usar la cámara. En Windows: Configuración → Privacidad y seguridad → Cámara. En Mac: Ajustes → Privacidad y seguridad → Cámara.'
  if (e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError') return 'No se encontró esa cámara: revisa que esté conectada o elige otra.'
  return `No se pudo usar la cámara: ${e?.message || 'error desconocido'}`
}
