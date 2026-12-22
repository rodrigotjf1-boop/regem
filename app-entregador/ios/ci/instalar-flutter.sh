#!/usr/bin/env bash
# O Flutter no Mac do GitHub (workflow "App do entregador no iPhone"): o repositório oficial na tag da MESMA versão do PC,
# sem ação de terceiros, conferido pelo commit — a tag pode mudar de lugar, o commit não. Fica em $RUNNER_TEMP/flutter.
# Uso (de dentro de app-entregador): bash ios/ci/instalar-flutter.sh, com FLUTTER_VERSAO e FLUTTER_COMMIT no ambiente.
set -euo pipefail
: "${FLUTTER_VERSAO:?falta FLUTTER_VERSAO}" "${FLUTTER_COMMIT:?falta FLUTTER_COMMIT}" "${RUNNER_TEMP:?falta RUNNER_TEMP}"

DESTINO="$RUNNER_TEMP/flutter"
git clone --quiet --depth 1 --branch "$FLUTTER_VERSAO" https://github.com/flutter/flutter.git "$DESTINO"
ACHADO="$(git -C "$DESTINO" rev-parse HEAD)"
if [ "$ACHADO" != "$FLUTTER_COMMIT" ]; then
  echo "::error title=Flutter diferente do esperado::a tag $FLUTTER_VERSAO aponta para $ACHADO; o esperado é $FLUTTER_COMMIT"
  exit 1
fi

F="$DESTINO/bin/flutter"
"$F" --disable-analytics
"$F" config --no-cli-animations
"$F" precache --ios
"$F" --version
xcodebuild -version
