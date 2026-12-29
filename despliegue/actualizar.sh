#!/usr/bin/env bash
# Actualiza LabCel IA en un VPS a la última versión publicada (el Release de GitHub), solo si nadie la está usando.
#
# Lo corre systemd cada 3 minutos (labcel-ia-actualizar.timer): una versión nueva se instala en cuanto sale, apenas
# nadie esté a media pregunta. A mano (aunque alguien la esté usando):
#   sudo bash /opt/labcel-ia/despliegue/actualizar.sh --ya
#
# Pasos: ¿hay versión nueva? → la prepara aparte, con sus dependencias, mientras la de ahora sigue trabajando (.nueva/) →
# espera a que esté libre → para el servicio → copia la base → cambia los archivos → arranca → comprueba /api/version.
# Así solo está apagado unos segundos (1.50). Las llamadas no se esperan: siguen solas (public/aguante.js).
# Si algo falla, regresa a la versión anterior, lo anota y no vuelve a intentar esa misma versión (a mano: --ya).
# El resultado queda en <datos>/actualizacion-servidor.json (se ve en Modo dev → Actualizaciones) y en
#   journalctl -u labcel-ia-actualizar
set -uo pipefail

DIR="${LABCEL_DIR:-/opt/labcel-ia}"
USUARIO="${LABCEL_USUARIO:-labcel}"
SERVICIO="${LABCEL_SERVICIO:-labcel-ia}"
REPO="${LABCEL_REPO:-sylent1727/LabCelA}"
SYSTEMCTL="${LABCEL_SYSTEMCTL:-systemctl}"
INSTALAR="${LABCEL_INSTALAR:-npm ci --omit=dev --no-audit --no-fund --loglevel=error}"
ESPERA_LIBRE="${LABCEL_ESPERA_LIBRE:-150}" # segundos que espera un momento libre en cada turno, ya con todo preparado
ESPERA="${LABCEL_ESPERA:-60}" # segundos máximos para que arranque la versión nueva
UNIDADES="${LABCEL_UNIDADES:-/etc/systemd/system}"
YA=0
[ "${1:-}" = "--ya" ] && YA=1

log() { echo "[actualizar] $*"; }
cd "$DIR" || { log "No existe $DIR"; exit 1; }

# git y npm corren como el usuario del servicio (no como root): así los archivos siguen siendo suyos.
como_usuario() {
  if [ "$(id -un)" = "$USUARIO" ]; then "$@"; else runuser -u "$USUARIO" -- "$@"; fi
}

PUERTO=$(node -e "try { console.log(require('./config.json').puerto || 8787) } catch { console.log(8787) }")
DATOS=$(node -e "const p = require('path'); let d = 'datos'; try { d = require('./config.json').datos || d } catch {} console.log(p.resolve(d))")
ESTADO="$DATOS/actualizacion-servidor.json"

anotar() { # resultado, de, a, detalle
  node -e 'const [f, resultado, de, a, detalle] = process.argv.slice(1); require("fs").writeFileSync(f, JSON.stringify({ cuando: new Date().toISOString(), resultado, de, a, detalle }))' \
    "$ESTADO" "$1" "$2" "$3" "${4:-}" 2>/dev/null
  [ "$(id -un)" = "$USUARIO" ] || chown "$USUARIO" "$ESTADO" 2>/dev/null || true
}

version_corriendo() {
  curl -fsS --max-time 3 "http://127.0.0.1:$PUERTO/api/version" 2>/dev/null |
    node -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => { try { console.log(JSON.parse(s).version || "") } catch { console.log("") } })'
}

# 0) Si cambiaron los servicios de systemd de LabCel que ya están instalados (p. ej. el horario de este temporizador),
#    se ponen los nuevos. Los ajustes propios van en «systemctl edit …» (carpetas .d), que no se tocan.
if [ -w "$UNIDADES" ]; then
  cambio=0
  for u in labcel-ia-actualizar.service labcel-ia-actualizar.timer labcel-ventanas@.service; do
    [ -f "$UNIDADES/$u" ] && [ -f "despliegue/$u" ] || continue
    cmp -s "despliegue/$u" "$UNIDADES/$u" && continue
    cp "despliegue/$u" "$UNIDADES/$u" && cambio=1 && log "Instalé la versión nueva de $u."
  done
  if [ "$cambio" -eq 1 ]; then
    $SYSTEMCTL daemon-reload || true
    $SYSTEMCTL restart labcel-ia-actualizar.timer || true
  fi
fi

# El agente de ventanas (labcel-ventanas@<cuenta>) sigue con el código con el que arrancó: si alguno de sus archivos es más nuevo
# (llegó una versión), se reinicia para que use el nuevo.
if [ "$(id -u)" = 0 ]; then
  AGENTE=$(stat -c %Y "$DIR"/agente-ventanas/*.js 2>/dev/null | sort -n | tail -1)
  for u in $($SYSTEMCTL list-units --plain --no-legend --state=active 'labcel-ventanas@*.service' 2>/dev/null | awk '{print $1}'); do
    inicio=$($SYSTEMCTL show -p ActiveEnterTimestamp --value "$u" 2>/dev/null)
    [ -n "$inicio" ] || continue
    if [ "$(date -d "$inicio" +%s 2>/dev/null || echo 0)" -lt "${AGENTE:-0}" ]; then
      $SYSTEMCTL restart "$u" && log "Reinicié $u para que use el agente de ventanas nuevo."
    fi
  done
fi

# 1) ¿Cuál es la última versión publicada? (la liga normal de GitHub, no su API: no tiene límite por hora)
if [ -n "${LABCEL_ULTIMA_TAG:-}" ]; then
  TAG="$LABCEL_ULTIMA_TAG"
else
  UBICACION=$(curl -fsS --max-time 20 -o /dev/null -w '%{redirect_url}' "https://github.com/$REPO/releases/latest" 2>/dev/null)
  TAG="${UBICACION##*/tag/}"
fi
if ! printf '%s' "$TAG" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$'; then
  log "No pude saber la última versión publicada (¿sin internet?). Se intenta en el siguiente turno."
  exit 0
fi
NUEVA="${TAG#v}"
ACTUAL=$(node -p "require('./package.json').version")
if ! node -e 'const [a, b] = process.argv.slice(1).map((v) => v.split(".").map(Number)); for (let i = 0; i < 3; i++) if (a[i] !== b[i]) process.exit(a[i] > b[i] ? 0 : 1); process.exit(1)' "$NUEVA" "$ACTUAL"; then
  [ -t 1 ] && log "Al día ($ACTUAL)." # cada 3 minutos: en el registro solo cuando pasa algo
  exit 0
fi

if [ "$YA" -eq 0 ] && [ "$(cat .nueva-fallo 2>/dev/null)" = "$TAG" ]; then
  [ -t 1 ] && log "La $NUEVA ya falló al arrancar; se espera la siguiente (para intentarla de todos modos: --ya)."
  exit 0
fi

ocupado() { # preguntas o aprobaciones en curso, tareas corriendo… (una llamada sigue sola, no cuenta)
  curl -fsS --max-time 5 "http://127.0.0.1:$PUERTO/api/servidor/ocupado?llamadas=siguen" 2>/dev/null |
    node -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => { try { console.log(Number(JSON.parse(s).ocupado) || 0) } catch { console.log(0) } })'
}

# 2) La versión nueva, lista aparte. Nada de esto toca a la que está corriendo.
if ! como_usuario git fetch --quiet --tags origin; then
  log "git fetch falló; no se cambió nada."
  anotar "falló" "$ACTUAL" "$NUEVA" "No se pudo bajar la versión (git fetch). No se cambió nada."
  exit 1
fi
if ! como_usuario git rev-parse -q --verify "refs/tags/$TAG^{commit}" >/dev/null; then
  log "No existe la etiqueta $TAG en el repositorio; no se cambió nada."
  anotar "falló" "$ACTUAL" "$NUEVA" "No existe la etiqueta $TAG. No se cambió nada."
  exit 1
fi
if [ "$(cat .nueva/lista 2>/dev/null)" != "$TAG" ]; then
  log "Preparando la $NUEVA (la $ACTUAL sigue trabajando)…"
  como_usuario rm -rf .nueva
  como_usuario mkdir -p .nueva
  if ! como_usuario sh -c "git show '$TAG:package.json' > .nueva/package.json && { git show '$TAG:package-lock.json' > .nueva/package-lock.json 2>/dev/null || rm -f .nueva/package-lock.json; } && cd .nueva && $INSTALAR"; then
    log "No se pudieron preparar las dependencias; no se cambió nada. Se intenta en el siguiente turno."
    anotar "falló" "$ACTUAL" "$NUEVA" "No se pudieron preparar las dependencias. No se cambió nada."
    exit 1
  fi
  como_usuario sh -c "echo '$TAG' > .nueva/lista"
fi

# 3) Un momento libre: apenas nadie esté a media pregunta.
i=0
while [ "$YA" -eq 0 ]; do
  OCUPADO=$(ocupado)
  [ "${OCUPADO:-0}" -gt 0 ] || break
  if [ "$i" -ge "$ESPERA_LIBRE" ]; then
    log "Hay $OCUPADO pregunta(s) o aprobación(es) en curso: la $NUEVA se instala en el siguiente turno."
    exit 0
  fi
  sleep 2
  i=$((i + 2))
done

log "Actualizando de $ACTUAL a ${NUEVA}…"
PREVIO=$(como_usuario git rev-parse HEAD)

regresar() { # motivo
  log "Falló: $1. Regresando a ${ACTUAL}…"
  como_usuario git -c advice.detachedHead=false checkout --quiet --force "$PREVIO" || true
  # Las dependencias de antes están guardadas tal cual: regresar tampoco tarda.
  if [ -d .nueva/node_modules-antes ]; then
    como_usuario rm -rf node_modules
    como_usuario mv .nueva/node_modules-antes node_modules || true
  fi
  como_usuario rm -rf .nueva
  como_usuario sh -c "echo '$TAG' > .nueva-fallo"
  $SYSTEMCTL restart "$SERVICIO" || true
  anotar "falló" "$ACTUAL" "$NUEVA" "$1. Se regresó a la $ACTUAL."
  exit 1
}

# 4) Para el servicio y guarda una copia de la base (la base no cambia mientras está parado).
$SYSTEMCTL stop "$SERVICIO"
COPIAS="$DATOS/antes-de-actualizar"
como_usuario mkdir -p "$COPIAS"
for f in "$DATOS"/mesa.db "$DATOS"/mesa.db-wal "$DATOS"/mesa.db-shm; do
  [ -f "$f" ] && como_usuario cp -p "$f" "$COPIAS/$ACTUAL-$(basename "$f")"
done
# Solo las 3 copias más nuevas.
ls -1t "$COPIAS"/*-mesa.db 2>/dev/null | tail -n +4 | while read -r viejo; do rm -f "$viejo" "$viejo-wal" "$viejo-shm"; done

# 5) Cambia a la versión nueva, con las dependencias que ya estaban preparadas.
como_usuario git -c advice.detachedHead=false checkout --quiet --force "$TAG" || regresar "no se pudo cambiar a $TAG"
if [ -d .nueva/node_modules ]; then
  if [ -d node_modules ]; then como_usuario mv node_modules .nueva/node_modules-antes || regresar "no se pudieron cambiar las dependencias"; fi
  como_usuario mv .nueva/node_modules node_modules || regresar "no se pudieron cambiar las dependencias"
fi

# 6) Arranca y comprueba que de verdad corre la versión nueva.
$SYSTEMCTL start "$SERVICIO" || regresar "el servicio no arrancó"
i=0
while [ "$i" -lt $((ESPERA * 2)) ]; do
  if [ "$(version_corriendo)" = "$NUEVA" ]; then
    log "Listo: corre la $NUEVA."
    como_usuario rm -rf .nueva .nueva-fallo
    anotar "actualizada" "$ACTUAL" "$NUEVA" ""
    $SYSTEMCTL try-restart 'labcel-ventanas@*.service' 2>/dev/null || true
    exit 0
  fi
  sleep 0.5
  i=$((i + 1))
done
$SYSTEMCTL stop "$SERVICIO" || true
regresar "la $NUEVA no respondió en $ESPERA segundos"
