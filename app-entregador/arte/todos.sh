# sentinela: todos-os-icones-entregador
# Gera todos os tamanhos do ícone do entregador nesta pasta (saida/).
set -u
D="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$D/saida"
G="$D/gerar.sh"
bash "$G" "$D/cheio.svg" "$D/saida/play-icone-512.png" 512
for par in mdpi:48 hdpi:72 xhdpi:96 xxhdpi:144 xxxhdpi:192; do
  dens="${par%%:*}"; lado="${par##*:}"
  bash "$G" "$D/legado.svg" "$D/saida/legado-$dens.png" "$lado"
done
for par in mdpi:108 hdpi:162 xhdpi:216 xxhdpi:324 xxxhdpi:432; do
  dens="${par%%:*}"; lado="${par##*:}"
  bash "$G" "$D/frente.svg" "$D/saida/frente-$dens.png" "$lado"
  bash "$G" "$D/mono.svg" "$D/saida/mono-$dens.png" "$lado"
done
file "$D"/saida/*.png
