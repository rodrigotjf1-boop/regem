import 'modelo.dart';

// O PEDIDO DO CASO (`GET /atendimento/:id/pedido`), como a folha "Pedido" mostra. Regras puras, cobertas por
// `test/pedido_e_entregador_test.dart`; as contas são do servidor — o app só escreve por extenso.

/// A situação do pedido, com os nomes do painel do Delivery.
const nomeDaSituacao = <String, String>{
  'novo': 'Novo',
  'confirmado': 'Em produção',
  'pronto': 'Pronto',
  'despachado': 'Em rota',
  'entregue': 'Entregue',
  'concluido': 'Concluído',
  'cancelado': 'Cancelado',
};

String situacaoDoPedido(String? s) => nomeDaSituacao[s ?? ''] ?? (s ?? '');

double? _n(Object? v) => v is num ? v.toDouble() : (v is String ? double.tryParse(v) : null);
String? _t(Object? v) => v is String && v.trim().isNotEmpty ? v.trim() : null;
DateTime? _d(Object? v) => v is String ? DateTime.tryParse(v)?.toLocal() : null;

/// Um item com as escolhas uma por linha (a mesma separação do painel — `frontend/src/lib/escolhas-do-item.ts`).
class ItemDoPedido {
  final String nome;
  final num quantidade;
  final List<String> escolhas;
  final String? observacao;

  /// O valor da linha; null = o canal não mandou (nunca zero).
  final double? valor;
  const ItemDoPedido({required this.nome, required this.quantidade, required this.escolhas, required this.observacao, required this.valor});

  static String _comSinal(String s) => RegExp(r'^(\+|-|sem\b)', caseSensitive: false).hasMatch(s) ? s : '+ $s';
  static List<String> _partes(String s, String separador) => s.split(separador).map((x) => x.trim()).where((x) => x.isNotEmpty).map(_comSinal).toList();

  static ItemDoPedido ler(Map<String, dynamic> i) {
    var nome = '${i['descricao'] ?? ''}'.trim();
    final complementos = _t(i['complementos']);
    var escolhas = const <String>[];
    if (complementos != null) {
      escolhas = _partes(complementos, ' · ');
    } else if (i['temOpcoes'] == true) {
      final m = RegExp(r'^(.*\S)\s+\(([^()]+)\)$').firstMatch(nome);
      if (m != null) {
        nome = m.group(1)!;
        escolhas = _partes(m.group(2)!, ', ');
      }
    }
    return ItemDoPedido(nome: nome, quantidade: _n(i['quantidade']) ?? 1, escolhas: escolhas, observacao: _t(i['observacao']), valor: _n(i['valor']));
  }

  /// "2×" (e "1,5×" no que se vende por peso).
  String get vezes => '${quantidade == quantidade.roundToDouble() ? quantidade.round() : '$quantidade'.replaceAll('.', ',')}×';
}

class PedidoDoCaso {
  final String? numero;
  final String situacao;
  final bool retirada;
  final DateTime? agendadoPara;
  final DateTime? recebidoEm;
  final DateTime? previstoPara;
  final DateTime? saiuEm;
  final DateTime? entregueEm;
  final DateTime? canceladoEm;
  final String? motivoCancelamento;
  final String? cliente;
  final String? endereco;
  final String? referencia;
  final String? observacao;
  final String? entregador;
  final List<ItemDoPedido> itens;
  final double taxaEntrega;
  final List<({String rotulo, double valor})> descontos;
  final double total;
  final String? forma;
  final String comoPaga;
  final double aReceber;
  final double? trocoPara;

  const PedidoDoCaso({
    required this.numero,
    required this.situacao,
    required this.retirada,
    required this.agendadoPara,
    required this.recebidoEm,
    required this.previstoPara,
    required this.saiuEm,
    required this.entregueEm,
    required this.canceladoEm,
    required this.motivoCancelamento,
    required this.cliente,
    required this.endereco,
    required this.referencia,
    required this.observacao,
    required this.entregador,
    required this.itens,
    required this.taxaEntrega,
    required this.descontos,
    required this.total,
    required this.forma,
    required this.comoPaga,
    required this.aReceber,
    required this.trocoPara,
  });

  /// O que a rota devolve em `pedido` (null = o caso não tem pedido ligado).
  static PedidoDoCaso? ler(Object? j) {
    if (j is! Map) return null;
    final p = Map<String, dynamic>.from(j);
    final pg = p['pagamento'] is Map ? Map<String, dynamic>.from(p['pagamento'] as Map) : const <String, dynamic>{};
    return PedidoDoCaso(
      numero: _t(p['numero']?.toString()),
      situacao: '${p['situacao'] ?? ''}',
      retirada: p['tipo'] == 'retirada',
      agendadoPara: _d(p['agendadoPara']),
      recebidoEm: _d(p['recebidoEm']),
      previstoPara: _d(p['previstoPara']),
      saiuEm: _d(p['saiuEm']),
      entregueEm: _d(p['entregueEm']),
      canceladoEm: _d(p['canceladoEm']),
      motivoCancelamento: _t(p['motivoCancelamento']),
      cliente: _t(p['cliente']),
      endereco: _t(p['endereco']),
      referencia: _t(p['referencia']),
      observacao: _t(p['observacao']),
      entregador: _t(p['entregador']),
      itens: [for (final i in ((p['itens'] as List?) ?? const []).whereType<Map>()) ItemDoPedido.ler(Map<String, dynamic>.from(i))],
      taxaEntrega: _n(p['taxaEntrega']) ?? 0,
      descontos: [for (final d in ((p['descontos'] as List?) ?? const []).whereType<Map>()) (rotulo: _t(d['rotulo']) ?? 'Desconto', valor: (_n(d['valor']) ?? 0).abs())],
      total: _n(p['total']) ?? 0,
      forma: _t(pg['forma']),
      comoPaga: '${pg['situacao'] ?? 'na_entrega'}',
      aReceber: _n(pg['aReceber']) ?? 0,
      trocoPara: (_n(pg['trocoPara']) ?? 0) > 0 ? _n(pg['trocoPara']) : null,
    );
  }

  /// "Pago · Pix" · "Sem custo" · "Aguardando o Pix" · "Recebe R$ 40,00 na entrega · Dinheiro · troco para R$ 50,00".
  String get textoDoPagamento => switch (comoPaga) {
        'pago' => ['Pago', ?forma].join(' · '),
        'sem_custo' => 'Sem custo',
        'aguardando' => 'Aguardando o ${forma ?? 'pagamento'}',
        _ => ['Recebe ${brlR(aReceber)} na ${retirada ? 'retirada' : 'entrega'}', ?forma, if (trocoPara != null) 'troco para ${brlR(trocoPara!)}'].join(' · '),
      };

  /// O endereço como se cola num mapa ou numa mensagem ao entregador.
  String get enderecoParaCopiar => [?endereco, ?referencia].join(' — ');
}

/// "20:12" hoje; "30/12 20:12" noutro dia (o pedido agendado, o caso que virou a noite); "12/03/2025 20:12" quando já faz perto de um
/// ano (o histórico do cliente), porque sem o ano o dia seria lido como o deste.
String quandoFoi(DateTime? t, DateTime agora) {
  if (t == null) return '—';
  final mesmoDia = t.year == agora.year && t.month == agora.month && t.day == agora.day;
  String d(int n) => n.toString().padLeft(2, '0');
  final ano = agora.difference(t).inDays > 300 ? '/${t.year}' : '';
  return mesmoDia ? hora(t) : '${d(t.day)}/${d(t.month)}$ano ${hora(t)}';
}
