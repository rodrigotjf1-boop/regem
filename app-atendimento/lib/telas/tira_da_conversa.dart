import 'package:material_ui/material_ui.dart';

import '../modelo.dart';
import '../tema.dart';

/// Um recado curto em cima da conversa: a ponte desligada, a leitura que falhou, quem fica com a conversa.
class TiraDaConversa extends StatelessWidget {
  final String texto;
  final bool erro;
  const TiraDaConversa(this.texto, {super.key, this.erro = false});

  @override
  Widget build(BuildContext context) => Semantics(
        liveRegion: true,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
          color: erro ? const Color(0xFFFDECEA) : kCreme,
          child: Text(texto, style: TextStyle(fontSize: 13, color: erro ? kPerigo : kNavy)),
        ),
      );
}

/// A conversa sem nenhuma mensagem.
class VazioDaConversa extends StatelessWidget {
  final String texto;
  const VazioDaConversa(this.texto, {super.key});

  @override
  Widget build(BuildContext context) => Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: Text(texto, textAlign: TextAlign.center, style: const TextStyle(color: kTinta2)),
        ),
      );
}

/// No lugar da barra de escrever, quando não se escreve: por que não, ou o que fazer.
class NoLugarDaBarra extends StatelessWidget {
  final String texto;
  final IconData? icone;
  const NoLugarDaBarra(this.texto, {super.key, this.icone});

  @override
  Widget build(BuildContext context) => Material(
        color: Colors.white,
        child: Container(
          decoration: BoxDecoration(border: Border(top: BorderSide(color: kDivisa))),
          child: SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
              child: Row(children: [
                if (icone != null) ...[Icon(icone, size: 19, color: kVerde), const SizedBox(width: 8)],
                Expanded(child: Text(texto, style: const TextStyle(fontSize: 14, color: kTinta2))),
              ]),
            ),
          ),
        ),
      );
}

/// "Atendimento resolvido às 20:12 por Ana."
class CasoResolvido extends StatelessWidget {
  final Caso caso;
  const CasoResolvido(this.caso, {super.key});

  @override
  Widget build(BuildContext context) {
    final quando = hora(caso.resolvidoEm);
    final quem = (caso.resolvidoPorNome ?? '').trim();
    return NoLugarDaBarra('Atendimento resolvido${quando.isEmpty ? '' : ' às $quando'}${quem.isEmpty ? '' : ' por $quem'}.', icone: Icons.check_circle_outline);
  }
}
