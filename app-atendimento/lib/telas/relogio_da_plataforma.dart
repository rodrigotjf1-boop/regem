import 'package:material_ui/material_ui.dart';

import '../tema.dart';

/// O relógio da plataforma: quanto falta e o que acontece sem resposta.
class RelogioDaPlataforma extends StatelessWidget {
  final String prazo;
  final String texto;
  const RelogioDaPlataforma({super.key, required this.prazo, required this.texto});

  @override
  Widget build(BuildContext context) => Container(
        margin: const EdgeInsets.only(bottom: 10),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: kPerigo.withValues(alpha: 0.08), borderRadius: BorderRadius.circular(14), border: Border.all(color: kPerigo.withValues(alpha: 0.35))),
        child: Row(children: [
          Text(prazo, style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w800)),
          const SizedBox(width: 12),
          Expanded(child: Text(texto, style: const TextStyle(fontSize: 13.5))),
        ]),
      );
}
