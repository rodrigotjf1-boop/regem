import 'package:material_ui/material_ui.dart';

import '../fila.dart';
import '../tema.dart';

/// As três abas da fila, com quantos casos há em cada uma. O número é o total da aba: a busca e o filtro não o mudam.
class AbasDaFila extends StatelessWidget {
  final AbaDaFila aba;
  final void Function(AbaDaFila) aoTrocar;
  final Map<AbaDaFila, int> quantos;
  const AbasDaFila({super.key, required this.aba, required this.aoTrocar, required this.quantos});

  @override
  Widget build(BuildContext context) => Material(
        color: Colors.white,
        child: Container(
          decoration: BoxDecoration(border: Border(bottom: BorderSide(color: kDivisa))),
          child: Row(children: [for (final a in AbaDaFila.values) Expanded(child: _aba(a))]),
        ),
      );

  Widget _aba(AbaDaFila a) {
    final ligada = a == aba;
    final n = quantos[a] ?? 0;
    return Semantics(
      button: true,
      selected: ligada,
      label: '${nomeDaAba[a]}, $n ${n == 1 ? 'caso' : 'casos'}',
      excludeSemantics: true,
      onTap: () => aoTrocar(a),
      child: InkWell(
        key: ValueKey('aba-${a.name}'),
        onTap: () => aoTrocar(a),
        child: Container(
          height: 46,
          padding: const EdgeInsets.symmetric(horizontal: 6),
          decoration: BoxDecoration(border: Border(bottom: BorderSide(color: ligada ? kOuro : Colors.transparent, width: 3))),
          child: FittedBox(
            fit: BoxFit.scaleDown,
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              Text(nomeDaAba[a]!, maxLines: 1, style: TextStyle(fontSize: 14.5, fontWeight: ligada ? FontWeight.w800 : FontWeight.w600, color: ligada ? kNavy : kTinta2)),
              const SizedBox(width: 6),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                decoration: BoxDecoration(color: ligada ? kOuro.withValues(alpha: 0.28) : kBase, borderRadius: BorderRadius.circular(7)),
                child: Text('$n', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: kNavy)),
              ),
            ]),
          ),
        ),
      ),
    );
  }
}
