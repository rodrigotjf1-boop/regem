import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:regem_mister/conversa_regras.dart';
import 'package:regem_mister/escrita.dart';
import 'package:regem_mister/modelo.dart';
import 'package:regem_mister/tema.dart';

const nb = '\u00a0';

Mensagem msg(String id, String em, {String texto = 'oi', bool minha = false}) => Mensagem(id: id, minha: minha, peloWhatsapp: false, em: em, texto: texto);

PaginaDaConversa pagina(List<Mensagem> m, {bool haMais = false}) =>
    PaginaDaConversa(ligado: true, disponivel: true, haMais: haMais, respondendo: false, andamento: null, mensagens: m);

Eu eu(List<Loja> lojas, {bool podeTodas = true, String nivel = 'presidente'}) => Eu.de({
      'nivel': nivel,
      'lojas': [for (final l in lojas) l.paraGuardar()],
      'podeTodas': podeTodas,
    });

void main() {
  // Sábado, 02/01/2027, 14:05 na loja.
  setUp(() => agora = () => DateTime.utc(2027, 1, 2, 17, 5));
  tearDown(() => agora = DateTime.now);

  group('a escrita', () {
    test('dinheiro em centavos, com o espaço que não quebra', () {
      expect(reais(0), 'R\$${nb}0,00');
      expect(reais(5), 'R\$${nb}0,05');
      expect(reais(123450), 'R\$${nb}1.234,50');
      expect(reais(1123456789), 'R\$${nb}11.234.567,89');
      expect(reais(-98990), '-R\$${nb}989,90');
      expect(milhar(999), '999');
      expect(milhar(1000), '1.000');
    });

    test('o dia é o da loja, também perto da meia-noite e com o celular em outro fuso', () {
      expect(diaDe(DateTime.utc(2027, 1, 3, 2, 59)), 'hoje');
      expect(diaDe(DateTime.utc(2027, 1, 3, 3, 0)), 'amanhã');
      expect(diaDe(DateTime.utc(2027, 1, 2, 2, 59)), 'ontem');
      expect(hora(DateTime.parse('2027-01-02T21:05:00+00:00')), '18:05');
      expect(hora(DateTime.parse('2027-01-02T18:05:00-03:00')), '18:05');
      expect(diaEscrito('2027-01-21'), 'qui.,${nb}21/01');
      expect(diaEscrito('2026-12-30'), 'qua.,${nb}30/12/2026');
    });

    test('o prazo que passou é dito, e o dia de hoje ainda vale', () {
      expect(prazoEscrito('2027-01-02'), 'hoje');
      expect(prazoEscrito('2027-01-01'), 'ontem (já passou)');
      expect(prazoEscrito('2027-01-02T17:04:00Z'), 'hoje, às${nb}14:04 (já passou)');
      expect(prazoEscrito('2027-01-02T17:06:00Z'), 'hoje, às${nb}14:06');
      expect(temUltimoDia('2027-01-03'), isFalse, reason: 'amanhã não tem "no último dia com folga"');
      expect(temUltimoDia('2027-01-04'), isTrue);
      expect(temUltimoDia('2027-01-10T12:00:00Z'), isFalse);
      expect(temUltimoDia(null), isFalse);
    });

    test('a hora da leitura', () {
      expect(lidoEscrito(DateTime.utc(2027, 1, 2, 17, 5)), 'lido às${nb}14:05');
      expect(lidoEscrito(DateTime.utc(2027, 1, 2, 2, 40)), 'lido ontem, às${nb}23:40');
      expect(instanteEscrito(null), '—');
      expect(contagem(42), '0:42');
      expect(contagem(60), '1:00');
    });

    test('o celular digitado, colado e com o +55', () {
      expect(celularEscrito('21'), '21');
      expect(celularEscrito('21999'), '21 999');
      expect(celularEscrito('2199999000'), '21 9999-9000');
      expect(celularEscrito('21999990000'), '21 99999-0000');
      expect(soOsDigitos('+55 (21) 99999-0000'), '21999990000');
      expect(soOsDigitos('55 99999-0000'), '55999990000', reason: 'o 55 do Rio Grande do Sul fica');
    });

    test('a busca sem acento e o aviso sem asterisco', () {
      expect(paraBuscar(' Praça da SÉ '), 'praca da se');
      expect(semNegrito('*Feito.* A conta de *luz* foi lançada'), 'Feito. A conta de luz foi lançada');
      expect(semNegrito('2 * 3 = 6'), '2 * 3 = 6');
    });
  });

  group('o que o Regem responde', () {
    test('campo que falta fica vazio, nunca zero, e o que o app não conhece nunca vira "tudo certo"', () {
      final v = Vendas.de({'situacao': 'ok', 'frase': ''});
      expect([v.centavos, v.vendas, v.comparacao], [null, null, null]);
      expect(Vendas.de(null).situacao, SituacaoDaLeitura.erro);
      expect(Vendas.de({'situacao': 'outra'}).situacao, SituacaoDaLeitura.erro);
      expect(Turno.de({'situacao': 'outra'}).situacao, SituacaoDoTurno.erro);
      expect(AreaDaLoja.de({'area': 'x', 'situacao': 'outra'}).situacao, SituacaoDaArea.naoLi);
      expect(AreaDaLoja.de({'area': 'x', 'situacao': 'outra'}).linhaDeBaixo, 'Não quer dizer que está em dia');
      expect(PedidoComPin.de({'estado': 'outro'}).estado, EstadoDoPedido.naoDeu);
      final semNivel = CartaoParaVoce.de({'id': 'a', 'botoes': [{'id': 'b', 'titulo': 'Lançar', 'nivel': 'outro'}]});
      expect(semNivel.botoes.single.nivel, NivelDoBotao.pin, reason: 'na dúvida, pede o PIN');
    });

    test('só o endereço https vira link ou imagem', () {
      expect(Ligacao.de({'url': 'http://app.dmsregem.com/x'}), isNull);
      expect(Ligacao.de({'url': 'javascript:alert(1)'}), isNull);
      expect(Ligacao.de({'url': 'intent://x#Intent;end'}), isNull);
      expect(Ligacao.de({'url': 'https://app.dmsregem.com/x'})!.titulo, 'Abrir');
      expect(Mensagem.de({'id': 1, 'em': '2027-01-02T17:00:00Z', 'endereco': 'file:///data/x.png'}).imagem, isNull);
    });

    test('"todas as lojas" só quando o Regem deixa e há mais de uma', () {
      const a = Loja('a', 'Centro'), b = Loja('b', 'Norte');
      expect(eu([a, b]).podeJuntar, isTrue);
      expect(eu([a]).podeJuntar, isFalse);
      expect(eu([a, b], podeTodas: false).temLoja(kTodas), isFalse);
      expect(eu([a, b]).temLoja('c'), isFalse);
      expect(eu([a, b]).nomeDeTodas, 'Todas as lojas');
      expect(eu([a, b], nivel: 'gerente').nomeDeTodas, 'As 2 lojas');
    });

    test('o PIN: quantos números, e o campo que só abre com a frase à vista', () {
      final aprovacao = PedidoComPin.de({'estado': 'proposta', 'pin': {'tipo': 'aprovacao', 'frase': 'girassol azul'}});
      expect([aprovacao.minimoDoPin, aprovacao.maximoDoPin, aprovacao.podeDigitar], [6, 8, true]);
      expect(PedidoComPin.de({'estado': 'proposta', 'pin': {'tipo': 'aprovacao'}}).podeDigitar, isFalse);
      final dia = PedidoComPin.de({'estado': 'proposta', 'pin': {'tipo': 'dia_a_dia'}});
      expect([dia.minimoDoPin, dia.maximoDoPin, dia.podeDigitar], [4, 6, true]);
      expect(PedidoComPin.de({'estado': 'proposta', 'pin': {'tipo': 'criar'}}).podeDigitar, isFalse);
      expect(PedidoComPin.de({'estado': 'feito', 'pin': {'tipo': 'dia_a_dia'}}).podeDigitar, isFalse);
    });
  });

  group('a conversa', () {
    final m1 = msg('1', '2027-01-01T10:00:00.000001Z'), m2 = msg('2', '2027-01-02T10:00:00.000001Z'), m3 = msg('3', '2027-01-02T10:00:00.000002Z');

    test('a página nova troca do começo dela em diante, e o que já foi aberto para trás fica', () {
      final r = comAPaginaNova([m1, m2], true, pagina([m2, m3]));
      expect([for (final m in r.mensagens) m.id], ['1', '2', '3']);
      expect(r.haMais, isTrue);
      expect(comAPaginaNova([m2], true, pagina([m2, m3])).haMais, isFalse);
      expect(comAPaginaNova([m1], true, pagina([])).mensagens, isEmpty);
    });

    test('a página antiga entra na frente sem repetir', () {
      expect([for (final m in comAPaginaAntiga([m2, m3], pagina([m1, m2]))) m.id], ['1', '2', '3']);
    });

    test('separadas por dia', () {
      expect([for (final d in porDia([m1, m2, m3])) (d.rotulo, d.mensagens.length)], [('ontem', 1), ('hoje', 2)]);
    });

    test('negrito, itálico e endereço, sem levar o ponto final junto', () {
      final p = emPedacos('Foi *R\$ 10,00* em _ontem_ no a_b_c. Veja https://x.com/a_b_c). Fim');
      expect([for (final x in p) (x.tipo, x.v)], [
        (TipoDoPedaco.texto, 'Foi '),
        (TipoDoPedaco.forte, 'R\$ 10,00'),
        (TipoDoPedaco.texto, ' em '),
        (TipoDoPedaco.leve, 'ontem'),
        (TipoDoPedaco.texto, ' no a_b_c. Veja '),
        (TipoDoPedaco.link, 'https://x.com/a_b_c'),
        (TipoDoPedaco.texto, ').'),
        (TipoDoPedaco.texto, ' Fim'),
      ]);
      expect(emPedacos('http://x.com').single.tipo, TipoDoPedaco.texto);
    });

    test('cada envio tem a sua chave, no formato que o Regem aceita', () {
      final chaves = {for (var i = 0; i < 500; i++) novaChave()};
      expect(chaves, hasLength(500));
      expect(chaves.every(RegExp(r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$').hasMatch), isTrue);
    });
  });

  group('as cores', () {
    double contraste(Color a, Color b) {
      final (x, y) = (a.computeLuminance(), b.computeLuminance());
      return (x > y ? (x + 0.05) / (y + 0.05) : (y + 0.05) / (x + 0.05));
    }

    for (final (nome, c) in [('claro', Cores.claro), ('escuro', Cores.escuro)]) {
      test('no $nome, todo texto se lê no fundo dele (4,5 para 1) e o foco aparece (3 para 1)', () {
        final pares = <String, (Color, Color)>{
          for (final (f, fundo) in [('fundo', c.fundo), ('cartão', c.cartao), ('cartão 2', c.cartao2), ('topo', c.topo), ('campo', c.campo)]) ...{
            'tinta em $f': (c.tinta, fundo),
            'tinta 2 em $f': (c.tinta2, fundo),
            if (f.startsWith('cart')) 'ok em $f': (c.ok, fundo), // o verde só aparece dentro do cartão e do selo
            'erro em $f': (c.erro, fundo),
            'aviso em $f': (c.aviso, fundo),
            'ouro escrito em $f': (c.ouroTexto, fundo),
          },
          'ok no selo': (c.ok, c.okFundo),
          'aviso no selo': (c.aviso, c.avisoFundo),
          'erro no selo': (c.erro, c.erroFundo),
          'info no selo': (c.info, c.infoFundo),
          'ouro no selo': (c.ouroTexto, c.ouroFundo),
          'botão dourado': (c.ouroTinta, c.ouro),
          'botão desligado': (c.tinta2, c.linha),
          'a fala da pessoa': (c.euTinta, c.eu),
        };
        final fracos = [for (final p in pares.entries) if (contraste(p.value.$1, p.value.$2) < 4.5) '${p.key}: ${contraste(p.value.$1, p.value.$2).toStringAsFixed(2)}'];
        expect(fracos, isEmpty);
        expect([for (final f in [c.fundo, c.cartao, c.campo, c.topo]) contraste(c.foco, f)].every((x) => x >= 3), isTrue);
      });
    }

    test('a letra escolhida soma-se à do celular, até o dobro', () {
      expect(escalaDaLetra(TextScaler.noScaling, 'normal').scale(10), 10);
      expect(escalaDaLetra(TextScaler.noScaling, 'maior').scale(10), 13);
      expect(escalaDaLetra(const TextScaler.linear(1.3), 'grande').scale(10), closeTo(14.95, 0.01));
      expect(escalaDaLetra(const TextScaler.linear(2), 'maior').scale(10), 20);
    });
  });
}
