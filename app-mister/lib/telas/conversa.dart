import 'dart:async';
import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';

import '../conversa.dart';
import '../conversa_regras.dart';
import '../escrita.dart';
import '../estado.dart';
import '../modelo.dart';
import '../porta.dart';
import '../tema.dart';
import '../widgets/folha.dart';
import '../widgets/pecas.dart';
import '../widgets/texto_do_mister.dart';
import '../widgets/topo_da_tela.dart';
import 'base.dart';
import 'pin.dart';

const _rota = 'conversa';

/// Abre a conversa. Se ela já estiver na frente, não abre outra por cima.
void abrirConversa(BuildContext context, {Assunto? sobre}) {
  if (ModalRoute.of(context)?.settings.name == _rota) return;
  Navigator.of(context).push(MaterialPageRoute<void>(settings: const RouteSettings(name: _rota), builder: (_) => TelaConversa(sobre: sobre)));
}

/// A CONVERSA COM O MISTER: a mesma do WhatsApp, com os botões, as imagens e os arquivos de cada resposta.
class TelaConversa extends StatefulWidget {
  final Assunto? sobre;
  const TelaConversa({super.key, this.sobre});

  @override
  State<TelaConversa> createState() => _TelaConversaState();
}

class _TelaConversaState extends State<TelaConversa> {
  final _rolagem = ScrollController();
  final _campo = TextEditingController();
  late final Conversa? _c = EstadoDoApp.agora(context).conversa;
  late Assunto? _sobre = widget.sobre;
  String? _erroDasAntigas;

  @override
  void initState() {
    super.initState();
    _campo.text = _c?.rascunho ?? '';
    // Fora desta montagem: a leitura avisa as telas que estão sendo desenhadas agora.
    scheduleMicrotask(() => _c?.abrir());
  }

  @override
  void dispose() {
    _c?.rascunho = _campo.text;
    _c?.fechar();
    _rolagem.dispose();
    _campo.dispose();
    super.dispose();
  }

  Future<void> _antigas() async {
    setState(() => _erroDasAntigas = null);
    try {
      await _c?.maisAntigas();
    } on Recusa catch (e) {
      if (mounted) setState(() => _erroDasAntigas = e.frase);
    }
  }

  void _mandar([String? pronta]) {
    final estado = EstadoDoApp.agora(context);
    final eu = estado.eu, c = _c;
    final texto = (pronta ?? _campo.text).trim();
    if (c == null || eu == null || texto.isEmpty || texto.length > kLetrasPorMensagem) return;
    final loja = estado.lojaDoPedido;
    unawaited(c.mandar(texto, loja: loja, nomeDaLoja: eu.nomeDaLoja(loja), sobre: _sobre));
    if (estado.valeParaTodas) estado.mudarOAqui(false); // valeu para este pedido
    if (pronta == null) _campo.clear();
    if (_rolagem.hasClients) _rolagem.jumpTo(0);
  }

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final c = _c;
    if (c == null) return const Scaffold(body: SizedBox.shrink());
    // Com a letra muito grande e o teclado aberto, o alto sai para sobrar lugar ao que se lê; volta quando o teclado fecha.
    final semTopo = letraGrande(context) && MediaQuery.viewInsetsOf(context).bottom > 0;
    return ListenableBuilder(
      listenable: c,
      builder: (context, _) => Scaffold(
        body: Column(children: [
          if (semTopo) const SafeArea(bottom: false, child: SizedBox(width: double.infinity)) else const TopoDaTela('Conversa com o Mister', detalhe: 'A mesma do WhatsApp'),
          Expanded(child: _corpo(estado, c)),
        ]),
        bottomNavigationBar: _Escrever(campo: _campo, sobre: _sobre, aoLargarOAssunto: () => setState(() => _sobre = null), aoMandar: _mandar, aberta: c.ligado && c.disponivel),
      ),
    );
  }

  Widget _corpo(Estado estado, Conversa c) {
    if (!c.leu && c.envios.isEmpty) {
      return SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: c.erro == null ? const Lendo(linhas: 5, oQue: 'Lendo a conversa') : NaoLi('Não consegui ler a conversa agora.', motivo: c.erro, aoTentar: c.reler),
      );
    }
    final ultimaDoMister = c.mensagens.where((m) => !m.minha).lastOrNull?.id;
    // De cima para baixo; a lista é desenhada ao contrário, para abrir sempre no fim.
    final itens = <Widget>[
      if (c.haMais)
        Center(child: TextButton(onPressed: c.lendoAntigas || estado.semInternet ? null : _antigas, child: Text(c.lendoAntigas ? 'Lendo…' : 'Ver mais antigas')))
      else if (c.mensagens.isNotEmpty)
        Text('É a mesma conversa do WhatsApp. O que você perguntar aqui, ele responde aqui.', textAlign: TextAlign.center, style: TextStyle(fontSize: 14, color: context.cores.tinta2)),
      if (_erroDasAntigas != null) Recado(icone: Icons.error_outline, tom: Tom.aviso, titulo: 'Não consegui ler as mais antigas.', texto: _erroDasAntigas),
      if (c.mensagens.isEmpty && c.envios.isEmpty && c.ligado) _vazia(c),
      for (final d in porDia(c.mensagens)) ...[
        Center(child: Semantics(header: true, child: Selo(d.rotulo))),
        for (final m in d.mensagens) _Balao(m, c: c, key: ValueKey(m.id), ultima: m.id == ultimaDoMister),
      ],
      for (final e in c.envios) _BalaoDoEnvio(e, c: c, key: ValueKey(e.chave)),
      if (c.respondendo) _Respondendo(c.andamento),
      if (!c.ligado)
        const Recado(
          icone: Icons.phonelink_off,
          tom: Tom.aviso,
          titulo: 'Falta ligar o seu WhatsApp ao Mister.',
          texto: 'É por ele que o Mister conhece você. Ligue no Regem, em Mister › Pessoas.',
        )
      else if (!c.disponivel)
        const Recado(icone: Icons.pause_circle_outline, tom: Tom.aviso, titulo: 'O Mister está fora do ar agora.', texto: 'O que já foi dito continua aqui.'),
      if (estado.semInternet)
        FaixaSemInternet(lido: c.lidaEm == null ? null : lidoEscrito(c.lidaEm!))
      else if (c.erro != null)
        NaoLi('Não consegui atualizar a conversa.', motivo: c.erro, aoTentar: c.reler),
    ].reversed.toList();
    return NotificationListener<ScrollEndNotification>(
      onNotification: (n) {
        // Chegou ao alto: as mais antigas vêm sozinhas. Depois de um erro, só pelo botão.
        if (n.metrics.extentAfter < 120 && n.metrics.maxScrollExtent > 0 && c.haMais && !c.lendoAntigas && _erroDasAntigas == null && !estado.semInternet) unawaited(_antigas());
        return false;
      },
      child: Align(
        alignment: Alignment.topCenter,
        child: ListView.separated(
          controller: _rolagem,
          reverse: true,
          shrinkWrap: true,
          padding: const EdgeInsets.fromLTRB(14, 14, 14, 14),
          itemCount: itens.length,
          itemBuilder: (_, i) => itens[i],
          separatorBuilder: (_, _) => const SizedBox(height: 10),
        ),
      ),
    );
  }

  Widget _vazia(Conversa c) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Semantics(header: true, child: const Text('Pergunte o que quiser sobre a loja.', textAlign: TextAlign.center, style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800))),
        const SizedBox(height: 10),
        for (final p in kPerguntasProntas)
          Padding(padding: const EdgeInsets.only(bottom: 8), child: OutlinedButton(onPressed: c.disponivel ? () => _mandar(p) : null, child: Text(p, textAlign: TextAlign.center))),
      ]);
}

/// O lugar de escrever, com a troca de loja que dá para desfazer, o assunto e o "Aqui".
class _Escrever extends StatelessWidget {
  final TextEditingController campo;
  final Assunto? sobre;
  final VoidCallback aoLargarOAssunto, aoMandar;
  final bool aberta;
  const _Escrever({required this.campo, required this.sobre, required this.aoLargarOAssunto, required this.aoMandar, required this.aberta});

  @override
  Widget build(BuildContext context) {
    final c = context.cores;
    return Padding(
      // A barra sobe com o teclado.
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: Material(
        color: c.topo,
        shape: Border(top: BorderSide(color: c.linha)),
        child: SafeArea(
          top: false,
          child: MeiaTela(
            margem: const EdgeInsets.fromLTRB(12, 8, 8, 8),
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              const FaixaDaTroca(),
              if (sobre != null)
                Row(children: [
                  Expanded(child: Text('Sobre: ${sobre!.titulo}', maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 14, color: c.tinta))),
                  IconButton(tooltip: 'Falar de outra coisa', icon: const Icon(Icons.close, size: 18), onPressed: aoLargarOAssunto),
                ]),
              const ChipAqui(),
              ListenableBuilder(
                listenable: campo,
                builder: (context, _) {
                  final pode = aberta && campo.text.trim().isNotEmpty;
                  return Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                    Expanded(
                      child: TextField(
                        controller: campo,
                        enabled: aberta,
                        minLines: 1,
                        maxLines: 4,
                        maxLength: kLetrasPorMensagem,
                        buildCounter: contadorDeLetras,
                        textCapitalization: TextCapitalization.sentences,
                        textInputAction: TextInputAction.send,
                        onSubmitted: (_) => pode ? aoMandar() : null,
                        onEditingComplete: () {}, // mandar não fecha o teclado
                        decoration: const InputDecoration(label: RotuloQueCabe('Pedir ao Mister'), floatingLabelBehavior: FloatingLabelBehavior.never),
                      ),
                    ),
                    const SizedBox(width: 6),
                    IconButton.filled(
                      tooltip: 'Mandar ao Mister',
                      onPressed: pode ? aoMandar : null,
                      style: IconButton.styleFrom(backgroundColor: c.ouro, foregroundColor: c.ouroTinta, disabledBackgroundColor: c.linha, disabledForegroundColor: c.tinta2),
                      icon: const Icon(Icons.send),
                    ),
                  ]);
                },
              ),
            ]),
          ),
        ),
      ),
    );
  }
}

/// A moldura de um balão: o da pessoa à direita, o do Mister à esquerda. Quem falou também é dito a quem ouve a tela.
class _Moldura extends StatelessWidget {
  final bool minha;
  final Widget child;
  const _Moldura({required this.minha, required this.child});

  @override
  Widget build(BuildContext context) {
    final c = context.cores;
    return Align(
      alignment: minha ? Alignment.centerRight : Alignment.centerLeft,
      child: ConstrainedBox(
        constraints: BoxConstraints(maxWidth: (MediaQuery.sizeOf(context).width - 28) * (minha ? 0.86 : 0.96)),
        child: Semantics(
          container: true,
          explicitChildNodes: true,
          label: minha ? 'Você' : 'Mister',
          child: Container(
            padding: const EdgeInsets.fromLTRB(14, 10, 14, 10),
            decoration: BoxDecoration(color: minha ? c.eu : c.cartao, borderRadius: BorderRadius.circular(kRaio), border: minha ? null : Border.all(color: c.linha)),
            child: child,
          ),
        ),
      ),
    );
  }
}

class _Balao extends StatefulWidget {
  final Mensagem m;
  final Conversa c;

  /// A resposta mais nova do Mister: quem ouve a tela fica sabendo que ela chegou.
  final bool ultima;
  const _Balao(this.m, {super.key, required this.c, required this.ultima});

  @override
  State<_Balao> createState() => _BalaoState();
}

class _BalaoState extends State<_Balao> {
  String? _erro;

  Future<void> _tocar(String botao) async {
    setState(() => _erro = null);
    try {
      await widget.c.tocar(widget.m, botao);
    } on Recusa catch (e) {
      if (mounted) setState(() => _erro = e.frase);
    }
  }

  @override
  Widget build(BuildContext context) {
    final m = widget.m, c = context.cores;
    final estado = EstadoDoApp.de(context);
    final livre = widget.c.tocando == null && !estado.semInternet;
    final tinta2 = m.minha ? c.euTinta.withValues(alpha: 0.85) : c.tinta2;
    final arquivo = m.arquivo;
    Widget botao(Widget b) => Padding(padding: const EdgeInsets.only(top: 8), child: b);
    return _Moldura(
      minha: m.minha,
      child: Column(crossAxisAlignment: m.minha ? CrossAxisAlignment.end : CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
        if (m.texto.isNotEmpty) Semantics(liveRegion: widget.ultima, child: TextoDoMister(m.texto, cor: m.minha ? c.euTinta : null)),
        if (arquivo != null && arquivo.ehImagem)
          botao(ImagemDoMister(
            legenda: m.minha ? 'A foto que você mandou' : 'Gráfico que o Mister montou',
            guardada: widget.c.imagens.putIfAbsent(arquivo.id, () => ImagemGuardada(() => estado.porta.baixar('/conversa/arquivo/${Uri.encodeComponent(arquivo.id)}'))),
          ))
        else if (arquivo != null)
          botao(_BotaoDoPdf(arquivo)),
        if (m.imagem != null)
          botao(ImagemDoMister(
            legenda: 'A tela do Regem, com os passos numerados',
            guardada: widget.c.imagens.putIfAbsent('${m.imagem}', () => ImagemGuardada(() => estado.porta.baixarDeFora(m.imagem!))),
          )),
        if (m.link != null) botao(OutlinedButton.icon(onPressed: () => abrirEndereco(context, m.link!.url), icon: const Icon(Icons.open_in_new, size: 18), label: Text(m.link!.titulo, textAlign: TextAlign.center))),
        if (m.pin != null)
          botao(FilledButton.icon(
            onPressed: livre ? () => abrirPin(context, m.pin!) : null,
            icon: const Icon(Icons.lock_outline, size: 18),
            label: const Text('Conferir e responder com o PIN', textAlign: TextAlign.center),
          )),
        for (final b in m.botoes)
          botao(SizedBox(width: double.infinity, child: OutlinedButton(onPressed: livre ? () => _tocar(b.id) : null, child: Text(b.titulo, textAlign: TextAlign.center)))),
        if (_erro != null) botao(Recado(icone: Icons.error_outline, tom: Tom.erro, titulo: _erro!)),
        Padding(
          padding: const EdgeInsets.only(top: 4),
          child: Wrap(crossAxisAlignment: WrapCrossAlignment.center, spacing: 6, children: [
            Text([if (m.peloWhatsapp) 'WhatsApp', hora(m.instante)].join(' · '), style: TextStyle(fontSize: 13, color: tinta2)),
            if (!m.minha)
              TextButton(
                onPressed: estado.semInternet ? null : () => abrirFolha<void>(context, (_) => _FolhaDaDenuncia(m)),
                style: TextButton.styleFrom(foregroundColor: c.tinta2, textStyle: const TextStyle(fontFamily: 'Roboto', fontSize: 13, fontWeight: FontWeight.w600)),
                child: const Text('Denunciar'),
              ),
          ]),
        ),
      ]),
    );
  }
}

/// O pedido que ainda não apareceu na conversa. Se não foi, ele diz por quê e oferece mandar o mesmo de novo.
class _BalaoDoEnvio extends StatelessWidget {
  final Envio e;
  final Conversa c;
  const _BalaoDoEnvio(this.e, {super.key, required this.c});

  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
        _Moldura(
          minha: true,
          child: Column(crossAxisAlignment: CrossAxisAlignment.end, mainAxisSize: MainAxisSize.min, children: [
            TextoDoMister(e.texto, cor: context.cores.euTinta),
            if (e.falhou == null) Text('mandando…', style: TextStyle(fontSize: 13, color: context.cores.euTinta.withValues(alpha: 0.85))),
          ]),
        ),
        if (e.falhou != null) ...[
          const SizedBox(height: 6),
          Semantics(
            liveRegion: true,
            child: Row(mainAxisAlignment: MainAxisAlignment.end, children: [
              Icon(Icons.error_outline, size: 18, color: context.cores.erro),
              const SizedBox(width: 6),
              Flexible(child: Text(e.falhou!, style: TextStyle(fontSize: 14, color: context.cores.erro))),
            ]),
          ),
          Wrap(spacing: 8, alignment: WrapAlignment.end, children: [
            TextButton(onPressed: () => c.desistir(e), child: const Text('Apagar')),
            OutlinedButton(onPressed: () => c.mandarDeNovo(e), child: const Text('Mandar de novo')),
          ]),
        ],
      ]);
}

class _Respondendo extends StatelessWidget {
  final String? andamento;
  const _Respondendo(this.andamento);

  @override
  Widget build(BuildContext context) => _Moldura(
        minha: false,
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Icon(Icons.more_horiz, size: 22, color: context.cores.ouroTexto),
          const SizedBox(width: 8),
          Flexible(child: Semantics(liveRegion: true, child: Text(andamento ?? 'O Mister está respondendo…', style: TextStyle(fontSize: 14.5, color: context.cores.tinta2)))),
        ]),
      );
}

class _BotaoDoPdf extends StatefulWidget {
  final ArquivoDaMensagem arquivo;
  const _BotaoDoPdf(this.arquivo);

  @override
  State<_BotaoDoPdf> createState() => _BotaoDoPdfState();
}

class _BotaoDoPdfState extends State<_BotaoDoPdf> {
  bool _indo = false;
  String? _erro;

  Future<void> _abrir() async {
    final estado = EstadoDoApp.agora(context);
    setState(() {
      _indo = true;
      _erro = null;
    });
    String? erro;
    try {
      final bytes = await estado.porta.baixar('/conversa/arquivo/${Uri.encodeComponent(widget.arquivo.id)}');
      if (!await estado.celular.abrirPdf(widget.arquivo.nome, bytes)) erro = 'Este celular não tem um leitor de PDF. Instale um e toque de novo.';
    } on Recusa catch (e) {
      erro = e.frase;
    } on Exception {
      erro = 'Não consegui abrir o arquivo. Veja se há espaço no celular.';
    }
    if (mounted) {
      setState(() {
        _indo = false;
        _erro = erro;
      });
    }
  }

  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
        OutlinedButton.icon(
          onPressed: _indo || EstadoDoApp.de(context).semInternet ? null : _abrir,
          icon: const Icon(Icons.picture_as_pdf_outlined, size: 20),
          label: Text(_indo ? 'Abrindo…' : 'Abrir ${widget.arquivo.nome}', textAlign: TextAlign.center),
        ),
        if (_erro != null) Padding(padding: const EdgeInsets.only(top: 6), child: Recado(icone: Icons.error_outline, tom: Tom.erro, titulo: _erro!)),
      ]);
}

/// A imagem de uma resposta: aparece no balão e abre grande no toque.
class ImagemDoMister extends StatelessWidget {
  final ImagemGuardada guardada;
  final String legenda;
  const ImagemDoMister({super.key, required this.guardada, required this.legenda});

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: guardada,
        builder: (context, _) {
          final b = guardada.bytes;
          if (b == null && guardada.erro == null) {
            scheduleMicrotask(guardada.ler);
            return const Lendo(linhas: 3, oQue: 'Abrindo a imagem');
          }
          if (b == null) return NaoLi('Não consegui abrir a imagem.', motivo: guardada.erro, aoTentar: guardada.ler);
          return Semantics(
            image: true,
            button: true,
            label: '$legenda. Ampliar',
            excludeSemantics: true,
            onTap: () => _ampliar(context, b),
            child: GestureDetector(
              onTap: () => _ampliar(context, b),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(12),
                child: Image.memory(b, gaplessPlayback: true, errorBuilder: (_, _, _) => const Recado(icone: Icons.broken_image_outlined, titulo: 'Esta imagem não abriu.')),
              ),
            ),
          );
        },
      );

  void _ampliar(BuildContext context, Uint8List b) => Navigator.of(context).push(MaterialPageRoute<void>(
        fullscreenDialog: true,
        builder: (_) => Scaffold(
          body: Column(children: [
            TopoDaTela('Imagem', detalhe: legenda),
            Expanded(
              child: InteractiveViewer(
                maxScale: 6,
                child: Center(child: Semantics(image: true, label: legenda, child: Image.memory(b))),
              ),
            ),
          ]),
        ),
      ));
}

/// "Denunciar": a loja de aplicativos exige o caminho em toda resposta escrita por IA.
class _FolhaDaDenuncia extends StatefulWidget {
  final Mensagem m;
  const _FolhaDaDenuncia(this.m);

  @override
  State<_FolhaDaDenuncia> createState() => _FolhaDaDenunciaState();
}

class _FolhaDaDenunciaState extends State<_FolhaDaDenuncia> {
  static const _motivos = ['A informação está errada', 'É ofensiva ou imprópria', 'Mostrou algo que eu não deveria ver', 'Outro motivo'];
  final _campo = TextEditingController();
  String? _motivo, _erro;

  @override
  void dispose() {
    _campo.dispose();
    super.dispose();
  }

  Future<void> _mandar() async {
    final estado = EstadoDoApp.agora(context);
    final detalhe = _campo.text.trim();
    setState(() => _erro = null);
    try {
      await estado.porta.mandar('/denunciar', {'mensagem': widget.m.id, 'motivo': detalhe.isEmpty ? _motivo : '$_motivo: $detalhe'});
      if (!mounted) return;
      Navigator.of(context).pop();
      avisar(estado.navegador.currentContext!, 'Recebemos a sua denúncia. Obrigado por avisar.');
    } on Recusa catch (e) {
      if (mounted) setState(() => _erro = e.frase);
    }
  }

  @override
  Widget build(BuildContext context) => Folha(
        titulo: 'Denunciar esta resposta',
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          const Text('O que há de errado com ela?', style: TextStyle(fontSize: 15)),
          for (final m in _motivos) Opcao(titulo: m, escolhida: _motivo == m, aoTocar: () => setState(() => _motivo = m)),
          const SizedBox(height: 8),
          TextField(
            controller: _campo,
            minLines: 2,
            maxLines: 5,
            maxLength: 400,
            buildCounter: contadorDeLetras,
            textCapitalization: TextCapitalization.sentences,
            onChanged: (_) => setState(() {}),
            decoration: InputDecoration(label: RotuloQueCabe(_motivo == _motivos.last ? 'Conte o que houve' : 'Conte mais (se quiser)'), alignLabelWithHint: true),
          ),
          if (_erro != null) Padding(padding: const EdgeInsets.only(top: 8), child: Recado(icone: Icons.error_outline, tom: Tom.erro, titulo: _erro!)),
          const SizedBox(height: 12),
          BotaoQueEspera('Mandar a denúncia', aoTocar: _motivo == null || (_motivo == _motivos.last && _campo.text.trim().isEmpty) ? null : _mandar),
          const SizedBox(height: 6),
          Text('Vai a resposta do Mister e o que você escreveu aqui.', style: TextStyle(fontSize: 13.5, color: context.cores.tinta2)),
        ]),
      );
}
