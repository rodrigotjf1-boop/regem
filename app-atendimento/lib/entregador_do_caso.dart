import 'modelo.dart';

// O ENTREGADOR DO CASO (`GET /atendimento/:id/entregador`): quem está com o pedido, se dá para avisar e os recados já trocados. Os
// textos são os da tela do computador (`frontend/src/components/atendimento/avisar-o-entregador.tsx`).

/// O recado ao entregador cabe em 300 letras (a regra do servidor).
const maxDoRecado = 300;

/// O assunto que vem marcado: "Recado do atendimento" — o texto que a pessoa escreve.
const motivoDoRecado = 'outro';

/// Os assuntos, quando a leitura não trouxe a lista.
const _motivosDeSempre = [(valor: motivoDoRecado, rotulo: 'Recado do atendimento')];

const _oQueEleFez = <String, String>{
  'a_caminho': 'avisou o cliente que está a caminho',
  'cheguei': 'avisou o cliente que chegou',
  'imprevisto': 'avisou o cliente do imprevisto',
  'ligou': 'ligou para o cliente',
  'mensagem': 'mandou mensagem ao cliente',
  'ok': 'marcou como visto',
};

DateTime? _d(Object? v) => v is String ? DateTime.tryParse(v)?.toLocal() : null;
String? _t(Object? v) => v is String && v.trim().isNotEmpty ? v.trim() : null;

/// Um recado deste pedido (do robô ou da equipe) e o que o entregador fez com ele.
class RecadoAoEntregador {
  final String id;
  final bool doRobo;
  final String rotulo;
  final String? texto;
  final String? enviadoPor;
  final DateTime? em;
  final DateTime? vistoEm;
  final DateTime? respondidoEm;
  final String? resposta;
  final bool? respostaSaiu;
  const RecadoAoEntregador({
    required this.id,
    required this.doRobo,
    required this.rotulo,
    required this.texto,
    required this.enviadoPor,
    required this.em,
    required this.vistoEm,
    required this.respondidoEm,
    required this.resposta,
    required this.respostaSaiu,
  });

  static RecadoAoEntregador ler(Map<String, dynamic> a) => RecadoAoEntregador(
        id: '${a['id'] ?? ''}',
        doRobo: a['origem'] == 'robo',
        rotulo: _t(a['rotulo']) ?? 'Recado do atendimento',
        texto: _t(a['texto']),
        enviadoPor: _t(a['enviadoPor']),
        em: _d(a['em']),
        vistoEm: _d(a['vistoEm']),
        respondidoEm: _d(a['respondidoEm']),
        resposta: _t(a['resposta']),
        respostaSaiu: a['respostaSaiu'] as bool?,
      );

  String get quemMandou => doRobo ? 'o robô avisou' : (enviadoPor ?? 'equipe');

  /// Em que pé está: respondeu, viu ou ainda não abriu.
  String get andamento {
    if (respondidoEm != null) {
      final fez = _oQueEleFez[resposta ?? ''] ?? 'respondeu';
      final naoSaiu = respostaSaiu == false ? ' (a mensagem não saiu pelo canal do pedido)' : '';
      return 'Às ${hora(respondidoEm)}, o entregador $fez$naoSaiu.';
    }
    if (vistoEm != null) return 'O entregador viu às ${hora(vistoEm)} e ainda não respondeu.';
    return 'Esperando o entregador abrir o aviso.';
  }
}

class EntregadorDoCaso {
  final String? id;
  final String? nome;

  /// O app dele deu sinal há pouco? null = sem entregador.
  final bool? appLigado;
  final bool podeAvisar;
  final String? porQueNao;
  final List<({String valor, String rotulo})> motivos;

  /// Do mais antigo para o mais novo, como uma conversa (o servidor manda ao contrário).
  final List<RecadoAoEntregador> avisos;
  const EntregadorDoCaso({
    required this.id,
    required this.nome,
    required this.appLigado,
    required this.podeAvisar,
    required this.porQueNao,
    required this.motivos,
    required this.avisos,
  });

  bool get temEntregador => id != null;

  /// A última vez que ele fez algo com um recado deste pedido (null = nada ainda).
  DateTime? get ultimaResposta {
    DateTime? maior;
    for (final a in avisos) {
      final r = a.respondidoEm;
      if (r != null && (maior == null || r.isAfter(maior))) maior = r;
    }
    return maior;
  }
  String get primeiroNome => (nome ?? '').trim().isEmpty ? 'o entregador' : nome!.trim().split(RegExp(r'\s+')).first;

  static EntregadorDoCaso ler(Map<String, dynamic> j) {
    final e = j['entregador'];
    final motivos = [
      for (final m in ((j['motivos'] as List?) ?? const []).whereType<Map>())
        if (_t(m['valor']) != null) (valor: _t(m['valor'])!, rotulo: _t(m['rotulo']) ?? '${m['valor']}'),
    ];
    return EntregadorDoCaso(
      id: e is Map ? _t(e['id']) : null,
      nome: e is Map ? _t(e['nome']) : null,
      appLigado: j['appLigado'] as bool?,
      podeAvisar: j['podeAvisar'] == true,
      porQueNao: _t(j['porQueNao']),
      motivos: motivos.isEmpty ? _motivosDeSempre : motivos,
      avisos: [for (final a in ((j['avisos'] as List?) ?? const []).whereType<Map>()) RecadoAoEntregador.ler(Map<String, dynamic>.from(a))].reversed.toList(),
    );
  }
}

/// O texto da mensagem do cliente como recado: no tamanho que o app do entregador recebe.
String paraORecado(String texto) {
  final t = texto.trim();
  if (t.length <= maxDoRecado) return t;
  var corte = maxDoRecado - 1;
  if ((t.codeUnitAt(corte - 1) & 0xFC00) == 0xD800) corte--; // não parte um emoji ao meio
  return '${t.substring(0, corte).trimRight()}…';
}
