import 'package:flutter_test/flutter_test.dart';
import 'package:regem_atendimento/fila.dart';
import 'package:regem_atendimento/modelo.dart';
import 'package:regem_atendimento/rascunhos.dart';

// AS REGRAS DA FILA (1.3): as três abas, a busca, o filtro e a ordem — sem tela nem rede.

const _eu = 'eu';
final _agora = DateTime.utc(2026, 12, 30, 23, 0);

Caso _caso(
  String id, {
  String nome = 'Cliente',
  String situacao = 'fila',
  String? com,
  int? nivel,
  int haMin = 1,
  int? venceEmMin,
  int? alvoHaMin,
  String canal = 'whatsapp',
  String? canalDoPedido,
  String tipo = 'erro',
  String? telefone,
  Object? pedido,
  String? naPlataforma,
}) =>
    Caso({
      'id': id,
      'cliente': nome,
      'situacao': situacao,
      'responsavelId': com,
      'canal': canal,
      'pedidoCanal': canalDoPedido,
      'tipo': tipo,
      'telefone': telefone,
      'pedidoNumero': pedido,
      'pedidoNaPlataforma': naPlataforma,
      'criadoEm': _agora.subtract(Duration(minutes: haMin)).toIso8601String(),
      'prazoEm': venceEmMin == null ? null : _agora.add(Duration(minutes: venceEmMin)).toIso8601String(),
      'triagem': {'nivel': nivel ?? 4, 'alvoEm': alvoHaMin == null ? null : _agora.subtract(Duration(minutes: alvoHaMin)).toIso8601String()},
    });

List<String> _ids(Iterable<Caso> cs) => cs.map((c) => c.id).toList();

void main() {
  test('as abas: "Abertos" traz todos, também o que espera o cliente (o prazo dele segue correndo); o resolvido, em nenhuma', () {
    final meuEsperando = _caso('1', situacao: 'aguardando', com: _eu);
    final deOutro = _caso('2', situacao: 'com_alguem', com: 'b');
    final resolvido = _caso('3', situacao: 'resolvido', com: _eu);
    bool em(Caso c, AbaDaFila a) => naAba(c, a, _eu);
    expect([for (final a in AbaDaFila.values) em(meuEsperando, a)], [true, true, true]);
    expect([for (final a in AbaDaFila.values) em(deOutro, a)], [true, false, false]);
    expect([for (final a in AbaDaFila.values) em(resolvido, a)], [false, false, false]);
  });

  test('a busca: o nome sem acento, o pedido da loja ou da plataforma, e o telefone só com 4 algarismos', () {
    final c = _caso('1', nome: 'José Araújo', telefone: '5521999990001', pedido: 162);
    expect(achaNaBusca(c, '  jose ARAUJO '), isTrue);
    expect(achaNaBusca(c, '162'), isTrue);
    expect(achaNaBusca(c, '#162'), isTrue);
    expect(achaNaBusca(c, '99999-0001'), isTrue);
    expect(achaNaBusca(c, '21'), isFalse); // o DDD acharia quase todo mundo
    expect(achaNaBusca(c, ''), isTrue);
    expect(achaNaBusca(_caso('2', canal: 'ifood', naPlataforma: '4521'), 'ifood #4521'), isTrue);
    expect(achaNaBusca(c, 'maria'), isFalse);
  });

  test('o filtro: grupos se somam entre si; dentro do grupo vale qualquer um; "passou do alvo" soma com os níveis', () {
    final urgente = _caso('1', nivel: 2);
    final atrasado = _caso('2', nivel: 4, alvoHaMin: 5);
    final noPrazo = _caso('3', nivel: 4, alvoHaMin: 0, canal: 'ifood', com: 'b');
    final todos = [urgente, atrasado, noPrazo];
    List<String> com(FiltroDaFila f) => _ids(todos.where((c) => f.aceita(c, _eu, _agora)));
    expect(com(const FiltroDaFila()), ['1', '2', '3']);
    expect(com(const FiltroDaFila(niveis: {2})), ['1']);
    expect(com(const FiltroDaFila(niveis: {2}, passou: true)), ['1', '2']);
    expect(com(const FiltroDaFila(canais: {'ifood'})), ['3']);
    // O canal do filtro é o que a linha mostra: de onde veio o pedido, também quando a conversa é pelo WhatsApp.
    expect(const FiltroDaFila(canais: {'anotaai'}).aceita(_caso('4', canalDoPedido: 'anotaai'), _eu, _agora), isTrue);
    expect(const FiltroDaFila(canais: {'whatsapp'}).aceita(_caso('4', canalDoPedido: 'anotaai'), _eu, _agora), isFalse);
    expect(com(const FiltroDaFila(comQuem: {ComQuem.outra})), ['3']);
    expect(com(const FiltroDaFila(niveis: {4}, canais: {'whatsapp'})), ['2']);
  });

  test('as etiquetas do filtro: cada uma sabe tirar só a si mesma', () {
    const f = FiltroDaFila(niveis: {3, 1}, passou: true, canais: {'ifood'}, comQuem: {ComQuem.ninguem});
    expect(f.quantos, 5);
    expect(f.etiquetas.map((e) => e.texto), ['Imediato', 'Urgente', 'Passou do alvo', 'iFood', 'Sem responsável']);
    expect(f.etiquetas.first.sem, f.com(niveis: {3}));
    var g = f;
    while (g.etiquetas.isNotEmpty) {
      g = g.etiquetas.first.sem;
    }
    expect(g.vazio, isTrue);
  });

  test('a ordem: o que tem prazo vem sempre primeiro, do que vence antes ao que vence depois', () {
    final casos = [_caso('novo', haMin: 1), _caso('velho', haMin: 40), _caso('vence9', venceEmMin: 9), _caso('vence2', venceEmMin: 2)];
    expect(_ids(emOrdem(casos, OrdemDaFila.prioridade)), ['vence2', 'vence9', 'novo', 'velho']); // o resto na ordem do servidor
    expect(_ids(emOrdem(casos, OrdemDaFila.espera)), ['vence2', 'vence9', 'velho', 'novo']);
    expect(_ids(emOrdem(casos, OrdemDaFila.recentes)), ['vence2', 'vence9', 'novo', 'velho']);
  });

  test('passou do alvo só vale enquanto ninguém pegou, a partir de 1 minuto inteiro', () {
    expect(passouDoAlvo(_caso('1', alvoHaMin: 1), _agora), isTrue);
    expect(passouDoAlvo(_caso('2', alvoHaMin: 0), _agora), isFalse);
    expect(passouDoAlvo(_caso('3', alvoHaMin: 30, situacao: 'com_alguem', com: 'b'), _agora), isFalse);
    expect(passouDoAlvo(_caso('4'), _agora), isFalse); // o servidor antigo não manda o alvo
  });

  test('as iniciais do círculo', () {
    expect(iniciais('Ana Paula Souza'), 'AS');
    expect(iniciais('  bia '), 'B');
    expect(iniciais(''), '?');
  });

  test('o rascunho é de cada caso; só espaços não é rascunho; o que saiu não volta', () {
    addTearDown(Rascunhos.esquecer);
    Rascunhos.guardar('a', 'Oi, Bia');
    Rascunhos.guardar('b', '   ');
    expect(Rascunhos.de('a'), 'Oi, Bia');
    expect(Rascunhos.tem('b'), isFalse);
    Rascunhos.saiu('a', 'outra coisa');
    expect(Rascunhos.tem('a'), isTrue); // a pessoa escreveu outra coisa depois: fica
    Rascunhos.saiu('a', 'Oi, Bia');
    expect(Rascunhos.tem('a'), isFalse);
    Rascunhos.daPessoa('ana');
    Rascunhos.guardar('a', 'Oi, Bia');
    Rascunhos.daPessoa('ana'); // a sessão venceu e a mesma pessoa entrou de novo
    expect(Rascunhos.tem('a'), isTrue);
    Rascunhos.daPessoa('leo'); // outra pessoa pegou o celular
    expect(Rascunhos.tem('a'), isFalse);
  });
}
