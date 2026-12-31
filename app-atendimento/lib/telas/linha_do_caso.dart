import 'package:material_ui/material_ui.dart';

import '../fila.dart';
import '../modelo.dart';
import '../rascunhos.dart';
import '../tema.dart';
import '../widgets/logo_da_origem.dart';

/// UM CASO NA FILA, em três linhas e sem cartão: quem é, com o telefone; de onde veio o pedido, o número e há quanto tempo espera; a
/// prioridade, o problema e com quem está. O resto (o resumo do robô, o porquê do nível) abre no caso.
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

  /// Vazio com o caso aberto = ninguém pegou. É o comum na fila: escrito em toda linha, só enchia a tela.
  ({String texto, Color cor, bool forte}) get _comQuem {
    final c = caso;
    if (!c.aberto) return (texto: c.resolvidoPorNome != null ? 'por ${c.resolvidoPorNome!.trim().split(RegExp(r'\s+')).first}' : '', cor: kTinta2, forte: false);
    if (Rascunhos.tem(c.id)) return (texto: 'Rascunho', cor: kAviso, forte: true);
    if (c.situacao == 'abertura' || c.situacao == 'responsavel') return (texto: 'Recado', cor: kTinta2, forte: false);
    if (c.situacao == 'aguardando' && !naAbaAguardando) return (texto: 'Aguardando', cor: kTinta2, forte: false);
    if (c.responsavelId == eu) return (texto: 'Comigo', cor: kNavy, forte: true);
    if (c.responsavelId != null) return (texto: c.responsavelNome ?? 'Com outra pessoa', cor: kTinta2, forte: false);
    return (texto: '', cor: kTinta2, forte: false);
  }

  @override
  Widget build(BuildContext context) => MergeSemantics(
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
                  LogoDaOrigem(caso.origem),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                      _quemE(),
                      const SizedBox(height: 3),
                      _deOndeVeio(),
                      const SizedBox(height: 4),
                      _oQueHouve(letraGrande: MediaQuery.textScalerOf(context).scale(10) > 11),
                    ]),
                  ),
                ]),
              ),
            ),
          ),
        ),
      );

  Widget _quemE() {
    final telefone = caso.telefoneAoLadoDoNome;
    return Row(crossAxisAlignment: CrossAxisAlignment.baseline, textBaseline: TextBaseline.alphabetic, children: [
      Flexible(child: Text(caso.nome, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800, color: kNavy))),
      if (telefone.isNotEmpty) ...[
        const SizedBox(width: 8),
        // Quem cede o lugar é o nome; o teto é para um número fora do comum não empurrar a linha para fora.
        ConstrainedBox(constraints: const BoxConstraints(maxWidth: 160), child: RotuloQueCabe(telefone, estilo: const TextStyle(fontSize: 13, color: kTinta2))),
      ],
    ]);
  }

  /// "Cardápio Regem · #1041" e a espera. Com a letra grande num celular estreito, a espera desce: o número nunca é cortado.
  Widget _deOndeVeio() {
    final c = caso;
    final tempo = _tempo;
    final numero = c.numeroDaOrigem;
    final corDoTempo = tempo.passou ? kPerigo : kTinta2;
    return Wrap(alignment: WrapAlignment.spaceBetween, crossAxisAlignment: WrapCrossAlignment.center, spacing: 10, runSpacing: 2, children: [
      Text.rich(
        TextSpan(text: nomeDaOrigem(c.origem), children: [
          if (numero != null) ...[const TextSpan(text: ' · '), TextSpan(text: '#$numero', style: const TextStyle(fontWeight: FontWeight.w800))],
          if (!c.temPedido) const TextSpan(text: ' · sem pedido', style: TextStyle(color: kTinta2)),
        ]),
        style: const TextStyle(fontSize: 14.5, color: kNavy),
      ),
      if (tempo.texto.isNotEmpty)
        Row(mainAxisSize: MainAxisSize.min, children: [
          Icon(c.prazoEm != null && c.aberto ? Icons.timer_outlined : Icons.schedule, size: 15, color: corDoTempo),
          const SizedBox(width: 4),
          Text(
            tempo.texto,
            semanticsLabel: tempo.fala,
            style: TextStyle(fontSize: 13.5, color: corDoTempo, fontWeight: tempo.passou ? FontWeight.w800 : FontWeight.w500, fontFeatures: const [FontFeature.tabularFigures()]),
          ),
        ]),
    ]);
  }

  /// "● Muito urgente · Problema no pedido" e, à direita, com quem está. [letraGrande]: o problema ganha a segunda linha em vez de sumir
  /// nas reticências.
  Widget _oQueHouve({required bool letraGrande}) {
    final c = caso;
    final quem = _comQuem;
    final estado = c.aberto ? nomeDoNivel[c.nivel]! : 'Resolvido';
    final cor = c.aberto ? corDoNivel(c.nivel) : kVerde;
    return LayoutBuilder(
      builder: (context, cx) => Row(children: [
        c.aberto ? Icon(Icons.circle, size: 9, color: corDoPonto(c.nivel)) : const Icon(Icons.check_circle, size: 13, color: kVerde),
        const SizedBox(width: 6),
        Expanded(
          child: Text.rich(
            TextSpan(text: estado, style: TextStyle(fontWeight: FontWeight.w600, color: cor), children: [
              TextSpan(text: ' · ${c.rotulo}', style: const TextStyle(fontWeight: FontWeight.w400, color: kTinta2)),
            ]),
            // Quem ouve a tela continua sabendo que ninguém pegou.
            semanticsLabel: '$estado, ${c.rotulo}${c.aberto && c.responsavelId == null ? ', sem responsável' : ''}',
            maxLines: letraGrande ? 2 : 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(fontSize: 13),
          ),
        ),
        if (quem.texto.isNotEmpty) ...[
          const SizedBox(width: 8),
          ConstrainedBox(
            constraints: BoxConstraints(maxWidth: cx.maxWidth * 0.42),
            child: Text(quem.texto, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 13, color: quem.cor, fontWeight: quem.forte ? FontWeight.w800 : FontWeight.w500)),
          ),
        ],
      ]),
    );
  }
}
