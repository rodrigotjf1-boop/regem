import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../escrita.dart';
import '../estado.dart';
import '../modelo.dart';
import '../porta.dart';
import '../tema.dart';
import '../widgets/folha.dart';
import '../widgets/pecas.dart';
import '../widgets/texto_do_mister.dart';
import 'conversa.dart';
import 'pin.dart';

// UM CARTÃO DE "PARA VOCÊ": o que é, até quando responder, o que acontece sem resposta e os botões. Os mesmos textos da tela do Regem.

String rotaDoCartao(String id, [String acao = '']) => '/para-voce/${Uri.encodeComponent(id)}${acao.isEmpty ? '' : '/$acao'}';

/// Abre o cartão numa folha (do Início e das áreas).
Future<void> abrirCartao(BuildContext context, CartaoParaVoce c) => abrirFolha<void>(context, (f) => Folha(titulo: c.titulo, child: CorpoDoCartao(c, aoTerminar: () => fecharFolha(f))));

/// Fecha a folha [f], se ela ainda for a de cima.
void fecharFolha(BuildContext f) {
  if (f.mounted && (ModalRoute.of(f)?.isCurrent ?? false)) Navigator.of(f).pop();
}

/// Abre um cartão de que só se sabe o número (a área diz "esperando você").
Future<void> abrirCartaoPeloId(BuildContext context, String id, String titulo) =>
    abrirFolha<void>(context, (f) => Folha(titulo: titulo, child: LeituraNaFolha(
      pedir: (porta) => porta.ler(rotaDoCartao(id)),
      montar: (j) => DetalheDoCartao.de(j).cartao,
      desenhar: (c) => CorpoDoCartao(c, aoTerminar: () => fecharFolha(f)),
    )));

/// Uma leitura que só serve à folha aberta: lendo, não consegui (com "Tentar de novo") e o que veio.
class LeituraNaFolha<T extends Object> extends StatefulWidget {
  final Future<Json> Function(Porta porta) pedir;
  final T Function(Json) montar;
  final Widget Function(T) desenhar;
  const LeituraNaFolha({super.key, required this.pedir, required this.montar, required this.desenhar});

  @override
  State<LeituraNaFolha<T>> createState() => _LeituraNaFolhaState<T>();
}

class _LeituraNaFolhaState<T extends Object> extends State<LeituraNaFolha<T>> {
  T? _dado;
  Recusa? _erro;

  @override
  void initState() {
    super.initState();
    _ler();
  }

  Future<void> _ler() async {
    final porta = EstadoDoApp.agora(context).porta;
    try {
      final d = widget.montar(await widget.pedir(porta));
      if (mounted) setState(() => _dado = d);
    } on Recusa catch (e) {
      if (mounted) setState(() => _erro = e);
    } on Object {
      if (mounted) setState(() => _erro = const Recusa(502, kNaoDeu));
    }
  }

  @override
  Widget build(BuildContext context) {
    final d = _dado;
    if (d != null) return widget.desenhar(d);
    if (_erro == null) return const Lendo();
    return NaoLi('Não consegui ler agora.', motivo: _erro, aoTentar: () {
      setState(() => _erro = null);
      _ler();
    });
  }
}

/// O cartão da lista de "Para você".
class CartaoNaLista extends StatelessWidget {
  final CartaoParaVoce c;
  const CartaoNaLista(this.c, {super.key});

  @override
  Widget build(BuildContext context) => Cartao(
        borda: c.obrigatorio && c.situacao == SituacaoDoCartao.espera ? context.cores.aviso : null,
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Semantics(header: true, child: Text(c.titulo, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800))),
          const SizedBox(height: 6),
          CorpoDoCartao(c),
        ]),
      );
}

/// O que vem depois do título: os selos, o porquê, os prazos e o que dá para fazer. O erro aparece aqui mesmo, junto do botão.
class CorpoDoCartao extends StatefulWidget {
  final CartaoParaVoce c;

  /// Dentro de uma folha: fecha quando a resposta foi dada.
  final VoidCallback? aoTerminar;
  const CorpoDoCartao(this.c, {super.key, this.aoTerminar});

  @override
  State<CorpoDoCartao> createState() => _CorpoDoCartaoState();
}

class _CorpoDoCartaoState extends State<CorpoDoCartao> {
  /// O que está indo agora ("tocar:…", "ciente"): os botões esperam a volta.
  String? _indo;
  String? _erro;

  CartaoParaVoce get c => widget.c;

  /// Faz o pedido, relê o que o mostra e diz o resultado. Devolve a resposta; null quando não deu.
  Future<Json?> _pedir(String oQue, String acao, [Json corpo = const {}]) async {
    if (_indo != null) return null;
    final estado = EstadoDoApp.agora(context);
    setState(() {
      _indo = oQue;
      _erro = null;
    });
    try {
      final r = await estado.porta.mandar(rotaDoCartao(c.id, acao), corpo);
      estado.mudouUmCartao();
      return r;
    } on Recusa catch (e) {
      // Já respondido pelo WhatsApp, vencido ou mudado: a lista é lida de novo para mostrar como ficou.
      if (e.definitiva) estado.mudouUmCartao();
      if (mounted) setState(() => _erro = e.frase);
      return null;
    } finally {
      if (mounted) setState(() => _indo = null);
    }
  }

  void _dizer(Estado estado, String frase) {
    widget.aoTerminar?.call();
    final onde = estado.navegador.currentContext;
    if (onde != null && onde.mounted) avisar(onde, frase);
  }

  Future<void> _simples(String oQue, String acao, Json corpo, String Function(Json) frase) async {
    final estado = EstadoDoApp.agora(context);
    final r = await _pedir(oQue, acao, corpo);
    if (r != null) _dizer(estado, frase(r));
  }

  Future<void> _tocar(BotaoDoCartao b) async {
    final estado = EstadoDoApp.agora(context);
    if (b.nivel == NivelDoBotao.pin) {
      widget.aoTerminar?.call();
      return abrirPin(estado.navegador.currentContext!, c.id);
    }
    final r = await _pedir('tocar:${b.id}', 'tocar', {'botao': b.id});
    if (r != null) _responder(estado, RespostaAoToque.lista(r['respostas']));
  }

  void _responder(Estado estado, List<RespostaAoToque> respostas) {
    if (respostas.isEmpty) return _dizer(estado, 'Feito.');
    final so = respostas.length == 1 ? respostas.first : null;
    if (so?.pin != null) {
      // O botão já dizia "pede o PIN": a tela do PIN mostra tudo o que a resposta diz.
      widget.aoTerminar?.call();
      unawaited(abrirPin(estado.navegador.currentContext!, so!.pin!));
      return;
    }
    if (so != null && so.botoes.isEmpty && so.link == null && so.texto.length <= 140 && !so.texto.contains('\n')) return _dizer(estado, semNegrito(so.texto));
    widget.aoTerminar?.call();
    abrirFolha<void>(estado.navegador.currentContext!, (_) => _FolhaDaResposta(c.id, respostas));
  }

  Future<void> _agoraNao() async {
    final quando = await abrirFolha<String>(context, (f) => _FolhaDoAgoraNao(c));
    if (quando == null || !mounted) return;
    await _simples('agora-nao', 'agora-nao', {'quando': quando}, (r) {
      final volta = DateTime.tryParse(r['volta'] as String? ?? '');
      return volta == null ? 'Certo, não falo mais deste caso. Ele fica em Sem resposta.' : 'Volto a falar disto ${instanteEscrito(volta)}.';
    });
  }

  Future<void> _calar() async {
    final oque = await abrirFolha<String>(context, (f) => _FolhaDoCalar(c));
    if (oque == null || !mounted) return;
    await _simples('calar', 'calar', {'oque': oque}, (_) => switch (oque) {
          'hoje' => 'Só hoje. Amanhã volta ao normal.',
          'caso' => 'Não mando mais este caso.',
          _ => 'Parei com ${c.area}. Uma vez por mês eu lembro que está parado.',
        });
  }

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final cores = context.cores;
    final aberto = c.situacao == SituacaoDoCartao.espera || c.situacao == SituacaoDoCartao.andamento;
    final semWhatsapp = estado.semWhatsapp;
    final livre = _indo == null && !estado.semInternet;
    VoidCallback? se(bool pode, VoidCallback f) => livre && pode ? f : null;

    Widget rotulado(String rotulo, String texto) => Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Text.rich(TextSpan(children: [TextSpan(text: '$rotulo ', style: const TextStyle(fontWeight: FontWeight.w700)), TextSpan(text: texto)]), style: TextStyle(fontSize: 14.5, color: cores.tinta)),
        );

    final pequenos = <Widget>[
      if (c.podeCiente) TextButton(onPressed: se(!semWhatsapp, () => _simples('ciente', 'ciente', const {}, (_) => 'Certo. Fica em andamento até se resolver.')), child: const Text('Ciente')),
      if (c.podeAgoraNao) TextButton(onPressed: se(!semWhatsapp, _agoraNao), child: const Text('Agora não')),
      if (aberto) TextButton(onPressed: () => _falarDisto(estado), child: const Text('Falar disto')),
      TextButton(onPressed: se(true, () => abrirDeOndeVeio(context, c)), child: const Text('Ver de onde veio')),
      if (c.podeCalar) TextButton(onPressed: se(!semWhatsapp, _calar), child: const Text('Não me mande isso')),
    ];

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Wrap(spacing: 6, runSpacing: 6, children: [
        if (c.obrigatorio) const Selo('Aviso obrigatório', tom: Tom.aviso, icone: Icons.lock_outline),
        if (c.area != null) Selo(c.area!),
        if (c.loja != null) Selo(c.loja!, icone: Icons.storefront_outlined),
        if (c.situacao == SituacaoDoCartao.feita) const Selo('Respondido', tom: Tom.ok, icone: Icons.check),
      ]),
      if (c.porque != null) Padding(padding: const EdgeInsets.only(top: 8), child: TextoDoMister(c.porque!)),
      if (c.ate != null) rotulado('Responder até:', prazoEscrito(c.ate!)),
      if (c.semResposta != null) rotulado('Se ninguém responder:', c.semResposta!),
      if (c.nota != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text(c.nota!, style: TextStyle(fontSize: 14, color: cores.tinta2))),
      if (c.link != null) _BotaoDoLink(c.link!),
      for (final b in c.botoes)
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: _BotaoComLegenda(
            b,
            principal: b == c.botoes.first,
            indo: _indo == 'tocar:${b.id}',
            aoTocar: se(!semWhatsapp || b.nivel == NivelDoBotao.conversa, () => _tocar(b)),
          ),
        ),
      if (c.podeRefazer)
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: OutlinedButton(
            onPressed: se(!semWhatsapp, () => _simples('de-novo', 'de-novo', const {}, (_) => 'Montei de novo. Confira e responda.')),
            child: const Text('Montar de novo'),
          ),
        ),
      if (c.perguntaSeFezFalta) ...[
        const SizedBox(height: 8),
        const Text('Fez falta no seu WhatsApp?', style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w700)),
        Wrap(spacing: 8, children: [
          for (final (nome, sim) in const [('Fez falta', true), ('Tudo bem', false)])
            OutlinedButton(onPressed: se(true, () => _simples('fez-falta', 'fez-falta', {'sim': sim}, (r) => r['texto'] as String? ?? 'Anotado.')), child: Text(nome)),
        ]),
      ],
      if (estado.semInternet && aberto) Padding(padding: const EdgeInsets.only(top: 8), child: Text('Sem internet: as respostas voltam com ela.', style: TextStyle(fontSize: 14, color: cores.tinta2))),
      if (semWhatsapp && aberto) Padding(padding: const EdgeInsets.only(top: 8), child: Text('Falta ligar o seu WhatsApp ao Mister para responder por aqui.', style: TextStyle(fontSize: 14, color: cores.tinta2))),
      if (_erro != null) Padding(padding: const EdgeInsets.only(top: 10), child: Recado(icone: Icons.error_outline, tom: Tom.erro, titulo: _erro!)),
      const SizedBox(height: 4),
      Wrap(children: pequenos),
      if (c.desde.isNotEmpty) Text('desde ${_desde(c.desde)}', style: TextStyle(fontSize: 13, color: cores.tinta2)),
    ]);
  }

  void _falarDisto(Estado estado) {
    widget.aoTerminar?.call();
    abrirConversa(estado.navegador.currentContext!, sobre: (id: c.id, titulo: c.titulo));
  }
}

String _desde(String v) {
  final d = DateTime.tryParse(v);
  return d == null || v.length == 10 ? prazoEscrito(v).replaceAll(' (já passou)', '') : instanteEscrito(d);
}

/// O botão da resposta com o que o toque faz escrito embaixo: "um toque", "pede o PIN".
class _BotaoComLegenda extends StatelessWidget {
  final BotaoDoCartao b;
  final bool principal, indo;
  final VoidCallback? aoTocar;
  const _BotaoComLegenda(this.b, {required this.principal, required this.indo, required this.aoTocar});

  @override
  Widget build(BuildContext context) {
    final filho = Column(mainAxisSize: MainAxisSize.min, children: [
      Text(indo ? 'Um instante…' : b.titulo, textAlign: TextAlign.center),
      Text(b.legenda, textAlign: TextAlign.center, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500)),
    ]);
    return principal ? FilledButton(onPressed: aoTocar, child: filho) : OutlinedButton(onPressed: aoTocar, child: filho);
  }
}

class _BotaoDoLink extends StatelessWidget {
  final Ligacao link;
  const _BotaoDoLink(this.link);

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(top: 8),
        child: OutlinedButton.icon(onPressed: () => abrirEndereco(context, link.url), icon: const Icon(Icons.open_in_new, size: 18), label: Text(link.titulo, textAlign: TextAlign.center)),
      );
}

/// A resposta que não cabe num aviso de uma linha. Os botões dela continuam o mesmo cartão.
class _FolhaDaResposta extends StatefulWidget {
  final String id;
  final List<RespostaAoToque> respostas;
  const _FolhaDaResposta(this.id, this.respostas);

  @override
  State<_FolhaDaResposta> createState() => _FolhaDaRespostaState();
}

class _FolhaDaRespostaState extends State<_FolhaDaResposta> {
  late List<RespostaAoToque> _respostas = widget.respostas;
  bool _indo = false;
  String? _erro;

  void _pin(String id) {
    final estado = EstadoDoApp.agora(context);
    fecharFolha(context);
    abrirPin(estado.navegador.currentContext!, id);
  }

  Future<void> _tocar(String botao) async {
    final estado = EstadoDoApp.agora(context);
    setState(() {
      _indo = true;
      _erro = null;
    });
    try {
      final r = RespostaAoToque.lista((await estado.porta.mandar(rotaDoCartao(widget.id, 'tocar'), {'botao': botao}))['respostas']);
      estado.mudouUmCartao();
      if (!mounted) return;
      if (r.isNotEmpty) return setState(() => _respostas = r);
      fecharFolha(context);
      avisar(estado.navegador.currentContext!, 'Feito.');
    } on Recusa catch (e) {
      if (mounted) setState(() => _erro = e.frase);
    } finally {
      if (mounted) setState(() => _indo = false);
    }
  }

  @override
  Widget build(BuildContext context) => Folha(
        titulo: 'O Mister respondeu',
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          for (final r in _respostas) ...[
            TextoDoMister(r.texto),
            if (r.link != null) _BotaoDoLink(r.link!),
            if (r.pin != null) Padding(padding: const EdgeInsets.only(top: 8), child: FilledButton(onPressed: _indo ? null : () => _pin(r.pin!), child: const Text('Conferir e responder com o PIN', textAlign: TextAlign.center))),
            for (final b in r.botoes) Padding(padding: const EdgeInsets.only(top: 8), child: OutlinedButton(onPressed: _indo ? null : () => _tocar(b.id), child: Text(b.titulo, textAlign: TextAlign.center))),
            const SizedBox(height: 14),
          ],
          if (_erro != null) Recado(icone: Icons.error_outline, tom: Tom.erro, titulo: _erro!),
        ]),
      );
}

Widget _opcaoDaFolha(BuildContext f, String titulo, String valor) =>
    Padding(padding: const EdgeInsets.only(bottom: 8), child: OutlinedButton(onPressed: () => Navigator.of(f).pop(valor), child: Text(titulo, textAlign: TextAlign.center)));

class _FolhaDoAgoraNao extends StatelessWidget {
  final CartaoParaVoce c;
  const _FolhaDoAgoraNao(this.c);

  @override
  Widget build(BuildContext context) => Folha(
        titulo: 'Quando eu volto a falar disto?',
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text([c.titulo, if (c.ate != null) 'responder até ${prazoEscrito(c.ate!)}'].join(' · '), style: TextStyle(fontSize: 14.5, color: context.cores.tinta2)),
          const SizedBox(height: 14),
          _opcaoDaFolha(context, 'Amanhã de manhã', 'amanha'),
          if (temUltimoDia(c.ate)) _opcaoDaFolha(context, 'No último dia com folga', 'ultimo_dia'),
          _opcaoDaFolha(context, 'Não falar mais deste caso', 'nunca'),
          TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Voltar')),
        ]),
      );
}

class _FolhaDoCalar extends StatelessWidget {
  final CartaoParaVoce c;
  const _FolhaDoCalar(this.c);

  @override
  Widget build(BuildContext context) => Folha(
        titulo: 'O que eu paro de mandar?',
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          const Text('Continua aparecendo aqui na tela. Só deixa de ir para o WhatsApp.', style: TextStyle(fontSize: 14.5)),
          const SizedBox(height: 14),
          _opcaoDaFolha(context, 'Só hoje', 'hoje'),
          if (c.fonte == 'aviso') _opcaoDaFolha(context, 'Só este caso', 'caso'),
          if (c.area != null) ...[
            _opcaoDaFolha(context, 'Tudo de ${c.area}', 'area'),
            Text('Se parar com a área inteira, uma vez por mês eu lembro que está parado. Os avisos obrigatórios continuam.', style: TextStyle(fontSize: 13.5, color: context.cores.tinta2)),
          ],
          TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Voltar')),
        ]),
      );
}

/// "Ver de onde veio": o que o Regem viu, por que chegou à pessoa e o caminho.
Future<void> abrirDeOndeVeio(BuildContext context, CartaoParaVoce c) => abrirFolha<void>(
      context,
      (_) => Folha(
        titulo: 'De onde veio',
        subtitulo: c.titulo,
        child: LeituraNaFolha(pedir: (porta) => porta.ler(rotaDoCartao(c.id)), montar: DetalheDoCartao.de, desenhar: _DeOndeVeio.new),
      ),
    );

class _DeOndeVeio extends StatelessWidget {
  final DetalheDoCartao d;
  const _DeOndeVeio(this.d);

  @override
  Widget build(BuildContext context) {
    final c = d.cartao, cores = context.cores;
    Widget passo(String texto, String? quando) => Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Padding(padding: const EdgeInsets.only(top: 3, right: 8), child: Icon(quando == null ? Icons.radio_button_unchecked : Icons.check_circle_outline, size: 17, color: cores.tinta2)),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(texto, style: const TextStyle(fontSize: 14.5)),
                if (quando != null && quando.isNotEmpty) Text(_desde(quando), style: TextStyle(fontSize: 13, color: cores.tinta2)),
              ]),
            ),
          ]),
        );
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      ParteDaFolha(
        'O que o Regem viu',
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          TextoDoMister(c.porque ?? c.titulo),
          if (c.desde.isNotEmpty) Text('desde ${_desde(c.desde)}', style: TextStyle(fontSize: 13, color: cores.tinta2)),
        ]),
      ),
      if (d.porQue.isNotEmpty) ParteDaFolha('Por que chegou até você', child: TextoDoMister(d.porQue)),
      ParteDaFolha(
        'O caminho',
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          for (final p in d.caminho) passo(p.texto, p.quando),
          if (c.situacao == SituacaoDoCartao.espera) passo('A sua resposta', null),
        ]),
      ),
    ]);
  }
}
