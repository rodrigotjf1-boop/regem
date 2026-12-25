// O PEDIDO OFERECIDO AO MEI PRESTADOR (frente 5 da contratação, CI-10): a tela dele na tela inicial, no lugar da fila.
//
// Confere o que a tela diz e o que ela MANDA (o corpo de cada chamada), os dois jeitos de responder, o prazo contado a partir da
// leitura, a falha da internet que nunca vira "nenhum pedido", quem vai no lugar dele, e que ficar disponível não lê a posição.
// E que o app que vai aos entregadores hoje NÃO leva nada disso (`lib/recursos.dart`): nem com o servidor dizendo que a pessoa é MEI.
// Os rótulos lado a lado são medidos em 320, 360 e 412 dp, com a letra normal e em 130%, na Roboto que vem com o Flutter.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:regem_entregador/api.dart';
import 'package:regem_entregador/location.dart';
import 'package:regem_entregador/oferta.dart';
import 'package:regem_entregador/recursos.dart';
import 'package:regem_entregador/theme.dart';
import 'package:regem_entregador/screens/home_screen.dart';
import 'package:regem_entregador/widgets/cartao_do_prestador.dart';

// ============================== o servidor ==============================

Map<String, dynamic> oferta({
  String id = 'of-1',
  int? numero = 318,
  String situacao = 'aberta',
  int faltam = 300,
  String? bairro = 'Jardim',
  String? substituto,
  String? motivo,
}) =>
    {
      'id': id,
      'pedidoId': 'ped-$id',
      'numero': numero,
      'retirar': 'Burger da Praça · Centro',
      'enderecos': 1,
      'bairro': bairro,
      'situacao': situacao,
      'venceEm': '2026-12-20T20:46:00.000Z',
      'faltamSegundos': situacao == 'aberta' ? faltam : 0,
      'respondidaEm': null,
      'substituto': substituto,
      'motivo': motivo,
    };

/// A API do Regem com o que o MEI usa. Guarda cada chamada ("POST /entregador/disponivel {"disponivel":true}").
class Servidor {
  bool prestador = true;
  bool disponivel = true;
  Map<String, dynamic>? substituto;
  List<Map<String, dynamic>> ofertas = [];

  /// A resposta de "Aceitar" e "Recusar" (o padrão: aceita ou recusa a oferta).
  FutureOr<http.Response> Function(String id, Map<String, dynamic> corpo)? aoResponder;

  /// A leitura da tela (o padrão: o estado daqui).
  FutureOr<http.Response> Function()? aoLer;

  final chamadas = <String>[];
  Iterable<String> get gravacoes => chamadas.where((c) => !c.startsWith('GET '));

  Map<String, dynamic> get tela => {
        'prestador': prestador,
        'disponivel': disponivel,
        'loja': 'Burger da Praça · Centro',
        'substituto': substituto,
        'ofertas': ofertas,
      };

  static http.Response json(Object? corpo, [int status = 200]) => http.Response.bytes(
        utf8.encode(jsonEncode(corpo)),
        status,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );

  Future<http.Response> atender(http.Request r) async {
    final caminho = r.url.path.replaceFirst(RegExp(r'^/api/v1'), '');
    chamadas.add('${r.method} $caminho${r.body.isEmpty ? '' : ' ${r.body}'}');
    final corpo = r.body.isEmpty ? <String, dynamic>{} : jsonDecode(r.body) as Map<String, dynamic>;
    final resposta = RegExp(r'^/entregador/ofertas/([^/]+)/responder$').firstMatch(caminho);
    if (resposta != null) {
      final id = resposta.group(1)!;
      if (aoResponder != null) return aoResponder!(id, corpo);
      final quem = corpo['substitutoId'] == null ? null : substituto!['nome'] as String;
      final ficou = oferta(id: id, situacao: corpo['aceita'] == true ? 'aceita' : 'recusada', substituto: quem);
      ofertas = [for (final o in ofertas) o['id'] == id ? ficou : o];
      return json({'oferta': ficou});
    }
    switch ('${r.method} $caminho') {
      case 'GET /entregador/ofertas':
        return aoLer != null ? await aoLer!() : json(tela);
      case 'POST /entregador/disponivel':
        disponivel = corpo['disponivel'] == true;
        return json({'disponivel': disponivel});
      case 'PUT /entregador/substituto':
        substituto = {'id': 'sub-1', 'nome': corpo['nome']};
        return json({'substituto': substituto});
      case 'DELETE /entregador/substituto':
        substituto = null;
        return json({'ok': true});
      // O resto da tela inicial.
      case 'GET /entregador/perfil':
        return json({'nome': 'Elias Costa', 'funcao': 'Entregador', 'ehEntregador': true, 'prestador': prestador});
      case 'GET /entregador/pedidos':
      case 'GET /entregador/avisos':
        return json(<Object>[]);
      case 'GET /entregador/saida':
        return json({'saida': null, 'paradas': <Object>[]});
      case 'GET /entregador/ganhos':
        return json({'total': 0, 'entregas': 0, 'estimado': true, 'pendentesConferencia': 0});
      case 'GET /entregador/preferencia':
        return json({'compartilhaContato': false});
      case 'GET /entregador/fila/estado':
        return prestador
            ? json({'botao': 'prestador', 'naFila': false, 'disponivel': disponivel, 'reservados': 0, 'prontosDisponiveis': 0})
            : json({'botao': 'entrar_fila', 'naFila': false, 'reservados': 0, 'prontosDisponiveis': 0});
    }
    return json({'message': 'Rota fora do teste: $caminho'}, 404);
  }
}

Future<void> comServidor(Servidor s, Future<void> Function() corpo) => http.runWithClient(corpo, () => MockClient(s.atender));

// ============================== a tela ==============================

/// A pasta das fontes que vêm com o Flutter (a mesma busca do app de atendimento).
String _pastaDasFontes() {
  final candidatas = <String>[
    if (Platform.environment['FLUTTER_ROOT'] != null) '${Platform.environment['FLUTTER_ROOT']}/bin/cache/artifacts/material_fonts',
    '${File(Platform.resolvedExecutable).parent.parent.parent.path}/material_fonts',
  ];
  return candidatas.firstWhere((c) => File('$c/roboto-regular.ttf').existsSync(),
      orElse: () => throw StateError('Não achei a Roboto do Flutter. Procurei em: ${candidatas.join(' | ')}'));
}

Future<void> _carregarRoboto() async {
  final l = FontLoader('Roboto');
  for (final p in ['regular', 'medium', 'bold', 'black']) {
    final bytes = await File('${_pastaDasFontes()}/roboto-$p.ttf').readAsBytes();
    l.addFont(Future.value(ByteData.sublistView(bytes)));
  }
  await l.load();
}

/// O tema do app com a família escrita nos botões: no motor de teste, o texto sem família sai em caixas (ERR-1776).
ThemeData _tema() {
  final t = regemTheme();
  ButtonStyle? botao(ButtonStyle? b) => b?.copyWith(
      textStyle: WidgetStatePropertyAll((b.textStyle?.resolve(<WidgetState>{}) ?? const TextStyle()).copyWith(fontFamily: 'Roboto')));
  return t.copyWith(
    filledButtonTheme: FilledButtonThemeData(style: botao(t.filledButtonTheme.style)),
    outlinedButtonTheme: OutlinedButtonThemeData(style: botao(t.outlinedButtonTheme.style)),
  );
}

Future<void> _desenhar(WidgetTester t, Widget tela, {double largura = 412, double letra = 1.0}) async {
  t.view.physicalSize = Size(largura, 1200);
  t.view.devicePixelRatio = 1.0;
  t.platformDispatcher.textScaleFactorTestValue = letra;
  addTearDown(() {
    t.view.reset();
    t.platformDispatcher.clearTextScaleFactorTestValue();
  });
  await t.pumpWidget(MaterialApp(debugShowCheckedModeBanner: false, theme: _tema(), home: tela));
  await t.pump();
}

Future<PainelDoPrestador> _montar(
  WidgetTester t, {
  double largura = 412,
  double letra = 1.0,
  VoidCallback? aoAceitar,
  Duration Function()? cronometro,
}) async {
  final painel = PainelDoPrestador(cronometro: cronometro ?? () => Duration.zero);
  await _desenhar(
    t,
    Scaffold(body: SingleChildScrollView(child: CartaoDoPrestador(painel: painel, aoAceitar: aoAceitar))),
    largura: largura,
    letra: letra,
  );
  await painel.ler();
  await t.pump();
  return painel;
}

/// Tira a tela (o relógio de 1 segundo para com ela).
Future<void> _tirar(WidgetTester t) => t.pumpWidget(const SizedBox.shrink());

Future<void> _tocar(WidgetTester t, Finder onde) async {
  await t.tap(onde);
  await t.pump();
  await t.pump(const Duration(milliseconds: 50));
}

bool _ligado<T extends ButtonStyleButton>(WidgetTester t, String rotulo) =>
    t.widget<T>(find.ancestor(of: find.text(rotulo), matching: find.byType(T))).enabled;

/// O contraste (WCAG) da letra de um botão de texto, como ela é pintada, sobre o branco do cartão e das janelas.
double _contrasteNoBranco(WidgetTester t, String rotulo) {
  final letra = t.renderObject<RenderParagraph>(find.descendant(of: find.widgetWithText(TextButton, rotulo), matching: find.text(rotulo)));
  return 1.05 / (letra.text.style!.color!.computeLuminance() + 0.05);
}

/// O GPS que anota qualquer uso.
class _GpsEspiao extends GeolocatorPlatform {
  int usos = 0;
  @override
  Future<bool> isLocationServiceEnabled() async {
    usos++;
    return true;
  }

  @override
  Future<LocationPermission> checkPermission() async {
    usos++;
    return LocationPermission.deniedForever;
  }

  @override
  Future<Position> getCurrentPosition({LocationSettings? locationSettings}) async {
    usos++;
    throw StateError('o MEI disponível não lê a posição');
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(_carregarRoboto);
  setUp(() async {
    // ignore: invalid_use_of_visible_for_testing_member
    SharedPreferences.setMockInitialValues({'token': 'token-de-teste'});
    await Api.carregarToken();
  });

  group('as frases', () {
    test('a oferta, como no protótipo', () {
      expect(tituloDaOferta(oferta()), 'Pedido oferecido · #318');
      expect(ondeRetirar(oferta()), 'Retirar: Burger da Praça · Centro');
      expect(ondeEntregar(oferta()), 'Entregar: 1 endereço, bairro Jardim');
      expect(ondeEntregar(oferta(bairro: null)), 'Entregar: 1 endereço');
      expect(tituloDaOferta(oferta(numero: null)), 'Pedido oferecido');
      expect(textoDisponivel('Burger da Praça · Centro'),
          'Burger da Praça · Centro. De onde estiver, sem mandar a sua localização.');
      expect(textoDisponivel(null), 'De onde estiver, sem mandar a sua localização.');
      expect([tempoQueFalta(300), tempoQueFalta(247), tempoQueFalta(9), tempoQueFalta(-3)], ['5:00', '4:07', '0:09', '0:00']);
    });

    test('o fim de cada oferta; recusar e deixar vencer nunca têm efeito', () {
      expect(fimDaOferta(oferta(), disponivel: true), isNull);
      final aceita = fimDaOferta(oferta(situacao: 'aceita'), disponivel: true)!;
      expect(aceita.titulo, 'Você aceitou o #318');
      expect(aceita.detalhe, 'Retire na Burger da Praça · Centro. A sua localização vai à loja só durante a entrega.');
      expect(fimDaOferta(oferta(situacao: 'aceita', substituto: 'Rui Lima'), disponivel: true)!.detalhe,
          startsWith('Rui Lima vai no seu lugar. Retire na Burger da Praça'));
      final recusada = fimDaOferta(oferta(situacao: 'recusada'), disponivel: true)!;
      expect(recusada.titulo, 'Você recusou o #318');
      expect(recusada.detalhe, 'Sem efeito: você continua disponível para os próximos.');
      // Desligado: não diz que ele continua disponível.
      expect(fimDaOferta(oferta(situacao: 'recusada'), disponivel: false)!.detalhe, 'Sem efeito nenhum para você.');
      expect(fimDaOferta(oferta(situacao: 'vencida'), disponivel: true)!.titulo, 'O prazo para responder o #318 acabou');
      final cancelada = fimDaOferta(oferta(situacao: 'cancelada', motivo: 'O pedido foi cancelado.'), disponivel: true)!;
      expect(cancelada.titulo, 'A oferta do #318 acabou');
      expect(cancelada.detalhe, 'O pedido foi cancelado.');
    });
  });

  group('o estado', () {
    test('o tempo que falta conta da leitura, e a oferta nova avisa uma vez só', () async {
      final s = Servidor()..ofertas = [oferta(faltam: 100)];
      var corrido = const Duration(minutes: 7);
      final avisos = <String>[];
      final p = PainelDoPrestador(cronometro: () => corrido, aoOferecer: (o) => avisos.add('${o['id']}'));
      await comServidor(s, () async {
        await p.ler();
        expect(p.faltam(p.abertas.single), 100);
        corrido += const Duration(seconds: 40);
        expect(p.faltam(p.abertas.single), 60);
        corrido += const Duration(hours: 1);
        expect(p.faltam(p.abertas.single), 0);
        await p.ler();
        expect(avisos, ['of-1']);
        s.ofertas = [oferta(), oferta(id: 'of-2', numero: 319)];
        await p.ler();
        expect(avisos, ['of-1', 'of-2']);
      });
      p.dispose();
    });

    test('a leitura que saiu antes do toque não desfaz o toque', () async {
      final s = Servidor()..disponivel = false;
      final demorada = Completer<http.Response>();
      final p = PainelDoPrestador();
      await comServidor(s, () async {
        await p.ler();
        s.aoLer = () => demorada.future;
        final velha = p.ler();
        s.aoLer = null;
        expect(await p.ficarDisponivel(true), isNull);
        expect(p.disponivel, isTrue);
        demorada.complete(Servidor.json({...s.tela, 'disponivel': false}));
        await velha;
        expect(p.disponivel, isTrue);
      });
      p.dispose();
    });

    test('na internet lenta, a volta seguinte espera a leitura em curso', () async {
      final s = Servidor();
      final demorada = Completer<http.Response>();
      s.aoLer = () => demorada.future;
      final p = PainelDoPrestador();
      await comServidor(s, () async {
        final a = p.ler();
        final b = p.ler();
        demorada.complete(Servidor.json(s.tela));
        await Future.wait([a, b]);
        expect(s.chamadas, ['GET /entregador/ofertas']);
        expect(p.leu, isTrue);
      });
      p.dispose();
    });

    test('sem internet, a última leitura continua e a falha fica marcada', () async {
      final s = Servidor()..ofertas = [oferta()];
      final p = PainelDoPrestador();
      await comServidor(s, () async {
        await p.ler();
        s.aoLer = () => throw const SocketException('sem rede');
        await p.ler();
        expect(p.falhou, isTrue);
        expect(p.abertas, hasLength(1));
        s.aoLer = null;
        await p.ler();
        expect(p.falhou, isFalse);
      });
      p.dispose();
    });
  });

  group('o cartão', () {
    testWidgets('disponível e sem pedido: a chave, a loja, o aviso do app aberto e o que fazer', (t) async {
      final s = Servidor();
      await comServidor(s, () async {
        await _montar(t);
        expect(find.text('Disponível para pedidos'), findsOneWidget);
        expect(t.widget<SwitchListTile>(find.byType(SwitchListTile)).value, isTrue);
        expect(find.text('Burger da Praça · Centro. De onde estiver, sem mandar a sua localização.'), findsOneWidget);
        expect(find.text(textoSemPedido), findsOneWidget);
        expect(find.text(textoAppAberto), findsOneWidget);

        await _tocar(t, find.byType(Switch));
        expect(s.gravacoes, ['POST /entregador/disponivel {"disponivel":false}']);
        expect(find.text(textoDesligado), findsOneWidget);
        expect(find.text(textoSemPedido), findsNothing);
        expect(find.text(textoAppAberto), findsNothing);
      });
      await _tirar(t);
    });

    testWidgets('a leitura que falhou nunca vira "nenhum pedido", e a chave não mexe no que não foi lido', (t) async {
      final s = Servidor()..aoLer = () => throw const SocketException('sem rede');
      await comServidor(s, () async {
        await _montar(t);
        expect(find.text(textoNaoLiOfertas), findsOneWidget);
        expect(find.text(textoSemPedido), findsNothing);
        expect(t.widget<SwitchListTile>(find.byType(SwitchListTile)).onChanged, isNull);
      });
      await _tirar(t);
    });

    testWidgets('"Aceitar" manda só a resposta, mostra o que fazer e a tela inicial relê os pedidos', (t) async {
      final s = Servidor()..ofertas = [oferta()];
      var releu = 0;
      await comServidor(s, () async {
        await _montar(t, aoAceitar: () => releu++);
        for (final frase in [
          'Pedido oferecido · #318',
          'Responda em 5:00',
          'Retirar: Burger da Praça · Centro',
          'Entregar: 1 endereço, bairro Jardim',
          textoDaTaxa,
          textoRecusarSemEfeito,
        ]) {
          expect(find.text(frase), findsOneWidget, reason: frase);
        }
        expect(find.text('Quem vai'), findsNothing); // sem substituto indicado, não há o que escolher
        await _tocar(t, find.text('Aceitar'));
        expect(s.gravacoes, ['POST /entregador/ofertas/of-1/responder {"aceita":true}']);
        expect(find.text('Você aceitou o #318'), findsOneWidget);
        expect(find.text('Aceitar'), findsNothing);
        expect(releu, 1);
      });
      await _tirar(t);
    });

    testWidgets('"Recusar" não tem efeito: ele continua disponível e nada mais é relido', (t) async {
      final s = Servidor()..ofertas = [oferta()];
      var releu = 0;
      await comServidor(s, () async {
        await _montar(t, aoAceitar: () => releu++);
        await _tocar(t, find.text('Recusar'));
        expect(s.gravacoes, ['POST /entregador/ofertas/of-1/responder {"aceita":false}']);
        expect(find.text('Você recusou o #318'), findsOneWidget);
        expect(find.text('Sem efeito: você continua disponível para os próximos.'), findsOneWidget);
        expect(t.widget<SwitchListTile>(find.byType(SwitchListTile)).value, isTrue);
        expect(releu, 0);
      });
      await _tirar(t);
    });

    testWidgets('com substituto indicado, ele escolhe quem vai em cada pedido', (t) async {
      final s = Servidor()
        ..substituto = {'id': 'sub-1', 'nome': 'Rui Lima'}
        ..ofertas = [oferta()];
      await comServidor(s, () async {
        await _montar(t);
        ChoiceChip chip(String nome) => t.widget<ChoiceChip>(find.widgetWithText(ChoiceChip, nome));
        expect(find.textContaining('Este celular vai com'), findsNothing); // vai ele mesmo
        expect([chip('Eu').selected, chip('Rui Lima').selected], [true, false]);
        await _tocar(t, find.widgetWithText(ChoiceChip, 'Rui Lima'));
        expect(find.text(textoDoCelularComOSubstituto('Rui Lima')), findsOneWidget);
        expect([chip('Eu').selected, chip('Rui Lima').selected], [false, true]);
        await _tocar(t, find.text('Aceitar'));
        expect(s.gravacoes, ['POST /entregador/ofertas/of-1/responder {"aceita":true,"substitutoId":"sub-1"}']);
        expect(find.textContaining('Rui Lima vai no seu lugar.'), findsOneWidget);
      });
      await _tirar(t);
    });

    testWidgets('a recusa do servidor aparece com o motivo dele, e a tela mostra a oferta como ficou', (t) async {
      final s = Servidor()..ofertas = [oferta()];
      s.aoResponder = (id, _) {
        s.ofertas = [oferta(situacao: 'cancelada', motivo: 'A loja tirou a oferta.')];
        return Servidor.json({'code': 'OFERTA_FECHADA', 'message': 'A loja tirou a oferta deste pedido.'}, 409);
      };
      await comServidor(s, () async {
        await _montar(t);
        await _tocar(t, find.text('Aceitar'));
        expect(find.text('A loja tirou a oferta deste pedido.'), findsOneWidget);
        expect(find.text('A oferta do #318 acabou'), findsOneWidget);
        expect(find.text('Aceitar'), findsNothing);
      });
      await t.pump(const Duration(seconds: 5));
      await _tirar(t);
    });

    testWidgets('o aceite que a loja não pôde cumprir volta com o motivo, e não vira "você aceitou"', (t) async {
      final s = Servidor()..ofertas = [oferta()];
      var releu = 0;
      s.aoResponder = (id, _) {
        final ficou = oferta(situacao: 'cancelada', motivo: 'O cliente está alterando o pedido.');
        s.ofertas = [ficou];
        return Servidor.json({'oferta': ficou});
      };
      await comServidor(s, () async {
        await _montar(t, aoAceitar: () => releu++);
        await _tocar(t, find.text('Aceitar'));
        expect(find.text('O cliente está alterando o pedido.'), findsOneWidget);
        expect(find.textContaining('Você aceitou'), findsNothing);
        expect(releu, 0);
      });
      await _tirar(t);
    });

    testWidgets('sem internet na resposta: não diz que chegou, e ele pode tocar de novo', (t) async {
      final s = Servidor()..ofertas = [oferta()];
      s.aoResponder = (id, corpo) => throw const SocketException('sem rede');
      await comServidor(s, () async {
        await _montar(t);
        await _tocar(t, find.text('Aceitar'));
        expect(find.text(textoNaoChegou), findsOneWidget);
        expect(find.textContaining('Você aceitou'), findsNothing);
        expect(_ligado<FilledButton>(t, 'Aceitar'), isTrue);
        s.aoResponder = null;
        await t.pump(const Duration(seconds: 5));
        await t.pump(const Duration(seconds: 1));
        await _tocar(t, find.text('Aceitar'));
        expect(find.text('Você aceitou o #318'), findsOneWidget);
      });
      await _tirar(t);
    });

    testWidgets('enquanto manda, os dois botões esperam: o segundo toque não manda outra resposta', (t) async {
      final s = Servidor()..ofertas = [oferta()];
      final demorada = Completer<http.Response>();
      s.aoResponder = (id, corpo) => demorada.future;
      await comServidor(s, () async {
        await _montar(t);
        await _tocar(t, find.text('Aceitar'));
        expect(_ligado<FilledButton>(t, 'Enviando…'), isFalse);
        expect(_ligado<OutlinedButton>(t, 'Recusar'), isFalse);
        await _tocar(t, find.text('Recusar'));
        expect(s.gravacoes, hasLength(1));
        s.ofertas = [oferta(situacao: 'aceita')];
        demorada.complete(Servidor.json({'oferta': s.ofertas.single}));
        await t.pump();
        await t.pump();
        expect(find.text('Você aceitou o #318'), findsOneWidget);
      });
      await _tirar(t);
    });

    testWidgets('o tempo anda na tela e, no fim do prazo, os botões param', (t) async {
      final s = Servidor()..ofertas = [oferta(faltam: 70)];
      var corrido = Duration.zero;
      await comServidor(s, () async {
        await _montar(t, cronometro: () => corrido);
        expect(find.text('Responda em 1:10'), findsOneWidget);
        corrido = const Duration(seconds: 12);
        await t.pump(const Duration(seconds: 1));
        expect(find.text('Responda em 0:58'), findsOneWidget);
        corrido = const Duration(seconds: 71);
        await t.pump(const Duration(seconds: 1));
        expect(find.text(textoPrazoAcabou), findsOneWidget);
        expect(_ligado<FilledButton>(t, 'Aceitar'), isFalse);
        expect(_ligado<OutlinedButton>(t, 'Recusar'), isFalse);
      });
      await _tirar(t);
    });

    testWidgets('"Quem vai no meu lugar": manda só o nome, e tirar pede a confirmação', (t) async {
      final s = Servidor();
      await comServidor(s, () async {
        await _montar(t);
        expect(find.text('Ninguém indicado.'), findsOneWidget);
        expect(find.text(textoDosDocumentos), findsOneWidget);
        expect(_contrasteNoBranco(t, 'Indicar uma pessoa'), greaterThan(4.5));
        await t.tap(find.text('Indicar uma pessoa'));
        await t.pumpAndSettle();
        expect(_contrasteNoBranco(t, 'Cancelar'), greaterThan(4.5));
        // Nome curto demais: a janela diz, e nada sai.
        await t.enterText(find.byType(TextField), ' a ');
        await _tocar(t, find.widgetWithText(FilledButton, 'Indicar'));
        expect(find.text('Escreva o nome de quem vai no seu lugar.'), findsOneWidget);
        expect(s.gravacoes, isEmpty);
        await t.enterText(find.byType(TextField), '  Rui   Lima ');
        await t.tap(find.widgetWithText(FilledButton, 'Indicar'));
        await t.pumpAndSettle();
        expect(s.gravacoes, ['PUT /entregador/substituto {"nome":"Rui Lima"}']);
        expect(find.byType(AlertDialog), findsNothing);
        expect(find.text('Rui Lima'), findsOneWidget);

        expect(_contrasteNoBranco(t, 'Tirar a indicação'), greaterThan(4.5));
        await t.tap(find.text('Tirar a indicação'));
        await t.pumpAndSettle();
        expect(_contrasteNoBranco(t, 'Cancelar'), greaterThan(4.5));
        await t.tap(find.widgetWithText(TextButton, 'Cancelar'));
        await t.pumpAndSettle();
        expect(s.gravacoes, hasLength(1));
        await t.tap(find.text('Tirar a indicação'));
        await t.pumpAndSettle();
        await t.tap(find.widgetWithText(FilledButton, 'Tirar'));
        await t.pumpAndSettle();
        expect(s.gravacoes.last, 'DELETE /entregador/substituto');
        expect(find.text('Ninguém indicado.'), findsOneWidget);
      });
      await _tirar(t);
    });
  });

  group('no celular estreito', () {
    for (final largura in [320.0, 360.0, 412.0]) {
      for (final letra in [1.0, 1.3]) {
        testWidgets('${largura.toInt()} dp, letra ${(letra * 100).round()}%: os rótulos inteiros, numa linha só', (t) async {
          final s = Servidor()
            ..substituto = {'id': 'sub-1', 'nome': 'Maria Aparecida dos Santos Albuquerque'}
            ..ofertas = [oferta(), oferta(id: 'of-2', numero: 319, situacao: 'recusada')];
          await comServidor(s, () async {
            await _montar(t, largura: largura, letra: letra);
            for (final rotulo in ['Aceitar', 'Recusar', 'Tirar a indicação']) {
              _conferirRotulo(t, rotulo, '${largura.toInt()} dp, ${(letra * 100).round()}%');
            }
            // "Enviando…" ocupa o lugar do "Aceitar".
            final demorada = Completer<http.Response>();
            s.aoResponder = (id, corpo) => demorada.future;
            await _tocar(t, find.text('Aceitar'));
            _conferirRotulo(t, 'Enviando…', '${largura.toInt()} dp, ${(letra * 100).round()}%');
            demorada.complete(Servidor.json({'oferta': oferta(situacao: 'aceita')}));
            await t.pump();
            await t.pump();
          });
          await _tirar(t);
        });
      }
    }
  });

  group('na tela inicial', () {
    const conexao = EventChannel('dev.fluttercommunity.plus/connectivity_status');
    const metodoDaConexao = MethodChannel('dev.fluttercommunity.plus/connectivity');
    const avisos = MethodChannel('dexterous.com/flutter/local_notifications');

    // O app gerado com as opções trabalhistas; o último teste e o grupo de baixo são do app como ele vai hoje, sem elas.
    setUp(() => opcoesTrabalhistasNoTeste = true);
    tearDown(() => opcoesTrabalhistasNoTeste = false);

    Future<_GpsEspiao> abrir(WidgetTester t) async {
      final gps = _GpsEspiao();
      GeolocatorPlatform.instance = gps;
      // ignore: invalid_use_of_visible_for_testing_member
      LocationSender.reiniciarParaTeste();
      final m = t.binding.defaultBinaryMessenger;
      m.setMockStreamHandler(conexao, MockStreamHandler.inline(onListen: (_, sink) => sink.success(<String>['wifi'])));
      m.setMockMethodCallHandler(metodoDaConexao, (_) async => <String>['wifi']);
      m.setMockMethodCallHandler(avisos, (_) async => true);
      addTearDown(() {
        m.setMockStreamHandler(conexao, null);
        m.setMockMethodCallHandler(metodoDaConexao, null);
        m.setMockMethodCallHandler(avisos, null);
      });
      await _desenhar(t, const HomeScreen());
      for (var i = 0; i < 10; i++) {
        await t.pump(const Duration(milliseconds: 100));
      }
      return gps;
    }

    testWidgets('o MEI vê a disponibilidade e as ofertas no lugar da fila, e nada lê a posição', (t) async {
      final s = Servidor()..ofertas = [oferta()];
      await comServidor(s, () async {
        final gps = await abrir(t);
        expect(find.text('Elias Costa · MEI prestador'), findsOneWidget);
        expect(find.text('Disponível para pedidos'), findsOneWidget);
        expect(find.text('Pedido oferecido · #318'), findsOneWidget);
        expect(find.text('Entrar na fila'), findsNothing);
        expect(find.textContaining('Entre na fila'), findsNothing);
        await _tocar(t, find.byType(Switch).first);
        await _tocar(t, find.byType(Switch).first);
        expect(s.gravacoes, ['POST /entregador/disponivel {"disponivel":false}', 'POST /entregador/disponivel {"disponivel":true}']);
        // A volta de 8 s lê as ofertas, e não a fila.
        s.chamadas.clear();
        await t.pump(const Duration(seconds: 8));
        await t.pump();
        expect(s.chamadas, contains('GET /entregador/ofertas'));
        expect(s.chamadas, isNot(contains('GET /entregador/fila/estado')));
        expect(gps.usos, 0);
      });
      await _tirar(t);
    });

    testWidgets('os outros entregadores: a fila de sempre, sem ler oferta nenhuma', (t) async {
      final s = Servidor()..prestador = false;
      await comServidor(s, () async {
        await abrir(t);
        expect(find.text('Olá, Elias Costa'), findsOneWidget);
        expect(find.text('Entrar na fila'), findsOneWidget);
        expect(find.text('Disponível para pedidos'), findsNothing);
        await t.pump(const Duration(seconds: 25));
        await t.pump();
        expect(s.chamadas, contains('GET /entregador/fila/estado'));
        expect(s.chamadas.where((c) => c.contains('ofertas')), isEmpty);
      });
      await _tirar(t);
    });

    testWidgets('a loja mudou o vínculo com o app aberto: a tela acompanha nos dois sentidos', (t) async {
      final s = Servidor()..prestador = false;
      await comServidor(s, () async {
        await abrir(t);
        s.prestador = true;
        await t.pump(const Duration(seconds: 8));
        await t.pump();
        await t.pump();
        expect(find.text('Disponível para pedidos'), findsOneWidget);
        expect(find.text('Entrar na fila'), findsNothing);
        s.prestador = false;
        await t.pump(const Duration(seconds: 8));
        await t.pump();
        await t.pump();
        expect(find.text('Disponível para pedidos'), findsNothing);
        expect(find.text('Entrar na fila'), findsOneWidget);
      });
      await _tirar(t);
    });

    testWidgets('sem as opções trabalhistas, a tela do MEI não existe: diz o que fazer, e a fila volta quando a loja corrige', (t) async {
      opcoesTrabalhistasNoTeste = false;
      final s = Servidor()..ofertas = [oferta()];
      await comServidor(s, () async {
        final gps = await abrir(t);
        expect(find.text('Olá, Elias Costa'), findsOneWidget);
        expect(find.text(kFilaNaoLiberada), findsOneWidget);
        expect(find.text(kPedirALoja), findsOneWidget);
        expect(find.text('Nenhum pedido em rota.\nEscaneie o cupom do pedido.'), findsOneWidget);
        for (final texto in ['MEI', 'Disponível para pedidos', 'Pedido oferecido', 'Quem vai no meu lugar', 'Entrar na fila', 'Entre na fila']) {
          expect(find.textContaining(texto), findsNothing, reason: texto);
        }
        expect(find.byType(CartaoDoPrestador), findsNothing);
        await t.pump(const Duration(seconds: 25));
        await t.pump();
        expect(s.chamadas.where((c) => c.contains('ofertas')), isEmpty);
        expect(s.gravacoes, isEmpty);
        expect(gps.usos, 0);
        // A loja acertou o cadastro com o app aberto.
        s.prestador = false;
        await t.pump(const Duration(seconds: 8));
        await t.pump();
        expect(find.text('Entrar na fila'), findsOneWidget);
        expect(find.text(kFilaNaoLiberada), findsNothing);
        expect(find.text('Nenhum pedido em rota.\nEntre na fila e puxe ou escaneie os cupons.'), findsOneWidget);
      });
      await _tirar(t);
    });
  });

  group('o app sai sem as opções trabalhistas (decisão do dono, 25/12/2026)', () {
    test('a chave nasce desligada, e nada que gera o app a liga', () {
      expect(kOpcoesTrabalhistas, isFalse);
      expect(opcoesTrabalhistas, isFalse);
      final geram = [
        File('../.github/workflows/ios-entregador.yml'),
        ...Directory('ios/ci').listSync().whereType<File>(),
        ...Directory('ci').listSync().whereType<File>(),
        ...Directory('android').listSync().whereType<File>(),
        ...Directory('android/app').listSync().whereType<File>(),
      ].where((f) => RegExp(r'\.(yml|sh|kts|gradle|properties)$').hasMatch(f.path) && !f.path.endsWith('key.properties')).toList();
      expect(geram.length, greaterThanOrEqualTo(6), reason: 'não achei os arquivos que geram o app');
      for (final f in geram) {
        expect(f.readAsStringSync(), isNot(contains('OPCOES_TRABALHISTAS')), reason: f.path);
      }
    });

    test('a conferência do pacote procura textos que a tela do MEI escreve, sem acento, e um que todo pacote tem', () {
      final conferencia = File('ci/sem-opcoes-trabalhistas.sh').readAsStringSync();
      final textos = RegExp(r'^\s+"([^"]+)"\s*$', multiLine: true).allMatches(conferencia).map((m) => m[1]!).toList();
      expect(textos.length, greaterThanOrEqualTo(3));
      final daTela = File('lib/widgets/cartao_do_prestador.dart').readAsStringSync() + File('lib/screens/home_screen.dart').readAsStringSync();
      for (final texto in textos) {
        expect(daTela, contains(texto));
        expect(texto.codeUnits.every((c) => c < 128), isTrue, reason: '"$texto": o Dart guarda o acento fora do UTF-8, e a busca não acharia');
      }
      expect(conferencia, contains('CONTROLE="Entrar na fila"'));
      expect(File('lib/screens/home_screen.dart').readAsStringSync(), contains("'Entrar na fila'"));
      expect(File('ios/ci/conferir-o-app.sh').readAsStringSync(), contains('ci/sem-opcoes-trabalhistas.sh'));
    });
  });
}

/// Confere um rótulo: uma linha, nada cortado, dentro do botão, e a letra em pelo menos 70% da normal.
void _conferirRotulo(WidgetTester t, String rotulo, String onde) {
  final achado = find.text(rotulo);
  expect(achado, findsOneWidget, reason: '$onde: o botão "$rotulo" não apareceu');
  final p = t.renderObject<RenderParagraph>(achado);
  final umaLinha = (TextPainter(text: p.text, textDirection: TextDirection.ltr, textScaler: p.textScaler, maxLines: 1)..layout()).height;
  final texto = t.getRect(achado);
  final botao = t.getRect(find.ancestor(of: achado, matching: find.byWidgetPredicate((w) => w is ButtonStyleButton)).first);
  final naTela = texto.width / p.size.width * p.textScaler.scale(1);
  // ignore: avoid_print
  print('$onde · "$rotulo": botão ${botao.width.toStringAsFixed(1)} dp, texto ${texto.width.toStringAsFixed(1)} dp, '
      '${(naTela * 100).round()}% da letra normal');
  expect(p.size.height, lessThanOrEqualTo(umaLinha + 0.5), reason: '$onde: "$rotulo" quebrou em mais de uma linha');
  expect(p.didExceedMaxLines, isFalse, reason: '$onde: "$rotulo" foi cortado');
  expect(botao.inflate(0.5).contains(texto.topLeft) && botao.inflate(0.5).contains(texto.bottomRight), isTrue,
      reason: '$onde: "$rotulo" passou da borda do botão ($texto fora de $botao)');
  expect(naTela, greaterThanOrEqualTo(0.7), reason: '$onde: "$rotulo" encolheu demais para ler');
}
