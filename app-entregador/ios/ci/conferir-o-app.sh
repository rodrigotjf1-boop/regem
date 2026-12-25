#!/usr/bin/env bash
# Confere o app do iPhone que o "flutter build ios" acabou de gerar no Mac do GitHub — o que os testes do PC (Windows)
# não alcançam. Uso (de dentro de app-entregador): bash ios/ci/conferir-o-app.sh <registro do build com -v>.
#
# 1. As macros que cada pacote leu ao compilar (Swift Package Manager: o Package.swift do pacote lê o ambiente e o
#    Info.plist; não há Podfile): a câmera ligada no permission_handler, que só pede a câmera (sem a macro, o iPhone
#    responde "negada para sempre" sem mostrar o pedido), e o pedido de localização "sempre" cortado nos dois pacotes
#    (IOS-4; sem o corte, a Apple cobra a frase do "sempre" no envio — ITMS-90683).
# 2. O binário: nenhuma chamada ao pedido "sempre"; o pedido "durante o uso" presente.
# 3. O Info.plist que vai no app: as frases, o modo de segundo plano só de localização, a criptografia isenta, o iOS
#    mínimo, só iPhone, e a versão do pubspec.yaml.
# 4. As opções trabalhistas (a tela do MEI prestador) fora do app: lib/recursos.dart.
set -euo pipefail
REGISTRO="${1:?informe o registro do build}"
APP="build/ios/iphoneos/Runner.app"
PL="$APP/Info.plist"
falhas=0
erro() {
  echo "::error title=Conferência do app do iPhone::$1"
  falhas=$((falhas + 1))
}

[ -d "$APP" ] || { echo "::error title=Conferência do app do iPhone::não achei $APP"; exit 1; }

# 1. As macros (no registro do xcodebuild o "=" pode vir escapado: -DPERMISSION_CAMERA\=1).
for par in PERMISSION_CAMERA=1 PERMISSION_LOCATION=0 PERMISSION_LOCATION_WHENINUSE=0 PERMISSION_LOCATION_ALWAYS=0 \
  PERMISSION_NOTIFICATIONS=0 BYPASS_PERMISSION_LOCATION_ALWAYS=1; do
  nome="${par%%=*}"
  valor="${par##*=}"
  if ! grep -qE -- "-D${nome}(\\\\)?=${valor}([^0-9]|\$)" "$REGISTRO"; then
    erro "a compilação não recebeu -D${nome}=${valor}"
  fi
done
echo "Macros vistas na compilação:"
grep -oE -- "-D(BYPASS_)?PERMISSION_[A-Z_]+(\\\\)?=[0-9]+" "$REGISTRO" | sed 's/\\//' | sort | uniq -c || true

# 2. O binário (e os frameworks dentro do app).
if grep -R -a -l "requestAlwaysAuthorization" "$APP" >/dev/null 2>&1; then
  erro "o app ainda chama o pedido de localização 'sempre' (requestAlwaysAuthorization)"
fi
if ! grep -R -a -l "requestWhenInUseAuthorization" "$APP" >/dev/null 2>&1; then
  erro "o app não tem o pedido de localização 'durante o uso' (requestWhenInUseAuthorization)"
fi

# 3. O Info.plist do app gerado.
ler() { /usr/libexec/PlistBuddy -c "Print :$1" "$PL" 2>/dev/null; }
VERSAO="$(sed -n 's/^version:[[:space:]]*//p' pubspec.yaml | tr -d '[:space:]')"
[ "$(ler CFBundleShortVersionString)" = "${VERSAO%%+*}" ] || erro "a versão do app não é a do pubspec.yaml (${VERSAO%%+*})"
[ "$(ler CFBundleVersion)" = "${VERSAO##*+}" ] || erro "o número do app não é o do pubspec.yaml (${VERSAO##*+})"
[ "$(ler MinimumOSVersion)" = "15.0" ] || erro "o iOS mínimo não é o 15.0 (veio '$(ler MinimumOSVersion)')"
[ "$(ler UIDeviceFamily:0)" = "1" ] && ! ler UIDeviceFamily:1 >/dev/null || erro "o app não é só de iPhone"
[ -n "$(ler NSCameraUsageDescription)" ] || erro "falta a frase da câmera (NSCameraUsageDescription)"
[ -n "$(ler NSLocationWhenInUseUsageDescription)" ] || erro "falta a frase da localização (NSLocationWhenInUseUsageDescription)"
for chave in NSLocationAlwaysAndWhenInUseUsageDescription NSLocationAlwaysUsageDescription; do
  if ler "$chave" >/dev/null; then erro "o app não pede a localização 'sempre' (IOS-4): tire a $chave"; fi
done
[ "$(ler UIBackgroundModes:0)" = "location" ] && ! ler UIBackgroundModes:1 >/dev/null ||
  erro "o modo de segundo plano tem de ser só o de localização"
[ "$(ler ITSAppUsesNonExemptEncryption)" = "false" ] || erro "ITSAppUsesNonExemptEncryption tem de ser false (só HTTPS)"

# 4. As opções trabalhistas ficam fora do app enquanto o dono não liberar.
bash ci/sem-opcoes-trabalhistas.sh "$APP/Frameworks/App.framework/App" ||
  erro "o app leva as opções trabalhistas (lib/recursos.dart), ou não deu para conferir"

echo "App: $(du -sh "$APP" | cut -f1) · versão $(ler CFBundleShortVersionString) ($(ler CFBundleVersion)) · iOS $(ler MinimumOSVersion)+"
echo "O que o build mudou no projeto (a migração do Flutter, se houver):"
git status --porcelain -- ios || true

if [ "$falhas" -gt 0 ]; then
  echo "$falhas conferência(s) falharam."
  exit 1
fi
echo "Tudo conferido."
