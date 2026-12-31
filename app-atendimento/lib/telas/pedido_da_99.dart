import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../modelo.dart';
import '../tema.dart';
import 'pedir_pin.dart';
import 'relogio_da_plataforma.dart';

/// O PEDIDO DA 99 (cancelamento ou reembolso): o relógio, o que o cliente pede e — só para gerente e presidente — a resposta.
class PedidoDa99 extends StatefulWidget {
  final Caso caso;
  final DateTime agora;
  final bool decide;
  final Future<void> Function() aoResponder;
  const PedidoDa99({super.key, required this.caso, required this.agora, required this.decide, required this.aoResponder});

  @override
  State<PedidoDa99> createState() => _PedidoDa99State();
}

class _PedidoDa99State extends State<PedidoDa99> {
  bool _enviando = false;

  Map<String, dynamic> get _p => widget.caso.detalhe['pedido99'] is Map ? Map<String, dynamic>.from(widget.caso.detalhe['pedido99'] as Map) : const {};

  Future<void> _responder(bool aceita) async {
    final p = _p;
    final cancelamento = widget.caso.tipo == 'cancelamento_99';
    final corpo = <String, dynamic>{'aceita': aceita};
    if (!aceita) {
      if (cancelamento) {
        final ops = (p['motivosDeRecusa'] as List?)?.map((e) => '$e').toList() ?? motivoCancelamento99.keys.toList();
        final m = await showModalBottomSheet<String>(
          context: context,
          showDragHandle: true,
          builder: (ctx) => SafeArea(
            child: ListView(shrinkWrap: true, children: [
              const Padding(padding: EdgeInsets.fromLTRB(20, 0, 20, 8), child: Text('Por que recusar?', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800))),
              for (final o in ops) ListTile(title: Text(traduzir(motivoCancelamento99, o)), onTap: () => Navigator.pop(ctx, o)),
            ]),
          ),
        );
        if (m == null) return;
        corpo['motivo'] = m;
      } else {
        final ops = ((p['motivosDoReembolso'] as List?) ?? const []).whereType<Map>().toList();
        if (ops.isEmpty) return;
        if (!mounted) return;
        final m = await showModalBottomSheet<String>(
          context: context,
          showDragHandle: true,
          builder: (ctx) => SafeArea(
            child: ListView(shrinkWrap: true, children: [
              const Padding(padding: EdgeInsets.fromLTRB(20, 0, 20, 8), child: Text('Por que recusar?', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800))),
              for (final o in ops) ListTile(title: Text('${o['motivo'] ?? o['id']}'), onTap: () => Navigator.pop(ctx, '${o['id']}')),
            ]),
          ),
        );
        if (m == null) return;
        corpo['motivoId'] = m;
      }
    }
    if (!mounted) return;
    final pin = await pedirPin(context, aceita ? 'Aceitar o pedido do cliente' : 'Recusar o pedido do cliente');
    if (pin == null || pin.isEmpty) return;
    corpo['pin'] = pin;
    setState(() => _enviando = true);
    try {
      await Api.responderPedido99(widget.caso.id, corpo);
      if (mounted) avisar(context, 'Resposta enviada à 99.');
      await widget.aoResponder();
    } on ApiErro catch (e) {
      if (mounted) avisar(context, e.mensagem, erro: true);
    } finally {
      if (mounted) setState(() => _enviando = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = _p;
    if (p.isEmpty) return const SizedBox.shrink();
    final c = widget.caso;
    final cancelamento = c.tipo == 'cancelamento_99';
    final resposta = c.detalhe['resposta'];
    final prazo = tempoAte(c.prazoEm, widget.agora);
    final aberta = c.aberto && resposta == null && prazo != 'venceu' && c.detalhe['recusaAutomatica'] == null;
    final podeRecusar = cancelamento || ((p['motivosDoReembolso'] as List?)?.isNotEmpty ?? false);
    final fotos = ((p['fotos'] as List?) ?? const []).map((e) => '$e').where((u) => u.startsWith('https://')).toList();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (aberta && prazo.isNotEmpty)
        RelogioDaPlataforma(
          prazo: prazo,
          texto: cancelamento
              ? 'Se ninguém responder até ${hora(c.prazoEm)}, a 99 recusa sozinha o cancelamento.'
              : 'Se ninguém responder até ${hora(c.prazoEm)}, o Regem recusa o reembolso com o motivo do ajuste.',
        ),
      Container(
        margin: const EdgeInsets.only(bottom: 10),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(14), border: Border.all(color: kNavy.withValues(alpha: 0.08))),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(cancelamento ? 'O cliente quer cancelar' : 'O cliente pede reembolso', style: const TextStyle(fontWeight: FontWeight.w800)),
          const SizedBox(height: 6),
          Text(p['motivoDoCliente'] != null ? '"${p['motivoDoCliente']}"' : 'O cliente não escreveu nada.'),
          if (fotos.isNotEmpty) ...[
            const SizedBox(height: 8),
            SizedBox(
              height: 84,
              child: ListView(scrollDirection: Axis.horizontal, children: [
                for (final u in fotos)
                  Padding(
                    padding: const EdgeInsets.only(right: 6),
                    child: GestureDetector(
                      onTap: () => showDialog(context: context, builder: (_) => Dialog(child: InteractiveViewer(child: Image.network(u)))),
                      child: ClipRRect(borderRadius: BorderRadius.circular(8), child: Image.network(u, width: 84, height: 84, fit: BoxFit.cover)),
                    ),
                  ),
              ]),
            ),
          ],
          const SizedBox(height: 6),
          const Text('A 99 não tem chat para sistemas: a conversa com o cliente fica no app 99Food Parceiros.', style: TextStyle(fontSize: 12.5, color: kTinta2)),
        ]),
      ),
      if (resposta is Map)
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: Text('${resposta['por'] ?? 'A loja'} respondeu: ${resposta['acao']}.', style: const TextStyle(fontWeight: FontWeight.w600)),
        ),
      if (aberta && !widget.decide)
        const Padding(
          padding: EdgeInsets.only(bottom: 10),
          child: Text('Só gerente e presidente respondem à 99. Chame o gerente.', style: TextStyle(fontWeight: FontWeight.w600, color: kAviso)),
        ),
      if (aberta && widget.decide) ...[
        FilledButton(
          style: FilledButton.styleFrom(backgroundColor: kPerigo, foregroundColor: Colors.white),
          onPressed: _enviando ? null : () => _responder(true),
          child: Text(cancelamento ? 'Aceitar o cancelamento' : 'Aceitar o reembolso'),
        ),
        const SizedBox(height: 8),
        if (podeRecusar) OutlinedButton(onPressed: _enviando ? null : () => _responder(false), child: const Text('Recusar')),
        const SizedBox(height: 10),
      ],
    ]);
  }
}
