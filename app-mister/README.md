# Mister (app Android)

O Mister no celular de quem comanda a loja: ver como está a loja, responder o que espera por uma decisão e pedir por texto. É a fase F1 do
`docs/plano-app-mister.md`, na moldura da versão 3 do protótipo (`mockups/regem-mister-app.html`). A conversa é **a mesma do WhatsApp**: o que
se pede aqui aparece lá, e o contrário. Fala só com o Regem na nuvem (`/mister/app/*`).

## Como funciona

1. **Entrar:** o número de celular que a pessoa já usa com o Mister no WhatsApp; o código de 6 números chega por lá. Com mais de uma empresa ou
   loja, o app pergunta qual. Antes da primeira conversa, a pessoa lê quem escreve as respostas e aceita.
2. **A chave do celular:** um par de chaves criado no Android Keystore (`ChaveDoAparelho.kt`), que nunca sai do aparelho. É com ela que o app abre
   nas próximas vezes, sem código. Desligado em "Eu › Seus celulares" ou no Regem, o celular apaga o que tinha guardado e volta ao número.
3. **A digital ou o rosto** (opcional): abre o app e é pedida de novo depois de 5 minutos fora. Três tentativas sem sucesso, e o caminho é o código.
4. **Início e Lojas:** o que pede a pessoa, as vendas até agora e o caixa da loja em uso; as lojas lado a lado e as áreas de cada uma. Trocar de
   loja mostra "Agora você está na …" com "Desfazer". A resposta que chega atrasada de outra loja é descartada, e "sem dado" nunca vira zero.
5. **Para você:** o que espera resposta, com o prazo. O que mexe com dinheiro pede o PIN de aprovação, com a frase secreta à vista; essa tela não
   sai em foto nem nos aplicativos recentes.
6. **A conversa:** texto, botões, links, imagem, PDF e "Denunciar". A mensagem que não saiu fica com "Mandar de novo", e não entra duas vezes.
7. **Sem internet:** a última leitura, com a hora, por até 24 horas; as ações esperam a internet voltar.

O que é de fase futura (e-mails, arquivos, falar, gráficos, avisos do celular) **não aparece**, nem desligado. E nenhuma tela fala de preço ou de
contratar: é a regra das lojas de aplicativo para quem já é cliente.

## Onde fica cada coisa

`lib/porta.dart` (as chamadas e a entrada), `lib/estado.dart` (o que está aberto e a loja em uso), `lib/conversa.dart`, `lib/modelo.dart` (o que o
Regem responde), `lib/escrita.dart` (dinheiro, datas e prazos), `lib/tema.dart` (as cores, com o contraste medido), `lib/telas/` e `lib/widgets/`.
O par de chaves e a tela protegida são os canais `regem/chave` e `regem/tela`, em Kotlin.

## Desenvolver e testar

```bash
flutter pub get
flutter analyze
flutter test
flutter run --dart-define=API_URL=https://<endereço de teste>/api/v1
```

Sem `API_URL`, o app usa `https://api.dmsregem.com/api/v1`. O endereço sem criptografia (`http://`) só funciona no modo de desenvolvimento.

- `test/fluxo_test.dart`: o app inteiro contra um Regem de mentira (`test/apoio/servidor_falso.dart`).
- `test/respostas_do_servidor_test.dart`: o app contra respostas **gravadas pelos testes do servidor**. O
  `test/apoio/respostas-do-servidor.json` não se edita à mão: mudou o servidor, grava de novo; uma chave nova sem conferência reprova.
- `test/telas_estreitas_test.dart`: toda tela em 320, 360 e 412 dp, com a letra em 100%, 130% e 200%, clara e escura: nada cortado, nenhuma
  palavra partida, toque de 48 dp e rótulo para o leitor de tela.
- `test/textos_test.dart`: reprova palavra de sistema e de preço nos textos, e a versão diferente da do `pubspec.yaml`.
- `flutter test capturas/capturas_test.dart`: grava as telas em `capturas/saida/`, para conferir com os olhos.

## Gerar o APK

```bash
flutter build apk --release        # build/app/outputs/flutter-apk/app-release.apk
```

Com `android/key.properties` (fora do git), sai assinado pela chave de envio; sem ele, pela chave de teste do computador. Um APK não atualiza outro
assinado por chave diferente: é preciso desinstalar antes. Versão nova: `pubspec.yaml` **e** `lib/versao.dart`.

O ícone sai de `arte/*.svg` (o mesmo desenho de `lib/widgets/marca.dart`) com `bash arte/todos.sh`.
