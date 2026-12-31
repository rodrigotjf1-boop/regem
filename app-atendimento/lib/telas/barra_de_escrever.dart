import 'package:material_ui/material_ui.dart';

import '../tema.dart';

/// Tira do campo o texto que acabou de sair. O que a pessoa escreveu ENQUANTO ele saía fica.
void tirarDoCampo(TextEditingController campo, String enviado) {
  final agora = campo.text;
  if (agora.trim() == enviado) {
    campo.clear();
  } else if (agora.trimLeft().startsWith(enviado)) {
    porNoCampo(campo, agora.trimLeft().substring(enviado.length).trimLeft());
  }
}

void porNoCampo(TextEditingController campo, String texto) =>
    campo.value = TextEditingValue(text: texto, selection: TextSelection.collapsed(offset: texto.length));

/// A BARRA DE ESCREVER, presa embaixo da conversa em todos os canais: ⚡ (respostas prontas e a sugestão do copiloto), 📷 onde a foto
/// existe, o campo que cresce até 5 linhas e o enviar.
class BarraDeEscrever extends StatelessWidget {
  final TextEditingController texto;
  final FocusNode foco;

  /// "Responder a Ana…"
  final String dica;

  /// O que o botão de enviar diz a quem usa o leitor de tela ("Enviar pelo iFood").
  final String rotuloDoEnvio;
  final bool enviando;
  final VoidCallback aoEnviar;
  final VoidCallback aoVerProntas;
  final VoidCallback? aoMandarFoto;
  final bool fotoLigada;

  /// Até quantas letras o canal aceita (null = sem conta à vista).
  final int? maximo;

  /// Por que não saiu, ou o que conferir antes de enviar.
  final String? aviso;
  final bool avisoDeErro;
  const BarraDeEscrever({
    super.key,
    required this.texto,
    required this.foco,
    required this.dica,
    required this.rotuloDoEnvio,
    required this.enviando,
    required this.aoEnviar,
    required this.aoVerProntas,
    this.aoMandarFoto,
    this.fotoLigada = true,
    this.maximo,
    this.aviso,
    this.avisoDeErro = true,
  });

  @override
  Widget build(BuildContext context) => Material(
        color: Colors.white,
        child: Container(
          decoration: BoxDecoration(border: Border(top: BorderSide(color: kDivisa))),
          child: SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(10, 8, 10, 8),
              child: ListenableBuilder(
                listenable: texto,
                builder: (context, _) => Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  if (aviso != null)
                    Padding(
                      padding: const EdgeInsets.fromLTRB(4, 0, 4, 6),
                      child: Semantics(
                        liveRegion: true,
                        child: Text(aviso!, style: TextStyle(fontSize: 13, color: avisoDeErro ? kPerigo : kTinta2, fontWeight: avisoDeErro ? FontWeight.w600 : FontWeight.w400)),
                      ),
                    ),
                  Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                    Expanded(child: _campo()),
                    const SizedBox(width: 8),
                    _enviar(),
                  ]),
                  if (maximo != null && texto.text.isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.fromLTRB(4, 4, 4, 0),
                      child: Text(
                        '${texto.text.trim().length}/$maximo',
                        style: TextStyle(fontSize: 12, color: texto.text.trim().length > maximo! ? kPerigo : kTinta2, fontWeight: texto.text.trim().length > maximo! ? FontWeight.w700 : FontWeight.w400),
                      ),
                    ),
                ]),
              ),
            ),
          ),
        ),
      );

  Widget _campo() => TextField(
        controller: texto,
        focusNode: foco,
        minLines: 1,
        maxLines: 5,
        textCapitalization: TextCapitalization.sentences,
        decoration: InputDecoration(
          hintText: dica,
          hintMaxLines: 1,
          hintStyle: const TextStyle(color: kTinta2),
          isDense: true,
          contentPadding: const EdgeInsets.fromLTRB(4, 13, 12, 13),
          prefixIconConstraints: const BoxConstraints(minWidth: 44, minHeight: 48),
          prefixIcon: Row(mainAxisSize: MainAxisSize.min, children: [
            _botaoDoCampo(Icons.bolt_outlined, 'Respostas prontas', aoVerProntas),
            if (aoMandarFoto != null) _botaoDoCampo(Icons.photo_camera_outlined, 'Mandar foto', enviando || !fotoLigada ? null : aoMandarFoto),
          ]),
        ),
      );

  Widget _botaoDoCampo(IconData icone, String dica, VoidCallback? aoTocar) => IconButton(
        tooltip: dica,
        icon: Icon(icone, size: 22),
        color: kTinta2,
        padding: EdgeInsets.zero,
        constraints: const BoxConstraints.tightFor(width: 42, height: 48),
        style: IconButton.styleFrom(tapTargetSize: MaterialTapTargetSize.shrinkWrap),
        onPressed: aoTocar,
      );

  Widget _enviar() => IconButton.filled(
        tooltip: rotuloDoEnvio,
        onPressed: enviando || texto.text.trim().isEmpty ? null : aoEnviar,
        style: IconButton.styleFrom(
          fixedSize: const Size(50, 50),
          backgroundColor: kOuro,
          foregroundColor: kNavy,
          disabledBackgroundColor: kBase,
          disabledForegroundColor: kTinta2,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        ),
        icon: enviando ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2.4, color: kNavy)) : const Icon(Icons.send_outlined, size: 22),
      );
}
