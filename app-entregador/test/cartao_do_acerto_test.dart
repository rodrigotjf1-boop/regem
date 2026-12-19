import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:regem_entregador/acerto.dart';
import 'package:regem_entregador/widgets/cartao_do_acerto.dart';

// AE-12 (08/12/2026) — o cartão "A acertar com a loja" com o que a rota `GET /entregador/acerto` devolve: a soma por forma com o
// troco e o total (o número da gaveta), a soma por loja, o aviso do teto no lugar da soma cortada, "nada em aberto" com o último
// acerto, e o "não li" que nunca vira "nada em aberto".

/// A resposta da rota no caso da gaveta: R$ 55 com troco para R$ 100, a dividida (R$ 30 no dinheiro com troco para R$ 50 e
/// R$ 58,50 no crédito) e uma em rota de R$ 40.
Map<String, dynamic> comComandas({List<Map<String, dynamic>> lojas = const [], bool incompleto = false}) => {
      'comandas': [
        {
          'pedidoId': 'p1',
          'numero': 512,
          'displayId': null,
          'canal': 'cardapio',
          'status': 'entregue',
          'lojaId': 'u1',
          'apresentar': 100,
          'aConferir': null,
          'partes': [
            {'grupo': 'dinheiro', 'rotulo': 'Dinheiro', 'valor': 55, 'troco': 45, 'trocoPara': 100, 'apresentar': 100},
          ],
        },
        {
          'pedidoId': 'p2',
          'numero': 513,
          'displayId': null,
          'canal': 'cardapio',
          'status': 'entregue',
          'lojaId': 'u1',
          'apresentar': 108.5,
          'aConferir': null,
          'partes': [
            {'grupo': 'dinheiro', 'rotulo': 'Dinheiro', 'valor': 30, 'troco': 20, 'trocoPara': 50, 'apresentar': 50},
            {'grupo': 'credito', 'rotulo': 'Crédito', 'valor': 58.5, 'troco': 0, 'trocoPara': null, 'apresentar': 58.5},
          ],
        },
        {
          'pedidoId': 'p3',
          'numero': 514,
          'displayId': null,
          'canal': 'cardapio',
          'status': 'despachado',
          'lojaId': null,
          'apresentar': 40,
          'aConferir': null,
          'partes': [
            {'grupo': 'dinheiro', 'rotulo': 'Dinheiro', 'valor': 40, 'troco': 0, 'trocoPara': null, 'apresentar': 40},
          ],
        },
      ],
      'soma': {
        'formas': [
          {'grupo': 'dinheiro', 'rotulo': 'Dinheiro', 'comandas': 3, 'vendas': 125, 'troco': 65, 'apresentar': 190, 'bandeiras': []},
          {'grupo': 'credito', 'rotulo': 'Crédito', 'comandas': 1, 'vendas': 58.5, 'troco': 0, 'apresentar': 58.5, 'bandeiras': []},
        ],
        'total': {'comandas': 3, 'vendas': 183.5, 'troco': 65, 'apresentar': 248.5},
      },
      'lojas': lojas,
      'ultimoAcerto': null,
      'incompleto': incompleto,
    };

Future<void> montar(WidgetTester t, Widget cartao) =>
    t.pumpWidget(MaterialApp(home: Scaffold(body: SingleChildScrollView(child: cartao))));

void main() {
  testWidgets('com comandas em aberto: cada forma com o troco, o total e o rodapé — o número da gaveta', (t) async {
    await montar(t, CartaoDoAcerto(acerto: comComandas(), falhou: false));
    expect(find.text('🧾 A acertar com a loja'), findsOneWidget);
    expect(find.textContaining('💵 Dinheiro'), findsOneWidget);
    expect(find.textContaining('3 comandas'), findsWidgets);
    expect(find.text(r'R$ 190,00'), findsOneWidget);
    expect(find.text(r'inclui R$ 65,00 do troco que a loja deu'), findsOneWidget);
    expect(find.textContaining('💳 Crédito'), findsOneWidget);
    expect(find.textContaining('1 comprovante'), findsOneWidget);
    expect(find.text(r'R$ 58,50'), findsOneWidget);
    expect(find.textContaining('Total'), findsOneWidget);
    expect(find.text(r'R$ 248,50'), findsOneWidget);
    expect(find.text(textoDoRodape), findsOneWidget);
    // Uma loja só: sem a soma por loja.
    expect(find.text('Por loja'), findsNothing);
    expect(find.text(textoDoTeto), findsNothing);

    // A lista das comandas abre no toque, com o que cada uma pede.
    expect(find.text('Ver as 3 comandas'), findsOneWidget);
    await t.tap(find.text('Ver as 3 comandas'));
    await t.pumpAndSettle();
    expect(find.text('Cardápio · #512'), findsOneWidget);
    expect(find.text(r'Apresentar R$ 100,00 em notas (a loja deu R$ 45,00 de troco)'), findsOneWidget);
    expect(find.text(r'Apresentar R$ 40,00 em notas · em rota'), findsOneWidget);
  });

  testWidgets('na empresa com mais de uma loja: a soma de cada loja, e o pedido sem loja "em qualquer loja"', (t) async {
    final lojas = [
      {'id': 'u1', 'nome': 'Loja Centro', 'comandas': 2, 'apresentar': 208.5},
      {'id': null, 'nome': null, 'comandas': 1, 'apresentar': 40},
    ];
    await montar(t, CartaoDoAcerto(acerto: comComandas(lojas: lojas), falhou: false));
    expect(find.text('Por loja'), findsOneWidget);
    expect(find.textContaining('Loja Centro'), findsOneWidget);
    expect(find.text(r'R$ 208,50'), findsOneWidget);
    expect(find.textContaining('Em qualquer loja'), findsOneWidget);
    await t.tap(find.text('Ver as 3 comandas'));
    await t.pumpAndSettle();
    expect(find.text(r'Loja Centro · Apresentar R$ 100,00 em notas (a loja deu R$ 45,00 de troco)'), findsOneWidget);
    expect(find.text(r'Em qualquer loja · Apresentar R$ 40,00 em notas · em rota'), findsOneWidget);
  });

  testWidgets('a leitura bateu no teto: o aviso no lugar da soma cortada', (t) async {
    await montar(t, CartaoDoAcerto(acerto: comComandas(incompleto: true), falhou: false));
    expect(find.text(textoDoTeto), findsOneWidget);
    expect(find.textContaining('Total'), findsNothing);
    expect(find.text(r'R$ 248,50'), findsNothing);
    expect(find.textContaining('Dinheiro'), findsNothing);
  });

  testWidgets('nada em aberto: o último acerto, com a hora', (t) async {
    final ultimo = {'em': DateTime(2026, 12, 8, 22, 4).toUtc().toIso8601String(), 'comandas': 3, 'apresentar': 248.5};
    await montar(
      t,
      CartaoDoAcerto(
        acerto: {
          'comandas': const [],
          'soma': const {
            'formas': [],
            'total': {'comandas': 0, 'vendas': 0, 'troco': 0, 'apresentar': 0},
          },
          'lojas': const [],
          'ultimoAcerto': ultimo,
          'incompleto': false,
        },
        falhou: false,
        agora: () => DateTime(2026, 12, 8, 23, 0),
      ),
    );
    expect(find.text('Nada em aberto ✓ · último acerto às 22:04.'), findsOneWidget);
    expect(find.textContaining('Total'), findsNothing);
    expect(find.text(textoDoRodape), findsNothing);
  });

  testWidgets('no celular estreito (320 px) e com a letra em dobro, nada estoura: soma por loja, lista aberta e o aviso', (t) async {
    t.view.physicalSize = const Size(320, 900);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    final lojas = [
      {'id': 'u1', 'nome': 'Loja do Centro Histórico de Juiz de Fora', 'comandas': 2, 'apresentar': 1208.5},
      {'id': null, 'nome': null, 'comandas': 1, 'apresentar': 40},
    ];
    await t.pumpWidget(MaterialApp(
      home: MediaQuery(
        data: const MediaQueryData(size: Size(320, 900), textScaler: TextScaler.linear(2)),
        child: Scaffold(
          body: SingleChildScrollView(
            child: CartaoDoAcerto(acerto: comComandas(lojas: lojas), falhou: true, lidoEm: DateTime(2026, 12, 8, 21, 30)),
          ),
        ),
      ),
    ));
    await t.tap(find.text('Ver as 3 comandas'));
    await t.pumpAndSettle();
    expect(t.takeException(), isNull);
    expect(find.text('Não consegui atualizar: mostrando o de 21:30.'), findsOneWidget);
  });

  testWidgets('não li: nunca "nada em aberto"; com uma leitura de antes, ela fica com a hora dela', (t) async {
    await montar(t, const CartaoDoAcerto(acerto: null, falhou: true));
    expect(find.text(textoNaoLi), findsOneWidget);
    expect(find.textContaining('Nada em aberto'), findsNothing);

    await montar(t, CartaoDoAcerto(acerto: comComandas(), falhou: true, lidoEm: DateTime(2026, 12, 8, 21, 30)));
    expect(find.text(r'R$ 248,50'), findsOneWidget);
    expect(find.text('Não consegui atualizar: mostrando o de 21:30.'), findsOneWidget);
  });
}
