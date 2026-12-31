import 'package:material_ui/material_ui.dart';

import '../modelo.dart';
import '../tema.dart';
import 'folha.dart';
import 'resumo_do_robo.dart';

/// O caso que não tem conversa neste celular (a disputa, o cancelamento, a retirada, ou o WhatsApp para quem só acompanha): no lugar
/// dela, o que o robô anotou e o que o cliente precisa.
class CorpoSemConversa extends StatelessWidget {
  final Caso caso;

  /// O WhatsApp existe, mas quem está no app não o responde.
  final bool semPermissao;
  const CorpoSemConversa({super.key, required this.caso, required this.semPermissao});

  @override
  Widget build(BuildContext context) {
    final c = caso;
    final mensagem = (c.mensagem ?? '').trim();
    return Container(
      color: Colors.white,
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (c.robo != null) ResumoDoRobo(c.robo!),
        if (mensagem.isNotEmpty && !c.daPlataforma) ParteDaFolha('O que o cliente precisa', Text(mensagem, style: const TextStyle(fontSize: 15.5, height: 1.35, color: kNavy))),
        if (semPermissao)
          const ParteDaFolha('Conversa no WhatsApp', Text('Quem responde pelo WhatsApp é a gerência ou a supervisão. Assuma o caso e chame quem responde.', style: TextStyle(color: kNavy))),
        if (!c.aberto) ParteDaFolha('Situação', Text('Resolvido${c.resolvidoEm != null ? ' às ${hora(c.resolvidoEm)}' : ''}${c.resolvidoPorNome != null ? ' por ${c.resolvidoPorNome}' : ''}', style: const TextStyle(color: kNavy))),
      ]),
    );
  }
}
