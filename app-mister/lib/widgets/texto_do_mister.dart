import 'package:flutter/gestures.dart';
import 'package:material_ui/material_ui.dart';

import '../conversa_regras.dart';
import '../estado.dart';
import '../tema.dart';

/// Abre um endereço fora do app, e diz quando o celular não abriu.
Future<void> abrirEndereco(BuildContext context, Uri url) async {
  final abriu = await EstadoDoApp.agora(context).celular.abrirLink(url);
  if (!abriu && context.mounted) avisar(context, 'Não consegui abrir este endereço neste celular.');
}

/// O que o Mister escreve: o negrito e o itálico do WhatsApp, e os endereços que abrem no toque.
class TextoDoMister extends StatefulWidget {
  final String texto;
  final Color? cor;
  const TextoDoMister(this.texto, {super.key, this.cor});

  @override
  State<TextoDoMister> createState() => _TextoDoMisterState();
}

class _TextoDoMisterState extends State<TextoDoMister> {
  final _toques = <TapGestureRecognizer>[];

  void _soltar() {
    for (final t in _toques) {
      t.dispose();
    }
    _toques.clear();
  }

  @override
  void dispose() {
    _soltar();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    _soltar();
    final cor = widget.cor ?? context.cores.tinta;
    return Text.rich(
      TextSpan(children: [
        for (final p in emPedacos(widget.texto))
          switch (p.tipo) {
            TipoDoPedaco.texto => TextSpan(text: p.v),
            TipoDoPedaco.forte => TextSpan(text: p.v, style: const TextStyle(fontWeight: FontWeight.w700)),
            TipoDoPedaco.leve => TextSpan(text: p.v, style: const TextStyle(fontStyle: FontStyle.italic)),
            TipoDoPedaco.link => () {
                final toque = TapGestureRecognizer()..onTap = () => abrirEndereco(context, Uri.parse(p.v));
                _toques.add(toque);
                return TextSpan(text: p.v, style: const TextStyle(decoration: TextDecoration.underline), recognizer: toque);
              }(),
          },
      ]),
      style: TextStyle(fontSize: 15, height: 1.4, color: cor),
    );
  }
}
