import 'dart:convert';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:regem_atendimento/abrir.dart';
import 'package:regem_atendimento/api.dart';
import 'package:regem_atendimento/avisos.dart';
import 'package:regem_atendimento/foto_para_mandar.dart';
import 'package:regem_atendimento/main.dart';
import 'package:regem_atendimento/modelo.dart';
import 'package:regem_atendimento/rascunhos.dart';
import 'package:regem_atendimento/telas/botao_copiloto.dart';
import 'package:regem_atendimento/telas/folha_do_entregador.dart';
import 'package:regem_atendimento/telas/folha_do_pedido.dart';
import 'package:regem_atendimento/telas/folha_do_problema.dart';
import 'package:regem_atendimento/telas/foto_da_conversa.dart';
import 'package:regem_atendimento/telas/link_da_politica.dart';
import 'package:regem_atendimento/telas/mandar_foto.dart';
import 'package:regem_atendimento/telas/mudar_o_nivel.dart';

// O FLUXO DO APP contra um servidor FALSO que confere o que o app manda como o servidor de verdade confere: o pareamento
// pelo código (com `tipo: atendimento`), a entrada com o PIN levando os cabeçalhos do celular, a fila com o token E os
// cabeçalhos, "Ocupado" com o motivo, pegar, resolver, a disputa respondida com o PIN, o celular revogado voltando a
// parear. (A rota de verdade está provada no servidor: `atendimento-app-pg.spec.ts` e o roteiro de tela do PR #801.)

class ServidorFalso {
  final pedidos = <http.Request>[];
  String categoria = 'gerente';
  bool revogado = false;
  final casos = <Map<String, dynamic>>[];
  Map<String, dynamic> avisos = {'disputa': {'avisar': true, 'deNovoMin': 2}};
  // As conversas do caso (1.1): o chat do iFood/99, o Direct e o Messenger, pelo id do caso; e o copiloto.
  final conversas = <String, Map<String, dynamic>>{};
  bool copilotoLigado = true;
  // A conversa do WhatsApp do caso e as fotos que `GET /whatsapp/midia` devolve, pelo id da mensagem (09/12/2026): sem a
  // foto, o motivo do prazo da Meta com 404 (como o servidor de verdade); `falhasDaFoto` = quantas vezes a Meta falha antes.
  final mensagensDoWhatsapp = <Map<String, dynamic>>[];
  final fotos = <String, String>{};
  final falhasDaFoto = <String, int>{};
  // Mandar foto (11/12/2026): a lista de conversas com a janela de 24 h, o corpo de cada `POST /whatsapp/enviar-foto` e as
  // respostas dele em ordem (status, motivo) — sem nenhuma na fila, a foto vai (201), como o servidor de verdade.
  final conversasDoWhatsapp = <Map<String, dynamic>>[];
  final fotosMandadas = <Map<String, dynamic>>[];
  final respostasDaFoto = <(int, String)>[];
  // O pedido e o entregador do caso (1.3), pelo id do caso. Sem o caso aqui, 404: a API de antes não tem estas rotas.
  final pedidosDoCaso = <String, Map<String, dynamic>?>{};
  final entregadores = <String, Map<String, dynamic>>{};
  // Quem pega o caso antes desta pessoa: o servidor recusa com 409 e a fila relida já mostra o nome.
  String? pegouAntes;

  http.Response _json(Object corpo, [int status = 200]) =>
      http.Response(jsonEncode(corpo), status, headers: {'content-type': 'application/json; charset=utf-8'});

  bool _doCelular(http.Request r) => r.headers['x-terminal-id'] == 'term-1' && r.headers['x-terminal-secret'] == 'seg-1';

  Future<http.Response> responder(http.Request r) async {
    pedidos.add(r);
    final caminho = r.url.path.replaceFirst('/api/v1', '');
    final corpo = r.body.isEmpty ? <String, dynamic>{} : jsonDecode(r.body) as Map<String, dynamic>;
    if (caminho == '/publico/terminal/parear') {
      if (corpo['tipo'] != 'atendimento') return _json({'message': 'sem tipo'}, 400);
      return corpo['codigo'] == '123456'
          ? _json({'terminalId': 'term-1', 'segredo': 'seg-1', 'tipo': 'atendimento', 'nome': 'Celular do balcão'}, 201)
          : _json({'message': 'Código não encontrado. Gere um novo no Regem.'}, 400);
    }
    if (revogado) return _json({'message': 'Este celular foi revogado no Regem.', 'code': 'TERMINAL_REVOGADO'}, 403);
    if (!_doCelular(r)) return _json({'message': 'Este celular não foi reconhecido.', 'code': 'TERMINAL_NAO_RECONHECIDO'}, 403);
    if (caminho == '/atendimento/app/entrar') {
      if (corpo['pin'] != '2468') return _json({'message': 'PIN inválido.'}, 401);
      return _json({
        'access_token': 'tok-1',
        'colaboradorId': 'eu',
        'nome': 'Ana Gerente',
        'categoria': categoria,
        'unidadeId': 'loja-a',
        'loja': 'Loja Centro',
        'aparelho': {'id': 'term-1', 'nome': 'Celular do balcão'},
      }, 201);
    }
    if (r.headers['authorization'] != 'Bearer tok-1') return _json({'message': 'Esta sessão é do app de atendimento.'}, 401);
    final partes = caminho.split('/');
    switch ('${r.method} $caminho') {
      case 'GET /atendimento/app/presenca':
        return _json({'eu': null, 'equipe': [], 'valeMin': 3});
      case 'PUT /atendimento/app/presenca':
        return _json({'estado': corpo['estado'], 'motivo': corpo['motivo'], 'desde': DateTime.now().toIso8601String(), 'valeMin': 3});
      case 'POST /atendimento/app/sair':
        return _json({'ok': true}, 201);
      case 'GET /atendimento/fila':
        return _json({'casos': casos, 'contagens': {}, 'eu': 'eu', 'avisos': avisos});
      case 'GET /atendimento/fila/resolvidos':
        return _json([]);
      case 'GET /atendimento/equipe':
        return _json([
          {'id': 'eu', 'nome': 'Ana Gerente', 'eu': true, 'presenca': null},
          {'id': 'b', 'nome': 'Bruno', 'eu': false, 'presenca': {'estado': 'disponivel', 'motivo': null}},
        ]);
      // A conversa do caso do WhatsApp (sem mensagens ainda).
      case 'GET /whatsapp/conversas':
        return _json(conversasDoWhatsapp);
      case 'POST /whatsapp/enviar-foto':
        if (categoria == 'execucao') return _json({'message': 'Forbidden resource'}, 403);
        fotosMandadas.add(corpo);
        if (respostasDaFoto.isNotEmpty) {
          final (status, motivo) = respostasDaFoto.removeAt(0);
          return _json({'statusCode': status, 'message': motivo}, status);
        }
        return _json({'ok': true, 'id': 'wamid.FOTODALOJA'}, 201);
      case 'GET /whatsapp/mensagens':
        return _json(mensagensDoWhatsapp);
      case 'POST /whatsapp/enviar':
        if (categoria == 'execucao') return _json({'message': 'Forbidden resource'}, 403);
        mensagensDoWhatsapp.add({'id': 'wamid.LOJA${mensagensDoWhatsapp.length}', 'fromMe': true, 'texto': corpo['texto'], 'timestamp': DateTime.now().millisecondsSinceEpoch ~/ 1000});
        return _json({'ok': true}, 201);
      case 'GET /whatsapp/midia':
        if (categoria == 'execucao') return _json({'message': 'Forbidden resource'}, 403);
        final id = r.url.queryParameters['id'] ?? '';
        if ((falhasDaFoto[id] ?? 0) > 0) {
          falhasDaFoto[id] = falhasDaFoto[id]! - 1;
          return _json({'message': 'A Meta não entregou a foto agora.'}, 400);
        }
        final foto = fotos[id];
        return foto != null
            ? _json({'dataUrl': foto})
            : _json({'message': 'A Meta guarda a foto que o cliente manda por 7 dias, e esta já passou do prazo.'}, 404);
      case 'GET /atendimento/copiloto':
        return _json({'ligado': copilotoLigado, 'disponivel': true});
    }
    // A conversa do caso (1.1), como as rotas de verdade: ler é de todos; responder, da gestão (403 para a equipe); a sugestão
    // pede mensagem do cliente (400 sem ela) e só volta o texto — nada é enviado.
    if (partes.length == 4 && partes[1] == 'atendimento' && const {'chat', 'instagram', 'messenger'}.contains(partes[3])) {
      final conv = conversas[partes[2]];
      if (conv == null) return _json({'message': 'Caso não encontrado.'}, 404);
      if (r.method == 'GET') return _json(conv);
      if (categoria == 'execucao') return _json({'message': 'Forbidden resource'}, 403);
      (conv['mensagens'] as List).add({
        'id': 'm${(conv['mensagens'] as List).length + 1}',
        'direcao': 'saida',
        'autor': 'equipe',
        'quem': 'Ana Gerente',
        'autorNome': 'Ana Gerente',
        'texto': corpo['texto'],
        'estado': partes[3] == 'chat' ? 'pendente' : 'enviada',
        'em': DateTime.now().toUtc().toIso8601String(),
        'criadoEm': DateTime.now().toUtc().toIso8601String(),
      });
      return _json({'ok': true}, partes[3] == 'chat' ? 201 : 200);
    }
    if (r.method == 'POST' && partes.length == 4 && partes[1] == 'atendimento' && partes[3] == 'sugestao') {
      final msgs = (corpo['mensagens'] as List?) ?? const [];
      if (!msgs.any((m) => m is Map && m['de'] == 'cliente')) return _json({'message': 'Ainda não há mensagem do cliente para responder.'}, 400);
      return _json({'texto': 'Boa noite! Já estamos vendo o seu pedido.'}, 201);
    }
    if (partes.length == 4 && partes[1] == 'atendimento' && partes[3] == 'pedido' && pedidosDoCaso.containsKey(partes[2])) {
      return _json({'pedido': pedidosDoCaso[partes[2]]});
    }
    // O recado ao entregador, como a rota de verdade: o motivo da lista e a nota até 300.
    final doEntregador = partes.length == 4 && partes[3] == 'entregador' ? entregadores[partes[2]] : null;
    if (doEntregador != null) {
      if (r.method == 'GET') return _json(doEntregador);
      final nota = '${corpo['nota'] ?? ''}'.trim();
      if (nota.length > 300 || (corpo['motivo'] == 'outro' && nota.isEmpty)) return _json({'message': 'Escreva o recado.'}, 400);
      (doEntregador['avisos'] as List).insert(0, {
        'id': 'a${(doEntregador['avisos'] as List).length + 1}',
        'origem': 'equipe',
        'motivo': corpo['motivo'],
        'rotulo': 'Recado do atendimento',
        'texto': nota,
        'enviadoPor': 'Ana Gerente',
        'em': DateTime.now().toUtc().toIso8601String(),
        'vistoEm': null,
        'respondidoEm': null,
        'resposta': null,
        'respostaSaiu': null,
      });
      return _json({'ok': true, 'appLigado': doEntregador['appLigado']}, 201);
    }
    if (r.method == 'POST' && partes.length == 4 && partes[1] == 'atendimento' && const {'pegar', 'resolver', 'nivel', 'disputa', 'endereco-depois-que-saiu'}.contains(partes[3])) {
      final id = partes[2];
      final c = casos.firstWhere((x) => x['id'] == id);
      switch (partes[3]) {
        case 'pegar':
          if (pegouAntes != null) {
            c['responsavelId'] = 'b';
            c['responsavelNome'] = pegouAntes;
            c['situacao'] = 'com_alguem';
            return _json({'message': '$pegouAntes já pegou este caso.'}, 409);
          }
          c['responsavelId'] = 'eu';
          c['situacao'] = 'com_alguem';
          c['pegoEm'] = DateTime.now().toUtc().toIso8601String();
          return _json({'ok': true}, 201);
        case 'resolver':
          casos.remove(c);
          return _json({'ok': true}, 201);
        // "Mudar o nível" (a triagem, TR-5), como o servidor de verdade: o motivo obrigatório; o `visto` diferente do nível de
        // agora → 409 NIVEL_MUDOU (nada gravado); descer abaixo dos sinais só gerente e presidente (403).
        case 'nivel':
          final tri = c['triagem'] as Map;
          final motivo = '${corpo['motivo'] ?? ''}'.trim();
          if (motivo.isEmpty) return _json({'message': 'Escreva o motivo da mudança do nível.'}, 400);
          if (corpo['visto'] != tri['nivel']) {
            return _json({'message': 'O nível deste caso mudou agora há pouco. Confira antes de mudar.', 'code': 'NIVEL_MUDOU'}, 409);
          }
          final niveis = ((tri['sinais'] as List?) ?? const []).map((s) => (s as Map)['nivel'] as int).toList();
          final minimo = niveis.isEmpty ? null : niveis.reduce((a, b) => a < b ? a : b);
          if (minimo != null && (corpo['nivel'] as int) > minimo && categoria != 'gerente' && categoria != 'presidente') {
            return _json({'message': 'Descer abaixo dos sinais é com o gerente ou o presidente.'}, 403);
          }
          tri['nivel'] = corpo['nivel'];
          tri['porque'] = 'mudado à mão por Ana Gerente: $motivo';
          return _json({'ok': true}, 201);
        case 'disputa':
          (c['detalhe'] as Map)['resposta'] = {'acao': corpo['acao'], 'motivo': corpo['motivo'], 'por': 'Ana Gerente'};
          return _json({'ok': true, 'resposta': {'acao': corpo['acao']}}, 201);
        // O endereço depois que o pedido saiu (PR 3b-2): só 'manter' ou 'nova', como o servidor de verdade.
        case 'endereco-depois-que-saiu':
          if (corpo['taxa'] != 'manter' && corpo['taxa'] != 'nova') return _json({'message': 'Escolha a taxa da entrega.'}, 400);
          final mudado = {
            'em': DateTime.now().toUtc().toIso8601String(),
            'porNome': 'Ana Gerente',
            'taxa': corpo['taxa'] == 'nova' ? 8 : 6,
            'alteracaoId': 'alt-1',
          };
          ((c['detalhe'] as Map)['endereco'] as Map)['mudado'] = mudado;
          c['mudancaDoEndereco'] = {'situacao': 'aplicada', 'motivo': null, 'aviso': null};
          return _json({'ok': true, 'id': id, 'mudado': mudado, 'situacao': 'aplicada'}, 201);
      }
    }
    return _json({'message': 'rota que o teste não conhece: ${r.method} $caminho'}, 404);
  }
}

Map<String, dynamic> casoDoWhatsapp() => {
      'id': 'c1',
      'tipo': 'erro',
      'canal': 'whatsapp',
      'cliente': 'Carlos',
      'telefone': null,
      'mensagem': 'Cadê meu lanche?',
      'prioridade': 'urgente',
      'situacao': 'fila',
      'responsavelId': null,
      'criadoEm': DateTime.now().subtract(const Duration(minutes: 4)).toUtc().toIso8601String(),
      'posicao': 1,
      'detalhe': {
        'robo': {'motivo': 'atraso', 'quer': 'saber quando chega', 'jaFez': 'mandou o rastreio'},
      },
    };

Map<String, dynamic> casoDaDisputa() => {
      'id': 'd1',
      'tipo': 'disputa',
      'canal': 'ifood',
      'cliente': 'Ana P.',
      'pedidoNaPlataforma': '4521',
      'prioridade': 'normal',
      'situacao': 'fila',
      'responsavelId': null,
      'prazoEm': DateTime.now().add(const Duration(minutes: 6)).toUtc().toIso8601String(),
      'criadoEm': DateTime.now().toUtc().toIso8601String(),
      'detalhe': <String, dynamic>{
        'disputa': <String, dynamic>{'mensagem': 'Faltou a batata.', 'acaoAutomatica': 'ACCEPT_CANCELLATION', 'alternativas': [], 'motivosParaAceitar': []},
      },
    };

/// O caso que o robô abre quando o cliente pede outro endereço com o pedido já na rua (PR 3b-2).
Map<String, dynamic> casoDoEndereco() => {
      'id': 'm1',
      'tipo': 'mudanca',
      'canal': 'whatsapp',
      'cliente': 'Bia',
      'telefone': '5521999990001',
      'pedidoNumero': '951',
      'pedidoStatus': 'despachado',
      'mensagem': 'Motivo: o pedido nº 951 já saiu para a entrega e o cliente quer mudar o endereço',
      'prioridade': 'urgente',
      'situacao': 'fila',
      'responsavelId': null,
      'criadoEm': DateTime.now().subtract(const Duration(minutes: 1)).toUtc().toIso8601String(),
      'posicao': 1,
      'detalhe': <String, dynamic>{
        'robo': {'motivo': 'o pedido nº 951 já saiu e o cliente quer mudar o endereço', 'quer': 'entregar em Rua Ipê, 45', 'jaFez': 'chamei a equipe'},
        'endereco': <String, dynamic>{
          'pedidoId': 'p1',
          'numero': '951',
          'de': {'rua': 'Rua das Flores', 'numero': '120', 'bairro': 'Centro', 'referencia': null},
          'para': {'rua': 'Rua Ipê', 'numero': '45', 'bairro': 'Jardim América', 'bairroId': null, 'referencia': 'casa azul'},
          'taxaAntes': 6,
          'taxaNova': 8,
          'total': 36,
          'aReceber': 36,
          'comANova': {'total': 38, 'aReceber': 38},
          'pagoAntes': false,
          'formaPagamento': 'Dinheiro',
          'trocoPara': 50,
          'entregador': {'nome': 'João Silva', 'telefone': '21988887777', 'saiuEm': DateTime.now().toUtc().toIso8601String()},
          'distancia': {'km': 2.4, 'min': 7, 'pelo': 'caminho'},
          'em': DateTime.now().toUtc().toIso8601String(),
        },
      },
    };

/// O caso "Mensagem no chat" do iFood (o do print do dono, 10/11: só o resumo e os botões, sem conversa).
Map<String, dynamic> casoDoChat() => {
      'id': 'ch1',
      'tipo': 'chat',
      'canal': 'ifood',
      'cliente': 'Isabel Cristina',
      'pedidoNaPlataforma': '5073',
      'mensagem': 'estou indo',
      'prioridade': 'normal',
      'situacao': 'fila',
      'responsavelId': null,
      'criadoEm': DateTime.now().subtract(const Duration(minutes: 1)).toUtc().toIso8601String(),
      'posicao': 1,
      'detalhe': <String, dynamic>{},
    };

Map<String, dynamic> conversaDoChat() => {
      'disponivel': true,
      'canal': 'ifood',
      'ponte': {'ligada': true, 'responde': true},
      'mensagens': <Map<String, dynamic>>[
        {'id': 'm1', 'direcao': 'entrada', 'autor': 'cliente', 'texto': 'Pede para o entregador ligar ao chegar', 'estado': 'recebida', 'em': DateTime.now().toUtc().toIso8601String()},
      ],
    };

Map<String, dynamic> casoDoDirect() => {
      'id': 'ig1',
      'tipo': 'instagram',
      'canal': 'instagram',
      'cliente': 'Rafa',
      'mensagem': 'Vocês abrem amanhã?',
      'prioridade': 'normal',
      'situacao': 'fila',
      'responsavelId': null,
      'criadoEm': DateTime.now().toUtc().toIso8601String(),
      'posicao': 1,
      'detalhe': <String, dynamic>{},
    };

Future<void> esperar(WidgetTester t, [int vezes = 6]) async {
  for (var i = 0; i < vezes; i++) {
    await t.pump(const Duration(milliseconds: 120));
  }
}

/// Fecha o app (cancela os relógios da fila) — sem isso o teste acaba com relógio pendente.
Future<void> fechar(WidgetTester t) async {
  await t.pumpWidget(const SizedBox());
  await t.pump(const Duration(seconds: 1));
}

Future<void> parearEEntrar(WidgetTester t) async {
  await t.pumpWidget(const AppAtendimento());
  await esperar(t);
  expect(find.text('Primeira vez neste aparelho'), findsOneWidget);
  await t.enterText(find.byType(TextField), '123456');
  await t.tap(find.text('Parear'));
  await esperar(t);
  expect(find.text('Quem vai atender?'), findsOneWidget);
  for (final d in ['2', '4', '6', '8']) {
    await t.tap(find.text(d));
    await t.pump();
  }
  await t.tap(find.text('Entrar'));
  await esperar(t, 10);
}

void main() {
  late ServidorFalso servidor;

  setUp(() async {
    FlutterSecureStorage.setMockInitialValues({});
    servidor = ServidorFalso();
    Api.cliente = MockClient(servidor.responder);
    BotaoCopiloto.esquecer();
    Rascunhos.esquecer();
    await Api.carregar();
  });

  /// O tamanho de um celular comum (360 × 780): o que estoura numa tela assim aparece no teste.
  void celular(WidgetTester t) {
    t.view.physicalSize = const Size(1080, 2340);
    t.view.devicePixelRatio = 3.0;
    addTearDown(t.view.reset);
  }

  /// Rola a tela até o botão aparecer (a lista só monta o que está perto da área visível). `passo` negativo = para cima
  /// (o alvo está acima do que se vê — depois de descer até o campo, por exemplo).
  Future<void> rolarAte(WidgetTester t, Finder alvo, {double passo = 200}) async {
    await t.scrollUntilVisible(alvo, passo, scrollable: find.byType(Scrollable).first);
    await t.pump();
  }

  /// Abre o caso pela linha da fila (o caso se assume dentro dele, ou ao responder).
  Future<void> abrir(WidgetTester t, String cliente) async {
    await t.tap(find.text(cliente));
    await esperar(t, 10);
  }

  /// Uma ação do ⋮ do cabeçalho.
  Future<void> peloMenu(WidgetTester t, String acao) async {
    await t.tap(find.byTooltip('Mais ações'));
    await esperar(t);
    await t.tap(find.text(acao));
    await esperar(t);
  }

  List<http.Request> postsDa(String rota) => servidor.pedidos.where((r) => r.method == 'POST' && r.url.path.endsWith(rota)).toList();

  /// Rola até o alvo ficar no MEIO da tela (o `rolarAte` pode deixá-lo embaixo da barra de cima, onde o toque não chega).
  Future<void> noMeio(WidgetTester t, Finder alvo) async {
    await Scrollable.ensureVisible(t.element(alvo), alignment: 0.5);
    await t.pump();
  }

  testWidgets('pareia pelo código, entra com o PIN e a fila aparece — com o token E os cabeçalhos do celular', (t) async {
    celular(t);
    servidor.casos.add(casoDoWhatsapp());
    await parearEEntrar(t);
    expect(find.text('Loja Centro'), findsOneWidget);
    expect(find.text('Carlos'), findsOneWidget);
    expect(find.text('Muito urgente · Problema no pedido'), findsOneWidget); // a triagem: o urgente de antes (servidor sem a triagem) é Muito urgente
    expect(find.text('WhatsApp · sem pedido'), findsOneWidget);
    expect(find.text('Sem responsável'), findsNothing); // é o comum na fila: só a leitura de tela diz
    expect(find.bySemanticsLabel(RegExp('sem responsável')), findsOneWidget);
    // O resumo do robô não ocupa a fila: está dentro do caso.
    expect(find.textContaining('saber quando chega'), findsNothing);
    final pareou = servidor.pedidos.firstWhere((r) => r.url.path.endsWith('/publico/terminal/parear'));
    expect(jsonDecode(pareou.body)['tipo'], 'atendimento');
    final entrou = servidor.pedidos.firstWhere((r) => r.url.path.endsWith('/atendimento/app/entrar'));
    expect(entrou.headers['x-terminal-id'], 'term-1');
    expect(jsonDecode(entrou.body), {'pin': '2468'});
    final fila = servidor.pedidos.lastWhere((r) => r.url.path.endsWith('/atendimento/fila'));
    expect(fila.headers['authorization'], 'Bearer tok-1');
    expect(fila.headers['x-terminal-secret'], 'seg-1');
    // entrou = disponível
    final presenca = servidor.pedidos.lastWhere((r) => r.method == 'PUT' && r.url.path.endsWith('/atendimento/app/presenca'));
    expect(jsonDecode(presenca.body)['estado'], 'disponivel');
    await fechar(t);
  });

  testWidgets('código errado e PIN errado mostram o motivo do servidor e ficam na tela', (t) async {
    celular(t);
    await t.pumpWidget(const AppAtendimento());
    await esperar(t);
    await t.enterText(find.byType(TextField), '999999');
    await t.tap(find.text('Parear'));
    await esperar(t);
    expect(find.text('Código não encontrado. Gere um novo no Regem.'), findsOneWidget);
    await t.enterText(find.byType(TextField), '123456');
    await t.tap(find.text('Parear'));
    await esperar(t);
    for (final d in ['1', '1', '1', '1']) {
      await t.tap(find.text(d));
      await t.pump();
    }
    await t.tap(find.text('Entrar'));
    await esperar(t);
    expect(find.text('PIN inválido.'), findsOneWidget);
    expect(find.text('Quem vai atender?'), findsOneWidget);
    await fechar(t);
  });

  testWidgets('"Ocupado": escolhe o motivo e o servidor recebe o estado com ele', (t) async {
    celular(t);
    await parearEEntrar(t);
    await t.tap(find.text('Ocupado'));
    await esperar(t);
    await t.tap(find.text('Ocupado: embalando'));
    await esperar(t);
    final ultima = servidor.pedidos.lastWhere((r) => r.method == 'PUT' && r.url.path.endsWith('/atendimento/app/presenca'));
    expect(jsonDecode(ultima.body), {'estado': 'ocupado', 'motivo': 'embalando'});
    expect(find.text('Você está ocupado: o app só toca para o que tem prazo. Os outros casos vão para quem está disponível.'), findsOneWidget);
    await fechar(t);
  });

  testWidgets('abrir não assume; "Assumir" sim; o Problema mostra o que o robô resumiu; resolver confirma e tira da fila', (t) async {
    celular(t);
    servidor.casos.add(casoDoWhatsapp());
    await parearEEntrar(t);
    await abrir(t, 'Carlos');
    expect(postsDa('/atendimento/c1/pegar'), isEmpty);
    await t.tap(find.text('Assumir'));
    await esperar(t, 10);
    expect(postsDa('/atendimento/c1/pegar'), hasLength(1));
    expect(find.text('WhatsApp · Comigo'), findsOneWidget);
    expect(find.text('Assumir'), findsNothing);
    await t.tap(find.byKey(const ValueKey('faixa-problema')));
    await esperar(t);
    expect(find.text('Detalhes do atendimento'), findsOneWidget);
    expect(find.descendant(of: find.byType(FolhaDoProblema), matching: find.text('Quer: saber quando chega')), findsOneWidget);
    expect(find.text('Você'), findsOneWidget);
    await t.tap(find.byTooltip('Fechar'));
    await esperar(t);
    await t.tap(find.text('Resolver'));
    await esperar(t);
    await t.tap(find.widgetWithText(FilledButton, 'Resolver').last);
    await esperar(t, 10);
    expect(servidor.pedidos.any((r) => r.url.path.endsWith('/atendimento/c1/resolver')), isTrue);
    expect(find.text('Carlos'), findsNothing);
    await fechar(t);
  });

  testWidgets('"Mudar o nível": sem nível nem motivo não manda; com eles, o servidor recebe o nível, o motivo e o que a pessoa viu', (t) async {
    celular(t);
    servidor.casos.add({
      ...casoDoWhatsapp(),
      'triagem': {
        'nivel': 2,
        'porque': 'Item faltando depois da entrega',
        'sinais': [
          {'codigo': 'item_faltando', 'nivel': 3, 'texto': 'Item faltando'},
        ],
      },
    });
    await parearEEntrar(t);
    await abrir(t, 'Carlos');
    await t.tap(find.byKey(const ValueKey('faixa-problema')));
    await esperar(t);
    expect(find.text('Por que Muito urgente: Item faltando depois da entrega'), findsOneWidget);
    await t.tap(find.widgetWithText(TextButton, 'Mudar o nível'));
    await esperar(t);
    expect(find.text('🟠 Muito urgente (o de agora)'), findsOneWidget);
    // Sem escolher nem escrever: os dois avisos e nada sai.
    await t.tap(find.widgetWithText(FilledButton, 'Mudar o nível'));
    await esperar(t);
    expect(find.text('Escolha o nível novo.'), findsOneWidget);
    expect(find.text('Escreva o motivo: ele fica na auditoria.'), findsOneWidget);
    expect(servidor.pedidos.any((r) => r.url.path.endsWith('/atendimento/c1/nivel')), isFalse);
    // Descer abaixo dos sinais (Pouco urgente < Urgente): o aviso antes; a gerente pode (o servidor confere).
    await t.tap(find.text('🟢 Pouco urgente'));
    await esperar(t);
    expect(find.textContaining('Abaixo do que os sinais pedem (Urgente)'), findsOneWidget);
    await t.tap(find.text('🟡 Urgente'));
    await esperar(t);
    expect(find.textContaining('Abaixo do que os sinais pedem'), findsNothing);
    await t.enterText(find.descendant(of: find.byType(MudarONivel), matching: find.byType(TextField)), 'falei com o cliente, ele espera');
    await t.tap(find.widgetWithText(FilledButton, 'Mudar o nível'));
    await esperar(t, 10);
    final pedido = servidor.pedidos.lastWhere((r) => r.url.path.endsWith('/atendimento/c1/nivel'));
    expect(jsonDecode(pedido.body), {'nivel': 3, 'motivo': 'falei com o cliente, ele espera', 'visto': 2});
    expect(find.text('Nível mudado para Urgente. Ficou na auditoria com o motivo.'), findsOneWidget);
    await fechar(t);
  });

  testWidgets('"Mudar o nível" com o caso mudado no meio: o servidor recusa (NIVEL_MUDOU), o app avisa e relê', (t) async {
    celular(t);
    servidor.casos.add({...casoDoWhatsapp(), 'triagem': {'nivel': 3, 'porque': 'Atraso', 'sinais': []}});
    await parearEEntrar(t);
    await abrir(t, 'Carlos');
    await peloMenu(t, 'Mudar o nível');
    // Enquanto a folha está aberta, o caso subiu pela espera (outra pessoa, um sinal, o relógio).
    (servidor.casos.first['triagem'] as Map)['nivel'] = 2;
    await t.tap(find.text('🔴 Imediato'));
    await t.enterText(find.descendant(of: find.byType(MudarONivel), matching: find.byType(TextField)), 'cliente passou mal');
    await t.tap(find.widgetWithText(FilledButton, 'Mudar o nível'));
    await esperar(t, 10);
    expect(find.text('O nível deste caso mudou agora há pouco. Confira antes de mudar.'), findsOneWidget);
    expect((servidor.casos.first['triagem'] as Map)['nivel'], 2);
    await fechar(t);
  });

  testWidgets('gerente responde à disputa do iFood com o PIN dele', (t) async {
    celular(t);
    servidor.casos.add(casoDaDisputa());
    await parearEEntrar(t);
    await abrir(t, 'Ana P.');
    expect(find.textContaining('o iFood aceita sozinho'), findsOneWidget);
    await rolarAte(t, find.text('Recusar'));
    await t.tap(find.text('Recusar'));
    await esperar(t);
    await t.tap(find.text('Pedido incorreto'));
    await esperar(t);
    await t.enterText(find.byType(TextField).last, '2468');
    await t.tap(find.text('Confirmar'));
    await esperar(t, 10);
    final resp = servidor.pedidos.lastWhere((r) => r.url.path.endsWith('/atendimento/d1/disputa'));
    expect(jsonDecode(resp.body), {'acao': 'recusar', 'pin': '2468', 'motivo': 'WRONG_ORDER'});
    await fechar(t);
  });

  testWidgets('quem não é gerente vê a disputa sem os botões: "chame o gerente"', (t) async {
    celular(t);
    servidor.categoria = 'execucao';
    servidor.casos.add(casoDaDisputa());
    await parearEEntrar(t);
    await abrir(t, 'Ana P.');
    expect(find.text('Só gerente e presidente respondem à disputa. Chame o gerente.'), findsOneWidget);
    expect(find.text('Recusar'), findsNothing);
    await fechar(t);
  });

  testWidgets('celular revogado em Equipamentos: o app esquece o pareamento e volta a pedir o código', (t) async {
    celular(t);
    await parearEEntrar(t);
    expect(find.text('Loja Centro'), findsOneWidget);
    servidor.revogado = true;
    await t.pump(const Duration(seconds: 11)); // a próxima leitura da fila
    await esperar(t, 10);
    expect(find.text('Primeira vez neste aparelho'), findsOneWidget);
    expect(find.textContaining('Este celular foi revogado no Regem'), findsOneWidget);
    expect(Api.pareado, isFalse);
    await fechar(t);
  });

  testWidgets('disputa nova avisa o gerente na hora; "de novo" perto do prazo; o ajuste desligado não avisa', (t) async {
    celular(t);
    final avisados = <String>[];
    Avisos.espiao = (titulo, texto, urgente) => avisados.add('${urgente ? 'URGENTE' : 'normal'}|$titulo|$texto');
    addTearDown(() => Avisos.espiao = null);
    await parearEEntrar(t); // a 1ª leitura é a base: o que já estava não avisa
    servidor.casos.add(casoDaDisputa());
    await t.pump(const Duration(seconds: 11));
    await esperar(t);
    expect(avisados.where((a) => a.startsWith('URGENTE|🔔 Disputa do iFood — só gerente e presidente respondem|Ana P. · pedido iFood 4521 · vence em')), hasLength(1));
    // com 6 min ainda, o "de novo" (2 min) não toca
    await t.pump(const Duration(seconds: 11));
    await esperar(t);
    expect(avisados.where((a) => a.contains('⏰ Disputa sem resposta')), isEmpty);
    // faltando menos que o "de novo" (2 min): o segundo aviso, uma vez só
    servidor.casos.first['prazoEm'] = DateTime.now().add(const Duration(seconds: 90)).toUtc().toIso8601String();
    await t.pump(const Duration(seconds: 11));
    await esperar(t);
    await t.pump(const Duration(seconds: 11));
    await esperar(t);
    expect(avisados.where((a) => a.startsWith('URGENTE|⏰ Disputa sem resposta|')), hasLength(1));
    // a disputa já respondida (ainda na lista, a caminho de fechar) não pede o "de novo"
    servidor.casos.add({
      ...casoDaDisputa(),
      'id': 'd3',
      'cliente': 'Caio',
      'prazoEm': DateTime.now().add(const Duration(seconds: 60)).toUtc().toIso8601String(),
      'detalhe': <String, dynamic>{'disputa': <String, dynamic>{'mensagem': 'x'}, 'resposta': <String, dynamic>{'acao': 'recusar'}},
    });
    for (var i = 0; i < 2; i++) {
      await t.pump(const Duration(seconds: 11));
      await esperar(t);
    }
    expect(avisados.where((a) => a.contains('⏰') && a.contains('Caio')), isEmpty);
    // o ajuste "Avisar o gerente quando chega uma disputa" desligado: a próxima disputa não avisa
    servidor.avisos = {'disputa': {'avisar': false, 'deNovoMin': 2}};
    await t.pump(const Duration(seconds: 11));
    await esperar(t);
    servidor.casos.add({...casoDaDisputa(), 'id': 'd2', 'cliente': 'Bia'});
    await t.pump(const Duration(seconds: 11));
    await esperar(t);
    expect(avisados.where((a) => a.contains('Bia')), isEmpty);
    await fechar(t);
  });

  testWidgets('quem não é gerente não é avisado da disputa (não responde); do caso do WhatsApp, sim', (t) async {
    celular(t);
    servidor.categoria = 'execucao';
    final avisados = <String>[];
    Avisos.espiao = (titulo, texto, urgente) => avisados.add('$titulo|$texto');
    addTearDown(() => Avisos.espiao = null);
    await parearEEntrar(t);
    servidor.casos.add(casoDaDisputa());
    servidor.casos.add({...casoDoWhatsapp(), 'prioridade': 'normal'});
    await t.pump(const Duration(seconds: 11));
    await esperar(t);
    expect(avisados.where((a) => a.contains('Ana P.')), isEmpty);
    expect(avisados.where((a) => a.startsWith('🟢 Pouco urgente · Problema no pedido|Carlos')), hasLength(1));
    await fechar(t);
  });

  testWidgets('o endereço depois que o pedido saiu: o bloco, "Cobrar a nova", o "Não dá" no campo e o "Mudar" que abre o WhatsApp do entregador', (t) async {
    celular(t);
    final abertos = <Uri>[];
    final original = Abrir.link;
    Abrir.link = (u) async {
      abertos.add(u);
      return true;
    };
    addTearDown(() => Abrir.link = original);
    servidor.casos.add(casoDoEndereco());
    await parearEEntrar(t);
    await abrir(t, 'Bia');
    // O bloco com o que o robô anotou (os mesmos textos da tela do computador).
    expect(find.text('Endereço novo · pedido nº 951'), findsOneWidget);
    expect(find.text('🛵 Já saiu para entrega'), findsOneWidget);
    expect(find.text('Rua das Flores, 120 · Centro'), findsOneWidget);
    expect(find.text('2,4 km pelo caminho (≈ 7 min de moto)'), findsOneWidget);
    expect(find.text(r'R$ 8,00 (o pedido pagou R$ 6,00)'), findsOneWidget);
    expect(find.text(valorInteiro(r'Dinheiro · troco para R$ 50,00')), findsOneWidget);
    expect(find.textContaining('João Silva · saiu às'), findsOneWidget);
    // A taxa: "Cobrar a nova" mostra o total novo.
    await rolarAte(t, find.text(r'Cobrar a nova (R$ 8,00) na entrega'));
    await t.tap(find.text(r'Cobrar a nova (R$ 8,00) na entrega'));
    await t.pump();
    expect(find.text(r'O pedido passa para R$ 38,00.'), findsOneWidget);
    // "Não dá": o rascunho vai para o campo da conversa (nada é enviado).
    await rolarAte(t, find.text('Não dá: responder ao cliente'));
    await t.tap(find.text('Não dá: responder ao cliente'));
    await esperar(t);
    final campo = t.widget<TextField>(find.byType(TextField).last);
    expect(campo.controller!.text, startsWith('Não conseguimos mudar o endereço do pedido nº 951: o entregador já está a caminho da Rua das Flores, 120.'));
    expect(servidor.pedidos.where((r) => r.url.path.endsWith('/whatsapp/enviar')), isEmpty);
    // "Mudar o endereço e avisar o entregador": o servidor recebe a taxa escolhida e a mensagem pronta abre no WhatsApp dele.
    await rolarAte(t, find.text('Mudar o endereço e avisar o entregador'), passo: -200);
    await t.tap(find.text('Mudar o endereço e avisar o entregador'));
    await esperar(t, 10);
    final mudou = servidor.pedidos.lastWhere((r) => r.url.path.endsWith('/atendimento/m1/endereco-depois-que-saiu'));
    expect(jsonDecode(mudou.body), {'taxa': 'nova'});
    expect(mudou.headers['x-terminal-id'], 'term-1');
    expect(abertos, hasLength(1));
    expect(abertos.single.host, 'wa.me');
    expect(abertos.single.path, '/5521988887777');
    expect(abertos.single.queryParameters['text'],
        r'Oi, João! O endereço do pedido nº 951 mudou: agora é Rua Ipê, 45 · Jardim América (casa azul). Receber R$ 38,00 (troco para R$ 50,00).');
    // Depois de mudar: o estado (a fila relida) e o formulário sai.
    await rolarAte(t, find.textContaining('✓ Endereço mudado'));
    expect(find.textContaining(r'Rua Ipê, 45 · Jardim América, entrega passou para R$ 8,00.'), findsOneWidget);
    expect(find.text('O cliente recebe a mensagem em instantes.'), findsOneWidget);
    expect(find.text('Mudar o endereço e avisar o entregador'), findsNothing);
    expect(find.text('Abrir a mensagem para o João'), findsOneWidget);
    await fechar(t);
  });

  testWidgets('"Sair" tira da vez e volta ao PIN — o celular continua pareado', (t) async {
    celular(t);
    await parearEEntrar(t);
    await t.tap(find.text('Eu'));
    await esperar(t);
    await t.tap(find.text('Sair (fim do turno)'));
    await esperar(t);
    await t.tap(find.widgetWithText(FilledButton, 'Sair'));
    await esperar(t, 10);
    expect(servidor.pedidos.any((r) => r.url.path.endsWith('/atendimento/app/sair')), isTrue);
    expect(find.text('Quem vai atender?'), findsOneWidget);
    expect(Api.pareado, isTrue);
    await fechar(t);
  });

  // ===================== A política de privacidade dentro do app (12/12/2026) =====================
  // A Play exige o link da política no Play Console E dentro do app (política "Dados do usuário").

  testWidgets('a política de privacidade: no "Primeira vez", no "Quem vai atender?" e na aba "Eu" — abre a página do site', (t) async {
    celular(t);
    final abertos = <Uri>[];
    final original = Abrir.link;
    Abrir.link = (u) async {
      abertos.add(u);
      return true;
    };
    addTearDown(() => Abrir.link = original);
    await t.pumpWidget(const AppAtendimento());
    await esperar(t);
    expect(find.text('Primeira vez neste aparelho'), findsOneWidget);
    await t.ensureVisible(find.text(kRotuloDaPolitica));
    await t.tap(find.text(kRotuloDaPolitica));
    await esperar(t);
    expect(abertos.map((u) => '$u'), [kEnderecoDaPolitica]);
    await t.enterText(find.byType(TextField), '123456');
    await t.tap(find.text('Parear'));
    await esperar(t);
    expect(find.text('Quem vai atender?'), findsOneWidget);
    await t.ensureVisible(find.text(kRotuloDaPolitica));
    await t.tap(find.text(kRotuloDaPolitica));
    await esperar(t);
    expect(abertos, hasLength(2));
    for (final d in ['2', '4', '6', '8']) {
      await t.ensureVisible(find.text(d));
      await t.tap(find.text(d));
      await t.pump();
    }
    await t.ensureVisible(find.text('Entrar'));
    await t.tap(find.text('Entrar'));
    await esperar(t, 10);
    await t.tap(find.text('Eu'));
    await esperar(t);
    await t.ensureVisible(find.text(kRotuloDaPolitica));
    await t.tap(find.text(kRotuloDaPolitica));
    await esperar(t);
    expect(abertos.map((u) => '$u'), List.filled(3, kEnderecoDaPolitica));
    expect(kEnderecoDaPolitica, 'https://app.dmsregem.com/privacidade'); // o mesmo endereço do campo do Play Console
    await fechar(t);
  });

  testWidgets('a política no celular sem navegador: o aviso diz onde ler, e a tela continua', (t) async {
    celular(t);
    final original = Abrir.link;
    Abrir.link = (u) async => throw PlatformException(code: 'ACTIVITY_NOT_FOUND');
    addTearDown(() => Abrir.link = original);
    await t.pumpWidget(const AppAtendimento());
    await esperar(t);
    await t.ensureVisible(find.text(kRotuloDaPolitica));
    await t.tap(find.text(kRotuloDaPolitica));
    await esperar(t);
    expect(find.text('Não deu para abrir o navegador. A política está em app.dmsregem.com/privacidade'), findsOneWidget);
    expect(find.text('Primeira vez neste aparelho'), findsOneWidget);
    await fechar(t);
  });

  // ===================== A foto na conversa do WhatsApp (09/12/2026) =====================

  testWidgets('a foto do cliente no caso: toca para abrir, a Meta falha e tenta de novo, amplia em tela cheia; fora do prazo diz por quê', (t) async {
    celular(t);
    FotoDaConversa.esquecer();
    addTearDown(FotoDaConversa.esquecer);
    final agora = DateTime.now().millisecondsSinceEpoch ~/ 1000;
    // 1×1 px em PNG: uma foto de verdade, que o Flutter decodifica.
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    servidor.casos.add({...casoDoWhatsapp(), 'telefone': '5521999990002'});
    servidor.mensagensDoWhatsapp.addAll([
      {'id': 'wamid.FOTO1', 'fromMe': false, 'texto': 'veio sem o bacon', 'midia': 'imagem', 'midiaKey': null, 'timestamp': agora - 90},
      {'id': 'wamid.FOTO2', 'fromMe': false, 'texto': '', 'midia': 'imagem', 'midiaKey': null, 'timestamp': agora - 60},
      {'id': 'wamid.AUDIO', 'fromMe': false, 'texto': '', 'midia': 'audio', 'midiaKey': null, 'timestamp': agora - 30},
    ]);
    servidor.fotos['wamid.FOTO1'] = 'data:image/png;base64,$png';
    servidor.falhasDaFoto['wamid.FOTO1'] = 1;
    int pedidosDeFoto() => servidor.pedidos.where((r) => r.url.path.endsWith('/whatsapp/midia')).length;

    await parearEEntrar(t);
    await abrir(t, 'Carlos');
    // Nada baixa sozinho (dados do celular); o áudio é só o rótulo; o "veja no computador" acabou.
    expect(find.text('Toque para ver a foto'), findsNWidgets(2));
    expect(find.text('🎤 Áudio'), findsOneWidget);
    expect(find.textContaining('veja no computador'), findsNothing);
    expect(pedidosDeFoto(), 0);

    // A Meta falha na primeira vez: o motivo e o "tentar de novo".
    await noMeio(t, find.text('Toque para ver a foto').first);
    await t.tap(find.text('Toque para ver a foto').first);
    await esperar(t);
    expect(find.text('A Meta não entregou a foto agora. Toque para tentar de novo.'), findsOneWidget);
    final pedido = servidor.pedidos.lastWhere((r) => r.url.path.endsWith('/whatsapp/midia'));
    expect(pedido.url.queryParameters, {'id': 'wamid.FOTO1', 'jid': '5521999990002@s.whatsapp.net', 'fromMe': 'false'});
    expect(pedido.headers['authorization'], 'Bearer tok-1');
    expect(pedido.headers['x-terminal-id'], 'term-1');

    // De novo: a foto aparece, com a legenda embaixo.
    await noMeio(t, find.text('A Meta não entregou a foto agora. Toque para tentar de novo.'));
    await t.tap(find.text('A Meta não entregou a foto agora. Toque para tentar de novo.'));
    await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 300)));
    await esperar(t);
    final miniatura = find.descendant(of: find.byType(FotoDaConversa).first, matching: find.byType(InkWell));
    expect(miniatura, findsOneWidget);
    expect(find.descendant(of: find.byType(FotoDaConversa).first, matching: find.byType(Image)), findsOneWidget);
    expect(find.text('veio sem o bacon'), findsOneWidget);

    // A conversa relida (a cada 5 s) não baixa a foto de novo.
    final antes = pedidosDeFoto();
    await t.pump(const Duration(seconds: 6));
    await esperar(t);
    expect(pedidosDeFoto(), antes);

    // Tocar amplia: tela cheia, zoom, o título de quem mandou e a legenda.
    await noMeio(t, miniatura);
    await t.tap(miniatura);
    await esperar(t);
    expect(find.byType(TelaDaFoto), findsOneWidget);
    expect(find.byType(InteractiveViewer), findsOneWidget);
    expect(find.text('Foto enviada pelo cliente'), findsOneWidget);
    expect(find.text('veio sem o bacon'), findsOneWidget);
    await t.tap(find.byType(CloseButton)); // o "X" do diálogo de tela cheia
    await esperar(t);
    expect(find.byType(TelaDaFoto), findsNothing);

    // A segunda passou do prazo da Meta: o motivo, sem "tentar de novo" (não muda).
    await noMeio(t, find.text('Toque para ver a foto'));
    await t.tap(find.text('Toque para ver a foto'));
    await esperar(t);
    expect(find.text('📷 A Meta guarda a foto que o cliente manda por 7 dias, e esta já passou do prazo.'), findsOneWidget);
    expect(find.textContaining('tentar de novo'), findsNothing);
    await fechar(t);
  });

  // ===================== Mandar foto ao cliente (Fase 2, 11/12/2026) =====================

  // 1×1 px em PNG: uma foto de verdade, que o Flutter decodifica e o servidor reconhece pelos bytes.
  const png1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  const metaRecusou = 'A Meta não aceitou a foto agora. Nada foi mandado. Tente de novo em instantes.';

  /// O caso do WhatsApp com a conversa aberta; `fechada`: o cliente escreveu há 25 h (fora da janela de 24 h).
  void conversaDoCaso({bool fechada = false}) {
    final agora = DateTime.now().millisecondsSinceEpoch ~/ 1000;
    final ultima = fechada ? agora - 25 * 3600 : agora - 60;
    servidor.casos.add({...casoDoWhatsapp(), 'telefone': '5521999990002'});
    servidor.conversasDoWhatsapp.add({
      'jids': ['5521999990002@s.whatsapp.net'],
      'telefone': '5521999990002',
      'nome': 'Carlos',
      'janela': fechada ? 'fechada' : 'aberta',
      'ultimaEntrada': ultima,
    });
    servidor.mensagensDoWhatsapp.add({'id': 'wamid.T1', 'fromMe': false, 'texto': 'veio sem o bacon', 'midia': null, 'timestamp': ultima});
  }

  Future<Finder> abrirOCaso(WidgetTester t) async {
    await parearEEntrar(t);
    await abrir(t, 'Carlos');
    return find.byTooltip('Mandar foto');
  }

  testWidgets('mandar foto pelo caso: o 📷 abre câmera e galeria; vai com o número e a legenda; a recusa, a resposta que não veio e a que foi', (t) async {
    celular(t);
    addTearDown(MandarFoto.voltarAoPadrao);
    final pedidas = <OrigemDaFoto>[];
    MandarFoto.escolher = (o) async {
      pedidas.add(o);
      return FotoEscolhida(base64Decode(png1x1), 'IMG_0001.png');
    };
    conversaDoCaso();
    servidor.respostasDaFoto.addAll([(400, metaRecusou), (503, 'O servidor da loja não conseguiu falar com a nuvem.')]);
    final camera = await abrirOCaso(t);

    // A folha: as duas formas; "Cancelar" não abre nada.
    await t.tap(camera);
    await esperar(t);
    expect(find.text('Mandar foto'), findsOneWidget); // o título da folha
    expect(find.text('Tirar foto'), findsOneWidget);
    expect(find.text('Escolher da galeria'), findsOneWidget);
    await t.tap(find.text('Cancelar'));
    await esperar(t);
    expect(pedidas, isEmpty);
    expect(find.text('Tirar foto'), findsNothing);

    // A galeria: a prévia em tela cheia com o nome do cliente.
    await t.tap(camera);
    await esperar(t);
    await t.tap(find.text('Escolher da galeria'));
    await esperar(t);
    expect(pedidas, [OrigemDaFoto.galeria]);
    expect(find.byType(TelaMandarFoto), findsOneWidget);
    expect(find.text('Mandar para Carlos'), findsOneWidget);
    await t.enterText(find.widgetWithText(TextField, 'Legenda (opcional)'), 'Saindo agora, sem cebola.');
    await t.tap(find.widgetWithText(FilledButton, 'Mandar foto'));
    await esperar(t);

    // A foto também é resposta: o caso sem ninguém foi assumido antes de ela sair.
    expect(postsDa('/atendimento/c1/pegar'), hasLength(1));
    // A Meta recusou: o motivo do servidor e "Tentar de novo"; o corpo é o que a rota confere.
    expect(find.text(metaRecusou), findsOneWidget);
    final corpo = servidor.fotosMandadas.single;
    expect(corpo.keys.toSet(), {'numero', 'foto', 'legenda'});
    expect(corpo['numero'], '5521999990002');
    expect(corpo['legenda'], 'Saindo agora, sem cebola.');
    expect(corpo['foto'], 'data:image/png;base64,$png1x1');
    final pedido = servidor.pedidos.lastWhere((r) => r.url.path.endsWith('/whatsapp/enviar-foto'));
    expect([pedido.method, pedido.headers['authorization'], pedido.headers['x-terminal-id']], ['POST', 'Bearer tok-1', 'term-1']);

    // A resposta que não veio (503): "não deu para confirmar" — nunca "nada foi mandado" — e "Mandar de novo".
    await t.tap(find.widgetWithText(FilledButton, 'Tentar de novo'));
    await esperar(t);
    expect(find.text(fotoSemConfirmacao), findsOneWidget);
    expect(find.textContaining('Nada foi mandado'), findsNothing);

    // Na terceira vai: a prévia fecha, "Foto mandada." e as três levaram a MESMA foto e a mesma legenda; a conversa é relida
    // (mostra a foto que saiu).
    int leituras() => servidor.pedidos.where((r) => r.url.path.endsWith('/whatsapp/mensagens')).length;
    final antes = leituras();
    await t.tap(find.widgetWithText(FilledButton, 'Mandar de novo'));
    await esperar(t, 10);
    expect(find.byType(TelaMandarFoto), findsNothing);
    expect(find.text('Foto mandada.'), findsOneWidget);
    expect(servidor.fotosMandadas.length, 3);
    expect(servidor.fotosMandadas.every((c) => c['foto'] == corpo['foto'] && c['legenda'] == corpo['legenda']), isTrue);
    await t.pump(const Duration(seconds: 1));
    await esperar(t);
    expect(leituras(), greaterThan(antes));
    await fechar(t);
  });

  testWidgets('mandar foto: a câmera negada avisa; o PDF não serve; fora da janela de 24 h a prévia avisa e não deixa mandar', (t) async {
    celular(t);
    addTearDown(MandarFoto.voltarAoPadrao);
    FotoEscolhida? proxima;
    MandarFoto.escolher = (o) async {
      if (o == OrigemDaFoto.camera) throw PlatformException(code: 'camera_access_denied');
      return proxima;
    };
    conversaDoCaso(fechada: true);
    final camera = await abrirOCaso(t);
    VoidCallback? botaoMandar() => t.widget<FilledButton>(find.widgetWithText(FilledButton, 'Mandar foto')).onPressed;

    // A câmera negada pelo Android: o aviso diz onde liberar; nada abre.
    await t.tap(camera);
    await esperar(t);
    await t.tap(find.text('Tirar foto'));
    await esperar(t);
    expect(find.textContaining('O Android não deixou abrir a câmera'), findsOneWidget);
    expect(find.byType(TelaMandarFoto), findsNothing);
    // O aviso sai (no celular, em 4 s) antes do próximo toque no 📷.
    t.state<ScaffoldMessengerState>(find.byType(ScaffoldMessenger).first).removeCurrentSnackBar();
    await esperar(t);

    // Um PDF da galeria: não é foto — o motivo e "Mandar foto" desligado.
    proxima = FotoEscolhida(Uint8List.fromList(utf8.encode('%PDF-1.4 cardapio')), 'cardapio.pdf');
    await t.tap(camera);
    await esperar(t);
    await t.tap(find.text('Escolher da galeria'));
    await esperar(t);
    expect(find.text(fotoNaoAbriu), findsOneWidget);
    expect(botaoMandar(), isNull);
    await t.tap(find.byTooltip('Cancelar'));
    await esperar(t);
    expect(find.byType(TelaMandarFoto), findsNothing);

    // A foto fora da janela: o aviso com o nome e "Mandar foto" desligado — nada vai ao servidor.
    proxima = FotoEscolhida(base64Decode(png1x1), 'IMG_0002.png');
    await t.tap(camera);
    await esperar(t);
    await t.tap(find.text('Escolher da galeria'));
    await esperar(t);
    expect(find.text(avisoDaJanelaDaFoto('Carlos')), findsOneWidget);
    expect(botaoMandar(), isNull);
    await t.tap(find.byTooltip('Cancelar'));
    await esperar(t);
    expect(servidor.fotosMandadas, isEmpty);
    await fechar(t);
  });

  // ===================== As conversas do caso (1.1 — o print do dono de 10/11: "só os botões abaixo") =====================

  testWidgets('gerente: o chat do iFood no caso — lê, usa a pronta e envia pela ponte; a mensagem fica "na fila da ponte"', (t) async {
    celular(t);
    servidor.casos.add(casoDoChat());
    servidor.conversas['ch1'] = conversaDoChat();
    await parearEEntrar(t);
    await abrir(t, 'Isabel Cristina');
    expect(find.text('Mensagem no chat'), findsOneWidget); // a faixa: o problema
    expect(find.text('iFood #5073'), findsOneWidget); // a faixa: o pedido
    expect(find.text('Pede para o entregador ligar ao chegar'), findsOneWidget);
    await t.tap(find.byTooltip('Respostas prontas'));
    await esperar(t);
    await t.tap(find.text('Vou confirmar e já te respondo por aqui.'));
    await esperar(t);
    expect(postsDa('/atendimento/ch1/chat'), isEmpty); // a pronta vai para o campo, não para o cliente
    await t.tap(find.byTooltip('Enviar pelo iFood'));
    await esperar(t, 10);
    expect(postsDa('/atendimento/ch1/pegar'), hasLength(1)); // ninguém tinha pegado: assume antes
    final envio = postsDa('/atendimento/ch1/chat');
    expect(envio, hasLength(1));
    expect(jsonDecode(envio.single.body), {'texto': 'Vou confirmar e já te respondo por aqui.'});
    expect(find.text('⏳ na fila da ponte'), findsOneWidget);
    await fechar(t);
  });

  testWidgets('no chat da plataforma, telefone não sai: o aviso aparece e nada é enviado', (t) async {
    celular(t);
    servidor.casos.add(casoDoChat());
    servidor.conversas['ch1'] = conversaDoChat();
    await parearEEntrar(t);
    await abrir(t, 'Isabel Cristina');
    await t.enterText(find.byType(TextField).last, 'me liga no 21 99999-0000');
    await t.pump();
    await t.tap(find.byTooltip('Enviar pelo iFood'));
    await esperar(t);
    expect(find.textContaining('a plataforma proíbe'), findsWidgets);
    expect(postsDa('/atendimento/ch1/chat'), isEmpty);
    expect(postsDa('/atendimento/ch1/pegar'), isEmpty); // o que não pode sair não assume o caso
    await fechar(t);
  });

  testWidgets('o copiloto: "✨ Sugerir resposta" manda a conversa e põe a sugestão no campo — nada sai sozinho', (t) async {
    celular(t);
    servidor.casos.add(casoDoChat());
    servidor.conversas['ch1'] = conversaDoChat();
    await parearEEntrar(t);
    await abrir(t, 'Isabel Cristina');
    await t.tap(find.byTooltip('Respostas prontas'));
    await esperar(t);
    await t.tap(find.text('✨ Sugerir resposta'));
    await esperar(t, 10);
    final pedido = postsDa('/atendimento/ch1/sugestao');
    expect(pedido, hasLength(1));
    final corpo = jsonDecode(pedido.single.body) as Map<String, dynamic>;
    expect(corpo['mensagens'], [
      {'de': 'cliente', 'texto': 'Pede para o entregador ligar ao chegar'},
    ]);
    expect((corpo['prontas'] as List), hasLength(4));
    final campo = t.widget<TextField>(find.byType(TextField).last);
    expect(campo.controller!.text, 'Boa noite! Já estamos vendo o seu pedido.');
    expect(find.text('Sugestão do copiloto: confira e mude o que quiser antes de enviar.'), findsOneWidget);
    expect(postsDa('/atendimento/ch1/chat'), isEmpty);
    await fechar(t);
  });

  testWidgets('copiloto desligado na empresa: nenhum botão de sugestão', (t) async {
    celular(t);
    servidor.copilotoLigado = false;
    servidor.casos.add(casoDoChat());
    servidor.conversas['ch1'] = conversaDoChat();
    await parearEEntrar(t);
    await abrir(t, 'Isabel Cristina');
    await t.tap(find.byTooltip('Respostas prontas'));
    await esperar(t);
    expect(find.text('Sentimos muito pelo transtorno.'), findsOneWidget);
    expect(find.text('✨ Sugerir resposta'), findsNothing);
    await fechar(t);
  });

  testWidgets('a equipe (execução) lê o chat e não tem campo: "quem responde é a gerência ou a supervisão"', (t) async {
    celular(t);
    servidor.categoria = 'execucao';
    servidor.casos.add(casoDoChat());
    servidor.conversas['ch1'] = conversaDoChat();
    await parearEEntrar(t);
    await abrir(t, 'Isabel Cristina');
    expect(find.text('Pede para o entregador ligar ao chegar'), findsOneWidget);
    expect(find.textContaining('Quem responde é a gerência ou a supervisão'), findsOneWidget);
    expect(find.byTooltip('Enviar pelo iFood'), findsNothing);
    expect(find.byTooltip('Respostas prontas'), findsNothing);
    await fechar(t);
  });

  testWidgets('o Direct com a janela de 24 h fechada: lê, diz por quê e não deixa escrever', (t) async {
    celular(t);
    servidor.casos.add(casoDoDirect());
    servidor.conversas['ig1'] = {
      'conectada': true,
      'janela': {'aberta': false, 'ate': null},
      'perfil': {'usuario': 'rafa', 'nome': 'Rafa', 'segue': true},
      'conta': 'misterburguer',
      'mensagens': <Map<String, dynamic>>[
        {'id': 'i1', 'direcao': 'entrada', 'autor': 'cliente', 'tipo': 'texto', 'texto': 'Vocês abrem amanhã?', 'estado': 'recebida', 'criadoEm': DateTime.now().toUtc().toIso8601String()},
        {'id': 'i2', 'direcao': 'entrada', 'autor': 'cliente', 'tipo': 'imagem', 'texto': null, 'estado': 'recebida', 'criadoEm': DateTime.now().toUtc().toIso8601String()},
      ],
    };
    await parearEEntrar(t);
    await abrir(t, 'Rafa');
    expect(find.text('Instagram'), findsOneWidget);
    expect(find.text('[foto]'), findsOneWidget);
    expect(find.textContaining('Passaram 24 h da última mensagem do cliente'), findsOneWidget);
    expect(find.text('A janela de 24 h fechou.'), findsOneWidget);
    expect(find.byTooltip('Enviar no Direct'), findsNothing);
    await fechar(t);
  });

  // ===================== A tela limpa (1.3, 30/12/2026) =====================

  Map<String, dynamic> umCaso(String id, String cliente, {String situacao = 'fila', String? com, String canal = 'whatsapp', String tipo = 'erro', int nivel = 4, int haMin = 1}) => {
        'id': id,
        'tipo': tipo,
        'canal': canal,
        'cliente': cliente,
        'telefone': null,
        'prioridade': 'normal',
        'situacao': situacao,
        'responsavelId': com,
        'responsavelNome': com == null ? null : (com == 'eu' ? 'Ana Gerente' : 'Bruno'),
        'criadoEm': DateTime.now().subtract(Duration(minutes: haMin)).toUtc().toIso8601String(),
        'aguardandoDesde': situacao == 'aguardando' ? DateTime.now().toUtc().toIso8601String() : null,
        'triagem': {'nivel': nivel, 'porque': 'Teste', 'sinais': []},
        'detalhe': <String, dynamic>{},
      };

  testWidgets('as abas Abertos, Comigo e Aguardando com a contagem; a busca e o filtro — e tirar o filtro pela etiqueta', (t) async {
    celular(t);
    servidor.casos.addAll([
      umCaso('f1', 'Dora', nivel: 2),
      umCaso('f2', 'Édson', canal: 'cardapio'),
      umCaso('f3', 'Fábio', situacao: 'com_alguem', com: 'eu'),
      umCaso('f4', 'Gil', situacao: 'aguardando', com: 'b'),
    ]);
    await parearEEntrar(t);
    Finder naAba(String aba, String n) => find.descendant(of: find.byKey(ValueKey('aba-$aba')), matching: find.text(n));
    expect(naAba('abertos', '4'), findsOneWidget); // todos os que não acabaram, como no computador
    expect(naAba('comigo', '1'), findsOneWidget);
    expect(naAba('aguardando', '1'), findsOneWidget);
    expect(find.text('Dora'), findsOneWidget);
    expect(find.text('Gil'), findsOneWidget);
    expect(find.descendant(of: find.byType(NavigationBar), matching: find.text('4')), findsOneWidget); // a barra de baixo, em qualquer aba

    await t.tap(find.byKey(const ValueKey('aba-comigo')));
    await esperar(t, 2);
    expect(find.text('Fábio'), findsOneWidget);
    expect(find.text('Dora'), findsNothing);
    await t.tap(find.byKey(const ValueKey('aba-aguardando')));
    await esperar(t, 2);
    expect(find.text('Gil'), findsOneWidget);
    expect(find.text('Bruno'), findsOneWidget); // na aba, a linha diz com quem está
    await t.tap(find.byKey(const ValueKey('aba-abertos')));
    await esperar(t, 2);

    // A busca acha sem o acento e não muda a contagem da aba.
    await t.enterText(find.byType(TextField), 'edson');
    await esperar(t, 2);
    expect(find.text('Édson'), findsOneWidget);
    expect(find.text('Dora'), findsNothing);
    expect(naAba('abertos', '4'), findsOneWidget);
    await t.tap(find.byTooltip('Limpar a busca'));
    await esperar(t, 2);

    // O filtro numa folha: a opção com a quantidade; aplicar fecha e mostra a etiqueta.
    await t.tap(find.byTooltip('Filtrar a fila'));
    await esperar(t);
    await t.tap(find.text('Muito urgente · 1'));
    await esperar(t, 2);
    await t.tap(find.text('Ver 1 caso'));
    await esperar(t);
    expect(find.text('Dora'), findsOneWidget);
    expect(find.text('Édson'), findsNothing);
    await t.tap(find.byTooltip('Tirar o filtro Muito urgente'));
    await esperar(t, 2);
    expect(find.text('Édson'), findsOneWidget);
    await fechar(t);
  });

  testWidgets('responder ao caso de ninguém assume antes; se outra pessoa pegou no meio (409), nada sai, o texto fica e a tela diz quem foi', (t) async {
    celular(t);
    conversaDoCaso();
    await parearEEntrar(t);
    await abrir(t, 'Carlos');
    await t.enterText(find.byType(TextField).last, 'Já estou vendo o seu pedido.');
    await t.pump();
    servidor.pegouAntes = 'Bruno';
    await t.tap(find.byTooltip('Enviar'));
    await esperar(t, 10);
    expect(find.text('Bruno já pegou este caso.'), findsOneWidget);
    expect(postsDa('/whatsapp/enviar'), isEmpty);
    expect(t.widget<TextField>(find.byType(TextField).last).controller!.text, 'Já estou vendo o seu pedido.');
    expect(find.text('WhatsApp · Bruno'), findsOneWidget);
    await fechar(t);
  });

  testWidgets('a mudança pedida pelo app do iFood (5 min): o que o cliente quer e o relógio à vista; escrevendo, fica o relógio; aguardando, não some da fila', (t) async {
    celular(t);
    final caso = casoDoChat()
      ..addAll({
        'id': 'mu1',
        'tipo': 'mudanca',
        'mensagem': 'O cliente pediu no app do iFood para mudar os itens do pedido:\n"trocar a coca por guaraná"\nAceite ou recuse no Gestor de Pedidos do iFood até 20:05.',
        'prazoEm': DateTime.now().add(const Duration(minutes: 4)).toUtc().toIso8601String(),
        'detalhe': {
          ...casoDoChat()['detalhe'] as Map<String, dynamic>,
          'mudancaPeloApp': {'tipo': 'itens', 'pedido': 'trocar a coca por guaraná', 'cozinha': null},
        },
      });
    servidor.casos.add(caso);
    servidor.conversas['mu1'] = conversaDoChat();
    await parearEEntrar(t);
    await abrir(t, 'Isabel Cristina');
    final bloco = find.byKey(const ValueKey('decisao'));
    Finder relogio() => find.descendant(of: bloco, matching: find.textContaining(RegExp(r'^0?3:\d\d$')));
    expect(find.text('Responder no Gestor do iFood'), findsOneWidget);
    expect(find.textContaining('trocar a coca por guaraná'), findsOneWidget);
    expect(relogio(), findsOneWidget);

    // O teclado abre: a faixa dá o lugar dela, o prazo não.
    await t.showKeyboard(find.byType(TextField).last);
    t.view.viewInsets = const FakeViewPadding(bottom: 900);
    await esperar(t);
    expect(find.byKey(const ValueKey('faixa-problema')), findsNothing);
    expect(relogio(), findsOneWidget);
    expect(find.textContaining('trocar a coca por guaraná'), findsNothing);
    t.view.viewInsets = FakeViewPadding.zero;
    FocusManager.instance.primaryFocus?.unfocus();
    await esperar(t);
    expect(find.textContaining('trocar a coca por guaraná'), findsOneWidget);

    // "Aguardar o cliente" não para o relógio do iFood: o caso continua na primeira aba.
    caso.addAll({'situacao': 'aguardando', 'responsavelId': 'b', 'responsavelNome': 'Bruno'});
    await esperar(t, 90);
    expect(find.text('iFood · Bruno · aguardando'), findsOneWidget); // com quem está, mesmo aguardando
    await t.tap(find.byTooltip('Voltar'));
    await esperar(t, 10);
    expect(find.text('Isabel Cristina'), findsOneWidget);
    await fechar(t);
  });

  testWidgets('responder ao caso de ninguém: pega, depois manda, e a mensagem aparece na conversa', (t) async {
    celular(t);
    conversaDoCaso();
    await parearEEntrar(t);
    await abrir(t, 'Carlos');
    await t.enterText(find.byType(TextField).last, 'Já estou vendo o seu pedido.');
    await t.pump();
    await t.tap(find.byTooltip('Enviar'));
    await esperar(t, 12);
    final ordem = servidor.pedidos.where((r) => r.method == 'POST').map((r) => r.url.path.split('/').last).toList();
    expect(ordem.sublist(ordem.length - 2), ['pegar', 'enviar']);
    expect(jsonDecode(postsDa('/whatsapp/enviar').single.body), {'jid': '5521999990002', 'texto': 'Já estou vendo o seu pedido.'});
    expect(find.text('Já estou vendo o seu pedido.'), findsOneWidget); // só a bolha: o campo ficou vazio
    expect(find.text('WhatsApp · Comigo'), findsOneWidget);
    await fechar(t);
  });

  testWidgets('o texto começado fica guardado por caso: sair, ver "Rascunho" na fila e voltar', (t) async {
    celular(t);
    conversaDoCaso();
    await parearEEntrar(t);
    await abrir(t, 'Carlos');
    await t.enterText(find.byType(TextField).last, 'Oi, Carlos. Sobre o bacon');
    await t.pump();
    await t.tap(find.byTooltip('Voltar'));
    await esperar(t, 10);
    expect(find.text('Rascunho'), findsOneWidget);
    await abrir(t, 'Carlos');
    expect(t.widget<TextField>(find.byType(TextField).last).controller!.text, 'Oi, Carlos. Sobre o bacon');
    expect(postsDa('/whatsapp/enviar'), isEmpty);
    await fechar(t);
  });

  testWidgets('encaminhar a mensagem do cliente ao entregador: a folha abre com o texto e o recado vai com o motivo "outro"', (t) async {
    celular(t);
    conversaDoCaso();
    servidor.casos.first.addAll({'pedidoId': 'p1', 'pedidoNumero': 162, 'pedidoStatus': 'despachado'});
    servidor.entregadores['c1'] = {
      'entregador': {'id': 'e1', 'nome': 'João Silva'},
      'pedidoNumero': 162,
      'appLigado': true,
      'podeAvisar': true,
      'porQueNao': null,
      'motivos': [
        {'valor': 'outro', 'rotulo': 'Recado do atendimento'},
        {'valor': 'cliente_esperando', 'rotulo': 'Cliente está esperando no portão'},
      ],
      'avisos': <Map<String, dynamic>>[],
    };
    await parearEEntrar(t);
    await abrir(t, 'Carlos');
    expect(find.text('João Silva'), findsOneWidget); // a faixa: o pedido está na rua
    await t.tap(find.byTooltip('Encaminhar ao entregador'));
    await esperar(t);
    final folha = find.byType(FolhaDoEntregador);
    expect(folha, findsOneWidget);
    expect(find.descendant(of: folha, matching: find.text('Fale com João')), findsOneWidget);
    expect(find.descendant(of: folha, matching: find.text('veio sem o bacon')), findsOneWidget); // no campo
    expect(postsDa('/atendimento/c1/entregador'), isEmpty); // nada sai sozinho
    await t.ensureVisible(find.text('Enviar ao entregador'));
    await t.tap(find.text('Enviar ao entregador'));
    await esperar(t, 10);
    expect(jsonDecode(postsDa('/atendimento/c1/entregador').single.body), {'motivo': 'outro', 'nota': 'veio sem o bacon'});
    expect(find.text('Aviso enviado ao app do entregador.'), findsOneWidget);
    expect(find.text('Esperando o entregador abrir o aviso.'), findsOneWidget);
    expect(postsDa('/whatsapp/enviar'), isEmpty); // o cliente não recebe nada daqui
    await fechar(t);
  });

  testWidgets('o entregador respondeu: a faixa mostra sem abrir a folha, e o sinal some depois de a pessoa ver', (t) async {
    celular(t);
    conversaDoCaso();
    servidor.casos.first.addAll({'pedidoId': 'p1', 'pedidoNumero': 162, 'pedidoStatus': 'despachado'});
    Map<String, dynamic> recado(String id, {DateTime? respondido}) => {
          'id': id, 'origem': 'equipe', 'motivo': 'outro', 'rotulo': 'Recado do atendimento', 'texto': 'Liga para ele', 'enviadoPor': 'Ana',
          'em': DateTime.now().toUtc().toIso8601String(), 'vistoEm': respondido?.toUtc().toIso8601String(), 'respondidoEm': respondido?.toUtc().toIso8601String(),
          'resposta': respondido == null ? null : 'ligou', 'respostaSaiu': respondido == null ? null : true,
        };
    Map<String, dynamic> com(List<Map<String, dynamic>> avisos) => {
          'entregador': {'id': 'e1', 'nome': 'João Silva'}, 'pedidoNumero': 162, 'appLigado': true, 'podeAvisar': true, 'porQueNao': null,
          'motivos': [{'valor': 'outro', 'rotulo': 'Recado do atendimento'}], 'avisos': avisos,
        };
    servidor.entregadores['c1'] = com([recado('a1')]);
    await parearEEntrar(t);
    await abrir(t, 'Carlos');
    expect(find.text('Entregador'), findsOneWidget); // o recado foi, e ele ainda não respondeu

    final agora = DateTime.now();
    servidor.entregadores['c1'] = com([recado('a1', respondido: agora)]);
    await t.pump(const Duration(seconds: 21)); // a leitura de tempo em tempo
    await esperar(t);
    expect(find.text('Entregador respondeu'), findsOneWidget);
    await t.tap(find.byKey(const ValueKey('faixa-entregador')));
    await esperar(t);
    expect(find.textContaining('o entregador ligou para o cliente'), findsOneWidget);
    await t.tap(find.byTooltip('Fechar'));
    await esperar(t);
    expect(find.text('Entregador respondeu'), findsNothing);

    servidor.entregadores['c1'] = com([recado('a2', respondido: agora.add(const Duration(minutes: 1))), recado('a1', respondido: agora)]);
    await t.pump(const Duration(seconds: 21));
    await esperar(t);
    expect(find.text('Entregador respondeu'), findsOneWidget); // respondeu de novo
    await fechar(t);
  });

  testWidgets('sem o pedido na rua não há "Encaminhar" nem entregador na faixa', (t) async {
    celular(t);
    conversaDoCaso();
    servidor.casos.first.addAll({'pedidoId': 'p1', 'pedidoNumero': 162, 'pedidoStatus': 'confirmado'});
    await parearEEntrar(t);
    await abrir(t, 'Carlos');
    expect(find.text('#162 · Em produção'), findsOneWidget);
    expect(find.byTooltip('Encaminhar ao entregador'), findsNothing);
    expect(find.byKey(const ValueKey('faixa-entregador')), findsNothing);
    expect(servidor.pedidos.where((r) => r.url.path.endsWith('/entregador')), isEmpty);
    await fechar(t);
  });

  testWidgets('o pedido na folha; na API de antes (404) a folha diz que não abriu, sem quebrar o caso', (t) async {
    celular(t);
    conversaDoCaso();
    servidor.casos.first.addAll({'pedidoId': 'p1', 'pedidoNumero': 162, 'pedidoStatus': 'confirmado'});
    await parearEEntrar(t);
    await abrir(t, 'Carlos');
    await t.tap(find.byKey(const ValueKey('faixa-pedido')));
    await esperar(t);
    expect(find.text('Não consegui abrir o pedido agora. Veja no computador, na tela Atendimento.'), findsOneWidget);
    expect(find.textContaining('rota que o teste'), findsNothing); // o texto cru do 404 não chega à pessoa

    // O servidor ganhou a rota: "Tentar de novo" mostra o pedido.
    servidor.pedidosDoCaso['c1'] = {
      'id': 'p1',
      'numero': '162',
      'canal': 'cardapio',
      'situacao': 'confirmado',
      'tipo': 'entrega',
      'agendadoPara': null,
      'recebidoEm': DateTime.now().toUtc().toIso8601String(),
      'previstoPara': null,
      'cliente': 'Carlos',
      'telefone': null,
      'endereco': 'Rua de Teste, 10 · Centro',
      'referencia': null,
      'observacao': 'Tocar a campainha',
      'entregador': null,
      'saiuEm': null,
      'entregueEm': null,
      'canceladoEm': null,
      'motivoCancelamento': null,
      'itens': [
        {'descricao': 'Lanche de teste', 'quantidade': 2, 'complementos': 'Queijo · Sem cebola', 'temOpcoes': true, 'observacao': null, 'valor': 30},
      ],
      'taxaEntrega': 5,
      'descontos': [],
      'total': 35,
      'pagamento': {'forma': 'Dinheiro', 'situacao': 'na_entrega', 'aReceber': 35, 'trocoPara': 50},
    };
    await t.tap(find.text('Tentar de novo'));
    await esperar(t);
    final folha = find.byType(FolhaDoPedido);
    for (final texto in ['Pedido #162', 'Lanche de teste', '+ Queijo', 'Sem cebola', 'Tocar a campainha', valorInteiro(r'Recebe R$ 35,00 na entrega · Dinheiro · troco para R$ 50,00')]) {
      expect(find.descendant(of: folha, matching: find.text(texto)), findsOneWidget, reason: texto);
    }
    await t.tap(find.byTooltip('Fechar'));
    await esperar(t);
    expect(find.text('veio sem o bacon'), findsOneWidget); // o caso segue
    await fechar(t);
  });
}
