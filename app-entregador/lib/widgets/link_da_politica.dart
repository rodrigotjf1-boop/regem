import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

/// A política de privacidade DENTRO do app. A Play exige o link nos dois lugares: no campo do Play Console e dentro do
/// próprio app (política "Dados do usuário"). Abre no navegador do celular a mesma página do site, a que a ficha da Play
/// aponta. Fica na entrada, no fim da tela inicial e no aviso da localização.
const kEnderecoDaPolitica = 'https://app.dmsregem.com/privacidade';
const kRotuloDaPolitica = 'Política de privacidade';
const kAvisoSemNavegador = 'Não deu para abrir o navegador. A política está em app.dmsregem.com/privacidade';

/// Quem abre o link: os testes trocam por um espião (no teste não há o Android para abrir o navegador).
class AbrirPolitica {
  static Future<bool> Function(Uri link) link = (u) => launchUrl(u, mode: LaunchMode.externalApplication);
}

class LinkDaPolitica extends StatelessWidget {
  const LinkDaPolitica({super.key});

  Future<void> _abrir(BuildContext context) async {
    var abriu = false;
    try {
      abriu = await AbrirPolitica.link(Uri.parse(kEnderecoDaPolitica));
    } catch (_) {
      abriu = false; // celular sem navegador: o aviso abaixo diz onde ler
    }
    if (!abriu && context.mounted) {
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text(kAvisoSemNavegador), backgroundColor: Colors.red));
    }
  }

  @override
  Widget build(BuildContext context) => Center(
        child: TextButton.icon(
          onPressed: () => _abrir(context),
          icon: const Icon(Icons.privacy_tip_outlined, size: 18),
          // Uma linha só: no celular estreito com a letra grande, encolhe em vez de quebrar.
          label: const FittedBox(
            fit: BoxFit.scaleDown,
            child: Text(kRotuloDaPolitica, maxLines: 1, softWrap: false),
          ),
        ),
      );
}
