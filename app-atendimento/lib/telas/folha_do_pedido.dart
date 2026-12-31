import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import '../api.dart';
import '../modelo.dart';
import '../pedido_do_caso.dart';
import '../tema.dart';
import 'folha.dart';

/// O PEDIDO DO CASO: as horas, o endereço, os itens, o total e como o cliente paga. Só leitura. "Não abriu" é dito com o motivo — nunca
/// um pedido vazio.
class FolhaDoPedido extends StatefulWidget {
  final Caso caso;
  const FolhaDoPedido({super.key, required this.caso});

  @override
  State<FolhaDoPedido> createState() => _FolhaDoPedidoState();
}

class _FolhaDoPedidoState extends State<FolhaDoPedido> {
  PedidoDoCaso? _pedido;
  bool _lido = false;
  String? _erro;
  bool _copiado = false;
  Timer? _tCopiado;

  @override
  void initState() {
    super.initState();
    _ler();
  }

  @override
  void dispose() {
    _tCopiado?.cancel();
    super.dispose();
  }

  Future<void> _ler() async {
    setState(() => _erro = null);
    try {
      final p = PedidoDoCaso.ler(await Api.pedidoDoCaso(widget.caso.id));
      if (!mounted) return;
      setState(() {
        _pedido = p;
        _lido = true;
      });
    } on ApiErro catch (e) {
      // 404 = a API de antes não tem esta rota: o texto dela está em inglês e não ajuda ninguém.
      if (mounted) setState(() => _erro = 'Não consegui abrir o pedido agora. ${e.status == 404 ? 'Veja no computador, na tela Atendimento.' : e.mensagem}');
    }
  }

  Future<void> _copiar(String texto) async {
    await Clipboard.setData(ClipboardData(text: texto));
    if (!mounted) return;
    setState(() => _copiado = true);
    _tCopiado?.cancel();
    _tCopiado = Timer(const Duration(seconds: 2), () {
      if (mounted) setState(() => _copiado = false);
    });
  }

  @override
  Widget build(BuildContext context) {
    final p = _pedido;
    final numero = p?.numero != null ? '#${p!.numero}' : widget.caso.referenciaDoPedido;
    return Folha(
      titulo: ['Pedido', ?numero].join(' '),
      subtitulo: p == null ? null : situacaoDoPedido(p.situacao),
      filho: _erro != null
          ? Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Text(_erro!, style: const TextStyle(color: kPerigo, fontWeight: FontWeight.w600)),
              const SizedBox(height: 12),
              OutlinedButton(onPressed: _ler, child: const Text('Tentar de novo')),
            ])
          : !_lido
              ? const Padding(padding: EdgeInsets.symmetric(vertical: 40), child: Center(child: CircularProgressIndicator()))
              : p == null
                  ? const Text('Este caso não está ligado a um pedido.', style: TextStyle(color: kTinta2))
                  : _conteudo(p),
    );
  }

  Widget _conteudo(PedidoDoCaso p) {
    final agora = DateTime.now();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (p.canceladoEm != null || p.situacao == 'cancelado')
        ParteDaFolha(
          'Cancelado',
          Text([p.canceladoEm == null ? 'Pedido cancelado' : quandoFoi(p.canceladoEm, agora), ?p.motivoCancelamento].join(' · '), style: const TextStyle(color: kPerigo, fontWeight: FontWeight.w700)),
        ),
      ParteDaFolha(
        'Horários',
        Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          LinhaDaFolha('Recebido', quandoFoi(p.recebidoEm, agora)),
          if (p.agendadoPara != null) LinhaDaFolha('Agendado para', quandoFoi(p.agendadoPara, agora)),
          LinhaDaFolha('Previsto', p.previstoPara == null ? 'sem previsão' : quandoFoi(p.previstoPara, agora)),
          if (p.saiuEm != null) LinhaDaFolha('Saiu', '${quandoFoi(p.saiuEm, agora)}${p.entregador != null ? ' com ${p.entregador}' : ''}'),
          if (p.entregueEm != null) LinhaDaFolha(p.retirada ? 'Retirado' : 'Entregue', quandoFoi(p.entregueEm, agora)),
        ]),
      ),
      if (p.endereco != null)
        ParteDaFolha(
          'Endereço',
          Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text(p.endereco!, style: const TextStyle(color: kNavy, fontWeight: FontWeight.w600)),
            if (p.referencia != null) Text('Referência: ${p.referencia}', style: const TextStyle(color: kTinta2)),
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton.icon(
                onPressed: () => _copiar(p.enderecoParaCopiar),
                icon: Icon(_copiado ? Icons.check : Icons.copy_outlined, size: 18),
                label: Text(_copiado ? 'Copiado' : 'Copiar o endereço'),
              ),
            ),
          ]),
        )
      else if (p.retirada)
        const ParteDaFolha('Entrega', Text('O cliente retira na loja.', style: TextStyle(color: kNavy))),
      if (p.observacao != null) ParteDaFolha('Observação', Text(p.observacao!, style: const TextStyle(color: kNavy, fontWeight: FontWeight.w600))),
      ParteDaFolha(
        'Itens',
        Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          if (p.itens.isEmpty) const Text('O pedido veio sem a lista de itens.', style: TextStyle(color: kTinta2)),
          for (final i in p.itens) _item(i),
        ]),
      ),
      ParteDaFolha(
        'Pagamento',
        Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          if (p.taxaEntrega > 0) LinhaDaFolha('Entrega', brlR(p.taxaEntrega)),
          for (final d in p.descontos) LinhaDaFolha(d.rotulo, '- ${brlR(d.valor)}'),
          LinhaDaFolha('Total', brlR(p.total), forte: true),
          const SizedBox(height: 2),
          Text(valorInteiro(p.textoDoPagamento), style: TextStyle(fontWeight: FontWeight.w700, color: p.comoPaga == 'na_entrega' || p.comoPaga == 'aguardando' ? kAviso : kVerde)),
        ]),
      ),
    ]);
  }

  Widget _item(ItemDoPedido i) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 5),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(i.vezes, style: const TextStyle(color: kNavy, fontWeight: FontWeight.w800)),
          const SizedBox(width: 8),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(i.nome, style: const TextStyle(color: kNavy, fontWeight: FontWeight.w600)),
              for (final e in i.escolhas) Text(e, style: const TextStyle(color: kTinta2, fontSize: 13.5)),
              if (i.observacao != null) Text('Obs.: ${i.observacao}', style: const TextStyle(color: kAviso, fontSize: 13.5, fontWeight: FontWeight.w600)),
            ]),
          ),
          if (i.valor != null) ...[const SizedBox(width: 10), Text(brlR(i.valor!), style: const TextStyle(color: kNavy))],
        ]),
      );
}
