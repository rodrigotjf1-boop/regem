// OS TEXTOS DO APP são para quem tem loja: nenhuma palavra de sistema, e nada de preço, compra ou convite para contratar (a regra das lojas de
// aplicativo para quem já é cliente). O teste lê as frases que estão no código das telas.

import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:regem_mister/versao.dart';

/// Os textos entre aspas de um arquivo, sem os comentários. O que está dentro de `${…}` é conta, não frase.
List<String> _textos(String codigo) {
  final saida = <String>[];
  final b = StringBuffer();
  var i = 0;
  while (i < codigo.length) {
    final c = codigo[i];
    if (codigo.startsWith('//', i)) {
      final fim = codigo.indexOf('\n', i);
      i = fim < 0 ? codigo.length : fim;
    } else if (c == "'" || c == '"') {
      final crua = i > 0 && codigo[i - 1] == 'r';
      final tres = codigo.startsWith(c * 3, i);
      final aspas = tres ? c * 3 : c;
      i += aspas.length;
      b.clear();
      while (i < codigo.length && !codigo.startsWith(aspas, i)) {
        if (!crua && codigo[i] == r'\') {
          b.write(codigo[i + 1] == 'n' ? '\n' : (codigo[i + 1] == 'u' ? ' ' : codigo[i + 1]));
          i += codigo[i + 1] == 'u' ? 6 : 2;
        } else if (!crua && codigo.startsWith(r'${', i)) {
          var abertas = 1;
          final de = i + 2;
          i = de;
          while (abertas > 0) {
            if (codigo[i] == '{') abertas++;
            if (codigo[i] == '}') abertas--;
            i++;
          }
          saida.addAll(_textos(codigo.substring(de, i - 1)));
          b.write('…');
        } else {
          b.write(codigo[i++]);
        }
      }
      i += aspas.length;
      saida.add(b.toString());
    } else {
      i++;
    }
  }
  return saida;
}

/// É frase para a pessoa (e não uma rota, uma chave ou o nome de um campo): tem letra maiúscula no começo, ou espaço entre palavras.
bool _ehFrase(String t) => !t.startsWith('/') && !t.startsWith('http') && !t.startsWith('package:') && RegExp(r'^[A-ZÀ-Ú]|[a-zà-ú…] [a-zà-ú]').hasMatch(t) && !RegExp(r'^[A-Z_]+$').hasMatch(t);

final _deSistema = RegExp(
  r'\b(token|tokens|servidor(es)?|api|sess(ão|ões)|login|logout|endpoint|cache|timeout|http|json|erro \d{3}|internal|null|exception|backend|request|sincroniza\w*|autentica\w*|credencia\w*|renderiza\w*|deploy|bug|usuário|chave privada|keystore|biometria)\b',
  caseSensitive: false,
);
final _deCompra = RegExp(
  r'\b(pre(ço|ços)|assin(e|ar|atura)|contrat(e|ar|ação)|compr(e|ar)|planos?|mensalidade|(?<!vez )por mês|upgrade|promoção|grátis|desbloque\w*|fale com vendas|cobran(ça|ças)|teste gratuito)\b|R\$\s*\d',
  caseSensitive: false,
);

void main() {
  final frases = <(String, String)>[
    for (final f in Directory('lib').listSync(recursive: true).whereType<File>().where((f) => f.path.endsWith('.dart')))
      for (final t in _textos(f.readAsStringSync()))
        if (_ehFrase(t)) (f.path.replaceAll(r'\', '/'), t),
  ];

  /// O endereço, a marca do pedido e a chave do celular são do código, e a pessoa nunca os vê.
  const doCodigo = {'Bearer …'};
  List<String> com(RegExp r) => [for (final (arquivo, t) in frases) if (!doCodigo.contains(t) && r.hasMatch(t)) '$arquivo: "$t" (${r.firstMatch(t)![0]})'];

  test('o teste enxerga as frases das telas', () {
    final textos = {for (final (_, t) in frases) t};
    expect(textos, containsAll(['Entrar com o meu celular', 'Antes de começar', 'Não consegui ler as vendas agora.', 'Nada pede você agora.']));
    expect(frases.length, greaterThan(300));
    expect(_textos("a('Oi \${b ? 'sim, pode' : 'não'} fim'); // 'comentário'"), ['sim, pode', 'não', 'Oi … fim']);
  });

  test('nenhuma palavra de sistema', () => expect(com(_deSistema), isEmpty));

  test('nenhum preço, compra ou convite para contratar', () => expect(com(_deCompra), isEmpty));

  test('a versão que o app manda ao Regem é a do pacote', () {
    final doPacote = RegExp(r'^version: (\S+)', multiLine: true).firstMatch(File('pubspec.yaml').readAsStringSync())![1];
    expect(kVersao, doPacote);
  });
}
