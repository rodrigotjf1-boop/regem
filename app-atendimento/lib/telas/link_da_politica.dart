import 'package:material_ui/material_ui.dart';

import '../abrir.dart';
import '../tema.dart';

/// A política de privacidade DENTRO do app. A Play exige o link nos dois lugares: no campo do Play Console e dentro do
/// próprio app (política "Dados do usuário"). Abre no navegador do celular a mesma página do site, a que a ficha da Play
/// aponta. Fica no "Primeira vez neste aparelho", no "Quem vai atender?" e na aba "Eu".
const kEnderecoDaPolitica = 'https://app.dmsregem.com/privacidade';
const kRotuloDaPolitica = 'Política de privacidade';

class LinkDaPolitica extends StatelessWidget {
  const LinkDaPolitica({super.key});

  Future<void> _abrir(BuildContext context) async {
    var abriu = false;
    try {
      abriu = await Abrir.link(Uri.parse(kEnderecoDaPolitica));
    } catch (_) {
      abriu = false; // celular sem navegador: o aviso abaixo diz onde ler
    }
    if (!abriu && context.mounted) {
      avisar(context, 'Não deu para abrir o navegador. A política está em app.dmsregem.com/privacidade', erro: true);
    }
  }

  @override
  Widget build(BuildContext context) => Center(
        child: TextButton.icon(
          onPressed: () => _abrir(context),
          icon: const Icon(Icons.privacy_tip_outlined, size: 18),
          // Uma linha só: no celular estreito com a letra grande, encolhe em vez de quebrar (ERR-1778).
          label: const RotuloQueCabe(kRotuloDaPolitica),
        ),
      );
}
