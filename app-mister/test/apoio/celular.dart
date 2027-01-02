// O CELULAR DE MENTIRA: a chave, a digital, os links e o tamanho da tela, para os testes que usam o app inteiro.

import 'dart:io';
import 'dart:math' show max, min;

import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:regem_mister/celular.dart';
import 'package:regem_mister/chave.dart';
import 'package:regem_mister/escrita.dart';
import 'package:regem_mister/estado.dart';
import 'package:regem_mister/main.dart';

import 'servidor_falso.dart';

class ChaveFalsa implements ChaveDoAparelho {
  String? guardada;
  int criadas = 0;
  bool apagada = false;
  @override
  Future<String?> publica() async => guardada;
  @override
  Future<String> criar() async => guardada = 'publica-${++criadas}';
  @override
  Future<String> assinar(String texto) async => guardada == null ? throw PlatformException(code: 'SEM_CHAVE') : 'assinado:$texto';
  @override
  Future<void> apagar() async {
    guardada = null;
    apagada = true;
  }
}

class CelularFalso implements Celular {
  bool temDedo = false;
  RespostaDaDigital resposta = RespostaDaDigital.reconheceu;
  int pedidosDeDigital = 0;
  final links = <Uri>[];
  final pdfs = <String, Uint8List>{};
  bool temLeitorDePdf = true, comPin = false, escondido = false;
  @override
  Future<bool> temDigital() async => temDedo;
  @override
  Future<RespostaDaDigital> pedirDigital(String motivo) async {
    pedidosDeDigital++;
    return resposta;
  }

  @override
  Future<bool> abrirLink(Uri link) async {
    links.add(link);
    return true;
  }

  @override
  Future<bool> abrirPdf(String nome, Uint8List bytes) async {
    pdfs[nome] = bytes;
    return temLeitorDePdf;
  }

  @override
  Future<void> apagarArquivos() async => pdfs.clear();
  @override
  Future<void> telaComPin(bool ligado) async => comPin = ligado;
  @override
  Future<void> esconderNosRecentes(bool ligado) async => escondido = ligado;
  @override
  Future<String> nome() async => 'Samsung SM-A155M';
}

/// O app inteiro contra o Regem de mentira.
class AppNoTeste {
  final WidgetTester t;
  final servidor = ServidorFalso();
  final chave = ChaveFalsa();
  final celular = CelularFalso();
  late Estado estado;

  /// Um dia fixo: "amanhã", "ontem" e o ano escrito não podem depender do dia em que o teste roda.
  DateTime relogio = DateTime.utc(2027, 1, 2, 17, 5);
  AppNoTeste(this.t) {
    FlutterSecureStorage.setMockInitialValues({});
    agora = () => relogio;
    servidor.lidoEm = relogio;
  }

  /// Alta de propósito: a lista só desenha o que aparece, e no fluxo se confere o conteúdo (a altura de verdade é da varredura).
  Size telaPadrao = const Size(360, 1700);

  /// Abre o app (ou abre de novo, com o que ficou guardado no celular).
  Future<void> abrir() async {
    t.view.physicalSize = telaPadrao;
    t.view.devicePixelRatio = 1.0;
    addTearDown(t.view.reset);
    addTearDown(() => agora = DateTime.now);
    estado = Estado(chave: chave, celular: celular, cliente: servidor.cliente);
    await t.pumpWidget(AppDoMister(key: UniqueKey(), estado: estado));
    await esperar();
  }

  Future<void> fechar() async {
    await t.pumpWidget(const SizedBox.shrink());
    await t.pump(const Duration(seconds: 1));
  }

  /// Deixa os pedidos irem e voltarem e as animações acabarem, sem depender de o app parar: a conversa relê sozinha.
  Future<void> esperar([Duration mais = Duration.zero]) async {
    if (mais > Duration.zero) await t.pump(mais);
    for (var i = 0; i < 12; i++) {
      await t.pump(const Duration(milliseconds: 60));
    }
  }

  Finder texto(String s) => find.textContaining(s, findRichText: true);

  Future<void> tocar(Object oQue) async {
    final f = oQue is Finder ? oQue : find.text(oQue as String);
    await t.ensureVisible(f.first);
    await t.pump(const Duration(milliseconds: 50));
    await t.tap(f.first);
    await esperar();
  }

  Future<void> escrever(Finder campo, String texto) async {
    await t.enterText(campo, texto);
    await esperar();
  }

  /// O caminho inteiro da entrada, do número ao app aberto.
  Future<void> entrar({bool ate = true}) async {
    await abrir();
    await tocar('Entrar com o meu celular');
    await escrever(find.byType(TextField), '21999990000');
    await tocar('Receber o código');
    await escrever(find.byType(TextField), kCodigoCerto);
  }

  void ve(String s) => expect(texto(s), findsWidgets, reason: 'devia mostrar "$s"');
  void naoVe(String s) => expect(texto(s), findsNothing, reason: 'não devia mostrar "$s"');
}

// -------------------------------------------------------------------- a medida

/// A Roboto que vem com o Flutter: sem ela, o teste desenha cada letra como uma caixa, mais larga que qualquer letra de verdade.
Future<void> carregarRoboto() async {
  final candidatas = [
    if (Platform.environment['FLUTTER_ROOT'] != null) '${Platform.environment['FLUTTER_ROOT']}/bin/cache/artifacts/material_fonts',
    '${File(Platform.resolvedExecutable).parent.parent.parent.path}/material_fonts',
  ];
  final pasta = candidatas.firstWhere((c) => File('$c/roboto-regular.ttf').existsSync());
  Future<ByteData> ler(String nome) async => ByteData.sublistView(await File('$pasta/$nome').readAsBytes());
  final roboto = FontLoader('Roboto');
  for (final p in ['regular', 'medium', 'bold', 'black']) {
    roboto.addFont(ler('roboto-$p.ttf'));
  }
  await roboto.load();
  await (FontLoader('MaterialIcons')..addFont(ler('materialicons-regular.otf'))).load();
}

/// Todo texto da tela: dentro dela, sem corte e sem palavra partida entre duas linhas. O espaço que não quebra conta como parte da palavra;
/// o hífen e a barra são lugar de quebrar.
List<String> textosComDefeito(WidgetTester t, {Set<String> podemEncurtar = const {}}) {
  final largura = t.view.physicalSize.width / t.view.devicePixelRatio;
  final defeitos = <String>[];
  final textos = find.byWidgetPredicate((w) => w is RichText).evaluate().map((e) => e.renderObject).whereType<RenderParagraph>().where((p) => p.attached && p.hasSize);
  for (final p in textos) {
    final texto = p.text.toPlainText(includeSemanticsLabels: false, includePlaceholders: false);
    if (texto.trim().isEmpty) continue;
    final lugar = MatrixUtils.transformRect(p.getTransformTo(null), Offset.zero & p.size);
    if (lugar.left < -0.5 || lugar.right > largura + 0.5) defeitos.add('"$texto" saiu da tela ($lugar)');
    if (p.didExceedMaxLines) {
      if (!podemEncurtar.contains(texto)) defeitos.add('"$texto" foi cortado');
      continue;
    }
    // O endereço de uma página é a única coisa que pode quebrar em qualquer lugar.
    final enderecos = [for (final m in RegExp(r'https?://\S+').allMatches(texto)) m];
    for (final m in RegExp('[^ \n/-]+[/-]?').allMatches(texto)) {
      if (enderecos.any((e) => m.start >= e.start && m.end <= e.end)) continue;
      // Outra linha = o meio do pedaço desceu mais de meia altura (o negrito ao lado do texto comum muda o meio só um pouco).
      final caixas = p.getBoxesForSelection(TextSelection(baseOffset: m.start, extentOffset: m.end));
      if (caixas.isEmpty) continue;
      final meios = [for (final b in caixas) (b.top + b.bottom) / 2];
      if (meios.reduce(max) - meios.reduce(min) > (caixas.first.bottom - caixas.first.top) / 2) defeitos.add('"${m[0]}" partiu entre duas linhas em "$texto"');
    }
  }
  return defeitos;
}
