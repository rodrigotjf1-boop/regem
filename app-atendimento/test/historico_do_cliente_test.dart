import 'dart:async';
import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';

import 'package:regem_atendimento/api.dart';
import 'package:regem_atendimento/historico_do_cliente.dart';
import 'package:regem_atendimento/modelo.dart';
import 'package:regem_atendimento/pedido_do_caso.dart';
import 'package:regem_atendimento/tema.dart';
import 'package:regem_atendimento/telas/caso.dart';
import 'package:regem_atendimento/telas/faixa_do_caso.dart';
import 'package:regem_atendimento/telas/folha_do_historico.dart';
import 'package:regem_atendimento/telas/linha_do_caso.dart';

import 'apoio/celular_estreito.dart';

// DE ONDE VEIO O PEDIDO E O HISTÓRICO DO CLIENTE (pedido do dono de 31/12/2026): a origem com o logotipo e o número, o telefone ao lado do
// nome, a faixa que só fala do histórico quando há, a folha com as reclamações e os pedidos — e tudo isso nos celulares estreitos.

const _sessao = Sessao(token: 'tok', colaboradorId: 'eu', nome: 'Pessoa de teste', categoria: 'gerente', unidadeId: 'loja', loja: 'Loja de teste', aparelho: 'Celular de teste');

final _agora = DateTime.now();
String _ha(Duration d) => _agora.subtract(d).toUtc().toIso8601String();

Caso _caso([Map<String, dynamic> mais = const {}]) => Caso({
      'id': 'c1',
      'tipo': 'erro',
      'canal': 'whatsapp',
      'cliente': 'Ana Paula',
      'telefone': '5521987650001',
      'pedidoId': 'p9',
      'pedidoCanal': 'cardapio',
      'pedidoNaPlataforma': '1041',
      'pedidoNumero': 1041,
      'pedidoStatus': 'confirmado',
      'prioridade': 'normal',
      'situacao': 'fila',
      'responsavelId': null,
      'criadoEm': _ha(const Duration(minutes: 12)),
      'triagem': {'nivel': 2, 'sinais': <Object>[]},
      'detalhe': <String, dynamic>{},
      ...mais,
    });

Map<String, dynamic> _pedido(int n, {String canal = 'cardapio', String situacao = 'concluido', String tipo = 'entrega', num? total = 42.9, List<String> itens = const ['2× X-Salada', '1× Coca-Cola lata']}) =>
    {'id': 'p$n', 'numero': '$n', 'canal': canal, 'tipo': tipo, 'situacao': situacao, 'recebidoEm': _ha(Duration(days: 1 + n % 20)), 'total': total, 'itens': itens};

Map<String, dynamic> _reclamacao(String id, {String? motivo = 'Faltou item', String situacao = 'resolvida', String? texto = 'veio sem a batata', String tipo = 'erro'}) => {
      'id': id, 'em': _ha(const Duration(days: 3)), 'canal': 'ifood', 'numero': '4521', 'tipo': tipo, 'motivo': motivo, 'produtos': ['Batata frita'], 'texto': texto,
      'situacao': situacao, 'resolvidaEm': situacao == 'resolvida' ? _ha(const Duration(days: 3)) : null,
    };

Map<String, dynamic> _historico({List<Map<String, dynamic>> pedidos = const [], int? totalDePedidos, List<Map<String, dynamic>> reclamacoes = const [], int? totalDeReclamacoes, int outros = 0, int? dias}) => {
      'pedidos': {'total': totalDePedidos ?? pedidos.length, 'lista': pedidos},
      'reclamacoes': {'total': totalDeReclamacoes ?? reclamacoes.length, 'lista': reclamacoes},
      'outrosAtendimentos': outros,
      'soDosUltimosDias': dias,
    };

HistoricoDoCliente _lido(Map<String, dynamic> j) => HistoricoDoCliente.ler(j)!;

http.Response _json(Object corpo, [int status = 200]) => http.Response(jsonEncode(corpo), status, headers: {'content-type': 'application/json; charset=utf-8'});

/// O servidor falso: [historico] responde à rota nova; o resto volta vazio.
void _servir(FutureOr<http.Response> Function() historico) =>
    Api.cliente = MockClient((r) async => r.url.path.endsWith('/atendimento/c1/historico') ? await historico() : _json({}));

Future<void> _esperar(WidgetTester t) async {
  for (var i = 0; i < 8; i++) {
    await t.pump(const Duration(milliseconds: 100));
  }
}

Widget _linha(Caso c) => Scaffold(body: ListView(children: [LinhaDoCaso(caso: c, eu: 'eu', agora: _agora, aoTocar: () {})]));

Widget _faixa(Caso c, {String? entregador, bool respondeu = false, HistoricoDoCliente? historico}) => Scaffold(
      body: Column(children: [
        FaixaDoCaso(caso: c, entregador: entregador, respondeu: respondeu, historico: historico, aoVerProblema: () {}, aoVerPedido: () {}, aoVerEntregador: () {}, aoVerHistorico: () {}),
      ]),
    );

Widget _folha(Caso c, {HistoricoDoCliente? lido}) => Scaffold(body: FolhaDoHistorico(caso: c, lido: lido));

const _parteHistorico = ValueKey('faixa-historico');

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(carregarRoboto);

  setUp(() {
    FlutterSecureStorage.setMockInitialValues({});
    Api.sessao = _sessao;
    Api.terminalId = 'terminal-de-teste';
    Api.segredo = 'segredo-de-teste';
    _servir(() => _json({}));
  });

  tearDown(() {
    Api.cliente = http.Client();
    Api.sessao = null;
    Api.terminalId = null;
    Api.segredo = null;
  });

  group('de onde veio o pedido', () {
    test('a origem é a do pedido, também quando a conversa é pelo WhatsApp; sem pedido, a da conversa', () {
      expect(nomeDaOrigem(_caso().origem), 'Cardápio Regem');
      expect(nomeDaOrigem(_caso({'pedidoCanal': 'anotaai'}).origem), 'Anota AI');
      expect(nomeDaOrigem(_caso({'pedidoCanal': '99food'}).origem), '99Food');
      expect(nomeDaOrigem(_caso({'pedidoCanal': null}).origem), 'WhatsApp');
      expect(nomeDaOrigem(_caso({'pedidoCanal': 'um_canal_novo'}).origem), 'Atendimento');
    });

    test('o número é o que o cliente conhece, com um "#" só', () {
      expect(_caso({'pedidoCanal': 'ifood', 'pedidoNaPlataforma': '#4521', 'pedidoNumero': 77}).referenciaDoPedido, 'iFood #4521');
      expect(_caso({'pedidoNaPlataforma': '1041', 'pedidoNumero': 77}).referenciaDoPedido, '#1041');
      expect(_caso({'pedidoNaPlataforma': '  ', 'pedidoNumero': 77}).referenciaDoPedido, '#77');
      expect(_caso({'pedidoNaPlataforma': null, 'pedidoNumero': null}).referenciaDoPedido, isNull);
    });

    test('o telefone ao lado do nome: nunca o do iFood nem o da 99, e nunca repetido', () {
      expect(_caso().telefoneAoLadoDoNome, '(21) 98765-0001');
      expect(_caso({'canal': 'ifood', 'telefone': '08007053060'}).telefoneAoLadoDoNome, '');
      expect(_caso({'canal': '99food', 'telefone': '5511933330000'}).telefoneAoLadoDoNome, '');
      // O da central, com o localizador, fica nos detalhes do atendimento.
      expect((_caso({'canal': 'ifood', 'telefone': '0800 705 3060 ID: 123'}).telefoneDaCentral, _caso().telefoneDaCentral), ('0800 705 3060 ID: 123', ''));
      // O pedido é da 99, mas a conversa é pelo WhatsApp do cliente: este é o telefone dele.
      expect(_caso({'pedidoCanal': '99food'}).telefoneAoLadoDoNome, '(21) 98765-0001');
      final semNome = _caso({'cliente': null});
      expect((semNome.nome, semNome.primeiroNome, semNome.telefoneAoLadoDoNome), ('(21) 98765-0001', '(21) 98765-0001', ''));
      expect(_caso({'cliente': '+55 21 98765-0001'}).nome, '(21) 98765-0001'); // o WhatsApp sem nome manda o número no lugar
      expect(_caso({'cliente': null, 'canal': 'ifood', 'telefone': '08007053060'}).nome, 'Cliente');
    });

    test('o ícone branco se lê sobre a cor do canal sem marca (4,5:1)', () {
      for (final canal in ['whatsapp', 'instagram', 'messenger', 'totem', null]) {
        expect(1.05 / (corDoCanal(canal).computeLuminance() + 0.05), greaterThanOrEqualTo(4.5), reason: '$canal');
      }
    });

    test('as marcas estão no app', () async {
      for (final arquivo in ['ifood', '99food', 'anotaai', 'cardapio-web']) {
        expect((await rootBundle.load('assets/canais/$arquivo.png')).lengthInBytes, greaterThan(1000));
      }
    });
  });

  group('a linha da fila', () {
    testWidgets('quem é com o telefone, a origem com o número, e o problema; ninguém não é escrito, só lido', (t) async {
      await desenhar(t, _linha(_caso()), largura: 360);
      for (final texto in ['Ana Paula', '(21) 98765-0001', 'Cardápio Regem · #1041', '12 min', 'Muito urgente · Problema no pedido']) {
        expect(find.text(texto), findsOneWidget, reason: texto);
      }
      expect(find.text('Sem responsável'), findsNothing);
      expect(find.bySemanticsLabel(RegExp('Ana Paula[^]*sem responsável')), findsOneWidget);
      await desmontar(t);
    });

    testWidgets('com quem está, à direita; sem pedido, o canal da conversa; no iFood, sem telefone', (t) async {
      await desenhar(t, _linha(_caso({'responsavelId': 'eu'})), largura: 360);
      expect(find.text('Comigo'), findsOneWidget);
      await desenhar(t, _linha(_caso({'situacao': 'aguardando', 'responsavelId': 'b', 'responsavelNome': 'Bruno'})), largura: 360);
      expect(find.text('Aguardando'), findsOneWidget);
      await desenhar(t, _linha(_caso({'situacao': 'abertura'})), largura: 360);
      expect(find.text('Recado'), findsOneWidget);
      await desenhar(t, _linha(_caso({'pedidoId': null, 'pedidoCanal': null, 'pedidoNaPlataforma': null, 'pedidoNumero': null})), largura: 360);
      expect(find.text('WhatsApp · sem pedido'), findsOneWidget);
      await desenhar(t, _linha(_caso({'canal': 'ifood', 'pedidoCanal': 'ifood', 'pedidoNaPlataforma': '4521', 'telefone': '08007053060'})), largura: 360);
      expect(find.text('iFood · #4521'), findsOneWidget);
      expect(find.textContaining('0800'), findsNothing);
      await desmontar(t);
    });

    testWidgets('cabe no celular estreito: só o nome, o problema e com quem está podem ter reticências', (t) async {
      final casos = [
        _caso(),
        _caso({'cliente': 'Maria Aparecida Conceição dos Santos', 'criadoEm': _ha(const Duration(minutes: 85)), 'responsavelId': 'b', 'responsavelNome': 'Alexsandro Nascimento', 'tipo': 'cancelamento_99', 'pedidoCanal': 'cardapio_web', 'pedidoNaPlataforma': '10482'}),
        _caso({'cliente': null, 'pedidoCanal': 'anotaai', 'pedidoNaPlataforma': '183', 'situacao': 'aguardando'}),
        _caso({'pedidoId': null, 'pedidoCanal': null, 'pedidoNaPlataforma': null, 'pedidoNumero': null, 'telefone': '+351 912 345 678 901', 'tipo': 'instagram_comentario'}),
        _caso({'situacao': 'resolvido', 'resolvidoEm': _ha(const Duration(minutes: 3)), 'resolvidoPorNome': 'Ana Gerente'}),
      ];
      await emCadaCelular(
        t,
        'fila',
        () => Scaffold(body: ListView(children: [for (final c in casos) LinhaDoCaso(caso: c, eu: 'eu', agora: _agora, aoTocar: () {})])),
        (onde) {
          conferirTextos(t, onde, podeCortar: {
            for (final c in casos) ...[c.nome, '${c.aberto ? nomeDoNivel[c.nivel] : 'Resolvido'} · ${c.rotulo}', c.responsavelNome ?? ''],
          });
          expect(t.getSize(find.text('Ana Paula').first).width, greaterThan(60), reason: '$onde: o nome ficou espremido');
          expect(find.text('Cardápio Web · #10482'), findsOneWidget);
          expect(find.text('por Ana'), findsOneWidget);
        },
        altura: 1400,
      );
    });
  });

  group('o que a rota devolve', () {
    test('lê os dois lados; o total nunca é menor que a lista; o que não veio não vira zero', () {
      final h = _lido(_historico(pedidos: [_pedido(1038, total: null), _pedido(1022, tipo: 'retirada')], totalDePedidos: 12, reclamacoes: [_reclamacao('r1', situacao: 'aberta')], totalDeReclamacoes: 0, outros: 3));
      expect((h.totalDePedidos, h.totalDeReclamacoes, h.outrosAtendimentos, h.soDosUltimosDias, h.temAlgo), (12, 1, 3, null, true));
      expect(h.pedidos.first.deOnde, 'Cardápio Regem · #1038');
      expect(h.pedidos.first.total, isNull);
      expect(h.pedidos.last.retirada, isTrue);
      expect(h.reclamacoes.single.aberta, isTrue);
      expect((h.quantosPedidos, h.quantasReclamacoes), ('12\u00A0pedidos', '1\u00A0reclamação'));
    });

    test('sem o motivo, a reclamação leva o nome do problema', () {
      final h = _lido(_historico(reclamacoes: [_reclamacao('r1', motivo: null, tipo: 'mudanca')]));
      expect(h.reclamacoes.single.titulo, 'Mudança no pedido');
      expect(h.quantosPedidos, isNull);
    });

    test('a resposta sem os dados não é um cliente sem histórico', () {
      expect(HistoricoDoCliente.ler({}), isNull);
      expect(HistoricoDoCliente.ler(null), isNull);
      expect(HistoricoDoCliente.ler([]), isNull);
      expect(_lido(_historico()).temAlgo, isFalse);
    });
  });

  group('a faixa do caso', () {
    testWidgets('só fala do histórico quando há, e omite a parte zerada', (t) async {
      await desenhar(t, _faixa(_caso()), largura: 360);
      expect(find.byKey(_parteHistorico), findsNothing);
      await desenhar(t, _faixa(_caso(), historico: _lido(_historico(outros: 4))), largura: 360);
      expect(find.byKey(_parteHistorico), findsNothing);
      await desenhar(t, _faixa(_caso(), historico: _lido(_historico(totalDePedidos: 12, totalDeReclamacoes: 2))), largura: 360);
      expect(find.text('12\u00A0pedidos · 2\u00A0reclamações'), findsOneWidget);
      await desenhar(t, _faixa(_caso(), historico: _lido(_historico(totalDePedidos: 1))), largura: 360);
      expect(find.text('1\u00A0pedido'), findsOneWidget);
      await desmontar(t);
    });

    testWidgets('três partes: o problema numa linha; quatro: dois a dois', (t) async {
      final h = _lido(_historico(totalDePedidos: 12, totalDeReclamacoes: 2));
      Rect parte(String qual) => t.getRect(find.byKey(ValueKey('faixa-$qual')));
      await desenhar(t, _faixa(_caso(), historico: h), largura: 360);
      expect(parte('problema').width, 360);
      expect(parte('pedido').top, parte('historico').top);
      expect(parte('pedido').right, lessThan(parte('historico').left));
      await desenhar(t, _faixa(_caso({'pedidoStatus': 'despachado'}), entregador: 'João Silva', historico: h), largura: 360);
      expect(parte('problema').top, parte('historico').top);
      expect(parte('pedido').top, parte('entregador').top);
      expect(parte('pedido').top, greaterThanOrEqualTo(parte('problema').bottom));
      await desmontar(t);
    });

    testWidgets('cabe no celular estreito, com qualquer problema, em três e em quatro partes', (t) async {
      final h = _lido(_historico(totalDePedidos: 128, totalDeReclamacoes: 34));
      for (final tipo in rotuloDoTipo.keys) {
        await emCadaCelular(t, 'faixa com $tipo', () => _faixa(_caso({'tipo': tipo}), historico: h), (onde) => conferirTextos(t, onde));
        await emCadaCelular(
          t,
          'faixa cheia com $tipo',
          () => _faixa(_caso({'tipo': tipo, 'pedidoCanal': 'cardapio_web', 'pedidoNaPlataforma': '10482', 'pedidoStatus': 'despachado'}), entregador: 'Alexsandro Nascimento', respondeu: true, historico: h),
          (onde) => conferirTextos(t, onde),
        );
      }
    });
  });

  group('na tela do caso', () {
    Future<void> peloMenu(WidgetTester t) async {
      await t.tap(find.byTooltip('Mais ações'));
      await _esperar(t);
      expect(find.text('Ver detalhes do atendimento'), findsOneWidget);
      await t.tap(find.text('Histórico do cliente'));
      await _esperar(t);
    }

    testWidgets('leu, a faixa conta; o toque abre a folha, que lê de novo e atualiza a faixa', (t) async {
      var pedidos = 2;
      _servir(() => _json(_historico(pedidos: [for (var i = 0; i < pedidos; i++) _pedido(1000 + i)])));
      await desenhar(t, TelaCaso(caso: _caso({'canal': 'cardapio'})), largura: 360);
      await _esperar(t);
      expect(find.text('2\u00A0pedidos'), findsOneWidget);
      pedidos = 3;
      await t.tap(find.byKey(_parteHistorico));
      await _esperar(t);
      expect(find.text('Pedidos (3)'), findsOneWidget);
      await t.tap(find.byTooltip('Fechar'));
      await _esperar(t);
      expect(find.text('3\u00A0pedidos'), findsOneWidget);
      await desmontar(t);
    });

    testWidgets('a leitura que falha não estraga a tela: a faixa fica sem o histórico e o ⋮ o tem, com o motivo', (t) async {
      _servir(() => _json({'message': 'O histórico do cliente não está disponível agora.'}, 503));
      await desenhar(t, TelaCaso(caso: _caso({'canal': 'cardapio'})), largura: 360);
      await _esperar(t);
      expect(find.byKey(_parteHistorico), findsNothing);
      expect(find.text('#1041 · Em produção'), findsOneWidget);
      await peloMenu(t);
      expect(find.text('Não consegui abrir o histórico agora. O histórico do cliente não está disponível agora.'), findsOneWidget);
      expect(find.textContaining('Nenhum outro pedido'), findsNothing);
      await desmontar(t);
    });

    testWidgets('a leitura da abertura que chega depois da folha não apaga a mais nova', (t) async {
      final primeira = Completer<http.Response>();
      var vez = 0;
      _servir(() => vez++ == 0 ? primeira.future : _json(_historico(pedidos: [_pedido(1), _pedido(2)])));
      await desenhar(t, TelaCaso(caso: _caso({'canal': 'cardapio'})), largura: 360);
      await _esperar(t);
      await peloMenu(t);
      expect(find.text('Pedidos (2)'), findsOneWidget);
      primeira.complete(_json(_historico(pedidos: [_pedido(1)])));
      await _esperar(t);
      await t.tap(find.byTooltip('Fechar'));
      await _esperar(t);
      expect(find.text('2\u00A0pedidos'), findsOneWidget);
      await desmontar(t);
    });
  });

  group('a folha', () {
    testWidgets('cheia: as reclamações antes, os pedidos com a situação, o total e até 3 itens, e o que ficou de fora', (t) async {
      _servir(() => _json(_historico(
            pedidos: [
              _pedido(1038, itens: ['2× X-Salada', '1× Coca-Cola lata', '1× Batata frita', '1× Pudim', '1× Água']),
              _pedido(1022, canal: 'ifood', situacao: 'cancelado', tipo: 'retirada', total: 1234.5),
            ],
            totalDePedidos: 31,
            reclamacoes: [_reclamacao('r1', situacao: 'aberta'), _reclamacao('r2', motivo: null, texto: null)],
            outros: 2,
          )));
      await desenhar(t, _folha(_caso()), largura: 360, altura: 1600);
      await _esperar(t);
      for (final texto in [
        'Histórico do cliente',
        'Ana Paula · (21)\u00A098765-0001',
        'Reclamações (2)',
        'Faltou item',
        'Em aberto',
        '“veio sem a batata”',
        'Problema no pedido',
        'Resolvida',
        'Pedidos (31)',
        'Sem contar o deste atendimento.',
        'Cardápio Regem · #1038',
        'R\$\u00A042,90',
        '2× X-Salada, 1× Coca-Cola lata, 1× Batata frita e mais 2',
        'iFood · #1022',
        'Mostrando os 2 mais recentes de 31.',
        'Mais 2 atendimentos que não foram reclamação.',
      ]) {
        expect(find.text(texto), findsOneWidget, reason: texto);
      }
      expect(find.textContaining('Cancelado · retirada'), findsOneWidget);
      expect(find.textContaining('· iFood · #4521'), findsNWidgets(2));
      expect(t.getRect(find.text('Reclamações (2)')).top, lessThan(t.getRect(find.text('Pedidos (31)')).top));
      await desmontar(t);
    });

    testWidgets('vazia, com os outros atendimentos; sem pedido ligado, não diz que deixou o deste de fora', (t) async {
      final resposta = Completer<http.Response>();
      _servir(() => resposta.future);
      await desenhar(t, _folha(_caso()), largura: 360);
      expect(find.byType(CircularProgressIndicator), findsOneWidget);
      resposta.complete(_json(_historico(outros: 1)));
      await _esperar(t);
      expect(find.text('Nenhum outro pedido nem reclamação deste cliente.'), findsOneWidget);
      expect(find.text('Mais 1 atendimento que não foi reclamação.'), findsOneWidget);
      await desmontar(t);
      _servir(() => _json(_historico(pedidos: [_pedido(1)])));
      await desenhar(t, _folha(_caso({'pedidoId': null})), largura: 360);
      await _esperar(t);
      expect(find.text('Pedidos (1)'), findsOneWidget);
      expect(find.text('Sem contar o deste atendimento.'), findsNothing);
      await desmontar(t);
    });

    testWidgets('não abriu: o motivo e "Tentar de novo"; a API de antes (404) manda ver no computador; a resposta sem dados também é erro', (t) async {
      final respostas = [
        _json({'message': 'Cannot GET /api/v1/atendimento/c1/historico'}, 404),
        _json({}),
        _json(_historico(pedidos: [_pedido(1038)])),
      ];
      _servir(() => respostas.removeAt(0));
      await desenhar(t, _folha(_caso()), largura: 360);
      await _esperar(t);
      expect(find.text('Não consegui abrir o histórico agora. Veja no computador, na tela Atendimento.'), findsOneWidget);
      await t.tap(find.text('Tentar de novo'));
      await _esperar(t);
      expect(find.text('Não consegui abrir o histórico agora. A resposta veio sem os dados.'), findsOneWidget);
      expect(find.textContaining('Nenhum outro pedido'), findsNothing);
      await t.tap(find.text('Tentar de novo'));
      await _esperar(t);
      expect(find.text('Pedidos (1)'), findsOneWidget);
      expect(find.text('Tentar de novo'), findsNothing);
      await desmontar(t);
    });

    testWidgets('já havia leitura: ela fica à vista, com o aviso de que é a última', (t) async {
      _servir(() => _json({'message': 'O Regem não respondeu a tempo.'}, 503));
      await desenhar(t, _folha(_caso(), lido: _lido(_historico(pedidos: [_pedido(1038)]))), largura: 360);
      expect(find.text('Pedidos (1)'), findsOneWidget); // sem esperar
      await _esperar(t);
      expect(find.text('Não consegui atualizar agora: esta é a última leitura. O Regem não respondeu a tempo.'), findsOneWidget);
      expect(find.text('Tentar de novo'), findsOneWidget);
      expect(find.text('Pedidos (1)'), findsOneWidget);
      await desmontar(t);
    });

    testWidgets('a loja sem a internet diz que são só os últimos dias', (t) async {
      _servir(() => _json(_historico(pedidos: [_pedido(1038)], dias: 60)));
      await desenhar(t, _folha(_caso()), largura: 360);
      await _esperar(t);
      expect(find.text('Sem resposta da internet agora: aqui estão só os últimos 60 dias, que ficam guardados na loja.'), findsOneWidget);
      await desmontar(t);
    });

    testWidgets('cabe no celular estreito, com o aviso do erro, nomes e valores grandes', (t) async {
      _servir(() => _json({'message': 'O Regem não respondeu a tempo.'}, 503));
      final h = _lido(_historico(
        pedidos: [
          for (final (i, canal) in ['cardapio', 'cardapio_web', 'anotaai', 'ifood', 'totem'].indexed)
            _pedido(10480 + i, canal: canal, total: 12345.67, situacao: nomeDaSituacao.keys.elementAt(i), tipo: i.isEven ? 'retirada' : 'entrega', itens: ['12× Hambúrguer artesanal de costela desfiada', '1× Refrigerante', '1× Batata frita', '1× Pudim']),
        ],
        totalDePedidos: 128,
        reclamacoes: [_reclamacao('r1', situacao: 'aberta', motivo: 'Item errado, frio ou derramado'), _reclamacao('r2', motivo: null, tipo: 'cancelamento_99')],
        totalDeReclamacoes: 34,
        outros: 12,
        dias: 60,
      ));
      await emCadaCelular(t, 'folha', () => _folha(_caso({'cliente': 'Maria Aparecida Conceição dos Santos'}), lido: h), (onde) => conferirTextos(t, onde), altura: 2600);
    });
  });
}
