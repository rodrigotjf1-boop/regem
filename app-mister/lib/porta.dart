import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

import 'chave.dart';
import 'cofre.dart';
import 'escrita.dart';
import 'modelo.dart';
import 'versao.dart';

/// A recusa do Regem: a frase já vem pronta para a pessoa, e o código diz o que o app faz com ela. `status` 0 = não chegou ao Regem.
class Recusa implements Exception {
  final int status;
  final String frase;
  final String? codigo;
  final int? restam;
  const Recusa(this.status, this.frase, {this.codigo, this.restam});
  bool get semInternet => status == 0;

  /// O Regem respondeu, e a resposta é definitiva para este pedido: repetir não muda nada.
  bool get definitiva => status >= 400 && status < 500 && status != 408 && status != 429;
  @override
  String toString() => frase;
}

const kSemInternet = 'Sem internet. Confira a conexão e tente de novo.';
const kDemorou = 'Demorou demais para responder. Tente de novo.';
const kNaoDeu = 'Não consegui agora. Tente de novo daqui a pouco.';

/// Os códigos que tiram a pessoa de dentro do app.
const kFimDaEntrada = {'APARELHO_DESLIGADO', 'PRECISA_DO_CODIGO', 'SEM_APP', 'SEM_ACESSO', 'ASSINATURA', 'FALTA_O_ACEITE'};

/// A CONVERSA DO APP COM O REGEM. A entrada vale 30 minutos e se renova sozinha com a chave do celular; o 401 renova uma vez e repete.
class Porta {
  static const base = String.fromEnvironment('API_URL', defaultValue: 'https://api.dmsregem.com/api/v1');

  final http.Client cliente;
  final ChaveDoAparelho chave;
  final Cofre cofre;
  final Duration espera;
  Porta({required this.cliente, required this.chave, required this.cofre, this.espera = const Duration(seconds: 20)});

  /// A empresa em uso (o registro deste celular nela).
  String? aparelhoId;
  String? _entrada;
  DateTime? _venceEm;
  Future<void>? _renovando;

  /// A entrada acabou e não se renova: quem cuida da tela decide para onde a pessoa vai.
  void Function(Recusa)? aoPerderAEntrada;

  /// A internet caiu ou voltou, pelo resultado de cada pedido.
  void Function(bool temInternet)? aoSaberDaInternet;

  /// Passa a falar pela empresa [id], com a entrada que ela já tinha guardada.
  Future<void> usar(String id) async {
    final guardada = await cofre.sessaoDe(id);
    aparelhoId = id;
    _entrada = guardada?.token;
    _venceEm = guardada?.venceEm;
    _renovando = null;
  }

  void largar() {
    aparelhoId = null;
    _entrada = null;
    _venceEm = null;
    _renovando = null;
  }

  // ---------------------------------------------------------------- sem entrada

  Future<PedidoDoCodigo> pedirCodigo(String telefone) async =>
      PedidoDoCodigo.de(await _json('POST', '/publico/mister/app/entrar', corpo: {'telefone': telefone}), telefone);

  Future<List<EmpresaNoCelular>> conferirCodigo({required String pedido, required String codigo, required String publica, required String nomeDoCelular}) async {
    final r = await _json('POST', '/publico/mister/app/codigo', corpo: {
      'pedido': pedido,
      'codigo': codigo,
      'chavePublica': publica,
      'aparelho': {'nome': nomeDoCelular, 'sistema': 'android', 'versao': kVersao},
    });
    return [for (final e in (r['empresas'] as List? ?? const [])) EmpresaNoCelular.de(e as Json)];
  }

  /// Pede uma entrada nova com a chave deste celular. Vários pedidos ao mesmo tempo esperam a mesma renovação.
  Future<void> _renovar(String id) => _renovando ??= _pedirEntrada(id).whenComplete(() => _renovando = null);

  Future<void> _pedirEntrada(String id) async {
    for (var vez = 1; ; vez++) {
      final d = await _json('POST', '/publico/mister/app/desafio', corpo: {'aparelhoId': id});
      final desafio = d['desafio'] as String;
      final String assinatura;
      try {
        assinatura = await chave.assinar('regem-mister-app:$id:$desafio');
      } on Exception {
        // A chave não está mais no celular (a tela de bloqueio foi tirada, o aparelho foi restaurado): só com o código.
        throw const Recusa(401, 'Por segurança, entre de novo com o código.', codigo: 'ASSINATURA');
      }
      try {
        final s = await _json('POST', '/publico/mister/app/sessao', corpo: {'aparelhoId': id, 'desafio': desafio, 'assinatura': assinatura});
        final token = s['token'] as String;
        final vence = agora().add(Duration(seconds: (s['valeSegundos'] as num?)?.toInt() ?? 1800));
        if (aparelhoId == id) {
          _entrada = token;
          _venceEm = vence;
        }
        await cofre.guardarSessao(id, token, vence);
        return;
      } on Recusa catch (e) {
        if (e.codigo == 'ASSINATURA' && vez == 1) continue;
        rethrow;
      }
    }
  }

  // ---------------------------------------------------------------- com entrada

  Future<Json> ler(String rota) async => _comEntrada((h) => _json('GET', '/mister/app$rota', cabecalho: h));
  Future<Json> mandar(String rota, [Json corpo = const {}]) => _comEntrada((h) => _json('POST', '/mister/app$rota', corpo: corpo, cabecalho: h));
  Future<Json> mudar(String rota, Json corpo) => _comEntrada((h) => _json('PATCH', '/mister/app$rota', corpo: corpo, cabecalho: h));
  Future<Uint8List> baixar(String rota) => _comEntrada((h) async => (await _pedir('GET', '/mister/app$rota', cabecalho: h)).bodyBytes);

  /// Uma imagem aberta ao público: vai sem a entrada da pessoa.
  Future<Uint8List> baixarDeFora(Uri url) async {
    final http.Response r;
    try {
      r = await cliente.get(url).timeout(espera);
    } on TimeoutException {
      throw const Recusa(0, kDemorou);
    } on Exception {
      throw const Recusa(0, kSemInternet);
    }
    if (r.statusCode != 200) throw Recusa(r.statusCode, kNaoDeu);
    return r.bodyBytes;
  }

  Future<T> _comEntrada<T>(Future<T> Function(Map<String, String> cabecalho) pedir) async {
    final id = aparelhoId;
    if (id == null) throw const Recusa(401, 'Entre de novo com o código.', codigo: 'PRECISA_DO_CODIGO');
    try {
      final vence = _venceEm;
      // Renova um pouco antes de vencer: o pedido não gasta uma ida à toa.
      if (_entrada == null || vence == null || agora().isAfter(vence.subtract(const Duration(seconds: 30)))) await _renovar(id);
      final usada = _conferir(id);
      try {
        return await pedir({'authorization': 'Bearer $usada'});
      } on Recusa catch (e) {
        if (e.status != 401) rethrow;
        // Outro pedido pode ter renovado enquanto este ia e voltava: aí basta repetir.
        if (_entrada == usada) await _renovar(id);
        return await pedir({'authorization': 'Bearer ${_conferir(id)}'});
      }
    } on Recusa catch (e) {
      if (aparelhoId == id && (kFimDaEntrada.contains(e.codigo) || e.status == 401)) aoPerderAEntrada?.call(e);
      rethrow;
    }
  }

  /// O pedido de uma empresa nunca sai com a entrada de outra (a pessoa trocou de empresa no meio).
  String _conferir(String id) {
    final t = _entrada;
    if (aparelhoId != id || t == null) throw const Recusa(499, 'Você trocou de empresa.', codigo: 'TROCOU');
    return t;
  }

  // ---------------------------------------------------------------- a ida e a volta

  Future<Json> _json(String metodo, String rota, {Json? corpo, Map<String, String>? cabecalho}) async {
    final r = await _pedir(metodo, rota, corpo: corpo, cabecalho: cabecalho);
    try {
      final v = jsonDecode(utf8.decode(r.bodyBytes));
      if (v is Json) return v;
    } on FormatException {
      // Uma página no lugar da resposta (a rede de um hotel, a manutenção): não é resposta do Regem.
    }
    throw const Recusa(502, kNaoDeu);
  }

  Future<http.Response> _pedir(String metodo, String rota, {Json? corpo, Map<String, String>? cabecalho}) async {
    final pedido = http.Request(metodo, Uri.parse('$base$rota'))
      ..headers.addAll({'x-app-mister': kVersao, 'accept': 'application/json', ...?cabecalho});
    if (corpo != null) {
      pedido.headers['content-type'] = 'application/json; charset=utf-8';
      pedido.body = jsonEncode(corpo);
    }
    final http.Response r;
    try {
      r = await http.Response.fromStream(await cliente.send(pedido).timeout(espera)).timeout(espera);
    } on TimeoutException {
      aoSaberDaInternet?.call(false);
      throw const Recusa(0, kDemorou);
    } on SocketException {
      aoSaberDaInternet?.call(false);
      throw const Recusa(0, kSemInternet);
    } on http.ClientException {
      aoSaberDaInternet?.call(false);
      throw const Recusa(0, kSemInternet);
    } on HandshakeException {
      aoSaberDaInternet?.call(false);
      throw const Recusa(0, kSemInternet);
    }
    aoSaberDaInternet?.call(true);
    if (r.statusCode >= 200 && r.statusCode < 300) return r;
    throw _recusa(r);
  }

  static Recusa _recusa(http.Response r) {
    Json? j;
    try {
      final v = jsonDecode(utf8.decode(r.bodyBytes));
      if (v is Json) j = v;
    } on FormatException {
      j = null;
    }
    final codigo = j?['code'] is String ? j!['code'] as String : null;
    final m = j?['message'];
    final frase = m is String ? m : (m is List && m.isNotEmpty ? '${m.first}' : null);
    // A frase de uma falha nossa é de sistema: a pessoa lê a do app. A do 429 sem código também (é a do limite geral de pedidos).
    if (r.statusCode >= 500 || frase == null) return Recusa(r.statusCode, kNaoDeu, codigo: codigo);
    if (r.statusCode == 429 && codigo == null && frase.contains('Too Many')) {
      return const Recusa(429, 'Muitos pedidos seguidos. Espere um minuto e tente de novo.');
    }
    return Recusa(r.statusCode, frase, codigo: codigo, restam: j?['restam'] is num ? (j!['restam'] as num).toInt() : null);
  }
}
