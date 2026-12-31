import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../tema.dart';
import 'link_da_politica.dart';

/// "Eu": quem está no app, como os avisos chegam, o fim do turno e a política de privacidade (que mora dentro do app — ERR-1779).
class AbaEu extends StatelessWidget {
  final Sessao eu;
  final bool ocupado;
  final String? motivo;
  final VoidCallback aoSair;
  const AbaEu({super.key, required this.eu, required this.ocupado, required this.motivo, required this.aoSair});

  @override
  Widget build(BuildContext context) => ColoredBox(
        color: kBase,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(eu.nome, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
                  const SizedBox(height: 4),
                  Text('${eu.funcao} · ${eu.loja ?? 'Todas as lojas'}', style: const TextStyle(color: kTinta2)),
                  const SizedBox(height: 4),
                  Text('Celular: ${eu.aparelho}', style: const TextStyle(color: kTinta2)),
                  const SizedBox(height: 4),
                  Text(ocupado ? 'Ocupado: ${motivo ?? ''}' : 'Disponível', style: const TextStyle(fontWeight: FontWeight.w600)),
                ]),
              ),
            ),
            const SizedBox(height: 8),
            const Card(
              child: Padding(
                padding: EdgeInsets.all(16),
                child: Text(
                  'Os avisos chegam com o app aberto ou recém-fechado. Deixe o app aberto no turno; com o celular parado há muito '
                  'tempo, a fila aparece quando você volta ao app.',
                  style: TextStyle(color: kTinta2, height: 1.4),
                ),
              ),
            ),
            const SizedBox(height: 16),
            OutlinedButton.icon(onPressed: aoSair, icon: const Icon(Icons.logout), label: const Text('Sair (fim do turno)')),
            const SizedBox(height: 8),
            const LinkDaPolitica(),
          ],
        ),
      );
}
