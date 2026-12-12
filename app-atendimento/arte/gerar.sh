# sentinela: gerar-icones-atendimento
# Desenha um .svg desta pasta em PNG pelo Chrome sem janela. Uso: bash gerar.sh <svg> <saida.png> <lado>
# O Chrome sem janela tem largura mínima de janela (~500 px): o SVG vai com o tamanho em pixels, no canto de cima à
# esquerda, e a captura do tamanho pedido recorta exatamente ele.
set -u
SVG="$1"; SAIDA="$2"; LADO="$3"
CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"
TMP="$(dirname "$SVG")/tmp-$LADO-$(basename "$SVG")"
sed "s#width=\"100%\" height=\"100%\"#width=\"$LADO\" height=\"$LADO\"#" "$SVG" > "$TMP"
grep -q "width=\"$LADO\" height=\"$LADO\"" "$TMP" || { echo "PASSO=9 sem tamanho em $TMP"; exit 9; }
DIR=$(cygpath -w "$(dirname "$SVG")")
"$CHROME" --headless --disable-gpu --hide-scrollbars --default-background-color=00000000 \
  --user-data-dir="$DIR\\perfil-chrome" \
  --window-size="$LADO,$LADO" --screenshot="$(cygpath -w "$SAIDA")" "file:///$(cygpath -m "$TMP")" 2>/dev/null
echo "PASSO=$? $SAIDA"
rm -f "$TMP"
