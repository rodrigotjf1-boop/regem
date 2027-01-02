import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'celular.dart';
import 'chave.dart';
import 'estado.dart';
import 'portugues.dart';
import 'telas/entrada.dart';
import 'telas/inicio.dart';
import 'tema.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(AppDoMister(estado: Estado(chave: ChaveNoCofreDoAndroid(), celular: CelularAndroid())));
}

class AppDoMister extends StatefulWidget {
  final Estado estado;
  const AppDoMister({super.key, required this.estado});

  @override
  State<AppDoMister> createState() => _AppDoMisterState();
}

class _AppDoMisterState extends State<AppDoMister> with WidgetsBindingObserver {
  late final AppLifecycleListener _vida;

  @override
  void initState() {
    super.initState();
    // Entra na fila antes do Navigator: com o app coberto, o voltar do celular não mexe nas telas que estão por baixo.
    WidgetsBinding.instance.addObserver(this);
    _vida = AppLifecycleListener(onHide: widget.estado.saiu, onShow: widget.estado.voltou);
    widget.estado.iniciar();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _vida.dispose();
    widget.estado.dispose();
    super.dispose();
  }

  @override
  Future<bool> didPopRoute() async {
    if (!widget.estado.travado) return false;
    await SystemNavigator.pop();
    return true;
  }

  @override
  Widget build(BuildContext context) => EstadoDoApp(
        estado: widget.estado,
        child: Builder(builder: (context) {
          final estado = EstadoDoApp.de(context);
          return MaterialApp(
            title: 'Mister',
            debugShowCheckedModeBanner: false,
            navigatorKey: estado.navegador,
            theme: temaMister(Brightness.light),
            darkTheme: temaMister(Brightness.dark),
            themeMode: switch (estado.cofre.tema) { 'claro' => ThemeMode.light, 'escuro' => ThemeMode.dark, _ => ThemeMode.system },
            locale: const Locale('pt', 'BR'),
            supportedLocales: const [Locale('pt', 'BR')],
            localizationsDelegates: const [MaterialEmPortugues(), CupertinoEmPortugues(), DefaultWidgetsLocalizations.delegate],
            builder: (context, telas) => _Moldura(telas!),
            home: const _Caminho(),
          );
        }),
      );
}

/// O que vale para o app inteiro: a letra escolhida, a cor dos ícones da barra do celular e a tela da digital por cima de tudo.
class _Moldura extends StatelessWidget {
  final Widget telas;
  const _Moldura(this.telas);

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final escuro = Theme.of(context).brightness == Brightness.dark;
    final media = MediaQuery.of(context);
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: (escuro ? SystemUiOverlayStyle.light : SystemUiOverlayStyle.dark).copyWith(statusBarColor: Colors.transparent, systemNavigationBarColor: Colors.transparent),
      child: MediaQuery(
        data: media.copyWith(textScaler: escalaDaLetra(media.textScaler, estado.cofre.letra)),
        child: Stack(children: [
          // Coberto, o que estava aberto não aparece, não recebe toque nem é lido em voz alta, e continua onde estava.
          Offstage(offstage: estado.travado, child: ExcludeFocus(excluding: estado.travado, child: telas)),
          if (estado.travado) const Positioned.fill(child: TelaDoBloqueio()),
        ]),
      ),
    );
  }
}

/// A tela de cada passo.
class _Caminho extends StatelessWidget {
  const _Caminho();

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    return PopScope(
      canPop: estado.passo != Passo.numero && estado.passo != Passo.codigo,
      onPopInvokedWithResult: (saiu, _) => saiu ? null : estado.voltarNaEntrada(),
      child: switch (estado.passo) {
        Passo.abrindo => const TelaAbrindo(),
        Passo.naoAbriu => const TelaNaoAbriu(),
        Passo.entrada => const TelaAbertura(),
        Passo.numero => const TelaNumero(),
        Passo.codigo => const TelaCodigo(),
        Passo.empresa => const TelaEmpresa(),
        Passo.semApp => const TelaSemApp(),
        Passo.semAcesso => const TelaSemApp(semAcesso: true),
        Passo.loja => const TelaLoja(),
        Passo.aceite => const TelaAceite(),
        Passo.digital => const TelaOferecerDigital(),
        Passo.dentro => const TelaDentro(),
      },
    );
  }
}
