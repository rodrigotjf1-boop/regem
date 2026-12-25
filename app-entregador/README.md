# Regem Entregador (app Flutter)

App do entregador — Trilha B. O entregador é um **colaborador com função "entregador"**
(o lojista cadastra no Regem); o app **reusa o login de colaborador** (JWT Bearer).

## Estado atual (E0 — scaffold)

- **Login** (usuário + senha) → `POST /auth/login` → guarda o `access_token`.
- **Home** → `GET /entregador/perfil` (nome, função, `ehEntregador`, permissões).
- **Escanear** e **Meus pedidos** são placeholders — chegam no **E1**.

## Como rodar (você precisa do Flutter instalado)

Este diretório tem só o `lib/` + `pubspec.yaml`. Gere as pastas de plataforma
(android/ios) uma vez:

```bash
cd app-entregador
flutter create --org com.dmsregem --project-name regem_entregador .
flutter pub get
flutter run          # com um device/emulador Android conectado
```

> `flutter create .` gera `android/`, `ios/`, etc. **sem** apagar o `lib/` e o
> `pubspec.yaml` já existentes (ele pula arquivos que já existem). Se ele
> sobrescrever o `lib/main.dart`, é só restaurar este.

## Build do APK

```bash
flutter build apk --release
```

O APK sai em `build/app/outputs/flutter-apk/app-release.apk`.
Publicação no Google Play sob a conta de **organização** (DUNS).

## Opções trabalhistas: fora do app por enquanto (decisão do dono, 25/12/2026)

O recurso ainda não foi liberado para uso. A tela do MEI prestador da frente 5 da contratação ("Disponível para pedidos", o
pedido oferecido com "Aceitar" e "Recusar", "Quem vai no meu lugar") está no código e nos testes, mas **não vai no app gerado**.
Quem decide é a chave `OPCOES_TRABALHISTAS` na hora de gerar (`lib/recursos.dart`), nunca uma resposta do servidor: a
Apple não aceita recurso escondido no app. Todos os entregadores usam a fila; quem estiver no cadastro como MEI vê "A fila não está
liberada para o seu cadastro" e leva o pedido pelo cupom.

A prova, no app gerado: `ci/sem-opcoes-trabalhistas.sh` procura os textos dessa tela no código compilado. No iPhone, roda sozinha
a cada compilação no GitHub. No Android, antes de mandar o `.aab` à Play:

```bash
unzip -p build/app/outputs/bundle/release/app-release.aab base/lib/arm64-v8a/libapp.so > <pasta de rascunho>/libapp.so
bash ci/sem-opcoes-trabalhistas.sh <pasta de rascunho>/libapp.so
```

Para pôr de volta, **só com o "sim" do dono**: (1) `--dart-define=OPCOES_TRABALHISTAS=true` em cada lugar que gera o app (o
`flutter build` do Android, o "compilar" do workflow do iPhone e o `ios/ci/enviar-testflight.sh`); (2) tirar o passo 4 do
`ios/ci/conferir-o-app.sh` e o teste que o cobra; (3) declarar na "Segurança dos dados" da Play e na "Privacidade do app" da Apple
o nome de quem o MEI indica; (4) número novo no `pubspec.yaml`.

## Capturas da Google Play

As imagens da página da Play saem das telas reais do app (o código de `lib/`), com dados de demonstração — nada vem do
banco:

```bash
flutter test capturas_play/capturas_play_test.dart
```

Saída: `../play-imagens/entregador/NN-nome.png`, 1080×1920 em PNG de 24 bits sem alfa (o formato que a Play aceita); a
pasta `play-imagens/` não vai ao git. O teste fica fora de `test/` para o `flutter test` padrão não desenhar as capturas.
As fontes vêm do Flutter (`FONTES_FLUTTER`, padrão `C:/flutter/bin/cache/artifacts/material_fonts`) e os emojis, do
Windows (`FONTES_WINDOWS`, padrão `C:/Windows/Fonts`). Abra cada imagem antes de subir: o teste confere o formato, não o
desenho. O ícone de 512 e a imagem de destaque saem da arte de `arte/` (`bash arte/todos.sh` e `bash arte/destaque.sh`,
em `arte/saida/`, fora do git; ver o `arte/LEIAME.md`).

## iPhone (fase I1 — plano aprovado em 22/12/2026, IOS-1 a IOS-5)

O mesmo app, o mesmo `lib/`, a mesma versão do `pubspec.yaml` (a primeira do iPhone sai como a do Android). O PC é
Windows e não compila para o iPhone: quem gera o app é o **Mac do GitHub**, pelo workflow
`.github/workflows/ios-entregador.yml` ("App do entregador no iPhone"), grátis no repositório público e só quando chamado.

**O que o iPhone tem de diferente**

- **Localização só "durante o uso"** (IOS-4): o app nunca pede "sempre". Começada com o app na tela, a entrega segue com a
  tela apagada pelo modo de segundo plano `location` do `ios/Runner/Info.plist`, e o iPhone mostra o **indicador azul**
  no alto da tela (o lugar do aviso "Entrega em andamento" do Android). Se a pessoa fechar o app de vez (arrastar para
  cima), o envio para até ela abrir de novo.
- As frases dos pedidos do sistema ficam no `Info.plist`: a câmera (o QR code do pedido) e a localização (as entregas e
  cada leitura de uma vez no toque — o `test/aviso_cobre_cada_leitura_test.dart` cobra as duas listas juntas, V172).
- **Avisos com o app aberto ou em segundo plano**, como no Android; com o app fechado, só na fase 2 (o push da Apple,
  IOS-5).
- iOS 15 ou mais novo (o mínimo do Flutter 3.50; os pacotes pedem até o 13), só iPhone (sem as telas do iPad).
- Os pacotes entram pelo Swift Package Manager (o padrão do Flutter 3.50; **não há `Podfile`**). As permissões que o
  `permission_handler` e o `geolocator` compilam vêm das variáveis do workflow (`PERMISSION_CAMERA=1`, o "sempre"
  cortado com `BYPASS_PERMISSION_LOCATION_ALWAYS=1`, as outras em 0), e o `ios/ci/conferir-o-app.sh` confere no app
  gerado. Para compilar num Mac à mão, exporte as mesmas variáveis antes do `flutter build ios` e apague
  `~/Library/Developer/Xcode/DerivedData` quando mudar alguma.

**Gerar o app**

- **Compilar** (sozinho, a cada envio que muda `app-entregador/`): `flutter pub get --enforce-lockfile`, `flutter
  analyze`, `flutter test` e `flutter build ios --release --no-codesign`, e a conferência do app gerado. Não usa segredo.
- **Enviar ao TestFlight** (à mão): GitHub › Actions › "App do entregador no iPhone" › **Run workflow**, ramo `main`,
  marcar **enviar_testflight**. Arquiva, assina pela nuvem da Apple (`xcodebuild -allowProvisioningUpdates` com a chave
  da API) e envia com a versão do `pubspec.yaml` — cada envio precisa de um número novo (`+25`, `+26`…).

**O que o dono precisa ter na Apple antes do primeiro envio** (IOS-1)

1. A conta do **Apple Developer Program** em nome da empresa (organização, com o D-U-N-S).
2. No **App Store Connect** › Apps › "+", o app: nome "Regem Entregador", idioma português (Brasil), o identificador
   **`com.dmsregem.regemEntregador`** (se não aparecer na lista, criar antes em developer.apple.com › Certificates,
   Identifiers & Profiles › Identifiers) e um SKU qualquer (ex.: `regem-entregador`).
3. Em **Usuários e acesso › Integrações › App Store Connect API**, uma **chave de equipe** com acesso **Admin** (a
   assinatura pela nuvem cria o certificado e o perfil sozinha, e isso pede Admin). O arquivo `.p8` baixa **uma vez só**;
   anotar o **Key ID** e o **Issuer ID** da mesma página.
4. O **Team ID** (developer.apple.com › Account › Membership details).
5. No GitHub, **Settings › Environments › New environment** `testflight` (sugestão: "Deployment branches" só `main`) e,
   nele, quatro **secrets**: `APP_STORE_CONNECT_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID`, `APP_STORE_CONNECT_KEY_P8` (o
   conteúdo inteiro do `.p8`, da linha BEGIN à END) e `APPLE_TEAM_ID`. Sem eles, o job para dizendo qual falta.
6. Depois do envio: TestFlight › testadores internos (gente da própria conta, sem revisão) ou externos (passa pela revisão
   do TestFlight). Para a App Store (depois, IOS-3): a "Privacidade do app" (localização precisa, ligada à pessoa, para o
   funcionamento do app, sem rastreamento), a mesma política (`https://app.dmsregem.com/privacidade`), uma conta de
   entregador para a revisão e, nas notas da revisão, o porquê da localização em segundo plano.

## Configuração

- **API:** `lib/api.dart` → `Api.base` (padrão: produção `https://api.dmsregem.com/api/v1`).
  Para testar contra o dev local, troque pela URL da sua máquina na rede.

## Próximos passos (roadmap)

- **E1** — scanner (`mobile_scanner`) lê o QR do cupom (`/e/{token}`) → assume o
  pedido (status "em rota") + finalização com o código do cliente.
- **E2** — GPS em entrega ativa + mapa ao vivo na loja.
- **E3** — rotas (deep-link Waze/Maps). **E4** — alerta de chegada. **E5** — ganhos.
