import 'package:material_ui/material_ui.dart';

import '../escrita.dart';
import '../estado.dart';
import '../modelo.dart';
import '../porta.dart';
import '../tema.dart';
import '../widgets/folha.dart';
import '../widgets/pecas.dart';
import 'cartao_para_voce.dart';
import 'inicio.dart';

/// LOJAS: todas juntas, uma por uma e, embaixo, as áreas da loja em uso.
class CorpoDasLojas extends StatelessWidget {
  const CorpoDasLojas({super.key});

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final eu = estado.eu, leitura = estado.lojas;
    if (eu == null || leitura == null) return const SizedBox.shrink();
    final d = leitura.dado;
    Future<void> reler() => leitura.ler('todas');
    return RefreshIndicator(
      onRefresh: () async => Future.wait([reler(), ?estado.areas?.ler(estado.loja)]),
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 12, 14, 20),
        physics: const AlwaysScrollableScrollPhysics(),
        children: [
          if (estado.semInternet) Padding(padding: const EdgeInsets.only(bottom: 12), child: FaixaSemInternet(lido: d == null ? null : lidoEscrito(d.lidoEm))),
          if (d == null && leitura.erro != null)
            NaoLi('Não consegui ler as lojas agora.', motivo: leitura.erro, aoTentar: reler)
          else ...[
            if (d != null && leitura.erro != null && !estado.semInternet)
              Padding(padding: const EdgeInsets.only(bottom: 12), child: NaoLi('Não consegui atualizar agora.', texto: 'O que você vê foi ${lidoEscrito(d.lidoEm)}.', aoTentar: reler)),
            if (eu.podeJuntar) ...[_CartaoDeTodas(d, eu: eu), const SizedBox(height: 12)],
            // Lendo, cada loja já aparece com o nome: nunca com zero.
            for (final l in d == null ? eu.lojas : [for (final x in d.lojas) x.loja]) ...[
              _CartaoDaLoja(l, d?.lojas.where((x) => x.loja.id == l.id).firstOrNull, lido: d?.lidoEm, aoTentar: reler),
              const SizedBox(height: 12),
            ],
            if (eu.umaLojaSo && eu.nivel != 'presidente')
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: Text('Você vê esta loja. Quem libera outra é o presidente.', style: TextStyle(fontSize: 14, color: context.cores.tinta2)),
              ),
          ],
          const AreasDaLoja(),
        ],
      ),
    );
  }
}

/// O total das lojas: a soma do que foi lido de cada uma. Faltou uma, não há total.
class _CartaoDeTodas extends StatelessWidget {
  final ResumoDasLojas? d;
  final Eu eu;
  const _CartaoDeTodas(this.d, {required this.eu});

  Vendas? _total() {
    final l = d!.lojas;
    if (l.isEmpty || l.any((x) => x.vendas.vendas == null || (x.vendas.situacao != SituacaoDaLeitura.ok && x.vendas.situacao != SituacaoDaLeitura.semValores))) return null;
    final semValores = l.any((x) => x.vendas.situacao == SituacaoDaLeitura.semValores || x.vendas.centavos == null);
    return Vendas(
      situacao: semValores ? SituacaoDaLeitura.semValores : SituacaoDaLeitura.ok,
      frase: '',
      ateAsHoras: l.first.vendas.ateAsHoras,
      vendas: l.fold(0, (s, x) => s! + x.vendas.vendas!),
      centavos: semValores ? null : l.fold(0, (s, x) => s! + x.vendas.centavos!),
    );
  }

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final total = d == null ? null : _total();
    return Cartao(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        AltoDoCartao(eu.nomeDeTodas, lido: d == null ? null : lidoEscrito(d!.lidoEm)),
        const SizedBox(height: 8),
        if (d == null)
          const Lendo(linhas: 2, oQue: 'Lendo o total das lojas')
        else if (total == null)
          Text('O total aparece quando todas as lojas forem lidas.', style: TextStyle(fontSize: 14.5, color: context.cores.tinta2))
        else
          ResumoDasVendas(total, curto: true),
        const SizedBox(height: 10),
        _IrPara(kTodas, estado.loja == kTodas ? 'Ver o Início' : 'Ver ${eu.nomeDeTodas.toLowerCase()}'),
      ]),
    );
  }
}

class _IrPara extends StatelessWidget {
  final String loja, texto;
  const _IrPara(this.loja, this.texto);

  @override
  Widget build(BuildContext context) => OutlinedButton(
        onPressed: () => EstadoDoApp.agora(context)
          ..trocarLoja(loja)
          ..irPara(Espaco.inicio),
        child: Text(texto, textAlign: TextAlign.center),
      );
}

class _CartaoDaLoja extends StatelessWidget {
  final Loja loja;
  final LojaNoResumo? r;
  final DateTime? lido;
  final VoidCallback aoTentar;
  const _CartaoDaLoja(this.loja, this.r, {required this.lido, required this.aoTentar});

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final r = this.r, umaSo = estado.eu!.umaLojaSo;
    final emUso = !umaSo && estado.loja == loja.id;
    return Cartao(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        AltoDoCartao(loja.nome, lido: lido == null ? null : lidoEscrito(lido!)),
        const SizedBox(height: 8),
        if (r == null)
          Lendo(linhas: 2, oQue: 'Lendo a ${loja.nome}')
        else ...[
          ResumoDasVendas(r.vendas, curto: true, aoTentar: aoTentar),
          const SizedBox(height: 8),
          Wrap(spacing: 6, runSpacing: 6, children: [
            if (emUso) const Selo('Em uso', tom: Tom.ouro, icone: Icons.check),
            r.turnoAberto ? const Selo('Caixa aberto', tom: Tom.ok, icone: Icons.lock_open_outlined) : const Selo('Caixa fechado', icone: Icons.lock_outline),
            if ((r.pedeVoce ?? 0) > 0) Selo(r.pedeVoce == 1 ? '1 pede você' : '${r.pedeVoce} pedem você', tom: Tom.aviso, icone: Icons.priority_high),
          ]),
        ],
        if (!umaSo) ...[const SizedBox(height: 10), _IrPara(loja.id, emUso ? 'Ver o Início' : 'Ver a ${loja.nome}')],
      ]),
    );
  }
}

Tom _tomDaArea(SituacaoDaArea s) => switch (s) {
      SituacaoDaArea.pede => Tom.aviso,
      SituacaoDaArea.ok => Tom.ok,
      _ => Tom.neutro,
    };

IconData _iconeDaArea(SituacaoDaArea s) => switch (s) {
      SituacaoDaArea.pede => Icons.priority_high,
      SituacaoDaArea.ok => Icons.check,
      SituacaoDaArea.sem => Icons.remove,
      SituacaoDaArea.naoLi => Icons.error_outline,
    };

/// O quadro das áreas da loja em uso: o que pede a pessoa, o que está em dia e o que não tem dado.
class AreasDaLoja extends StatefulWidget {
  const AreasDaLoja({super.key});

  @override
  State<AreasDaLoja> createState() => _AreasDaLojaState();
}

enum _Filtro {
  todas('Todas'),
  pede('Pede você'),
  ok('Em dia'),
  sem('Sem dado');

  final String rotulo;
  const _Filtro(this.rotulo);
  bool cabe(AreaDaLoja a) => switch (this) {
        todas => true,
        pede => a.situacao == SituacaoDaArea.pede,
        ok => a.situacao == SituacaoDaArea.ok,
        sem => a.situacao == SituacaoDaArea.sem || a.situacao == SituacaoDaArea.naoLi,
      };
}

class _AreasDaLojaState extends State<AreasDaLoja> {
  _Filtro _filtro = _Filtro.todas;

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final leitura = estado.areas;
    if (leitura == null) return const SizedBox.shrink();
    final q = leitura.dado;
    final c = context.cores;
    void reler() => leitura.ler(estado.loja);
    final mostrar = q == null ? const <AreaDaLoja>[] : [for (final a in q.areas) if (_filtro.cabe(a)) a];
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const SizedBox(height: 6),
      AltoDoCartao(estado.eu!.umaLojaSo ? 'Áreas da loja' : 'Áreas · ${estado.nomeDaLoja}', lido: q == null ? null : lidoEscrito(q.lidoEm)),
      const SizedBox(height: 6),
      if (q == null)
        leitura.erro == null
            ? const Cartao(child: Lendo(linhas: 5, oQue: 'Lendo as áreas'))
            : NaoLi('Não consegui ler as áreas agora.', motivo: leitura.erro, texto: 'Isso não quer dizer que está tudo em dia.', aoTentar: reler)
      else ...[
        Text('"Em dia" quer dizer que o Regem não achou nada pendente no que leu. Não é atestado: quem diz que a loja está regular é o documento.', style: TextStyle(fontSize: 14, color: c.tinta2)),
        Wrap(spacing: 8, children: [
          for (final f in _Filtro.values) Pilula('${f.rotulo} (${q.areas.where(f.cabe).length})', escolhida: f == _filtro, aoTocar: () => setState(() => _filtro = f)),
        ]),
        if (mostrar.isEmpty)
          const Recado(icone: Icons.inbox_outlined, titulo: 'Nenhuma área nesta situação agora.')
        else
          Cartao(
            margem: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
            child: Column(children: [
              for (final a in mostrar) ...[
                if (a != mostrar.first) const Divider(),
                _LinhaDaArea(a, loja: estado.loja),
              ],
            ]),
          ),
      ],
    ]);
  }
}

class _LinhaDaArea extends StatelessWidget {
  final AreaDaLoja a;
  final String loja;
  const _LinhaDaArea(this.a, {required this.loja});

  @override
  Widget build(BuildContext context) {
    final c = context.cores;
    return Semantics(
      button: true,
      child: InkWell(
        onTap: () => abrirFolha<void>(context, (_) => _FolhaDaArea(a, loja: loja)),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 10),
          child: Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Wrap(spacing: 8, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
                  Text(a.area, style: TextStyle(fontSize: 15.5, fontWeight: FontWeight.w700, color: c.tinta)),
                  Selo(a.situacao.rotulo, tom: _tomDaArea(a.situacao), icone: _iconeDaArea(a.situacao)),
                ]),
                if (a.numero.isNotEmpty) Text(a.numero, style: TextStyle(fontSize: 14.5, color: c.tinta)),
                Text(a.linhaDeBaixo, style: TextStyle(fontSize: 13.5, color: c.tinta2)),
              ]),
            ),
            Icon(Icons.chevron_right, color: c.tinta2),
          ]),
        ),
      ),
    );
  }
}

class _FolhaDaArea extends StatefulWidget {
  final AreaDaLoja a;
  final String loja;
  const _FolhaDaArea(this.a, {required this.loja});

  @override
  State<_FolhaDaArea> createState() => _FolhaDaAreaState();
}

class _FolhaDaAreaState extends State<_FolhaDaArea> {
  late AreaDaLoja _a = widget.a;
  String? _erro;

  /// "Tentar de novo": só esta área é lida, e o quadro muda só nela.
  Future<void> _deNovo() async {
    final estado = EstadoDoApp.agora(context);
    setState(() => _erro = null);
    try {
      final q = QuadroDasAreas.de(await estado.porta.ler('/areas?loja=${Uri.encodeQueryComponent(widget.loja)}&area=${Uri.encodeQueryComponent(_a.area)}'));
      final nova = q.areas.where((x) => x.area == _a.area).firstOrNull;
      if (nova != null) estado.areas?.trocar(widget.loja, (antes) => antes.com(nova));
      if (!mounted) return;
      if (nova == null || nova.situacao == SituacaoDaArea.naoLi) return setState(() => _erro = '${_a.area} ainda não respondeu. Tente daqui a pouco.');
      setState(() => _a = nova);
    } on Recusa catch (e) {
      if (mounted) setState(() => _erro = e.frase);
    } on Object {
      if (mounted) setState(() => _erro = kNaoDeu);
    }
  }

  @override
  Widget build(BuildContext context) {
    final a = _a, c = context.cores;
    final quando = EstadoDoApp.de(context).areas?.dado?.lidoEm;
    return Folha(
      titulo: a.area,
      // "Sem dado" e "não li" já se explicam logo abaixo: repetir no alto seria dizer duas vezes.
      subtitulo: a.numero.isEmpty || a.numero == a.falta || a.situacao == SituacaoDaArea.naoLi ? null : a.numero,
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Align(alignment: Alignment.centerLeft, child: Selo(a.situacao.rotulo, tom: _tomDaArea(a.situacao), icone: _iconeDaArea(a.situacao))),
        const SizedBox(height: 12),
        if (a.situacao == SituacaoDaArea.naoLi) ...[
          const Recado(icone: Icons.error_outline, tom: Tom.aviso, titulo: 'Não consegui ler esta área agora.', texto: 'Não quer dizer que está em dia.'),
          const SizedBox(height: 10),
          BotaoQueEspera('Tentar de novo', fazendo: 'Lendo…', aoTocar: EstadoDoApp.de(context).semInternet ? null : _deNovo),
          if (_erro != null) Padding(padding: const EdgeInsets.only(top: 8), child: Recado(icone: Icons.error_outline, tom: Tom.erro, titulo: _erro!)),
          const SizedBox(height: 16),
        ],
        if (a.esperando.isNotEmpty)
          ParteDaFolha(
            'Esperando você',
            child: Column(children: [
              for (final e in a.esperando)
                LinhaTocavel(
                  icone: Icons.radio_button_unchecked,
                  titulo: e.titulo,
                  detalhe: e.ate == null ? 'Sem prazo marcado' : 'Responder até ${prazoEscrito(e.ate!)}',
                  fim: const Icon(Icons.chevron_right),
                  aoTocar: () {
                    final estado = EstadoDoApp.agora(context);
                    fecharFolha(context);
                    abrirCartaoPeloId(estado.navegador.currentContext!, e.id, e.titulo);
                  },
                ),
            ]),
          ),
        if (a.falta != null)
          ParteDaFolha(
            'O que falta',
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Text(a.falta!, style: const TextStyle(fontSize: 14.5)),
              Text(
                a.situacao == SituacaoDaArea.sem ? 'Sem isso, o Mister não olha esta área, e ela nunca aparece como "em dia".' : 'Enquanto for assim, o Mister olha só uma parte desta área.',
                style: TextStyle(fontSize: 13.5, color: c.tinta2),
              ),
              if (a.completar != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text('Para completar, no Regem: Mister › Para você › ${a.area} › "${a.completar}".', style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600))),
            ]),
          ),
        if (a.leu.isNotEmpty)
          ParteDaFolha(
            'O que o Regem leu',
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              for (final l in a.leu) Text('• $l', style: const TextStyle(fontSize: 14.5)),
              if (quando != null) Text(lidoEscrito(quando), style: TextStyle(fontSize: 13, color: c.tinta2)),
            ]),
          ),
        if (a.situacao != SituacaoDaArea.naoLi) ParteDaFolha('A próxima data', child: Text(a.proxima ?? 'Nenhuma marcada.', style: const TextStyle(fontSize: 14.5))),
        if (a.situacao == SituacaoDaArea.ok)
          Text('Quer dizer só que o Regem não achou nada pendente no que leu${quando == null ? '' : ' às\u00a0${hora(quando)}'}.', style: TextStyle(fontSize: 13.5, color: c.tinta2)),
      ]),
    );
  }
}
