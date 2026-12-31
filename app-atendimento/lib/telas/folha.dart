import 'package:material_ui/material_ui.dart';

import '../tema.dart';

/// A folha que sobe de baixo (o problema, o pedido, o entregador, o filtro): o título, o fechar e o que rola por dentro. Fica acima
/// do teclado e nunca cobre a tela inteira — atrás dela dá para ver de que caso se fala.
Future<T?> abrirFolha<T>(BuildContext context, WidgetBuilder conteudo) => showModalBottomSheet<T>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: conteudo,
    );

class Folha extends StatelessWidget {
  final String titulo;
  final String? subtitulo;

  /// O conteúdo rola inteiro: com o teclado aberto num celular baixo, uma parte presa embaixo não deixaria lugar para o resto.
  final Widget filho;

  /// Começa no fim (a conversa com o entregador: o recado mais novo e o campo já aparecem).
  final bool comecaNoFim;

  /// O que fica preso embaixo, sempre à vista (os botões do filtro).
  final Widget? rodape;

  const Folha({super.key, required this.titulo, this.subtitulo, required this.filho, this.comecaNoFim = false, this.rodape});

  @override
  Widget build(BuildContext context) {
    final alto = MediaQuery.sizeOf(context).height * 0.9;
    return ConstrainedBox(
      constraints: BoxConstraints(maxHeight: alto),
      child: Padding(
        padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
        child: SafeArea(
          top: false,
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(18, 10, 6, 6),
              child: Row(children: [
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Semantics(header: true, child: Text(titulo, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: kNavy))),
                    if (subtitulo != null) Text(subtitulo!, style: const TextStyle(fontSize: 13.5, color: kTinta2)),
                  ]),
                ),
                IconButton(tooltip: 'Fechar', icon: const Icon(Icons.close), color: kTinta2, onPressed: () => Navigator.of(context).pop()),
              ]),
            ),
            Divider(height: 1, color: kDivisa),
            Flexible(
              child: SingleChildScrollView(reverse: comecaNoFim, padding: const EdgeInsets.fromLTRB(18, 14, 18, 18), child: filho),
            ),
            if (rodape != null) ...[Divider(height: 1, color: kDivisa), Padding(padding: const EdgeInsets.fromLTRB(18, 10, 18, 10), child: rodape)],
          ]),
        ),
      ),
    );
  }
}

/// Um assunto dentro da folha: o rótulo pequeno e o que ele diz.
class ParteDaFolha extends StatelessWidget {
  final String rotulo;
  final Widget filho;
  const ParteDaFolha(this.rotulo, this.filho, {super.key});

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(rotulo, style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: kTinta2)),
          const SizedBox(height: 4),
          filho,
        ]),
      );
}

/// Uma linha "rótulo — valor": o valor desce para a linha de baixo quando os dois não cabem (letra grande, celular estreito).
class LinhaDaFolha extends StatelessWidget {
  final String rotulo;
  final String valor;
  final bool forte;
  const LinhaDaFolha(this.rotulo, this.valor, {super.key, this.forte = false});

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Wrap(alignment: WrapAlignment.spaceBetween, spacing: 12, runSpacing: 2, children: [
          Text(rotulo, style: TextStyle(color: forte ? kNavy : kTinta2, fontWeight: forte ? FontWeight.w800 : FontWeight.w400)),
          Text(valor, style: TextStyle(color: kNavy, fontWeight: forte ? FontWeight.w800 : FontWeight.w600)),
        ]),
      );
}
