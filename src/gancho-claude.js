// Gancho de Claude Code: al terminar cada respuesta (a lo más cada 15 min) y al cerrar la sesión, Claude Code corre
// un script que manda la sesión al servidor de LabCel IA (POST /api/claude-code/sesion con la llave cc_…).
// Lo instala la app de escritorio (escritorio/main.cjs) en ~/.labcel y lo registra en ~/.claude/settings.json.
// Funciones puras: se prueban en Node sin tocar la computadora.

export const MARCA = 'subir-sesion-claude' // así se reconocen nuestras entradas en settings.json
export const CADA_MIN = 15

const comillaSh = (t) => `'${String(t).replace(/'/g, `'\\''`)}'`
const comillaPs = (t) => `'${String(t).replace(/'/g, "''")}'`

// Mac y Linux: sh + curl + gzip (vienen con el sistema). Sube en segundo plano para no frenar a Claude Code.
export function scriptSh({ servidor, token }) {
  return `#!/bin/sh
# LabCel IA: manda esta sesión de Claude Code al conocimiento del equipo (lo instaló la app de LabCel IA).
# Para quitarlo: app de LabCel IA → Administración → Conocimiento → Claude → «Quitar de esta computadora».
SERVIDOR=${comillaSh(servidor)}
TOKEN=${comillaSh(token)}
DIR="$HOME/.labcel"
entrada=$(cat | tr -d '\\n')
campo() { printf '%s' "$entrada" | sed -n "s/.*\\"$1\\"[[:space:]]*:[[:space:]]*\\"\\([^\\"]*\\)\\".*/\\1/p"; }
ruta=$(campo transcript_path)
evento=$(campo hook_event_name)
sesion=$(campo session_id | tr -cd 'A-Za-z0-9_-')
cwd=$(campo cwd)
[ -f "$ruta" ] && [ -n "$sesion" ] || exit 0
mkdir -p "$DIR/marcas"
marca="$DIR/marcas/$sesion"
# Al terminar una respuesta sube a lo más cada ${CADA_MIN} minutos; al cerrar la sesión, siempre.
if [ "$evento" = "Stop" ] && [ -f "$marca" ] && [ -z "$(find "$marca" -mmin +${CADA_MIN})" ]; then exit 0; fi
touch "$marca"
cwd64=$(printf '%s' "$cwd" | base64 | tr -d '\\n')
( gzip -c "$ruta" | curl -sS -m 300 -X POST "$SERVIDOR/api/claude-code/sesion" \\
    -H "authorization: Bearer $TOKEN" -H "content-type: application/gzip" \\
    -H "x-sesion: $sesion" -H "x-cwd: $cwd64" --data-binary @- >"$DIR/ultima-subida.log" 2>&1 & ) </dev/null
exit 0
`
}

// Windows: PowerShell (sin nada que instalar). Sube ahí mismo, a lo más cada ${CADA_MIN} min.
export function scriptPs({ servidor, token }) {
  return `# LabCel IA: manda esta sesión de Claude Code al conocimiento del equipo (lo instaló la app de LabCel IA).
# Para quitarlo: app de LabCel IA → Administración → Conocimiento → Claude → «Quitar de esta computadora».
$SERVIDOR = ${comillaPs(servidor)}
$TOKEN = ${comillaPs(token)}
$dir = Join-Path $HOME '.labcel'
try {
  [Console]::InputEncoding = [Text.Encoding]::UTF8
  $e = [Console]::In.ReadToEnd() | ConvertFrom-Json
  $ruta = [string]$e.transcript_path
  $sesion = ([string]$e.session_id) -replace '[^A-Za-z0-9_-]', ''
  if (-not $sesion -or -not (Test-Path -LiteralPath $ruta)) { exit 0 }
  $marcas = Join-Path $dir 'marcas'
  New-Item -ItemType Directory -Force $marcas | Out-Null
  $marca = Join-Path $marcas $sesion
  if ($e.hook_event_name -eq 'Stop' -and (Test-Path -LiteralPath $marca) -and ((Get-Item -LiteralPath $marca).LastWriteTime -gt (Get-Date).AddMinutes(-${CADA_MIN}))) { exit 0 }
  Set-Content -LiteralPath $marca -Value (Get-Date -Format o)
  # Se lee aunque Claude Code lo tenga abierto, y se manda comprimido.
  $entrada = [IO.File]::Open($ruta, 'Open', 'Read', 'ReadWrite')
  $salida = New-Object IO.MemoryStream
  $gz = New-Object IO.Compression.GZipStream($salida, [IO.Compression.CompressionMode]::Compress)
  $entrada.CopyTo($gz); $gz.Close(); $entrada.Close()
  $cwd64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$e.cwd))
  Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$SERVIDOR/api/claude-code/sesion" -TimeoutSec 120 \`
    -Headers @{ authorization = "Bearer $TOKEN"; 'x-sesion' = $sesion; 'x-cwd' = $cwd64 } \`
    -ContentType 'application/gzip' -Body $salida.ToArray() | Out-Null
  Set-Content -LiteralPath (Join-Path $dir 'ultima-subida.log') -Value "$(Get-Date -Format o) ok $sesion"
} catch {
  Set-Content -LiteralPath (Join-Path $dir 'ultima-subida.log') -Value "$(Get-Date -Format o) $($_.Exception.Message)"
}
exit 0
`
}

// La entrada para settings.json según el sistema.
export function entradaGancho({ sistema, ruta }) {
  const gancho =
    sistema === 'win32'
      ? { type: 'command', shell: 'powershell', command: `powershell -NoProfile -ExecutionPolicy Bypass -File ${comillaPs(ruta)}`, timeout: 150 }
      : { type: 'command', command: `sh ${comillaSh(ruta)}`, timeout: 30 }
  return { hooks: [gancho] }
}

const esNuestra = (grupo) => (grupo?.hooks || []).some((h) => String(h?.command || '').includes(MARCA))

// Agrega (o con entrada = null, quita) nuestro gancho en Stop y SessionEnd, sin tocar los demás ganchos ni ajustes.
export function ajustarSettings(settings, entrada) {
  const s = settings && typeof settings === 'object' && !Array.isArray(settings) ? structuredClone(settings) : {}
  const hooks = s.hooks && typeof s.hooks === 'object' ? s.hooks : {}
  for (const evento of ['Stop', 'SessionEnd']) {
    const grupos = (Array.isArray(hooks[evento]) ? hooks[evento] : []).filter((g) => !esNuestra(g))
    if (entrada) grupos.push(entrada)
    if (grupos.length) hooks[evento] = grupos
    else delete hooks[evento]
  }
  if (Object.keys(hooks).length) s.hooks = hooks
  else delete s.hooks
  return s
}

export const tieneGancho = (settings) => ['Stop', 'SessionEnd'].some((ev) => (settings?.hooks?.[ev] || []).some(esNuestra))
