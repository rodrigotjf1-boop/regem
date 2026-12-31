import 'package:material_ui/material_ui.dart';

import '../historico_do_cliente.dart';
import '../modelo.dart';
import '../pedido_do_caso.dart';
import '../tema.dart';

/// A FAIXA DO CASO, embaixo do cabeçalho: o problema e o pedido; o entregador, só com o pedido na rua; o histórico, só de quem já pediu ou
/// reclamou outra vez. Cada um abre a sua folha.
class FaixaDoCaso extends StatelessWidget {
  final Caso caso;

  /// Quem está com o pedido na rua (null = não há, ou o pedido ainda não saiu).
  final String? entregador;

  /// Ele fez algo com um recado desde a última vez que a pessoa abriu a conversa com ele.
  final bool respondeu;

  /// null = ainda não li, ou não consegui: a faixa só fala do histórico quando sabe que há.
  final HistoricoDoCliente? historico;
  final VoidCallback aoVerProblema;
  final VoidCallback aoVerPedido;
  final VoidCallback aoVerEntregador;
  final VoidCallback aoVerHistorico;
  const FaixaDoCaso({
    super.key,
    required this.caso,
    required this.entregador,
    this.respondeu = false,
    this.historico,
    required this.aoVerProblema,
    required this.aoVerPedido,
    required this.aoVerEntregador,
    required this.aoVerHistorico,
  });

  @override
  Widget build(BuildContext context) {
    final h = historico;
    final doHistorico = h != null && h.temAlgo ? _doHistorico(h) : null;
    final doEntregador = entregador == null ? null : _doEntregador(entregador!);
    return Material(
      color: Colors.white,
      child: Container(
        decoration: BoxDecoration(border: Border(bottom: BorderSide(color: kDivisa))),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
          // Até três, o problema fica numa linha só dele; com os quatro, dois a dois.
          if (doHistorico != null && doEntregador != null) ...[
            const SizedBox(height: 4),
            _ladoALado(
              _parte(
                chave: 'faixa-problema',
                rotulo: 'Problema',
                valor: TextSpan(text: caso.rotulo),
                aoTocar: aoVerProblema,
                dica: _dicaDoProblema,
              ),
              doHistorico,
            ),
            _ladoALado(_doPedido(), doEntregador),
          ] else ...[
            _problemaNumaLinha(),
            _ladoALado(_doPedido(), doEntregador ?? doHistorico),
          ],
        ]),
      ),
    );
  }

  static const _dicaDoProblema = 'Abre os detalhes do atendimento';

  Widget _ladoALado(Widget a, Widget? b) => IntrinsicHeight(
        child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Expanded(child: a),
          if (b != null) ...[VerticalDivider(width: 1, color: kDivisa, indent: 6, endIndent: 8), Expanded(child: b)],
        ]),
      );

  Widget _problemaNumaLinha() => InkWell(
        key: const ValueKey('faixa-problema'),
        onTap: aoVerProblema,
        child: Semantics(
          button: true,
          hint: _dicaDoProblema,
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
      );

  Widget _doPedido() {
    final situacao = situacaoDoPedido(caso.pedidoStatus);
    return _parte(
      chave: 'faixa-pedido',
      rotulo: 'Pedido',
      valor: TextSpan(text: caso.temPedido ? [?caso.referenciaDoPedido, if (situacao.isNotEmpty) situacao].join(' · ') : 'Sem pedido'),
      aoTocar: caso.temPedido ? aoVerPedido : null,
    );
  }

  Widget _doEntregador(String nome) => _parte(
        chave: 'faixa-entregador',
        rotulo: respondeu ? 'Entregador respondeu' : 'Entregador',
        valor: TextSpan(text: nome),
        icone: Icons.chat_bubble_outline,
        novo: respondeu,
        aoTocar: aoVerEntregador,
      );

  /// "12 pedidos · 2 reclamações": as reclamações na cor de alerta; a parte zerada não aparece.
  Widget _doHistorico(HistoricoDoCliente h) => _parte(
        chave: 'faixa-historico',
        rotulo: 'Histórico',
        valor: TextSpan(children: [
          if (h.quantosPedidos != null) TextSpan(text: h.quantosPedidos),
          if (h.quantosPedidos != null && h.quantasReclamacoes != null) const TextSpan(text: ' · '),
          if (h.quantasReclamacoes != null) TextSpan(text: h.quantasReclamacoes, style: const TextStyle(color: kPerigo)),
        ]),
        aoTocar: aoVerHistorico,
      );

  Widget _parte({required String chave, required String rotulo, required TextSpan valor, IconData? icone, bool novo = false, String? dica, required VoidCallback? aoTocar}) => InkWell(
        key: ValueKey(chave),
        onTap: aoTocar,
        child: Semantics(
          button: true,
          enabled: aoTocar != null,
          hint: dica,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(14, 2, 10, 8),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                Text(rotulo, style: const TextStyle(fontSize: 12, color: kTinta2)),
                Row(children: [
                  Flexible(
                    child: Text.rich(
                      valor,
                      maxLines: 3, // "Cardápio Web #10482 · Em rota" em meia tela de 320 dp, com a letra grande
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
