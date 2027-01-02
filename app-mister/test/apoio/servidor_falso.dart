// O REGEM DE MENTIRA: responde às rotas do contrato do app, guardando o que recebeu. Empresas, pessoas, lojas e valores são inventados.

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const centro = '11111111-1111-4111-8111-111111111111';
const norte = '22222222-2222-4222-8222-222222222222';
const pracaDaSe = '33333333-3333-4333-8333-333333333333';
const kCodigoCerto = '482917';
const kPinCerto = '258036';

/// Um PNG de verdade, de 1 ponto.
final pngDeUmPonto = base64Decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==');

typedef J = Map<String, dynamic>;

J cartao(String id, String titulo, {String situacao = 'espera', String? ate, bool obrigatorio = false, List<J>? botoes, String fonte = 'proposta', Map<String, Object?> mais = const {}}) => {
      'id': id,
      'fonte': fonte,
      'titulo': titulo,
      'situacao': situacao,
      'area': 'Contas a pagar',
      'loja': 'Loja Centro',
      'porque': 'O boleto de *R\$ 1.240,00* vence amanhã e ainda não foi lançado.',
      'ate': ate,
      'semResposta': 'A conta vence e o fornecedor cobra multa.',
      'nota': null,
      'obrigatorio': obrigatorio,
      'podeCiente': false,
      'podeAgoraNao': true,
      'podeCalar': true,
      'podeRefazer': false,
      'perguntaSeFezFalta': false,
      'desde': '2027-01-02T12:00:00.000Z',
      'botoes': botoes ??
          [
            {'id': 'mister:x:pin', 'titulo': 'Lançar a conta', 'nivel': 'pin'},
            {'id': 'mister:x:sim', 'titulo': 'Deixar para amanhã', 'nivel': 'toque'},
          ],
      'link': null,
      ...mais,
    };

class ServidorFalso {
  late final cliente = MockClient(_atender);

  /// "POST /mister/app/conversa", na ordem em que chegaram.
  final chegaram = <String>[];
  final corpos = <J>[];

  bool semRede = false;

  /// A resposta trocada de uma rota: "GET /mister/app/inicio?loja=…" (o começo basta).
  final trocas = <String, FutureOr<http.Response?> Function(http.Request)>{};

  // ---- a entrada
  List<J> empresas = [empresa('ap-1', 'Pizzaria Exemplo')];
  int _tentativas = 3;
  int _entradas = 0;
  final _validas = <String, String>{};

  /// A recusa da renovação: {status, code, message}.
  ({int status, String code, String message})? recusaDaEntrada;

  // ---- a pessoa
  String nome = 'Carla Presidente';
  String nivel = 'presidente';
  bool podeTodas = true, verValores = true, pinPendente = false;
  List<J> lojas = [
    {'id': centro, 'nome': 'Loja Centro'},
    {'id': norte, 'nome': 'Loja Norte'},
    {'id': pracaDaSe, 'nome': 'Loja Praça da Sé'},
  ];
  String? aceitouEm = '2026-12-20T12:00:00.000Z';
  J ajustes = {'lojaAoAbrir': centro, 'favoritas': <String>[], 'tema': 'celular', 'letra': 'normal'};
  List<J> aparelhos = [
    {'id': 'ap-1', 'nome': 'Samsung SM-A155M', 'sistema': 'android', 'desde': '2026-12-20T12:00:00.000Z', 'usadoEm': '2027-01-02T12:00:00.000Z', 'este': true},
    {'id': 'ap-9', 'nome': 'Motorola moto g84', 'sistema': 'android', 'desde': '2026-11-02T12:00:00.000Z', 'usadoEm': '2026-12-28T21:00:00.000Z', 'este': false},
  ];

  // ---- a loja
  DateTime lidoEm = DateTime.now();
  Map<String, int> centavos = {centro: 431000, norte: 250050, pracaDaSe: 98990};
  Map<String, int> pedidos = {centro: 43, norte: 25, pracaDaSe: 9};
  String situacaoDasVendas = 'ok';
  List<J> cartoes = [
    cartao('aviso:a1', 'O alvará da Loja Centro vence em 8 dias', ate: '2027-01-10', obrigatorio: true, fonte: 'aviso', botoes: [], mais: {'podeCiente': true, 'podeAgoraNao': false}),
    cartao('proposta:p1', 'Boleto da Distribuidora São Jorge', ate: '2027-01-03T02:00:00.000Z'),
    cartao('proposta:p2', 'Pedido de compra de queijo e embalagem'),
  ];
  bool whatsappLigado = true;
  List<J> areas = [
    {
      'area': 'Contas a pagar',
      'numero': '3 contas vencem esta semana',
      'situacao': 'pede',
      'proxima': {'texto': 'Boleto da Distribuidora São Jorge, 03/01'},
      'falta': null,
      'leu': ['Contas lançadas e boletos guardados'],
      'incompleta': false,
      'esperando': [
        {'id': 'proposta:p1', 'titulo': 'Boleto da Distribuidora São Jorge', 'ate': '2027-01-03'},
      ],
    },
    {'area': 'Vencimentos', 'numero': 'Nenhum papel vencido', 'situacao': 'ok', 'proxima': null, 'falta': null, 'leu': ['12 papéis guardados'], 'incompleta': false, 'esperando': <J>[]},
    {
      'area': 'Segurança dos alimentos',
      'numero': 'Nenhuma medida da cozinha foi anotada nesta loja',
      'situacao': 'sem',
      'proxima': null,
      'falta': {
        'texto': 'Nenhuma medida da cozinha foi anotada nesta loja',
        'completar': {'rotulo': 'Checklist & registros', 'href': '/registros'},
      },
      'leu': <String>[],
      'incompleta': false,
      'esperando': <J>[],
    },
    {'area': 'Estoque', 'numero': 'Não consegui ler agora', 'situacao': 'nao_li', 'proxima': null, 'falta': null, 'leu': <String>[], 'incompleta': true, 'esperando': <J>[]},
  ];

  // ---- o PIN
  /// O toque no cartão não faz: monta o pedido com este número, que espera o PIN.
  String? montaOPedido;
  String estadoDoPin = 'proposta';
  J pin = {'tipo': 'aprovacao', 'frase': 'O cachorro azul come pizza'};
  int restamDoPin = 5;
  String? resultadoDoPin;

  // ---- a conversa
  final mensagens = <J>[];
  final _chaves = <String>{};
  bool respondendo = false, disponivel = true;
  String? andamento;
  int _n = 0;

  static J empresa(String id, String nome, {String nivelNome = 'Presidente'}) => {
        'aparelhoId': id,
        'empresa': nome,
        'nivel': 'presidente',
        'nivelNome': nivelNome,
        'lojas': [
          {'id': centro, 'nome': 'Loja Centro'},
          {'id': norte, 'nome': 'Loja Norte'},
          {'id': pracaDaSe, 'nome': 'Loja Praça da Sé'},
        ],
      };

  /// O Mister respondeu.
  J diz(String texto, {Map<String, Object?> mais = const {}, bool daPessoa = false, bool peloWhatsapp = false}) {
    final m = <String, dynamic>{
      'id': 'm${++_n}',
      'de': daPessoa ? 'pessoa' : 'mister',
      'onde': peloWhatsapp ? 'whatsapp' : 'tela',
      'em': lidoEm.toUtc().subtract(const Duration(minutes: 30)).add(Duration(seconds: _n)).toIso8601String(),
      'texto': texto,
      ...mais,
    };
    mensagens.add(m);
    if (!daPessoa) respondendo = false;
    return m;
  }

  /// O pedido chegou. A mesma chave não vira dois pedidos.
  void recebeu(J c) {
    if (!_chaves.add(c['chave'] as String)) return;
    diz(c['texto'] as String, daPessoa: true);
    respondendo = true;
  }

  /// Todas as entradas vencem: o próximo pedido leva 401.
  void derrubarAsEntradas() => _validas.clear();

  List<J> pedidosDe(String rota) => [for (var i = 0; i < chegaram.length; i++) if (chegaram[i] == rota) corpos[i]];

  static http.Response ok(Object json, [int status = 200]) => http.Response.bytes(utf8.encode(jsonEncode(json)), status, headers: {'content-type': 'application/json; charset=utf-8'});
  static http.Response recusa(int status, String message, {String? code, int? restam}) => ok({'statusCode': status, 'message': message, 'code': ?code, 'restam': ?restam}, status);

  Future<http.Response> _atender(http.Request r) async {
    final caminho = r.url.path.replaceFirst('/api/v1', '');
    final rota = '${r.method} $caminho${r.url.hasQuery ? '?${r.url.query}' : ''}';
    if (semRede) throw const SocketException('sem rede');
    chegaram.add(rota);
    final corpo = r.body.isEmpty ? <String, dynamic>{} : jsonDecode(r.body) as J;
    corpos.add(corpo);
    for (final t in trocas.entries.toList()) {
      if (!rota.startsWith(t.key)) continue;
      final trocada = await t.value(r);
      if (trocada != null) return trocada;
    }
    if (caminho.startsWith('/publico/mister/app/')) return _publico(caminho.substring('/publico/mister/app/'.length), corpo);
    if (!caminho.startsWith('/mister/app/')) return http.Response.bytes(pngDeUmPonto, 200, headers: {'content-type': 'image/png'});
    final token = (r.headers['authorization'] ?? '').replaceFirst('Bearer ', '');
    final aparelho = _validas[token];
    if (aparelho == null) return recusa(401, 'Unauthorized');
    return _dentro(r.method, caminho.substring('/mister/app/'.length), r.url.queryParameters, corpo, aparelho);
  }

  http.Response _publico(String rota, J c) {
    switch (rota) {
      case 'entrar':
        _tentativas = 3;
        return ok({'pedido': 'ped-1', 'final': (c['telefone'] as String).substring((c['telefone'] as String).length - 4), 'valeSegundos': 600, 'deNovoEmSegundos': 60, 'conversa': 'https://wa.me/5521900000000?text=codigo'});
      case 'codigo':
        if (_tentativas == 0) return recusa(410, 'Este código venceu. Peça um novo.', code: 'CODIGO_VENCIDO');
        if (c['codigo'] != kCodigoCerto) {
          _tentativas--;
          return _tentativas == 0 ? recusa(410, 'Este código venceu. Peça um novo.', code: 'CODIGO_VENCIDO') : recusa(400, 'Código errado.', code: 'CODIGO_ERRADO', restam: _tentativas);
        }
        return ok({'empresas': empresas});
      case 'desafio':
        return ok({'desafio': 'desafio-${++_entradas}', 'valeSegundos': 120});
      case 'sessao':
        final rec = recusaDaEntrada;
        if (rec != null) return recusa(rec.status, rec.message, code: rec.code);
        final id = c['aparelhoId'] as String;
        if (c['assinatura'] != 'assinado:regem-mister-app:$id:${c['desafio']}') return recusa(401, 'Entre de novo com o código.', code: 'ASSINATURA');
        final token = 'entrada-$id-$_entradas';
        _validas[token] = id;
        return ok({'token': token, 'venceEm': DateTime.now().add(const Duration(minutes: 30)).toUtc().toIso8601String(), 'valeSegundos': 1800});
    }
    return recusa(404, 'Cannot POST');
  }

  J _vendas(String loja, {bool comparar = true}) {
    final q = loja == 'todas' ? [for (final l in lojas) l['id'] as String] : [loja];
    final p = q.fold(0, (s, l) => s + (pedidos[l] ?? 0)), c = q.fold(0, (s, l) => s + (centavos[l] ?? 0));
    return switch (situacaoDasVendas) {
      'erro' => {'situacao': 'erro', 'frase': 'Não consegui ler as vendas agora', 'ateAsHoras': null, 'vendas': null, 'centavos': null, 'comparacao': null},
      'sem_dado' => {'situacao': 'sem_dado', 'frase': 'O seu perfil não vê as vendas', 'ateAsHoras': null, 'vendas': null, 'centavos': null, 'comparacao': null},
      _ when !verValores => {'situacao': 'sem_valores', 'frase': '$p pedidos até 22h03', 'ateAsHoras': '22h03', 'vendas': p, 'centavos': null, 'comparacao': null},
      _ => {
          'situacao': 'ok',
          'frase': 'R\$ ${c ~/ 100},${(c % 100).toString().padLeft(2, '0')} em $p pedidos até 22h03',
          'ateAsHoras': '22h03',
          'vendas': p,
          'centavos': c,
          'comparacao': comparar ? {'rotulo': 'sábado passado até 22h03', 'centavos': c - 31000, 'vendas': p - 3, 'diferencaCentavos': 31000} : null,
        },
    };
  }

  /// Depois da resposta, o Regem não repete o pedido: o título, os itens, o valor e a frase secreta vêm vazios.
  J _vista() {
    final pedindo = estadoDoPin == 'proposta';
    return {
      'estado': estadoDoPin,
      'empresa': 'Pizzaria Exemplo',
      'titulo': pedindo ? 'Lançar a conta da Distribuidora São Jorge' : '',
      'botao': pedindo ? 'Autorizar o lançamento' : '',
      'itens': pedindo ? ['A conta entra em Financeiro › Contas a pagar, para 03/01', 'O fornecedor fica ligado ao cadastro'] : <String>[],
      'detalhe': pedindo ? 'Boleto com vencimento em 03/01' : null,
      'valor': pedindo ? 1240.0 : null,
      'pedidoPor': pedindo ? 'Pedido pelo Mister às 22:01, para Carla.' : '',
      'valeAte': '2027-01-03T01:10:00.000Z',
      'valeAteHora': '22:10',
      'resultado': resultadoDoPin,
      'concluidaHora': estadoDoPin == 'feito' ? '22:04' : null,
      'erro': null,
      'restam': restamDoPin,
      'pin': pedindo ? pin : null,
      'respondida': estadoDoPin == 'feito' || estadoDoPin == 'fazendo' ? {'hora': '22:04', 'nome': 'Carla', 'final': '4821'} : null,
      'versao': 'v1',
    };
  }

  Future<http.Response> _dentro(String metodo, String rota, Map<String, String> q, J c, String aparelho) async {
    final partes = rota.split('/').map(Uri.decodeComponent).toList();
    final hora = lidoEm.toUtc().toIso8601String();
    switch ((metodo, partes.first)) {
      case ('GET', 'eu'):
        return ok({
          'nome': nome,
          'nivel': nivel,
          'nivelNome': nivel == 'presidente' ? 'Presidente' : 'Gerente',
          'empresa': empresas.firstWhere((e) => e['aparelhoId'] == aparelho)['empresa'],
          'lojas': lojas,
          'podeTodas': podeTodas,
          'verValores': verValores,
          'pinPendente': pinPendente,
          'aceitouEm': aceitouEm,
          'versaoDoAceite': '1',
          'misterNoAr': disponivel,
          'politica': 'https://app.dmsregem.com/privacidade',
          'suporteUrl': 'https://app.dmsregem.com/suporte',
          'ajustes': ajustes,
          'aparelho': {'id': aparelho, 'nome': 'Samsung SM-A155M', 'desde': hora},
        });
      case ('POST', 'aceite'):
        return ok({'aceitouEm': aceitouEm = hora});
      case ('PATCH', 'ajustes'):
        return ok(ajustes = {...ajustes, ...c});
      case ('GET', 'inicio'):
        final loja = q['loja']!;
        final esperam = [for (final x in cartoes) if (x['situacao'] == 'espera') x];
        return ok({
          'lidoEm': hora,
          'loja': loja == 'todas' ? null : lojas.firstWhere((l) => l['id'] == loja),
          'pedeVoce': {'total': esperam.length, 'itens': esperam.take(3).toList()},
          'vendas': _vendas(loja),
          'turno': {'situacao': 'aberto', 'abertos': 1, 'desde': hora, 'frase': 'Caixa aberto desde 18h'},
          'sugestoes': ['Como foi ontem?', 'O que vence esta semana?', 'O que está acabando no estoque?'],
        });
      case ('GET', 'lojas'):
        return ok({
          'lidoEm': hora,
          'lojas': [for (final l in lojas) {...l, 'vendas': _vendas(l['id'] as String, comparar: false), 'pedeVoce': l['id'] == centro ? 3 : 0, 'turnoAberto': l['id'] != pracaDaSe}],
        });
      case ('GET', 'areas'):
        return ok({'lidoEm': hora, 'areas': [for (final a in areas) if (q['area'] == null || a['area'] == q['area']) a]});
      case (_, 'para-voce'):
        return _paraVoce(metodo, partes, q, c, hora);
      case ('GET', 'conversa') when partes.length == 1:
        return ok({'ligado': whatsappLigado, 'disponivel': disponivel, 'haMais': q['antes'] == null && _haMais, 'respondendo': respondendo, 'andamento': ?andamento, 'mensagens': q['antes'] == null ? mensagens : _antigas});
      case ('POST', 'conversa') when partes.length == 1:
        recebeu(c);
        return ok({'ok': true});
      case ('POST', 'conversa'):
        respondendo = true;
        return ok({'ok': true});
      case ('GET', 'conversa'):
        return http.Response.bytes(partes[2].contains('pdf') ? Uint8List.fromList(utf8.encode('%PDF-1.4 teste')) : pngDeUmPonto, 200);
      case ('POST', 'denunciar') || ('POST', 'sair') || ('POST', 'excluir-conta'):
        return ok({'ok': true});
      case ('GET', 'aparelhos'):
        return ok({'aparelhos': aparelhos});
      case ('POST', 'aparelhos'):
        aparelhos = [for (final a in aparelhos) if (a['id'] != partes[1]) a];
        return ok({'ok': true});
    }
    return recusa(404, 'Cannot $metodo $rota');
  }

  bool _haMais = false;
  List<J> _antigas = const [];

  /// Há mais mensagens para trás.
  void comAntigas(List<J> antigas) {
    _haMais = true;
    _antigas = antigas;
  }

  http.Response _paraVoce(String metodo, List<String> partes, Map<String, String> q, J c, String hora) {
    if (partes.length == 1) {
      final busca = (q['busca'] ?? '').toLowerCase();
      int conta(String s) => cartoes.where((x) => x['situacao'] == s).length;
      return ok({
        'lidoEm': hora,
        'whatsapp': {'ligado': whatsappLigado, 'pausadoEm': null},
        'contagens': {for (final s in ['espera', 'andamento', 'feita', 'guardado', 'vencida']) s: conta(s)},
        'itens': [for (final x in cartoes) if (x['situacao'] == (q['situacao'] ?? 'espera') && (x['titulo'] as String).toLowerCase().contains(busca)) x],
        'cortado': false,
      });
    }
    final x = cartoes.where((x) => x['id'] == partes[1]).firstOrNull;
    if (x == null) return recusa(404, 'Isto não está mais esperando por você. Atualize a tela.');
    void vai(String s) => cartoes = [for (final y in cartoes) identical(y, x) ? {...y, 'situacao': s, 'botoes': <J>[], 'podeAgoraNao': false, 'podeCiente': false, 'podeCalar': false} : y];
    switch ((metodo, partes.skip(2).join('/'))) {
      case ('GET', ''):
        return ok({
          'cartao': x,
          'porQue': 'Você é quem autoriza pagamento nesta loja.',
          'caminho': [
            {'quando': '2027-01-02T12:00:00.000Z', 'texto': 'O Regem achou o boleto entre os documentos'},
          ],
        });
      case ('POST', 'tocar') when montaOPedido != null:
        // "Recusar" a disputa: o toque só monta o pedido, e o cartão dele passa a esperar o PIN.
        return ok({
          'respostas': [
            {'texto': 'Para responder, confirme no Regem com o seu PIN.', 'link': {'titulo': 'Abrir no Regem', 'url': 'https://app.dmsregem.com/m/codigo'}, 'proposta': montaOPedido},
          ],
        });
      case ('POST', 'tocar'):
        vai('andamento');
        return ok({
          'respostas': [
            {'texto': 'Certo, deixei para amanhã às 8h.'},
          ],
        });
      case ('POST', 'ciente'):
        vai('andamento');
        return ok({'ok': true});
      case ('POST', 'agora-nao'):
        vai(c['quando'] == 'nunca' ? 'vencida' : 'andamento');
        return ok({'volta': c['quando'] == 'nunca' ? null : '2027-01-03T11:00:00.000Z'});
      case ('POST', 'calar') || ('POST', 'de-novo'):
        return ok({'ok': true});
      case ('POST', 'fez-falta'):
        return ok({'texto': 'Anotado. Vou levar isso em conta.'});
      case ('GET', 'pin'):
        return ok(_vista());
      case ('POST', 'pin'):
        if (c['pin'] != kPinCerto) {
          restamDoPin--;
          if (restamDoPin == 0) estadoDoPin = 'bloqueado';
          return ok({..._vista(), if (restamDoPin > 0) 'erro': 'O PIN não confere. Restam $restamDoPin tentativas.'});
        }
        estadoDoPin = 'fazendo';
        return ok(_vista());
      case ('POST', 'pin/nao'):
        estadoDoPin = 'recusou';
        vai('feita');
        return ok(_vista());
    }
    return recusa(404, 'Cannot $metodo');
  }
}
