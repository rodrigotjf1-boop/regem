import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';
import 'package:regem_entregador/aviso_localizacao.dart';
import 'package:regem_entregador/bordas.dart';
import 'package:regem_entregador/location.dart';

// O app do entregador no alvo 36 da Play (12/2026): o serviço do GPS só sobe com o app na tela (Android 14+ derruba o
// app que sobe o serviço de localização em segundo plano sem a permissão "o tempo todo", que saiu do manifesto); o aviso
// em destaque vem antes do pedido de permissão do sistema; o fim das listas soma a barra de navegação (LIC-152).

/// O GPS do celular, no lugar do plugin: conta os pedidos de permissão, as leituras e os streams abertos.
class GpsFalso extends GeolocatorPlatform {
  LocationPermission permissao = LocationPermission.whileInUse;
  LocationPermission respostaDoPedido = LocationPermission.whileInUse;
  int pedidos = 0;
  int leituras = 0;
  int streams = 0;
  StreamController<Position>? stream;

  static final _aqui = Position(
    latitude: -22.9,
    longitude: -47.06,
    timestamp: DateTime(2026, 12, 11),
    accuracy: 5,
    altitude: 0,
    altitudeAccuracy: 0,
    heading: 0,
    headingAccuracy: 0,
    speed: 0,
    speedAccuracy: 0,
  );

  @override
  Future<bool> isLocationServiceEnabled() async => true;
  @override
  Future<LocationPermission> checkPermission() async => permissao;
  @override
  Future<LocationPermission> requestPermission() async {
    pedidos++;
    return permissao = respostaDoPedido;
  }

  @override
  Future<Position?> getLastKnownPosition({bool forceLocationManager = false}) async => null;
  @override
  Future<Position> getCurrentPosition({LocationSettings? locationSettings}) async {
    leituras++;
    return _aqui;
  }

  @override
  Stream<Position> getPositionStream({LocationSettings? locationSettings}) {
    streams++;
    stream = StreamController<Position>();
    return stream!.stream;
  }
}

/// Leva o app ao estado pedido pela mensagem do sistema, como o Android manda (o Flutter gera os passos do meio).
Future<void> irPara(AppLifecycleState alvo) async {
  await TestWidgetsFlutterBinding.instance.defaultBinaryMessenger.handlePlatformMessage(
    SystemChannels.lifecycle.name,
    SystemChannels.lifecycle.codec.encodeMessage(alvo.toString()),
    (_) {},
  );
  expect(TestWidgetsFlutterBinding.instance.lifecycleState, alvo);
}

Future<void> assentar() => pumpEventQueue(times: 50);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late GpsFalso gps;
  var avisos = 0;

  setUp(() async {
    gps = GpsFalso();
    GeolocatorPlatform.instance = gps;
    LocationSender.reiniciarParaTeste();
    avisos = 0;
    await irPara(AppLifecycleState.resumed);
  });
  tearDown(LocationSender.reiniciarParaTeste);

  test('com o app fora da tela o serviço do GPS não sobe: espera a volta e aí começa', () async {
    await irPara(AppLifecycleState.paused);
    await LocationSender.iniciar();
    await assentar();
    expect(gps.streams, 0);
    expect(gps.leituras, 0);

    await irPara(AppLifecycleState.resumed);
    await assentar();
    expect(gps.streams, 1);
    expect(gps.leituras, 1); // o pulso imediato
  });

  test('a entrega que acaba com o app fora da tela desfaz a espera: na volta, nada sobe', () async {
    await irPara(AppLifecycleState.paused);
    await LocationSender.iniciar();
    LocationSender.parar();
    await irPara(AppLifecycleState.resumed);
    await assentar();
    expect(gps.streams, 0);
  });

  test('sem permissão: o aviso vem antes do pedido do sistema; "Continuar" pede e o envio começa', () async {
    gps.permissao = LocationPermission.denied;
    LocationSender.avisoAntesDaPermissao = () async {
      avisos++;
      expect(gps.pedidos, 0, reason: 'o pedido do sistema só depois do aviso');
      return true;
    };
    await LocationSender.iniciar();
    await assentar();
    expect(avisos, 1);
    expect(gps.pedidos, 1);
    expect(gps.streams, 1);
  });

  test('"Agora não": não pede ao sistema, a volta automática não insiste, e um toque do entregador avisa de novo', () async {
    gps.permissao = LocationPermission.denied;
    LocationSender.avisoAntesDaPermissao = () async {
      avisos++;
      return false;
    };
    await LocationSender.iniciar();
    await LocationSender.iniciar(); // a volta de 30 s
    expect(avisos, 1);
    expect(gps.pedidos, 0);
    expect(gps.streams, 0);

    expect(await LocationSender.posicaoAtual(), isNull); // o toque em "Entrar na fila", "Rota"...
    expect(avisos, 2);
    expect(gps.pedidos, 0);
  });

  test('a volta automática e um toque ao mesmo tempo: um aviso e um pedido só; o parar() no meio não deixa o envio subir', () async {
    gps.permissao = LocationPermission.denied;
    final resposta = Completer<bool>();
    LocationSender.avisoAntesDaPermissao = () {
      avisos++;
      return resposta.future;
    };
    final automatico = LocationSender.iniciar();
    final toque = LocationSender.posicaoAtual();
    await assentar();
    expect(avisos, 1);
    LocationSender.parar(); // a entrega acabou com o aviso aberto
    resposta.complete(true);
    await automatico;
    expect(await toque, isNotNull);
    await assentar();
    expect(gps.pedidos, 1);
    expect(gps.streams, 0);
  });

  test('o stream que cai é reaberto na volta seguinte, sem um segundo pulso', () async {
    await LocationSender.iniciar();
    await assentar();
    expect(gps.streams, 1);
    expect(gps.leituras, 1);

    gps.stream!.addError(Exception('o provedor parou'));
    await assentar();
    await LocationSender.iniciar(); // a volta de 30 s
    await assentar();
    expect(gps.streams, 2);
    expect(gps.leituras, 1, reason: 'o pulso já estava rodando: não dispara outro');
  });

  testWidgets('o aviso de localização: o que diz, "Continuar" e "Agora não"; tocar fora não fecha', (t) async {
    // O leitor de tela ligado para conferir os títulos; desligado no fim do corpo (o teste confere antes do tearDown).
    final leitor = t.ensureSemantics();
    bool? resultado;
    await t.pumpWidget(MaterialApp(
      home: Builder(
        builder: (c) => TextButton(
          onPressed: () async => resultado = await mostrarAvisoDeLocalizacao(c),
          child: const Text('abrir'),
        ),
      ),
    ));
    await t.tap(find.text('abrir'));
    await t.pumpAndSettle();
    expect(find.text(tituloDoAvisoDeLocalizacao), findsOneWidget);
    // As duas formas separadas (ERR-1781): o envio contínuo, com a tela apagada, e as leituras de uma vez no toque.
    expect(find.text(rotuloDuranteAsEntregas), findsOneWidget);
    expect(find.textContaining('inclusive com a tela apagada ou o app em segundo plano'), findsOneWidget);
    expect(find.textContaining('"Entrega em andamento"'), findsOneWidget);
    expect(find.text(rotuloUmaVezNoToque), findsOneWidget);
    expect(find.textContaining('uma única vez quando você entra na fila da loja'), findsOneWidget);
    expect(find.textContaining('conclui uma entrega sem código'), findsOneWidget);
    expect(find.text(textoForaDessesMomentos), findsOneWidget);
    expect(find.textContaining('Fora das entregas, a sua localização não é enviada'), findsNothing,
        reason: 'a frase antiga negava a leitura da fila, que acontece fora de qualquer entrega');
    expect(find.text(rodapeDoAvisoDeLocalizacao), findsOneWidget);
    // O nome de cada parte é anunciado como título pelo leitor de tela.
    expect(t.getSemantics(find.text(rotuloDuranteAsEntregas)), isSemantics(label: rotuloDuranteAsEntregas, isHeader: true));
    expect(t.getSemantics(find.text(rotuloUmaVezNoToque)), isSemantics(label: rotuloUmaVezNoToque, isHeader: true));

    await t.tapAt(const Offset(5, 5));
    await t.pumpAndSettle();
    expect(find.text(tituloDoAvisoDeLocalizacao), findsOneWidget);

    await t.tap(find.text('Continuar'));
    await t.pumpAndSettle();
    expect(resultado, isTrue);

    await t.tap(find.text('abrir'));
    await t.pumpAndSettle();
    await t.tap(find.text('Agora não'));
    await t.pumpAndSettle();
    expect(resultado, isFalse);
    leitor.dispose();
  });

  testWidgets('o fim da lista soma a barra de navegação de 3 botões (medida pela VIEW — LIC-152)', (t) async {
    final dpr = t.view.devicePixelRatio;
    t.view.padding = FakeViewPadding(bottom: 48 * dpr);
    t.view.viewPadding = FakeViewPadding(bottom: 48 * dpr);
    addTearDown(t.view.reset);
    late EdgeInsets lista;
    late EdgeInsets comBotao;
    await t.pumpWidget(MaterialApp(
      home: Scaffold(
        appBar: AppBar(title: const Text('Entregas')),
        body: Builder(builder: (c) {
          lista = respiroDaLista(c);
          comBotao = respiroDaLista(c, fimExtra: 72);
          return const SizedBox.shrink();
        }),
      ),
    ));
    expect(lista, const EdgeInsets.fromLTRB(16, 16, 16, 16 + 48));
    expect(comBotao.bottom, 16 + 72 + 48);

    // navegação por gestos curta: só o respiro de sempre
    t.view.padding = FakeViewPadding.zero;
    t.view.viewPadding = FakeViewPadding.zero;
    await t.pump();
    expect(lista.bottom, 16);
  });
}
