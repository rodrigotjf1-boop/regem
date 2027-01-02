import 'package:material_ui/material_ui.dart';

import '../tema.dart';

/// A folha que sobe de baixo: o título, o fechar e o que rola por dentro. Fica acima do teclado e deixa ver o que está atrás.
Future<T?> abrirFolha<T>(BuildContext context, WidgetBuilder conteudo, {bool fechaSozinha = true}) => showModalBottomSheet<T>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      isDismissible: fechaSozinha,
      enableDrag: fechaSozinha,
      barrierLabel: 'Fechar',
      builder: conteudo,
    );

class Folha extends StatelessWidget {
  final String titulo;
  final String? subtitulo;

  /// O conteúdo rola inteiro: com o teclado aberto e a letra grande, uma parte presa embaixo não deixaria lugar para o resto.
  final Widget child;
  const Folha({super.key, required this.titulo, this.subtitulo, required this.child});

  @override
  Widget build(BuildContext context) {
    final c = context.cores;
    return ConstrainedBox(
      constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.92),
      child: Padding(
        padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
        child: SafeArea(
          top: false,
          child: Semantics(
            scopesRoute: true,
            namesRoute: true,
            explicitChildNodes: true,
            label: titulo,
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(18, 10, 6, 6),
                child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.only(top: 10),
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Semantics(header: true, child: Text(titulo, style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: c.tinta))),
                        if (subtitulo != null) Text(subtitulo!, style: TextStyle(fontSize: 14, color: c.tinta2)),
                      ]),
                    ),
                  ),
                  IconButton(tooltip: 'Fechar', icon: const Icon(Icons.close), onPressed: () => Navigator.of(context).pop()),
                ]),
              ),
              const Divider(),
              Flexible(child: SingleChildScrollView(padding: const EdgeInsets.fromLTRB(18, 14, 18, 18), child: child)),
            ]),
          ),
        ),
      ),
    );
  }
}

/// Um assunto dentro da folha: o nome dele e o que ele diz.
class ParteDaFolha extends StatelessWidget {
  final String titulo;
  final Widget child;
  const ParteDaFolha(this.titulo, {super.key, required this.child});

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Semantics(header: true, child: Text(titulo, style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w800))),
          const SizedBox(height: 4),
          child,
        ]),
      );
}

/// Uma pergunta antes de algo que não volta atrás. `true` só quando a pessoa confirma.
Future<bool> perguntar(BuildContext context, {required String titulo, required String texto, required String sim, String nao = 'Voltar'}) async =>
    await abrirFolha<bool>(
      context,
      (f) => Folha(
        titulo: titulo,
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(texto, style: const TextStyle(fontSize: 15)),
          const SizedBox(height: 16),
          FilledButton(onPressed: () => Navigator.of(f).pop(true), child: Text(sim, textAlign: TextAlign.center)),
          const SizedBox(height: 8),
          OutlinedButton(onPressed: () => Navigator.of(f).pop(false), child: Text(nao, textAlign: TextAlign.center)),
        ]),
      ),
    ) ??
    false;
