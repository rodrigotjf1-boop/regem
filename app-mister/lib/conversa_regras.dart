import 'dart:math';

import 'escrita.dart';
import 'modelo.dart';

// AS CONTAS PURAS DA CONVERSA, as mesmas da tela do Regem (`frontend/src/lib/conversa-do-mister.ts`).

const kLetrasPorMensagem = 1000;

/// Perguntas prontas para quem abre a conversa vazia: leem dado, não mexem em nada.
const kPerguntasProntas = ['Como foi ontem?', 'O que vence nesta semana?', 'Quais produtos mais saíram este mês?'];

/// A página mais nova manda do instante da primeira mensagem dela em diante (o que mudou ou saiu some); as mais antigas que a pessoa abriu
/// ficam. Devolve também se ainda há mais para trás.
({List<Mensagem> mensagens, bool haMais}) comAPaginaNova(List<Mensagem> atuais, bool haviaMais, PaginaDaConversa nova) {
  if (atuais.isEmpty || nova.mensagens.isEmpty) return (mensagens: nova.mensagens, haMais: nova.haMais);
  final desde = nova.mensagens.first.em;
  final antigas = [for (final m in atuais) if (m.em.compareTo(desde) < 0) m];
  return antigas.isEmpty ? (mensagens: nova.mensagens, haMais: nova.haMais) : (mensagens: [...antigas, ...nova.mensagens], haMais: haviaMais);
}

/// A página mais antiga entra na frente; nada se repete.
List<Mensagem> comAPaginaAntiga(List<Mensagem> atuais, PaginaDaConversa antiga) {
  final ja = {for (final m in atuais) m.id};
  return [...antiga.mensagens.where((m) => !ja.contains(m.id)), ...atuais];
}

enum TipoDoPedaco { texto, forte, leve, link }

final _marca = RegExp(r'''(https://[^\s<>"']+)|\*([^*\n]+)\*|(?<![\p{L}\p{N}_])_([^_\n]+)_(?![\p{L}\p{N}_])''', unicode: true);

/// O texto com o negrito e o itálico do WhatsApp e os endereços que viram link (só https).
List<({TipoDoPedaco tipo, String v})> emPedacos(String texto) {
  final saida = <({TipoDoPedaco tipo, String v})>[];
  var fim = 0;
  for (final m in _marca.allMatches(texto)) {
    if (m.start > fim) saida.add((tipo: TipoDoPedaco.texto, v: texto.substring(fim, m.start)));
    final link = m[1];
    if (link != null) {
      // O ponto ou o parêntese do fim da frase não faz parte do endereço.
      final limpo = link.replaceFirst(RegExp(r'[).,;:!?]+$'), '');
      saida.add((tipo: TipoDoPedaco.link, v: limpo));
      if (limpo.length < link.length) saida.add((tipo: TipoDoPedaco.texto, v: link.substring(limpo.length)));
    } else {
      saida.add(m[2] != null ? (tipo: TipoDoPedaco.forte, v: m[2]!) : (tipo: TipoDoPedaco.leve, v: m[3]!));
    }
    fim = m.end;
  }
  if (fim < texto.length) saida.add((tipo: TipoDoPedaco.texto, v: texto.substring(fim)));
  return saida;
}

/// As mensagens separadas pelo dia da loja: "hoje", "ontem", "qui., 21/01".
List<({String rotulo, List<Mensagem> mensagens})> porDia(List<Mensagem> mensagens) {
  final dias = <({String rotulo, List<Mensagem> mensagens})>[];
  for (final m in mensagens) {
    final rotulo = diaDe(m.instante);
    if (dias.isNotEmpty && dias.last.rotulo == rotulo) {
      dias.last.mensagens.add(m);
    } else {
      dias.add((rotulo: rotulo, mensagens: [m]));
    }
  }
  return dias;
}

final _sorte = Random.secure();

/// A chave de uma tentativa de envio (uuid v4): mandar de novo o mesmo pedido repete a chave, e o Mister não responde duas vezes.
String novaChave() {
  final b = List.generate(16, (_) => _sorte.nextInt(256));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  final h = b.map((x) => x.toRadixString(16).padLeft(2, '0')).join();
  return '${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-${h.substring(16, 20)}-${h.substring(20)}';
}
