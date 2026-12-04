// Actualizaciones de la app: el servidor del equipo sirve los instaladores del último Release de GitHub.
// Así la app no lleva ningún token: pide /api/actualizaciones/... a su servidor y este baja de GitHub con el token
// (de solo lectura) que el dev guardó cifrado en Modo dev. Si el repo es público no hace falta token.
const API = 'https://api.github.com'
const RX_ARCHIVO = /^[\w.-]+$/

export function crearActualizaciones({ ajustes, cacheMs = 10 * 60e3 }) {
  let cache = null // { repo, cuando, release }

  const cabeceras = (extra = {}) => {
    const token = ajustes.llave('github')
    return { 'user-agent': 'labcel-ia', 'x-github-api-version': '2022-11-28', ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra }
  }

  async function ultimo() {
    const repo = ajustes.general().repo_actualizaciones
    if (!repo) throw new Error('No hay repo de actualizaciones (Modo dev → Actualizaciones)')
    if (cache && cache.repo === repo && Date.now() - cache.cuando < cacheMs) return cache.release
    const r = await fetch(`${API}/repos/${repo}/releases/latest`, { headers: cabeceras({ accept: 'application/vnd.github+json' }), signal: AbortSignal.timeout(15000) })
    if (r.status === 404) throw new Error(`No encontré Releases en ${repo} (¿repo privado sin token de GitHub, o sin versiones publicadas?)`)
    if (r.status === 401) throw new Error('El token de GitHub no sirve o venció')
    if (!r.ok) throw new Error(`GitHub respondió ${r.status}`)
    const j = await r.json()
    const release = {
      version: String(j.tag_name || '').replace(/^v/, ''),
      publicada: j.published_at,
      notas: String(j.body || '').slice(0, 2000),
      archivos: (j.assets || []).map((a) => ({ nombre: a.name, id: a.id, tam: a.size })),
    }
    cache = { repo, cuando: Date.now(), release }
    return release
  }

  return {
    ultimo,
    olvidar: () => (cache = null),
    // Manda al cliente un archivo del último Release (latest.yml, el .exe, el .dmg…).
    async enviar(nombre, res) {
      if (!RX_ARCHIVO.test(nombre)) throw Object.assign(new Error('Nombre inválido'), { codigo: 400 })
      const rel = await ultimo()
      const a = rel.archivos.find((x) => x.nombre === nombre)
      if (!a) throw Object.assign(new Error('No existe en el último Release'), { codigo: 404 })
      const repo = ajustes.general().repo_actualizaciones
      // GitHub redirige a su almacenamiento; fetch quita el token al cambiar de dominio.
      const r = await fetch(`${API}/repos/${repo}/releases/assets/${a.id}`, { headers: cabeceras({ accept: 'application/octet-stream' }) })
      if (!r.ok || !r.body) throw Object.assign(new Error(`GitHub respondió ${r.status}`), { codigo: 502 })
      res.writeHead(200, {
        'content-type': nombre.endsWith('.yml') ? 'text/yaml; charset=utf-8' : 'application/octet-stream',
        ...(a.tam ? { 'content-length': a.tam } : {}),
        ...(/\.(exe|dmg|zip)$/.test(nombre) ? { 'content-disposition': `attachment; filename="${nombre}"` } : {}),
        'cache-control': 'no-store',
      })
      const lector = r.body.getReader()
      for (;;) {
        const { done, value } = await lector.read()
        if (done) break
        if (!res.write(value)) await new Promise((ok) => res.once('drain', ok))
      }
      res.end()
    },
  }
}
