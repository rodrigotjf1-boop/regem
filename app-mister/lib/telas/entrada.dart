import 'dart:async';
import 'dart:math' show max;

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../celular.dart';
import '../escrita.dart';
import '../estado.dart';
import '../porta.dart';
import '../tema.dart';
import '../widgets/marca.dart';
import '../widgets/pecas.dart';

// O CAMINHO DA ENTRADA (protótipo, aba "Entrar"): a abertura, o número, o código do WhatsApp, a empresa, a loja, "Antes de começar" e a
// digital. Uma coisa por tela, e tudo rola: com a letra no dobro, nada fica escondido embaixo do teclado.

/// A política antes de entrar; depois, vale o endereço que o Regem manda.
const kPolitica = 'https://app.dmsregem.com/privacidade';

Future<void> abrirPolitica(BuildContext context) async {
  final estado = EstadoDoApp.agora(context);
  final abriu = await estado.celular.abrirLink(Uri.parse(estado.eu?.politica ?? kPolitica));
  if (!abriu && context.mounted) avisar(context, 'Não consegui abrir o navegador deste celular.');
}

class LinkDaPolitica extends StatelessWidget {
  final String texto;
  const LinkDaPolitica({super.key, this.texto = 'Política de privacidade'});

  @override
  Widget build(BuildContext context) => TextButton(
        onPressed: () => abrirPolitica(context),
        child: Text(texto, textAlign: TextAlign.center, style: const TextStyle(decoration: TextDecoration.underline)),
      );
}

/// A moldura das telas da entrada.
class PaginaDaEntrada extends StatelessWidget {
  final String? titulo;
  final List<Widget> children;
  final bool podeVoltar;
  const PaginaDaEntrada({super.key, this.titulo, required this.children, this.podeVoltar = false});

  @override
  Widget build(BuildContext context) {
    final c = context.cores;
    return Scaffold(
      body: SafeArea(
        child: LayoutBuilder(
          builder: (context, espaco) => SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 24),
            child: ConstrainedBox(
              constraints: BoxConstraints(minHeight: (espaco.maxHeight - 32).clamp(0, double.infinity)),
              child: Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 460),
                  child: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    if (podeVoltar)
                      Align(
                        alignment: Alignment.centerLeft,
                        child: IconButton(tooltip: 'Voltar', icon: const Icon(Icons.arrow_back), onPressed: () => EstadoDoApp.agora(context).voltarNaEntrada()),
                      ),
                    if (titulo != null)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 8),
                        child: Semantics(header: true, child: Text(titulo!, style: TextStyle(fontSize: 23, fontWeight: FontWeight.w800, color: c.tinta))),
                      ),
                    ...children,
                  ]),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// O motivo de a pessoa estar de volta à entrada, ou o erro do que ela acabou de tentar.
class _Erro extends StatelessWidget {
  final String? frase;
  const _Erro(this.frase);

  @override
  Widget build(BuildContext context) =>
      frase == null ? const SizedBox.shrink() : Padding(padding: const EdgeInsets.symmetric(vertical: 10), child: Recado(icone: Icons.error_outline, tom: Tom.erro, titulo: frase!));
}

Text _explica(BuildContext context, String t) => Text(t, style: TextStyle(fontSize: 15, color: context.cores.tinta2));

class TelaAbrindo extends StatelessWidget {
  const TelaAbrindo({super.key});

  @override
  Widget build(BuildContext context) => const PaginaDaEntrada(children: [
        Center(child: MarcaDoMister(lado: 88)),
        SizedBox(height: 24),
        Lendo(linhas: 2, oQue: 'Abrindo o Mister'),
      ]);
}

class TelaNaoAbriu extends StatelessWidget {
  const TelaNaoAbriu({super.key});

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    return PaginaDaEntrada(children: [
      const Center(child: MarcaDoMister(lado: 72)),
      const SizedBox(height: 20),
      NaoLi('Não consegui abrir a sua loja agora.', texto: estado.aviso),
      const SizedBox(height: 14),
      BotaoQueEspera('Tentar de novo', aoTocar: estado.tentarAbrirDeNovo),
      if (estado.empresas.length > 1) TextButton(onPressed: estado.escolherEmpresa, child: const Text('Trocar de empresa')),
    ]);
  }
}

class TelaAbertura extends StatelessWidget {
  const TelaAbertura({super.key});

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final c = context.cores;
    return PaginaDaEntrada(children: [
      const Center(child: MarcaDoMister(lado: 104)),
      const SizedBox(height: 14),
      Semantics(header: true, child: Text('Mister', textAlign: TextAlign.center, style: TextStyle(fontSize: 34, fontWeight: FontWeight.w800, color: c.tinta))),
      Text('a IA do Regem', textAlign: TextAlign.center, style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: c.ouroTexto)),
      const SizedBox(height: 16),
      Text('Pergunte da sua loja escrevendo. A resposta vem em texto, em imagem e em PDF.', textAlign: TextAlign.center, style: TextStyle(fontSize: 16, color: c.tinta)),
      _Erro(estado.aviso),
      const SizedBox(height: 24),
      FilledButton(onPressed: estado.irParaONumero, child: const Text('Entrar com o meu celular', textAlign: TextAlign.center)),
      const SizedBox(height: 10),
      Text('Para quem a empresa ligou o Mister no celular.', textAlign: TextAlign.center, style: TextStyle(fontSize: 14, color: c.tinta2)),
      const SizedBox(height: 6),
      const LinkDaPolitica(),
    ]);
  }
}

/// Escreve o celular enquanto a pessoa digita: "21 99999-0000".
class _MascaraDoCelular extends TextInputFormatter {
  @override
  TextEditingValue formatEditUpdate(TextEditingValue antes, TextEditingValue depois) {
    final t = celularEscrito(soOsDigitos(depois.text));
    return TextEditingValue(text: t, selection: TextSelection.collapsed(offset: t.length));
  }
}

class TelaNumero extends StatefulWidget {
  const TelaNumero({super.key});

  @override
  State<TelaNumero> createState() => _TelaNumeroState();
}

class _TelaNumeroState extends State<TelaNumero> {
  final _campo = TextEditingController();
  String? _erro;
  bool _indo = false;

  @override
  void initState() {
    super.initState();
    // Voltou do código: o número que ela escreveu continua ali.
    _campo.text = celularEscrito(EstadoDoApp.agora(context).pedido?.telefone ?? '');
  }

  @override
  void dispose() {
    _campo.dispose();
    super.dispose();
  }

  Future<void> _pedir() async {
    final estado = EstadoDoApp.agora(context);
    final n = soOsDigitos(_campo.text);
    if (!RegExp(r'^[1-9][1-9]9\d{8}$').hasMatch(n)) return setState(() => _erro = 'Confira o número: é o do celular, com o DDD.');
    setState(() {
      _erro = null;
      _indo = true;
    });
    try {
      await estado.pedirCodigo(n);
    } on Recusa catch (e) {
      if (mounted) setState(() => _erro = e.frase);
    } finally {
      if (mounted) setState(() => _indo = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    return PaginaDaEntrada(titulo: 'Qual é o seu celular?', podeVoltar: true, children: [
      _explica(context, 'Use o número que você já usa com o Mister no WhatsApp.'),
      if (_erro == null) _Erro(estado.aviso),
      const SizedBox(height: 18),
      TextField(
        controller: _campo,
        autofocus: true,
        keyboardType: TextInputType.phone,
        autofillHints: const [AutofillHints.telephoneNumberNational],
        inputFormatters: [_MascaraDoCelular()],
        textInputAction: TextInputAction.done,
        onSubmitted: (_) => _indo ? null : _pedir(),
        // O número inteiro cabe numa linha também com a letra no máximo: daí para cima, ele já está grande.
        style: TextStyle(fontSize: 20 / max(1, MediaQuery.textScalerOf(context).scale(20) / 26), fontWeight: FontWeight.w700),
        decoration: InputDecoration(label: const RotuloQueCabe('Celular com DDD'), prefixText: '+55 ', hintText: '21 99999-0000', errorText: _erro),
      ),
      const SizedBox(height: 18),
      FilledButton(onPressed: _indo ? null : _pedir, child: Text(_indo ? 'Um instante…' : 'Receber o código', textAlign: TextAlign.center)),
      const SizedBox(height: 10),
      _explica(context, 'O código vai pelo WhatsApp do Mister.'),
    ]);
  }
}

class TelaCodigo extends StatefulWidget {
  const TelaCodigo({super.key});

  @override
  State<TelaCodigo> createState() => _TelaCodigoState();
}

class _TelaCodigoState extends State<TelaCodigo> {
  final _campo = TextEditingController();
  final _foco = FocusNode();
  Timer? _relogio;
  String? _erro;
  bool _vencido = false, _indo = false;

  @override
  void initState() {
    super.initState();
    _relogio = Timer.periodic(const Duration(seconds: 1), (_) => setState(() {}));
    _campo.addListener(_mudou);
  }

  @override
  void dispose() {
    _relogio?.cancel();
    _campo.dispose();
    _foco.dispose();
    super.dispose();
  }

  void _mudou() {
    setState(() {});
    if (_campo.text.length == 6 && !_indo) unawaited(_confirmar());
  }

  int get _faltam {
    final e = EstadoDoApp.agora(context);
    final desde = e.pedidoEm, p = e.pedido;
    if (desde == null || p == null) return 0;
    return (p.deNovoEmSegundos - agora().difference(desde).inSeconds).clamp(0, p.deNovoEmSegundos);
  }

  Future<void> _confirmar() async {
    if (_indo || _campo.text.length != 6) return;
    setState(() {
      _indo = true;
      _erro = null;
    });
    try {
      await EstadoDoApp.agora(context).confirmarCodigo(_campo.text);
    } on Recusa catch (e) {
      if (!mounted) return;
      // Sem internet, o código digitado fica: é só tocar em "Continuar".
      if (!e.semInternet) _campo.clear();
      setState(() {
        _vencido = e.codigo == 'CODIGO_VENCIDO';
        _erro = switch (e.codigo) {
          'CODIGO_ERRADO' => 'Código errado. Confira no WhatsApp e digite de novo.${switch (e.restam) { null => '', 1 => ' Resta 1 tentativa.', final n => ' Restam $n tentativas.' }}',
          'CODIGO_VENCIDO' => 'Este código não vale mais. Peça um novo.',
          _ => e.frase,
        };
      });
      if (!_vencido) _foco.requestFocus();
    } finally {
      if (mounted) setState(() => _indo = false);
    }
  }

  Future<void> _outro() async {
    setState(() => _indo = true);
    try {
      final estado = EstadoDoApp.agora(context);
      await estado.pedirCodigo(estado.pedido!.telefone);
      if (!mounted) return;
      _campo.clear();
      setState(() {
        _vencido = false;
        _erro = null;
      });
      _foco.requestFocus();
      avisar(context, 'Pedi um código novo. O de antes não vale mais.');
    } on Recusa catch (e) {
      if (mounted) setState(() => _erro = e.frase);
    } finally {
      if (mounted) setState(() => _indo = false);
    }
  }

  Future<void> _colar() async {
    final t = soOsNumeros((await Clipboard.getData(Clipboard.kTextPlain))?.text ?? '');
    if (!mounted) return;
    if (t.length != 6) return avisar(context, 'Não achei um código de 6 números para colar.');
    _campo.text = t;
  }

  Future<void> _whatsapp(String link) async {
    final abriu = await EstadoDoApp.agora(context).celular.abrirLink(Uri.parse(link));
    if (!abriu && mounted) avisar(context, 'Não consegui abrir o WhatsApp deste celular.');
  }

  @override
  Widget build(BuildContext context) {
    final p = EstadoDoApp.de(context).pedido;
    if (p == null) return const TelaAbrindo();
    final faltam = _faltam;
    final minutos = (p.valeSegundos / 60).round();
    return PaginaDaEntrada(titulo: 'Digite o código', podeVoltar: true, children: [
      _explica(context, 'Ele vai pelo WhatsApp do Mister para o celular que termina em ${p.finalDoNumero}. Vale por $minutos minutos.'),
      _Erro(_erro),
      const SizedBox(height: 14),
      if (_vencido)
        FilledButton(onPressed: _indo ? null : _outro, child: const Text('Mandar um código novo', textAlign: TextAlign.center))
      else ...[
        CamposDoCodigo(controle: _campo, foco: _foco, ativo: !_indo),
        Align(alignment: Alignment.centerLeft, child: TextButton.icon(onPressed: _indo ? null : _colar, icon: const Icon(Icons.content_paste, size: 20), label: const Text('Colar o código'))),
        const SizedBox(height: 6),
        FilledButton(onPressed: _indo || _campo.text.length != 6 ? null : _confirmar, child: Text(_indo ? 'Conferindo…' : 'Continuar', textAlign: TextAlign.center)),
      ],
      const SizedBox(height: 20),
      if (p.conversa != null) ...[
        _explica(context, 'Não chegou? Mande uma mensagem ao Mister no WhatsApp, e o código chega na hora.'),
        const SizedBox(height: 8),
        OutlinedButton(onPressed: () => _whatsapp(p.conversa!), child: const Text('Abrir o Mister no WhatsApp', textAlign: TextAlign.center)),
      ],
      if (!_vencido)
        TextButton(
          onPressed: faltam > 0 || _indo ? null : _outro,
          child: Text(faltam > 0 ? 'Mandar outro código em ${contagem(faltam)}' : 'Mandar outro código', textAlign: TextAlign.center),
        ),
      TextButton(onPressed: EstadoDoApp.agora(context).voltarNaEntrada, child: const Text('Trocar o número', textAlign: TextAlign.center)),
    ]);
  }
}

String soOsNumeros(String t) => t.replaceAll(RegExp(r'\D'), '');

/// Seis casas que são um campo só: assim colar, a sugestão do teclado e o leitor de tela funcionam como em qualquer campo.
class CamposDoCodigo extends StatelessWidget {
  final TextEditingController controle;
  final FocusNode foco;
  final bool ativo;
  const CamposDoCodigo({super.key, required this.controle, required this.foco, required this.ativo});

  @override
  Widget build(BuildContext context) {
    final c = context.cores;
    return ListenableBuilder(
      listenable: Listenable.merge([controle, foco]),
      builder: (context, _) {
        final t = controle.text;
        return Stack(children: [
          ExcludeSemantics(
            child: Row(children: [
              for (var i = 0; i < 6; i++)
                Expanded(
                  child: Container(
                    height: 60,
                    margin: EdgeInsets.only(left: i == 0 ? 0 : 6),
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: c.campo,
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: foco.hasFocus && i == t.length.clamp(0, 5) ? c.foco : c.linha2, width: foco.hasFocus && i == t.length.clamp(0, 5) ? 2 : 1),
                    ),
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Text(i < t.length ? t[i] : ' ', style: TextStyle(fontSize: 26, fontWeight: FontWeight.w800, color: c.tinta)),
                    ),
                  ),
                ),
            ]),
          ),
          Positioned.fill(
            child: TextField(
              controller: controle,
              focusNode: foco,
              enabled: ativo,
              autofocus: true,
              keyboardType: TextInputType.number,
              autofillHints: const [AutofillHints.oneTimeCode],
              inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(6)],
              showCursor: false,
              // As letras de verdade são as das casas: as do campo ficam transparentes.
              style: const TextStyle(color: Colors.transparent, fontSize: 26),
              decoration: const InputDecoration(
                filled: false,
                border: InputBorder.none,
                enabledBorder: InputBorder.none,
                focusedBorder: InputBorder.none,
                disabledBorder: InputBorder.none,
                label: RotuloQueCabe('Código de 6 números'),
                labelStyle: TextStyle(color: Colors.transparent),
                floatingLabelBehavior: FloatingLabelBehavior.never,
              ),
            ),
          ),
        ]);
      },
    );
  }
}

class TelaEmpresa extends StatelessWidget {
  const TelaEmpresa({super.key});

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final n = estado.empresas.length;
    return PaginaDaEntrada(titulo: 'Em qual empresa?', children: [
      _explica(context, n == 1 ? 'Este número está em uma empresa.' : 'Este número está em $n empresas.'),
      const SizedBox(height: 14),
      for (final e in estado.empresas)
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: Cartao(
            margem: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
            aoTocar: () => estado.abrirEmpresa(e.aparelhoId),
            child: IgnorePointer(
              child: LinhaTocavel(
                icone: Icons.storefront_outlined,
                titulo: e.empresa,
                detalhe: [e.lojas.length == 1 ? '1 loja' : '${e.lojas.length} lojas', if (e.nivelNome.isNotEmpty) e.nivelNome].join(' · '),
                aoTocar: () {},
                fim: const Icon(Icons.chevron_right),
              ),
            ),
          ),
        ),
      _explica(context, 'Dá para trocar de empresa depois, em "Eu".'),
    ]);
  }
}

/// A empresa não ligou o app, ou a pessoa deixou de ser presidente ou gerente.
class TelaSemApp extends StatelessWidget {
  final bool semAcesso;
  const TelaSemApp({super.key, this.semAcesso = false});

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final outras = estado.empresas.length > 1;
    return PaginaDaEntrada(titulo: semAcesso ? 'O seu acesso mudou' : 'O Mister no celular não está ativo na sua empresa', children: [
      _explica(
        context,
        semAcesso ? (estado.aviso ?? 'O Mister fala com o presidente e com os gerentes.') : 'Você continua falando com o Mister pelo WhatsApp.',
      ),
      const SizedBox(height: 20),
      if (estado.empresas.isNotEmpty) ...[
        BotaoQueEspera('Tentar de novo', aoTocar: estado.tentarAbrirDeNovo),
        const SizedBox(height: 8),
      ],
      if (outras) ...[
        OutlinedButton(onPressed: estado.escolherEmpresa, child: const Text('Trocar de empresa', textAlign: TextAlign.center)),
        const SizedBox(height: 8),
      ],
      BotaoQueEspera('Sair', principal: false, aoTocar: estado.largarEmpresa),
      const LinkDaPolitica(),
    ]);
  }
}

class TelaLoja extends StatelessWidget {
  const TelaLoja({super.key});

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final eu = estado.eu;
    if (eu == null) return const TelaAbrindo();
    Widget opcao(String id, String nome, IconData icone) => Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: Cartao(
            margem: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
            aoTocar: () => estado.comecarNaLoja(id),
            child: IgnorePointer(child: LinhaTocavel(icone: icone, titulo: nome, aoTocar: () {}, fim: const Icon(Icons.chevron_right))),
          ),
        );
    return PaginaDaEntrada(titulo: 'Qual loja agora?', children: [
      _explica(context, 'Você é ${eu.nivelNome.toLowerCase()} e vê ${eu.nivel == 'presidente' ? 'as' : ''} ${eu.lojas.length} lojas.'.replaceAll('  ', ' ')),
      const SizedBox(height: 14),
      if (eu.podeJuntar) opcao('todas', eu.nomeDeTodas, Icons.grid_view_outlined),
      for (final l in eu.lojas) opcao(l.id, l.nome, Icons.storefront_outlined),
      _explica(context, 'Dá para trocar de loja a qualquer hora, no alto da tela.'),
    ]);
  }
}

/// "Antes de começar": quem recebe o que a pessoa escreve, o que fica guardado e como sair. O texto é o da versão `kVersaoDoAceite`.
class TelaAceite extends StatefulWidget {
  const TelaAceite({super.key});

  @override
  State<TelaAceite> createState() => _TelaAceiteState();
}

class _TelaAceiteState extends State<TelaAceite> {
  String? _erro;

  Future<void> _aceitar() async {
    setState(() => _erro = null);
    try {
      await EstadoDoApp.agora(context).aceitar();
    } on Recusa catch (e) {
      if (mounted) setState(() => _erro = e.frase);
    }
  }

  @override
  Widget build(BuildContext context) {
    const forte = TextStyle(fontSize: 16, fontWeight: FontWeight.w800);
    return PaginaDaEntrada(titulo: 'Antes de começar', children: [
      _explica(context, 'Para responder, o Mister conta com uma empresa de fora. Ela recebe só o que precisa:'),
      const SizedBox(height: 12),
      const Cartao(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text.rich(TextSpan(children: [TextSpan(text: 'Anthropic', style: forte), TextSpan(text: ': a IA que entende a pergunta e escreve a resposta.')])),
          SizedBox(height: 14),
          Text('O que fica guardado', style: forte),
          SizedBox(height: 2),
          Text('O texto da conversa.'),
        ]),
      ),
      const SizedBox(height: 12),
      _explica(context, 'Dá para excluir a sua conta do app quando quiser, em "Eu".'),
      _Erro(_erro),
      const SizedBox(height: 16),
      BotaoQueEspera('Aceito e continuar', aoTocar: _aceitar),
      const LinkDaPolitica(texto: 'Ler a política de privacidade'),
    ]);
  }
}

class TelaOferecerDigital extends StatefulWidget {
  const TelaOferecerDigital({super.key});

  @override
  State<TelaOferecerDigital> createState() => _TelaOferecerDigitalState();
}

class _TelaOferecerDigitalState extends State<TelaOferecerDigital> {
  String? _erro;

  Future<void> _ligar() async {
    setState(() => _erro = null);
    final r = await EstadoDoApp.agora(context).ligarDigital();
    if (mounted && r != RespostaDaDigital.reconheceu) setState(() => _erro = fraseDaDigital(r));
  }

  @override
  Widget build(BuildContext context) => PaginaDaEntrada(titulo: 'Da próxima vez, entre com a digital ou o rosto', children: [
        Center(child: Icon(Icons.fingerprint, size: 72, color: context.cores.ouroTexto)),
        const SizedBox(height: 12),
        _explica(context, 'A digital e o rosto ficam no seu celular. O Regem não recebe nenhum dos dois.'),
        _Erro(_erro),
        const SizedBox(height: 18),
        BotaoQueEspera('Usar a digital', aoTocar: _ligar),
        const SizedBox(height: 8),
        BotaoQueEspera('Agora não', principal: false, aoTocar: EstadoDoApp.agora(context).desligarDigital),
        const SizedBox(height: 12),
        _explica(context, 'O PIN do Mister só confirma ação: não abre o app.'),
      ]);
}

String fraseDaDigital(RespostaDaDigital r) => switch (r) {
      RespostaDaDigital.reconheceu => '',
      RespostaDaDigital.naoReconheceu => 'Não reconheci. Tente de novo.',
      RespostaDaDigital.bloqueada => 'O celular parou de ler a digital por um tempo. Entre com o código.',
      RespostaDaDigital.semDigital => 'Este celular não tem digital nem rosto cadastrado. Entre com o código.',
    };

/// A tela que cobre o app até a pessoa provar que é ela: ao abrir e depois de 5 minutos fora.
class TelaDoBloqueio extends StatefulWidget {
  const TelaDoBloqueio({super.key});

  @override
  State<TelaDoBloqueio> createState() => _TelaDoBloqueioState();
}

class _TelaDoBloqueioState extends State<TelaDoBloqueio> {
  int _falhas = 0;
  String? _erro;
  bool _soOCodigo = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => mounted ? _pedir() : null);
  }

  Future<void> _pedir() async {
    final r = await EstadoDoApp.agora(context).destravar();
    if (!mounted || r == RespostaDaDigital.reconheceu) return;
    setState(() {
      _falhas++;
      _soOCodigo = _falhas >= 3 || r != RespostaDaDigital.naoReconheceu;
      _erro = _falhas >= 3 && r == RespostaDaDigital.naoReconheceu ? 'Não reconheci 3 vezes. Entre com o código.' : fraseDaDigital(r);
    });
  }

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final codigo = Text('Entrar com o código', textAlign: TextAlign.center);
    return PaginaDaEntrada(children: [
      const Center(child: MarcaDoMister(lado: 72)),
      const SizedBox(height: 18),
      Semantics(header: true, child: Text('Entre com a digital', textAlign: TextAlign.center, style: TextStyle(fontSize: 23, fontWeight: FontWeight.w800, color: context.cores.tinta))),
      _Erro(_erro),
      const SizedBox(height: 18),
      if (_soOCodigo)
        FilledButton(onPressed: estado.entrarComOCodigo, child: codigo)
      else ...[
        FilledButton.icon(onPressed: _pedir, icon: const Icon(Icons.fingerprint), label: const Text('Usar a digital ou o rosto')),
        const SizedBox(height: 8),
        OutlinedButton(onPressed: estado.entrarComOCodigo, child: codigo),
      ],
      const SizedBox(height: 14),
      Text('A digital fica no seu celular. O PIN do Mister só confirma ação: não abre o app.', textAlign: TextAlign.center, style: TextStyle(fontSize: 14, color: context.cores.tinta2)),
    ]);
  }
}
