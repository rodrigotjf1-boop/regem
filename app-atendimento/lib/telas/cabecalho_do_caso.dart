import 'package:material_ui/material_ui.dart';

import '../modelo.dart';
import '../tema.dart';

/// O que o ⋮ do caso faz.
enum AcaoDoCaso { assumir, passar, aguardar, mudarNivel, detalhes, pedido, historico, entregador, ligar }

/// O CABEÇALHO DO CASO numa linha só: voltar, quem é, o canal e com quem está; "Assumir" (ou "Retomar"), "Resolver" e o ⋮ com o
/// resto. O ⋮ só traz o que vale agora — quem monta a lista é a tela do caso.
class CabecalhoDoCaso extends StatelessWidget {
  final Caso caso;
  final bool meu;

  /// Assumir, resolver… não valem no caso da plataforma (quem o fecha é a resposta a ela) nem no resolvido.
  final bool podeAgir;
  final bool fazendo;
  final VoidCallback aoAssumir;
  final VoidCallback aoRetomar;
  final VoidCallback aoResolver;
  final List<AcaoDoCaso> acoes;
  final void Function(AcaoDoCaso) aoEscolher;
  const CabecalhoDoCaso({
    super.key,
    required this.caso,
    required this.meu,
    required this.podeAgir,
    required this.fazendo,
    required this.aoAssumir,
    required this.aoRetomar,
    required this.aoResolver,
    required this.acoes,
    required this.aoEscolher,
  });

  String _nome(AcaoDoCaso a) => switch (a) {
        AcaoDoCaso.assumir => 'Assumir o caso',
        AcaoDoCaso.passar => 'Passar o caso',
        AcaoDoCaso.aguardar => caso.situacao == 'aguardando' ? 'Parar de aguardar' : 'Aguardar o cliente',
        AcaoDoCaso.mudarNivel => 'Mudar o nível',
        AcaoDoCaso.detalhes => 'Ver detalhes do atendimento',
        AcaoDoCaso.pedido => 'Ver o pedido',
        AcaoDoCaso.historico => 'Histórico do cliente',
        AcaoDoCaso.entregador => 'Falar com o entregador',
        AcaoDoCaso.ligar => 'Ligar para o cliente',
      };

  static const _icones = {
    AcaoDoCaso.assumir: Icons.person_add_alt,
    AcaoDoCaso.passar: Icons.swap_horiz,
    AcaoDoCaso.aguardar: Icons.hourglass_empty,
    AcaoDoCaso.mudarNivel: Icons.flag_outlined,
    AcaoDoCaso.detalhes: Icons.info_outline,
    AcaoDoCaso.pedido: Icons.receipt_long_outlined,
    AcaoDoCaso.historico: Icons.history,
    AcaoDoCaso.entregador: Icons.two_wheeler,
    AcaoDoCaso.ligar: Icons.call_outlined,
  };

  /// "WhatsApp · Comigo": o canal e com quem o caso está. Aguardando o cliente, o nome vem antes: numa linha só, é o fim que some.
  String get _linha {
    final c = caso;
    if (!c.aberto) return '${c.rotuloCanal} · Resolvido';
    final quem = meu
        ? 'Comigo'
        : c.responsavelId != null
            ? (c.responsavelNome ?? 'Com outra pessoa')
            // Com o "Assumir" ao lado, não precisa dizer; no caso da plataforma e no que aguarda, ele não está lá.
            : (podeAgir && c.situacao != 'aguardando' ? null : 'Sem responsável');
    return [c.rotuloCanal, ?quem, if (c.situacao == 'aguardando') 'aguardando'].join(' · ');
  }

  @override
  Widget build(BuildContext context) {
    final aguardando = caso.situacao == 'aguardando';
    return Container(
      decoration: BoxDecoration(color: Colors.white, border: Border(bottom: BorderSide(color: kDivisa))),
      padding: const EdgeInsets.fromLTRB(0, 6, 0, 6),
      child: Row(children: [
        // Voltar e ⋮ em 40 dp de largura (e 48 de altura): em 320 dp, é o que sobra para o primeiro nome do cliente.
        SizedBox(
          width: 40,
          child: IconButton(tooltip: 'Voltar', icon: const Icon(Icons.arrow_back), color: kNavy, onPressed: () => Navigator.of(context).maybePop()),
        ),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
            Semantics(header: true, child: Text(caso.nome, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800, color: kNavy))),
            Text(_linha, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 13, color: kTinta2)),
          ]),
        ),
        const SizedBox(width: 6),
        // A largura é fixa: com a letra grande, o rótulo encolhe dentro do botão em vez de empurrar o nome para fora da tela.
        if (podeAgir && (aguardando || caso.responsavelId == null)) ...[
          SizedBox(
            width: 72,
            child: FilledButton(
              style: FilledButton.styleFrom(padding: kMargemDeBotaoApertado, minimumSize: const Size(0, 44)),
              onPressed: fazendo ? null : (aguardando ? aoRetomar : aoAssumir),
              child: RotuloQueCabe(aguardando ? 'Retomar' : 'Assumir'),
            ),
          ),
          const SizedBox(width: 6),
        ],
        if (podeAgir)
          SizedBox(
            width: 74,
            child: OutlinedButton(
              style: OutlinedButton.styleFrom(
                padding: kMargemDeBotaoApertado,
                minimumSize: const Size(0, 44),
                backgroundColor: kFundoDoVerde,
                foregroundColor: kVerde,
                side: BorderSide(color: kVerde.withValues(alpha: 0.35)),
              ),
              onPressed: fazendo ? null : aoResolver,
              child: const RotuloQueCabe('Resolver'),
            ),
          ),
        SizedBox(
          width: 40,
          child: PopupMenuButton<AcaoDoCaso>(
            tooltip: 'Mais ações',
            icon: const Icon(Icons.more_vert, color: kNavy),
            enabled: !fazendo,
            onSelected: aoEscolher,
            itemBuilder: (_) => [
              for (final a in acoes)
                PopupMenuItem(
                  value: a,
                  child: Row(children: [
                    Icon(_icones[a], size: 20, color: kTinta2),
                    const SizedBox(width: 12),
                    Flexible(child: Text(_nome(a))),
                  ]),
                ),
            ],
          ),
        ),
      ]),
    );
  }
}
