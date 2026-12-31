// CAPTURAS DE TELA DO "REGEM ATENDIMENTO" PARA A PÁGINA DA GOOGLE PLAY.
//
// Desenha as TELAS REAIS do app (o código de lib/) com dados de DEMONSTRAÇÃO — loja, pessoas, clientes, pedidos e
// conversas inventados; nada vem do banco — e grava um PNG de 1080×1920 (9:16) de cada tela, em 24 bits sem alfa (o
// formato que a Play aceita).
//
// Fica FORA de test/ de propósito: o `flutter test` padrão não roda isto. Para refazer as imagens:
//   flutter test capturas_play/capturas_play_test.dart
// Saída: ../play-imagens/atendimento/NN-nome.png (ao lado do pacote).
//
// Como funciona: as chamadas à API (`Api.cliente`) vão para um servidor falso (`MockClient`); o cofre do celular é o falso
// do próprio pacote; os avisos do celular não são ligados (o `Avisos.iniciar()` não roda); as fontes reais (Roboto, os
// ícones do Material e, para os emojis, as do Windows) são carregadas antes de desenhar — sem elas o teste desenha caixas
// no lugar das letras (ERR-1776 do projeto). As horas que aparecem são as do relógio de quem roda (o app lê `DateTime.now()`).

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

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
import 'package:regem_atendimento/telas/botao_copiloto.dart';
import 'package:regem_atendimento/telas/caso.dart';
import 'package:regem_atendimento/telas/conversa_do_canal.dart';
import 'package:regem_atendimento/telas/inicio.dart';
import 'package:regem_atendimento/telas/parear.dart';
import 'package:regem_atendimento/telas/pin.dart';

// ============================== onde ficam as coisas ==============================

/// As fontes que vêm com o Flutter (Roboto e os ícones do Material).
final _pastaFontes = Platform.environment['FONTES_FLUTTER'] ?? 'C:/flutter/bin/cache/artifacts/material_fonts';

/// Os emojis e símbolos (🟠, ✨, 📷): o celular usa a fonte de emoji do sistema; aqui, a do Windows.
final _pastaFontesWindows = Platform.environment['FONTES_WINDOWS'] ?? 'C:/Windows/Fonts';

/// A pasta das imagens: `play-imagens/atendimento`, ao lado do pacote (ou a de `PASTA_DAS_CAPTURAS`, para conferir sem mexer nelas).
String get _saida => Platform.environment['PASTA_DAS_CAPTURAS'] ?? '${Directory.current.parent.path}/play-imagens/atendimento';

// ============================== dados de demonstração ==============================

final _agora = DateTime.now();

/// Há [min] minutos, como o servidor manda (ISO em UTC).
String _haMin(num min) => _agora.subtract(Duration(seconds: (min * 60).round())).toUtc().toIso8601String();

/// Há [min] minutos, em segundos desde 1970 (a hora das mensagens do WhatsApp).
int _segHaMin(num min) => _agora.subtract(Duration(seconds: (min * 60).round())).millisecondsSinceEpoch ~/ 1000;

/// O prazo da disputa: daqui a 9 min 50 s (o relógio da tela conta a partir da hora real).
final _prazoDaDisputa = _agora.add(const Duration(minutes: 9, seconds: 50)).toUtc().toIso8601String();

const _eu = 'demo-eu';

/// Quem entrou com o PIN: uma gerente (responde a conversa e a disputa — as regras do servidor).
const _sessao = Sessao(
  token: 'token-de-demonstracao',
  colaboradorId: _eu,
  nome: 'Mariana Souza',
  categoria: 'gerente',
  unidadeId: 'demo-loja',
  loja: 'Lanchonete Demonstração',
  aparelho: 'Celular do balcão',
);

/// A disputa do iFood (o cliente pede o valor de volta), com o prazo da plataforma correndo.
Map<String, dynamic> _casoDaDisputa() => {
      'id': 'demo-disputa',
      'tipo': 'disputa',
      'canal': 'ifood',
      'pedidoCanal': 'ifood',
      'cliente': 'Patrícia L.',
      'pedidoNaPlataforma': '8342',
      'mensagem': 'Veio faltando a batata e o refrigerante do combo.',
      'prioridade': 'urgente',
      'situacao': 'fila',
      'responsavelId': null,
      'prazoEm': _prazoDaDisputa,
      'criadoEm': _haMin(2),
      'triagem': {
        'nivel': 2,
        'porque': 'Prazo da plataforma com até 15 min',
        'sinais': [
          {'codigo': 'prazo_15', 'nivel': 2, 'texto': 'Prazo da plataforma com até 15 min'},
        ],
      },
      'detalhe': <String, dynamic>{
        'disputa': <String, dynamic>{
          'mensagem': 'Veio faltando a batata e o refrigerante do combo.',
          'acaoAutomatica': 'ACCEPT_CANCELLATION',
          'itens': [
            {'quantidade': 1, 'nome': 'Batata frita média', 'centavos': 1290},
            {'quantidade': 1, 'nome': 'Refrigerante lata', 'centavos': 650},
          ],
          'fotos': ['foto-1'],
          'alternativas': [
            {'tipo': 'REFUND', 'maxCentavos': 1940},
          ],
          'motivosParaAceitar': <String>[],
        },
      },
    };

/// O caso do WhatsApp: faltou um item, o entregador ainda perto (Muito urgente), o robô já resumiu.
Map<String, dynamic> _casoDoWhatsapp({bool comigo = false}) => {
      'id': 'demo-whatsapp',
      'tipo': 'erro',
      'canal': 'whatsapp',
      'cliente': 'Juliana Martins',
      'telefone': '5511912345678',
      'pedidoId': 'demo-pedido',
      'pedidoCanal': 'cardapio',
      'pedidoNumero': 1041,
      'pedidoStatus': 'despachado',
      'mensagem': null,
      'prioridade': 'urgente',
      'situacao': comigo ? 'com_alguem' : 'fila',
      'responsavelId': comigo ? _eu : null,
      'responsavelNome': comigo ? 'Mariana Souza' : null,
      'pegoEm': comigo ? _haMin(2) : null,
      'criadoEm': _haMin(4),
      'posicao': 1,
      'triagem': {
        'nivel': 2,
        'porque': 'Item faltando com o entregador ainda perto',
        'sinais': [
          {'codigo': 'item_faltando_perto', 'nivel': 2, 'texto': 'Item faltando com o entregador ainda perto'},
        ],
      },
      'detalhe': <String, dynamic>{
        'robo': {
          'motivo': 'faltou a batata do combo',
          'quer': 'receber a batata que faltou',
          'jaFez': 'pediu uma foto do pedido e chamou a equipe',
        },
      },
    };

/// O chat do iFood (pela ponte do PC da loja): o lanche veio com o que o cliente pediu para tirar.
Map<String, dynamic> _casoDoChat({bool comigo = false}) => {
      'id': 'demo-chat',
      'tipo': 'chat',
      'canal': 'ifood',
      'cliente': 'Larissa N.',
      'pedidoCanal': 'ifood',
      'pedidoNaPlataforma': '7315',
      'mensagem': 'Pedi o lanche sem cebola e veio com cebola 😕',
      'prioridade': 'normal',
      'situacao': comigo ? 'com_alguem' : 'fila',
      'responsavelId': comigo ? _eu : null,
      'responsavelNome': comigo ? 'Mariana Souza' : null,
      'pegoEm': comigo ? _haMin(1) : null,
      'criadoEm': _haMin(3),
      'posicao': 2,
      'triagem': {
        'nivel': 3,
        'porque': 'Item faltando, errado, frio ou derramado depois da entrega',
        'sinais': [
          {'codigo': 'problema_depois_da_entrega', 'nivel': 3, 'texto': 'Item faltando, errado, frio ou derramado depois da entrega'},
        ],
      },
      'detalhe': <String, dynamic>{},
    };

/// Uma dúvida no Direct do Instagram (Não urgente).
Map<String, dynamic> _casoDoDirect() => {
      'id': 'demo-direct',
      'tipo': 'instagram',
      'canal': 'instagram',
      'cliente': 'Rafael Costa',
      'mensagem': 'Vocês abrem amanhã no feriado?',
      'prioridade': 'normal',
      'situacao': 'fila',
      'responsavelId': null,
      'criadoEm': _haMin(6),
      'posicao': 3,
      'triagem': {'nivel': 5, 'porque': 'Dúvida sobre o horário', 'sinais': <Object>[]},
      'detalhe': <String, dynamic>{},
    };

/// A conversa do WhatsApp do caso (a mesma caixa de Delivery › WhatsApp): o cliente, o robô, a foto e a equipe.
List<Map<String, dynamic>> _mensagensDoWhatsapp() => [
      {'id': 'wamid.DEMO1', 'fromMe': false, 'texto': 'Oi! Meu pedido chegou, mas veio sem a batata do combo 😕', 'midia': null, 'timestamp': _segHaMin(7)},
      {'id': 'wamid.DEMO2', 'fromMe': true, 'texto': 'Sinto muito, Juliana! Pode me mandar uma foto do pedido, por favor?', 'midia': null, 'timestamp': _segHaMin(7)},
      {'id': 'wamid.DEMO3', 'fromMe': false, 'texto': 'Só veio o lanche e o refri', 'midia': 'imagem', 'midiaKey': null, 'timestamp': _segHaMin(6)},
      {
        'id': 'wamid.DEMO4',
        'fromMe': true,
        'texto': 'Oi, Juliana! Aqui é a Mariana, da loja. O entregador está voltando com a sua batata: chega em 10 minutos.',
        'midia': null,
        'timestamp': _segHaMin(2),
      },
      {'id': 'wamid.DEMO5', 'fromMe': false, 'texto': 'Que ótimo, obrigada! 😊', 'midia': null, 'timestamp': _segHaMin(1)},
    ];

/// O chat do iFood do caso, como `GET /atendimento/:id/chat` devolve (a ponte ligada e respondendo).
Map<String, dynamic> _conversaDoChat() => {
      'disponivel': true,
      'canal': 'ifood',
      'ponte': {'ligada': true, 'responde': true},
      'mensagens': [
        {
          'id': 'c1',
          'direcao': 'saida',
          'autor': 'aviso',
          'motivo': 'saiu',
          'texto': 'Lanchonete Demonstração: o seu pedido saiu para a entrega.',
          'estado': 'enviada',
          'em': _haMin(28),
        },
        {'id': 'c2', 'direcao': 'entrada', 'autor': 'cliente', 'texto': 'Pedi o lanche sem cebola e veio com cebola 😕', 'estado': 'recebida', 'em': _haMin(3)},
        {
          'id': 'c3',
          'direcao': 'saida',
          'autor': 'robo',
          'roboIa': true,
          'texto': 'Sinto muito, Larissa! Já chamei a equipe da loja para resolver com você.',
          'estado': 'enviada',
          'em': _haMin(3),
        },
      ],
    };

/// O pedido do caso do WhatsApp, como `GET /atendimento/:id/pedido` devolve.
Map<String, dynamic> _pedidoDoWhatsapp() => {
      'id': 'demo-pedido',
      'numero': '1041',
      'canal': 'cardapio',
      'situacao': 'despachado',
      'tipo': 'entrega',
      'agendadoPara': null,
      'recebidoEm': _haMin(52),
      'previstoPara': _haMin(-4),
      'cliente': 'Juliana Martins',
      'telefone': null,
      'endereco': 'Rua da Demonstração, 45 · Centro',
      'referencia': 'casa de portão branco',
      'observacao': 'Tocar o interfone',
      'entregador': 'Paulo Lima',
      'saiuEm': _haMin(18),
      'entregueEm': null,
      'canceladoEm': null,
      'motivoCancelamento': null,
      'itens': [
        {'descricao': 'Combo da casa', 'quantidade': 1, 'complementos': 'Refrigerante lata · Sem cebola', 'temOpcoes': true, 'observacao': null, 'valor': 39.9},
        {'descricao': 'Batata frita média', 'quantidade': 1, 'complementos': null, 'temOpcoes': false, 'observacao': null, 'valor': 12.9},
      ],
      'taxaEntrega': 6,
      'descontos': [
        {'rotulo': 'Cupom BEMVINDO', 'valor': 5},
      ],
      'total': 53.8,
      'pagamento': {'forma': 'Dinheiro', 'situacao': 'na_entrega', 'aReceber': 53.8, 'trocoPara': 100},
    };

/// O entregador do mesmo pedido, com um recado já respondido.
Map<String, dynamic> _entregadorDoWhatsapp() => {
      'entregador': {'id': 'demo-entregador', 'nome': 'Paulo Lima'},
      'pedidoNumero': 1041,
      'appLigado': true,
      'podeAvisar': true,
      'porQueNao': null,
      'motivos': [
        {'valor': 'outro', 'rotulo': 'Recado do atendimento'},
      ],
      'avisos': [
        {
          'id': 'demo-aviso',
          'origem': 'equipe',
          'motivo': 'outro',
          'rotulo': 'Recado do atendimento',
          'texto': 'Faltou a batata da Juliana. Consegue voltar para buscar?',
          'enviadoPor': 'Mariana',
          'em': _haMin(5),
          'vistoEm': _haMin(4),
          'respondidoEm': _haMin(4),
          'resposta': 'a_caminho',
          'respostaSaiu': true,
        },
      ],
    };

/// Os outros pedidos e as reclamações da mesma cliente, como `GET /atendimento/:id/historico` devolve.
Map<String, dynamic> _historicoDoWhatsapp() => {
      'pedidos': {
        'total': 4,
        'lista': [
          {
            'id': 'demo-p1', 'numero': '987', 'canal': 'cardapio', 'tipo': 'entrega', 'situacao': 'concluido', 'recebidoEm': _haMin(6 * 1440), //
            'total': 46.8, 'itens': ['1× Combo da casa', '1× Refrigerante lata'],
          },
          {
            'id': 'demo-p2', 'numero': '6120', 'canal': 'ifood', 'tipo': 'entrega', 'situacao': 'concluido', 'recebidoEm': _haMin(13 * 1440), //
            'total': 58.7, 'itens': ['2× Lanche da casa', '1× Batata frita média'],
          },
          {
            'id': 'demo-p3', 'numero': '412', 'canal': '99food', 'tipo': 'entrega', 'situacao': 'cancelado', 'recebidoEm': _haMin(31 * 1440), //
            'total': 32.9, 'itens': ['1× Combo da casa'],
          },
          {
            'id': 'demo-p4', 'numero': '604', 'canal': 'cardapio', 'tipo': 'retirada', 'situacao': 'concluido', 'recebidoEm': _haMin(44 * 1440), //
            'total': 21.9, 'itens': ['1× Lanche da casa'],
          },
        ],
      },
      'reclamacoes': {
        'total': 1,
        'lista': [
          {
            'id': 'demo-r1', 'em': _haMin(13 * 1440 - 40), 'canal': 'ifood', 'numero': '6120', 'tipo': 'erro', 'motivo': 'Faltou item', //
            'produtos': ['Batata frita média'], 'texto': 'Faltou a batata do pedido.', 'situacao': 'resolvida', 'resolvidaEm': _haMin(13 * 1440 - 55),
          },
        ],
      },
      'outrosAtendimentos': 2,
      'soDosUltimosDias': null,
    };

// ============================== o servidor de demonstração ==============================

http.Response _json(Object corpo, [int status = 200]) => http.Response.bytes(
      utf8.encode(jsonEncode(corpo)),
      status,
      headers: {'content-type': 'application/json; charset=utf-8'},
    );

/// Os casos que a fila devolve nesta captura.
var _casos = <Map<String, dynamic>>[];

/// As chamadas que o app fez (para conferir no relatório do teste).
final _chamadas = <String>[];

Future<http.Response> _servidorDemo(http.Request r) async {
  final caminho = r.url.path.replaceFirst(RegExp(r'^/api/v1'), '');
  _chamadas.add('${r.method} $caminho');
  switch ('${r.method} $caminho') {
    case 'GET /atendimento/app/presenca':
      return _json({
        'eu': {'estado': 'disponivel', 'motivo': null},
        'equipe': <Object>[],
        'valeMin': 3,
      });
    case 'PUT /atendimento/app/presenca':
      return _json({'estado': 'disponivel', 'motivo': null, 'desde': _haMin(0), 'valeMin': 3});
    case 'GET /atendimento/fila':
      return _json({
        'casos': _casos,
        'contagens': <String, Object>{},
        'eu': _eu,
        'avisos': {
          'disputa': {'avisar': true, 'deNovoMin': 2},
        },
      });
    case 'GET /atendimento/fila/resolvidos':
      return _json(<Object>[]);
    case 'GET /atendimento/copiloto':
      return _json({'ligado': true, 'disponivel': true});
    case 'GET /whatsapp/conversas':
      return _json([
        {
          'jids': ['5511912345678@s.whatsapp.net'],
          'telefone': '5511912345678',
          'nome': 'Juliana Martins',
          'janela': 'aberta',
          'ultimaEntrada': _segHaMin(1),
        },
      ]);
    case 'GET /whatsapp/mensagens':
      return _json(_mensagensDoWhatsapp());
    case 'GET /atendimento/demo-chat/chat':
      return _json(_conversaDoChat());
    case 'GET /atendimento/demo-whatsapp/pedido':
      return _json({'pedido': _pedidoDoWhatsapp()});
    case 'GET /atendimento/demo-whatsapp/entregador':
      return _json(_entregadorDoWhatsapp());
    case 'GET /atendimento/demo-whatsapp/historico':
      return _json(_historicoDoWhatsapp());
  }
  return _json({'message': 'Rota fora da demonstração: ${r.method} $caminho'}, 404);
}

// ============================== tema, fontes e a foto ==============================

/// O tema do app (`temaRegem`) com dois acertos que, no celular, o sistema faz sozinho:
/// - a fonte de emoji/símbolos como reserva (🟠, ✨, 📷);
/// - a família escrita (Roboto) nos textos do tema que não dizem a família — o título da barra e os botões cheios e
///   contornados. No celular eles saem na fonte do sistema (Roboto); no motor de teste, todo texto SEM família sai em
///   caixas, qualquer que seja a fonte carregada (o mesmo do Entregador — ERR-1776).
ThemeData _tema() {
  final t = temaRegem();
  const reserva = ['EmojiDemo', 'SimbolosDemo'];
  TextStyle comFamilia(TextStyle? s) => (s ?? const TextStyle()).copyWith(fontFamily: 'Roboto', fontFamilyFallback: reserva);
  ButtonStyle? botao(ButtonStyle? b) => b?.copyWith(textStyle: WidgetStatePropertyAll(comFamilia(b.textStyle?.resolve(<WidgetState>{}))));
  return t.copyWith(
    textTheme: t.textTheme.apply(fontFamilyFallback: reserva),
    primaryTextTheme: t.primaryTextTheme.apply(fontFamilyFallback: reserva),
    appBarTheme: t.appBarTheme.copyWith(titleTextStyle: comFamilia(t.appBarTheme.titleTextStyle)),
    filledButtonTheme: FilledButtonThemeData(style: botao(t.filledButtonTheme.style)),
    outlinedButtonTheme: OutlinedButtonThemeData(style: botao(t.outlinedButtonTheme.style)),
    textButtonTheme: TextButtonThemeData(style: botao(t.textButtonTheme.style)),
  );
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
        title: 'Regem Atendimento',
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

/// Os logotipos dos aplicativos: a imagem de `assets/` só abre fora do relógio do teste. Sem isto, sai um buraco no lugar.
Future<void> _abrirLogotipos(WidgetTester t) async {
  final imagens = t.widgetList<Image>(find.byType(Image)).toList();
  await t.runAsync(() async {
    for (final i in imagens) {
      await precacheImage(i.image, _moldura.currentContext!);
    }
  });
  await t.pump();
}

Future<void> _fotografar(WidgetTester t, String nome) async {
  await _abrirLogotipos(t);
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

// ============================== preparar, rodar e desmontar ==============================

/// [pareado]: o celular já tem o pareamento; [sessao]: a pessoa já entrou com o PIN.
Future<void> _preparar(WidgetTester t, {required bool pareado, required bool sessao}) async {
  t.view.physicalSize = const Size(1080, 1920);
  t.view.devicePixelRatio = 3;
  t.view.padding = FakeViewPadding.zero;
  t.view.viewPadding = FakeViewPadding.zero;
  debugDisableShadows = false; // as sombras de verdade (o teste troca por contornos)
  // É um teste (roda pelo `flutter test`); só fica fora de test/ para o `flutter test` padrão não desenhar as capturas.
  // ignore: invalid_use_of_visible_for_testing_member
  FlutterSecureStorage.setMockInitialValues({});
  Api.cliente = MockClient(_servidorDemo);
  Api.terminalId = pareado ? 'demo-terminal' : null;
  Api.segredo = pareado ? 'demo-segredo' : null;
  Api.sessao = sessao ? _sessao : null;
  BotaoCopiloto.esquecer();
  _chamadas.clear();
}

Future<void> _desmontar(WidgetTester t) async {
  await t.pumpWidget(const SizedBox.shrink());
  await t.pump(const Duration(seconds: 1));
  Api.cliente = http.Client();
  Api.sessao = null;
  Api.terminalId = null;
  Api.segredo = null;
  BotaoCopiloto.esquecer();
  t.view.reset();
  debugDisableShadows = true;
  // ignore: avoid_print
  print('CHAMADAS ${_chamadas.toSet().join(' | ')}');
}

/// Roda uma captura: prepara, desenha e desmonta no fim (sem relógio pendente).
Future<void> _captura(WidgetTester t, Future<void> Function() corpo, {bool pareado = true, bool sessao = true}) async {
  await _preparar(t, pareado: pareado, sessao: sessao);
  try {
    await corpo();
  } finally {
    await _desmontar(t);
  }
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

  testWidgets('01 — a fila da loja', (t) async {
    await _captura(t, () async {
      _casos = [_casoDaDisputa(), _casoDoWhatsapp(), _casoDoChat(), _casoDoDirect()];
      await t.pumpWidget(_app(TelaInicio(aoSair: () {})));
      await _assentar(t);
      expect(find.textContaining('iFood · #8342', findRichText: true), findsOneWidget);
      expect(find.textContaining('Muito urgente · Problema no pedido', findRichText: true), findsOneWidget);
      await _fotografar(t, '01-fila');
    });
  });

  testWidgets('02 — o caso do WhatsApp com a conversa', (t) async {
    await _captura(t, () async {
      final caso = _casoDoWhatsapp(comigo: true);
      _casos = [_casoDaDisputa(), caso, _casoDoChat(), _casoDoDirect()];
      await _abrirPorCima(t, TelaCaso(caso: Caso(caso)));
      expect(find.text('WhatsApp · Comigo'), findsOneWidget);
      expect(find.text('Toque para ver a foto'), findsOneWidget);
      await _fotografar(t, '02-caso-whatsapp');
    });
  });

  // A conversa, o aviso automático e o atendente virtual, com a barra de escrever embaixo.
  testWidgets('03 — o chat do iFood pela ponte', (t) async {
    await _captura(t, () async {
      final caso = _casoDoChat(comigo: true);
      _casos = [_casoDaDisputa(), _casoDoWhatsapp(), caso, _casoDoDirect()];
      await _abrirPorCima(t, TelaCaso(caso: Caso(caso)));
      expect(find.byType(ConversaDoCanal), findsOneWidget);
      expect(find.byTooltip('Enviar pelo iFood'), findsOneWidget);
      await _fotografar(t, '03-chat-ifood');
    });
  });

  testWidgets('04 — a disputa do iFood com o prazo correndo', (t) async {
    await _captura(t, () async {
      final caso = _casoDaDisputa();
      _casos = [caso, _casoDoWhatsapp(), _casoDoChat(), _casoDoDirect()];
      await _abrirPorCima(t, TelaCaso(caso: Caso(caso)));
      expect(find.text('O que o cliente pede ao iFood'), findsOneWidget);
      expect(find.text('Aceitar o pedido do cliente'), findsOneWidget);
      // ignore: avoid_print
      print('DISPUTA: o "Recusar" termina em ${t.getBottomLeft(find.text('Recusar')).dy} (a tela tem 640)');
      await _fotografar(t, '04-disputa-ifood');
    });
  });

  testWidgets('07 — o pedido do caso', (t) async {
    await _captura(t, () async {
      final caso = _casoDoWhatsapp(comigo: true);
      _casos = [caso];
      await _abrirPorCima(t, TelaCaso(caso: Caso(caso)));
      await t.tap(find.byKey(const ValueKey('faixa-pedido')));
      await _assentar(t);
      expect(find.text('Batata frita média'), findsOneWidget);
      await _fotografar(t, '07-pedido');
    });
  });

  testWidgets('08 — a conversa com o entregador', (t) async {
    await _captura(t, () async {
      final caso = _casoDoWhatsapp(comigo: true);
      _casos = [caso];
      await _abrirPorCima(t, TelaCaso(caso: Caso(caso)));
      await t.tap(find.byKey(const ValueKey('faixa-entregador')));
      await _assentar(t);
      expect(find.text('Enviar ao entregador'), findsOneWidget);
      await _fotografar(t, '08-entregador');
    });
  });

  testWidgets('09 — o histórico do cliente', (t) async {
    await _captura(t, () async {
      final caso = _casoDoWhatsapp(comigo: true);
      _casos = [caso];
      await _abrirPorCima(t, TelaCaso(caso: Caso(caso)));
      await t.tap(find.byKey(const ValueKey('faixa-historico')));
      await _assentar(t);
      expect(find.text('Reclamações (1)'), findsOneWidget);
      await _fotografar(t, '09-historico');
    });
  });

  testWidgets('05 — quem vai atender (o PIN)', (t) async {
    await _captura(t, sessao: false, () async {
      await t.pumpWidget(_app(TelaPin(aoEntrar: () {}, aoEsquecer: () {})));
      await _assentar(t, 5);
      for (final d in ['2', '4']) {
        await t.tap(find.text(d));
        await t.pump();
      }
      await _assentar(t, 5);
      expect(find.text('Quem vai atender?'), findsOneWidget);
      await _fotografar(t, '05-pin');
    });
  });

  testWidgets('06 — primeira vez neste aparelho (o pareamento)', (t) async {
    await _captura(t, pareado: false, sessao: false, () async {
      await t.pumpWidget(_app(TelaParear(aoParear: () {})));
      await _assentar(t, 5);
      await t.enterText(find.byType(TextField), '482915');
      await _assentar(t, 5);
      expect(find.text('Primeira vez neste aparelho'), findsOneWidget);
      await _fotografar(t, '06-parear');
    });
  });
}
