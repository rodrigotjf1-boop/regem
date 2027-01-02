import 'package:flutter/foundation.dart';

import 'modelo.dart';
import 'porta.dart';

/// UMA LEITURA DA TELA (o Início de uma loja, uma lista com o seu filtro). Cada coisa lida fica com a chave que a trouxe: a resposta que
/// chega atrasada de outra loja nunca aparece sob o nome desta. Só a leitura mais nova muda o estado, e a falha de passagem guarda o que
/// já foi lido.
class Leitura<T extends Object> extends ChangeNotifier {
  final Future<Json> Function(String chave) pedir;
  final T Function(Json) montar;

  /// A cópia guardada no celular, para quando o app abre sem internet.
  final Future<Json?> Function(String chave)? guardada;
  final Future<void> Function(String chave, Json json)? guardar;
  Leitura({required this.pedir, required this.montar, this.guardada, this.guardar});

  final _lidos = <String, T>{};
  String? chave;
  Recusa? erro;
  bool lendo = false;
  int _vez = 0;
  bool _fim = false;

  T? get dado => _lidos[chave];

  /// Lê [nova] (ou a mesma de antes, de novo).
  Future<void> ler([String? nova]) async {
    if (nova != null && nova != chave) {
      chave = nova;
      erro = null;
    }
    final c = chave;
    if (c == null) return;
    final vez = ++_vez;
    lendo = true;
    _avisar();
    try {
      final j = await pedir(c);
      if (vez != _vez || _fim) return;
      _lidos[c] = montar(j);
      erro = null;
      lendo = false;
      _avisar();
      await guardar?.call(c, j);
    } on Recusa catch (e) {
      await _falhou(vez, c, e);
    } on Object {
      // A resposta não tem a forma combinada: é erro de leitura, nunca uma tela pela metade.
      await _falhou(vez, c, const Recusa(502, kNaoDeu));
    }
  }

  Future<void> _falhou(int vez, String c, Recusa e) async {
    if (vez != _vez || _fim) return;
    // Perdeu o acesso: o que estava na tela sai.
    if (e.status == 403 || e.status == 404) _lidos.remove(c);
    if (e.semInternet && _lidos[c] == null) {
      final j = await guardada?.call(c);
      if (vez != _vez || _fim) return;
      if (j != null) {
        try {
          _lidos[c] = montar(j);
        } on Object {
          // Guardado por outra versão do app: segue sem ele.
        }
      }
    }
    erro = e;
    lendo = false;
    _avisar();
  }

  /// Troca o que está na tela sem uma leitura inteira (uma área lida de novo). Não vale se a chave mudou no meio.
  void trocar(String c, T Function(T) mudar) {
    final d = _lidos[c];
    if (d == null) return;
    _lidos[c] = mudar(d);
    _avisar();
  }

  /// O que foi lido com outros filtros não vale mais (a pessoa acabou de responder algo): será lido de novo quando ela voltar a eles.
  void soEsta() => _lidos.removeWhere((c, _) => c != chave);

  void _avisar() {
    if (!_fim) notifyListeners();
  }

  @override
  void dispose() {
    _fim = true;
    super.dispose();
  }
}
