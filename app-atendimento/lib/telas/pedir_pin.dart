import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

/// O PIN de quem está no app confirma a resposta à plataforma (o servidor confere: só gerente e presidente).
Future<String?> pedirPin(BuildContext context, String titulo) {
  final c = TextEditingController();
  return showDialog<String>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text(titulo),
      content: TextField(
        controller: c,
        autofocus: true,
        obscureText: true,
        keyboardType: TextInputType.number,
        inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(6)],
        decoration: const InputDecoration(labelText: 'Confirme com o seu PIN'),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Voltar')),
        FilledButton(onPressed: () => Navigator.pop(ctx, c.text), child: const Text('Confirmar')),
      ],
    ),
  );
}
