import 'package:flutter_test/flutter_test.dart';
import 'package:regem_atendimento/entregador_do_caso.dart';
import 'package:regem_atendimento/modelo.dart';
import 'package:regem_atendimento/pedido_do_caso.dart';

// O PEDIDO E O ENTREGADOR DO CASO (1.3), lidos do corpo que as rotas devolvem (`pedido-do-caso.service.ts` e
// `avisar-o-entregador.service.ts`).

Map<String, dynamic> _pedido([Map<String, dynamic> mais = const {}]) => {
      'id': 'p1',
      'numero': '162',
      'canal': 'cardapio',
      'situacao': 'despachado',
      'tipo': 'entrega',
      'agendadoPara': null,
      'recebidoEm': '2026-12-30T22:00:00.000Z',
      'previstoPara': '2026-12-30T22:40:00.000Z',
      'cliente': 'Cliente de teste',
      'telefone': null,
      'endereco': 'Rua de Teste, 10 · Centro',
      'referencia': 'portão azul',
      'observacao': null,
      'entregador': 'João Silva',
      'saiuEm': '2026-12-30T22:30:00.000Z',
      'entregueEm': null,
      'canceladoEm': null,
      'motivoCancelamento': null,
      'itens': [
        {'descricao': 'Lanche', 'quantidade': 2, 'complementos': 'Bacon · Sem cebola', 'temOpcoes': true, 'observacao': 'bem passado', 'valor': 40},
        {'descricao': 'Combo (Batata, Refri)', 'quantidade': 1, 'complementos': null, 'temOpcoes': true, 'observacao': null, 'valor': null},
        {'descricao': 'Suco (300 ml)', 'quantidade': 1, 'complementos': null, 'temOpcoes': false, 'observacao': null, 'valor': 8},
      ],
      'taxaEntrega': 6,
      'descontos': [
        {'rotulo': 'Cupom', 'valor': 5},
      ],
      'total': 49,
      'pagamento': {'forma': 'Dinheiro', 'situacao': 'na_entrega', 'aReceber': 49, 'trocoPara': 50},
      ...mais,
    };

Map<String, dynamic> _comPagamento(Map<String, dynamic> pg) => _pedido({'pagamento': pg});

void main() {
  test('o caso sem pedido ligado é null — nunca um pedido vazio', () {
    expect(PedidoDoCaso.ler(null), isNull);
  });

  test('os itens: a escolha uma por linha, com o "+" só no que se acrescenta; o parêntese só vira escolha quando são opções', () {
    final p = PedidoDoCaso.ler(_pedido())!;
    expect(p.itens.map((i) => '${i.vezes} ${i.nome}'), ['2× Lanche', '1× Combo', '1× Suco (300 ml)']);
    expect(p.itens[0].escolhas, ['+ Bacon', 'Sem cebola']);
    expect(p.itens[1].escolhas, ['+ Batata', '+ Refri']);
    expect(p.itens[2].escolhas, isEmpty);
    expect(p.itens[1].valor, isNull); // o canal não mandou: não é zero
  });

  test('como paga, por extenso', () {
    String texto(Map<String, dynamic> pg) => PedidoDoCaso.ler(_comPagamento(pg))!.textoDoPagamento;
    expect(texto({'forma': 'Dinheiro', 'situacao': 'na_entrega', 'aReceber': 49, 'trocoPara': 50}), r'Recebe R$ 49,00 na entrega · Dinheiro · troco para R$ 50,00');
    expect(texto({'forma': 'Pix', 'situacao': 'pago', 'aReceber': 0, 'trocoPara': null}), 'Pago · Pix');
    expect(texto({'forma': null, 'situacao': 'sem_custo', 'aReceber': 0, 'trocoPara': null}), 'Sem custo');
    expect(texto({'forma': 'Pix', 'situacao': 'aguardando', 'aReceber': 49, 'trocoPara': null}), 'Aguardando o Pix');
    expect(PedidoDoCaso.ler(_pedido({'tipo': 'retirada'}))!.textoDoPagamento, startsWith(r'Recebe R$ 49,00 na retirada'));
  });

  test('o endereço para copiar leva a referência', () {
    expect(PedidoDoCaso.ler(_pedido())!.enderecoParaCopiar, 'Rua de Teste, 10 · Centro — portão azul');
  });

  test('a hora de outro dia vem com a data', () {
    final agora = DateTime(2026, 12, 30, 1, 0);
    expect(quandoFoi(DateTime(2026, 12, 30, 0, 5), agora), '00:05');
    expect(quandoFoi(DateTime(2026, 12, 29, 23, 50), agora), '29/12 23:50');
    expect(quandoFoi(DateTime(2025, 12, 29, 23, 50), agora), '29/12/2025 23:50'); // sem o ano, seria lido como o deste
    expect(quandoFoi(null, agora), '—');
  });

  test('o entregador: os recados do mais antigo ao mais novo, com o que ele fez; "Recado do atendimento" vem marcado', () {
    final e = EntregadorDoCaso.ler({
      'entregador': {'id': 'e1', 'nome': 'João Silva'},
      'pedidoNumero': 162,
      'appLigado': false,
      'podeAvisar': true,
      'porQueNao': null,
      'motivos': [
        {'valor': 'outro', 'rotulo': 'Recado do atendimento'},
      ],
      'avisos': [
        {'id': '2', 'origem': 'equipe', 'motivo': 'outro', 'rotulo': 'Recado do atendimento', 'texto': 'Liga para ele', 'enviadoPor': 'Ana', 'em': '2026-12-30T22:40:00.000Z', 'vistoEm': null, 'respondidoEm': null, 'resposta': null, 'respostaSaiu': null},
        {'id': '1', 'origem': 'robo', 'motivo': 'cade', 'rotulo': 'Cliente quer saber do pedido', 'texto': null, 'enviadoPor': null, 'em': '2026-12-30T22:35:00.000Z', 'vistoEm': '2026-12-30T22:36:00.000Z', 'respondidoEm': '2026-12-30T22:37:00.000Z', 'resposta': 'a_caminho', 'respostaSaiu': true},
      ],
    });
    expect(e.primeiroNome, 'João');
    expect(e.motivos.first.valor, motivoDoRecado);
    expect(e.avisos.map((a) => a.id), ['1', '2']);
    expect(e.avisos.first.quemMandou, 'o robô avisou');
    expect(e.avisos.first.andamento, 'Às ${hora(e.avisos.first.respondidoEm)}, o entregador avisou o cliente que está a caminho.');
    expect(e.avisos.last.andamento, 'Esperando o entregador abrir o aviso.');
  });

  test('o recado cabe em 300 letras, sem partir um emoji ao meio', () {
    expect(paraORecado('  veio sem o bacon '), 'veio sem o bacon');
    final longo = paraORecado('a' * 400);
    expect(longo.length, maxDoRecado);
    expect(longo.endsWith('…'), isTrue);
    final comEmoji = paraORecado('${'a' * 298}😕${'b' * 50}');
    expect(comEmoji, '${'a' * 298}…');
  });

  group('o caso', () {
    Caso caso(Map<String, dynamic> mais) => Caso({'id': '1', 'tipo': 'erro', 'cliente': 'Bia', 'situacao': 'fila', ...mais});

    test('a referência do pedido: o número da plataforma quando há; senão, o da loja', () {
      expect(caso({'canal': 'ifood', 'pedidoNaPlataforma': '4521', 'pedidoNumero': 162}).referenciaDoPedido, 'iFood #4521');
      expect(caso({'canal': 'whatsapp', 'pedidoNumero': 162}).referenciaDoPedido, '#162');
      expect(caso({'canal': 'whatsapp', 'pedidoCanal': '99food', 'pedidoNaPlataforma': '#7712'}).referenciaDoPedido, '99Food #7712');
      expect(caso({'canal': 'whatsapp'}).temPedido, isFalse);
    });

    test('ligar: só com o telefone do cliente — o do iFood e o da 99 são da plataforma', () {
      expect('${ligarPara(caso({'canal': 'whatsapp', 'telefone': '5521999990001'}))}', 'tel:+5521999990001');
      expect(ligarPara(caso({'canal': 'ifood', 'telefone': '08000000000'})), isNull);
      expect(ligarPara(caso({'canal': 'whatsapp', 'telefone': null})), isNull);
    });
  });
}
