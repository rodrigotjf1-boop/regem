import 'package:material_ui/material_ui.dart';

import '../tema.dart';
import 'regem_mark.dart';

const _arquivos = {
  'ifood': 'assets/canais/ifood.png',
  '99food': 'assets/canais/99food.png',
  'anotaai': 'assets/canais/anotaai.png',
  'cardapio_web': 'assets/canais/cardapio-web.png',
};

const _icones = {
  'whatsapp': Icons.chat,
  'instagram': Icons.photo_camera,
  'messenger': Icons.forum,
  'totem': Icons.touch_app,
};

/// DE ONDE VEIO, na marca de quem mandou: a mesma do painel e do app do entregador. O cardápio da loja leva a marca do Regem, e o
/// que não tem marca aqui (WhatsApp, Instagram, totem) vira a cor do canal com um ícone.
///
/// É enfeite: o nome vai sempre escrito ao lado, por isso a leitura de tela pula esta peça.
class LogoDaOrigem extends StatelessWidget {
  final String? origem;
  final double tamanho;
  const LogoDaOrigem(this.origem, {super.key, this.tamanho = 44});

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
        // Os arquivos do iFood e da 99 já vêm com os cantos redondos: o recorte é um pouco maior que o deles.
        child: ClipRRect(borderRadius: BorderRadius.circular(tamanho * 0.22), child: SizedBox.square(dimension: tamanho, child: _marca())),
      );

  Widget _marca() {
    if (origem == 'cardapio') return RegemMark(tamanho: tamanho);
    final arquivo = _arquivos[origem];
    if (arquivo != null) return Image.asset(arquivo, width: tamanho, height: tamanho, fit: BoxFit.cover);
    return ColoredBox(
      color: corDoCanal(origem),
      child: Icon(_icones[origem] ?? Icons.support_agent, size: tamanho * 0.55, color: Colors.white),
    );
  }
}
