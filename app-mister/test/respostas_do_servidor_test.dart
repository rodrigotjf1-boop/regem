// O QUE O REGEM RESPONDE DE VERDADE, lido pelo mesmo modelo que as telas usam. As respostas são gravadas pelos testes do Regem (nunca à mão),
// e nomes e datas mudam a cada gravação: aqui tudo se compara com o que está no próprio arquivo.

import 'dart:convert';
import 'dart:io';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:regem_mister/cofre.dart';
import 'package:regem_mister/escrita.dart';
import 'package:regem_mister/modelo.dart';
import 'package:regem_mister/porta.dart';

import 'apoio/celular.dart';

Json _ler(String caminho) => jsonDecode(File(caminho).readAsStringSync()) as Json;

final doApp = _ler('test/apoio/respostas-do-servidor.json');
final deFora = _ler('../frontend/roteiros/sugestoes-de-fora-para-voce-respostas.json');
final doQuadro = _ler('../frontend/roteiros/mister-quadro-e-perfil-respostas.json');

List<Json> lista(Object? v) => (v as List).cast<Json>();
DateTime? instante(Object? v) => v == null ? null : DateTime.parse(v as String);

/// O texto vazio do Regem é "não tem", como no modelo.
String? texto(Object? v) => v is String && v.trim().isNotEmpty ? v : null;

void confereVendas(Vendas lido, Json j) {
  expect(lido.situacao, {'ok': SituacaoDaLeitura.ok, 'sem_dado': SituacaoDaLeitura.semDado, 'sem_valores': SituacaoDaLeitura.semValores, 'erro': SituacaoDaLeitura.erro}[j['situacao']]);
  expect(lido.frase, j['frase']);
  expect(lido.ateAsHoras, j['ateAsHoras']);
  expect(lido.vendas, j['vendas']);
  expect(lido.centavos, j['centavos']);
  final c = j['comparacao'] as Json?;
  expect(lido.comparacao == null, c == null);
  if (c == null) return;
  expect([lido.comparacao!.rotulo, lido.comparacao!.centavos, lido.comparacao!.vendas, lido.comparacao!.diferencaCentavos], [c['rotulo'], c['centavos'], c['vendas'], c['diferencaCentavos']]);
}

void confereLigacao(Ligacao? lido, Object? j) {
  if (j == null) return expect(lido, isNull);
  expect([lido!.titulo, '${lido.url}'], [(j as Json)['titulo'], j['url']]);
}

void confereCartao(CartaoParaVoce lido, Json j) {
  expect([lido.id, lido.fonte, lido.titulo, lido.situacao.chave, lido.desde], [j['id'], j['fonte'], j['titulo'], j['situacao'], j['desde']]);
  expect([lido.area, lido.loja, lido.porque, lido.ate, lido.semResposta, lido.nota], [for (final k in ['area', 'loja', 'porque', 'ate', 'semResposta', 'nota']) texto(j[k])]);
  expect(
    [lido.obrigatorio, lido.podeCiente, lido.podeAgoraNao, lido.podeCalar, lido.podeRefazer, lido.perguntaSeFezFalta],
    [for (final k in ['obrigatorio', 'podeCiente', 'podeAgoraNao', 'podeCalar', 'podeRefazer', 'perguntaSeFezFalta']) j[k]],
  );
  const niveis = {'toque': NivelDoBotao.toque, 'pin': NivelDoBotao.pin, 'ao_pin': NivelDoBotao.aoPin, 'conversa': NivelDoBotao.conversa};
  expect([for (final b in lido.botoes) (b.id, b.titulo, b.nivel)], [for (final b in lista(j['botoes'])) (b['id'], b['titulo'], niveis[b['nivel']])]);
  confereLigacao(lido.link, j['link']);
}

void confereLista(Json j) {
  final p = ParaVoce.de(j);
  expect(p.lidoEm, instante(j['lidoEm']));
  expect(p.whatsappLigado, (j['whatsapp'] as Json)['ligado']);
  expect(p.pausadoEm, instante((j['whatsapp'] as Json)['pausadoEm']));
  expect({for (final c in p.contagens.entries) c.key.chave: c.value}, j['contagens'], reason: 'cada situação do Regem tem o seu lugar no app');
  expect(p.cortado, j['cortado']);
  final itens = lista(j['itens']);
  expect(p.itens, hasLength(itens.length));
  for (final (i, c) in p.itens.indexed) {
    confereCartao(c, itens[i]);
  }
}

void confereQuadro(Json j) {
  final q = QuadroDasAreas.de(j);
  expect(q.lidoEm, instante(j['lidoEm']));
  final areas = lista(j['areas']);
  expect([for (final a in q.areas) a.area], [for (final a in areas) a['area']]);
  const situacoes = {'pede': SituacaoDaArea.pede, 'ok': SituacaoDaArea.ok, 'sem': SituacaoDaArea.sem, 'nao_li': SituacaoDaArea.naoLi};
  for (final (i, a) in q.areas.indexed) {
    final f = areas[i]['falta'] as Json?;
    expect([a.situacao, a.numero, a.incompleta, a.leu], [situacoes[areas[i]['situacao']], areas[i]['numero'], areas[i]['incompleta'], areas[i]['leu']]);
    expect(a.proxima, (areas[i]['proxima'] as Json?)?['texto']);
    expect([a.falta, a.completar], [f?['texto'], (f?['completar'] as Json?)?['rotulo']]);
    expect([for (final e in a.esperando) (e.id, e.titulo, e.ate)], [for (final e in lista(areas[i]['esperando'])) (e['id'], e['titulo'], e['ate'])]);
  }
}

void conferePin(Json j, EstadoDoPedido estado) {
  final v = PedidoComPin.de(j);
  expect(v.estado, estado);
  expect([v.empresa, v.titulo, v.itens, v.detalhe, v.restam, v.versao], [j['empresa'], j['titulo'], j['itens'], texto(j['detalhe']), j['restam'], j['versao']]);
  expect([v.valeAteHora, v.resultado, v.concluidaHora, v.erro, v.pedidoPor], [for (final k in ['valeAteHora', 'resultado', 'concluidaHora', 'erro', 'pedidoPor']) texto(j[k])]);
  expect(v.reais, j['valor']);
  final r = j['respondida'] as Json?;
  expect(v.respondida, r == null ? isNull : (hora: r['hora'], nome: r['nome'], finalDoNumero: r['final']));
  final pin = j['pin'] as Json?;
  if (estado != EstadoDoPedido.proposta) return expect(v.podeDigitar, isFalse, reason: 'respondido: o campo do PIN não abre');
  expect([v.tipoDoPin, v.fraseSecreta, v.botao], [pin!['tipo'], pin['frase'], j['botao']]);
  expect(v.podeDigitar, isTrue);
}

void main() {
  group('a entrada', () {
    test('o número, o código, o desafio e a entrada, pelo caminho que o app faz', () async {
      FlutterSecureStorage.setMockInitialValues({});
      final pedidos = <http.Request>[];
      final cofre = Cofre();
      final chave = ChaveFalsa();
      final porta = Porta(
        cofre: cofre,
        chave: chave,
        cliente: MockClient((r) async {
          pedidos.add(r);
          final qual = {'entrar': 'entrar', 'codigo': 'codigo', 'desafio': 'desafio', 'sessao': 'sessao', 'eu': 'eu'}[r.url.pathSegments.last]!;
          return http.Response.bytes(utf8.encode(jsonEncode(doApp[qual])), 200);
        }),
      );

      final e = doApp['entrar'] as Json;
      final p = await porta.pedirCodigo('21999990000');
      expect([p.pedido, p.finalDoNumero, p.valeSegundos, p.deNovoEmSegundos, p.conversa], [e['pedido'], e['final'], e['valeSegundos'], e['deNovoEmSegundos'], e['conversa']]);

      final empresas = await porta.conferirCodigo(pedido: p.pedido, codigo: '123456', publica: await chave.criar(), nomeDoCelular: 'Celular de teste');
      final j = lista((doApp['codigo'] as Json)['empresas']);
      expect([for (final x in empresas) (x.aparelhoId, x.empresa, x.nivel, x.nivelNome)], [for (final x in j) (x['aparelhoId'], x['empresa'], x['nivel'], x['nivelNome'])]);
      expect([for (final l in empresas.first.lojas) (l.id, l.nome)], [for (final l in lista(j.first['lojas'])) (l['id'], l['nome'])]);

      final id = empresas.first.aparelhoId;
      await porta.usar(id);
      await porta.ler('/eu');
      final sessao = doApp['sessao'] as Json, desafio = (doApp['desafio'] as Json)['desafio'];
      final entrada = pedidos.firstWhere((r) => r.url.path.endsWith('/sessao'));
      expect(jsonDecode(entrada.body), {'aparelhoId': id, 'desafio': desafio, 'assinatura': 'assinado:regem-mister-app:$id:$desafio'});
      expect(pedidos.last.headers['authorization'], 'Bearer ${sessao['token']}');
      final guardada = (await cofre.sessaoDe(id))!;
      expect(guardada.token, sessao['token']);
      expect(guardada.venceEm.difference(DateTime.now()).inSeconds, closeTo(sessao['valeSegundos'] as num, 20));
    });

    test('quem é a pessoa: as lojas, o que ela pode, o aceite e os ajustes', () {
      for (final qual in ['eu · antes do aceite', 'eu', 'eu · gerente']) {
        final j = doApp[qual] as Json, eu = Eu.de(j), a = j['ajustes'] as Json;
        expect([eu.nome, eu.nivel, eu.nivelNome, eu.empresa, eu.versaoDoAceite, eu.politica, eu.suporteUrl], [for (final k in ['nome', 'nivel', 'nivelNome', 'empresa', 'versaoDoAceite', 'politica', 'suporteUrl']) j[k]], reason: qual);
        expect([eu.podeTodas, eu.verValores, eu.pinPendente, eu.misterNoAr], [for (final k in ['podeTodas', 'verValores', 'pinPendente', 'misterNoAr']) j[k]]);
        expect(eu.aceitouEm, instante(j['aceitouEm']));
        expect([for (final l in eu.lojas) (l.id, l.nome)], [for (final l in lista(j['lojas'])) (l['id'], l['nome'])]);
        expect([eu.ajustes.lojaAoAbrir, eu.ajustes.favoritas, eu.ajustes.tema, eu.ajustes.letra], [a['lojaAoAbrir'], a['favoritas'], a['tema'], a['letra']]);
        expect(eu.aparelhoId, (j['aparelho'] as Json)['id']);
      }
      expect(Eu.de(doApp['eu · antes do aceite'] as Json).aceitouEm, isNull, reason: 'é o que abre o "Antes de começar"');
      final aceite = instante((doApp['aceite'] as Json)['aceitouEm']);
      expect(Eu.de(doApp['eu · antes do aceite'] as Json).com(aceitouEm: aceite).aceitouEm, aceite);
      expect(Eu.de(doApp['eu · gerente'] as Json).podeJuntar, isFalse);

      final a = doApp['ajustes'] as Json, lido = Ajustes.de(a);
      expect([lido.lojaAoAbrir, lido.favoritas, lido.tema, lido.letra], [a['lojaAoAbrir'], a['favoritas'], a['tema'], a['letra']]);
      expect(['celular', 'claro', 'escuro'], contains(lido.tema));
      expect(['normal', 'grande', 'maior'], contains(lido.letra));
    });

    test('os celulares ligados', () {
      final j = lista((doApp['aparelhos'] as Json)['aparelhos']);
      final lidos = CelularLigado.lista((doApp['aparelhos'] as Json)['aparelhos']);
      expect([for (final c in lidos) (c.id, c.nome, c.desde, c.usadoEm, c.este)], [for (final c in j) (c['id'], c['nome'], instante(c['desde']), instante(c['usadoEm']), c['este'])]);
      expect(lidos.where((c) => c.este), hasLength(1));
    });
  });

  group('a loja', () {
    test('o Início de uma loja, de todas e de quem não vê valores', () {
      for (final qual in ['inicio', 'inicio · todas', 'inicio · sem valores']) {
        final j = doApp[qual] as Json, i = Inicio.de(j), t = j['turno'] as Json, pede = j['pedeVoce'] as Json;
        expect(i.lidoEm, instante(j['lidoEm']), reason: qual);
        expect([i.loja?.id, i.loja?.nome], [(j['loja'] as Json?)?['id'], (j['loja'] as Json?)?['nome']]);
        expect([i.pedeTotal, i.pede.length], [pede['total'], lista(pede['itens']).length]);
        expect(i.sugestoes, j['sugestoes']);
        confereVendas(i.vendas, j['vendas'] as Json);
        expect(i.turno.situacao, {'aberto': SituacaoDoTurno.aberto, 'fechado': SituacaoDoTurno.fechado}[t['situacao']]);
        expect([i.turno.abertos, i.turno.desde, i.turno.frase], [t['abertos'], instante(t['desde']), t['frase']]);
      }
      expect(Inicio.de(doApp['inicio · todas'] as Json).loja, isNull);
      final semValores = Inicio.de(doApp['inicio · sem valores'] as Json).vendas;
      expect([semValores.situacao, semValores.centavos], [SituacaoDaLeitura.semValores, null]);
    });

    test('as lojas lado a lado', () {
      final j = doApp['lojas'] as Json, r = ResumoDasLojas.de(j), lojas = lista(j['lojas']);
      expect(r.lidoEm, instante(j['lidoEm']));
      expect([for (final l in r.lojas) (l.loja.id, l.loja.nome, l.pedeVoce, l.turnoAberto)], [for (final l in lojas) (l['id'], l['nome'], l['pedeVoce'], l['turnoAberto'])]);
      for (final (i, l) in r.lojas.indexed) {
        confereVendas(l.vendas, lojas[i]['vendas'] as Json);
      }
    });

    test('o quadro das áreas, com o que falta e o que espera', () {
      for (final qual in ['quadro · todas', 'quadro · uma loja', 'quadro · gerente']) {
        confereQuadro(doQuadro[qual] as Json);
      }
      final todas = QuadroDasAreas.de(doQuadro['quadro · todas'] as Json);
      expect(todas.areas.where((a) => a.situacao == SituacaoDaArea.sem && a.falta != null && a.completar != null), isNotEmpty);
      expect(todas.areas.expand((a) => a.esperando), isNotEmpty);
      expect(todas.areas.where((a) => a.situacao == SituacaoDaArea.naoLi), isEmpty);
    });
  });

  group('para você', () {
    test('as listas: as contagens, os prazos, a loja e cada botão', () {
      for (final qual in ['lista · presidente', 'lista · gerente', 'lista · gerente, o que foi feito', 'lista · gerente, depois']) {
        confereLista(deFora[qual] as Json);
      }
      for (final qual in ['casos · presidente', 'casos · gerente', 'casos · com o pedido do PIN', 'casos · feitas', 'para você · presidente']) {
        confereLista(doQuadro[qual] as Json);
      }
    });

    test('de onde veio: o cartão, o motivo e cada passo', () {
      final j = deFora['de onde veio · item'] as Json, d = DetalheDoCartao.de(j);
      confereCartao(d.cartao, j['cartao'] as Json);
      expect(d.porQue, j['porQue']);
      expect([for (final p in d.caminho) (p.quando, p.texto)], [for (final p in lista(j['caminho'])) (p['quando'], p['texto'])]);
    });

    test('a resposta ao toque: a frase, a ligação de outro produto, e o pedido que abre o PIN no app', () {
      for (final qual in ['tocou · religar', 'tocou · manutenção', 'tocou · campanha']) {
        final j = lista((deFora[qual] as Json)['respostas']), r = RespostaAoToque.lista((deFora[qual] as Json)['respostas']);
        expect([for (final x in r) x.texto], [for (final x in j) x['texto']]);
        confereLigacao(r.single.link, j.single['link']);
        expect([r.single.pin, r.single.botoes], [null, isEmpty]);
      }
      final j = lista((doQuadro['casos · pede o PIN'] as Json)['respostas']).single;
      final r = RespostaAoToque.lista([j]).single;
      expect(r.pin, 'proposta:${j['proposta']}');
      expect(r.link, isNull, reason: 'o link é a mesma conferência no navegador: no app, ela é a tela do PIN');
      expect([for (final c in ParaVoce.de(doQuadro['casos · com o pedido do PIN'] as Json).itens) c.id], contains(r.pin), reason: 'é o cartão que passa a esperar');
    });

    test('agora não: o dia em que o Mister volta a falar', () {
      agora = () => instante((deFora['agora não'] as Json)['volta'])!.subtract(const Duration(days: 1));
      addTearDown(() => agora = DateTime.now);
      expect(instanteEscrito(instante((deFora['agora não'] as Json)['volta'])), startsWith('amanhã, às'));
    });

    test('o PIN: a conferência, o errado, fazendo e feito', () {
      conferePin(doQuadro['pin · a conferência'] as Json, EstadoDoPedido.proposta);
      conferePin(doQuadro['pin · errado'] as Json, EstadoDoPedido.proposta);
      conferePin(doQuadro['pin · fazendo'] as Json, EstadoDoPedido.fazendo);
      conferePin(doQuadro['pin · feito'] as Json, EstadoDoPedido.feito);
      expect(PedidoComPin.de(doQuadro['pin · errado'] as Json).erro, isNotNull);
      expect(PedidoComPin.de(doQuadro['pin · errado'] as Json).restam, lessThan(PedidoComPin.de(doQuadro['pin · a conferência'] as Json).restam!));
    });
  });

  test('a conversa: o pedido mandado, o Mister respondendo e a resposta', () {
    expect((doApp['conversa · mandou'] as Json)['ok'], isTrue);
    for (final qual in ['conversa · respondendo', 'conversa']) {
      final j = doApp[qual] as Json, p = PaginaDaConversa.de(j);
      expect([p.ligado, p.disponivel, p.haMais, p.respondendo], [for (final k in ['ligado', 'disponivel', 'haMais', 'respondendo']) j[k]], reason: qual);
      expect([for (final m in p.mensagens) (m.id, m.minha, m.peloWhatsapp, m.em, m.texto)], [for (final m in lista(j['mensagens'])) (m['id'], m['de'] == 'pessoa', m['onde'] == 'whatsapp', m['em'], m['texto'])]);
      expect([for (final m in p.mensagens) m.instante], everyElement(isA<DateTime>()));
    }
    expect(PaginaDaConversa.de(doApp['conversa · respondendo'] as Json).respondendo, isTrue);
    expect(PaginaDaConversa.de(doApp['conversa'] as Json).respondendo, isFalse);
  });

  test('nada do que foi gravado ficou sem conferir', () {
    const lidas = {
      'entrar', 'codigo', 'desafio', 'sessao', 'eu · antes do aceite', 'aceite', 'eu', 'eu · gerente', 'ajustes', 'inicio', 'inicio · todas', 'inicio · sem valores', 'lojas', //
      'conversa · mandou', 'conversa · respondendo', 'conversa', 'aparelhos',
    };
    expect(doApp.keys.toSet(), lidas, reason: 'resposta nova no arquivo do app: ela pede uma conferência aqui');
  });
}
