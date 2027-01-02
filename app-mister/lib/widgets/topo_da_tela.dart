import 'package:material_ui/material_ui.dart';

import '../tema.dart';

/// A barra do alto das telas que abrem por cima: voltar e o nome da tela, que quebra a linha em vez de ser cortado.
class TopoDaTela extends StatelessWidget {
  final String titulo;
  final String? detalhe;
  const TopoDaTela(this.titulo, {super.key, this.detalhe});

  @override
  Widget build(BuildContext context) {
    final c = context.cores;
    return Material(
      color: c.topo,
      shape: Border(bottom: BorderSide(color: c.linha)),
      child: SafeArea(
        bottom: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(4, 6, 16, 6),
          child: Row(children: [
            IconButton(tooltip: 'Voltar', icon: const Icon(Icons.arrow_back), onPressed: () => Navigator.of(context).maybePop()),
            const SizedBox(width: 4),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Semantics(header: true, child: Text(titulo, style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: c.tinta))),
                if (detalhe != null && detalhe!.isNotEmpty) Text(detalhe!, style: TextStyle(fontSize: 13.5, color: c.tinta2)),
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}
