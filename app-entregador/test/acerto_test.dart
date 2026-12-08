import 'package:flutter_test/flutter_test.dart';
import 'package:regem_entregador/acerto.dart';

// AE-12 (08/12/2026) — as frases do cartão "A acertar com a loja": as mesmas da gaveta do acerto na loja
// (`frontend/src/lib/acerto-entregador.ts`), sobre o que a rota `GET /entregador/acerto` devolve.
void main() {
  test('a forma: o ícone, a quantidade (comandas no dinheiro, comprovantes na maquininha) e o troco só no dinheiro', () {
    final dinheiro = {'grupo': 'dinheiro', 'rotulo': 'Dinheiro', 'comandas': 4, 'vendas': 180, 'troco': 68.5, 'apresentar': 248.5};
    expect(formaDoAcerto(dinheiro), '💵 Dinheiro');
    expect(quantidadeDaForma(dinheiro), '4 comandas');
    expect(trocoDaForma(dinheiro), r'inclui R$ 68,50 do troco que a loja deu');
    expect(trocoDaForma({...dinheiro, 'troco': 0}), isNull);

    final credito = {'grupo': 'credito', 'rotulo': 'Crédito', 'comandas': 1, 'troco': 0, 'apresentar': 58.5};
    expect(formaDoAcerto(credito), '💳 Crédito');
    expect(quantidadeDaForma(credito), '1 comprovante');
    expect(quantidadeDaForma({...credito, 'comandas': 3}), '3 comprovantes');
    expect(trocoDaForma(credito), isNull);
    expect(formaDoAcerto({'grupo': 'pix', 'rotulo': 'Pix na maquininha'}), '⚡ Pix na maquininha');
    expect(formaDoAcerto({'grupo': 'va', 'rotulo': 'Vale-alimentação'}), '🎫 Vale-alimentação');
    // O "a combinar" não tem ícone e conta comandas.
    expect(formaDoAcerto({'grupo': 'outro', 'rotulo': 'A combinar'}), 'A combinar');
    expect(quantidadeDaForma({'grupo': 'outro', 'comandas': 1}), '1 comanda');
    expect(comandas(1), '1 comanda');
    expect(comandas(8), '8 comandas');
  });

  test('a comanda: o que apresentar, com o troco que a loja deu ("R\$ 55 com troco para R\$ 100" = R\$ 100 em notas)', () {
    expect(
      linhaDaComanda({
        'status': 'entregue',
        'aConferir': null,
        'partes': [
          {'grupo': 'dinheiro', 'valor': 55, 'troco': 45, 'trocoPara': 100, 'apresentar': 100},
        ],
      }),
      r'Apresentar R$ 100,00 em notas (a loja deu R$ 45,00 de troco)',
    );
    // Dividida: o dinheiro e o comprovante; em rota, o cliente ainda não recebeu.
    expect(
      linhaDaComanda({
        'status': 'despachado',
        'partes': [
          {'grupo': 'dinheiro', 'valor': 30, 'troco': 20, 'apresentar': 50},
          {'grupo': 'credito', 'valor': 58.5, 'troco': 0, 'apresentar': 58.5},
        ],
      }),
      r'Apresentar R$ 50,00 em notas (a loja deu R$ 20,00 de troco) e o comprovante de R$ 58,50 · em rota',
    );
    expect(
      linhaDaComanda({
        'status': 'entregue',
        'aConferir': 'a_combinar',
        'partes': [
          {'grupo': 'outro', 'valor': 40, 'troco': 0, 'apresentar': 40},
        ],
      }),
      r'Apresentar R$ 40,00 (a combinar) · a conferir no atendimento',
    );
    expect(linhaDaComanda({'status': 'entregue', 'partes': []}), 'Nada a apresentar');
  });

  test('nada em aberto: o último acerto com a hora; outro dia com a data; sem acerto nos 30 dias, só o ✓', () {
    final agora = DateTime(2026, 12, 8, 23, 10);
    String em(DateTime local) => local.toUtc().toIso8601String(); // o servidor manda em UTC
    expect(nadaEmAberto({'em': em(DateTime(2026, 12, 8, 22, 4)), 'comandas': 3, 'apresentar': 248.5}, agora),
        'Nada em aberto ✓ · último acerto às 22:04.');
    expect(nadaEmAberto({'em': em(DateTime(2026, 12, 7, 23, 50))}, agora), 'Nada em aberto ✓ · último acerto ontem às 23:50.');
    expect(nadaEmAberto({'em': em(DateTime(2026, 12, 5, 9, 5))}, agora), 'Nada em aberto ✓ · último acerto em 05/12 às 09:05.');
    // A virada do mês: "ontem" é o último dia do mês anterior.
    expect(nadaEmAberto({'em': em(DateTime(2026, 11, 30, 22, 0))}, DateTime(2026, 12, 1, 8, 0)),
        'Nada em aberto ✓ · último acerto ontem às 22:00.');
    expect(nadaEmAberto(null, agora), 'Nada em aberto ✓');
    expect(nadaEmAberto({'em': null}, agora), 'Nada em aberto ✓');
  });

  test('a loja da soma por loja; o pedido sem loja aparece em toda gaveta', () {
    expect(nomeDaLoja({'id': 'u1', 'nome': 'Loja Centro'}), 'Loja Centro');
    expect(nomeDaLoja({'id': null, 'nome': null}), 'Em qualquer loja');
    expect(nomeDaLoja({'id': 'u2', 'nome': ' '}), 'Loja');
  });

  test('quando reler o cartão: comanda em aberto, e a marca dos pedidos (despacho novo, entrega)', () {
    expect(temComandaEmAberto(null), isFalse);
    expect(temComandaEmAberto({'comandas': []}), isFalse);
    expect(temComandaEmAberto({
      'comandas': [
        {'pedidoId': 'a'},
      ],
    }), isTrue);
    final antes = marcaDosPedidos([
      {'id': 'p1', 'status': 'despachado'},
    ], null);
    // A mesma lista em outra ordem: a mesma marca.
    expect(
        marcaDosPedidos([
          {'id': 'p2', 'status': 'despachado'},
          {'id': 'p1', 'status': 'despachado'},
        ], null),
        marcaDosPedidos([
          {'id': 'p1', 'status': 'despachado'},
          {'id': 'p2', 'status': 'despachado'},
        ], null));
    expect(marcaDosPedidos([
      {'id': 'p1', 'status': 'entregue'},
    ], null), isNot(antes));
    // A parada do roteiro que foi entregue muda a marca.
    final saida = {
      'paradas': [
        {'id': 'p3', 'entregue': false},
      ],
    };
    expect(marcaDosPedidos([], saida), isNot(marcaDosPedidos([], {
      'paradas': [
        {'id': 'p3', 'entregue': true},
      ],
    })));
  });
}
