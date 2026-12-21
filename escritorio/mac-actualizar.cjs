// Actualizar en Mac sin arrastrar nada (1.32.13). Sin la firma de Apple, electron-updater no puede reemplazar la app;
// antes se bajaba el instalador y la persona tenía que cerrar la app, arrastrarla a Aplicaciones y elegir «Reemplazar»
// (si la app seguía abierta: «No se puede completar la operación porque el elemento está en uso»).
//
// Ahora: la app deja corriendo un script aparte (bash) y se cierra. El script espera a que la app termine, abre el
// .dmg ya revisado con su sha512 (sin mostrarlo), copia la app nueva junto a la vieja, cambia una por otra (si algo
// falla, regresa la vieja), cierra el .dmg y vuelve a abrir la app. Es la misma app que la persona ya instaló y abre;
// no se toca ningún ajuste de seguridad de la Mac.
'use strict'
const fs = require('node:fs')
const path = require('node:path')

// Dónde está instalada la app (la carpeta «LabCel IA.app») a partir del ejecutable. null si no es un .app normal
// (p. ej. se está abriendo desde el mismo .dmg).
function rutaApp(exe) {
  const app = path.posix.resolve(String(exe || '/'), '..', '..', '..')
  if (!app.endsWith('.app') || app.startsWith('/Volumes/')) return null
  return app
}

// ¿Esta cuenta puede cambiar la carpeta donde está la app? (una cuenta estándar no puede tocar /Applications)
function puedeReemplazar(app, sistema = fs) {
  if (!app) return false
  try {
    sistema.accessSync(path.dirname(app), fs.constants.W_OK)
    sistema.accessSync(app, fs.constants.W_OK)
    return true
  } catch {
    return false
  }
}

// El script. Argumentos: dmg, app destino, pid de la app, bitácora y (1.32.26) «no» para no volver a abrir la app (al salir). Los programas se pueden cambiar con variables
// (HDIUTIL, DITTO, ABRIR) solo para probarlo fuera de una Mac. Sin acentos pegados a variables: el bash de Mac es viejo.
const SCRIPT = `#!/bin/bash
DMG="$1"
DEST="$2"
PID="$3"
LOG="$4"
REABRIR="\${5:-si}"
HDIUTIL="\${HDIUTIL:-hdiutil}"
DITTO="\${DITTO:-ditto}"
ABRIR="\${ABRIR:-open}"
exec >>"$LOG" 2>&1
echo "== $(date) actualizar $DEST con $DMG"
# 1) Esperar a que la app se cierre (hasta 60 s).
n=0
while kill -0 "$PID" 2>/dev/null && [ $n -lt 120 ]; do sleep 0.5; n=$((n+1)); done
if kill -0 "$PID" 2>/dev/null; then echo "la app no se cerro"; exit 1; fi
# 2) Abrir el dmg sin mostrarlo.
MNT="$(mktemp -d "\${TMPDIR:-/tmp}/labcel-dmg.XXXXXX")"
if ! "$HDIUTIL" attach -nobrowse -noautoopen -readonly -mountpoint "$MNT" "$DMG"; then
  echo "no se pudo abrir el dmg"; [ "$REABRIR" = "no" ] || "$ABRIR" "$DEST"; exit 1
fi
NUEVA=""
for x in "$MNT"/*.app; do [ -d "$x" ] && NUEVA="$x" && break; done
OK=0
if [ -n "$NUEVA" ]; then
  # 3) Copiar junto a la vieja y cambiar una por otra; si algo falla, se regresa la vieja.
  rm -rf "$DEST.nueva" "$DEST.vieja"
  if "$DITTO" "$NUEVA" "$DEST.nueva"; then
    if mv "$DEST" "$DEST.vieja"; then
      if mv "$DEST.nueva" "$DEST"; then OK=1; rm -rf "$DEST.vieja"
      else mv "$DEST.vieja" "$DEST"; fi
    fi
  fi
  rm -rf "$DEST.nueva"
else
  echo "el dmg no trae la app"
fi
"$HDIUTIL" detach "$MNT" -quiet || "$HDIUTIL" detach "$MNT" -force -quiet
rmdir "$MNT" 2>/dev/null
echo "listo: $OK"
# 4) Volver a abrir la app (la nueva, o la de antes si no se pudo), salvo que se haya cerrado a propósito.
[ "$REABRIR" = "no" ] || "$ABRIR" "$DEST"
`

// Escribe el script en una carpeta temporal y devuelve su ruta.
function escribirScript(carpeta) {
  fs.mkdirSync(carpeta, { recursive: true })
  const ruta = path.join(carpeta, 'labcel-actualizar.sh')
  fs.writeFileSync(ruta, SCRIPT, { mode: 0o755 })
  return ruta
}

module.exports = { rutaApp, puedeReemplazar, SCRIPT, escribirScript }
