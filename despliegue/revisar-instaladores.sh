#!/usr/bin/env bash
# Lo corre GitHub al empezar una versión (.github/workflows/app.yml): ¿hace falta armar instaladores nuevos?
# La pantalla, el chat y la IA vienen del servidor: casi ninguna versión cambia la app de escritorio. Si su huella
# (escritorio/huella.cjs) es la misma que la del último Release, se usan esos mismos instaladores y no se espera a que
# GitHub tenga una Mac libre (llegó a tardar 18 minutos). Ante cualquier duda, se arman nuevos.
# Para obligar a armarlos: pon [instaladores] en el mensaje del commit.
# Deja en $GITHUB_OUTPUT: reusar=si|no y previa=<etiqueta>. Usa: GH_TOKEN, REPO, GITHUB_REF.
set -uo pipefail
no() { echo "Se arman instaladores nuevos: $1"; echo 'reusar=no' >> "$GITHUB_OUTPUT"; exit 0; }
[[ "${GITHUB_REF:-}" == refs/tags/v* ]] || no 'no es una versión'
grep -qiF '[instaladores]' <<< "$(git log -1 --format=%B)" && no 'lo pide el mensaje del commit'
previa=$(gh release view --repo "$REPO" --json tagName --jq .tagName) || no 'no hay versión anterior'
[[ "$previa" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || no 'no se entiende la versión anterior'
archivos=$(gh release view "$previa" --repo "$REPO" --json assets --jq '.assets[].name') || no 'no se pudo ver la versión anterior'
for p in '\.exe$' '-arm64\.dmg$' '-x64\.dmg$' '^latest\.yml$' '^latest-mac\.yml$'; do
  grep -qE -- "$p" <<< "$archivos" || no "a la $previa le falta un instalador"
done
dir=$(mktemp -d)
git fetch --quiet --depth 1 origin "refs/tags/$previa:refs/tags/$previa" 2>/dev/null
git archive "$previa" | tar -x -C "$dir" || no "no se pudo leer la $previa"
huella() { node -e 'console.log(require("./escritorio/huella.cjs").calcularHuella(process.argv[1]))' "$1"; }
nueva=$(huella .) && vieja=$(huella "$dir") || no 'no se pudo comparar'
[[ -n "$nueva" && "$nueva" == "$vieja" ]] || no "la app de escritorio cambió desde la $previa"
echo "La app de escritorio es la misma que en la $previa: se usan sus instaladores."
{ echo 'reusar=si'; echo "previa=$previa"; } >> "$GITHUB_OUTPUT"
