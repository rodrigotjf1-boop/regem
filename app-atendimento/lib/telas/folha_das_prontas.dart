import 'package:material_ui/material_ui.dart';

import '../tema.dart';
import 'botao_copiloto.dart';
import 'folha.dart';

/// O que a pessoa escolheu no ⚡: o texto que vai para o campo e se veio do copiloto (a barra lembra de conferir).
typedef TextoEscolhido = ({String texto, bool doCopiloto});

/// O ⚡ DA BARRA: a sugestão do copiloto (quando ele está ligado) e as respostas prontas. Tocar põe o texto no campo — nada sai
/// sozinho.
Future<TextoEscolhido?> escolherResposta(
  BuildContext context, {
  required String casoId,
  required List<String> prontas,
  required bool temDoCliente,
  required List<Map<String, String>> Function() mensagens,
}) =>
    abrirFolha<TextoEscolhido>(
      context,
      (ctx) => Folha(
        titulo: 'Respostas prontas',
        subtitulo: 'Vão para o campo: confira antes de enviar.',
        filho: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          BotaoCopiloto(
            casoId: casoId,
            temDoCliente: temDoCliente,
            mensagens: mensagens,
            prontas: prontas,
            aoSugerir: (t) => Navigator.of(ctx).pop((texto: t, doCopiloto: true)),
          ),
          for (final p in prontas)
            InkWell(
              onTap: () => Navigator.of(ctx).pop((texto: p, doCopiloto: false)),
              child: Container(
                constraints: const BoxConstraints(minHeight: 48),
                alignment: Alignment.centerLeft,
                padding: const EdgeInsets.symmetric(vertical: 10),
                decoration: BoxDecoration(border: Border(bottom: BorderSide(color: kDivisa))),
                child: Text(p, style: const TextStyle(fontSize: 15, color: kNavy)),
              ),
            ),
        ]),
      ),
    );
