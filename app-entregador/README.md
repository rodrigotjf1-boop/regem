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

## Configuração

- **API:** `lib/api.dart` → `Api.base` (padrão: produção `https://api.dmsregem.com/api/v1`).
  Para testar contra o dev local, troque pela URL da sua máquina na rede.

## Próximos passos (roadmap)

- **E1** — scanner (`mobile_scanner`) lê o QR do cupom (`/e/{token}`) → assume o
  pedido (status "em rota") + finalização com o código do cliente.
- **E2** — GPS em entrega ativa + mapa ao vivo na loja.
- **E3** — rotas (deep-link Waze/Maps). **E4** — alerta de chegada. **E5** — ganhos.
