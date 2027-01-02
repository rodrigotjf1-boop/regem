// COMO O APP ESCREVE dinheiro, hora e prazo — as mesmas frases da tela do Regem. O dia é sempre o da loja (Brasília, UTC−3, sem horário de
// verão), também no celular de quem está viajando.

/// O espaço que não quebra: "R$ 1.234,50" e "qui., 21/01" nunca partem entre duas linhas.
const _nb = '\u00a0';

const _semana = ['seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.', 'dom.'];

/// O relógio do app, trocável nos testes.
DateTime Function() agora = DateTime.now;

DateTime _naLoja(DateTime d) => d.toUtc().subtract(const Duration(hours: 3));
String _dois(int n) => n.toString().padLeft(2, '0');
String _dia(DateTime naLoja) => '${naLoja.year.toString().padLeft(4, '0')}-${_dois(naLoja.month)}-${_dois(naLoja.day)}';
String _diaDeHoje([int mais = 0]) => _dia(_naLoja(agora()).add(Duration(days: mais)));
bool _soODia(String v) => RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(v);

/// 123450 → "R$ 1.234,50".
String reais(int centavos) {
  final n = centavos.abs();
  return '${centavos < 0 ? '-' : ''}R\$$_nb${milhar(n ~/ 100)},${_dois(n % 100)}';
}

/// 1234 → "1.234".
String milhar(int n) => n.toString().replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => '.');

/// "21:05", na hora da loja.
String hora(DateTime d) => '${_dois(_naLoja(d).hour)}:${_dois(_naLoja(d).minute)}';

/// "hoje", "amanhã", "ontem" ou "qui., 21/01" (com o ano, quando não é o de agora).
String diaEscrito(String dia) {
  if (dia == _diaDeHoje()) return 'hoje';
  if (dia == _diaDeHoje(1)) return 'amanhã';
  if (dia == _diaDeHoje(-1)) return 'ontem';
  final d = DateTime.utc(int.parse(dia.substring(0, 4)), int.parse(dia.substring(5, 7)), int.parse(dia.substring(8, 10)));
  final ano = dia.substring(0, 4) == _diaDeHoje().substring(0, 4) ? '' : '/${d.year}';
  return '${_semana[d.weekday - 1]},$_nb${_dois(d.day)}/${_dois(d.month)}$ano';
}

String diaDe(DateTime d) => diaEscrito(_dia(_naLoja(d)));

/// "hoje, às 21:05".
String instanteEscrito(DateTime? d) => d == null ? '—' : '${diaDe(d)}, às$_nb${hora(d)}';

/// Até quando responder: um instante, ou só o dia. O prazo que já passou é dito, nunca escondido.
String prazoEscrito(String ate) {
  if (_soODia(ate)) return '${diaEscrito(ate)}${ate.compareTo(_diaDeHoje()) < 0 ? ' (já passou)' : ''}';
  final d = DateTime.tryParse(ate);
  if (d == null) return ate;
  return '${instanteEscrito(d)}${d.isAfter(agora()) ? '' : ' (já passou)'}';
}

/// "No último dia com folga" só existe com um dia marcado, e depois de amanhã (a mesma régua do Regem).
bool temUltimoDia(String? ate) => ate != null && _soODia(ate) && ate.compareTo(_diaDeHoje(1)) > 0;

/// "lido às 14:05"; de outro dia, com o dia ("lido ontem, às 23:40").
String lidoEscrito(DateTime d) => _dia(_naLoja(d)) == _diaDeHoje() ? 'lido às$_nb${hora(d)}' : 'lido ${instanteEscrito(d)}';

/// "0:42", a contagem para pedir outro código.
String contagem(int segundos) => '${segundos ~/ 60}:${_dois(segundos % 60)}';

/// "21 99999-0000", enquanto a pessoa digita o celular.
String celularEscrito(String digitos) {
  final d = digitos.length > 11 ? digitos.substring(0, 11) : digitos;
  if (d.length <= 2) return d;
  final meio = d.length > 10 ? 7 : 6;
  if (d.length <= meio) return '${d.substring(0, 2)} ${d.substring(2)}';
  return '${d.substring(0, 2)} ${d.substring(2, meio)}-${d.substring(meio)}';
}

/// Só os números, sem o +55 de quem colou o telefone inteiro.
String soOsDigitos(String texto) {
  final d = texto.replaceAll(RegExp(r'\D'), '');
  return d.length > 11 && d.startsWith('55') ? d.substring(2) : d;
}

/// Os asteriscos do negrito do WhatsApp não aparecem num aviso de uma linha.
String semNegrito(String t) => t.replaceAllMapped(RegExp(r'\*([^*\n]+)\*'), (m) => m[1]!);

/// Para achar a loja pelo nome: sem acento e sem diferença de maiúscula.
String paraBuscar(String t) {
  const de = 'áàâãäéèêëíìîïóòôõöúùûüçñ', para = 'aaaaaeeeeiiiiooooouuuucn';
  final b = StringBuffer();
  for (final l in t.toLowerCase().split('')) {
    final i = de.indexOf(l);
    b.write(i < 0 ? l : para[i]);
  }
  return b.toString().trim();
}
