// Actualizaciones de la app: el servidor del equipo sirve los instaladores del último Release de GitHub.
// Así la app no lleva ningún token: pide /api/actualizaciones/... a su servidor y este baja de GitHub con el token
// (de solo lectura) que el dev guardó cifrado en Modo dev. Si el repo es público no hace falta token: entonces usa las
// ligas normales de descarga (sin el límite de la API).
const API = 'https://api.github.com'
const WEB = 'https://github.com'
const RX_ARCHIVO = /^[\w.-]+$/

export function crearActualizaciones({ ajustes, cacheMs = 10 * 60e3, paradaMs = 90e3 }) {
  let cache = null // { repo, cuando, release }
  // Instaladores bajándose ahorita (1.32.8): el servidor no se reinicia para actualizarse mientras haya alguno, o la
  // descarga queda cortada y la app dice «sha512 checksum mismatch».
  let descargando = 0

  const cabeceras = (extra = {}) => {
    const token = ajustes.llave('github')
    return { 'user-agent': 'labcel-ia', 'x-github-api-version': '2022-11-28', ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra }
  }

  // Repo público sin token: las ligas normales de descarga de GitHub (no la API, que solo deja 60 consultas por hora
  // por conexión). La versión sale de a dónde redirige /releases/latest; los archivos, de latest.yml y latest-mac.yml.
  async function ultimoWeb(repo) {
    const r = await fetch(`${WEB}/${repo}/releases/latest`, { redirect: 'manual', headers: { 'user-agent': 'labcel-ia' }, signal: AbortSignal.timeout(15000) })
    const tag = /\/releases\/tag\/([^/?#]+)$/.exec(r.headers.get('location') || '')?.[1]
    if (!tag) throw new Error(r.status === 404 ? `No encontré el repo ${repo} (¿es privado? guarda un token de GitHub en Modo dev)` : `No encontré Releases en ${repo}`)
    const base = `${WEB}/${repo}/releases/download/${tag}`
    const archivos = []
    let publicada = null
    for (const yml of ['latest.yml', 'latest-mac.yml']) {
      const y = await fetch(`${base}/${yml}`, { headers: { 'user-agent': 'labcel-ia' }, signal: AbortSignal.timeout(15000) })
      if (!y.ok) continue
      const texto = await y.text()
      publicada ??= /^releaseDate:\s*'?([^'\s]+)'?/m.exec(texto)?.[1] || null
      archivos.push({ nombre: yml, url: `${base}/${yml}`, tam: Buffer.byteLength(texto) })
      // Cada instalador: «- url: Nombre.exe» seguido de su «size: N».
      for (const m of texto.matchAll(/url:\s*([\w.-]+)\s*\n(?:\s+\w+:.*\n)*?\s+size:\s*(\d+)/g)) {
        if (!archivos.some((a) => a.nombre === m[1])) archivos.push({ nombre: m[1], url: `${base}/${encodeURIComponent(m[1])}`, tam: Number(m[2]) })
      }
    }
    if (!archivos.length) throw new Error(`El Release ${tag} de ${repo} aún no tiene instaladores`)
    return { version: decodeURIComponent(tag).replace(/^v/, ''), publicada, notas: '', archivos }
  }

  async function ultimo() {
    const repo = ajustes.general().repo_actualizaciones
    if (!repo) throw new Error('No hay repo de actualizaciones (Modo dev → Actualizaciones)')
    if (cache && cache.repo === repo && Date.now() - cache.cuando < cacheMs) return cache.release
    let release
    if (!ajustes.llave('github')) release = await ultimoWeb(repo)
    else {
      const r = await fetch(`${API}/repos/${repo}/releases/latest`, { headers: cabeceras({ accept: 'application/vnd.github+json' }), signal: AbortSignal.timeout(15000) })
      if (r.status === 403 || r.status === 429) release = await ultimoWeb(repo) // límite de la API: si el repo es público, sirve igual
      else {
        if (r.status === 404) throw new Error(`No encontré Releases en ${repo} (¿repo privado sin token de GitHub, o sin versiones publicadas?)`)
        if (r.status === 401) throw new Error('El token de GitHub no sirve o venció')
        if (!r.ok) throw new Error(`GitHub respondió ${r.status}`)
        const j = await r.json()
        release = {
          version: String(j.tag_name || '').replace(/^v/, ''),
          publicada: j.published_at,
          notas: String(j.body || '').slice(0, 2000),
          archivos: (j.assets || []).map((a) => ({ nombre: a.name, id: a.id, tam: a.size })),
        }
      }
    }
    cache = { repo, cuando: Date.now(), release }
    return release
  }

  return {
    ultimo,
    olvidar: () => (cache = null),
    descargas: () => descargando,
    // Manda al cliente un archivo del último Release (latest.yml, el .exe, el .dmg…).
    async enviar(nombre, res) {
      if (!RX_ARCHIVO.test(nombre)) throw Object.assign(new Error('Nombre inválido'), { codigo: 400 })
      const rel = await ultimo()
      const a = rel.archivos.find((x) => x.nombre === nombre)
      if (!a) throw Object.assign(new Error('No existe en el último Release'), { codigo: 404 })
      const repo = ajustes.general().repo_actualizaciones
      // GitHub redirige a su almacenamiento; fetch quita el token al cambiar de dominio.
      const r = a.url
        ? await fetch(a.url, { headers: { 'user-agent': 'labcel-ia' } })
        : await fetch(`${API}/repos/${repo}/releases/assets/${a.id}`, { headers: cabeceras({ accept: 'application/octet-stream' }) })
      if (!r.ok || !r.body) throw Object.assign(new Error(`GitHub respondió ${r.status}`), { codigo: 502 })
      res.writeHead(200, {
        'content-type': nombre.endsWith('.yml') ? 'text/yaml; charset=utf-8' : 'application/octet-stream',
        ...(a.tam ? { 'content-length': a.tam } : {}),
        ...(/\.(exe|dmg|zip)$/.test(nombre) ? { 'content-disposition': `attachment; filename="${nombre}"` } : {}),
        'cache-control': 'no-store',
      })
      const instalador = /\.(exe|dmg|zip)$/.test(nombre)
      if (instalador) descargando++
      const lector = r.body.getReader()
      // Si la app se desconecta, se deja de bajar de GitHub (y no se queda esperando un «drain» que nunca llega).
      let cerrada = false
      const alCerrar = () => {
        cerrada = true
        lector.cancel().catch(() => {})
        res.emit('drain')
      }
      res.once?.('close', alCerrar)
      // Una descarga parada (la computadora se durmió) no detiene la actualización del servidor: sin avanzar en `paradaMs` se corta.
      let avance = Date.now()
      const vigia = setInterval(() => {
        if (Date.now() - avance > paradaMs) res.destroy?.()
      }, Math.min(paradaMs, 10e3))
      vigia.unref?.()
      try {
        for (;;) {
          const { done, value } = await lector.read()
          if (done || cerrada) break
          avance = Date.now()
          if (!res.write(value)) await new Promise((ok) => res.once('drain', ok))
        }
        if (!cerrada) res.end()
      } catch (e) {
        // A media descarga ya no se puede mandar un error: se corta la conexión para que la app lo sepa (no un
        // archivo incompleto que parezca bueno).
        if (res.destroy) res.destroy(e)
        else throw e
      } finally {
        clearInterval(vigia)
        res.off?.('close', alCerrar)
        if (instalador) descargando--
      }
    },
  }
}
