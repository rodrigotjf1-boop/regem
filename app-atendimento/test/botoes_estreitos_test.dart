// OS BOTÕES CABEM NO CELULAR ESTREITO: o cabeçalho do caso, as abas e a presença da fila, o filtro, o recado ao entregador e o
// teclado do PIN.
//
// O botão do Material 3 põe 24 dp de margem de cada lado do rótulo. Com a letra 15 do tema, num botão de 78 a 107 dp (a
// barra do caso numa tela de 360 dp) ou de 95 dp (a tecla do PIN), o rótulo quebrava em duas linhas ("Resolve / r",
// "Apaga / r") ou era cortado ("Aguarda") — no celular de verdade, e não só no teste.
//
// Aqui as duas telas são desenhadas na largura de celulares reais (320, 360 e 412 dp) e com a letra aumentada (130%), na
// fonte do Android (a Roboto que vem com o Flutter). Sem ela, o motor de teste desenha cada letra como uma caixa de 1 em,
// mais larga que qualquer letra de verdade. Para cada rótulo, o teste confere:
//   - uma linha só (não quebrou);
//   - nada cortado (o texto não passou do limite de linhas);
//   - o texto inteiro dentro do botão;
//   - a letra legível: encolhe para caber, mas na tela nunca fica abaixo de 70% do tamanho normal do tema.

import 'dart:async';
import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'package:regem_atendimento/api.dart';
import 'package:regem_atendimento/modelo.dart';
import 'package:regem_atendimento/tema.dart';
import 'package:regem_atendimento/entregador_do_caso.dart';
import 'package:regem_atendimento/fila.dart';
import 'package:regem_atendimento/rascunhos.dart';
import 'package:regem_atendimento/telas/abas_da_fila.dart';
import 'package:regem_atendimento/telas/caso.dart';
import 'package:regem_atendimento/telas/folha_do_entregador.dart';
import 'package:regem_atendimento/telas/folha_do_filtro.dart';
import 'package:regem_atendimento/telas/link_da_politica.dart';
import 'package:regem_atendimento/telas/mudar_o_nivel.dart';
import 'package:regem_atendimento/telas/parear.dart';
import 'package:regem_atendimento/telas/pin.dart';
import 'package:regem_atendimento/telas/topo_da_fila.dart';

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

Future<void> _carregarRoboto() async {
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
ThemeData _temaComRoboto() {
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

const _sessao = Sessao(
  token: 'token-de-teste',
  colaboradorId: 'eu',
  nome: 'Pessoa de teste',
  categoria: 'gerente',
  unidadeId: 'loja',
  loja: 'Loja de teste',
  aparelho: 'Celular de teste',
);

/// Um caso do cardápio (sem conversa do WhatsApp e fora da plataforma: as ações aparecem).
Caso _caso({required String situacao, String? responsavelId, String? pedidoStatus}) => Caso({
      'id': 'caso-estreito',
      'tipo': 'erro',
      'canal': 'cardapio',
      'cliente': 'Cliente de teste',
      'pedidoNumero': 101,
      'pedidoStatus': pedidoStatus,
      'mensagem': 'Faltou um item do pedido.',
      'prioridade': 'normal',
      'situacao': situacao,
      'responsavelId': responsavelId,
      'criadoEm': DateTime.now().toUtc().toIso8601String(),
      'triagem': {'nivel': 3, 'porque': 'Item faltando, errado, frio ou derramado depois da entrega', 'sinais': <Object>[]},
      'detalhe': <String, dynamic>{},
    });

/// Desenha [tela] numa tela de [largura] dp com a letra em [letra] (1.0 = normal).
Future<void> _desenhar(WidgetTester t, Widget tela, {required double largura, double letra = 1.0}) async {
  t.view.physicalSize = Size(largura, 760);
  t.view.devicePixelRatio = 1.0;
  t.view.padding = FakeViewPadding.zero;
  t.view.viewPadding = FakeViewPadding.zero;
  t.platformDispatcher.textScaleFactorTestValue = letra;
  await t.pumpWidget(MaterialApp(debugShowCheckedModeBanner: false, theme: _temaComRoboto(), home: tela));
  await t.pump(const Duration(milliseconds: 50));
}

Future<void> _desmontar(WidgetTester t) async {
  await t.pumpWidget(const SizedBox.shrink());
  t.view.reset();
  t.platformDispatcher.clearTextScaleFactorTestValue();
}

/// Confere um rótulo: uma linha, nada cortado, dentro do botão e a letra em pelo menos 70%. [noBotao] separa o rótulo de
/// um texto igual fora do botão (o título "Mudar o nível" da folha).
void _conferirRotulo(WidgetTester t, String rotulo, String onde, {Type? noBotao}) {
  final achado = noBotao == null ? find.text(rotulo) : find.descendant(of: find.byType(noBotao), matching: find.text(rotulo));
  expect(achado, findsOneWidget, reason: '$onde: o botão "$rotulo" não apareceu');
  final p = t.renderObject<RenderParagraph>(achado);
  final umaLinha = (TextPainter(text: p.text, textDirection: TextDirection.ltr, textScaler: p.textScaler, maxLines: 1)..layout()).height;
  final texto = t.getRect(achado); // na tela, já com a escala de quem encolhe o texto
  // O botão do Material ou a parte tocável feita à mão (a aba da fila).
  final botao = t.getRect(find.ancestor(of: achado, matching: find.byWidgetPredicate((w) => w is ButtonStyleButton || (w is InkWell && w.key != null))).first);
  final escala = texto.width / p.size.width;
  // O tamanho na tela comparado ao NORMAL do tema: com a letra em 130%, encolher até 0,77 ainda deixa a letra no normal.
  final naTela = escala * p.textScaler.scale(1);
  // ignore: avoid_print
  print('$onde · "$rotulo": botão ${botao.width.toStringAsFixed(1)} dp, texto ${texto.width.toStringAsFixed(1)} dp '
      '(escala ${escala.toStringAsFixed(2)}; na tela, ${(naTela * 100).round()}% da letra normal), '
      '${p.size.height.toStringAsFixed(1)} de altura (1 linha = ${umaLinha.toStringAsFixed(1)})');
  expect(p.size.height, lessThanOrEqualTo(umaLinha + 0.5), reason: '$onde: "$rotulo" quebrou em mais de uma linha');
  expect(p.didExceedMaxLines, isFalse, reason: '$onde: "$rotulo" foi cortado');
  expect(botao.inflate(0.5).contains(texto.topLeft) && botao.inflate(0.5).contains(texto.bottomRight), isTrue,
      reason: '$onde: "$rotulo" passou da borda do botão ($texto fora de $botao)');
  expect(naTela, greaterThanOrEqualTo(0.7),
      reason: '$onde: "$rotulo" encolheu demais para ler (${(naTela * 100).round()}% da letra normal)');
}

const _larguras = [320.0, 360.0, 412.0];
const _letras = [1.0, 1.3];

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUpAll(_carregarRoboto);

  setUp(() {
    FlutterSecureStorage.setMockInitialValues({});
    Api.sessao = _sessao;
    Api.terminalId = 'terminal-de-teste';
    Api.segredo = 'segredo-de-teste';
    // Nenhuma chamada sai do teste: o que a tela pedir volta vazio.
    Api.cliente = MockClient((_) async => http.Response('{}', 200, headers: {'content-type': 'application/json'}));
  });

  tearDown(() {
    Api.cliente = http.Client();
    Api.sessao = null;
    Api.terminalId = null;
    Api.segredo = null;
  });

  /// Roda [conferir] em cada largura e tamanho de letra.
  Future<void> emCadaCelular(WidgetTester t, String oQue, Widget Function() tela, void Function(String onde) conferir) async {
    for (final largura in _larguras) {
      for (final letra in _letras) {
        await _desenhar(t, tela(), largura: largura, letra: letra);
        conferir('$oQue em ${largura.toInt()} dp, letra ${(letra * 100).round()}%');
        expect(t.takeException(), isNull);
        await _desmontar(t);
      }
    }
  }

  testWidgets('o cabeçalho do caso: Assumir, Retomar e Resolver cabem', (t) async {
    await emCadaCelular(t, 'caso de ninguém', () => TelaCaso(caso: _caso(situacao: 'fila')), (onde) {
      _conferirRotulo(t, 'Assumir', onde);
      _conferirRotulo(t, 'Resolver', onde);
      expect(t.getSize(find.text('Cliente de teste')).width, greaterThan(75), reason: '$onde: o nome do cliente ficou espremido');
    });
    await emCadaCelular(t, 'caso aguardando', () => TelaCaso(caso: _caso(situacao: 'aguardando', responsavelId: _sessao.colaboradorId)), (onde) {
      _conferirRotulo(t, 'Retomar', onde);
      _conferirRotulo(t, 'Resolver', onde);
    });
  });

  testWidgets('as três abas da fila cabem, também com número de dois algarismos', (t) async {
    await emCadaCelular(
      t,
      'abas',
      () => Scaffold(
        body: AbasDaFila(aba: AbaDaFila.abertos, aoTrocar: (_) {}, quantos: const {AbaDaFila.abertos: 28, AbaDaFila.comigo: 12, AbaDaFila.aguardando: 10}),
      ),
      (onde) {
        for (final r in ['Abertos', 'Comigo', 'Aguardando']) {
          _conferirRotulo(t, r, onde);
        }
      },
    );
  });

  testWidgets('a presença no alto da fila: Disponível e Ocupado (com o motivo) cabem', (t) async {
    for (final ocupado in [false, true]) {
      await emCadaCelular(
        t,
        'presença',
        () => Scaffold(
          body: TopoDaFila(eu: _sessao, lidaEm: DateTime(2026, 12, 30, 20, 12), erro: null, ocupado: ocupado, motivo: ocupado ? 'atendendo o balcão' : null, aoFicarDisponivel: () {}, aoFicarOcupado: () {}),
        ),
        (onde) {
          _conferirRotulo(t, 'Disponível', onde);
          _conferirRotulo(t, ocupado ? 'Ocupado: atendendo o balcão' : 'Ocupado', onde);
        },
      );
    }
  });

  testWidgets('o filtro: Limpar e "Ver N casos" cabem', (t) async {
    await emCadaCelular(
      t,
      'filtro',
      () => Scaffold(
        body: FolhaDoFiltro(filtro: const FiltroDaFila(niveis: {3}), casos: [for (var i = 0; i < 12; i++) _caso(situacao: 'fila')], eu: 'eu', agora: DateTime.now()),
      ),
      (onde) {
        _conferirRotulo(t, 'Limpar', onde);
        _conferirRotulo(t, 'Ver 12 casos', onde);
      },
    );
  });

  testWidgets('a conversa com o entregador: Enviar e Encaminhar cabem', (t) async {
    addTearDown(Rascunhos.esquecer);
    final lido = EntregadorDoCaso.ler({
      'entregador': {'id': 'e1', 'nome': 'Entregador de teste'},
      'appLigado': false,
      'podeAvisar': true,
      'motivos': [
        {'valor': 'outro', 'rotulo': 'Recado do atendimento'},
      ],
      'avisos': <Object>[],
    });
    Api.cliente = MockClient((_) async => http.Response('{"message":"sem rede"}', 503, headers: {'content-type': 'application/json'}));
    await emCadaCelular(
      t,
      'entregador',
      () => Scaffold(
        body: FolhaDoEntregador(caso: _caso(situacao: 'fila', pedidoStatus: 'despachado'), lido: lido, encaminhar: 'Estou no portão', ultimaDoCliente: 'Estou no portão'),
      ),
      (onde) {
        _conferirRotulo(t, 'Enviar ao entregador', onde);
        _conferirRotulo(t, 'Encaminhar mensagem do cliente', onde);
      },
    );
  });

  testWidgets('a folha "Mudar o nível": Voltar e Mudar o nível cabem', (t) async {
    for (final largura in _larguras) {
      for (final letra in _letras) {
        await _desenhar(t, const Scaffold(body: MudarONivel(agora: 3, minimo: 3, decide: true)), largura: largura, letra: letra);
        final onde = 'mudar o nível em ${largura.toInt()} dp, letra ${(letra * 100).round()}%';
        _conferirRotulo(t, 'Voltar', onde, noBotao: OutlinedButton);
        _conferirRotulo(t, 'Mudar o nível', onde, noBotao: FilledButton);
        await _desmontar(t);
      }
    }
  });

  testWidgets('o teclado do PIN: Apagar, Entrar e Entrando… cabem', (t) async {
    for (final largura in _larguras) {
      for (final letra in _letras) {
        // A entrada fica pendente (o servidor não responde) para a tecla mostrar "Entrando…"; no fim, ele responde.
        final resposta = Completer<http.Response>();
        Api.cliente = MockClient((_) => resposta.future);
        await _desenhar(t, TelaPin(aoEntrar: () {}, aoEsquecer: () {}), largura: largura, letra: letra);
        final onde = 'PIN em ${largura.toInt()} dp, letra ${(letra * 100).round()}%';
        _conferirRotulo(t, 'Apagar', onde);
        _conferirRotulo(t, 'Entrar', onde);
        for (final n in ['1', '2', '3', '4']) {
          await t.tap(find.text(n));
          await t.pump();
        }
        await t.tap(find.text('Entrar'));
        await t.pump();
        _conferirRotulo(t, 'Entrando…', onde);
        resposta.complete(http.Response('{"message":"PIN não confere."}', 401, headers: {'content-type': 'application/json'}));
        await t.pump(const Duration(milliseconds: 50));
        await _desmontar(t);
      }
    }
  });

  // O link da política de privacidade (a Play exige dentro do app, 12/12/2026): um botão sozinho na linha, mas na tela mais
  // apertada (o "Primeira vez", com 24 dp de margem) e com a letra grande ele também não pode quebrar nem cortar.
  testWidgets('"Política de privacidade" cabe numa linha no "Primeira vez" e no PIN', (t) async {
    for (final largura in _larguras) {
      for (final letra in _letras) {
        final onde = 'política em ${largura.toInt()} dp, letra ${(letra * 100).round()}%';
        await _desenhar(t, TelaParear(aoParear: () {}), largura: largura, letra: letra);
        await t.ensureVisible(find.text(kRotuloDaPolitica));
        await t.pump();
        _conferirRotulo(t, kRotuloDaPolitica, 'Primeira vez · $onde');
        await _desmontar(t);
        await _desenhar(t, TelaPin(aoEntrar: () {}, aoEsquecer: () {}), largura: largura, letra: letra);
        await t.ensureVisible(find.text(kRotuloDaPolitica));
        await t.pump();
        _conferirRotulo(t, kRotuloDaPolitica, 'PIN · $onde');
        await _desmontar(t);
      }
    }
  });
}
