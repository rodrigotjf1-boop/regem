import 'dart:async';

import 'package:flutter/foundation.dart';

import 'conversa_regras.dart';
import 'escrita.dart';
import 'modelo.dart';
import 'porta.dart';

/// Um pedido que saiu daqui e ainda não apareceu na conversa.
class Envio {
  final String chave, texto, loja, nomeDaLoja;
  final Assunto? sobre;
  final DateTime em;

  /// null = a caminho; senão, por que não foi.
  String? falhou;
  bool chegou = false;
  Envio({required this.chave, required this.texto, required this.loja, required this.nomeDaLoja, required this.sobre, required this.em});
}

/// Uma imagem da conversa: baixa uma vez e fica na memória enquanto a empresa estiver aberta.
class ImagemGuardada extends ChangeNotifier {
  final Future<Uint8List> Function() baixar;
  ImagemGuardada(this.baixar);
  Uint8List? bytes;
  Recusa? erro;
  bool _indo = false;

  Future<void> ler() async {
    if (_indo || bytes != null) return;
    _indo = true;
    if (erro != null) {
      erro = null;
      notifyListeners();
    }
    try {
      bytes = await baixar();
    } on Recusa catch (e) {
      erro = e;
    }
    _indo = false;
    notifyListeners();
  }
}

/// Do que se fala: o cartão de "Para você" que abriu a conversa.
typedef Assunto = ({String id, String titulo});

/// A CONVERSA COM O MISTER (a mesma do WhatsApp): o que já foi lido, o que está a caminho e de quanto em quanto tempo reler.
class Conversa extends ChangeNotifier {
  final Porta porta;

  /// O Mister entendeu que a pessoa quer outra loja.
  final void Function(({String id, String nome}) loja) aoTrocarLoja;
  Conversa({required this.porta, required this.aoTrocarLoja});

  static const perto = Duration(seconds: 2);
  static const longe = Duration(seconds: 10);
  static const parada = Duration(seconds: 20);
  static const ateQuandoPerto = Duration(minutes: 2);

  List<Mensagem> mensagens = const [];
  List<Envio> envios = [];
  bool haMais = false, respondendo = false, ligado = true, disponivel = true;
  String? andamento;

  /// Quando a conversa foi lida pela última vez; null = ainda não foi.
  DateTime? lidaEm;
  Recusa? erro;
  bool lendo = false, lendoAntigas = false;

  /// A mensagem cujo botão foi tocado e ainda não voltou.
  String? tocando;

  /// O que a pessoa estava escrevendo quando fechou a tela.
  String rascunho = '';

  /// As imagens já abertas: a lista rola sem baixar de novo.
  final imagens = <String, ImagemGuardada>{};

  int _vez = 0;
  int _abertas = 0;
  bool _fim = false;
  Timer? _relogio;
  DateTime? _respondendoDesde;
  final _trocasVistas = <String>{};

  bool get leu => lidaEm != null;

  /// A tela da conversa abriu: lê agora e continua lendo enquanto ela estiver aberta.
  void abrir() {
    _abertas++;
    unawaited(reler());
  }

  void fechar() {
    _abertas--;
    _marcar();
  }

  void _marcar() {
    _relogio?.cancel();
    if (_fim || (_abertas <= 0 && !respondendo)) return;
    final desde = _respondendoDesde;
    final de = !respondendo || erro != null ? parada : (desde != null && agora().difference(desde) > ateQuandoPerto ? longe : perto);
    _relogio = Timer(de, reler);
  }

  Future<void> reler() async {
    final vez = ++_vez;
    _relogio?.cancel();
    lendo = true;
    _avisar();
    try {
      final p = PaginaDaConversa.de(await porta.ler('/conversa'));
      if (vez != _vez || _fim) return;
      _receber(p);
    } on Recusa catch (e) {
      if (vez != _vez || _fim) return;
      erro = e;
      // Perdeu o acesso: o que estava na tela sai. Falha de passagem guarda a última leitura.
      if (e.status == 403 || e.status == 404) {
        mensagens = const [];
        lidaEm = null;
      }
    }
    lendo = false;
    _marcar();
    _avisar();
  }

  void _receber(PaginaDaConversa p) {
    final conhecidas = {for (final m in mensagens) m.id};
    final primeira = !leu;
    final junto = comAPaginaNova(mensagens, haMais, p);
    mensagens = junto.mensagens;
    haMais = junto.haMais;
    ligado = p.ligado;
    disponivel = p.disponivel;
    andamento = p.andamento;
    if (p.respondendo && !respondendo) _respondendoDesde = agora();
    respondendo = p.respondendo;
    lidaEm = agora();
    erro = null;

    final novas = [for (final m in p.mensagens) if (!conhecidas.contains(m.id)) m];
    // O que já chegou ao Regem aparece na conversa: o balão provisório sai. Também o do envio que caiu no meio do caminho e chegou.
    envios.removeWhere((e) => e.chegou || (e.falhou != null && !primeira && novas.any((m) => m.minha && m.texto.trim() == e.texto)));

    for (final m in p.mensagens) {
      final t = m.trocarLoja;
      if (t == null || !_trocasVistas.add(m.id)) continue;
      // A troca pedida antes de a conversa ser aberta já passou: só a mensagem nova muda a loja.
      if (!primeira && !conhecidas.contains(m.id)) aoTrocarLoja(t);
    }
  }

  Future<void> maisAntigas() async {
    if (lendoAntigas || !haMais || mensagens.isEmpty) return;
    final primeira = mensagens.first;
    lendoAntigas = true;
    _avisar();
    try {
      final p = PaginaDaConversa.de(await porta.ler('/conversa?antes=${Uri.encodeQueryComponent(primeira.em)}'));
      if (!_fim && mensagens.isNotEmpty && mensagens.first.id == primeira.id) {
        for (final m in p.mensagens) {
          if (m.trocarLoja != null) _trocasVistas.add(m.id);
        }
        mensagens = comAPaginaAntiga(mensagens, p);
        haMais = p.haMais;
      }
    } finally {
      lendoAntigas = false;
      _avisar();
    }
  }

  /// Manda um pedido novo. O balão aparece na hora e fica até o Regem confirmar.
  Future<void> mandar(String texto, {required String loja, required String nomeDaLoja, Assunto? sobre}) {
    final e = Envio(chave: novaChave(), texto: texto.trim(), loja: loja, nomeDaLoja: nomeDaLoja, sobre: sobre, em: agora());
    envios.add(e);
    return _enviar(e);
  }

  /// O mesmo pedido, com a mesma chave: se o primeiro tiver chegado, o Mister não responde duas vezes.
  Future<void> mandarDeNovo(Envio e) => e.falhou == null ? Future.value() : _enviar(e);

  void desistir(Envio e) {
    envios.remove(e);
    _avisar();
  }

  Future<void> _enviar(Envio e) async {
    e.falhou = null;
    _avisar();
    try {
      // Antes do primeiro pedido, lê o que já foi dito: é assim que se sabe qual resposta é nova.
      if (!leu) {
        final p = PaginaDaConversa.de(await porta.ler('/conversa'));
        if (!leu && !_fim) _receber(p); // a tela pode ter lido no meio
      }
      await porta.mandar('/conversa', {'texto': e.texto, 'chave': e.chave, 'loja': e.loja, if (e.sobre != null) 'sobre': e.sobre!.id});
      e.chegou = true;
      respondendo = true;
      _respondendoDesde = agora();
      if (!_fim) await reler();
    } on Recusa catch (r) {
      e.falhou = r.semInternet ? 'Sem internet. Não confirmei que o seu pedido chegou.' : r.frase;
      _avisar();
    }
  }

  /// O toque num botão da conversa. Lança a recusa para a tela dizer.
  Future<void> tocar(Mensagem m, String botao) async {
    if (tocando != null) return;
    tocando = m.id;
    _avisar();
    try {
      await porta.mandar('/conversa/tocar', {'mensagem': m.id, 'botao': botao});
      respondendo = true;
      _respondendoDesde = agora();
    } finally {
      if (!_fim) await reler();
      tocando = null;
      _avisar();
    }
  }

  void _avisar() {
    if (!_fim) notifyListeners();
  }

  @override
  void dispose() {
    _fim = true;
    _relogio?.cancel();
    super.dispose();
  }
}
