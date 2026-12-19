// CAPTURAS DE TELA DO "REGEM ENTREGADOR" PARA A PÁGINA DA GOOGLE PLAY.
//
// Desenha as TELAS REAIS do app (o código de lib/) com dados de DEMONSTRAÇÃO — loja, entregador, clientes, endereços e
// valores inventados; nada vem do banco — e grava um PNG de 1080×1920 (9:16) de cada tela, em 24 bits sem alfa (o
// formato que a Play aceita).
//
// Fica FORA de test/ de propósito: o `flutter test` padrão não roda isto. Para refazer as imagens:
//   flutter test capturas_play/capturas_play_test.dart
// Saída: ../play-imagens/entregador/NN-nome.png (ao lado do pacote).
//
// Como funciona: as chamadas à API (`http.get`/`http.post` de lib/api.dart) vão para um servidor falso (`MockClient`,
// dentro do `http.runWithClient`); o GPS, a conexão e os avisos do celular são simulados; as fontes reais (Roboto,
// ícones do Material e, para os emojis, as do Windows) são carregadas antes de desenhar — sem elas o teste desenha
// caixas no lugar das letras. O mapa (rota) fica de fora: sem rede, o mapa não carrega.

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:material_ui/material_ui.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:regem_entregador/api.dart';
import 'package:regem_entregador/aviso_localizacao.dart';
import 'package:regem_entregador/location.dart';
import 'package:regem_entregador/theme.dart';
import 'package:regem_entregador/screens/chat_screen.dart';
import 'package:regem_entregador/screens/entregas_screen.dart';
import 'package:regem_entregador/screens/home_screen.dart';
import 'package:regem_entregador/screens/login_screen.dart';
import 'package:regem_entregador/screens/pedido_screen.dart';
import 'package:regem_entregador/widgets/regem_mark.dart';

// ============================== onde ficam as coisas ==============================

/// As fontes que vêm com o Flutter (Roboto e os ícones do Material).
final _pastaFontes = Platform.environment['FONTES_FLUTTER'] ?? 'C:/flutter/bin/cache/artifacts/material_fonts';

/// Os emojis e símbolos (🧾, ✓): o celular usa a fonte de emoji do sistema; aqui, a do Windows.
final _pastaFontesWindows = Platform.environment['FONTES_WINDOWS'] ?? 'C:/Windows/Fonts';

/// A pasta das imagens: `play-imagens/entregador`, ao lado do pacote.
String get _saida => '${Directory.current.parent.path}/play-imagens/entregador';

// ============================== dados de demonstração ==============================

final _agora = DateTime.now();

/// Hoje, na hora pedida, sem fuso (a tela lê como hora do celular).
String _hoje(int h, int m) => DateTime(_agora.year, _agora.month, _agora.day, h, m).toIso8601String();

const _perfil = {
  'nome': 'Carlos (demonstração)',
  'funcao': 'Entregador',
  'ehEntregador': true,
};

Map<String, dynamic> _parada1() => {
      'id': 'demo-pedido-1041',
      'numero': 1041,
      'displayId': null,
      'canal': 'cardapio',
      'logoDaLoja': null,
      'cliente': 'Juliana Martins',
      'endereco': 'Rua das Acácias, 120 — Centro',
      'telefone': '(11) 91234-5678',
      'ligacao': {'tipo': 'direto', 'numero': '+5511912345678'},
      'whatsappCliente': true,
      'chatDaPlataforma': false,
      'modoEntrega': 'propria_loja',
      'codigoDoCanal': null,
      'precisaCodigo': false,
      // Um item só (um combo): assim a tela do pedido cabe inteira, do nome do cliente ao "Concluir entrega".
      'itens': [
        {'quantidade': 1, 'descricao': 'Combo X-Burguer da casa'},
      ],
      'total': 38.9,
      'aReceber': 0,
      'prepago': true,
      'formaPagamento': 'Pix',
      'taxaEntrega': 0,
      'status': 'despachado',
      'entregue': false,
      'ordemParada': 1,
      'ultimaNoChat': null,
      'respostaDoCliente': null,
    };

Map<String, dynamic> _parada2() => {
      'id': 'demo-pedido-1042',
      'numero': 1042,
      'displayId': null,
      'canal': 'cardapio',
      'logoDaLoja': null,
      'cliente': 'Pedro Henrique',
      'endereco': 'Av. Brasil, 1450 — Jardim América',
      'telefone': '(11) 91234-5678',
      'ligacao': {'tipo': 'direto', 'numero': '+5511912345678'},
      'whatsappCliente': true,
      'chatDaPlataforma': false,
      'modoEntrega': 'propria_loja',
      'codigoDoCanal': null,
      'precisaCodigo': false,
      'itens': [
        {'quantidade': 2, 'descricao': 'Pizza média de calabresa'},
      ],
      'total': 79.0,
      'aReceber': 0,
      'prepago': true,
      'formaPagamento': 'Cartão (pago online)',
      'taxaEntrega': 6.5,
      'status': 'despachado',
      'entregue': false,
      'ordemParada': 2,
      'ultimaNoChat': null,
      'respostaDoCliente': null,
    };

/// O pedido do chat: o chat com o cliente existe nos pedidos do iFood e da 99 (pela ponte do PC da loja).
Map<String, dynamic> _pedidoDoChat() => {
      'id': 'demo-pedido-1039',
      'numero': 1039,
      'displayId': '7315',
      'canal': 'ifood',
      'cliente': 'Larissa N.',
      'endereco': 'Rua dos Ipês, 85 — Vila Nova',
      'chatDaPlataforma': true,
      'status': 'despachado',
      'entregue': false,
    };

Map<String, dynamic> _conversa() => {
      'canal': 'ifood',
      'ponte': {'ligada': true, 'responde': true},
      'mensagens': [
        {
          'id': 'm1',
          'de': 'loja',
          'texto': 'Lanchonete Demonstração: o seu pedido saiu para a entrega.',
          'estado': 'enviada',
          'em': _hoje(19, 30),
        },
        {
          'id': 'm2',
          'de': 'voce',
          'texto': 'Boa noite! Sou o entregador do seu pedido e já estou a caminho.',
          'estado': 'enviada',
          'em': _hoje(19, 31),
        },
        {
          'id': 'm3',
          'de': 'cliente',
          'texto': 'Boa noite! O interfone está com defeito. Pode me avisar por aqui quando chegar?',
          'em': _hoje(19, 33),
        },
        {
          'id': 'm4',
          'de': 'voce',
          'texto': 'Claro! Chego em uns 5 minutos.',
          'estado': 'enviada',
          'em': _hoje(19, 34),
        },
        {
          'id': 'm5',
          'de': 'cliente',
          'texto': 'Combinado, obrigada!',
          'em': _hoje(19, 34),
        },
      ],
    };

/// "Meus ganhos" de hoje: as 6 entregas da lista abaixo (R$ 42,00), 2 ainda esperando a conferência da loja.
const _ganhos = {
  'total': 4200,
  'entregas': 6,
  'estimado': false,
  'pendentesConferencia': 2,
};

Map<String, dynamic> _entregas() => {
      'periodicidade': 'dia',
      'periodo': {'inicio': _hoje(0, 0), 'fim': _hoje(23, 59)},
      'entregas': [
        _entrega('e6', 1037, 'cardapio', 'Fernanda Alves', 'Jardim América', 19, 18, 'entregue', 700),
        _entrega('e5', 1035, 'cardapio', 'Lucas Pereira', 'Centro', 18, 52, 'entregue', 600),
        _entrega('e4', 1029, 'cardapio', 'Camila Rocha', 'Vila Nova', 13, 41, 'concluido', 850),
        _entrega('e3', 1026, 'cardapio', 'Rafael Costa', 'Centro', 12, 58, 'concluido', 650),
        _entrega('e2', 1022, 'cardapio', 'Beatriz Gomes', 'Jardim das Flores', 12, 20, 'concluido', 700),
        _entrega('e1', 1019, 'cardapio', 'Thiago Ribeiro', 'Vila Nova', 11, 47, 'concluido', 700),
      ],
    };

Map<String, dynamic> _entrega(
        String id, int numero, String canal, String cliente, String bairro, int h, int m, String status, int taxa) =>
    {
      'id': id,
      'numero': numero,
      'displayId': null,
      'canal': canal,
      'cliente': cliente,
      'bairro': bairro,
      'status': status,
      'saiuEm': _hoje(h, m - 15 < 0 ? 0 : m - 15),
      'entregueEm': _hoje(h, m),
      'taxaCentavos': taxa,
      'logoDaLoja': null,
    };

/// "A acertar com a loja": os dois pedidos em rota foram pagos online (não entram no acerto) — nada em aberto.
Map<String, dynamic> _acerto() => {
      'comandas': [],
      'soma': {
        'formas': [],
        'total': {'comandas': 0, 'vendas': 0, 'troco': 0, 'apresentar': 0},
      },
      'lojas': [],
      'ultimoAcerto': {'em': _hoje(14, 5), 'comandas': 4, 'apresentar': 186.4},
      'incompleto': false,
    };

// ============================== o servidor de demonstração ==============================

http.Response _json(Object corpo, [int status = 200]) => http.Response.bytes(
      utf8.encode(jsonEncode(corpo)),
      status,
      headers: {'content-type': 'application/json; charset=utf-8'},
    );

/// As chamadas que o app fez (para conferir no relatório do teste).
final _chamadas = <String>[];

Future<http.Response> _servidorDemo(http.Request r) async {
  final caminho = r.url.path.replaceFirst(RegExp(r'^/api/v1'), '');
  _chamadas.add('${r.method} $caminho');
  switch (caminho) {
    case '/entregador/perfil':
      return _json(_perfil);
    case '/entregador/pedidos':
      return _json([_parada1(), _parada2()]);
    case '/entregador/saida':
      return _json({
        'saida': {'id': 'demo-saida-1', 'status': 'em_rota'},
        'paradas': [_parada1(), _parada2()],
      });
    case '/entregador/ganhos':
      return _json(_ganhos);
    case '/entregador/preferencia':
      return _json({'compartilhaContato': true});
    case '/entregador/acerto':
      return _json(_acerto());
    case '/entregador/fila/estado':
      return _json({
        'botao': 'em_entrega',
        'posicao': null,
        'reservados': 0,
        'maxPedidos': 3,
        'temSaida': true,
        'prontosDisponiveis': 0,
      });
    case '/entregador/avisos':
      return _json(<Object>[]);
    case '/entregador/entregas':
      return _json(_entregas());
    case '/entregador/localizacao':
      return _json({'ok': true});
  }
  if (RegExp(r'^/entregador/pedido/[^/]+/chat$').hasMatch(caminho)) return _json(_conversa());
  return _json({'message': 'Rota fora da demonstração: $caminho'}, 404);
}

// ============================== GPS, conexão e avisos simulados ==============================

/// O GPS do celular: só a permissão importa aqui (sem leitura de posição — o mapa não entra nas capturas).
class _GpsDemo extends GeolocatorPlatform {
  _GpsDemo(this.permissao);
  final LocationPermission permissao;

  @override
  Future<bool> isLocationServiceEnabled() async => true;
  @override
  Future<LocationPermission> checkPermission() async => permissao;
  @override
  Future<LocationPermission> requestPermission() async => permissao;
  @override
  Future<Position?> getLastKnownPosition({bool forceLocationManager = false}) async => null;
  @override
  Future<Position> getCurrentPosition({LocationSettings? locationSettings}) async =>
      throw StateError('sem posição na demonstração');
  @override
  Stream<Position> getPositionStream({LocationSettings? locationSettings}) => const Stream<Position>.empty();
}

Future<void> _irPara(AppLifecycleState alvo) async {
  await TestWidgetsFlutterBinding.instance.defaultBinaryMessenger.handlePlatformMessage(
    SystemChannels.lifecycle.name,
    SystemChannels.lifecycle.codec.encodeMessage(alvo.toString()),
    (_) {},
  );
}

const _canalConexao = EventChannel('dev.fluttercommunity.plus/connectivity_status');
const _metodoConexao = MethodChannel('dev.fluttercommunity.plus/connectivity');
const _canalAvisos = MethodChannel('dexterous.com/flutter/local_notifications');

// ============================== tema, fontes e a foto ==============================

/// O tema do app (`regemTheme`) com dois acertos que, no celular, o sistema faz sozinho:
/// - a fonte de emoji/símbolos como reserva (🧾, ✓);
/// - a família escrita (Roboto) nos textos do tema que não dizem a família — o título da barra e os botões cheios e
///   contornados. No celular eles saem na fonte do sistema (Roboto); no motor de teste, todo texto SEM família sai em
///   caixas, qualquer que seja a fonte carregada (conferido por uma sonda em 12/12/2026).
ThemeData _tema() {
  final t = regemTheme();
  const reserva = ['EmojiDemo', 'SimbolosDemo'];
  TextStyle comFamilia(TextStyle? s) =>
      (s ?? const TextStyle()).copyWith(fontFamily: 'Roboto', fontFamilyFallback: reserva);
  ButtonStyle? botao(ButtonStyle? b) =>
      b?.copyWith(textStyle: WidgetStatePropertyAll(comFamilia(b.textStyle?.resolve(<WidgetState>{}))));
  return t.copyWith(
    textTheme: t.textTheme.apply(fontFamilyFallback: reserva),
    primaryTextTheme: t.primaryTextTheme.apply(fontFamilyFallback: reserva),
    appBarTheme: t.appBarTheme.copyWith(titleTextStyle: comFamilia(t.appBarTheme.titleTextStyle)),
    filledButtonTheme: FilledButtonThemeData(style: botao(t.filledButtonTheme.style)),
    outlinedButtonTheme: OutlinedButtonThemeData(style: botao(t.outlinedButtonTheme.style)),
  );
}

/// A marca do Regem redesenhada com a letra em Roboto: a cópia fiel de `RegemMark` (lib/widgets/regem_mark.dart) — o mesmo
/// fundo, o mesmo anel, o mesmo ponto e o mesmo "R" —, só com a família da letra escrita. O pintor da marca desenha o "R"
/// sem família (no celular, a Roboto do sistema; no motor de teste, uma caixa). Vai por cima de cada marca à vista, na
/// mesma camada da tela (abaixo do aviso aberto, quando há um).
class _MarcaComRoboto extends StatelessWidget {
  const _MarcaComRoboto(this.m);
  final RegemMark m;

  @override
  Widget build(BuildContext context) {
    final fundo = m.fundo;
    if (fundo == null) return CustomPaint(size: Size.square(m.size), painter: _PintorDaMarca(m.cor));
    return Container(
      width: m.size,
      height: m.size,
      decoration: BoxDecoration(color: fundo, borderRadius: BorderRadius.circular(m.size * 0.28)),
      alignment: Alignment.center,
      child: CustomPaint(size: Size.square(m.size * 0.66), painter: _PintorDaMarca(m.cor)),
    );
  }
}

/// O mesmo desenho do `_RegemMarkPainter` de lib/widgets/regem_mark.dart (órbita inclinada, ponto e o "R"), com a Roboto.
class _PintorDaMarca extends CustomPainter {
  _PintorDaMarca(this.cor);
  final Color cor;

  @override
  void paint(Canvas canvas, Size s) {
    final c = Offset(s.width / 2, s.height / 2);
    canvas.save();
    canvas.translate(c.dx, c.dy);
    canvas.rotate(-0.52);
    final anel = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = s.width * 0.055
      ..color = cor.withValues(alpha: 0.5);
    canvas.drawOval(Rect.fromCenter(center: Offset.zero, width: s.width * 0.98, height: s.width * 0.5), anel);
    canvas.drawCircle(Offset(s.width * 0.49, 0), s.width * 0.075, Paint()..color = cor);
    canvas.restore();
    final tp = TextPainter(
      text: TextSpan(
        text: 'R',
        style: TextStyle(
          color: cor,
          fontSize: s.width * 0.62,
          fontWeight: FontWeight.w800,
          height: 1,
          fontFamily: 'Roboto',
        ),
      ),
      textDirection: TextDirection.ltr,
    )..layout();
    tp.paint(canvas, c - Offset(tp.width / 2, tp.height / 2));
    tp.dispose();
  }

  @override
  bool shouldRepaint(covariant _PintorDaMarca old) => old.cor != cor;
}

/// Põe a marca redesenhada (`_MarcaComRoboto`) sobre cada marca do Regem à vista. Fica no `Overlay` do app: por cima da
/// tela, ou logo abaixo da [rotaPorCima] (o aviso aberto escurece e cobre a marca, como no app). A marca dentro de uma
/// lista que rola é recortada pela área visível da lista. Devolve a entrada, para tirar depois da foto.
Future<OverlayEntry> _redesenharMarcas(WidgetTester t, {Route<dynamic>? rotaPorCima}) async {
  final tela = Offset.zero & t.view.physicalSize / t.view.devicePixelRatio;
  final pecas = <Widget>[];
  for (final e in find.byType(RegemMark).evaluate()) {
    final caixa = e.renderObject! as RenderBox;
    final rect = caixa.localToGlobal(Offset.zero) & caixa.size;
    var visivel = tela;
    final lista = Scrollable.maybeOf(e);
    if (lista != null) {
      final caixaDaLista = lista.context.findRenderObject()! as RenderBox;
      visivel = visivel.intersect(caixaDaLista.localToGlobal(Offset.zero) & caixaDaLista.size);
    }
    visivel = visivel.intersect(rect);
    if (visivel.isEmpty) continue;
    pecas.add(Positioned.fromRect(
      rect: visivel,
      child: ClipRect(
        child: Stack(clipBehavior: Clip.none, children: [
          Positioned.fromRect(rect: rect.shift(-visivel.topLeft), child: _MarcaComRoboto(e.widget as RegemMark)),
        ]),
      ),
    ));
  }
  final entrada = OverlayEntry(builder: (_) => IgnorePointer(child: Stack(children: pecas)));
  final overlay = _nav.currentState!.overlay!;
  if (rotaPorCima is OverlayRoute && rotaPorCima.overlayEntries.isNotEmpty) {
    overlay.insert(entrada, below: rotaPorCima.overlayEntries.first);
  } else {
    overlay.insert(entrada);
  }
  await t.pump();
  // ignore: avoid_print
  print('MARCAS redesenhadas: ${pecas.length}');
  return entrada;
}

/// Redesenha as marcas, tira a foto e tira a marca redesenhada.
Future<void> _fotografarComMarcas(WidgetTester t, String nome, {Route<dynamic>? rotaPorCima}) async {
  final entrada = await _redesenharMarcas(t, rotaPorCima: rotaPorCima);
  await _fotografar(t, nome);
  entrada.remove();
  entrada.dispose();
  await t.pump();
}

Future<void> _fonte(String familia, List<String> arquivos) async {
  final l = FontLoader(familia);
  for (final a in arquivos) {
    final bytes = await File(a).readAsBytes();
    l.addFont(Future.value(ByteData.sublistView(bytes)));
  }
  await l.load();
}

Future<void> _carregarFontes() async {
  final roboto = [
    'regular', 'medium', 'bold', 'black', 'light', 'thin', //
    'italic', 'mediumitalic', 'bolditalic', 'blackitalic', 'lightitalic', 'thinitalic',
  ].map((p) => '$_pastaFontes/roboto-$p.ttf').toList();
  // 'Roboto' é a família do tema. O texto SEM família (o título da barra, o texto dos botões, o "R" da marca) o motor de
  // teste desenha SEMPRE com a fonte de teste, em caixas — o `flutter test` roda com `--use-test-fonts`, e nenhum nome
  // de fonte padrão (Segoe UI, Arial, sans-serif…) muda isso (medido). Por isso o `_tema()` daqui põe a Roboto nesses
  // estilos e a marca é redesenhada (`_MarcaComRoboto`). No celular, esse texto sai na fonte do sistema (a Roboto).
  await _fonte('Roboto', roboto);
  await _fonte('MaterialIcons', ['$_pastaFontes/materialicons-regular.otf']);
  await _fonte('EmojiDemo', ['$_pastaFontesWindows/seguiemj.ttf']);
  await _fonte('SimbolosDemo', ['$_pastaFontesWindows/seguisym.ttf']);
}

final _moldura = GlobalKey();
final _nav = GlobalKey<NavigatorState>();

Widget _app(Widget inicio) => RepaintBoundary(
      key: _moldura,
      child: MaterialApp(
        navigatorKey: _nav,
        title: 'Regem Entregador',
        debugShowCheckedModeBanner: false,
        theme: _tema(),
        home: inicio,
      ),
    );

/// A tela de baixo, para a tela aberta por cima ter o "voltar" na barra, como no app.
class _Fundo extends StatelessWidget {
  const _Fundo();
  @override
  Widget build(BuildContext context) => const Scaffold();
}

Future<void> _assentar(WidgetTester t, [int vezes = 20]) async {
  for (var i = 0; i < vezes; i++) {
    await t.pump(const Duration(milliseconds: 100));
  }
}

Future<void> _fotografar(WidgetTester t, String nome) async {
  final ro = _moldura.currentContext!.findRenderObject()! as RenderRepaintBoundary;
  await t.runAsync(() async {
    final img = await ro.toImage(pixelRatio: 3);
    final largura = img.width;
    final altura = img.height;
    final bd = await img.toByteData(format: ui.ImageByteFormat.rawRgba);
    img.dispose();
    final rgba = Uint8List.sublistView(bd!);
    final r = _pngRgb(rgba, largura, altura);
    await _conferirPng(r.png, rgba, largura, altura);
    final f = File('$_saida/$nome.png');
    await f.parent.create(recursive: true);
    await f.writeAsBytes(r.png, flush: true);
    // ignore: avoid_print
    print('FOTO $nome.png ${largura}x$altura · PNG de 24 bits sem alfa, conferido pixel a pixel · '
        '${r.translucidos} pixel(s) translúcido(s)');
  });
}

// ============================== PNG de 24 bits (sem alfa), como a Play pede ==============================
//
// A Play aceita captura de tela em "JPEG or 24-bit PNG (no alpha)" (Play Console Help, "Add preview assets to showcase
// your app"). O PNG do Flutter sai com alfa (RGBA, 32 bits); aqui os pixels vão para RGB. Todos já são opacos (o log
// conta os translúcidos); se algum não fosse, ficaria assentado sobre o branco.

final _tabelaCrc = List<int>.generate(256, (n) {
  var c = n;
  for (var k = 0; k < 8; k++) {
    c = (c & 1) != 0 ? 0xEDB88320 ^ (c >> 1) : c >> 1;
  }
  return c;
});

int _crc32(Uint8List bytes) {
  var c = 0xFFFFFFFF;
  for (final b in bytes) {
    c = _tabelaCrc[(c ^ b) & 0xff] ^ (c >> 8);
  }
  return c ^ 0xFFFFFFFF;
}

/// O valor de um canal sobre o branco. O `rawRgba` do Flutter vem com o alfa pré-multiplicado: c + (255 − a).
int _sobreOBranco(int canal, int alfa) {
  final v = canal + 255 - alfa;
  return v > 255 ? 255 : v;
}

/// Codifica um PNG RGB de 8 bits por canal (tipo de cor 2, sem alfa), com o filtro "Sub" em cada linha.
({Uint8List png, int translucidos}) _pngRgb(Uint8List rgba, int largura, int altura) {
  final linha = largura * 3;
  final cru = Uint8List((linha + 1) * altura);
  var translucidos = 0;
  var o = 0;
  for (var y = 0; y < altura; y++) {
    cru[o++] = 1; // filtro "Sub": cada byte menos o mesmo canal do pixel à esquerda
    final inicio = o;
    for (var x = 0; x < largura; x++) {
      final i = (y * largura + x) * 4;
      final a = rgba[i + 3];
      if (a != 255) translucidos++;
      cru[o++] = _sobreOBranco(rgba[i], a);
      cru[o++] = _sobreOBranco(rgba[i + 1], a);
      cru[o++] = _sobreOBranco(rgba[i + 2], a);
    }
    // da direita para a esquerda: o vizinho da esquerda ainda tem o valor original
    for (var k = linha - 1; k >= 3; k--) {
      cru[inicio + k] = (cru[inicio + k] - cru[inicio + k - 3]) & 0xff;
    }
  }

  Uint8List pedaco(String tipo, List<int> dados) {
    final p = Uint8List(12 + dados.length);
    final v = ByteData.sublistView(p);
    v.setUint32(0, dados.length);
    p.setAll(4, ascii.encode(tipo));
    p.setAll(8, dados);
    v.setUint32(8 + dados.length, _crc32(Uint8List.sublistView(p, 4, 8 + dados.length)));
    return p;
  }

  final cabecalho = ByteData(13)
    ..setUint32(0, largura)
    ..setUint32(4, altura)
    ..setUint8(8, 8) // 8 bits por canal
    ..setUint8(9, 2) // tipo de cor 2 = RGB, sem alfa
    ..setUint8(10, 0) // compressão padrão
    ..setUint8(11, 0) // filtragem padrão
    ..setUint8(12, 0); // sem entrelaçamento
  final partes = <Uint8List>[
    Uint8List.fromList(const [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    pedaco('IHDR', Uint8List.sublistView(cabecalho)),
    pedaco('IDAT', zlib.encode(cru)),
    pedaco('IEND', const <int>[]),
  ];
  final png = Uint8List(partes.fold<int>(0, (s, p) => s + p.length));
  var pos = 0;
  for (final p in partes) {
    png.setAll(pos, p);
    pos += p.length;
  }
  return (png: png, translucidos: translucidos);
}

/// Abre o PNG gravado com o leitor de imagem do próprio Flutter e confere: o mesmo tamanho e os mesmos pixels da tela.
Future<void> _conferirPng(Uint8List png, Uint8List rgba, int largura, int altura) async {
  final codec = await ui.instantiateImageCodec(png);
  final quadro = await codec.getNextFrame();
  final img = quadro.image;
  final bd = await img.toByteData(format: ui.ImageByteFormat.rawRgba);
  final w = img.width;
  final h = img.height;
  img.dispose();
  codec.dispose();
  if (w != largura || h != altura) {
    throw StateError('O PNG gravado abriu com ${w}x$h, e a tela tem ${largura}x$altura.');
  }
  final lido = Uint8List.sublistView(bd!);
  for (var i = 0; i < rgba.length; i += 4) {
    final a = rgba[i + 3];
    if (lido[i] != _sobreOBranco(rgba[i], a) ||
        lido[i + 1] != _sobreOBranco(rgba[i + 1], a) ||
        lido[i + 2] != _sobreOBranco(rgba[i + 2], a) ||
        lido[i + 3] != 255) {
      final p = i ~/ 4;
      throw StateError('O PNG gravado difere da tela no pixel (${p % largura}, ${p ~/ largura}).');
    }
  }
}

Future<void> _preparar(WidgetTester t, {LocationPermission permissao = LocationPermission.deniedForever}) async {
  t.view.physicalSize = const Size(1080, 1920);
  t.view.devicePixelRatio = 3;
  t.view.padding = FakeViewPadding.zero;
  t.view.viewPadding = FakeViewPadding.zero;
  debugDisableShadows = false; // as sombras de verdade (o teste troca por contornos)
  // É um teste (roda pelo `flutter test`); só fica fora de test/ para o `flutter test` padrão não desenhar as capturas.
  // ignore: invalid_use_of_visible_for_testing_member
  SharedPreferences.setMockInitialValues({'token': 'token-de-demonstracao'});
  await Api.carregarToken();
  GeolocatorPlatform.instance = _GpsDemo(permissao);
  // ignore: invalid_use_of_visible_for_testing_member
  LocationSender.reiniciarParaTeste();
  await _irPara(AppLifecycleState.resumed);
  final m = t.binding.defaultBinaryMessenger;
  m.setMockStreamHandler(
    _canalConexao,
    MockStreamHandler.inline(onListen: (_, sink) => sink.success(<String>['wifi'])),
  );
  m.setMockMethodCallHandler(_metodoConexao, (_) async => <String>['wifi']);
  m.setMockMethodCallHandler(_canalAvisos, (_) async => true);
  _chamadas.clear();
}

Future<void> _desmontar(WidgetTester t) async {
  await t.pumpWidget(const SizedBox.shrink());
  // ignore: invalid_use_of_visible_for_testing_member
  LocationSender.reiniciarParaTeste();
  await t.pump(const Duration(seconds: 1));
  final m = t.binding.defaultBinaryMessenger;
  m.setMockStreamHandler(_canalConexao, null);
  m.setMockMethodCallHandler(_metodoConexao, null);
  m.setMockMethodCallHandler(_canalAvisos, null);
  t.view.reset();
  debugDisableShadows = true;
  // ignore: avoid_print
  print('CHAMADAS ${_chamadas.toSet().join(' | ')}');
}

/// Roda uma captura: prepara, chama a API de demonstração e desmonta no fim (sem timer pendente).
Future<void> _captura(
  WidgetTester t,
  Future<void> Function() corpo, {
  LocationPermission permissao = LocationPermission.deniedForever,
}) async {
  await _preparar(t, permissao: permissao);
  try {
    await http.runWithClient(corpo, () => MockClient(_servidorDemo));
  } finally {
    await _desmontar(t);
  }
}

/// Rola a lista da tela até o [alvo] ficar no alto (logo abaixo da barra), como o entregador faria com o dedo.
Future<void> _rolarAte(WidgetTester t, Finder alvo, {double folga = 10}) async {
  final lista = find.byType(Scrollable).first;
  final rolagem = t.state<ScrollableState>(lista);
  final destino = rolagem.position.pixels + t.getTopLeft(alvo).dy - t.getTopLeft(lista).dy - folga;
  rolagem.position.jumpTo(destino.clamp(0.0, rolagem.position.maxScrollExtent));
  await _assentar(t, 3);
}

Future<void> _abrirPorCima(WidgetTester t, Widget tela) async {
  await t.pumpWidget(_app(const _Fundo()));
  await t.pump();
  unawaited(_nav.currentState!.push(MaterialPageRoute<void>(builder: (_) => tela)));
  await _assentar(t);
}

// ============================== as capturas ==============================

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(_carregarFontes);

  testWidgets('01 — entrar', (t) async {
    await _captura(t, () async {
      await t.pumpWidget(_app(const LoginScreen()));
      await _assentar(t);
      await _fotografarComMarcas(t, '01-entrar');
    });
  });

  testWidgets('02 — tela inicial com o roteiro de 2 entregas', (t) async {
    await _captura(t, () async {
      await t.pumpWidget(_app(const HomeScreen()));
      await _assentar(t);
      expect(find.textContaining('Roteiro da saída'), findsOneWidget);
      // Na tela de 640 de altura o roteiro fica embaixo: rola até "Meus ganhos" para as 2 entregas aparecerem inteiras
      // (o "Olá" e o cartão do acerto ficam acima; o acerto aparece atrás do aviso da captura 05).
      await _rolarAte(t, find.ancestor(of: find.text('Meus ganhos'), matching: find.byType(Card)).first);
      expect(t.getBottomLeft(find.textContaining('Pedro Henrique')).dy, lessThan(640));
      await _fotografarComMarcas(t, '02-inicio');
    });
  });

  testWidgets('03 — detalhe do pedido', (t) async {
    await _captura(t, () async {
      await _abrirPorCima(t, PedidoScreen(pedido: _parada1()));
      expect(find.text('Juliana Martins'), findsOneWidget);
      // A tela inteira na foto: do nome do cliente ao botão "Concluir entrega".
      final concluir = find.ancestor(of: find.text('Concluir entrega'), matching: find.byType(FilledButton));
      // ignore: avoid_print
      print('PEDIDO: fim do "Concluir entrega" em ${t.getBottomLeft(concluir).dy} (a tela tem 640)');
      expect(t.getBottomLeft(concluir).dy, lessThanOrEqualTo(640));
      await _fotografarComMarcas(t, '03-pedido');
    });
  });

  testWidgets('04 — chat com o cliente', (t) async {
    await _captura(t, () async {
      await _abrirPorCima(t, ChatScreen(pedido: _pedidoDoChat()));
      expect(find.textContaining('interfone'), findsOneWidget);
      await _fotografarComMarcas(t, '04-chat');
    });
  });

  testWidgets('05 — aviso de localização (durante as entregas e uma vez no toque)', (t) async {
    await _captura(t, permissao: LocationPermission.denied, () async {
      LocationSender.avisoAntesDaPermissao = () async {
        final c = _nav.currentState?.overlay?.context;
        if (c == null || !c.mounted) return false;
        return mostrarAvisoDeLocalizacao(c);
      };
      await t.pumpWidget(_app(const HomeScreen()));
      await _assentar(t);
      expect(find.text(tituloDoAvisoDeLocalizacao), findsOneWidget);
      // A marca redesenhada fica ABAIXO do aviso: o fundo escuro e o próprio aviso a cobrem, como no app.
      final aviso = ModalRoute.of(t.element(find.byType(AlertDialog)));
      await _fotografarComMarcas(t, '05-aviso-localizacao', rotaPorCima: aviso);
    });
  });

  testWidgets('06 — minhas entregas (histórico)', (t) async {
    await _captura(t, () async {
      await _abrirPorCima(t, const EntregasScreen(ganhos: _ganhos));
      expect(find.text('Minhas entregas'), findsOneWidget);
      await _fotografarComMarcas(t, '06-entregas');
    });
  });
}
