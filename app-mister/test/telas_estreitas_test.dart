// A VARREDURA: o app de verdade, estado por estado, em 320, 360 e 412 dp, com a letra em 100%, 130% e 200%, no claro e no escuro. Cada estado
// é medido numa tela alta (tudo desenhado) e na altura de um celular pequeno (o que não cabe de pé transborda). Os cartões e as áreas são os que
// o Regem manda de verdade, com os nomes e os valores mais compridos que uma loja pode ter.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:regem_mister/celular.dart';
import 'package:regem_mister/telas/pin.dart';

import 'apoio/celular.dart';
import 'apoio/servidor_falso.dart';

J _gravado(String caminho) => jsonDecode(File(caminho).readAsStringSync()) as J;
final _quadro = _gravado('../frontend/roteiros/mister-quadro-e-perfil-respostas.json');
final _deFora = _gravado('../frontend/roteiros/sugestoes-de-fora-para-voce-respostas.json');
List<J> _itens(J j) => (j['itens'] as List).cast<J>();

/// O nome da empresa é o único que pode encurtar, e só no alto das telas da loja: inteiro, ele está em "Eu".
const _empresa = 'Hamburgueria e Restaurante Modelo Comércio de Alimentos';
const _comprida = 'Loja Shopping Nova Iguaçu, praça de alimentação';

/// Uma empresa grande: seis lojas, nome comprido, valor de oito dígitos e os cartões e as áreas que o Regem gravou.
void _empresaGrande(ServidorFalso regem) {
  regem
    ..empresas = [ServidorFalso.empresa('ap-1', _empresa)]
    ..lojas = [
      {'id': centro, 'nome': _comprida},
      {'id': norte, 'nome': 'Loja Norte'},
      {'id': pracaDaSe, 'nome': 'Loja Praça da Sé'},
      for (var i = 4; i <= 6; i++) {'id': 'loja-$i', 'nome': 'Loja $i'},
    ]
    ..centavos = {centro: 1123456789, norte: 250050, pracaDaSe: 98990}
    ..pedidos = {centro: 12345, norte: 25, pracaDaSe: 1}
    ..areas = (_quadro['quadro · todas']['areas'] as List).cast<J>()
    ..cartoes = [
      cartao('aviso:a1', 'O alvará da $_comprida vence em 8 dias', ate: '2027-01-10', obrigatorio: true, fonte: 'aviso', botoes: [], mais: {'podeCiente': true, 'podeAgoraNao': false, 'loja': _comprida}),
      cartao('proposta:p1', 'Boleto da Distribuidora São Jorge', ate: '2027-01-03T02:00:00.000Z'),
      ..._itens(_quadro['casos · presidente'] as J),
      ..._itens(_quadro['casos · com o pedido do PIN'] as J).take(1),
      ..._itens(_deFora['lista · presidente'] as J),
      ..._itens(_quadro['para você · presidente'] as J),
      ..._itens(_quadro['casos · feitas'] as J),
      cartao('proposta:v1', 'Pedido de compra de queijo', situacao: 'vencida', botoes: [], mais: {'podeRefazer': true, 'podeAgoraNao': false, 'podeCalar': false, 'perguntaSeFezFalta': true, 'nota': 'Este pedido venceu sem resposta.'}),
    ];
}

typedef Conferir = Future<void> Function(String estado, {bool teclado});
typedef Percurso = Future<void> Function(AppNoTeste app, ServidorFalso regem, Conferir ver);

/// Uma leitura que não volta: a tela fica no "lendo".
FutureOr<http.Response?> _nuncaVolta(http.Request _) => Completer<http.Response?>().future;

final percursos = <String, Percurso>{
  'a entrada': (app, regem, ver) async {
    await app.abrir();
    await ver('abertura');
    await app.tocar('Entrar com o meu celular');
    await ver('número', teclado: true);
    await app.tocar('Receber o código');
    await ver('número que falta');
    await app.escrever(find.byType(TextField), '21999990000');
    await app.tocar('Receber o código');
    await ver('código', teclado: true);
    await app.escrever(find.byType(TextField), '111111');
    await ver('código errado', teclado: true);
    await app.escrever(find.byType(TextField), '111111');
    await app.escrever(find.byType(TextField), '111111');
    await ver('código vencido');
    regem.empresas = [];
    await app.tocar('Mandar um código novo');
    await app.escrever(find.byType(TextField), kCodigoCerto);
    await ver('sem o app na empresa');
  },
  'as perguntas do começo e a digital': (app, regem, ver) async {
    _empresaGrande(regem);
    regem
      ..empresas = [...regem.empresas, ServidorFalso.empresa('ap-2', 'Lanchonete Modelo', nivelNome: 'Gerente')]
      ..ajustes = {'lojaAoAbrir': null, 'favoritas': <String>[], 'tema': 'celular', 'letra': 'normal'}
      ..aceitouEm = null;
    app.celular.temDedo = true;
    await app.entrar();
    await ver('qual empresa');
    await app.tocar('Lanchonete Modelo');
    await ver('qual loja');
    await app.tocar('Loja Norte');
    await ver('antes de começar');
    await app.tocar('Aceito e continuar');
    await ver('a digital da próxima vez');
    await app.tocar('Usar a digital');
    await app.fechar();
    app.celular.resposta = RespostaDaDigital.naoReconheceu;
    await app.abrir();
    await ver('bloqueado, não reconheceu');
    await app.tocar('Usar a digital ou o rosto');
    await app.tocar('Usar a digital ou o rosto');
    await ver('bloqueado, só o código');
  },
  'o início': (app, regem, ver) async {
    _empresaGrande(regem);
    await app.entrar();
    await ver('início');
    await app.tocar('Ver as 6 lojas');
    await ver('escolher a loja');
    await app.tocar(find.byTooltip('Fechar'));
    await app.tocar(app.texto('Pedir ao Mister…'));
    await ver('pedir ao Mister', teclado: true);
    await app.tocar(find.byTooltip('Fechar'));
    await app.tocar('Boleto da Distribuidora São Jorge');
    await ver('o cartão na folha');
    await app.tocar(find.byTooltip('Fechar'));
    await app.tocar('Loja Praça da Sé');
    await ver('a faixa da troca');
    regem.trocas['GET /mister/app/inicio'] = _nuncaVolta;
    await app.tocar('Loja Norte');
    await ver('lendo');
  },
  'o início sem nada, com erro, sem valores e sem internet': (app, regem, ver) async {
    _empresaGrande(regem);
    regem
      ..cartoes = []
      ..situacaoDasVendas = 'erro'
      ..disponivel = false;
    await app.entrar();
    await ver('nada pede você, vendas com erro');
    regem.trocas['GET /mister/app/inicio'] = (_) => ServidorFalso.recusa(500, 'x');
    await app.tocar('Loja Norte');
    await ver('não leu');
    regem.trocas.clear();
    regem
      ..situacaoDasVendas = 'ok'
      ..nivel = 'gerente'
      ..verValores = false
      ..podeTodas = false
      ..lojas = [
        {'id': centro, 'nome': _comprida},
      ];
    await app.fechar();
    await app.abrir();
    await ver('sem valores');
    await app.tocar(app.texto('Lojas').last);
    await ver('a loja do gerente');
    await app.fechar();
    regem.semRede = true;
    await app.abrir();
    await ver('sem internet');
    app.relogio = app.relogio.add(const Duration(hours: 25));
    await app.fechar();
    await app.abrir();
    await ver('sem internet e sem nada guardado');
  },
  'as lojas e as áreas': (app, regem, ver) async {
    _empresaGrande(regem);
    regem.areas = [
      ...regem.areas,
      {'area': 'Banco e repasses', 'numero': 'Não consegui ler agora', 'situacao': 'nao_li', 'proxima': null, 'falta': null, 'leu': <String>[], 'incompleta': true, 'esperando': <J>[]},
    ];
    await app.entrar();
    await app.tocar(app.texto('Lojas').last);
    await ver('lojas e áreas');
    for (final area in ['Marketing', 'Tecnologia e dados', 'Salão e direitos do cliente', 'Segurança dos alimentos', 'Banco e repasses']) {
      await app.tocar(area);
      await ver('a área $area');
      await app.tocar(find.byTooltip('Fechar'));
    }
    await app.tocar('Sem dado (3)');
    await ver('o filtro das áreas');
    regem.trocas['GET /mister/app/areas'] = (_) => ServidorFalso.recusa(500, 'x');
    regem.trocas['GET /mister/app/lojas'] = (_) => ServidorFalso.recusa(500, 'x');
    await app.fechar();
    await app.abrir();
    await app.tocar(app.texto('Lojas').last);
    await ver('lojas e áreas que não abriram');
  },
  'para você': (app, regem, ver) async {
    _empresaGrande(regem);
    await app.entrar();
    await app.tocar('Ver tudo');
    await ver('a lista');
    await app.tocar(find.text('Agora não').first);
    await ver('agora não');
    await app.tocar('Voltar');
    await app.tocar(find.text('Não me mande isso').first);
    await ver('não me mande isso');
    await app.tocar('Voltar');
    await app.tocar(find.text('Ver de onde veio').first);
    await ver('de onde veio');
    await app.tocar(find.byTooltip('Fechar'));
    regem.trocas['POST /mister/app/para-voce/'] = (_) => ServidorFalso.ok(_deFora['tocou · campanha'] as Object);
    await app.tocar('Abrir o RegemCast');
    await ver('a resposta com a ligação');
    await app.tocar(find.byTooltip('Fechar'));
    regem.trocas['POST /mister/app/para-voce/'] = (_) => ServidorFalso.recusa(409, 'Este pedido mudou enquanto você lia. Leia de novo antes de responder.');
    await app.tocar(find.text('Ciente').first);
    await ver('a recusa no cartão');
    await app.tocar('Feitas (1)');
    await ver('as feitas');
    await app.tocar('Sem resposta (1)');
    await ver('sem resposta, com a pergunta');
    await app.tocar('Só aqui (0)');
    await ver('nada nesta situação');
    await app.escrever(find.byType(TextField), 'bacalhau');
    await app.esperar(const Duration(milliseconds: 400));
    await ver('a busca sem resultado');
  },
  'o PIN': (app, regem, ver) async {
    _empresaGrande(regem);
    await app.entrar();
    Future<void> abrir() async {
      unawaited(abrirPin(app.estado.navegador.currentContext!, 'proposta:p1'));
      await app.esperar();
    }

    await abrir();
    await ver('a conferência', teclado: true);
    await app.escrever(find.byKey(const ValueKey('pin')), '111111');
    await app.tocar('Autorizar o lançamento');
    await ver('errado', teclado: true);
    await app.tocar('Voltar');
    for (final (estado, resultado) in const [('fazendo', null), ('feito', 'A conta da Distribuidora São Jorge entrou em Contas a pagar, para 03/01.'), ('naodeu', 'O fornecedor foi inativado depois do pedido.'), ('recusou', null), ('venceu', null), ('bloqueado', null)]) {
      regem
        ..estadoDoPin = estado
        ..resultadoDoPin = resultado;
      await abrir();
      await ver(estado);
      await app.tocar('Fechar');
    }
    regem
      ..estadoDoPin = 'proposta'
      ..pin = {'tipo': 'criar', 'frase': null};
    await abrir();
    await ver('falta criar o PIN');
    await app.tocar('Voltar');
    regem.pin = {'tipo': 'aprovacao', 'frase': null};
    await abrir();
    await ver('sem a frase secreta');
    await app.tocar('Voltar');
    regem.trocas['GET /mister/app/para-voce/'] = (_) => ServidorFalso.recusa(404, 'Isto não está mais esperando por você. Atualize a tela.');
    await abrir();
    await ver('o pedido que não abriu');
  },
  'a conversa': (app, regem, ver) async {
    _empresaGrande(regem);
    await app.entrar();
    await app.tocar(app.texto('Pedir ao Mister…'));
    await app.tocar('Ver a conversa');
    await ver('vazia', teclado: true);
    regem
      ..diz('Como foi ontem na $_comprida?', daPessoa: true, peloWhatsapp: true)
      ..diz('Foram *R\$ 11.234.567,89* em 12.345 pedidos.\n\n• iFood: R\$ 5.000.000,00\n• Balcão: o resto\n\nQuer ver de qual loja?', mais: {
        'botoes': [
          {'id': 'b1', 'titulo': _comprida},
          {'id': 'b2', 'titulo': 'Loja Norte'},
        ],
      })
      ..diz('O passo a passo está em https://app.dmsregem.com/relatorios/vendas-por-canal-e-por-hora.', mais: {'link': {'titulo': 'Ver as vendas por canal no Regem', 'url': 'https://app.dmsregem.com/x'}})
      ..diz('O relatório da semana.', mais: {'arquivo': {'id': 'pdf-1', 'nome': 'Resumo da semana de 28-12 a 03-01.pdf', 'tipo': 'application/pdf'}})
      ..diz('Confira e responda.', mais: {'pin': 'proposta:p1'})
      ..diz('Anotado.');
    await app.esperar(const Duration(seconds: 21));
    await ver('com botões, link, PDF e PIN', teclado: true);
    await app.tocar(find.text('Denunciar').last);
    await ver('denunciar', teclado: true);
    await app.tocar('Outro motivo');
    await ver('denunciar, com o texto', teclado: true);
    await app.tocar(find.byTooltip('Fechar'));
    await app.escrever(find.byType(TextField).last, 'o que vence amanhã?');
    await app.tocar(find.byTooltip('Mandar ao Mister'));
    regem.andamento = 'consultando as contas a pagar de todas as lojas…';
    await app.esperar(const Duration(seconds: 2));
    await ver('o Mister consultando');
    regem.diz('Nada.');
    await app.esperar(const Duration(seconds: 2));
    regem.semRede = true;
    await app.escrever(find.byType(TextField).last, 'e no sábado?');
    await app.tocar(find.byTooltip('Mandar ao Mister'));
    await ver('o envio que falhou');
    regem
      ..semRede = false
      ..disponivel = false;
    await app.esperar(const Duration(seconds: 21));
    await ver('o Mister fora do ar');
  },
  'eu': (app, regem, ver) async {
    _empresaGrande(regem);
    app.celular.temDedo = true;
    regem.empresas = [...regem.empresas, ServidorFalso.empresa('ap-2', 'Lanchonete Modelo')];
    regem.pinPendente = true;
    await app.entrar();
    await app.tocar('Lanchonete Modelo');
    await app.tocar('Agora não');
    await app.tocar(find.byTooltip('Eu: ajustes e conta'));
    await ver('os ajustes');
    await app.tocar('Loja ao abrir');
    await ver('a loja ao abrir');
    await app.tocar(find.byTooltip('Fechar'));
    for (final (botao, nome) in [(find.widgetWithText(TextButton, 'Desligar'), 'desligar o celular'), (find.text('Sair deste celular'), 'sair'), (find.text('Excluir a minha conta do app'), 'excluir a conta')]) {
      await app.tocar(botao);
      await ver(nome);
      await app.tocar(find.widgetWithText(OutlinedButton, 'Voltar'));
    }
    regem.trocas['GET /mister/app/aparelhos'] = (_) => ServidorFalso.recusa(500, 'x');
    await app.tocar(find.byTooltip('Voltar'));
    await app.tocar(find.byTooltip('Eu: ajustes e conta'));
    await ver('os celulares que não abriram');
  },
};

void main() {
  setUpAll(carregarRoboto);

  for (final MapEntry(key: nome, value: percurso) in percursos.entries) {
    for (final largura in const [320.0, 360.0, 412.0]) {
      for (final letra in const [1.0, 1.3, 2.0]) {
        for (final brilho in Brightness.values) {
          testWidgets('$nome · ${largura.toInt()} dp · letra ${(letra * 100).round()}% · ${brilho == Brightness.dark ? 'escuro' : 'claro'}', (t) async {
            final medir = t.ensureSemantics();
            t.platformDispatcher
              ..textScaleFactorTestValue = letra
              ..platformBrightnessTestValue = brilho;
            addTearDown(t.platformDispatcher.clearAllTestValues);
            final app = AppNoTeste(t);
            final alta = Size(largura, 16000) /* mais que isso, a troca de tela não desenha */, deVerdade = Size(largura, 640);
            final defeitos = <String>[];

            void olhar(String onde) {
              final e = t.takeException();
              if (e != null) defeitos.add('$onde: ${'$e'.split('\n').first}');
              defeitos.addAll([for (final d in textosComDefeito(t, podemEncurtar: {_empresa})) '$onde: $d']);
            }

            Future<void> ver(String estado, {bool teclado = false}) async {
              final antes = t.takeException();
              if (antes != null) defeitos.add('a caminho de "$estado": ${'$antes'.split('\n').first}');
              await app.esperar();
              olhar('$estado (tela alta)');
              t.view.physicalSize = deVerdade;
              await app.esperar();
              olhar(estado);
              // O toque e o rótulo não mudam com o tema, e com a letra maior o alvo só cresce.
              if (letra == 1 && brilho == Brightness.light) {
                for (final regra in [androidTapTargetGuideline, labeledTapTargetGuideline]) {
                  final r = await regra.evaluate(t);
                  if (!r.passed) defeitos.add('$estado: ${r.reason}');
                }
              }
              if (teclado) {
                t.view.viewInsets = const FakeViewPadding(bottom: 290);
                await app.esperar();
                olhar('$estado (com o teclado)');
                t.view.viewInsets = FakeViewPadding.zero;
              }
              t.view.physicalSize = alta;
              await app.esperar();
            }

            app.telaPadrao = alta;
            await percurso(app, app.servidor, ver);
            await app.fechar();
            await t.pump(const Duration(seconds: 30)); // o pedido que nunca volta desiste sozinho
            expect(t.takeException(), isNull);
            expect(defeitos.toSet().join('\n'), isEmpty);
            medir.dispose();
          });
        }
      }
    }
  }
}
