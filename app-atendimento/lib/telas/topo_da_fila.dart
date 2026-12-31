import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../fila.dart';
import '../modelo.dart';
import '../tema.dart';

/// A barra navy da tela principal: a loja, quando a fila foi lida (ou por que não foi) e "Disponível / Ocupado".
class TopoDaFila extends StatelessWidget {
  final Sessao eu;
  final DateTime? lidaEm;
  final String? erro;
  final bool ocupado;
  final String? motivo;
  final VoidCallback aoFicarDisponivel;
  final VoidCallback aoFicarOcupado;
  const TopoDaFila({
    super.key,
    required this.eu,
    required this.lidaEm,
    required this.erro,
    required this.ocupado,
    required this.motivo,
    required this.aoFicarDisponivel,
    required this.aoFicarOcupado,
  });

  @override
  Widget build(BuildContext context) => Container(
        color: kNavy,
        padding: const EdgeInsets.fromLTRB(14, 8, 14, 10),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(eu.loja ?? 'Todas as lojas', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontSize: 17, fontWeight: FontWeight.w800)),
                const SizedBox(height: 2),
                Row(children: [
                  Icon(Icons.circle, size: 9, color: erro == null ? const Color(0xFF3DDC97) : const Color(0xFFFFB020)),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      erro ?? (lidaEm == null ? 'Lendo a fila…' : 'Pela internet · lido às ${hora(lidaEm)}'),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(color: kTintaNoNavy, fontSize: 12.5),
                    ),
                  ),
                ]),
              ]),
            ),
            const SizedBox(width: 10),
            Semantics(
              label: eu.nome,
              excludeSemantics: true,
              child: CircleAvatar(
                backgroundColor: kOuro,
                child: Text(iniciais(eu.nome), textScaler: TextScaler.noScaling, style: const TextStyle(color: kNavy, fontWeight: FontWeight.w800)),
              ),
            ),
          ]),
          const SizedBox(height: 10),
          Row(children: [
            Expanded(flex: ocupado ? 2 : 1, child: _botao('Disponível', !ocupado, kVerde, aoFicarDisponivel)),
            const SizedBox(width: 8),
            // Com o motivo escrito ("Ocupado: em outro atendimento"), este botão leva a parte maior da linha.
            Expanded(flex: ocupado ? 3 : 1, child: _botao(ocupado && (motivo ?? '').isNotEmpty ? 'Ocupado: $motivo' : 'Ocupado', ocupado, kOuro, aoFicarOcupado)),
          ]),
        ]),
      );

  Widget _botao(String texto, bool ativo, Color cor, VoidCallback aoTocar) => Semantics(
        button: true,
        selected: ativo,
        child: OutlinedButton(
          onPressed: aoTocar,
          style: OutlinedButton.styleFrom(
            backgroundColor: ativo ? cor : Colors.transparent,
            foregroundColor: ativo && cor == kOuro ? kNavy : Colors.white,
            side: BorderSide(color: ativo ? cor : Colors.white38),
            minimumSize: const Size(0, 44),
            padding: kMargemDeBotaoApertado,
          ),
          child: RotuloQueCabe(texto),
        ),
      );
}
