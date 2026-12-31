import 'package:material_ui/material_ui.dart';

import '../tema.dart';

/// O QUE A LOJA PRECISA DECIDIR no caso (a disputa, o pedido da 99, o cancelamento, o endereço depois que saiu), entre a faixa e a
/// conversa. Vem aberto; recolhido, fica o título com o relógio — o prazo nunca some.
class BlocoDaDecisao extends StatelessWidget {
  final String titulo;

  /// O que falta para o prazo ("06:12"); vazio = a decisão não tem prazo.
  final String relogio;
  final bool apertado;
  final bool aberta;
  final VoidCallback aoAlternar;

  /// Com a conversa embaixo, a decisão rola por dentro até esta altura; sem ela, ocupa o que precisar.
  final double? alturaMax;
  final Widget filho;
  const BlocoDaDecisao({
    super.key,
    required this.titulo,
    required this.relogio,
    required this.apertado,
    required this.aberta,
    required this.aoAlternar,
    required this.alturaMax,
    required this.filho,
  });

  @override
  Widget build(BuildContext context) {
    final conteudo = Padding(padding: const EdgeInsets.fromLTRB(14, 0, 14, 4), child: filho);
    return Material(
      color: kCreme,
      child: Container(
        decoration: BoxDecoration(border: Border(bottom: BorderSide(color: kDivisa))),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
          Semantics(
            button: true,
            expanded: aberta,
            child: InkWell(
              key: const ValueKey('decisao'),
              onTap: aoAlternar,
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 44),
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                  child: Row(children: [
                    Expanded(child: Text(titulo, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800, color: kNavy))),
                    if (relogio.isNotEmpty) ...[
                      const SizedBox(width: 8),
                      Icon(Icons.timer_outlined, size: 16, color: apertado ? kPerigo : kNavy),
                      const SizedBox(width: 4),
                      Text(
                        relogio,
                        semanticsLabel: relogio == 'venceu' ? 'O prazo venceu' : 'Vence em $relogio',
                        style: TextStyle(fontWeight: FontWeight.w800, color: apertado ? kPerigo : kNavy, fontFeatures: const [FontFeature.tabularFigures()]),
                      ),
                    ],
                    const SizedBox(width: 6),
                    Icon(aberta ? Icons.expand_less : Icons.expand_more, color: kTinta2),
                  ]),
                ),
              ),
            ),
          ),
          // Recolhido, o conteúdo continua montado: a resposta que espera o PIN não pode perder a tela no meio.
          Offstage(
            offstage: !aberta,
            child: alturaMax == null
                ? conteudo
                : ConstrainedBox(constraints: BoxConstraints(maxHeight: alturaMax!), child: SingleChildScrollView(child: conteudo)),
          ),
        ]),
      ),
    );
  }
}
