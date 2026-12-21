#!/usr/bin/env bash
# Instala el relevo de las llamadas (coturn, servidor TURN) en el mismo VPS de LabCel IA y lo conecta a LabCel.
# Sin relevo, dos computadoras cuyas redes no dejan conectarse directo (oficinas, datos del celular, routers sin
# «hairpin») se ven en la llamada pero no se conectan («No se pudo conectar con alguien de la llamada»).
#
#   sudo bash /opt/labcel-ia/despliegue/instalar-turn.sh                 (toma el dominio del Caddyfile)
#   sudo bash /opt/labcel-ia/despliegue/instalar-turn.sh ia.tuempresa.com
#
# Se puede correr otra vez sin problema (conserva el secreto). El secreto nunca se imprime: LabCel lo guarda cifrado
# y con él saca claves que vencen en 12 horas para cada persona.
# Si el proveedor del VPS tiene firewall en su panel, abrir ahí también: 3478 UDP y TCP, y 49160-49200 UDP.
set -euo pipefail

DIR="${LABCEL_DIR:-/opt/labcel-ia}"
USUARIO="${LABCEL_USUARIO:-labcel}"
CONF="${TURN_CONF:-/etc/turnserver.conf}"
PUERTO=3478
MIN=49160
MAX=49200

log() { echo "[turn] $*"; }

# El Node con el que corre LabCel (con sudo, «node» puede ser el del sistema, más viejo y sin node:sqlite):
# LABCEL_NODE, o el de la unidad de systemd del servicio, o /opt/labcel-node, o el «node» del PATH.
SERVICIO="${LABCEL_SERVICIO:-labcel-ia}"
nodo_de_labcel() {
  if [ -n "${LABCEL_NODE:-}" ]; then echo "$LABCEL_NODE"; return; fi
  local de_unidad
  de_unidad=$(systemctl show -p ExecStart "$SERVICIO" 2>/dev/null | sed -n 's/.*path=\([^ ;]*\).*/\1/p' | head -1)
  if [ -n "$de_unidad" ] && [ "$(basename "$de_unidad")" = "node" ] && [ -x "$de_unidad" ]; then echo "$de_unidad"; return; fi
  for n in /opt/labcel-node/bin/node /opt/labcel-node/node; do [ -x "$n" ] && { echo "$n"; return; }; done
  command -v node
}
[ "$(id -u)" -eq 0 ] || { log "Córrelo con sudo."; exit 1; }

DOMINIO="${1:-}"
if [ -z "$DOMINIO" ]; then
  DOMINIO=$(awk '/^[A-Za-z0-9.-]+\.[A-Za-z]+[ \t]*\{/ { print $1; exit }' /etc/caddy/Caddyfile 2>/dev/null || true)
fi
[ -n "$DOMINIO" ] || { log "No encontré el dominio. Uso: sudo bash instalar-turn.sh ia.tuempresa.com"; exit 1; }
log "Dominio: $DOMINIO"

log "Instalando coturn…"
apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq coturn >/dev/null

# El secreto se conserva si ya lo había puesto este script (así no se invalidan las claves de llamadas en curso).
SECRETO=""
if [ -f "$CONF" ] && grep -q 'LabCel IA' "$CONF"; then
  SECRETO=$(sed -n 's/^static-auth-secret=//p' "$CONF" | head -1)
fi
[ -n "$SECRETO" ] || SECRETO=$(openssl rand -hex 32)

# IP pública (solo hace falta si el VPS está detrás de NAT, como en algunas nubes; no estorba si no).
IP=$(curl -fsS4 --max-time 5 https://api.ipify.org 2>/dev/null || true)

umask 077
cat > "$CONF" <<EOF
# Relevo de las llamadas de LabCel IA (lo escribió despliegue/instalar-turn.sh; se puede volver a correr).
listening-port=$PUERTO
fingerprint
use-auth-secret
static-auth-secret=$SECRETO
realm=$DOMINIO
server-name=$DOMINIO
min-port=$MIN
max-port=$MAX
total-quota=60
user-quota=12
stale-nonce=600
no-cli
no-multicast-peers
no-tlsv1
no-tlsv1_1
${IP:+external-ip=$IP}
# Nunca sirve de puente hacia la red interna del VPS ni a direcciones privadas.
denied-peer-ip=0.0.0.0-0.255.255.255
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.0.0.0-192.0.0.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=198.18.0.0-198.19.255.255
denied-peer-ip=::1
denied-peer-ip=fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
denied-peer-ip=fe80::-febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff
EOF
chown root:turnserver "$CONF" 2>/dev/null || true
chmod 640 "$CONF"
[ -f /etc/default/coturn ] && sed -i 's/^#*[ \t]*TURNSERVER_ENABLED=.*/TURNSERVER_ENABLED=1/' /etc/default/coturn

systemctl enable coturn >/dev/null 2>&1 || true
systemctl restart coturn
sleep 1
systemctl is-active --quiet coturn || { log "coturn no arrancó: journalctl -u coturn"; exit 1; }
log "coturn corriendo en el puerto $PUERTO (UDP y TCP)."

if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q 'Status: active'; then
  ufw allow $PUERTO/udp >/dev/null
  ufw allow $PUERTO/tcp >/dev/null
  ufw allow $MIN:$MAX/udp >/dev/null
  log "Firewall del VPS (ufw): abiertos $PUERTO UDP/TCP y $MIN-$MAX UDP."
fi

# A LabCel: el secreto va por la entrada estándar (no queda en la lista de procesos ni en pantalla).
cd "$DIR"
NODO=$(nodo_de_labcel)
VERSION=$("$NODO" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
if [ "${VERSION:-0}" -lt 22 ]; then
  log "El Node encontrado ($NODO, versión ${VERSION:-?}) es muy viejo para LabCel. Córrelo con LABCEL_NODE=<ruta del Node de LabCel>."
  exit 1
fi
log "Node de LabCel: $NODO (v$VERSION)"
printf '%s' "$SECRETO" | runuser -u "$USUARIO" -- "$NODO" src/cli.js turn \
  --urls "turn:$DOMINIO:$PUERTO?transport=udp,turn:$DOMINIO:$PUERTO?transport=tcp" --secreto-de -
log "Listo. Las llamadas nuevas ya usan el relevo (no hace falta reiniciar LabCel)."
log "Si el VPS tiene firewall en el panel del proveedor, abre ahí: $PUERTO UDP y TCP, y $MIN-$MAX UDP."
