# sentinela: todos-os-icones-mister
# Gera o ícone de 512 da Play (saida/) e os do celular, já no lugar: a frente e a versão de uma cor do ícone adaptável
# (Android 8 em diante) e o redondo (antes dele).
set -u
D="$(cd "$(dirname "$0")" && pwd)"
RES="$D/../android/app/src/main/res"
mkdir -p "$D/saida"
G="$D/gerar.sh"
bash "$G" "$D/cheio.svg" "$D/saida/play-icone-512.png" 512
for par in mdpi:1 hdpi:1.5 xhdpi:2 xxhdpi:3 xxxhdpi:4; do
  dens="${par%%:*}"; vezes="${par##*:}"
  grande=$(awk "BEGIN{print 108*$vezes}"); pequeno=$(awk "BEGIN{print 48*$vezes}")
  bash "$G" "$D/frente.svg" "$RES/mipmap-$dens/ic_launcher_foreground.png" "$grande"
  bash "$G" "$D/mono.svg" "$RES/mipmap-$dens/ic_launcher_monochrome.png" "$grande"
  bash "$G" "$D/redondo.svg" "$RES/mipmap-$dens/ic_launcher.png" "$pequeno"
done
rm -rf "$D/perfil-chrome"
file "$D"/saida/*.png "$RES"/mipmap-*dpi/*.png
