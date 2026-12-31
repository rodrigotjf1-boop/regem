import 'package:material_ui/material_ui.dart';

import '../fila.dart';
import '../modelo.dart';
import '../rascunhos.dart';
import '../tema.dart';

/// UM CASO NA FILA, em três linhas e sem cartão: quem é e há quanto tempo espera; o pedido e o problema; a prioridade e com quem
/// está. O resto (o resumo do robô, o porquê do nível) abre no caso.
class LinhaDoCaso extends StatelessWidget {
  final Caso caso;
  final String eu;
  final DateTime agora;

  /// Na aba "Aguardando" todos esperam o cliente: ali a linha diz com quem o caso está.
  final bool naAbaAguardando;
  final VoidCallback aoTocar;
  const LinhaDoCaso({super.key, required this.caso, required this.eu, required this.agora, this.naAbaAguardando = false, required this.aoTocar});

  /// O tempo da linha: o relógio do prazo, a espera ou a hora em que foi resolvido.
  ({String texto, String fala, bool passou}) get _tempo {
    final c = caso;
    if (!c.aberto) return (texto: hora(c.resolvidoEm), fala: 'Resolvido às ${hora(c.resolvidoEm)}', passou: false);
    if (c.prazoEm != null) {
      final t = tempoAte(c.prazoEm, agora);
      final apertado = c.prazoEm!.difference(agora).inSeconds < 120;
      return (texto: t, fala: t == 'venceu' ? 'O prazo venceu' : 'Vence em $t', passou: apertado);
    }
    final t = tempoDesde(c.situacao == 'aguardando' ? (c.aguardandoDesde ?? c.criadoEm) : c.criadoEm, agora);
    final passou = passouDoAlvo(c, agora);
    return (texto: t, fala: 'Esperando há $t${passou ? ', passou do alvo' : ''}', passou: passou);
  }

  ({String texto, Color cor, bool forte}) get _comQuem {
    final c = caso;
    if (!c.aberto) return (texto: c.resolvidoPorNome != null ? 'por ${c.resolvidoPorNome}' : '', cor: kTinta2, forte: false);
    if (Rascunhos.tem(c.id)) return (texto: 'Rascunho', cor: kAviso, forte: true);
    if (c.situacao == 'aguardando' && !naAbaAguardando) return (texto: 'Aguardando', cor: kTinta2, forte: false);
    if (c.responsavelId == eu) return (texto: 'Comigo', cor: kNavy, forte: true);
    if (c.responsavelId != null) return (texto: c.responsavelNome ?? 'Com outra pessoa', cor: kTinta2, forte: false);
    return (texto: 'Sem responsável', cor: kTinta2, forte: false);
  }

  @override
  Widget build(BuildContext context) {
    final c = caso;
    final tempo = _tempo;
    final quem = _comQuem;
    final circulo = corDoCirculo(c.nome);
    return MergeSemantics(
      child: Semantics(
        button: true,
        child: Material(
          color: Colors.white,
          child: InkWell(
            onTap: aoTocar,
            child: Container(
              padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
              decoration: BoxDecoration(border: Border(bottom: BorderSide(color: kDivisa))),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                ExcludeSemantics(
                  child: CircleAvatar(
                    radius: 20,
                    backgroundColor: circulo.fundo,
                    child: Text(iniciais(c.nome), textScaler: TextScaler.noScaling, style: TextStyle(color: circulo.letra, fontWeight: FontWeight.w800, fontSize: 14)),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    Row(children: [
                      Expanded(child: Text(c.nome, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800, color: kNavy))),
                      const SizedBox(width: 8),
                      if (tempo.texto.isNotEmpty) ...[
                        Icon(c.prazoEm != null && c.aberto ? Icons.timer_outlined : Icons.schedule, size: 15, color: tempo.passou ? kPerigo : kTinta2),
                        const SizedBox(width: 4),
                        Text(
                          tempo.texto,
                          semanticsLabel: tempo.fala,
                          style: TextStyle(
                            fontSize: 13.5,
                            color: tempo.passou ? kPerigo : kTinta2,
                            fontWeight: tempo.passou ? FontWeight.w800 : FontWeight.w500,
                            fontFeatures: const [FontFeature.tabularFigures()],
                          ),
                        ),
                      ],
                    ]),
                    const SizedBox(height: 3),
                    Text('${c.referenciaDoPedido ?? 'Sem pedido'} · ${c.rotulo}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 14.5, color: kTinta2)),
                    const SizedBox(height: 4),
                    // As duas pontas da linha; com a letra grande num celular estreito, a segunda desce em vez de cortar.
                    Wrap(alignment: WrapAlignment.spaceBetween, crossAxisAlignment: WrapCrossAlignment.center, spacing: 10, runSpacing: 2, children: [
                      if (c.aberto)
                        Row(mainAxisSize: MainAxisSize.min, children: [
                          Icon(Icons.circle, size: 9, color: corDoPonto(c.nivel)),
                          const SizedBox(width: 6),
                          Text(nomeDoNivel[c.nivel]!, style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: corDoNivel(c.nivel))),
                        ])
                      else
                        const Row(mainAxisSize: MainAxisSize.min, children: [
                          Icon(Icons.check_circle, size: 13, color: kVerde),
                          SizedBox(width: 5),
                          Text('Resolvido', style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: kVerde)),
                        ]),
                      if (quem.texto.isNotEmpty)
                        Text(quem.texto, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 13, color: quem.cor, fontWeight: quem.forte ? FontWeight.w800 : FontWeight.w500)),
                    ]),
                  ]),
                ),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}
