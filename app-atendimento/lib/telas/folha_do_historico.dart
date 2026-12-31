import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../historico_do_cliente.dart';
import '../modelo.dart';
import '../pedido_do_caso.dart';
import '../tema.dart';
import '../widgets/logo_da_origem.dart';
import 'folha.dart';

const _itensAVista = 3;

/// O HISTÓRICO DO CLIENTE: do que já reclamou e o que já pediu, fora este atendimento. Só leitura. Abre com o que a tela do caso já tinha
/// lido e lê de novo; "não consegui ler" é dito com o motivo, nunca como um cliente sem histórico.
class FolhaDoHistorico extends StatefulWidget {
  final Caso caso;
  final HistoricoDoCliente? lido;

  /// Cada leitura da folha, para a faixa do caso contar o mesmo.
  final void Function(HistoricoDoCliente)? aoLer;
  const FolhaDoHistorico({super.key, required this.caso, this.lido, this.aoLer});

  @override
  State<FolhaDoHistorico> createState() => _FolhaDoHistoricoState();
}

class _FolhaDoHistoricoState extends State<FolhaDoHistorico> {
  late HistoricoDoCliente? _h = widget.lido;
  String? _erro;
  int _leitura = 0;

  @override
  void initState() {
    super.initState();
    _ler();
  }

  Future<void> _ler() async {
    final n = ++_leitura;
    setState(() => _erro = null);
    try {
      final h = HistoricoDoCliente.ler(await Api.historicoDoCliente(widget.caso.id));
      if (!mounted || n != _leitura) return;
      if (h == null) {
        setState(() => _erro = 'A resposta veio sem os dados.');
        return;
      }
      widget.aoLer?.call(h);
      setState(() => _h = h);
    } on ApiErro catch (e) {
      // 404 = a API de antes não tem esta rota: o texto dela está em inglês e não ajuda ninguém.
      if (mounted && n == _leitura) setState(() => _erro = e.status == 404 ? 'Veja no computador, na tela Atendimento.' : e.mensagem);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.caso;
    final h = _h;
    return Folha(
      titulo: 'Histórico do cliente',
      // O telefone não parte entre o DDD e o número.
      subtitulo: [c.nome, if (c.telefoneAoLadoDoNome.isNotEmpty) c.telefoneAoLadoDoNome.replaceAll(' ', '\u00A0')].join(' · '),
      filho: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (_erro != null) ...[
          Text(
            '${h == null ? 'Não consegui abrir o histórico agora.' : 'Não consegui atualizar agora: esta é a última leitura.'} $_erro',
            style: const TextStyle(color: kPerigo, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 12),
          OutlinedButton(onPressed: _ler, child: const Text('Tentar de novo')),
          if (h != null) const SizedBox(height: 16),
        ],
        if (h != null)
          ..._conteudo(h)
        else if (_erro == null)
          const Padding(padding: EdgeInsets.symmetric(vertical: 40), child: Center(child: CircularProgressIndicator())),
      ]),
    );
  }

  List<Widget> _conteudo(HistoricoDoCliente h) {
    final agora = DateTime.now();
    final outros = h.outrosAtendimentos;
    return [
      if (h.soDosUltimosDias != null)
        Container(
          margin: const EdgeInsets.only(bottom: 16),
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(color: kCreme, borderRadius: BorderRadius.circular(12), border: Border.all(color: kOuro.withValues(alpha: 0.6))),
          child: Text(
            'Sem resposta da internet agora: aqui estão só os últimos ${h.soDosUltimosDias} dias, que ficam guardados na loja.',
            style: const TextStyle(color: kAviso, fontWeight: FontWeight.w600),
          ),
        ),
      if (h.totalDeReclamacoes > 0) ...[
        _titulo('Reclamações (${h.totalDeReclamacoes})'),
        for (final (i, r) in h.reclamacoes.indexed) _linha(i, _reclamacao(r, agora)),
        if (h.totalDeReclamacoes > h.reclamacoes.length) _nota('Mostrando as ${h.reclamacoes.length} mais recentes de ${h.totalDeReclamacoes}.'),
        const SizedBox(height: 16),
      ],
      if (h.totalDePedidos > 0) ...[
        _titulo('Pedidos (${h.totalDePedidos})'),
        // Só o pedido LIGADO ao caso fica fora da lista.
        if (widget.caso.bruto['pedidoId'] != null) _nota('Sem contar o deste atendimento.'),
        for (final (i, p) in h.pedidos.indexed) _linha(i, _pedido(p, agora)),
        if (h.totalDePedidos > h.pedidos.length) _nota('Mostrando os ${h.pedidos.length} mais recentes de ${h.totalDePedidos}.'),
        const SizedBox(height: 16),
      ],
      if (!h.temAlgo)
        const Padding(
          padding: EdgeInsets.symmetric(vertical: 20),
          child: Text('Nenhum outro pedido nem reclamação deste cliente.', textAlign: TextAlign.center, style: TextStyle(color: kTinta2)),
        ),
      if (outros > 0) _nota(outros == 1 ? 'Mais 1 atendimento que não foi reclamação.' : 'Mais $outros atendimentos que não foram reclamação.'),
    ];
  }

  Widget _titulo(String texto) => Semantics(header: true, child: Text(texto, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800, color: kNavy)));

  Widget _nota(String texto) => Padding(padding: const EdgeInsets.only(top: 2), child: Text(texto, style: const TextStyle(fontSize: 13.5, color: kTinta2)));

  Widget _linha(int i, Widget filho) => Container(
        padding: const EdgeInsets.symmetric(vertical: 10),
        decoration: BoxDecoration(border: i == 0 ? null : Border(top: BorderSide(color: kDivisa))),
        child: MergeSemantics(child: filho),
      );

  /// O que é à esquerda e a situação ou o valor à direita; o da direita desce quando os dois não cabem.
  Widget _cabeca(String texto, String aDireita, TextStyle estilo) => Wrap(alignment: WrapAlignment.spaceBetween, crossAxisAlignment: WrapCrossAlignment.center, spacing: 12, children: [
        Text(texto, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800, color: kNavy)),
        if (aDireita.isNotEmpty) Text(aDireita, style: estilo),
      ]);

  Widget _reclamacao(Reclamacao r, DateTime agora) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        _cabeca(r.titulo, r.aberta ? 'Em aberto' : 'Resolvida', TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700, color: r.aberta ? kAviso : kVerde)),
        Text([quandoFoi(r.em, agora), if (r.deOnde.isNotEmpty) r.deOnde].join(' · '), style: const TextStyle(fontSize: 13.5, color: kTinta2)),
        if (r.produtos.isNotEmpty) Text(r.produtos.join(', '), style: const TextStyle(fontSize: 14, color: kNavy)),
        if (r.texto != null) Text('“${r.texto}”', style: const TextStyle(fontSize: 14, color: kNavy, height: 1.3)),
      ]);

  Widget _pedido(PedidoAntigo p, DateTime agora) {
    final aMais = p.itens.length - _itensAVista;
    return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
      LogoDaOrigem(p.canal, tamanho: 32),
      const SizedBox(width: 10),
      Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          _cabeca(p.deOnde, p.total == null ? '' : valorInteiro(brlR(p.total!)), const TextStyle(fontSize: 14, color: kNavy, fontFeatures: [FontFeature.tabularFigures()])),
          Text.rich(
            TextSpan(text: '${quandoFoi(p.recebidoEm, agora)} · ', children: [
              TextSpan(text: situacaoDoPedido(p.situacao), style: p.situacao == 'cancelado' ? const TextStyle(color: kPerigo, fontWeight: FontWeight.w700) : null),
              if (p.retirada) const TextSpan(text: ' · retirada'),
            ]),
            style: const TextStyle(fontSize: 13.5, color: kTinta2),
          ),
          if (p.itens.isNotEmpty)
            Text('${p.itens.take(_itensAVista).join(', ')}${aMais > 0 ? ' e mais $aMais' : ''}', style: const TextStyle(fontSize: 14, color: kNavy)),
        ]),
      ),
    ]);
  }
}
