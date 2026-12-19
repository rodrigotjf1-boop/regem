import 'package:material_ui/material_ui.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:regem_entregador/aviso_localizacao.dart';
import 'package:regem_entregador/screens/login_screen.dart';
import 'package:regem_entregador/widgets/link_da_politica.dart';

// A POLÍTICA DE PRIVACIDADE DENTRO DO APP (12/12/2026): a Play exige o link no campo do Play Console E dentro do próprio
// app (política "Dados do usuário"). Fica na entrada, no fim da tela inicial e no aviso da localização; abre no navegador
// a mesma página do site que a ficha da Play aponta.

void main() {
  late List<Uri> abertos;
  late Future<bool> Function(Uri) original;

  setUp(() {
    abertos = [];
    original = AbrirPolitica.link;
    AbrirPolitica.link = (u) async {
      abertos.add(u);
      return true;
    };
  });
  tearDown(() => AbrirPolitica.link = original);

  void celular(WidgetTester t, {double largura = 360, double letra = 1.0}) {
    t.view.physicalSize = Size(largura, 760);
    t.view.devicePixelRatio = 1.0;
    t.platformDispatcher.textScaleFactorTestValue = letra;
    addTearDown(() {
      t.view.reset();
      t.platformDispatcher.clearTextScaleFactorTestValue();
    });
  }

  testWidgets('na entrada: "Política de privacidade" abre a página do site', (t) async {
    celular(t);
    await t.pumpWidget(const MaterialApp(home: LoginScreen()));
    await t.ensureVisible(find.text(kRotuloDaPolitica));
    await t.tap(find.text(kRotuloDaPolitica));
    await t.pump();
    expect(abertos.map((u) => '$u'), [kEnderecoDaPolitica]);
    expect(kEnderecoDaPolitica, 'https://app.dmsregem.com/privacidade'); // o mesmo endereço do campo do Play Console
  });

  testWidgets('no aviso da localização: o link abre a política e o aviso continua aberto, sem responder por ele', (t) async {
    celular(t);
    bool? resposta;
    await t.pumpWidget(MaterialApp(
      home: Scaffold(
        body: Builder(
          builder: (c) => TextButton(
            onPressed: () async => resposta = await mostrarAvisoDeLocalizacao(c),
            child: const Text('abrir'),
          ),
        ),
      ),
    ));
    await t.tap(find.text('abrir'));
    await t.pumpAndSettle();
    await t.ensureVisible(find.text(kRotuloDaPolitica));
    await t.tap(find.text(kRotuloDaPolitica));
    await t.pumpAndSettle();
    expect(abertos.map((u) => '$u'), [kEnderecoDaPolitica]);
    expect(find.text(tituloDoAvisoDeLocalizacao), findsOneWidget);
    expect(resposta, isNull);
    await t.tap(find.text('Continuar'));
    await t.pumpAndSettle();
    expect(resposta, isTrue);
  });

  testWidgets('celular sem navegador: o aviso diz onde ler, e a entrada continua', (t) async {
    celular(t);
    AbrirPolitica.link = (u) async => throw PlatformException(code: 'ACTIVITY_NOT_FOUND');
    await t.pumpWidget(const MaterialApp(home: LoginScreen()));
    await t.ensureVisible(find.text(kRotuloDaPolitica));
    await t.tap(find.text(kRotuloDaPolitica));
    await t.pump();
    await t.pump(const Duration(milliseconds: 300));
    expect(find.text(kAvisoSemNavegador), findsOneWidget);
    expect(find.text('Entrar'), findsOneWidget);
  });

  testWidgets('o rótulo fica numa linha e dentro do botão em 320, 360 e 412 dp, com a letra normal e a 130%', (t) async {
    for (final largura in [320.0, 360.0, 412.0]) {
      for (final letra in [1.0, 1.3]) {
        final onde = '${largura.toInt()} dp, letra ${(letra * 100).round()}%';
        celular(t, largura: largura, letra: letra);
        await t.pumpWidget(const MaterialApp(home: LoginScreen()));
        await t.ensureVisible(find.text(kRotuloDaPolitica));
        await t.pump();
        final achado = find.text(kRotuloDaPolitica);
        final p = t.renderObject<RenderParagraph>(achado);
        final umaLinha =
            (TextPainter(text: p.text, textDirection: TextDirection.ltr, textScaler: p.textScaler, maxLines: 1)..layout()).height;
        expect(p.size.height, lessThanOrEqualTo(umaLinha + 0.5), reason: '$onde: o rótulo quebrou em mais de uma linha');
        expect(p.didExceedMaxLines, isFalse, reason: '$onde: o rótulo foi cortado');
        final texto = t.getRect(achado);
        final botao = t.getRect(find.ancestor(of: achado, matching: find.byWidgetPredicate((w) => w is ButtonStyleButton)).first);
        expect(botao.inflate(0.5).contains(texto.topLeft) && botao.inflate(0.5).contains(texto.bottomRight), isTrue,
            reason: '$onde: o rótulo passou da borda do botão ($texto fora de $botao)');
        await t.pumpWidget(const SizedBox.shrink());
      }
    }
  });
}
