#!/usr/bin/env bash
# Arquiva o app do iPhone e envia ao App Store Connect (TestFlight), no Mac do GitHub. Só pelo job "enviar ao TestFlight"
# do workflow "App do entregador no iPhone", depois do "flutter build ios --release --config-only".
#
# A assinatura é automática, pela nuvem da Apple: o xcodebuild entra na conta com a chave da API do App Store Connect
# (-allowProvisioningUpdates + -authenticationKey*) e cria ou renova o certificado e o perfil sozinho. A chave .p8 vem de
# um segredo do GitHub, vive num arquivo do $RUNNER_TEMP só durante este passo (apagada na saída, com ou sem erro) e
# nunca vai ao registro. Uso (de dentro de app-entregador): bash ios/ci/enviar-testflight.sh.
set -euo pipefail
: "${RUNNER_TEMP:?}" "${APP_STORE_CONNECT_KEY_ID:?}" "${APP_STORE_CONNECT_ISSUER_ID:?}" "${APP_STORE_CONNECT_KEY_P8:?}" \
  "${APPLE_TEAM_ID:?}"

PASTA_DA_CHAVE="$RUNNER_TEMP/chave-da-apple"
CHAVE="$PASTA_DA_CHAVE/AuthKey_${APP_STORE_CONNECT_KEY_ID}.p8"
ARQUIVO="$RUNNER_TEMP/Runner.xcarchive"
SAIDA="$RUNNER_TEMP/envio"
OPCOES="$RUNNER_TEMP/ExportOptions.plist"

apagar_a_chave() { rm -rf "$PASTA_DA_CHAVE"; }
trap apagar_a_chave EXIT

umask 077
mkdir -p "$PASTA_DA_CHAVE"
printf '%s\n' "$APP_STORE_CONNECT_KEY_P8" > "$CHAVE"
if ! grep -q -- "-----BEGIN PRIVATE KEY-----" "$CHAVE" || ! grep -q -- "-----END PRIVATE KEY-----" "$CHAVE"; then
  echo "::error title=Chave da Apple incompleta::o segredo APP_STORE_CONNECT_KEY_P8 tem de ser o arquivo .p8 inteiro, das linhas BEGIN às END"
  exit 1
fi

cp ios/ExportOptions-TestFlight.plist "$OPCOES"
plutil -insert teamID -string "$APPLE_TEAM_ID" "$OPCOES"

AUTENTICACAO=(
  -allowProvisioningUpdates
  -authenticationKeyPath "$CHAVE"
  -authenticationKeyID "$APP_STORE_CONNECT_KEY_ID"
  -authenticationKeyIssuerID "$APP_STORE_CONNECT_ISSUER_ID"
)

echo "Arquivando o app (Release, assinatura automática)..."
xcodebuild -workspace ios/Runner.xcworkspace -scheme Runner -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$ARQUIVO" \
  "${AUTENTICACAO[@]}" DEVELOPMENT_TEAM="$APPLE_TEAM_ID" CODE_SIGN_STYLE=Automatic \
  archive

echo "Assinando para a loja e enviando ao App Store Connect..."
xcodebuild -exportArchive -archivePath "$ARQUIVO" -exportOptionsPlist "$OPCOES" -exportPath "$SAIDA" \
  "${AUTENTICACAO[@]}"

echo "Enviado. O App Store Connect processa a versão (alguns minutos) antes de ela aparecer no TestFlight."
