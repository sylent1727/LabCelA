// 1.35.1: el Release sale con Windows y la primera Mac que termine; nunca a medias.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const guion = fs.readFileSync(new URL('../despliegue/esperar-instaladores.sh', import.meta.url), 'utf8')
const yml = fs.readFileSync(new URL('../.github/workflows/app.yml', import.meta.url), 'utf8')
const hayBash = spawnSync('bash', ['-c', 'echo si'], { encoding: 'utf8' }).stdout?.trim() === 'si'

// gh de mentiras: contesta lo que le tocaría a cada vuelta.
function correr(vueltas) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mesa-esperar-'))
  try {
    vueltas.forEach((v, i) => {
      fs.writeFileSync(path.join(dir, `artifacts${i}`), (v.listos || []).join('\n') + '\n')
      fs.writeFileSync(path.join(dir, `jobs${i}`), Object.entries(v.tareas || {}).map(([k, c]) => `construir (${k})=${c}`).join('\n') + '\n')
    })
    fs.writeFileSync(path.join(dir, 'guion.sh'), `gh() { case "$2" in *artifacts*) cat "artifacts$i";; *) cat "jobs$i";; esac; }\n${guion}`)
    const r = spawnSync('bash', ['guion.sh'], { cwd: dir, encoding: 'utf8', env: { ...process.env, REPO: 'x/y', CORRIDA: '1', GITHUB_OUTPUT: 'salida', ESPERA: '0', VUELTAS: String(vueltas.length) } })
    return { codigo: r.status, texto: r.stdout + r.stderr, salida: fs.existsSync(path.join(dir, 'salida')) ? fs.readFileSync(path.join(dir, 'salida'), 'utf8').trim() : '' }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
const W = 'LabCel-IA-windows-latest'
const M = 'LabCel-IA-macos-latest'
const I = 'LabCel-IA-macos-15-intel'

test('publicar: con Windows y una Mac basta, aunque la otra siga en fila o falle', { skip: !hayBash }, () => {
  assert.equal(correr([{ tareas: { 'windows-latest': 'null', 'macos-latest': 'null', 'macos-15-intel': 'null' } }, { listos: [W] }, { listos: [W, M], tareas: { 'macos-15-intel': 'null' } }]).salida, `mac=${M}`)
  assert.equal(correr([{ listos: [W], tareas: { 'macos-latest': 'failure', 'macos-15-intel': 'null' } }, { listos: [W, I], tareas: { 'macos-latest': 'failure' } }]).salida, `mac=${I}`)
})

test('publicar: nunca a medias', { skip: !hayBash }, () => {
  for (const [vueltas, dice] of [
    [[{ listos: [M], tareas: { 'windows-latest': 'failure' } }], /Falló Windows/],
    [[{ listos: [W], tareas: { 'macos-latest': 'failure', 'macos-15-intel': 'cancelled' } }], /Ninguna Mac/],
    [[{ listos: [W] }, { listos: [M] }], /demasiado tiempo/],
  ]) {
    const r = correr(vueltas)
    assert.equal(r.codigo, 1)
    assert.match(r.texto, dice)
    assert.equal(r.salida, '')
  }
})

test('la receta y el guion piden las mismas máquinas', () => {
  const pedidas = yml.match(/os: \[([^\]]+)\]/)[1].split(', ')
  const macs = guion.match(/MACS=\(([^)]+)\)/)[1].replaceAll("'", '').split(' ')
  assert.deepEqual(pedidas, ['windows-latest', ...macs])
  assert.match(yml, /name: LabCel-IA-\$\{\{ matrix\.os \}\}/)
  assert.match(yml, /actions: read/)
})

test('ya publicada, solo se cancela si una Mac sigue en la fila', { skip: !hayBash }, () => {
  const soltar = fs.readFileSync(new URL('../despliegue/soltar-mac.sh', import.meta.url), 'utf8')
  const cancela = (enFila) => {
    const r = spawnSync('bash', ['-s'], { input: `gh() { if [ "$1" = run ]; then echo "CANCELADA $3"; else printf '%s\\n' "$EN_FILA"; fi; }\n${soltar}`, encoding: 'utf8', env: { ...process.env, REPO: 'x/y', CORRIDA: '77', EN_FILA: enFila } })
    assert.equal(r.status, 0, r.stderr)
    return r.stdout.includes('CANCELADA 77')
  }
  assert.equal(cancela('construir (macos-latest)'), true)
  assert.equal(cancela(''), false, 'nada en la fila')
  assert.equal(cancela('otra tarea'), false)
  const tarea = yml.slice(yml.indexOf('  soltar:'))
  assert.match(tarea, /needs: \[revisar, publicar\][\s\S]*actions: write[\s\S]*bash despliegue\/soltar-mac\.sh/, 'solo después de publicar')
})
