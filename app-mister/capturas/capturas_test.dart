// CAPTURAS DAS TELAS DO MISTER: as telas de verdade (o código de lib/) com dados de demonstração, para conferir o desenho com os olhos.
//
// Fica FORA de test/ de propósito: o `flutter test` comum não roda isto. Para refazer as imagens:
//   flutter test capturas/capturas_test.dart
// Saída: capturas/saida/NN-nome.png (ou a pasta de PASTA_DAS_CAPTURAS), que não vai ao git.

import 'dart:async';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:regem_mister/telas/pin.dart';

import '../test/apoio/celular.dart';

final _saida = Platform.environment['PASTA_DAS_CAPTURAS'] ?? 'capturas/saida';

Future<void> _gravar(WidgetTester t, String nome) async {
  final vista = t.binding.renderViews.first;
  final camada = vista.debugLayer! as OffsetLayer;
  await t.runAsync(() async {
    final imagem = await camada.toImage(Offset.zero & t.view.physicalSize, pixelRatio: 2);
    final bytes = await imagem.toByteData(format: ui.ImageByteFormat.png);
    imagem.dispose();
    await Directory(_saida).create(recursive: true);
    await File('$_saida/$nome.png').writeAsBytes(bytes!.buffer.asUint8List());
  });
}

void main() {
  setUpAll(carregarRoboto);

  AppNoTeste app(WidgetTester t, {double largura = 360, double altura = 780, double letra = 1, ui.Brightness brilho = ui.Brightness.light}) {
    t.platformDispatcher
      ..textScaleFactorTestValue = letra
      ..platformBrightnessTestValue = brilho;
    addTearDown(t.platformDispatcher.clearAllTestValues);
    return AppNoTeste(t)..telaPadrao = Size(largura, altura);
  }

  testWidgets('a abertura', (t) async {
    final a = app(t);
    await a.abrir();
    await _gravar(t, '01-abertura');
    await a.fechar();
  });

  for (final (nome, brilho) in [('02-inicio-claro', ui.Brightness.light), ('03-inicio-escuro', ui.Brightness.dark)]) {
    testWidgets(nome, (t) async {
      final a = app(t, brilho: brilho);
      await a.entrar();
      await _gravar(t, nome);
      await a.fechar();
    });
  }

  testWidgets('a conversa', (t) async {
    final a = app(t);
    await a.entrar();
    a.servidor
      ..diz('Quanto vendi ontem?', daPessoa: true, peloWhatsapp: true)
      ..diz('Ontem entraram *R\$ 4.318,70* em 96 pedidos.\n\n• iFood: R\$ 1.902,10\n• Balcão: R\$ 2.416,60')
      ..diz('E o que vence amanhã?', daPessoa: true)
      ..diz('Uma conta: a *Distribuidora São Jorge*, de R\$ 1.240,00. Quer que eu prepare o lançamento?', mais: {
        'botoes': [
          {'id': 'b1', 'titulo': 'Preparar o lançamento'},
          {'id': 'b2', 'titulo': 'Agora não'},
        ],
      });
    await a.tocar(a.texto('Pedir ao Mister…'));
    await a.tocar('Ver a conversa');
    await a.esperar(const Duration(seconds: 1));
    await _gravar(t, '04-conversa');
    await a.fechar();
  });

  testWidgets('o PIN', (t) async {
    final a = app(t);
    await a.entrar();
    unawaited(abrirPin(a.estado.navegador.currentContext!, 'proposta:p1'));
    await a.esperar();
    await _gravar(t, '05-pin');
    await a.fechar();
  });

  testWidgets('320 dp com a letra em 200%', (t) async {
    final a = app(t, largura: 320, altura: 1400, letra: 2);
    await a.entrar();
    await _gravar(t, '06-320-letra-200');
    await a.fechar();
  });
}
