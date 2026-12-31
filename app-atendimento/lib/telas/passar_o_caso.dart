import 'package:material_ui/material_ui.dart';

import '../modelo.dart';
import '../tema.dart';
import 'folha.dart';

/// Para quem passar o caso: a equipe ativa da loja, com quem está disponível no app. Devolve o id, `'fila'` (de volta para ninguém) ou
/// nulo quando a pessoa desiste.
Future<String?> escolherParaQuem(BuildContext context, {required Caso caso, required List<Map> equipe}) {
  final opcoes = equipe.where((p) => '${p['id']}' != caso.responsavelId).toList();
  return abrirFolha<String>(
    context,
    (ctx) => Folha(
      titulo: 'Passar o caso para',
      filho: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (caso.responsavelId != null)
          ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Icons.undo, color: kTinta2), title: const Text('De volta para a fila (ninguém)'), onTap: () => Navigator.pop(ctx, 'fila')),
        for (final p in opcoes)
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text('${p['nome']}${p['eu'] == true ? ' (você)' : ''}'),
            subtitle: p['presenca'] is Map ? Text(_presenca(p['presenca'] as Map)) : null,
            onTap: () => Navigator.pop(ctx, '${p['id']}'),
          ),
        if (opcoes.isEmpty) const Text('Ninguém mais ativo nesta loja.', style: TextStyle(color: kTinta2)),
      ]),
    ),
  );
}

String _presenca(Map p) => p['estado'] == 'disponivel' ? 'disponível no app' : 'ocupado${p['motivo'] != null ? ': ${p['motivo']}' : ''}';
