import 'package:material_ui/material_ui.dart';

import '../tema.dart';

/// O que o robô anotou ao abrir o caso, em linhas curtas: o motivo, o que o cliente quer e o que ele já fez.
class ResumoDoRobo extends StatelessWidget {
  final Map<String, dynamic> robo;
  const ResumoDoRobo(this.robo, {super.key});

  static List<MapEntry<String, String>> linhas(Map<String, dynamic>? r) => [
        if (r != null)
          for (final (chave, nome) in const [('motivo', 'Motivo'), ('quer', 'Quer'), ('jaFez', 'O robô já fez')])
            if ('${r[chave] ?? ''}'.trim().isNotEmpty) MapEntry(nome, '${r[chave]}'.trim()),
      ];

  @override
  Widget build(BuildContext context) {
    final ls = linhas(robo);
    if (ls.isEmpty) return const SizedBox.shrink();
    return Container(
      margin: const EdgeInsets.only(bottom: 14),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(color: kFundoDaConversa, borderRadius: BorderRadius.circular(12)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text('O robô resumiu${robo['humor'] == 'chateado' ? ' · cliente chateado' : ''}', style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: kTinta2)),
        const SizedBox(height: 2),
        for (final l in ls)
          Padding(
            padding: const EdgeInsets.only(top: 3),
            child: Text.rich(TextSpan(children: [
              TextSpan(text: '${l.key}: ', style: const TextStyle(fontWeight: FontWeight.w700)),
              TextSpan(text: l.value),
            ])),
          ),
      ]),
    );
  }
}
