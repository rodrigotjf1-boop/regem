// AS TELAS NO CELULAR ESTREITO, para os testes que medem: 320, 360 e 412 dp, com a letra normal e a 130%, na fonte do Android (a Roboto
// que vem com o Flutter). Sem ela, o motor de teste desenha cada letra como uma caixa de 1 em, mais larga que qualquer letra de verdade.

import 'dart:io';

import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'package:regem_atendimento/tema.dart';

const larguras = [320.0, 360.0, 412.0];
const letras = [1.0, 1.3];

/// A pasta das fontes que vêm com o Flutter (`bin/cache/artifacts/material_fonts`), achada pela raiz do Flutter ou pelo
/// próprio executável do teste (`.../artifacts/engine/<plataforma>/flutter_tester`).
Directory _pastaDasFontes() {
  final candidatas = <String>[
    if (Platform.environment['FLUTTER_ROOT'] != null) '${Platform.environment['FLUTTER_ROOT']}/bin/cache/artifacts/material_fonts',
    '${File(Platform.resolvedExecutable).parent.parent.parent.path}/material_fonts',
  ];
  for (final c in candidatas) {
    if (File('$c/roboto-regular.ttf').existsSync()) return Directory(c);
  }
  throw StateError('Não achei a Roboto do Flutter (material_fonts). Procurei em: ${candidatas.join(' | ')}');
}

Future<void> carregarRoboto() async {
  final pasta = _pastaDasFontes().path;
  final l = FontLoader('Roboto');
  for (final p in ['regular', 'medium', 'bold', 'black']) {
    final bytes = await File('$pasta/roboto-$p.ttf').readAsBytes();
    l.addFont(Future.value(ByteData.sublistView(bytes)));
  }
  await l.load();
}

/// O tema do app com a família escrita nos botões e no título da barra: no celular, o texto sem família sai na fonte do
/// sistema (Roboto); no motor de teste, sai em caixas (ERR-1776). Tamanho e peso das letras ficam os do tema.
ThemeData temaComRoboto() {
  final t = temaRegem();
  TextStyle comFamilia(TextStyle? s) => (s ?? const TextStyle()).copyWith(fontFamily: 'Roboto');
  ButtonStyle? botao(ButtonStyle? b) => b?.copyWith(textStyle: WidgetStatePropertyAll(comFamilia(b.textStyle?.resolve(<WidgetState>{}))));
  return t.copyWith(
    appBarTheme: t.appBarTheme.copyWith(titleTextStyle: comFamilia(t.appBarTheme.titleTextStyle)),
    filledButtonTheme: FilledButtonThemeData(style: botao(t.filledButtonTheme.style)),
    outlinedButtonTheme: OutlinedButtonThemeData(style: botao(t.outlinedButtonTheme.style)),
    textButtonTheme: TextButtonThemeData(style: botao(t.textButtonTheme.style)),
  );
}

/// Desenha [tela] numa tela de [largura] dp com a letra em [letra] (1.0 = normal).
Future<void> desenhar(WidgetTester t, Widget tela, {required double largura, double letra = 1.0, double altura = 760}) async {
  t.view.physicalSize = Size(largura, altura);
  t.view.devicePixelRatio = 1.0;
  t.view.padding = FakeViewPadding.zero;
  t.view.viewPadding = FakeViewPadding.zero;
  t.platformDispatcher.textScaleFactorTestValue = letra;
  await t.pumpWidget(MaterialApp(debugShowCheckedModeBanner: false, theme: temaComRoboto(), home: tela));
  await t.pump(const Duration(milliseconds: 50));
}

Future<void> desmontar(WidgetTester t) async {
  await t.pumpWidget(const SizedBox.shrink());
  t.view.reset();
  t.platformDispatcher.clearTextScaleFactorTestValue();
}

/// Roda [conferir] em cada largura e tamanho de letra.
Future<void> emCadaCelular(WidgetTester t, String oQue, Widget Function() tela, void Function(String onde) conferir, {double altura = 760}) async {
  for (final largura in larguras) {
    for (final letra in letras) {
      await desenhar(t, tela(), largura: largura, letra: letra, altura: altura);
      conferir('$oQue em ${largura.toInt()} dp, letra ${(letra * 100).round()}%');
      expect(t.takeException(), isNull);
      await desmontar(t);
    }
  }
}

/// Todo texto da tela: dentro dela, sem palavra partida entre duas linhas e sem corte — só o que está em [podeCortar] leva reticências.
/// O espaço que não quebra ("12 pedidos", "R$ 30,00") conta como parte da palavra; o hífen é lugar de quebrar.
void conferirTextos(WidgetTester t, String onde, {Set<String> podeCortar = const {}}) {
  final largura = t.view.physicalSize.width / t.view.devicePixelRatio;
  final textos = find.byWidgetPredicate((w) => w is RichText).evaluate().map((e) => e.renderObject).whereType<RenderParagraph>().where((p) => p.attached && p.hasSize);
  var quantos = 0;
  for (final p in textos) {
    final texto = p.text.toPlainText(includeSemanticsLabels: false, includePlaceholders: false);
    if (texto.trim().isEmpty) continue;
    quantos++;
    final lugar = MatrixUtils.transformRect(p.getTransformTo(null), Offset.zero & p.size);
    expect(lugar.left >= -0.5 && lugar.right <= largura + 0.5, isTrue, reason: '$onde: "$texto" saiu da tela ($lugar)');
    expect(p.didExceedMaxLines, podeCortar.contains(texto) ? anything : isFalse, reason: '$onde: "$texto" foi cortado');
    if (p.didExceedMaxLines) continue;
    for (final m in RegExp('[^ \n-]+-?').allMatches(texto)) {
      final linhas = p.getBoxesForSelection(TextSelection(baseOffset: m.start, extentOffset: m.end)).map((b) => (b.bottom / 6).round()).toSet();
      expect(linhas.length, lessThanOrEqualTo(1), reason: '$onde: "${m[0]}" partiu entre duas linhas em "$texto"');
    }
  }
  expect(quantos, greaterThan(0), reason: '$onde: nenhum texto na tela');
}
