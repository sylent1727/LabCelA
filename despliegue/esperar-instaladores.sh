#!/usr/bin/env bash
# Lo corre GitHub al publicar (.github/workflows/app.yml): espera el instalador de Windows y el de la PRIMERA Mac que
# termine bien. Se piden dos tipos de Mac porque a veces GitHub no tiene libre uno («not acquired by Runner»: la 1.35.0
# falló dos veces por eso). Deja en $GITHUB_OUTPUT mac=<nombre del artefacto>. Nunca deja publicar sin los dos sistemas.
# Usa: GH_TOKEN, REPO, CORRIDA. Para probar: ESPERA (segundos entre vueltas) y VUELTAS.
set -euo pipefail
WINDOWS='LabCel-IA-windows-latest'
MACS=('macos-latest' 'macos-15-intel')
for ((i = 0; i < ${VUELTAS:-120}; i++)); do
  ((i == 0)) || sleep "${ESPERA:-30}"
  # Una consulta que falle no tumba la publicación: se vuelve a preguntar.
  listos=$(gh api "repos/$REPO/actions/runs/$CORRIDA/artifacts?per_page=100" --jq '.artifacts[].name') || continue
  tareas=$(gh api "repos/$REPO/actions/runs/$CORRIDA/jobs?per_page=100" --jq '.jobs[] | "\(.name)=\(.conclusion)"') || continue
  fallo() { grep -qE "^construir \($1\)=(failure|cancelled|timed_out)$" <<< "$tareas"; }
  if fallo windows-latest; then echo '::error::Falló Windows: no se publica un Release a medias'; exit 1; fi
  vivas=0
  for m in "${MACS[@]}"; do
    if grep -qx "LabCel-IA-$m" <<< "$listos" && grep -qx "$WINDOWS" <<< "$listos"; then
      echo "Listos Windows y Mac ($m)"
      echo "mac=LabCel-IA-$m" >> "$GITHUB_OUTPUT"
      exit 0
    fi
    fallo "$m" || vivas=$((vivas + 1))
  done
  if ((vivas == 0)); then echo '::error::Ninguna Mac pudo armar el instalador: no se publica un Release a medias'; exit 1; fi
done
echo '::error::Pasó demasiado tiempo sin los dos instaladores: no se publica un Release a medias'
exit 1
