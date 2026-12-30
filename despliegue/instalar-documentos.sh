#!/usr/bin/env bash
# Instala el editor de documentos (Collabora Online, gratis: Word, Excel, PowerPoint, PDF…) en el mismo VPS de LabCel IA (1.58).
#
#   sudo bash /opt/labcel-ia/despliegue/instalar-documentos.sh ia.tuempresa.com
#   sudo bash /opt/labcel-ia/despliegue/instalar-documentos.sh --quitar
#
# Solo escucha en 127.0.0.1:9980: se entra únicamente por LabCel, que pide la sesión y pasa lo de /office/ (src/documentos.js).
# Se puede correr otra vez sin problema. Los documentos no viven aquí, sino en la carpeta de datos de LabCel.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Córrelo con sudo."; exit 1; }
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1 # no reiniciar otros servicios del servidor
LLAVE=/usr/share/keyrings/collaboraonline-release-keyring.gpg
FUENTE=/etc/apt/sources.list.d/collaboraonline.sources

if [ "${1:-}" = "--quitar" ]; then
  apt-get -y purge coolwsd code-brand 'collaboraoffice*' && rm -rf "$LLAVE" "$FUENTE" /etc/systemd/system/coolwsd.service.d && systemctl daemon-reload
  exit
fi
DOMINIO="${1:?Uso: sudo bash instalar-documentos.sh ia.tuempresa.com}"
PUERTO_LABCEL="${2:-8787}"

curl -fsSL -m 60 -o "$LLAVE" https://collaboraoffice.com/downloads/gpg/collaboraonline-release-keyring.gpg
cat > "$FUENTE" <<FIN
Types: deb
URIs: https://www.collaboraoffice.com/repos/CollaboraOnline/CODE-deb
Suites: ./
Signed-By: $LLAVE
FIN
apt-get update -qq -o Dir::Etc::sourcelist="$FUENTE" -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=0
apt-get install -y -qq --no-install-recommends coolwsd code-brand collaboraofficebasis-es collaboraoffice-dict-es collaboraofficebasis-extension-pdf-import

pon() { coolconfig set "$1" "$2" > /dev/null; }
pon net.listen loopback
pon net.proto IPv4
pon net.service_root /office
pon ssl.enable false
pon ssl.termination true
pon server_name "$DOMINIO"
pon net.frame_ancestors "https://$DOMINIO"
pon admin_console.enable false
pon security.enable_macros_execution false
pon security.capabilities true
pon home_mode.enable false
pon welcome.onboarding.enable false # el recorrido sale en inglés
pon per_document.idle_timeout_secs 1800
pon per_document.autosave_duration_secs 60
pon num_prespawn_children 1
pon allowed_languages "es_MX es_ES en_US"
# Solo LabCel, en esta misma máquina, puede entregarle documentos.
python3 - "$PUERTO_LABCEL" <<'FIN'
import re, sys
f = '/etc/coolwsd/coolwsd.xml'
t = open(f, encoding='utf-8').read()
nuevo = '<alias_groups mode="groups"><group><host allow="true">http://127.0.0.1:%s</host></group></alias_groups>' % sys.argv[1]
t, n = re.subn(r'<alias_groups\b[^>]*?(/>|>.*?</alias_groups>)', nuevo, t, count=1, flags=re.S)
assert n == 1, 'no encontré alias_groups'
open(f, 'w', encoding='utf-8').write(t)
FIN
# Que un documento enorme nunca deje sin memoria al resto del servidor.
mkdir -p /etc/systemd/system/coolwsd.service.d
printf '[Service]\nMemoryHigh=4G\nMemoryMax=6G\nCPUWeight=50\nRestart=always\n' > /etc/systemd/system/coolwsd.service.d/labcel.conf
systemctl daemon-reload
systemctl enable -q coolwsd
systemctl restart coolwsd
for i in $(seq 1 30); do
  sleep 1
  curl -fs -m 3 http://127.0.0.1:9980/office/hosting/discovery > /dev/null && { echo "[documentos] editor listo"; exit 0; }
done
echo "[documentos] no contestó: journalctl -u coolwsd"; exit 1
