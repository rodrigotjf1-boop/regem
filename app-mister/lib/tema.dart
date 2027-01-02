import 'package:material_ui/material_ui.dart';

// AS CORES DO MISTER, as do protótipo aprovado (`mockups/regem-mister-app.html`): dourado = a ação principal, verde = só o que deu certo,
// azul-marinho = tinta e o que está escolhido. Cada uma tem o par claro e o escuro, e a situação vai sempre escrita ao lado da cor.

@immutable
class Cores extends ThemeExtension<Cores> {
  final Color fundo, cartao, cartao2, tinta, tinta2, linha, linha2, topo, eu, euTinta, campo;
  final Color ok, okFundo, aviso, avisoFundo, erro, erroFundo, info, infoFundo, ouro, ouroTinta, ouroTexto, ouroFundo, foco, esqueleto;
  const Cores({
    required this.fundo,
    required this.cartao,
    required this.cartao2,
    required this.tinta,
    required this.tinta2,
    required this.linha,
    required this.linha2,
    required this.topo,
    required this.eu,
    required this.euTinta,
    required this.campo,
    required this.ok,
    required this.okFundo,
    required this.aviso,
    required this.avisoFundo,
    required this.erro,
    required this.erroFundo,
    required this.info,
    required this.infoFundo,
    required this.ouro,
    required this.ouroTinta,
    required this.ouroTexto,
    required this.ouroFundo,
    required this.foco,
    required this.esqueleto,
  });

  static const claro = Cores(
    fundo: Color(0xFFEDF0F4),
    cartao: Color(0xFFFFFFFF),
    cartao2: Color(0xFFF6F8FA),
    tinta: Color(0xFF0F2230),
    tinta2: Color(0xFF4A5E70),
    linha: Color(0xFFD9E1E8),
    linha2: Color(0xFFC3CEDA),
    topo: Color(0xFFFFFFFF),
    eu: Color(0xFF0F2230),
    euTinta: Color(0xFFFFFFFF),
    campo: Color(0xFFF2F5F8),
    ok: Color(0xFF0E7C66),
    okFundo: Color(0xFFE3F4EE),
    aviso: Color(0xFF8A4318),
    avisoFundo: Color(0xFFFCEDE4),
    erro: Color(0xFFB93232),
    erroFundo: Color(0xFFFBE9E9),
    info: Color(0xFF2C6699),
    infoFundo: Color(0xFFE6F0F8),
    ouro: Color(0xFFE2A340),
    ouroTinta: Color(0xFF281B06),
    ouroTexto: Color(0xFF7A5209),
    ouroFundo: Color(0xFFFFF6E3),
    foco: Color(0xFF2F6FA6),
    esqueleto: Color(0xFFE1E7ED),
  );

  static const escuro = Cores(
    fundo: Color(0xFF0B1822),
    cartao: Color(0xFF13283A),
    cartao2: Color(0xFF102436),
    tinta: Color(0xFFE9EFF4),
    tinta2: Color(0xFFA8BBCB),
    linha: Color(0xFF294052),
    linha2: Color(0xFF3A5368),
    topo: Color(0xFF0F2131),
    eu: Color(0xFF2B4A63),
    euTinta: Color(0xFFF2F6F9),
    campo: Color(0xFF0D1E2C),
    ok: Color(0xFF4CCBA6),
    okFundo: Color(0xFF12352E),
    aviso: Color(0xFFF2B27E),
    avisoFundo: Color(0xFF3A2616),
    erro: Color(0xFFF29393),
    erroFundo: Color(0xFF3A1D1F),
    info: Color(0xFF8EC3EE),
    infoFundo: Color(0xFF12293B),
    ouro: Color(0xFFE2A340),
    ouroTinta: Color(0xFF281B06),
    ouroTexto: Color(0xFFF0BE6A),
    ouroFundo: Color(0xFF2E2615),
    foco: Color(0xFF7CC0F5),
    esqueleto: Color(0xFF1D3447),
  );

  @override
  Cores copyWith() => this;

  @override
  Cores lerp(Cores? outra, double t) => t < 0.5 || outra == null ? this : outra;
}

extension CoresDoTema on BuildContext {
  Cores get cores => Theme.of(this).extension<Cores>()!;
}

const kRaio = 16.0;

ThemeData temaMister(Brightness brilho) {
  final c = brilho == Brightness.dark ? Cores.escuro : Cores.claro;
  final esquema = ColorScheme.fromSeed(seedColor: const Color(0xFFE2A340), brightness: brilho).copyWith(
    primary: c.ouro,
    onPrimary: c.ouroTinta,
    surface: c.cartao,
    onSurface: c.tinta,
    onSurfaceVariant: c.tinta2,
    secondary: c.eu,
    onSecondary: c.euTinta,
    error: c.erro,
    outline: c.linha2,
    outlineVariant: c.linha,
  );
  final forma = RoundedRectangleBorder(borderRadius: BorderRadius.circular(12));
  // O contorno de quem usa o teclado ou o controle: 2 px na cor do foco, também em cima do botão dourado.
  WidgetStateProperty<BorderSide?> borda(BorderSide? normal) =>
      WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.focused) ? BorderSide(color: c.foco, width: 2) : normal);
  final base = ThemeData(useMaterial3: true, colorScheme: esquema, fontFamily: 'Roboto', extensions: [c]);
  return base.copyWith(
    scaffoldBackgroundColor: c.fundo,
    dividerTheme: DividerThemeData(color: c.linha, thickness: 1, space: 1),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: c.campo,
      hintStyle: TextStyle(color: c.tinta2),
      errorMaxLines: 4,
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide(color: c.linha2)),
      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide(color: c.linha2)),
      focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide(color: c.foco, width: 2)),
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: c.ouro,
        foregroundColor: c.ouroTinta,
        disabledBackgroundColor: c.linha,
        disabledForegroundColor: c.tinta2,
        shape: forma,
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
        textStyle: const TextStyle(fontFamily: 'Roboto', fontWeight: FontWeight.w700, fontSize: 15),
        minimumSize: const Size(48, 48),
      ).copyWith(side: borda(null)),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: c.tinta,
        disabledForegroundColor: c.tinta2,
        backgroundColor: c.cartao,
        shape: forma,
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
        textStyle: const TextStyle(fontFamily: 'Roboto', fontWeight: FontWeight.w600, fontSize: 15),
        minimumSize: const Size(48, 48),
      ).copyWith(side: borda(BorderSide(color: c.linha2))),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        foregroundColor: c.tinta,
        disabledForegroundColor: c.tinta2,
        shape: forma,
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        textStyle: const TextStyle(fontFamily: 'Roboto', fontWeight: FontWeight.w700, fontSize: 15),
        minimumSize: const Size(48, 48),
      ).copyWith(side: borda(null)),
    ),
    iconButtonTheme: IconButtonThemeData(style: IconButton.styleFrom(foregroundColor: c.tinta, minimumSize: const Size(48, 48))),
    bottomSheetTheme: BottomSheetThemeData(
      backgroundColor: c.cartao,
      surfaceTintColor: Colors.transparent,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
    ),
    switchTheme: SwitchThemeData(
      thumbColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? c.cartao : c.tinta2),
      trackColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? c.ok : c.campo),
      trackOutlineColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? c.ok : c.tinta2),
    ),
    radioTheme: RadioThemeData(fillColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? c.ouroTexto : c.tinta2)),
    progressIndicatorTheme: ProgressIndicatorThemeData(color: c.ouro),
    snackBarTheme: SnackBarThemeData(
      behavior: SnackBarBehavior.floating,
      backgroundColor: c.eu,
      contentTextStyle: TextStyle(fontFamily: 'Roboto', color: c.euTinta, fontSize: 15),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
    ),
  );
}

/// A letra escolhida em "Eu" soma-se à do celular, até o dobro: dali em diante as palavras compridas não cabem numa tela de 320 dp.
double fatorDaLetra(String letra) => switch (letra) { 'grande' => 1.15, 'maior' => 1.3, _ => 1.0 };

TextScaler escalaDaLetra(TextScaler doCelular, String letra) {
  final fator = doCelular.scale(16) / 16 * fatorDaLetra(letra);
  return TextScaler.linear(fator.clamp(0.8, 2.0));
}

/// Aviso de uma linha embaixo da tela (o que deu certo, o que não deu).
void avisar(BuildContext context, String texto) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Semantics(liveRegion: true, child: Text(texto)), duration: Duration(seconds: 4 + texto.length ~/ 25)));
}
