import 'package:material_ui/material_ui.dart';

import '../fila.dart';
import '../tema.dart';

/// O título que é menu: "Fila de atendimento" ou "Resolvidos hoje". As duas vistas da tela principal, sem mais uma linha de botões.
class TituloDaFila extends StatelessWidget {
  final bool resolvidos;
  final void Function(bool resolvidos) aoTrocar;
  const TituloDaFila({super.key, required this.resolvidos, required this.aoTrocar});

  static const fila = 'Fila de atendimento';
  static const hoje = 'Resolvidos hoje';

  @override
  Widget build(BuildContext context) => PopupMenuButton<bool>(
        tooltip: 'Trocar de lista',
        initialValue: resolvidos,
        onSelected: aoTrocar,
        itemBuilder: (_) => const [
          PopupMenuItem(value: false, child: Text(fila)),
          PopupMenuItem(value: true, child: Text(hoje)),
        ],
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 44),
          child: FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              Text(resolvidos ? hoje : fila, maxLines: 1, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: kNavy)),
              const SizedBox(width: 2),
              const Icon(Icons.expand_more, size: 22, color: kTinta2),
            ]),
          ),
        ),
      );
}

/// A CABEÇA DA FILA: o título, a ordem, uma busca e um botão de filtro; embaixo, o que está filtrando (cada etiqueta se tira com um
/// toque).
class CabecaDaFila extends StatelessWidget {
  final Widget titulo;
  final OrdemDaFila ordem;
  final void Function(OrdemDaFila) aoOrdenar;
  final TextEditingController busca;
  final FiltroDaFila filtro;
  final void Function(FiltroDaFila) aoFiltrar;
  final VoidCallback aoAbrirFiltro;
  const CabecaDaFila({
    super.key,
    required this.titulo,
    required this.ordem,
    required this.aoOrdenar,
    required this.busca,
    required this.filtro,
    required this.aoFiltrar,
    required this.aoAbrirFiltro,
  });

  static const _curta = {OrdemDaFila.prioridade: 'Prioridade', OrdemDaFila.espera: 'Espera', OrdemDaFila.recentes: 'Recentes'};

  @override
  Widget build(BuildContext context) => Material(
        color: Colors.white,
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 4, 8, 0),
            child: Row(children: [
              Expanded(child: Align(alignment: Alignment.centerLeft, child: titulo)),
              const SizedBox(width: 8),
              _ordenar(),
            ]),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 2, 14, 0),
            child: Row(children: [
              Expanded(child: _buscar()),
              const SizedBox(width: 8),
              _filtrar(),
            ]),
          ),
          if (!filtro.vazio)
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 6, 14, 0),
              child: Wrap(spacing: 6, runSpacing: 2, children: [
                for (final e in filtro.etiquetas)
                  InputChip(
                    label: Text(e.texto),
                    deleteButtonTooltipMessage: 'Tirar o filtro ${e.texto}',
                    onDeleted: () => aoFiltrar(e.sem),
                    backgroundColor: kCreme,
                    side: BorderSide(color: kOuro.withValues(alpha: 0.6)),
                    labelStyle: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: kNavy),
                  ),
              ]),
            ),
          const SizedBox(height: 6),
        ]),
      );

  Widget _ordenar() => PopupMenuButton<OrdemDaFila>(
        tooltip: 'Ordem da lista: ${nomeDaOrdem[ordem]}',
        initialValue: ordem,
        onSelected: aoOrdenar,
        itemBuilder: (_) => [for (final o in OrdemDaFila.values) PopupMenuItem(value: o, child: Text(nomeDaOrdem[o]!))],
        child: SizedBox(
          width: 112,
          height: 44,
          child: FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerRight,
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              const Icon(Icons.sort, size: 19, color: kTinta2),
              const SizedBox(width: 6),
              Text(_curta[ordem]!, maxLines: 1, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: kTinta2)),
              const SizedBox(width: 6),
            ]),
          ),
        ),
      );

  Widget _buscar() => ListenableBuilder(
        listenable: busca,
        builder: (_, _) => TextField(
          controller: busca,
          textInputAction: TextInputAction.search,
          autocorrect: false,
          decoration: InputDecoration(
            hintText: 'Buscar cliente, pedido ou telefone',
            hintMaxLines: 1,
            hintStyle: const TextStyle(fontSize: 14, letterSpacing: 0, color: kTinta2),
            prefixIcon: const Icon(Icons.search, color: kTinta2, size: 21),
            suffixIcon: busca.text.isEmpty ? null : IconButton(tooltip: 'Limpar a busca', icon: const Icon(Icons.close, size: 19), onPressed: busca.clear),
            isDense: true,
            fillColor: const Color(0xFFF7F9FB),
            prefixIconConstraints: const BoxConstraints(minWidth: 42, minHeight: 48),
            contentPadding: const EdgeInsets.fromLTRB(0, 13, 8, 13),
          ),
        ),
      );

  Widget _filtrar() {
    final n = filtro.quantos;
    return IconButton.outlined(
      tooltip: n == 0 ? 'Filtrar a fila' : 'Filtrar a fila ($n ${n == 1 ? 'ligado' : 'ligados'})',
      onPressed: aoAbrirFiltro,
      style: IconButton.styleFrom(
        fixedSize: const Size(48, 48),
        foregroundColor: kNavy,
        backgroundColor: n == 0 ? Colors.white : kCreme,
        side: BorderSide(color: n == 0 ? kNavy.withValues(alpha: 0.16) : kOuro),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      ),
      icon: Badge(isLabelVisible: n > 0, label: Text('$n'), backgroundColor: kNavy, child: const Icon(Icons.tune, size: 21)),
    );
  }
}
