// v1.13: actualizaciones sin la API de GitHub (sin límite por hora) cuando no hay token o la API dice «demasiadas».
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { crearActualizaciones } from '../src/actualizaciones.js'

const LATEST = `version: 1.13.0
files:
  - url: LabCel-IA-Setup-1.13.0.exe
    sha512: abc
    size: 120
path: LabCel-IA-Setup-1.13.0.exe
`
const LATEST_MAC = `version: 1.13.0
files:
  - url: LabCel-IA-1.13.0-x64.dmg
    sha512: def
    size: 130
  - url: LabCel-IA-1.13.0-arm64.dmg
    sha512: ghi
    size: 140
`

// GitHub falso: la API responde con `api`; las ligas normales redirigen y sirven los .yml y el instalador.
function githubFalso(api) {
  const vistos = []
  const fetch = async (url, op = {}) => {
    url = String(url)
    vistos.push({ url, redirect: op.redirect })
    if (url.startsWith('https://api.github.com/')) return api()
    if (url === 'https://github.com/sylent1727/LabCelA/releases/latest') {
      return new Response(null, { status: 302, headers: { location: 'https://github.com/sylent1727/LabCelA/releases/tag/v1.13.0' } })
    }
    const base = 'https://github.com/sylent1727/LabCelA/releases/download/v1.13.0/'
    if (url === base + 'latest.yml') return new Response(LATEST)
    if (url === base + 'latest-mac.yml') return new Response(LATEST_MAC)
    if (url === base + 'LabCel-IA-Setup-1.13.0.exe') return new Response('EXE')
    return new Response('no', { status: 404 })
  }
  return { fetch, vistos }
}
const ajustes = (token) => ({ llave: () => token, general: () => ({ repo_actualizaciones: 'sylent1727/LabCelA' }) })
const respuesta = () => {
  const partes = []
  const res = { writeHead: (c, h) => ((res.codigo = c), (res.h = h)), write: (d) => (partes.push(Buffer.from(d)), true), end: () => (res.texto = Buffer.concat(partes).toString()), once() {} }
  return res
}

test('actualizaciones sin token: versión e instaladores de las ligas normales de GitHub, sin tocar la API', async () => {
  const gh = githubFalso(() => {
    throw new Error('no debe usar la API')
  })
  const original = globalThis.fetch
  globalThis.fetch = gh.fetch
  try {
    const act = crearActualizaciones({ ajustes: ajustes(null) })
    const r = await act.ultimo()
    assert.equal(r.version, '1.13.0')
    assert.deepEqual(
      r.archivos.map((a) => [a.nombre, a.tam]),
      [['latest.yml', LATEST.length], ['LabCel-IA-Setup-1.13.0.exe', 120], ['latest-mac.yml', LATEST_MAC.length], ['LabCel-IA-1.13.0-x64.dmg', 130], ['LabCel-IA-1.13.0-arm64.dmg', 140]]
    )
    assert.equal(gh.vistos[0].redirect, 'manual')
    const res = respuesta()
    await act.enviar('LabCel-IA-Setup-1.13.0.exe', res)
    assert.equal(res.codigo, 200)
    assert.equal(res.h['content-length'], 120)
    assert.equal(res.texto, 'EXE')
    await assert.rejects(act.enviar('otro.exe', respuesta()), /No existe/)
    assert.ok(gh.vistos.every((v) => !v.url.startsWith('https://api.github.com/')))
  } finally {
    globalThis.fetch = original
  }
})

test('actualizaciones con token: si la API responde 403 (límite), usa las ligas normales', async () => {
  const gh = githubFalso(() => new Response('{"message":"API rate limit exceeded"}', { status: 403 }))
  const original = globalThis.fetch
  globalThis.fetch = gh.fetch
  try {
    const r = await crearActualizaciones({ ajustes: ajustes('github_pat_prueba_0000') }).ultimo()
    assert.equal(r.version, '1.13.0')
    assert.equal(r.archivos.length, 5)
  } finally {
    globalThis.fetch = original
  }
})
