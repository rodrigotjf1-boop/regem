import 'package:flutter/material.dart';

import 'widgets/link_da_politica.dart';

/// O aviso em destaque ANTES do pedido de permissão de localização do Android (política de dados do usuário da Play:
/// dizer o que é coletado, para quê e quando, e só então abrir o pedido do sistema). Devolve true em "Continuar".
const tituloDoAvisoDeLocalizacao = 'Localização durante a entrega';
const textoDoAvisoDeLocalizacao =
    'O Regem Entregador usa a sua localização enquanto você tem entregas em andamento — inclusive com a tela '
    'apagada ou o app em segundo plano — para mostrar à loja e ao cliente onde a entrega está e para calcular a '
    'rota. Enquanto isso, o aviso "Entrega em andamento" fica na barra do celular. Fora das entregas, a sua '
    'localização não é enviada.';
const rodapeDoAvisoDeLocalizacao = 'Em seguida, o celular pede a permissão de localização.';

Future<bool> mostrarAvisoDeLocalizacao(BuildContext context) async {
  final ok = await showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (ctx) => AlertDialog(
      icon: const Icon(Icons.location_on_outlined, size: 36),
      title: const Text(tituloDoAvisoDeLocalizacao),
      content: const SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(textoDoAvisoDeLocalizacao),
            SizedBox(height: 12),
            Text(rodapeDoAvisoDeLocalizacao, style: TextStyle(fontWeight: FontWeight.w600)),
            SizedBox(height: 4),
            // A política inteira, para quem quer ler antes de decidir (o aviso em si continua aqui, como a Play pede).
            LinkDaPolitica(),
          ],
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('Agora não')),
        FilledButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('Continuar')),
      ],
    ),
  );
  return ok == true;
}
