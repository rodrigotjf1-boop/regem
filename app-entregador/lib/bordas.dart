import 'package:flutter/widgets.dart';

/// O respiro das listas de tela. Com o alvo 35+ (a Play pede 36) o Android desenha o app atrás da barra de navegação
/// (borda a borda — LIC-152): uma lista com `padding` próprio perde o respiro automático e o fim fica atrás dos botões
/// do sistema. O fim soma `MediaQuery.paddingOf(context).bottom` (zero com a navegação por gestos curta ou dentro de um
/// Scaffold com barra de baixo, que já descontou). `fimExtra`: o espaço de um botão flutuante sobre a lista.
EdgeInsets respiroDaLista(BuildContext context, {double lado = 16, double fimExtra = 0}) =>
    EdgeInsets.fromLTRB(lado, lado, lado, lado + fimExtra + MediaQuery.paddingOf(context).bottom);
