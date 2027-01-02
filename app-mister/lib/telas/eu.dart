import 'package:material_ui/material_ui.dart';

import '../celular.dart';
import '../escrita.dart';
import '../estado.dart';
import '../modelo.dart';
import '../porta.dart';
import '../tema.dart';
import '../versao.dart';
import '../widgets/folha.dart';
import '../widgets/pecas.dart';
import '../widgets/texto_do_mister.dart';
import '../widgets/topo_da_tela.dart';
import 'entrada.dart';

/// EU: os ajustes da pessoa, os celulares ligados e a conta.
class TelaEu extends StatefulWidget {
  const TelaEu({super.key});

  @override
  State<TelaEu> createState() => _TelaEuState();
}

class _TelaEuState extends State<TelaEu> {
  List<CelularLigado>? _celulares;
  Recusa? _erroDosCelulares;

  /// O erro do último ajuste, no cartão em que ele foi tocado.
  ({String onde, String frase})? _erro;
  String? _indo;
  bool? _temDigital;

  @override
  void initState() {
    super.initState();
    _lerCelulares();
    EstadoDoApp.agora(context).celular.temDigital().then((t) {
      if (mounted) setState(() => _temDigital = t);
    });
  }

  Future<void> _lerCelulares() async {
    final porta = EstadoDoApp.agora(context).porta;
    try {
      final l = CelularLigado.lista((await porta.ler('/aparelhos'))['aparelhos']);
      if (mounted) setState(() => _celulares = l);
    } on Recusa catch (e) {
      if (mounted) setState(() => _erroDosCelulares = e);
    }
  }

  /// Faz o que foi tocado no cartão [onde] e mostra o erro ali mesmo.
  Future<bool> _fazer(String onde, Future<void> Function(Estado estado) f) async {
    if (_indo != null) return false;
    final estado = EstadoDoApp.agora(context);
    setState(() {
      _indo = onde;
      _erro = null;
    });
    try {
      await f(estado);
      return true;
    } on Recusa catch (e) {
      if (mounted) setState(() => _erro = (onde: onde, frase: e.frase));
      return false;
    } finally {
      if (mounted) setState(() => _indo = null);
    }
  }

  Future<void> _desligar(CelularLigado c) async {
    final sim = await perguntar(context, titulo: 'Desligar o ${c.nome}?', texto: 'O Mister sai daquele celular na hora. Para voltar, a pessoa entra com o código.', sim: 'Desligar');
    if (!sim || !mounted) return;
    if (!await _fazer('celulares', (e) => e.porta.mandar('/aparelhos/${Uri.encodeComponent(c.id)}/desligar'))) return;
    if (!mounted) return;
    avisar(context, 'Desliguei o ${c.nome}.');
    await _lerCelulares();
  }

  Future<void> _sair() async {
    final sim = await perguntar(context, titulo: 'Sair do Mister neste celular?', texto: 'O que está guardado aqui é apagado. Para entrar de novo, você usa o código do WhatsApp.', sim: 'Sair');
    if (sim && mounted) await _fazer('conta', (e) => e.sair());
  }

  Future<void> _excluir() async {
    final sim = await perguntar(
      context,
      titulo: 'Excluir a sua conta do app?',
      texto: 'Saem o Mister de todos os seus celulares, o seu aceite e os seus ajustes. Isso não volta atrás.\n\n'
          'Continuam: a conversa com o Mister no WhatsApp, o seu acesso ao Regem e os dados da loja.',
      sim: 'Excluir a minha conta do app',
    );
    if (sim && mounted) await _fazer('conta', (e) => e.excluirConta());
  }

  Future<void> _digital(bool ligar) async {
    final estado = EstadoDoApp.agora(context);
    setState(() => _erro = null);
    if (!ligar) return estado.desligarDigital();
    final r = await estado.ligarDigital();
    if (!mounted || r == RespostaDaDigital.reconheceu) return;
    setState(() => _erro = (onde: 'digital', frase: r == RespostaDaDigital.semDigital ? 'Este celular não tem digital nem rosto cadastrado.' : 'Não reconheci. A digital continua desligada.'));
  }

  Future<void> _lojaAoAbrir(Eu eu) async {
    final escolhida = await abrirFolha<({String? id})>(
      context,
      (f) => Folha(
        titulo: 'Loja ao abrir',
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          for (final (id, nome) in [(null, 'A última que usei'), if (eu.podeJuntar) (kTodas, eu.nomeDeTodas), for (final l in eu.lojas) (l.id, l.nome)])
            Opcao(titulo: nome, escolhida: eu.ajustes.lojaAoAbrir == id, aoTocar: () => Navigator.of(f).pop((id: id))),
        ]),
      ),
    );
    if (escolhida == null || !mounted) return;
    await _fazer('lojas', (e) => e.mudarAjustes({'lojaAoAbrir': escolhida.id}));
  }

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final eu = estado.eu;
    if (eu == null) return const Scaffold(body: SizedBox.shrink());
    final c = context.cores;
    final livre = _indo == null && !estado.semInternet;
    final a = eu.ajustes;
    return Scaffold(
      body: Column(children: [
        const TopoDaTela('Eu'),
        Expanded(
          child: SafeArea(
            top: false,
            child: ListView(padding: const EdgeInsets.fromLTRB(14, 12, 14, 24), children: [
              if (estado.semInternet) const Padding(padding: EdgeInsets.only(bottom: 12), child: Recado(icone: Icons.wifi_off, tom: Tom.aviso, titulo: 'Sem internet', texto: 'Os ajustes voltam com a internet.')),
              Cartao(
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  Text(eu.nome, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
                  Text([if (eu.nivelNome.isNotEmpty) eu.nivelNome, eu.empresa].join(' · '), style: TextStyle(fontSize: 14.5, color: c.tinta2)),
                  if (estado.empresas.length > 1) ...[
                    const SizedBox(height: 10),
                    OutlinedButton(onPressed: estado.escolherEmpresa, child: const Text('Trocar de empresa', textAlign: TextAlign.center)),
                  ],
                ]),
              ),
              if (eu.pinPendente)
                const Padding(
                  padding: EdgeInsets.only(top: 12),
                  child: Recado(
                    icone: Icons.lock_outline,
                    tom: Tom.info,
                    titulo: 'Falta criar o seu PIN de aprovação.',
                    texto: 'Sem ele, você vê e pergunta, mas não autoriza por aqui. Crie no Regem, em Mister › Pessoas.',
                  ),
                ),
              if (!eu.umaLojaSo)
                _Grupo('Lojas', erro: _erroEm('lojas'), children: [
                  LinhaTocavel(
                    titulo: 'Loja ao abrir',
                    detalhe: a.lojaAoAbrir == null || !eu.temLoja(a.lojaAoAbrir) ? 'A última que usei' : eu.nomeDaLoja(a.lojaAoAbrir!),
                    fim: const Icon(Icons.chevron_right),
                    aoTocar: livre ? () => _lojaAoAbrir(eu) : null,
                  ),
                  const Divider(),
                  const SizedBox(height: 10),
                  Text('Favoritas', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: c.tinta2)),
                  for (final l in eu.lojas)
                    _Chave(
                      l.nome,
                      ligada: a.favoritas.contains(l.id),
                      aoMudar: livre ? (v) => _fazer('lojas', (e) => e.mudarAjustes({'favoritas': [for (final f in a.favoritas) if (f != l.id) f, if (v) l.id]})) : null,
                    ),
                ]),
              _Grupo('Aparência', erro: _erroEm('aparencia'), children: [
                for (final (id, nome) in const [('celular', 'Igual ao celular'), ('claro', 'Claro'), ('escuro', 'Escuro')])
                  Opcao(titulo: nome, escolhida: a.tema == id, aoTocar: livre ? () => _fazer('aparencia', (e) => e.mudarAjustes({'tema': id})) : null),
                const Divider(),
                const SizedBox(height: 10),
                Text('Tamanho da letra', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: c.tinta2)),
                for (final (id, nome) in const [('normal', 'Normal'), ('grande', 'Grande'), ('maior', 'Maior')])
                  Opcao(titulo: nome, escolhida: a.letra == id, aoTocar: livre ? () => _fazer('aparencia', (e) => e.mudarAjustes({'letra': id})) : null),
              ]),
              _Grupo('Entrar no app', erro: _erroEm('digital'), children: [
                _Chave(
                  'Entrar com a digital ou o rosto',
                  detalhe: _temDigital == false && !estado.cofre.digital ? 'Cadastre a digital ou o rosto no celular para ligar.' : 'O app pede ao abrir e depois de 5 minutos fora dele.',
                  ligada: estado.cofre.digital,
                  aoMudar: _temDigital == false && !estado.cofre.digital ? null : _digital,
                ),
              ]),
              _Grupo('Os seus celulares', erro: _erroEm('celulares'), children: [
                if (_celulares == null)
                  _erroDosCelulares == null
                      ? const Lendo(linhas: 2, oQue: 'Lendo os seus celulares')
                      : NaoLi('Não consegui ler os seus celulares.', motivo: _erroDosCelulares, aoTentar: () {
                          setState(() => _erroDosCelulares = null);
                          _lerCelulares();
                        })
                else
                  for (final x in _celulares!) _LinhaDoCelular(x, aoDesligar: livre && !x.este ? () => _desligar(x) : null),
              ]),
              _Grupo('Ajuda e privacidade', children: [
                const Align(alignment: Alignment.centerLeft, child: LinkDaPolitica()),
                if (eu.suporteUrl != null && Uri.tryParse(eu.suporteUrl!)?.scheme == 'https')
                  Align(
                    alignment: Alignment.centerLeft,
                    child: TextButton(onPressed: () => abrirEndereco(context, Uri.parse(eu.suporteUrl!)), child: const Text('Falar com o suporte', style: TextStyle(decoration: TextDecoration.underline))),
                  ),
                Text('O PIN do Mister só confirma ação: não abre o app.', style: TextStyle(fontSize: 14, color: c.tinta2)),
                Text('Versão ${kVersao.split('+').first}', style: TextStyle(fontSize: 14, color: c.tinta2)),
              ]),
              _Grupo('Conta', erro: _erroEm('conta'), children: [
                OutlinedButton(onPressed: livre ? _sair : null, child: const Text('Sair deste celular', textAlign: TextAlign.center)),
                const SizedBox(height: 8),
                TextButton(
                  onPressed: livre ? _excluir : null,
                  style: TextButton.styleFrom(foregroundColor: c.erro),
                  child: const Text('Excluir a minha conta do app', textAlign: TextAlign.center),
                ),
              ]),
            ]),
          ),
        ),
      ]),
    );
  }

  String? _erroEm(String onde) => _erro?.onde == onde ? _erro!.frase : null;
}

class _Grupo extends StatelessWidget {
  final String titulo;
  final String? erro;
  final List<Widget> children;
  const _Grupo(this.titulo, {this.erro, required this.children});

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(top: 12),
        child: Cartao(
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            AltoDoCartao(titulo),
            const SizedBox(height: 8),
            ...children,
            if (erro != null) Padding(padding: const EdgeInsets.only(top: 8), child: Recado(icone: Icons.error_outline, tom: Tom.erro, titulo: erro!)),
          ]),
        ),
      );
}

/// Liga e desliga, com a linha inteira tocável.
class _Chave extends StatelessWidget {
  final String titulo;
  final String? detalhe;
  final bool ligada;
  final ValueChanged<bool>? aoMudar;
  const _Chave(this.titulo, {this.detalhe, required this.ligada, required this.aoMudar});

  @override
  Widget build(BuildContext context) => MergeSemantics(
        child: LinhaTocavel(
          titulo: titulo,
          detalhe: detalhe,
          aoTocar: aoMudar == null ? null : () => aoMudar!(!ligada),
          fim: Switch(value: ligada, onChanged: aoMudar),
        ),
      );
}

class _LinhaDoCelular extends StatelessWidget {
  final CelularLigado x;
  final VoidCallback? aoDesligar;
  const _LinhaDoCelular(this.x, {required this.aoDesligar});

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(x.nome, style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w600)),
          Text(
            [if (x.desde != null) 'Ligado ${diaDe(x.desde!)}', if (x.usadoEm != null) 'usado ${instanteEscrito(x.usadoEm)}'].join(' · '),
            style: TextStyle(fontSize: 13.5, color: context.cores.tinta2),
          ),
          if (x.este)
            const Padding(padding: EdgeInsets.only(top: 4), child: Selo('Este celular', tom: Tom.ok, icone: Icons.check))
          else
            TextButton(onPressed: aoDesligar, child: Text('Desligar', semanticsLabel: 'Desligar o ${x.nome}')),
        ]),
      );
}
