import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

/// Erro devolvido pela API, com o status HTTP — a fila offline precisa separar a RECUSA
/// (4xx: não adianta reenviar, o entregador tem de saber) da falha passageira (5xx, 408, 429).
class ApiErro implements Exception {
  final int status;
  final String mensagem;
  const ApiErro(this.status, this.mensagem);

  /// Recusa definitiva do pedido (código errado, pedido fora de rota…).
  bool get recusa => status >= 400 && status < 500 && status != 401 && status != 408 && status != 429;

  /// A sessão venceu (o login do Regem vale 12 h): não é recusa do pedido — o app volta à tela de entrar e a entrega
  /// guardada sem sinal fica na fila até o novo login (revisão de 17/11/2026).
  bool get sessao => status == 401;

  @override
  String toString() => mensagem;
}

/// Cliente da API do Regem. O app reusa o login de colaborador (JWT) e manda
/// `Authorization: Bearer <access_token>` — o guard do backend prioriza o Bearer.
class Api {
  // Produção. (Para testar contra o dev local, troque pela URL da sua máquina.)
  static const String base = 'https://api.dmsregem.com/api/v1';

  /// Prazo de cada chamada (revisão de 17/11/2026): no 4G ruim, sem ele a tela ficava girando por minutos.
  static const Duration _prazo = Duration(seconds: 20);

  /// O login do Regem vale 12 h. Vencido (401 numa chamada com a sessão), o app volta à tela de entrar — antes ficava
  /// "logado" com tudo falhando em "Usuário ou senha inválidos", e a fila de entregas sem sinal as dava por recusadas.
  static final ValueNotifier<bool> sessaoVencida = ValueNotifier(false);
  static const String msgSessaoVencida = 'Sua sessão venceu. Entre de novo com seu usuário e senha.';

  static String? _token;

  static Future<void> carregarToken() async {
    final p = await SharedPreferences.getInstance();
    _token = p.getString('token');
  }

  static bool get logado => _token != null;

  static Future<void> _salvarToken(String t) async {
    _token = t;
    final p = await SharedPreferences.getInstance();
    await p.setString('token', t);
  }

  static Future<void> sair() async {
    _token = null;
    final p = await SharedPreferences.getInstance();
    await p.remove('token');
  }

  static Map<String, String> get _headers => {
        'Content-Type': 'application/json',
        if (_token != null) 'Authorization': 'Bearer $_token',
      };

  /// Login por identificador (usuário/apelido) + senha. Guarda o access_token.
  static Future<Map<String, dynamic>> login(String identificador, String senha) async {
    final r = await http.post(
      Uri.parse('$base/auth/login'),
      headers: const {'Content-Type': 'application/json'},
      body: jsonEncode({'identificador': identificador, 'senha': senha}),
    ).timeout(_prazo);
    if (r.statusCode >= 200 && r.statusCode < 300) {
      final j = jsonDecode(r.body) as Map<String, dynamic>;
      final token = j['access_token'] as String?;
      if (token == null) throw Exception('Login sem token.');
      await _salvarToken(token);
      sessaoVencida.value = false;
      return j;
    }
    throw Exception(_erro(r, login: true));
  }

  /// Perfil do entregador (nome, função, ehEntregador, permissões).
  static Future<Map<String, dynamic>> perfil() async {
    final r = await http.get(Uri.parse('$base/entregador/perfil'), headers: _headers).timeout(_prazo);
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return jsonDecode(r.body) as Map<String, dynamic>;
    }
    throw Exception(_erro(r));
  }

  /// Registra o token de push (FCM) do aparelho. Best-effort.
  static Future<void> registrarDispositivo(String fcmToken) async {
    try {
      await http.post(
        Uri.parse('$base/entregador/dispositivo'),
        headers: _headers,
        // O push ainda não existe (no iPhone, a fase 2 — IOS-5); quando existir, o servidor separa o aparelho por aqui.
        body: jsonEncode(
            {'fcmToken': fcmToken, 'plataforma': defaultTargetPlatform == TargetPlatform.iOS ? 'ios' : 'android'}),
      ).timeout(_prazo);
    } catch (_) {
      // silencioso
    }
  }

  /// E1 — assume o pedido pelo código do cupom (URL do QR ou token).
  static Future<Map<String, dynamic>> scan(String codigo) async {
    final r = await http.post(Uri.parse('$base/entregador/scan'),
        headers: _headers, body: jsonEncode({'codigo': codigo})).timeout(_prazo);
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return jsonDecode(r.body) as Map<String, dynamic>;
    }
    throw Exception(_erro(r));
  }

  /// E1 — meus pedidos em rota.
  static Future<List<dynamic>> pedidos() async {
    final r = await http.get(Uri.parse('$base/entregador/pedidos'), headers: _headers).timeout(_prazo);
    if (r.statusCode >= 200 && r.statusCode < 300) {
      final j = jsonDecode(r.body);
      return j is List ? j : <dynamic>[];
    }
    throw Exception(_erro(r));
  }

  /// E1 — finaliza a entrega (código opcional p/ marketplace de entrega própria).
  /// Resposta `{valid:false, msg}` = código recusado (200, mas NÃO é entrega feita).
  /// Erro da API vem como [ApiErro] (com o status); falta de rede, como exceção do http.
  /// `local` = a posição do toque ({lat, lng, precisao}): no pedido sem código, o servidor confere se o
  /// entregador está perto do endereço (a loja desligou o código — mig 348).
  static Future<Map<String, dynamic>> finalizar(String id, {String? codigo, Map<String, dynamic>? local}) async {
    final r = await http
        .post(
          Uri.parse('$base/entregador/pedido/$id/finalizar'),
          headers: _headers,
          body: jsonEncode({if (codigo != null) 'codigo': codigo, if (local != null) 'local': local}),
        )
        .timeout(const Duration(seconds: 25));
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return jsonDecode(r.body) as Map<String, dynamic>;
    }
    throw ApiErro(r.statusCode, _erro(r));
  }

  /// E4 — avisa o cliente que o entregador está chegando (WhatsApp via n8n).
  static Future<Map<String, dynamic>> chegando(String id) async {
    final r = await http.post(
      Uri.parse('$base/entregador/pedido/$id/chegando'),
      headers: _headers,
    ).timeout(_prazo);
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return jsonDecode(r.body) as Map<String, dynamic>;
    }
    throw Exception(_erro(r));
  }

  /// Bloco 3 — não consigo falar com o cliente: a loja avisa o cliente pelo WhatsApp, com o link de onde estou (meu
  /// nome e telefone só se eu liguei "compartilhar meu contato").
  static Future<Map<String, dynamic>> semContato(String id) async {
    final r = await http.post(
      Uri.parse('$base/entregador/pedido/$id/sem-contato'),
      headers: _headers,
    ).timeout(_prazo);
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return jsonDecode(r.body) as Map<String, dynamic>;
    }
    throw Exception(_erro(r));
  }

  /// 09/11/2026 — "compartilhar minha posição": o cliente recebe pelo WhatsApp da loja onde estou (cardápio digital; 99
  /// quando a loja liga). `local` = a posição do toque ({lat, lng, precisao}); sem ela, o servidor usa a última do GPS.
  static Future<Map<String, dynamic>> compartilharPosicao(String id, Map<String, dynamic>? local) async {
    final r = await http
        .post(
          Uri.parse('$base/entregador/pedido/$id/minha-posicao'),
          headers: _headers,
          body: jsonEncode({if (local != null) 'local': local}),
        )
        .timeout(const Duration(seconds: 25));
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return jsonDecode(r.body) as Map<String, dynamic>;
    }
    throw ApiErro(r.statusCode, _erro(r));
  }

  /// 09/11/2026 — a conversa do chat do iFood/99 deste pedido (pela ponte da loja):
  /// `{ canal, ponte: {ligada, responde}, mensagens: [{id, de: cliente|voce|loja, texto, estado, em}] }`.
  static Future<Map<String, dynamic>> chat(String id) async {
    final r = await http
        .get(Uri.parse('$base/entregador/pedido/$id/chat'), headers: _headers)
        .timeout(const Duration(seconds: 15));
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return jsonDecode(r.body) as Map<String, dynamic>;
    }
    throw ApiErro(r.statusCode, _erro(r));
  }

  /// 09/11/2026 — escreve ao cliente pelo chat do iFood/99. `idCliente` = o id que o app gerou para a mensagem: reenviar
  /// depois de uma falha de rede não manda duas. Resposta: `{ ok, id, estado, saiAgora }`.
  static Future<Map<String, dynamic>> enviarNoChat(String id, String texto, String idCliente) async {
    final r = await http
        .post(
          Uri.parse('$base/entregador/pedido/$id/chat'),
          headers: _headers,
          body: jsonEncode({'texto': texto, 'idCliente': idCliente}),
        )
        .timeout(const Duration(seconds: 20));
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return jsonDecode(r.body) as Map<String, dynamic>;
    }
    throw ApiErro(r.statusCode, _erro(r));
  }

  /// Onda 0 (01/11/2026) — o que o cliente respondeu ao "não consigo falar": `{ respostaDoCliente: {texto, em} | null }`.
  static Future<Map<String, dynamic>> respostaDoCliente(String id) async {
    final r = await http
        .get(Uri.parse('$base/entregador/pedido/$id/resposta-do-cliente'), headers: _headers)
        .timeout(const Duration(seconds: 15));
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return jsonDecode(r.body) as Map<String, dynamic>;
    }
    throw ApiErro(r.statusCode, _erro(r));
  }

  /// E3 — rota OSRM (traçado + ETA) da minha posição até o destino do pedido, p/ o mapa
  /// in-app. Manda lat/lng se houver (senão o backend usa a última localização registrada).
  /// Retorna { destino:{lat,lng}, from:{lat,lng}|null, rota:{geometry,duracaoMin,distanciaM}|null,
  /// endereco, cliente }.
  static Future<Map<String, dynamic>> rota(String id, {double? lat, double? lng}) async {
    final r = await http.post(
      Uri.parse('$base/entregador/pedido/$id/rota'),
      headers: _headers,
      body: jsonEncode({if (lat != null) 'lat': lat, if (lng != null) 'lng': lng}),
    ).timeout(_prazo);
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return jsonDecode(r.body) as Map<String, dynamic>;
    }
    throw Exception(_erro(r));
  }

  /// E2 — manda a localização atual (durante a entrega ativa). Best-effort.
  static Future<void> enviarLocalizacao(double lat, double lng, {double? precisao}) async {
    try {
      await http.post(
        Uri.parse('$base/entregador/localizacao'),
        headers: _headers,
        body: jsonEncode({'lat': lat, 'lng': lng, if (precisao != null) 'precisao': precisao}),
      ).timeout(_prazo);
    } catch (_) {
      // silencioso
    }
  }

  /// E5 — meus ganhos do período (entregas + valores em centavos, pelo modelo da loja).
  static Future<Map<String, dynamic>> ganhos() async {
    final r = await http.get(Uri.parse('$base/entregador/ganhos'), headers: _headers).timeout(_prazo);
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return jsonDecode(r.body) as Map<String, dynamic>;
    }
    throw Exception(_erro(r));
  }

  /// AE-12 (08/12/2026) — "A acertar com a loja": as minhas comandas em aberto e a soma por forma com o troco, o mesmo número
  /// da gaveta do acerto na loja: `{ comandas: [{pedidoId, numero, displayId, canal, status, lojaId, apresentar, aConferir,
  /// partes: [{grupo, rotulo, valor, troco, trocoPara, apresentar}]}], soma: {formas: [{grupo, rotulo, comandas, vendas, troco,
  /// apresentar, bandeiras}], total: {comandas, vendas, troco, apresentar}}, lojas: [{id, nome, comandas, apresentar}],
  /// ultimoAcerto: {em, comandas, apresentar} | null, incompleto }`. O entregador é o do token: a rota não recebe id nenhum.
  static Future<Map<String, dynamic>> acerto() async {
    final r = await http.get(Uri.parse('$base/entregador/acerto'), headers: _headers).timeout(_prazo);
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return jsonDecode(r.body) as Map<String, dynamic>;
    }
    throw ApiErro(r.statusCode, _erro(r));
  }

  /// 10/11/2026 — "Minhas entregas": as entregas que compõem "Meus ganhos" (o mesmo período):
  /// `{ periodicidade, periodo: {inicio, fim}, entregas: [{id, numero, displayId, canal, cliente, bairro, status,
  /// entregueEm, saiuEm, taxaCentavos, logoDaLoja}] }`.
  static Future<Map<String, dynamic>> entregas() async {
    final r = await http.get(Uri.parse('$base/entregador/entregas'), headers: _headers).timeout(const Duration(seconds: 20));
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return jsonDecode(r.body) as Map<String, dynamic>;
    }
    throw ApiErro(r.statusCode, _erro(r));
  }

  /// 10/11/2026 (mig 391) — os avisos do atendimento abertos para mim: `[{id, origem, motivo, rotulo, texto, enviadoPor,
  /// em, vistoEm, depoisDaEntrega, pedido: {...o mesmo pedido da lista}}]`.
  static Future<List<dynamic>> avisos() async {
    final r = await http.get(Uri.parse('$base/entregador/avisos'), headers: _headers).timeout(const Duration(seconds: 15));
    if (r.statusCode >= 200 && r.statusCode < 300) {
      final j = jsonDecode(r.body);
      return j is List ? j : <dynamic>[];
    }
    throw ApiErro(r.statusCode, _erro(r));
  }

  /// Abri o aviso (o atendimento vê "visto"). Best-effort.
  static Future<void> avisoVisto(String id) async {
    try {
      await http.post(Uri.parse('$base/entregador/avisos/$id/visto'), headers: _headers).timeout(const Duration(seconds: 15));
    } catch (_) {
      // silencioso
    }
  }

  /// A minha resposta ao aviso: 'a_caminho' | 'cheguei' | 'imprevisto' (saem ao cliente pelo canal do pedido) ou
  /// 'ligou' | 'mensagem' | 'ok' (só registram). Resposta: `{ ok, saiu, por: 'chat'|'whatsapp_loja'|null, motivo?, texto }`.
  static Future<Map<String, dynamic>> responderAviso(String id, String acao) async {
    final r = await http
        .post(Uri.parse('$base/entregador/avisos/$id/responder'), headers: _headers, body: jsonEncode({'acao': acao}))
        .timeout(const Duration(seconds: 25));
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return jsonDecode(r.body) as Map<String, dynamic>;
    }
    throw ApiErro(r.statusCode, _erro(r));
  }

  /// Fase 4 — minha preferência (compartilhar contato no aviso ao cliente).
  static Future<bool> preferencia() async {
    final r = await http.get(Uri.parse('$base/entregador/preferencia'), headers: _headers).timeout(_prazo);
    if (r.statusCode >= 200 && r.statusCode < 300) {
      final j = jsonDecode(r.body) as Map<String, dynamic>;
      return j['compartilhaContato'] == true;
    }
    throw Exception(_erro(r));
  }

  static Future<bool> salvarPreferencia(bool compartilhaContato) async {
    final r = await http.post(
      Uri.parse('$base/entregador/preferencia'),
      headers: _headers,
      body: jsonEncode({'compartilhaContato': compartilhaContato}),
    ).timeout(_prazo);
    if (r.statusCode >= 200 && r.statusCode < 300) {
      final j = jsonDecode(r.body) as Map<String, dynamic>;
      return j['compartilhaContato'] == true;
    }
    throw Exception(_erro(r));
  }

  /// M3 — minha saída (roteiro) ativa: { saida, paradas: [...] }.
  static Future<Map<String, dynamic>> saida() async {
    final r = await http.get(Uri.parse('$base/entregador/saida'), headers: _headers).timeout(_prazo);
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return jsonDecode(r.body) as Map<String, dynamic>;
    }
    throw Exception(_erro(r));
  }

  /// M3 — pega a próxima saída (forma o roteiro com os pedidos prontos e atrela a mim).
  static Future<Map<String, dynamic>> proximaSaida() async {
    final r = await http.post(Uri.parse('$base/entregador/saida/proxima'), headers: _headers).timeout(_prazo);
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return jsonDecode(r.body) as Map<String, dynamic>;
    }
    throw Exception(_erro(r));
  }

  // ===== Fila de entregadores (Frente 2) — máquina de estados do botão =====
  /// Estado do meu botão: { botao: entrar_fila|na_fila|procurar|iniciar|em_entrega,
  /// posicao, reservados, maxPedidos, temSaida }.
  static Future<Map<String, dynamic>> estadoFila() async {
    final r = await http.get(Uri.parse('$base/entregador/fila/estado'), headers: _headers).timeout(_prazo);
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return jsonDecode(r.body) as Map<String, dynamic>;
    }
    throw Exception(_erro(r));
  }

  /// Entra na fila da loja (geofence: precisa estar na loja). Manda a minha posição atual.
  static Future<Map<String, dynamic>> filaEntrar(double lat, double lng) async {
    final r = await http.post(Uri.parse('$base/entregador/fila/entrar'),
        headers: _headers, body: jsonEncode({'lat': lat, 'lng': lng})).timeout(_prazo);
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return jsonDecode(r.body) as Map<String, dynamic>;
    }
    throw Exception(_erro(r));
  }

  /// Sai da fila (solta o carrinho reservado).
  static Future<void> filaSair() async {
    final r = await http.post(Uri.parse('$base/entregador/fila/sair'), headers: _headers).timeout(_prazo);
    if (r.statusCode < 200 || r.statusCode >= 300) throw Exception(_erro(r));
  }

  /// "Procurar pedido": reserva o lote de prontos livres (até o lote/entregador). Só o 1º da fila.
  static Future<Map<String, dynamic>> procurarPedidos() async {
    final r = await http.post(Uri.parse('$base/entregador/procurar'), headers: _headers).timeout(_prazo);
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return jsonDecode(r.body) as Map<String, dynamic>;
    }
    throw Exception(_erro(r));
  }

  /// "Iniciar entrega(s)": despacha o lote reservado + roteiriza + avisa o 1º cliente.
  static Future<Map<String, dynamic>> iniciarEntregas() async {
    final r = await http.post(Uri.parse('$base/entregador/iniciar'), headers: _headers).timeout(_prazo);
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return jsonDecode(r.body) as Map<String, dynamic>;
    }
    throw Exception(_erro(r));
  }

  // ===== O MEI prestador (frente 5 da contratação): disponível, o pedido oferecido e quem vai no lugar dele =====
  /// A tela do MEI: `{ prestador, disponivel, loja, substituto: {id, nome} | null, ofertas: [{id, pedidoId, numero, retirar,
  /// enderecos, bairro, situacao: aberta|aceita|recusada|vencida|cancelada, venceEm, faltamSegundos, respondidaEm, substituto,
  /// motivo}] }`. Os outros entregadores recebem `prestador: false`.
  static Future<Map<String, dynamic>> ofertas() async {
    final r = await http.get(Uri.parse('$base/entregador/ofertas'), headers: _headers).timeout(_prazo);
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return jsonDecode(r.body) as Map<String, dynamic>;
    }
    throw ApiErro(r.statusCode, _erro(r));
  }

  /// Liga ou desliga "Disponível para pedidos", de onde estiver: não manda a posição. Devolve como ficou.
  static Future<bool> ficarDisponivel(bool disponivel) async {
    final r = await http
        .post(Uri.parse('$base/entregador/disponivel'), headers: _headers, body: jsonEncode({'disponivel': disponivel}))
        .timeout(_prazo);
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return (jsonDecode(r.body) as Map<String, dynamic>)['disponivel'] == true;
    }
    throw ApiErro(r.statusCode, _erro(r));
  }

  /// "Aceitar" e "Recusar" o pedido oferecido. Reenviar a mesma resposta devolve o que já foi gravado. Devolve a oferta como ficou
  /// (o aceite que a loja não pôde cumprir volta `cancelada`, com o motivo).
  static Future<Map<String, dynamic>> responderOferta(String id, {required bool aceita, String? substitutoId}) async {
    final r = await http
        .post(
          Uri.parse('$base/entregador/ofertas/$id/responder'),
          headers: _headers,
          body: jsonEncode({'aceita': aceita, if (substitutoId != null) 'substitutoId': substitutoId}),
        )
        .timeout(const Duration(seconds: 25));
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return Map<String, dynamic>.from((jsonDecode(r.body) as Map)['oferta'] as Map);
    }
    throw ApiErro(r.statusCode, _erro(r));
  }

  /// Quem vai no meu lugar: só o nome (os documentos a loja confere). Devolve `{id, nome}`.
  static Future<Map<String, dynamic>> indicarSubstituto(String nome) async {
    final r = await http
        .put(Uri.parse('$base/entregador/substituto'), headers: _headers, body: jsonEncode({'nome': nome}))
        .timeout(_prazo);
    if (r.statusCode >= 200 && r.statusCode < 300) {
      return Map<String, dynamic>.from((jsonDecode(r.body) as Map)['substituto'] as Map);
    }
    throw ApiErro(r.statusCode, _erro(r));
  }

  static Future<void> tirarSubstituto() async {
    final r = await http.delete(Uri.parse('$base/entregador/substituto'), headers: _headers).timeout(_prazo);
    if (r.statusCode < 200 || r.statusCode >= 300) throw ApiErro(r.statusCode, _erro(r));
  }

  static String _erro(http.Response r, {bool login = false}) {
    if (r.statusCode == 401 && !login) {
      if (_token != null) sessaoVencida.value = true;
      return msgSessaoVencida;
    }
    try {
      final j = jsonDecode(r.body);
      if (j is Map && j['message'] != null) return j['message'].toString();
    } catch (_) {}
    if (r.statusCode == 401) return 'Usuário ou senha inválidos.';
    return 'Erro ${r.statusCode}';
  }
}
