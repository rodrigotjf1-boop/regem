import 'package:material_ui/material_ui.dart';

import '../modelo.dart';
import '../pedido_do_caso.dart';
import '../tema.dart';

/// A FAIXA DO CASO, embaixo do cabeçalho: o problema, o pedido e — só com o pedido na rua — o entregador. Cada um abre a sua folha.
class FaixaDoCaso extends StatelessWidget {
  final Caso caso;

  /// Quem está com o pedido na rua (null = não há, ou o pedido ainda não saiu).
  final String? entregador;

  /// Ele fez algo com um recado desde a última vez que a pessoa abriu a conversa com ele.
  final bool respondeu;
  final VoidCallback aoVerProblema;
  final VoidCallback aoVerPedido;
  final VoidCallback aoVerEntregador;
  const FaixaDoCaso({super.key, required this.caso, required this.entregador, this.respondeu = false, required this.aoVerProblema, required this.aoVerPedido, required this.aoVerEntregador});

  @override
  Widget build(BuildContext context) {
    final situacao = situacaoDoPedido(caso.pedidoStatus);
    return Material(
      color: Colors.white,
      child: Container(
        decoration: BoxDecoration(border: Border(bottom: BorderSide(color: kDivisa))),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
          InkWell(
            key: const ValueKey('faixa-problema'),
            onTap: aoVerProblema,
            child: Semantics(
              button: true,
              hint: 'Abre os detalhes do atendimento',
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 44),
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                  child: Row(children: [
                    const Icon(Icons.error_outline, size: 19, color: kAviso),
                    const SizedBox(width: 8),
                    Flexible(child: Text(caso.rotulo, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w800, color: kNavy))),
                    const Icon(Icons.chevron_right, size: 20, color: kTinta2),
                  ]),
                ),
              ),
            ),
          ),
          IntrinsicHeight(
            child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Expanded(
                child: _parte(
                  chave: 'faixa-pedido',
                  rotulo: 'Pedido',
                  valor: caso.temPedido ? [?caso.referenciaDoPedido, if (situacao.isNotEmpty) situacao].join(' · ') : 'Sem pedido',
                  aoTocar: caso.temPedido ? aoVerPedido : null,
                ),
              ),
              if (entregador != null) ...[
                VerticalDivider(width: 1, color: kDivisa, indent: 6, endIndent: 8),
                Expanded(
                  child: _parte(
                    chave: 'faixa-entregador',
                    rotulo: respondeu ? 'Entregador respondeu' : 'Entregador',
                    valor: entregador!,
                    icone: Icons.chat_bubble_outline,
                    novo: respondeu,
                    aoTocar: aoVerEntregador,
                  ),
                ),
              ],
            ]),
          ),
        ]),
      ),
    );
  }

  Widget _parte({required String chave, required String rotulo, required String valor, IconData? icone, bool novo = false, required VoidCallback? aoTocar}) => InkWell(
        key: ValueKey(chave),
        onTap: aoTocar,
        child: Semantics(
          button: true,
          enabled: aoTocar != null,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(14, 2, 10, 8),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                Text(rotulo, style: const TextStyle(fontSize: 12, color: kTinta2)),
                Row(children: [
                  Flexible(
                    child: Text(
                      valor,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: aoTocar == null ? kTinta2 : kNavy),
                    ),
                  ),
                  if (icone != null) ...[const SizedBox(width: 5), Badge(isLabelVisible: novo, smallSize: 9, backgroundColor: kPerigo, child: Icon(icone, size: 16, color: kVerde))],
                ]),
              ]),
            ),
          ),
        ),
      );
}
