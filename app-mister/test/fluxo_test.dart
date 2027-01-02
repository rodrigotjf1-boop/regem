// O APP INTEIRO contra um Regem de mentira: entrar, ler, responder, conversar, trocar de loja, perder a entrada e sair.

import 'dart:async';
import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:regem_mister/celular.dart';
import 'package:regem_mister/escrita.dart';
import 'package:regem_mister/estado.dart';
import 'package:regem_mister/modelo.dart';
import 'package:regem_mister/telas/entrada.dart';
import 'package:regem_mister/telas/inicio.dart';
import 'package:regem_mister/telas/pin.dart';

import 'apoio/celular.dart';
import 'apoio/servidor_falso.dart';

/// Um teste com o app na mão, que fecha tudo no fim (os relógios do app não sobram).
void teste(String oQue, Future<void> Function(AppNoTeste app, ServidorFalso regem) corpo) => testWidgets(oQue, (t) async {
      final app = AppNoTeste(t);
      await corpo(app, app.servidor);
      await app.fechar();
      expect(t.takeException(), isNull);
    });

Finder campoDaConversa() => find.byType(TextField).last;

void main() {
  setUpAll(carregarRoboto);

  group('entrar', () {
    teste('do número ao app aberto: a chave do celular vai com o código, e o que é segredo fica no cofre', (app, regem) async {
      await app.abrir();
      app.ve('Mister');
      app.ve('Política de privacidade');
      await app.tocar('Política de privacidade');
      expect(app.celular.links.single, Uri.parse(kPolitica));

      await app.tocar('Entrar com o meu celular');
      await app.escrever(find.byType(TextField), '2199');
      await app.tocar('Receber o código');
      app.ve('Confira o número');
      await app.escrever(find.byType(TextField), '+55 (21) 99999-0000');
      app.ve('21 99999-0000');
      await app.tocar('Receber o código');
      expect(regem.pedidosDe('POST /publico/mister/app/entrar').single, {'telefone': '21999990000'});
      app.ve('termina em 0000');
      app.ve('Mandar outro código em');

      await app.escrever(find.byType(TextField), kCodigoCerto);
      final codigo = regem.pedidosDe('POST /publico/mister/app/codigo').single;
      expect(codigo['pedido'], 'ped-1');
      expect(codigo['chavePublica'], 'publica-1');
      expect(codigo['aparelho'], {'nome': 'Samsung SM-A155M', 'sistema': 'android', 'versao': '1.0.0+1'});

      app.ve('Vendas de hoje');
      app.ve('R\$\u00a04.310,00');
      app.ve('43\u00a0pedidos até\u00a022h');
      app.ve('a mais que sábado passado até 22h03');
      app.ve('Caixa aberto desde 18h');
      app.ve('Pede você (3)');
      expect(app.estado.nomeDaLoja, 'Loja Centro');
      expect((await const FlutterSecureStorage().readAll()).keys, containsAll(['empresas', 'sessao:ap-1', 'atual']));
    });

    teste('código errado diz quantas tentativas restam; vencido pede outro', (app, regem) async {
      await app.abrir();
      await app.tocar('Entrar com o meu celular');
      await app.escrever(find.byType(TextField), '21999990000');
      await app.tocar('Receber o código');
      await app.escrever(find.byType(TextField), '111111');
      app.ve('Restam 2 tentativas.');
      await app.escrever(find.byType(TextField), '111111');
      app.ve('Resta 1 tentativa.');
      await app.escrever(find.byType(TextField), '111111');
      app.ve('Este código não vale mais');
      expect(find.byType(CamposDoCodigo), findsNothing);
      await app.tocar('Mandar um código novo');
      expect(regem.pedidosDe('POST /publico/mister/app/entrar'), hasLength(2));
      await app.escrever(find.byType(TextField), kCodigoCerto);
      app.ve('Vendas de hoje');
    });

    teste('outro código só depois da contagem; o WhatsApp do Mister abre pelo link; o voltar volta um passo', (app, regem) async {
      await app.abrir();
      await app.tocar('Entrar com o meu celular');
      await app.escrever(find.byType(TextField), '21999990000');
      await app.tocar('Receber o código');
      await app.tocar('Abrir o Mister no WhatsApp');
      expect(app.celular.links.single.host, 'wa.me');
      await app.tocar(app.texto('Mandar outro código em'));
      expect(regem.pedidosDe('POST /publico/mister/app/entrar'), hasLength(1));
      app.relogio = app.relogio.add(const Duration(seconds: 61));
      await app.esperar(const Duration(seconds: 1));
      await app.tocar('Mandar outro código');
      expect(regem.pedidosDe('POST /publico/mister/app/entrar'), hasLength(2));
      await app.t.binding.handlePopRoute();
      await app.esperar();
      app.ve('Qual é o seu celular?');
      app.ve('21 99999-0000');
      await app.t.binding.handlePopRoute();
      await app.esperar();
      app.ve('Entrar com o meu celular');
    });

    teste('sem internet no código: o que foi digitado fica', (app, regem) async {
      await app.abrir();
      await app.tocar('Entrar com o meu celular');
      await app.escrever(find.byType(TextField), '21999990000');
      await app.tocar('Receber o código');
      regem.semRede = true;
      await app.escrever(find.byType(TextField), kCodigoCerto);
      app.ve('Sem internet');
      regem.semRede = false;
      await app.tocar('Continuar');
      app.ve('Vendas de hoje');
    });

    teste('nenhuma empresa com o app', (app, regem) async {
      regem.empresas = [];
      await app.entrar();
      app.ve('O Mister no celular não está ativo na sua empresa');
      app.ve('Você continua falando com o Mister pelo WhatsApp.');
      await app.tocar('Sair');
      app.ve('Entrar com o meu celular');
    });

    teste('duas empresas: escolhe uma e troca depois, cada uma com a sua entrada', (app, regem) async {
      regem.empresas = [ServidorFalso.empresa('ap-1', 'Pizzaria Exemplo'), ServidorFalso.empresa('ap-2', 'Lanchonete Modelo', nivelNome: 'Gerente')];
      await app.entrar();
      app.ve('Em qual empresa?');
      await app.tocar('Lanchonete Modelo');
      app.ve('Vendas de hoje');
      expect(regem.pedidosDe('POST /publico/mister/app/sessao').single['aparelhoId'], 'ap-2');
      await app.tocar(find.byTooltip('Eu: ajustes e conta'));
      await app.tocar('Trocar de empresa');
      await app.tocar('Pizzaria Exemplo');
      expect(regem.pedidosDe('POST /publico/mister/app/sessao').last['aparelhoId'], 'ap-1');
      app.ve('Pizzaria Exemplo');
    });

    teste('sem loja escolhida, sem aceite e com digital: as três perguntas, na ordem', (app, regem) async {
      regem
        ..ajustes = {'lojaAoAbrir': null, 'favoritas': <String>[], 'tema': 'celular', 'letra': 'normal'}
        ..aceitouEm = null;
      app.celular.temDedo = true;
      await app.entrar();
      app.ve('Qual loja agora?');
      app.ve('Todas as lojas');
      await app.tocar('Loja Norte');
      app.ve('Antes de começar');
      app.ve('Anthropic');
      app.ve('O texto da conversa.');
      app.naoVe('Google');
      await app.tocar('Aceito e continuar');
      expect(regem.pedidosDe('POST /mister/app/aceite').single, {'versao': '1'});
      app.ve('Da próxima vez');
      await app.tocar('Usar a digital');
      expect(app.celular.pedidosDeDigital, 1);
      app.ve('Vendas de hoje');
      expect(app.estado.nomeDaLoja, 'Loja Norte');
      expect(app.celular.escondido, isTrue);
    });
  });

  group('a entrada do celular', () {
    teste('o 401 renova uma vez e repete; a pessoa não percebe', (app, regem) async {
      await app.entrar();
      final antes = regem.pedidosDe('POST /publico/mister/app/sessao').length;
      regem.derrubarAsEntradas();
      await app.tocar(app.texto('Lojas').last);
      app.ve('Loja Norte');
      expect(regem.pedidosDe('POST /publico/mister/app/sessao'), hasLength(antes + 1));
      app.naoVe('Entrar com o meu celular');
    });

    teste('abrir de novo entra direto, sem código', (app, regem) async {
      await app.entrar();
      await app.fechar();
      await app.abrir();
      app.ve('Vendas de hoje');
      expect(regem.pedidosDe('POST /publico/mister/app/codigo'), hasLength(1));
    });

    teste('celular desligado no Regem: a chave e o que estava guardado saem, com a frase', (app, regem) async {
      await app.entrar();
      regem
        ..recusaDaEntrada = (status: 401, code: 'APARELHO_DESLIGADO', message: 'Este celular foi desligado do Mister. Entre de novo com o código.')
        ..derrubarAsEntradas();
      await app.tocar(app.texto('Lojas').last);
      app.ve('Este celular foi desligado do Mister.');
      app.ve('Entrar com o meu celular');
      expect(app.chave.apagada, isTrue);
      final guardado = await const FlutterSecureStorage().readAll();
      expect(guardado.keys.where((k) => k.startsWith('sessao') || k.startsWith('lido') || k == 'empresas'), isEmpty);
    });

    teste('60 dias sem usar: volta ao número, sem apagar os ajustes do celular', (app, regem) async {
      await app.entrar();
      regem
        ..recusaDaEntrada = (status: 401, code: 'PRECISA_DO_CODIGO', message: 'Faz tempo que você não usa o app. Entre com o código.')
        ..derrubarAsEntradas();
      await app.tocar(app.texto('Lojas').last);
      app.ve('Qual é o seu celular?');
      app.ve('Faz tempo que você não usa o app.');
      expect(app.chave.apagada, isFalse);
      expect(app.estado.empresas, hasLength(1));
    });

    teste('a empresa ficou sem o app, e a pessoa deixou de ser gerente', (app, regem) async {
      await app.entrar();
      regem
        ..recusaDaEntrada = (status: 403, code: 'SEM_APP', message: 'O Mister no celular não está ativo na sua empresa.')
        ..derrubarAsEntradas();
      await app.tocar(app.texto('Lojas').last);
      app.ve('O Mister no celular não está ativo na sua empresa');
      regem.recusaDaEntrada = (status: 403, code: 'SEM_ACESSO', message: 'O Mister fala com o presidente e com os gerentes.');
      await app.tocar('Tentar de novo');
      app.ve('O seu acesso mudou');
      regem.recusaDaEntrada = null;
      await app.tocar('Tentar de novo');
      app.ve('Vendas de hoje');
    });
  });

  group('a digital', () {
    Future<void> ligada(AppNoTeste app) async {
      app.celular.temDedo = true;
      await app.entrar();
      await app.tocar('Usar a digital');
    }

    teste('o app abre coberto, e nada é lido antes de ela conferir', (app, regem) async {
      await ligada(app);
      await app.fechar();
      final antes = regem.chegaram.length;
      app.celular.resposta = RespostaDaDigital.naoReconheceu;
      await app.abrir();
      app.ve('Entre com a digital');
      app.ve('Não reconheci. Tente de novo.');
      expect(regem.chegaram.length, antes);
      app.celular.resposta = RespostaDaDigital.reconheceu;
      await app.tocar('Usar a digital ou o rosto');
      app.ve('Vendas de hoje');
    });

    teste('3 vezes sem reconhecer: só o código', (app, regem) async {
      await ligada(app);
      await app.fechar();
      app.celular.resposta = RespostaDaDigital.naoReconheceu;
      await app.abrir();
      await app.tocar('Usar a digital ou o rosto');
      await app.tocar('Usar a digital ou o rosto');
      app.ve('Não reconheci 3 vezes.');
      expect(app.texto('Usar a digital ou o rosto'), findsNothing);
      await app.tocar('Entrar com o código');
      app.ve('Qual é o seu celular?');
      // Voltar não abre o app: volta para a digital.
      await app.t.binding.handlePopRoute();
      await app.esperar();
      app.ve('Entre com a digital');
    });

    teste('5 minutos fora pede de novo; menos, não', (app, regem) async {
      await ligada(app);
      Future<void> fora(Duration d) async {
        for (final e in const [AppLifecycleState.inactive, AppLifecycleState.hidden, AppLifecycleState.paused]) {
          app.t.binding.handleAppLifecycleStateChanged(e);
        }
        app.relogio = app.relogio.add(d);
        for (final e in const [AppLifecycleState.hidden, AppLifecycleState.inactive, AppLifecycleState.resumed]) {
          app.t.binding.handleAppLifecycleStateChanged(e);
        }
        await app.esperar();
      }

      final antes = app.celular.pedidosDeDigital;
      await fora(const Duration(minutes: 4));
      expect(app.celular.pedidosDeDigital, antes);
      app.ve('Vendas de hoje');
      app.celular.resposta = RespostaDaDigital.naoReconheceu;
      await fora(const Duration(minutes: 5));
      app.ve('Entre com a digital');
      expect(find.text('Vendas de hoje'), findsNothing, reason: 'o que estava aberto fica coberto');
      app.celular.resposta = RespostaDaDigital.reconheceu;
      await app.tocar('Usar a digital ou o rosto');
      app.ve('Vendas de hoje');
    });
  });

  group('início e lojas', () {
    teste('a leitura que falha não vira zero: diz que não leu e tenta de novo', (app, regem) async {
      regem.situacaoDasVendas = 'erro';
      await app.entrar();
      app.ve('Não consegui ler as vendas agora.');
      app.ve('Caixa aberto desde 18h');
      app.naoVe('R\$\u00a00,00');
      regem.situacaoDasVendas = 'ok';
      await app.tocar('Tentar de novo');
      app.ve('R\$\u00a04.310,00');
    });

    teste('sem valores: os pedidos, e quem libera', (app, regem) async {
      regem
        ..nivel = 'gerente'
        ..verValores = false
        ..podeTodas = false
        ..lojas = [
          {'id': centro, 'nome': 'Loja Centro'},
        ];
      await app.entrar();
      app.ve('43\u00a0pedidos');
      app.ve('Sem valores em reais');
      app.naoVe('R\$');
      app.naoVe('Todas as lojas');
      expect(find.byIcon(Icons.expand_more), findsNothing, reason: 'com uma loja só não há o que trocar');
      await app.tocar(app.texto('Lojas').last);
      app.ve('Você vê esta loja. Quem libera outra é o presidente.');
    });

    teste('sem internet: o último dado com a hora, e as ações desligadas com o motivo; volta sozinho', (app, regem) async {
      await app.entrar();
      await app.fechar();
      regem.semRede = true;
      await app.abrir();
      app.ve('Sem internet');
      app.ve('Mostrando o que foi lido às');
      app.ve('R\$\u00a04.310,00');
      await app.tocar('Boleto da Distribuidora São Jorge');
      app.ve('Sem internet: as respostas voltam com ela.');
      expect(app.t.widget<FilledButton>(find.widgetWithText(FilledButton, 'Lançar a conta')).onPressed, isNull);
      await app.tocar(find.byTooltip('Fechar'));
      regem.semRede = false;
      await app.esperar(const Duration(seconds: 11));
      app.naoVe('Sem internet');
    });

    teste('o que foi guardado há mais de um dia não aparece', (app, regem) async {
      await app.entrar();
      await app.fechar();
      regem.semRede = true;
      app.relogio = app.relogio.add(const Duration(hours: 25));
      await app.abrir();
      app.ve('Não consegui abrir a sua loja agora.');
      app.naoVe('R\$');
    });

    teste('trocar de loja e desfazer', (app, regem) async {
      await app.entrar();
      await app.tocar('Loja Norte');
      app.ve('Agora você está na Loja Norte.');
      app.ve('R\$\u00a02.500,50');
      app.naoVe('R\$\u00a04.310,00');
      await app.tocar('Desfazer');
      app.naoVe('Agora você está na');
      app.ve('R\$\u00a04.310,00');
      await app.tocar('Todas as lojas');
      app.ve('Agora você vê todas as lojas.');
      app.ve('R\$\u00a07.800,40');
      await app.tocar(find.byTooltip('Fechar este aviso'));
      app.naoVe('Agora você vê');
    });

    teste('a resposta atrasada de outra loja é descartada', (app, regem) async {
      await app.entrar();
      final preso = Completer<void>();
      regem.trocas['GET /mister/app/inicio?loja=$norte'] = (_) async {
        await preso.future;
        return null;
      };
      await app.tocar('Loja Norte');
      app.naoVe('R\$\u00a04.310,00'); // nada da Centro sob o nome da Norte
      await app.tocar('Loja Praça da Sé');
      app.ve('R\$\u00a0989,90');
      preso.complete();
      await app.esperar();
      app.ve('R\$\u00a0989,90');
      app.naoVe('R\$\u00a02.500,50');
    });

    teste('lojas: o total, cada uma e as áreas da loja em uso', (app, regem) async {
      await app.entrar();
      app.t.view.physicalSize = const Size(360, 4000);
      await app.tocar(app.texto('Lojas').last);
      app.ve('R\$\u00a07.800,40');
      app.ve('77\u00a0pedidos');
      app.ve('3 pedem você');
      app.ve('Caixa fechado');
      app.ve('Áreas · Loja Centro');
      app.ve('Não quer dizer que está em dia');
      await app.tocar('Em dia (1)');
      app.naoVe('Segurança dos alimentos');
      await app.tocar('Todas (4)');
      regem.areas = [for (final a in regem.areas) a['area'] == 'Estoque' ? {...a, 'situacao': 'ok', 'numero': 'Nada abaixo do mínimo'} : a];
      await app.tocar('Estoque');
      await app.tocar('Tentar de novo');
      expect(regem.chegaram.last, contains('area=Estoque'));
      app.ve('Nada abaixo do mínimo');
      await app.tocar(find.byTooltip('Fechar'));
      await app.tocar('Ver a Loja Norte');
      expect(app.estado.espaco, Espaco.inicio);
      expect(app.estado.nomeDaLoja, 'Loja Norte');
    });

    teste('o total não aparece quando uma loja não foi lida', (app, regem) async {
      await app.entrar();
      regem.trocas['GET /mister/app/lojas'] = (_) => ServidorFalso.ok({
            'lidoEm': app.relogio.toUtc().toIso8601String(),
            'lojas': [
              {'id': centro, 'nome': 'Loja Centro', 'vendas': {'situacao': 'ok', 'frase': '', 'ateAsHoras': '22h', 'vendas': 43, 'centavos': 431000}, 'pedeVoce': 0, 'turnoAberto': true},
              {'id': norte, 'nome': 'Loja Norte', 'vendas': {'situacao': 'erro', 'frase': '', 'ateAsHoras': null, 'vendas': null, 'centavos': null}, 'pedeVoce': 0, 'turnoAberto': false},
            ],
          });
      await app.tocar(app.texto('Lojas').last);
      app.ve('O total aparece quando todas as lojas forem lidas.');
    });
  });

  group('para você', () {
    Future<void> lista(AppNoTeste app) async {
      await app.entrar();
      app.t.view.physicalSize = const Size(360, 3000);
      await app.esperar();
      await app.tocar('Ver tudo');
    }

    teste('as situações, a busca e o que cada botão faz', (app, regem) async {
      await lista(app);
      app.ve('Aviso obrigatório');
      app.ve('Responder até: dom.,\u00a010/01');
      await app.tocar('Deixar para amanhã');
      expect(regem.pedidosDe('POST /mister/app/para-voce/proposta%3Ap1/tocar').single, {'botao': 'mister:x:sim'});
      app.ve('Certo, deixei para amanhã às 8h.');
      app.ve('Em andamento (1)');
      await app.tocar('Ciente');
      app.ve('Certo. Fica em andamento até se resolver.');
      await app.tocar('Em andamento (2)');
      app.ve('O alvará da Loja Centro vence em 8 dias');
      app.naoVe('Pedido de compra de queijo');
      await app.tocar('Feitas (0)');
      app.ve('O que foi feito com a sua resposta aparece aqui.');
      await app.tocar('Esperando você (1)');
      await app.escrever(find.byType(TextField), 'bacalhau');
      await app.esperar(const Duration(milliseconds: 400));
      app.ve('Nada com esse filtro.');
      await app.tocar('Limpar a busca');
      app.ve('Pedido de compra de queijo e embalagem');
    });

    teste('agora não, não me mande isso e de onde veio', (app, regem) async {
      regem.cartoes = [cartao('proposta:p2', 'Pedido de compra de queijo', ate: '2027-09-20')];
      await lista(app);
      await app.tocar('Ver de onde veio');
      app.ve('Você é quem autoriza pagamento nesta loja.');
      await app.tocar(find.byTooltip('Fechar'));
      await app.tocar('Não me mande isso');
      expect(find.text('Só este caso'), findsNothing, reason: 'só o aviso tem "este caso"');
      await app.tocar('Tudo de Contas a pagar');
      expect(regem.pedidosDe('POST /mister/app/para-voce/proposta%3Ap2/calar').single, {'oque': 'area'});
      app.ve('Parei com Contas a pagar.');
      await app.tocar('Agora não');
      app.ve('No último dia com folga');
      await app.tocar('Amanhã de manhã');
      expect(regem.pedidosDe('POST /mister/app/para-voce/proposta%3Ap2/agora-nao').single, {'quando': 'amanha'});
      app.ve('Volto a falar disto');
      app.ve('Nada espera por você agora.');
    });

    teste('o que já foi respondido no WhatsApp: diz o motivo e relê a lista', (app, regem) async {
      await lista(app);
      regem.trocas['POST /mister/app/para-voce/proposta%3Ap1/tocar'] = (_) {
        regem.cartoes = [for (final c in regem.cartoes) if (c['id'] != 'proposta:p1') c];
        return ServidorFalso.recusa(404, 'Isto não está mais esperando por você. Atualize a tela.');
      };
      await app.tocar('Deixar para amanhã');
      app.naoVe('Boleto da Distribuidora São Jorge');
    });

    teste('a leitura que falha não quer dizer que não há nada', (app, regem) async {
      await app.entrar();
      regem.trocas['GET /mister/app/para-voce'] = (_) => ServidorFalso.recusa(500, 'Internal server error');
      await app.tocar('Ver tudo');
      app.ve('Isso não quer dizer que não há nada.');
      app.naoVe('Internal');
      regem.trocas.clear();
      await app.tocar('Tentar de novo');
      app.ve('Boleto da Distribuidora São Jorge');
    });
  });

  group('o PIN', () {
    Future<void> aberto(AppNoTeste app) async {
      await app.entrar();
      await app.tocar('Boleto da Distribuidora São Jorge');
      await app.tocar('Lançar a conta');
    }

    teste('errado diz quantas tentativas restam; certo acompanha até o feito; a tela não deixa fotografar', (app, regem) async {
      await aberto(app);
      app.t.view.physicalSize = const Size(360, 1600);
      await app.esperar();
      expect(app.celular.comPin, isTrue);
      app.ve('O cachorro azul come pizza');
      app.ve('R\$\u00a01.240,00');
      FilledButton autorizar() => app.t.widget<FilledButton>(find.widgetWithText(FilledButton, 'Autorizar o lançamento'));
      expect(autorizar().onPressed, isNull);
      await app.escrever(find.byKey(const ValueKey('pin')), '12345');
      expect(autorizar().onPressed, isNull, reason: 'o PIN de aprovação tem de 6 a 8 números');
      await app.escrever(find.byKey(const ValueKey('pin')), '111111');
      await app.tocar('Autorizar o lançamento');
      app.ve('O PIN não confere. Restam 4 tentativas.');
      expect(app.t.widget<TextField>(find.byKey(const ValueKey('pin'))).controller!.text, isEmpty);
      await app.escrever(find.byKey(const ValueKey('pin')), kPinCerto);
      await app.tocar('Autorizar o lançamento');
      expect(regem.pedidosDe('POST /mister/app/para-voce/proposta%3Ap1/pin').last, {'versao': 'v1', 'pin': kPinCerto});
      app.ve('Fazendo agora…');
      app.ve('Lançar a conta da Distribuidora São Jorge');
      app.naoVe('feito e conferido');
      regem
        ..estadoDoPin = 'feito'
        ..resultadoDoPin = 'a conta entrou em Contas a pagar.';
      await app.esperar(const Duration(seconds: 3));
      app.ve('Feito às 22:04');
      app.ve('A conta entrou em Contas a pagar.');
      app.ve('feito e conferido');
      app.ve('telefone com final 4821');
      await app.tocar('Fechar');
      expect(app.celular.comPin, isFalse);
    });

    teste('o botão que só monta o pedido abre a conferência do PIN aqui mesmo, e não o navegador', (app, regem) async {
      regem
        ..cartoes = [
          cartao('proposta:p1', 'Recusar a disputa do pedido 4521?'),
          cartao('aviso:d1', 'Disputa do iFood no pedido 4521', fonte: 'aviso', botoes: [{'id': 'mister_caso:d1:r', 'titulo': 'Recusar', 'nivel': 'ao_pin'}]),
        ]
        ..montaOPedido = 'p1';
      await app.entrar();
      await app.tocar('Disputa do iFood no pedido 4521');
      app.ve('pede o PIN');
      await app.tocar('Recusar');
      expect(regem.pedidosDe('POST /mister/app/para-voce/aviso%3Ad1/tocar').single, {'botao': 'mister_caso:d1:r'});
      app.ve('Confirme com o seu PIN');
      expect(regem.chegaram, contains('GET /mister/app/para-voce/proposta%3Ap1/pin'));
      expect(app.celular.links, isEmpty);
    });

    teste('não deu, bloqueado e vencido nunca aparecem como feito', (app, regem) async {
      for (final (estado, frase) in const [('naodeu', 'Não deu'), ('bloqueado', 'Bloqueado por segurança'), ('venceu', 'Este pedido venceu'), ('inventado', 'Não deu')]) {
        regem.estadoDoPin = estado;
        if (estado == 'naodeu') await app.entrar();
        unawaited(abrirPin(app.estado.navegador.currentContext!, 'proposta:p1'));
        await app.esperar();
        app.ve(frase);
        app.naoVe('feito e conferido');
        expect(find.byKey(const ValueKey('pin')), findsNothing);
        await app.tocar('Fechar');
      }
    });

    teste('sem a frase secreta à vista, o campo não abre; sem PIN criado, diz onde criar', (app, regem) async {
      regem.pin = {'tipo': 'aprovacao', 'frase': null};
      await aberto(app);
      app.ve('Não digite o PIN.');
      expect(find.byKey(const ValueKey('pin')), findsNothing);
      await app.tocar('Voltar');
      regem.pin = {'tipo': 'criar', 'frase': null};
      unawaited(abrirPin(app.estado.navegador.currentContext!, 'proposta:p1'));
      await app.esperar();
      app.ve('Crie antes o seu PIN de aprovação');
      expect(find.byKey(const ValueKey('pin')), findsNothing);
      await app.tocar('Não autorizar');
      app.ve('Você não autorizou');
    });

    teste('a rede cai na hora de autorizar: o app não sabe, e diz', (app, regem) async {
      await aberto(app);
      await app.escrever(find.byKey(const ValueKey('pin')), kPinCerto);
      regem.semRede = true;
      await app.tocar('Autorizar o lançamento');
      app.ve('não sei se o seu pedido chegou');
      app.naoVe('Feito');
    });
  });

  group('a conversa', () {
    Future<void> aberta(AppNoTeste app) async {
      await app.entrar();
      await app.tocar(app.texto('Pedir ao Mister…'));
      await app.tocar('Ver a conversa');
    }

    teste('pela barra: o pedido vai com a loja do "Aqui", e a resposta chega sozinha', (app, regem) async {
      await app.entrar();
      app.ve('Aqui: Loja Centro');
      await app.tocar(app.texto('Pedir ao Mister…'));
      await app.escrever(find.byType(TextField).last, 'quanto vendi hoje?');
      await app.tocar('Mandar ao Mister');
      final m = regem.pedidosDe('POST /mister/app/conversa').single;
      expect(m['texto'], 'quanto vendi hoje?');
      expect(m['loja'], centro);
      expect(m['chave'], matches(RegExp(r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')));
      app.ve('O Mister está respondendo…');
      regem.andamento = 'consultando as vendas…';
      await app.esperar(const Duration(seconds: 2));
      app.ve('consultando as vendas…');
      regem.diz('A Loja Centro vendeu *R\$ 4.310,00* em 43 pedidos.');
      await app.esperar(const Duration(seconds: 2));
      app.ve('A Loja Centro vendeu R\$ 4.310,00 em 43 pedidos.');
      app.naoVe('consultando');
      expect(app.texto('quanto vendi hoje?'), findsOneWidget, reason: 'o balão provisório sai quando o pedido aparece');
    });

    teste('tirar o "Aqui" vale para um pedido', (app, regem) async {
      await app.entrar();
      await app.tocar(find.byTooltip('Tirar o Aqui: o pedido passa a valer para a empresa toda'));
      app.ve('Vale para a empresa toda');
      await app.tocar('Como foi ontem?');
      expect(regem.pedidosDe('POST /mister/app/conversa').single['loja'], kTodas);
      app.ve('Aqui: Loja Centro');
    });

    teste('botão, link, PIN, imagem e PDF', (app, regem) async {
      regem
        ..diz('Como foi ontem?', daPessoa: true, peloWhatsapp: true)
        ..diz('Quer o resumo de qual loja?', mais: {
          'botoes': [
            {'id': 'mister:b:centro', 'titulo': 'Loja Centro'},
            {'id': 'mister:b:norte', 'titulo': 'Loja Norte'},
          ],
        })
        ..diz('Aqui está.', mais: {'arquivo': {'id': 'img-1', 'nome': 'grafico.png', 'tipo': 'image/png'}, 'link': {'titulo': 'Ver no Regem', 'url': 'https://app.dmsregem.com/mister/v/abc'}})
        ..diz('O relatório da semana.', mais: {'arquivo': {'id': 'pdf-1', 'nome': 'Semana.pdf', 'tipo': 'application/pdf'}})
        ..diz('Confira e responda.', mais: {'pin': 'proposta:p1'});
      await aberta(app);
      app.t.view.physicalSize = const Size(360, 2400);
      await app.esperar();
      app.ve('WhatsApp · ');

      await app.tocar(find.widgetWithText(OutlinedButton, 'Loja Norte'));
      expect(regem.pedidosDe('POST /mister/app/conversa/tocar').single, {'mensagem': 'm2', 'botao': 'mister:b:norte'});

      await app.tocar('Ver no Regem');
      expect(app.celular.links.single.path, '/mister/v/abc');

      await app.tocar('Abrir Semana.pdf');
      expect(utf8.decode(app.celular.pdfs['Semana.pdf']!), startsWith('%PDF'));
      app.celular.temLeitorDePdf = false;
      await app.tocar('Abrir Semana.pdf');
      app.ve('não tem um leitor de PDF');

      // A imagem se abre fora do relógio do teste: aqui ele espera o tempo de verdade.
      await app.t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 200)));
      await app.esperar();
      final imagem = find.bySemanticsLabel(RegExp('Gráfico que o Mister montou'));
      await app.tocar(imagem);
      expect(find.byType(InteractiveViewer), findsOneWidget);
      await app.tocar(find.byTooltip('Voltar'));
      expect(regem.chegaram.where((r) => r == 'GET /mister/app/conversa/arquivo/img-1'), hasLength(1), reason: 'a imagem baixa uma vez');

      await app.tocar('Conferir e responder com o PIN');
      app.ve('Lançar a conta da Distribuidora São Jorge');
    });

    teste('a rede cai no envio: "Mandar de novo" leva a mesma chave, e o Mister recebe uma vez', (app, regem) async {
      await aberta(app);
      regem.trocas['POST /mister/app/conversa'] = (r) {
        // O pedido chegou, mas a resposta se perdeu no caminho.
        final c = jsonDecode(r.body) as Map<String, dynamic>;
        regem.trocas.clear();
        regem.recebeu(c);
        throw http.ClientException('caiu');
      };
      await app.escrever(campoDaConversa(), 'o que vence amanhã?');
      await app.tocar(find.byTooltip('Mandar ao Mister'));
      app.ve('Não confirmei que o seu pedido chegou.');
      await app.tocar('Mandar de novo');
      final enviados = regem.pedidosDe('POST /mister/app/conversa');
      expect(enviados, hasLength(2));
      expect(enviados[0]['chave'], enviados[1]['chave']);
      expect(regem.mensagens.where((m) => m['de'] == 'pessoa'), hasLength(1));
      app.naoVe('Mandar de novo');
      expect(app.texto('o que vence amanhã?'), findsOneWidget);
    });

    teste('o Mister troca a loja quando a pessoa pede, uma vez por mensagem, com "Desfazer"', (app, regem) async {
      regem.diz('Pronto, estamos na Loja Praça da Sé.', mais: {'trocarLoja': {'id': pracaDaSe, 'nome': 'Loja Praça da Sé'}});
      await aberta(app);
      expect(app.estado.nomeDaLoja, 'Loja Centro', reason: 'a troca de antes de abrir já passou');
      await app.escrever(campoDaConversa(), 'quero alternar para a loja norte');
      await app.tocar(find.byTooltip('Mandar ao Mister'));
      regem.diz('Pronto.', mais: {'trocarLoja': {'id': norte, 'nome': 'Loja Norte'}});
      await app.esperar(const Duration(seconds: 2));
      app.ve('Agora você está na Loja Norte.');
      app.ve('Aqui: Loja Norte');
      await app.tocar('Desfazer');
      expect(app.estado.nomeDaLoja, 'Loja Centro');
      await app.esperar(const Duration(seconds: 21));
      expect(app.estado.nomeDaLoja, 'Loja Centro', reason: 'a mesma mensagem não troca de novo');
    });

    teste('as mais antigas entram em cima, sem repetir', (app, regem) async {
      for (var i = 0; i < 20; i++) {
        regem.diz('resposta número $i do Mister');
      }
      final velha = {'id': 'v1', 'de': 'mister', 'onde': 'whatsapp', 'em': '2026-12-30T12:00:00.000000Z', 'texto': 'a mais antiga de todas', 'botoes': <J>[]};
      regem.comAntigas([velha, regem.mensagens.first]);
      await aberta(app);
      app.ve('resposta número 19 do Mister');
      await app.t.dragUntilVisible(app.texto('a mais antiga de todas'), find.byType(ListView).last, const Offset(0, 300), maxIteration: 60);
      await app.esperar();
      expect(regem.chegaram.where((r) => r.startsWith('GET /mister/app/conversa?antes=')), isNotEmpty);
      app.ve('É a mesma conversa do WhatsApp.');
      expect(app.texto('resposta número 0 do Mister'), findsOneWidget);
    });

    teste('denunciar uma resposta', (app, regem) async {
      regem.diz('Você vendeu R\$ 1 milhão.');
      await aberta(app);
      await app.tocar('Denunciar');
      await app.tocar('A informação está errada');
      await app.escrever(find.byType(TextField).last, 'vendi 4 mil');
      await app.tocar('Mandar a denúncia');
      expect(regem.pedidosDe('POST /mister/app/denunciar').single, {'mensagem': 'm1', 'motivo': 'A informação está errada: vendi 4 mil'});
      app.ve('Recebemos a sua denúncia.');
    });

    teste('fora do ar e sem o WhatsApp ligado: diz, e não deixa escrever', (app, regem) async {
      regem
        ..disponivel = false
        ..diz('Até amanhã.');
      await aberta(app);
      app.ve('O Mister está fora do ar agora.');
      app.ve('Até amanhã.');
      expect(app.t.widget<TextField>(campoDaConversa()).enabled, isFalse);
      regem
        ..disponivel = true
        ..whatsappLigado = false;
      await app.esperar(const Duration(seconds: 21));
      app.ve('Falta ligar o seu WhatsApp ao Mister.');
    });

    teste('falta o aceite: volta a "Antes de começar"', (app, regem) async {
      await app.entrar();
      regem.trocas['GET /mister/app/conversa'] = (_) => ServidorFalso.recusa(403, 'Leia e aceite antes de começar.', code: 'FALTA_O_ACEITE');
      await app.tocar('Como foi ontem?');
      app.ve('Antes de começar');
    });
  });

  group('eu', () {
    Future<void> aberto(AppNoTeste app) async {
      await app.entrar();
      app.t.view.physicalSize = const Size(360, 3600);
      await app.tocar(find.byTooltip('Eu: ajustes e conta'));
    }

    teste('os ajustes valem na hora e ficam no Regem', (app, regem) async {
      await aberto(app);
      await app.tocar('Escuro');
      expect(regem.ajustes['tema'], 'escuro');
      expect(Theme.of(app.t.element(find.text('Aparência'))).brightness, Brightness.dark);
      await app.tocar('Maior');
      expect(MediaQuery.textScalerOf(app.t.element(find.text('Aparência'))).scale(10), closeTo(13, 0.01));
      await app.tocar('Loja ao abrir');
      await app.tocar(find.widgetWithText(InkWell, 'Todas as lojas').last);
      expect(regem.ajustes['lojaAoAbrir'], kTodas);
      await app.tocar('Loja Norte');
      expect(regem.ajustes['favoritas'], [norte]);
    });

    teste('desligar outro celular', (app, regem) async {
      await aberto(app);
      app.ve('Este celular');
      app.ve('Motorola moto g84');
      await app.tocar(find.widgetWithText(TextButton, 'Desligar'));
      await app.tocar(find.widgetWithText(FilledButton, 'Desligar'));
      expect(regem.chegaram, contains('POST /mister/app/aparelhos/ap-9/desligar'));
      expect(find.text('Motorola moto g84'), findsNothing);
    });

    teste('sair apaga o que está no celular', (app, regem) async {
      await aberto(app);
      await app.tocar('Sair deste celular');
      await app.tocar(find.widgetWithText(FilledButton, 'Sair'));
      expect(regem.chegaram, contains('POST /mister/app/sair'));
      app.ve('Entrar com o meu celular');
      expect(app.chave.apagada, isTrue);
      expect((await const FlutterSecureStorage().readAll()).keys.where((k) => k.contains('ap-1')), isEmpty);
    });

    teste('sair de uma empresa com outra no celular leva à escolha', (app, regem) async {
      regem.empresas = [ServidorFalso.empresa('ap-1', 'Pizzaria Exemplo'), ServidorFalso.empresa('ap-2', 'Lanchonete Modelo')];
      await app.entrar();
      await app.tocar('Pizzaria Exemplo');
      app.t.view.physicalSize = const Size(360, 3600);
      await app.tocar(find.byTooltip('Eu: ajustes e conta'));
      await app.tocar('Sair deste celular');
      await app.tocar(find.widgetWithText(FilledButton, 'Sair'));
      app.ve('Em qual empresa?');
      app.naoVe('Pizzaria Exemplo');
      app.ve('Lanchonete Modelo');
      expect(app.chave.apagada, isFalse, reason: 'a chave é a mesma das duas empresas');
    });

    teste('excluir a conta: diz o que sai e o que fica', (app, regem) async {
      await aberto(app);
      await app.tocar('Excluir a minha conta do app');
      app.ve('Isso não volta atrás.');
      app.ve('a conversa com o Mister no WhatsApp');
      await app.tocar(find.widgetWithText(OutlinedButton, 'Voltar'));
      expect(regem.pedidosDe('POST /mister/app/excluir-conta'), isEmpty);
      await app.tocar('Excluir a minha conta do app');
      await app.tocar(find.widgetWithText(FilledButton, 'Excluir a minha conta do app'));
      expect(regem.pedidosDe('POST /mister/app/excluir-conta').single, {'confirmo': 'excluir'});
      app.ve('Entrar com o meu celular');
    });
  });

  teste('o voltar do celular: de Lojas para o Início', (app, regem) async {
    await app.entrar();
    await app.tocar(app.texto('Lojas').last);
    expect(app.estado.espaco, Espaco.lojas);
    await app.t.binding.handlePopRoute();
    await app.esperar();
    expect(app.estado.espaco, Espaco.inicio);
    expect(find.byType(TelaDentro), findsOneWidget);
  });

  test('o relógio dos testes não fica para o próximo', () => expect(agora().difference(DateTime.now()).inMinutes, 0));
}
