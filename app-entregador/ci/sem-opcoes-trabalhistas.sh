#!/usr/bin/env bash
# O app gerado NÃO leva as opções trabalhistas (lib/recursos.dart; decisão do dono, 25/12/2026)? Procura os textos da tela do MEI
# prestador no código compilado do Dart. Só textos sem acento: o Dart guarda o acento fora do UTF-8, e a busca não acharia (o
# test/cartao_do_prestador_test.dart confere que os textos ainda são os da tela).
#
# Uso, de dentro de app-entregador: bash ci/sem-opcoes-trabalhistas.sh <código compilado>
#   iPhone:  build/ios/iphoneos/Runner.app/Frameworks/App.framework/App (o ios/ci/conferir-o-app.sh já chama)
#   Android: o libapp.so de dentro do .aab — unzip -p app-release.aab base/lib/arm64-v8a/libapp.so > <pasta de rascunho>/libapp.so
set -euo pipefail
CODIGO="${1:?informe o código compilado do Dart}"
# Um texto que todo pacote tem: sem ele, o arquivo não é o código do app, e "não achei" não provaria nada.
CONTROLE="Entrar na fila"
TEXTOS=(
  "Quem vai no meu lugar"
  "Indicar uma pessoa"
  "MEI prestador"
)
tem() { LC_ALL=C grep -a -q -F -- "$1" "$CODIGO"; }

[ -s "$CODIGO" ] || { echo "não achei o código compilado: $CODIGO"; exit 1; }
tem "$CONTROLE" || { echo "não achei nem \"$CONTROLE\": este arquivo não é o código do app"; exit 1; }
levou=0
for texto in "${TEXTOS[@]}"; do
  if tem "$texto"; then
    echo "o app leva a opção trabalhista: \"$texto\""
    levou=1
  fi
done
[ "$levou" -eq 0 ] || exit 1
echo "O app não leva as opções trabalhistas."
