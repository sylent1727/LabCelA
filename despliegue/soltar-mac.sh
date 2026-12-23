#!/usr/bin/env bash
# Lo corre GitHub cuando el Release ya salió (.github/workflows/app.yml): si la otra Mac sigue en la fila, cancela lo que
# falta. Si no, a los 15 minutos GitHub se rinde y pinta de rojo una versión que sí se publicó (pasó con la 1.35.1).
# Una Mac que ya está trabajando se deja terminar. Usa: GH_TOKEN, REPO, CORRIDA.
set -euo pipefail
en_fila=$(gh api "repos/$REPO/actions/runs/$CORRIDA/jobs?per_page=100" --jq '.jobs[] | select(.status == "queued") | .name')
if grep -q '^construir (macos' <<< "$en_fila"; then
  echo 'La versión ya se publicó: se cancela la Mac que sigue en la fila.'
  gh run cancel "$CORRIDA" --repo "$REPO"
else
  echo 'No hay ninguna Mac en la fila.'
fi
