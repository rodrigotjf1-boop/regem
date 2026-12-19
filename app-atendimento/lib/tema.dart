import 'package:material_ui/material_ui.dart';

// Paleta Regem (a mesma do app do entregador e da tela): dourado = ação primária, navy = tinta, base clara, verde = ok.
const kOuro = Color(0xFFE2A340);
const kNavy = Color(0xFF0F2230);
const kBase = Color(0xFFEDF0F4);
const kVerde = Color(0xFF0E7C66);
const kTinta2 = Color(0xFF48586A); // texto secundário
const kPerigo = Color(0xFFB42318);
const kAviso = Color(0xFF9A5B00);

/// A cor de cada NÍVEL da triagem (a tinta do selo do protótipo `regem-triagem-atendimento.html` — o nome vai escrito).
Color corDoNivel(int nivel) => switch (nivel) {
      1 => const Color(0xFF8C1C1C),
      2 => const Color(0xFF863708),
      3 => const Color(0xFF634800),
      4 => const Color(0xFF135733),
      _ => const Color(0xFF1C4B7C),
    };

/// A cor de cada canal no "chip" do caso (o nome vai escrito — a cor só ajuda a achar).
Color corDoCanal(String? canal) => switch (canal) {
      'whatsapp' => kVerde,
      'ifood' => const Color(0xFFC8102E),
      '99food' => const Color(0xFF8A5A00),
      // Os do computador, com o branco legível (Instagram 5,97:1; Messenger 4,82:1).
      'instagram' => const Color(0xFFB02E7A),
      'messenger' => const Color(0xFF0866FF),
      _ => kNavy,
    };

ThemeData temaRegem() {
  final scheme = ColorScheme.fromSeed(seedColor: kOuro, brightness: Brightness.light).copyWith(
    primary: kOuro,
    onPrimary: kNavy,
    surface: Colors.white,
    onSurface: kNavy,
    secondary: kNavy,
    error: kPerigo,
  );
  final base = ThemeData(useMaterial3: true, colorScheme: scheme, fontFamily: 'Roboto');
  return base.copyWith(
    scaffoldBackgroundColor: kBase,
    appBarTheme: const AppBarTheme(
      backgroundColor: kNavy,
      foregroundColor: Colors.white,
      elevation: 0,
      centerTitle: false,
      titleTextStyle: TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w800),
    ),
    cardTheme: CardThemeData(
      color: Colors.white,
      elevation: 0,
      surfaceTintColor: Colors.transparent,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16), side: BorderSide(color: kNavy.withValues(alpha: 0.08))),
      margin: const EdgeInsets.symmetric(vertical: 5),
      clipBehavior: Clip.antiAlias,
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: Colors.white,
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide(color: kNavy.withValues(alpha: 0.16))),
      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide(color: kNavy.withValues(alpha: 0.16))),
      focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: kOuro, width: 1.6)),
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: kOuro,
        foregroundColor: kNavy,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        textStyle: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
        minimumSize: const Size(0, 48),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: kNavy,
        side: BorderSide(color: kNavy.withValues(alpha: 0.2)),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        textStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 15),
        minimumSize: const Size(0, 48),
      ),
    ),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: Colors.white,
      indicatorColor: kOuro.withValues(alpha: 0.35),
      labelTextStyle: WidgetStateProperty.all(const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: kNavy)),
    ),
    snackBarTheme: SnackBarThemeData(
      behavior: SnackBarBehavior.floating,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
    ),
  );
}

/// Um selo pequeno (canal, tipo, urgente, prazo).
class Selo extends StatelessWidget {
  final String texto;
  final Color cor;
  final bool cheio;
  const Selo(this.texto, {super.key, this.cor = kNavy, this.cheio = false});

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(
          color: cheio ? cor : cor.withValues(alpha: 0.12),
          borderRadius: BorderRadius.circular(99),
        ),
        child: Text(
          texto,
          style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: cheio ? Colors.white : cor),
        ),
      );
}

/// A margem dos lados de um botão que divide a linha com outros. O Material 3 põe 24 dp de cada lado: com a letra 15 do
/// tema, num botão de 78 a 107 dp (a barra do caso numa tela de 360 dp) ou de 95 dp (a tecla do PIN), sobravam de 30 a
/// 59 dp para o rótulo, e ele quebrava ("Resolve / r", "Apaga / r") ou era cortado ("Aguarda").
const kMargemDeBotaoApertado = EdgeInsets.symmetric(horizontal: 6);

/// O rótulo de um botão que divide a linha com outros (a barra do caso, o teclado do PIN, "Voltar / Mudar o nível"):
/// sempre numa linha só e, quando não cabe (celular estreito, letra grande), a letra encolhe — nunca quebra nem corta.
/// Teste: `test/botoes_estreitos_test.dart` (320, 360 e 412 dp, letra normal e 130%).
class RotuloQueCabe extends StatelessWidget {
  final String texto;
  final TextStyle? estilo;
  const RotuloQueCabe(this.texto, {super.key, this.estilo});

  @override
  Widget build(BuildContext context) =>
      FittedBox(fit: BoxFit.scaleDown, child: Text(texto, maxLines: 1, softWrap: false, style: estilo));
}

/// Aviso de uma linha na tela (erro, informação).
void avisar(BuildContext context, String texto, {bool erro = false}) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(texto), backgroundColor: erro ? kPerigo : kNavy));
}
