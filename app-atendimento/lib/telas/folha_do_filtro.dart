import 'package:material_ui/material_ui.dart';

import '../fila.dart';
import '../modelo.dart';
import '../tema.dart';
import 'folha.dart';

/// O FILTRO DA FILA numa folha: a prioridade, o canal, o problema e com quem está — cada opção com quantos casos ela tem na aba e na
/// busca de agora. Devolve o filtro escolhido (fechar sem aplicar não muda nada).
class FolhaDoFiltro extends StatefulWidget {
  final FiltroDaFila filtro;

  /// Os casos da aba e da busca, antes do filtro.
  final List<Caso> casos;
  final String eu;
  final DateTime agora;
  const FolhaDoFiltro({super.key, required this.filtro, required this.casos, required this.eu, required this.agora});

  @override
  State<FolhaDoFiltro> createState() => _FolhaDoFiltroState();
}

class _FolhaDoFiltroState extends State<FolhaDoFiltro> {
  late FiltroDaFila _f = widget.filtro;

  static Set<T> _alternar<T>(Set<T> de, T x) => de.contains(x) ? ({...de}..remove(x)) : {...de, x};

  Widget _opcao(String texto, int quantos, bool ligada, VoidCallback aoTocar) => FilterChip(
        label: Text('$texto · $quantos'),
        selected: ligada,
        onSelected: (_) => setState(aoTocar),
        backgroundColor: Colors.white,
        selectedColor: kOuro.withValues(alpha: 0.28),
        checkmarkColor: kNavy,
        side: BorderSide(color: ligada ? kOuro : kNavy.withValues(alpha: 0.2)),
        labelStyle: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: kNavy),
      );

  Widget _grupo(String titulo, List<Widget> opcoes) => ParteDaFolha(titulo, Wrap(spacing: 8, runSpacing: 2, children: opcoes));

  @override
  Widget build(BuildContext context) {
    final casos = widget.casos;
    final porNivel = contarPor(casos, (c) => c.nivel);
    final porCanal = contarPor(casos, (c) => c.origem ?? '');
    final porTipo = contarPor(casos, (c) => c.tipo);
    final porQuem = contarPor(casos, (c) => comQuemEsta(c, widget.eu));
    final passaram = casos.where((c) => passouDoAlvo(c, widget.agora)).length;
    // Só o que existe agora — e o que já está marcado, para poder desmarcar.
    final canais = {...porCanal.keys, ..._f.canais}.toList()..sort((a, b) => _nomeDoCanal(a).toLowerCase().compareTo(_nomeDoCanal(b).toLowerCase()));
    final tipos = {...porTipo.keys, ..._f.tipos}.toList()..sort((a, b) => _nomeDoTipo(a).compareTo(_nomeDoTipo(b)));
    final n = casos.where((c) => _f.aceita(c, widget.eu, widget.agora)).length;
    return Folha(
      titulo: 'Filtrar a fila',
      rodape: Row(children: [
        Expanded(
          child: OutlinedButton(
            style: OutlinedButton.styleFrom(padding: kMargemDeBotaoApertado),
            onPressed: _f.vazio ? null : () => setState(() => _f = const FiltroDaFila()),
            child: const RotuloQueCabe('Limpar'),
          ),
        ),
        const SizedBox(width: 10),
        Expanded(
          flex: 2,
          child: FilledButton(
            style: FilledButton.styleFrom(padding: kMargemDeBotaoApertado),
            onPressed: () => Navigator.of(context).pop(_f),
            child: RotuloQueCabe(n == 0 ? 'Aplicar (nenhum caso)' : 'Ver $n ${n == 1 ? 'caso' : 'casos'}'),
          ),
        ),
      ]),
      filho: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        _grupo('Prioridade', [
          for (final e in nomeDoNivel.entries) _opcao(e.value, porNivel[e.key] ?? 0, _f.niveis.contains(e.key), () => _f = _f.com(niveis: _alternar(_f.niveis, e.key))),
          _opcao('Passou do alvo', passaram, _f.passou, () => _f = _f.com(passou: !_f.passou)),
        ]),
        if (canais.isNotEmpty) _grupo('Canal', [for (final c in canais) _opcao(_nomeDoCanal(c), porCanal[c] ?? 0, _f.canais.contains(c), () => _f = _f.com(canais: _alternar(_f.canais, c)))]),
        if (tipos.isNotEmpty) _grupo('Problema', [for (final t in tipos) _opcao(_nomeDoTipo(t), porTipo[t] ?? 0, _f.tipos.contains(t), () => _f = _f.com(tipos: _alternar(_f.tipos, t)))]),
        _grupo('Com quem', [for (final q in ComQuem.values) _opcao(nomeDoComQuem[q]!, porQuem[q] ?? 0, _f.comQuem.contains(q), () => _f = _f.com(comQuem: _alternar(_f.comQuem, q)))]),
      ]),
    );
  }

  static String _nomeDoCanal(String c) => rotuloDoCanal[c] ?? (c.isEmpty ? 'Sem canal' : c);
  static String _nomeDoTipo(String t) => rotuloDoTipo[t] ?? 'Atendimento';
}
