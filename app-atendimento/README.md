# Regem Atendimento (app Android)

O app da central de atendimento no celular (Onda 2; protótipo `mockups/regem-central-atendimento.html`, vista do app).
Separado do app do entregador. Fala com o Regem na **nuvem** (decisão do dono, 02/11/2026: "nuvem agora, loja depois").

## Como funciona

1. **Parear (uma vez por celular):** no computador, Configurações › Equipamentos › Novo equipamento › "App de atendimento
   (celular)" → aparece um código de 6 números (vale 15 min). No app, tela "Primeira vez neste aparelho", digite o código.
   O celular guarda o id e o segredo no cofre do Android. Revogado em Equipamentos, o app esquece o pareamento e volta a
   pedir o código (só a revogação faz isso).
2. **Entrar com o PIN:** cada pessoa entra com o PIN dela (o mesmo do ponto). A sessão só vale com este celular.
3. **A fila:** a mesma ordem do computador, com o que tem prazo (disputa do iFood, pedidos da 99) sempre em primeiro.
   "Disponível" ou "Ocupado: embalando" (ocupado, o app só toca para o que tem prazo). Em cima, as abas Abertos · Comigo ·
   Aguardando; embaixo, Fila · Feitos · Eu.
4. **O caso:** a conversa ocupa a tela, com a barra de escrever embaixo; Assumir e Resolver no cabeçalho e o resto (passar,
   aguardar, mudar o nível, ligar) no ⋮. Disputa do iFood e pedido da 99: só gerente e presidente respondem, confirmando
   com o PIN.
   **Na 1.3 (30/12/2026, `mockups/regem-atendimento-limpo.html`):** a fila e o caso foram redesenhados — uma linha por caso, busca e
   filtro numa folha, e o Problema, o Pedido e o Entregador cada um na sua folha. Responder a um caso sem ninguém assume antes, a
   mensagem do cliente se encaminha ao entregador e o texto começado fica guardado por caso enquanto o app está aberto.
   A linha da fila traz o logotipo de onde veio o pedido, o número que o cliente conhece e o telefone ao lado do nome (no iFood e na 99
   ele não aparece: é o da central). O caso lê os outros pedidos e as reclamações do cliente (`GET /atendimento/:id/historico`): a faixa
   mostra quantos há, e a folha "Histórico do cliente" abre também pelo ⋮. Os logotipos ficam em `assets/canais/`.
   **Desde a 1.1 (10/11):** as conversas do caso como no computador — o chat do iFood e da 99 (a resposta entra na fila
   da ponte do PC da loja), o Direct do Instagram e o Messenger (saem na hora, dentro da janela de 24 h) — e o
   "✨ Sugerir resposta" do copiloto em todas (a sugestão vai para o campo; nada sai sozinho). Ler é de todos; responder,
   de presidente, gerente e supervisão (o servidor confere). Regras em `lib/conversa.dart`, tela em
   `lib/telas/conversa_do_canal.dart`.
5. **Avisos:** locais, com o app aberto ou recém-fechado (caso novo, urgente, "ninguém pegou" para o gerente). O toque com
   o app fechado vem com o push (Firebase), depois.

As rotas são as mesmas da tela Atendimento (`atendimento/*`), mais `atendimento/app/entrar`, `atendimento/app/presenca` e
`atendimento/app/sair` (backend, mig 353).

## Desenvolvimento

```bash
flutter pub get
flutter analyze
flutter test                      # modelo + fluxo contra um servidor falso (o teste de integração pula sem código)
flutter run --dart-define=API_URL=http://<ip do PC>:3056/api/v1   # contra um servidor de teste
```

Teste de integração contra um servidor de verdade (gere o código em Equipamentos desse servidor):

```bash
flutter test test/integracao_test.dart --dart-define=API_URL=http://localhost:3056/api/v1 \
  --dart-define=CODIGO=123456 --dart-define=PIN=<PIN de quem entra>
```

## APK

Gerar e publicar o APK é **sob comando do dono** (`RELEASES.md`). O caminho do APK de release:
`build/app/outputs/flutter-apk/app-release.apk` (`flutter build apk --release`).

## Capturas da Google Play

As imagens da página da Play saem das telas reais do app (o código de `lib/`), com dados de demonstração — nada vem do
banco:

```bash
flutter test capturas_play/capturas_play_test.dart
```

Saída: `../play-imagens/atendimento/NN-nome.png` (ou a pasta de `PASTA_DAS_CAPTURAS`), 1080×1920 em PNG de 24 bits sem alfa (o formato que a Play aceita); a
pasta `play-imagens/` não vai ao git. O teste fica fora de `test/` para o `flutter test` padrão não desenhar as capturas.
As fontes vêm do Flutter (`FONTES_FLUTTER`, padrão `C:/flutter/bin/cache/artifacts/material_fonts`) e os emojis, do
Windows (`FONTES_WINDOWS`, padrão `C:/Windows/Fonts`). Abra cada imagem antes de subir: o teste confere o formato, não o
desenho. Os botões que dividem a linha usam o `RotuloQueCabe` do `tema.dart` (`test/botoes_estreitos_test.dart`). O
ícone de 512, o ícone adaptável e a imagem de destaque saem da arte de `arte/` (`bash arte/todos.sh` e
`bash arte/destaque.sh`, em `arte/saida/`, fora do git; ver o `arte/LEIAME.md`).
