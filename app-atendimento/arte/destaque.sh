# sentinela: gerar-destaque-atendimento
# A imagem de destaque da Play (1024x500), pelo Chrome sem janela, esperando as fontes do Google.
set -u
D="$(cd "$(dirname "$0")" && pwd)"
CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"
mkdir -p "$D/saida"
"$CHROME" --headless --disable-gpu --hide-scrollbars --virtual-time-budget=8000 \
  --user-data-dir="$(cygpath -w "$D")\\perfil-chrome" \
  --window-size=1024,500 --screenshot="$(cygpath -w "$D/saida/play-destaque-1024x500.png")" "file:///$(cygpath -m "$D/destaque.html")" 2>/dev/null
echo "PASSO=$?"
file "$D/saida/play-destaque-1024x500.png"
