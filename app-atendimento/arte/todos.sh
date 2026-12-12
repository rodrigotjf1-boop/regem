# sentinela: todos-os-icones-atendimento
# Gera o ícone de 512 da Play e a frente e a versão de uma cor do ícone adaptável, nesta pasta (saida/).
# O ícone legado (mipmap-*/ic_launcher.png) já existe e não muda.
set -u
D="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$D/saida"
G="$D/gerar.sh"
bash "$G" "$D/cheio.svg" "$D/saida/play-icone-512.png" 512
for par in mdpi:108 hdpi:162 xhdpi:216 xxhdpi:324 xxxhdpi:432; do
  dens="${par%%:*}"; lado="${par##*:}"
  bash "$G" "$D/frente.svg" "$D/saida/frente-$dens.png" "$lado"
  bash "$G" "$D/mono.svg" "$D/saida/mono-$dens.png" "$lado"
done
file "$D"/saida/*.png
