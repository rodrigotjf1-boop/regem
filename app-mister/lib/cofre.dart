import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'escrita.dart';
import 'modelo.dart';

/// O QUE FICA GUARDADO NO CELULAR, cifrado pelo Android (flutter_secure_storage): as empresas do número, a entrada de cada uma, a digital
/// ligada, a loja em uso e a última leitura de cada tela — é ela que aparece, com a hora, quando falta internet.
class Cofre {
  static const _s = FlutterSecureStorage();

  /// A leitura guardada vale um dia: depois disso, sem internet, o app diz que não conseguiu ler.
  static const validadeDoLido = Duration(hours: 24);

  List<EmpresaNoCelular> empresas = const [];
  String? atual;
  bool digital = false;
  bool digitalOferecida = false;
  String tema = 'celular';
  String letra = 'normal';

  Future<void> abrir() async {
    final tudo = await _s.readAll();
    empresas = [for (final e in _lista(tudo['empresas'])) EmpresaNoCelular.de(e)];
    atual = tudo['atual'];
    digital = tudo['digital'] == 'sim';
    digitalOferecida = tudo['digitalOferecida'] == 'sim';
    tema = tudo['tema'] ?? 'celular';
    letra = tudo['letra'] ?? 'normal';
  }

  static List<Map<String, dynamic>> _lista(String? texto) {
    if (texto == null) return const [];
    try {
      return (jsonDecode(texto) as List).cast<Map<String, dynamic>>();
    } on Object {
      return const []; // gravado por uma versão antiga: pede o código de novo
    }
  }

  Future<void> guardarEmpresas(List<EmpresaNoCelular> novas) async {
    empresas = novas;
    await _s.write(key: 'empresas', value: jsonEncode([for (final e in novas) e.paraGuardar()]));
  }

  Future<void> guardarAtual(String aparelhoId) async {
    atual = aparelhoId;
    await _s.write(key: 'atual', value: aparelhoId);
  }

  Future<void> guardarDigital(bool ligada) async {
    digital = ligada;
    digitalOferecida = true;
    await _s.write(key: 'digital', value: ligada ? 'sim' : 'nao');
    await _s.write(key: 'digitalOferecida', value: 'sim');
  }

  Future<void> guardarAparencia(String novoTema, String novaLetra) async {
    if (novoTema == tema && novaLetra == letra) return;
    tema = novoTema;
    letra = novaLetra;
    await _s.write(key: 'tema', value: novoTema);
    await _s.write(key: 'letra', value: novaLetra);
  }

  Future<String?> lojaDe(String aparelhoId) => _s.read(key: 'loja:$aparelhoId');
  Future<void> guardarLoja(String aparelhoId, String loja) => _s.write(key: 'loja:$aparelhoId', value: loja);

  Future<({String token, DateTime venceEm})?> sessaoDe(String aparelhoId) async {
    final t = await _s.read(key: 'sessao:$aparelhoId');
    if (t == null) return null;
    try {
      final m = jsonDecode(t) as Map<String, dynamic>;
      return (token: m['token'] as String, venceEm: DateTime.parse(m['venceEm'] as String));
    } on Object {
      return null;
    }
  }

  Future<void> guardarSessao(String aparelhoId, String token, DateTime venceEm) =>
      _s.write(key: 'sessao:$aparelhoId', value: jsonEncode({'token': token, 'venceEm': venceEm.toUtc().toIso8601String()}));

  Future<void> apagarSessao(String aparelhoId) => _s.delete(key: 'sessao:$aparelhoId');

  /// Guarda a resposta de uma tela como ela veio, com a hora do celular.
  Future<void> guardarLido(String aparelhoId, String oQue, Object json) =>
      _s.write(key: 'lido:$aparelhoId:$oQue', value: jsonEncode({'em': agora().toUtc().toIso8601String(), 'json': json}));

  Future<Map<String, dynamic>?> lidoDe(String aparelhoId, String oQue) async {
    final t = await _s.read(key: 'lido:$aparelhoId:$oQue');
    if (t == null) return null;
    try {
      final m = jsonDecode(t) as Map<String, dynamic>;
      final idade = agora().toUtc().difference(DateTime.parse(m['em'] as String));
      return idade > validadeDoLido || idade.isNegative ? null : m['json'] as Map<String, dynamic>;
    } on Object {
      return null;
    }
  }

  /// Tira uma empresa do celular: a entrada, a loja e tudo o que foi lido dela.
  Future<void> esquecerEmpresa(String aparelhoId) async {
    for (final k in (await _s.readAll()).keys.where((k) => k.contains(':$aparelhoId')).toList()) {
      await _s.delete(key: k);
    }
    await guardarEmpresas([for (final e in empresas) if (e.aparelhoId != aparelhoId) e]);
    if (atual == aparelhoId) {
      atual = null;
      await _s.delete(key: 'atual');
    }
  }

  /// Apaga tudo, menos a aparência (tema e letra são deste celular, não da conta).
  Future<void> esquecerTudo() async {
    final t = tema, l = letra;
    await _s.deleteAll();
    empresas = const [];
    atual = null;
    digital = false;
    digitalOferecida = false;
    tema = 'celular';
    letra = 'normal';
    await guardarAparencia(t, l);
  }
}
