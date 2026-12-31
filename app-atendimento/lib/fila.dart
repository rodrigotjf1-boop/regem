import 'package:flutter/foundation.dart' show setEquals;

import 'modelo.dart';

// A FILA DO APP (desenho limpo, 1.3 — `mockups/regem-atendimento-limpo.html`): as três abas, a busca, a ordem e o filtro. Regras
// puras (sem tela nem rede), cobertas por `test/fila_test.dart`.

/// As três abas de cima da fila.
enum AbaDaFila { abertos, comigo, aguardando }

const nomeDaAba = {AbaDaFila.abertos: 'Abertos', AbaDaFila.comigo: 'Comigo', AbaDaFila.aguardando: 'Aguardando'};

/// A ordem da lista. A primeira é a do servidor (a mesma do computador).
enum OrdemDaFila { prioridade, espera, recentes }

const nomeDaOrdem = {
  OrdemDaFila.prioridade: 'Prioridade e espera',
  OrdemDaFila.espera: 'Maior espera',
  OrdemDaFila.recentes: 'Mais recentes',
};

/// Com quem o caso está, no filtro.
enum ComQuem { ninguem, comigo, outra }

const nomeDoComQuem = {ComQuem.ninguem: 'Sem responsável', ComQuem.comigo: 'Comigo', ComQuem.outra: 'Com outra pessoa'};

/// O caso está nesta aba? "Abertos" traz todos os que não acabaram, como no computador: o que aguarda o cliente pode ter prazo correndo e não
/// some da primeira aba. As outras duas são recortes dela.
bool naAba(Caso c, AbaDaFila aba, String eu) {
  if (!c.aberto) return false;
  return switch (aba) {
    AbaDaFila.abertos => true,
    AbaDaFila.comigo => c.responsavelId == eu,
    AbaDaFila.aguardando => c.situacao == 'aguardando',
  };
}

/// A espera passou do alvo do nível (a mesma conta da tela do computador): só enquanto ninguém pegou.
bool passouDoAlvo(Caso c, DateTime agora) {
  final alvo = DateTime.tryParse('${c.triagem?['alvoEm'] ?? ''}');
  return c.situacao == 'fila' && alvo != null && agora.difference(alvo).inMinutes >= 1;
}

const _comAcento = 'áàâãäéèêëíìîïóòôõöúùûüçñ';
const _semAcento = 'aaaaaeeeeiiiiooooouuuucn';

/// Minúsculo e sem acento: "José" acha "jose".
String semAcento(String s) {
  final b = StringBuffer();
  for (final r in s.toLowerCase().runes) {
    final letra = String.fromCharCode(r);
    final i = _comAcento.indexOf(letra);
    b.write(i < 0 ? letra : _semAcento[i]);
  }
  return b.toString();
}

/// A busca da fila: o cliente, o pedido (o da loja ou o da plataforma) ou o telefone. O telefone só entra com 4 algarismos ou
/// mais — "16" acharia quase todos os números da loja.
bool achaNaBusca(Caso c, String busca) {
  final b = semAcento(busca.trim());
  if (b.isEmpty) return true;
  final texto = semAcento([c.nome, c.pedidoNumero, c.pedidoNaPlataforma, c.referenciaDoPedido].whereType<String>().join(' '));
  if (texto.contains(b)) return true;
  if (!RegExp(r'^[\d\s()+-]+$').hasMatch(b)) return false;
  final n = b.replaceAll(RegExp(r'\D'), '');
  return n.length >= 4 && (c.telefone ?? '').replaceAll(RegExp(r'\D'), '').contains(n);
}

/// O filtro da folha de baixo. Vazio num grupo = todos daquele grupo.
class FiltroDaFila {
  final Set<int> niveis;
  final bool passou;
  final Set<String> canais;
  final Set<String> tipos;
  final Set<ComQuem> comQuem;
  const FiltroDaFila({this.niveis = const {}, this.passou = false, this.canais = const {}, this.tipos = const {}, this.comQuem = const {}});

  int get quantos => niveis.length + (passou ? 1 : 0) + canais.length + tipos.length + comQuem.length;
  bool get vazio => quantos == 0;

  FiltroDaFila com({Set<int>? niveis, bool? passou, Set<String>? canais, Set<String>? tipos, Set<ComQuem>? comQuem}) => FiltroDaFila(
        niveis: niveis ?? this.niveis,
        passou: passou ?? this.passou,
        canais: canais ?? this.canais,
        tipos: tipos ?? this.tipos,
        comQuem: comQuem ?? this.comQuem,
      );

  bool aceita(Caso c, String eu, DateTime agora) {
    // "Passou do alvo" mora no grupo da prioridade e SOMA com os níveis marcados (nível 2 ou o que passou do alvo).
    if ((niveis.isNotEmpty || passou) && !niveis.contains(c.nivel) && !(passou && passouDoAlvo(c, agora))) return false;
    if (canais.isNotEmpty && !canais.contains(c.origem ?? '')) return false; // a origem é o que a linha mostra
    if (tipos.isNotEmpty && !tipos.contains(c.tipo)) return false;
    if (comQuem.isNotEmpty && !comQuem.contains(comQuemEsta(c, eu))) return false;
    return true;
  }

  /// As etiquetas embaixo da busca: o texto e o filtro sem ela.
  List<({String texto, FiltroDaFila sem})> get etiquetas => [
        for (final n in niveis.toList()..sort()) (texto: nomeDoNivel[n] ?? '', sem: com(niveis: _sem(niveis, n))),
        if (passou) (texto: 'Passou do alvo', sem: com(passou: false)),
        for (final c in canais) (texto: nomeDaOrigem(c), sem: com(canais: _sem(canais, c))),
        for (final t in tipos) (texto: rotuloDoTipo[t] ?? 'Atendimento', sem: com(tipos: _sem(tipos, t))),
        for (final q in comQuem) (texto: nomeDoComQuem[q]!, sem: com(comQuem: _sem(comQuem, q))),
      ];

  static Set<T> _sem<T>(Set<T> de, T x) => {...de}..remove(x);

  @override
  bool operator ==(Object other) =>
      other is FiltroDaFila &&
      setEquals(other.niveis, niveis) &&
      other.passou == passou &&
      setEquals(other.canais, canais) &&
      setEquals(other.tipos, tipos) &&
      setEquals(other.comQuem, comQuem);

  @override
  int get hashCode => Object.hash(Object.hashAllUnordered(niveis), passou, Object.hashAllUnordered(canais), Object.hashAllUnordered(tipos), Object.hashAllUnordered(comQuem));
}

ComQuem comQuemEsta(Caso c, String eu) => c.responsavelId == null ? ComQuem.ninguem : (c.responsavelId == eu ? ComQuem.comigo : ComQuem.outra);

/// A lista na ordem pedida. O caso com PRAZO da plataforma vem sempre primeiro, do que vence antes ao que vence depois: nenhuma
/// ordem pode escondê-lo.
List<Caso> emOrdem(List<Caso> casos, OrdemDaFila ordem) {
  final comPrazo = casos.where((c) => c.prazoEm != null).toList();
  final outros = casos.where((c) => c.prazoEm == null).toList();
  final lugar = {for (var i = 0; i < casos.length; i++) casos[i].id: i};
  int porLugar(Caso a, Caso b) => lugar[a.id]!.compareTo(lugar[b.id]!);
  comPrazo.sort((a, b) {
    final d = a.prazoEm!.compareTo(b.prazoEm!);
    return d != 0 ? d : porLugar(a, b);
  });
  if (ordem != OrdemDaFila.prioridade) {
    final sentido = ordem == OrdemDaFila.espera ? 1 : -1;
    final semData = DateTime.fromMillisecondsSinceEpoch(0);
    outros.sort((a, b) {
      final d = (a.criadoEm ?? semData).compareTo(b.criadoEm ?? semData) * sentido;
      return d != 0 ? d : porLugar(a, b);
    });
  }
  return [...comPrazo, ...outros];
}

/// Quantos casos há em cada opção do filtro, na aba e na busca de agora (o número que a pessoa vê antes de marcar).
Map<T, int> contarPor<T>(List<Caso> casos, T Function(Caso) chave) {
  final m = <T, int>{};
  for (final c in casos) {
    m.update(chave(c), (n) => n + 1, ifAbsent: () => 1);
  }
  return m;
}

/// As iniciais do círculo ("Ana Paula" → "AP").
String iniciais(String nome) {
  final p = nome.trim().split(RegExp(r'\s+')).where((s) => s.isNotEmpty).toList();
  if (p.isEmpty) return '?';
  String primeira(String s) => String.fromCharCode(s.runes.first);
  return (primeira(p.first) + (p.length > 1 ? primeira(p.last) : '')).toUpperCase();
}
