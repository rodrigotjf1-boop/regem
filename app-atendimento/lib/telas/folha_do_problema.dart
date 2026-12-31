import 'package:material_ui/material_ui.dart';

import '../modelo.dart';
import '../pedido_do_caso.dart';
import '../tema.dart';
import 'cabecalho_do_caso.dart';
import 'folha.dart';
import 'resumo_do_robo.dart';

/// "DETALHES DO ATENDIMENTO": quem é, o que precisa, a prioridade e por quê, com quem está e o que já aconteceu. Os botões fecham a
/// folha e devolvem a ação — quem a faz é a tela do caso.
class FolhaDoProblema extends StatelessWidget {
  final Caso caso;
  final bool meu;
  final bool podeMudarNivel;
  final bool podeLigar;

  /// O caso tem a conversa do WhatsApp nesta tela (o robô fica quieto nela).
  final bool comWhatsapp;
  final DateTime agora;
  const FolhaDoProblema({
    super.key,
    required this.caso,
    required this.meu,
    required this.podeMudarNivel,
    required this.podeLigar,
    required this.comWhatsapp,
    required this.agora,
  });

  String get _situacao {
    final c = caso;
    if (!c.aberto) return 'Resolvido${c.resolvidoEm != null ? ' às ${quandoFoi(c.resolvidoEm, agora)}' : ''}${c.resolvidoPorNome != null ? ' por ${c.resolvidoPorNome}' : ''}';
    if (c.situacao == 'aguardando') return 'Aguardando o cliente${c.aguardandoDesde != null ? ' há ${tempoDesde(c.aguardandoDesde, agora)}' : ''}';
    if (c.responsavelId == null) return 'Na fila${c.posicao != null ? ', ${c.posicao}º' : ''}, esperando há ${tempoDesde(c.criadoEm, agora)}';
    return 'Em atendimento${c.pegoEm != null ? ' há ${tempoDesde(c.pegoEm, agora)}' : ''}';
  }

  @override
  Widget build(BuildContext context) {
    final c = caso;
    final mensagem = (c.mensagem ?? '').trim();
    final telefone = c.telefoneAoLadoDoNome;
    final escalado = c.escalado;
    final historico = c.historico;
    void escolher(AcaoDoCaso a) => Navigator.of(context).pop(a);
    return Folha(
      titulo: 'Detalhes do atendimento',
      subtitulo: c.rotulo,
      filho: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        ParteDaFolha(
          'Cliente',
          Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            // Dá para copiar: sem nome, é o telefone que está aqui.
            SelectableText(c.nome, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800, color: kNavy)),
            if (telefone.isNotEmpty) SelectableText(telefone, style: const TextStyle(color: kTinta2)),
            if (c.telefoneDaCentral.isNotEmpty) SelectableText('Telefone da central: ${c.telefoneDaCentral}', style: const TextStyle(color: kTinta2)),
            if (podeLigar)
              Align(alignment: Alignment.centerLeft, child: TextButton.icon(onPressed: () => escolher(AcaoDoCaso.ligar), icon: const Icon(Icons.call_outlined, size: 19), label: const Text('Ligar para o cliente'))),
          ]),
        ),
        if (c.robo != null) ResumoDoRobo(c.robo!),
        if (mensagem.isNotEmpty && !c.daPlataforma) ParteDaFolha('O que o cliente precisa', Text(mensagem, style: const TextStyle(color: kNavy, height: 1.35))),
        if (c.temPedido)
          Padding(
            padding: const EdgeInsets.only(bottom: 16),
            child: OutlinedButton.icon(
              onPressed: () => escolher(AcaoDoCaso.pedido),
              icon: const Icon(Icons.receipt_long_outlined, size: 20),
              label: Text(['Ver o pedido', ?c.referenciaDoPedido].join(' ')),
            ),
          ),
        if (c.aberto)
          ParteDaFolha(
            'Prioridade',
            Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Row(children: [
                Icon(Icons.circle, size: 11, color: corDoPonto(c.nivel)),
                const SizedBox(width: 7),
                Expanded(child: Text(nomeDoNivel[c.nivel]!, style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800, color: corDoNivel(c.nivel)))),
                if (podeMudarNivel) TextButton(onPressed: () => escolher(AcaoDoCaso.mudarNivel), child: const Text('Mudar o nível')),
              ]),
              if (c.porque != null) Text('Por que ${nomeDoNivel[c.nivel]}: ${c.porque}', style: const TextStyle(color: kTinta2)),
              if (escalado != null) Text('⏰ Gerente avisado às ${hora(escalado.em)}: ninguém pegou em ${escalado.minutos} min.', style: const TextStyle(color: kAviso)),
            ]),
          ),
        ParteDaFolha(
          'Atendimento',
          Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            LinhaDaFolha('Com quem', c.responsavelId == null ? 'Sem responsável' : (meu ? 'Você' : (c.responsavelNome ?? 'Outra pessoa'))),
            LinhaDaFolha('Canal', c.rotuloCanal),
            LinhaDaFolha('Situação', _situacao),
          ]),
        ),
        if (historico.isNotEmpty)
          ParteDaFolha(
            'O que aconteceu',
            Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              for (final h in historico)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 3),
                  child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(quandoFoi(h.em, agora), style: const TextStyle(color: kTinta2, fontSize: 13.5, fontFeatures: [FontFeature.tabularFigures()])),
                    const SizedBox(width: 10),
                    Expanded(child: Text(h.texto, style: const TextStyle(color: kNavy, fontSize: 14))),
                  ]),
                ),
            ]),
          ),
        if (comWhatsapp && c.aberto) const Text('O robô fica quieto nesta conversa enquanto o caso está aberto.', style: TextStyle(fontSize: 12.5, color: kTinta2)),
      ]),
    );
  }
}
