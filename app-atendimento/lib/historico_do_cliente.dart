import 'modelo.dart';

// O HISTÓRICO DO CLIENTE (`GET /atendimento/:id/historico`): os outros pedidos e as reclamações de quem está no caso. Regras puras,
// cobertas por `test/historico_do_cliente_test.dart`; quem é o cliente e o que conta como reclamação quem diz é o servidor.

double? _n(Object? v) => v is num ? v.toDouble() : (v is String ? double.tryParse(v) : null);
String? _t(Object? v) => v is String && v.trim().isNotEmpty ? v.trim() : null;
DateTime? _d(Object? v) => v is String ? DateTime.tryParse(v)?.toLocal() : null;
List<String> _textos(Object? v) => [for (final x in (v is List ? v : const [])) ?_t(x)];

class PedidoAntigo {
  final String? numero;
  final String canal;
  final bool retirada;
  final String situacao;
  final DateTime? recebidoEm;

  /// null = não veio (nunca zero).
  final double? total;

  /// "2× X-Salada", sem as escolhas.
  final List<String> itens;
  const PedidoAntigo({required this.numero, required this.canal, required this.retirada, required this.situacao, required this.recebidoEm, required this.total, required this.itens});

  static PedidoAntigo ler(Map p) => PedidoAntigo(
        numero: numeroSemCerquilha(p['numero']),
        canal: _t(p['canal']) ?? '',
        retirada: p['tipo'] == 'retirada',
        situacao: _t(p['situacao']) ?? '',
        recebidoEm: _d(p['recebidoEm']),
        total: _n(p['total']),
        itens: _textos(p['itens']),
      );

  /// "Cardápio Regem · #1038".
  String get deOnde => origemComNumero(canal, numero);
}

class Reclamacao {
  final DateTime? em;
  final String? canal;
  final String? numero;
  final String tipo;
  final String? motivo;
  final List<String> produtos;
  final String? texto;
  final bool aberta;
  const Reclamacao({required this.em, required this.canal, required this.numero, required this.tipo, required this.motivo, required this.produtos, required this.texto, required this.aberta});

  static Reclamacao ler(Map r) => Reclamacao(
        em: _d(r['em']),
        canal: _t(r['canal']),
        numero: numeroSemCerquilha(r['numero']),
        tipo: _t(r['tipo']) ?? 'outro',
        motivo: _t(r['motivo']),
        produtos: _textos(r['produtos']),
        texto: _t(r['texto']),
        aberta: r['situacao'] == 'aberta',
      );

  /// O que houve, nas palavras da equipe; sem o motivo marcado, o nome do problema.
  String get titulo => motivo ?? rotuloDoTipo[tipo] ?? 'Atendimento';
  String get deOnde => origemComNumero(canal, numero);
}

/// "iFood · #4521"; sem o número, só a origem; sem a origem, só o número.
String origemComNumero(String? canal, String? numero) =>
    [if ((canal ?? '').isNotEmpty) nomeDaOrigem(canal), if (numero != null) '#$numero'].join(' · ');

class HistoricoDoCliente {
  /// Todos, não só os da lista (ela vem com os 20 mais novos).
  final int totalDePedidos;
  final List<PedidoAntigo> pedidos;
  final int totalDeReclamacoes;
  final List<Reclamacao> reclamacoes;
  final int outrosAtendimentos;

  /// O servidor da loja sem a nuvem só tem os últimos dias; null = o histórico inteiro.
  final int? soDosUltimosDias;
  const HistoricoDoCliente({
    required this.totalDePedidos,
    required this.pedidos,
    required this.totalDeReclamacoes,
    required this.reclamacoes,
    required this.outrosAtendimentos,
    required this.soDosUltimosDias,
  });

  /// null = a resposta não é um histórico. Quem lê trata como leitura que falhou: "não veio" não é "este cliente nunca pediu".
  static HistoricoDoCliente? ler(Object? j) {
    if (j is! Map || j['pedidos'] is! Map || j['reclamacoes'] is! Map) return null;
    List<Map> lista(Object? parte) => [...((parte as Map)['lista'] is List ? parte['lista'] as List : const []).whereType<Map>()];
    int total(Object? parte, int naLista) {
      final t = _n((parte as Map)['total'])?.toInt() ?? 0;
      return t < naLista ? naLista : t;
    }

    final pedidos = [for (final p in lista(j['pedidos'])) PedidoAntigo.ler(p)];
    final reclamacoes = [for (final r in lista(j['reclamacoes'])) Reclamacao.ler(r)];
    final dias = _n(j['soDosUltimosDias'])?.toInt() ?? 0;
    return HistoricoDoCliente(
      totalDePedidos: total(j['pedidos'], pedidos.length),
      pedidos: pedidos,
      totalDeReclamacoes: total(j['reclamacoes'], reclamacoes.length),
      reclamacoes: reclamacoes,
      outrosAtendimentos: _n(j['outrosAtendimentos'])?.toInt() ?? 0,
      soDosUltimosDias: dias > 0 ? dias : null,
    );
  }

  bool get temAlgo => totalDePedidos + totalDeReclamacoes > 0;

  /// "12 pedidos"; null sem nenhum. O espaço não quebra: o número não fica longe do que ele conta.
  String? get quantosPedidos => _quantos(totalDePedidos, 'pedido', 'pedidos');
  String? get quantasReclamacoes => _quantos(totalDeReclamacoes, 'reclamação', 'reclamações');
  static String? _quantos(int n, String um, String varios) => n > 0 ? '$n\u00A0${n == 1 ? um : varios}' : null;
}
