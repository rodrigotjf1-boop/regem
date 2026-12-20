// O PEDIDO OFERECIDO AO MEI PRESTADOR (frente 5 da contratação, CI-10): as frases da tela e o estado dela.
//
// O MEI não entra na fila: ele fica disponível de onde estiver, a loja oferece o pedido e ele aceita ou recusa. O servidor diz tudo
// (`GET /entregador/ofertas`): se está disponível, a loja, quem vai no lugar dele e as ofertas. O tempo que falta vem em segundos
// (`faltamSegundos`) e o app conta a partir da leitura — nunca pela hora do celular, que pode estar errada.

import 'package:flutter/foundation.dart';
import 'api.dart';

const textoSemPedido = 'Nenhum pedido oferecido agora.';
const textoNaoLiOfertas = 'Não consegui ler agora: não sei se há pedido oferecido.';
const textoDaTaxa = 'Você recebe a taxa por entrega combinada com a loja.';
const textoRecusarSemEfeito = 'Recusar não tem efeito: nenhuma nota nem punição.';
const textoAppAberto =
    'Deixe o app aberto: com ele fechado, o celular não avisa do pedido oferecido. Ligado, você fica disponível por até 12 horas.';
const textoDosDocumentos = 'A loja confere os documentos dessa pessoa antes de ela levar um pedido.';
const textoDesligado = 'Desligado, a loja não oferece pedidos a você. Ligue quando quiser.';
const textoNaoChegou = 'Sem resposta: não sei se chegou à loja. Confira a internet e toque de novo.';
const textoPrazoAcabou = 'O prazo para responder acabou.';

/// "o #318" (ou "o pedido", quando o servidor não manda o número).
String pedidoDaOferta(Map oferta) => oferta['numero'] == null ? 'o pedido' : 'o #${oferta['numero']}';

String tituloDaOferta(Map oferta) =>
    oferta['numero'] == null ? 'Pedido oferecido' : 'Pedido oferecido · #${oferta['numero']}';

String ondeRetirar(Map oferta) => 'Retirar: ${_texto(oferta['retirar']) ?? 'na loja'}';

String ondeEntregar(Map oferta) {
  final n = (oferta['enderecos'] as num?)?.toInt() ?? 1;
  final bairro = _texto(oferta['bairro']);
  return 'Entregar: $n ${n == 1 ? 'endereço' : 'endereços'}${bairro == null ? '' : ', bairro $bairro'}';
}

/// "Burger da Praça · Centro. De onde estiver, sem mandar a sua localização."
String textoDisponivel(String? loja) =>
    '${loja == null || loja.trim().isEmpty ? '' : '${loja.trim()}. '}De onde estiver, sem mandar a sua localização.';

/// Com quem vai no lugar dele: a entrega se confirma neste app, e a posição que a loja e o cliente veem é a deste celular.
String textoDoCelularComOSubstituto(String nome) =>
    'Este celular vai com ${nome.trim()}: é no app que a entrega se confirma, e a localização enviada é a dele.';

/// "4:07"
String tempoQueFalta(int segundos) {
  final s = segundos < 0 ? 0 : segundos;
  return '${s ~/ 60}:${(s % 60).toString().padLeft(2, '0')}';
}

/// O fim de uma oferta, em duas frases (o título e o detalhe). `null` enquanto ela está aberta.
({String titulo, String detalhe, bool bom})? fimDaOferta(Map oferta, {required bool disponivel}) {
  final qual = pedidoDaOferta(oferta);
  final semEfeito = disponivel ? 'Sem efeito: você continua disponível para os próximos.' : 'Sem efeito nenhum para você.';
  switch (oferta['situacao']) {
    case 'aceita':
      final quem = _texto(oferta['substituto']);
      final loja = _texto(oferta['retirar']);
      return (
        titulo: 'Você aceitou $qual',
        detalhe: '${quem == null ? '' : '$quem vai no seu lugar. '}Retire ${loja == null ? 'na loja' : 'na $loja'}. '
            'A sua localização vai à loja só durante a entrega.',
        bom: true,
      );
    case 'recusada':
      return (titulo: 'Você recusou $qual', detalhe: semEfeito, bom: false);
    case 'vencida':
      return (titulo: 'O prazo para responder $qual acabou', detalhe: semEfeito, bom: false);
    case 'cancelada':
      return (
        titulo: 'A oferta d$qual acabou',
        detalhe: _texto(oferta['motivo']) ?? 'A loja tirou a oferta.',
        bom: false,
      );
    default:
      return null;
  }
}

String? _texto(dynamic v) {
  final t = v?.toString().trim() ?? '';
  return t.isEmpty ? null : t;
}

/// O estado da tela do MEI: a última leitura, a ação em andamento e quem avisar do pedido novo. A tela inicial manda ler (a cada
/// 8 s aberta, a cada 20 s em segundo plano); o cartão desenha.
class PainelDoPrestador extends ChangeNotifier {
  /// Toca uma vez para cada oferta nova.
  final void Function(Map<String, dynamic> oferta)? aoOferecer;

  /// O cronômetro (o teste troca): conta o tempo corrido desde a leitura, sem olhar a hora do celular.
  final Duration Function() cronometro;

  PainelDoPrestador({this.aoOferecer, Duration Function()? cronometro}) : cronometro = cronometro ?? _corrido;

  static final _relogio = Stopwatch()..start();
  static Duration _corrido() => _relogio.elapsed;

  Map<String, dynamic>? _dados;
  Duration _lidoEm = Duration.zero;
  bool _falhou = false;
  bool _ocupado = false;
  String? _respondendo;
  bool _morto = false;
  int _vez = 0; // a leitura que começou antes de uma ação não vale mais
  int? _lendo; // a vez da leitura em curso: na internet lenta, a volta seguinte espera por ela em vez de descartá-la
  Future<void> _leitura = Future.value();
  final Set<String> _avisadas = {};

  bool get leu => _dados != null;
  bool get falhou => _falhou;

  /// Ligando ou desligando, ou mudando quem vai no lugar.
  bool get ocupado => _ocupado;

  /// A oferta que está sendo respondida agora.
  String? get respondendo => _respondendo;

  /// O servidor disse que esta pessoa não é (mais) MEI prestador.
  bool get naoEhPrestador => _dados != null && _dados!['prestador'] != true;
  bool get disponivel => _dados?['disponivel'] == true;
  String? get loja => _texto(_dados?['loja']);
  Map<String, dynamic>? get substituto =>
      _dados?['substituto'] is Map ? Map<String, dynamic>.from(_dados!['substituto'] as Map) : null;
  List<Map<String, dynamic>> get ofertas =>
      ((_dados?['ofertas'] as List?) ?? const []).whereType<Map>().map((o) => Map<String, dynamic>.from(o)).toList();
  List<Map<String, dynamic>> get abertas => ofertas.where((o) => o['situacao'] == 'aberta').toList();

  /// Os segundos que faltam para responder, descontado o tempo desde a leitura.
  int faltam(Map oferta) {
    final naLeitura = (oferta['faltamSegundos'] as num?)?.toInt() ?? 0;
    final resta = naLeitura - (cronometro() - _lidoEm).inSeconds;
    return resta < 0 ? 0 : resta;
  }

  /// Lê a tela. Nunca lança: a falha fica marcada e a última leitura continua na tela.
  Future<void> ler() => _lendo == _vez ? _leitura : _leitura = _lerAgora();

  Future<void> _lerAgora() async {
    final vez = ++_vez;
    _lendo = vez;
    try {
      final d = await Api.ofertas();
      if (_morto || vez != _vez) return;
      _aplicar(d);
    } catch (_) {
      if (_morto || vez != _vez) return;
      _falhou = true;
    } finally {
      if (_lendo == vez) _lendo = null;
    }
    notifyListeners();
  }

  void _aplicar(Map<String, dynamic> d) {
    _dados = d;
    _lidoEm = cronometro();
    _falhou = false;
    for (final o in abertas) {
      if (_avisadas.add('${o['id']}')) aoOferecer?.call(o);
    }
  }

  /// Liga ou desliga "Disponível para pedidos". Devolve o erro para a tela dizer (ou `null`).
  Future<String?> ficarDisponivel(bool liga) => _mudar(() async {
        final agora = await Api.ficarDisponivel(liga);
        _dados = {...?_dados, 'disponivel': agora};
      });

  /// Só o nome: os documentos a loja confere.
  Future<String?> indicarSubstituto(String nome) => _mudar(() async {
        final s = await Api.indicarSubstituto(nome);
        _dados = {...?_dados, 'substituto': s};
      });

  Future<String?> tirarSubstituto() => _mudar(() async {
        await Api.tirarSubstituto();
        _dados = {...?_dados, 'substituto': null};
      });

  Future<String?> _mudar(Future<void> Function() acao) async {
    if (_ocupado) return 'Espere terminar o que está em andamento.';
    _ocupado = true;
    _vez++;
    notifyListeners();
    String? erro;
    try {
      await acao();
    } catch (e) {
      erro = e is ApiErro ? e.mensagem : textoNaoChegou;
    }
    if (_morto) return erro;
    _ocupado = false;
    notifyListeners();
    await ler();
    return erro;
  }

  /// "Aceitar" e "Recusar". Repetir a mesma resposta é seguro: o servidor devolve o que já gravou. Devolve a oferta como ficou, ou
  /// o erro para a tela dizer.
  Future<({Map<String, dynamic>? oferta, String? erro})> responder(String id, {required bool aceita, String? substitutoId}) async {
    if (_respondendo != null) return (oferta: null, erro: null);
    _respondendo = id;
    _vez++;
    notifyListeners();
    Map<String, dynamic>? ficou;
    String? erro;
    try {
      ficou = await Api.responderOferta(id, aceita: aceita, substitutoId: aceita ? substitutoId : null);
      final nova = ficou;
      _dados = {...?_dados, 'ofertas': [for (final o in ofertas) '${o['id']}' == id ? nova : o]};
    } catch (e) {
      erro = e is ApiErro ? e.mensagem : textoNaoChegou;
    }
    if (_morto) return (oferta: ficou, erro: erro);
    _respondendo = null;
    notifyListeners();
    await ler();
    return (oferta: ficou, erro: erro);
  }

  @override
  void dispose() {
    _morto = true;
    super.dispose();
  }
}
