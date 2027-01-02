import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../conversa.dart';
import '../conversa_regras.dart';
import '../escrita.dart';
import '../estado.dart';
import '../modelo.dart';
import '../tema.dart';
import '../widgets/folha.dart';
import '../widgets/pecas.dart';
import 'conversa.dart';
import 'eu.dart';

// A MOLDURA (versão 3 do protótipo): no alto, a empresa, a loja em uso e "Eu"; embaixo, a troca que dá para desfazer, as sugestões, o
// "Aqui", a barra "Pedir ao Mister" e os dois espaços.

/// O alto da tela: a empresa em letra pequena, a loja em uso (que abre a escolha) e a entrada para "Eu".
class TopoDoApp extends StatelessWidget {
  const TopoDoApp({super.key});

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final c = context.cores;
    final eu = estado.eu;
    if (eu == null) return const SizedBox.shrink();
    final nome = Text(estado.nomeDaLoja, style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: c.tinta));
    return Material(
      color: c.topo,
      shape: Border(bottom: BorderSide(color: c.linha)),
      child: SafeArea(
        bottom: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 6, 8, 6),
          child: Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                Text(eu.empresa, maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 13, color: c.tinta2)),
                if (eu.umaLojaSo)
                  Padding(padding: const EdgeInsets.only(bottom: 4), child: nome)
                else
                  Semantics(
                    button: true,
                    label: 'Loja em uso: ${estado.nomeDaLoja}. Trocar',
                    excludeSemantics: true,
                    onTap: () => escolherLoja(context),
                    child: InkWell(
                      onTap: () => escolherLoja(context),
                      borderRadius: BorderRadius.circular(10),
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(minHeight: 48),
                        child: Row(mainAxisSize: MainAxisSize.min, children: [Flexible(child: nome), Icon(Icons.expand_more, color: c.tinta)]),
                      ),
                    ),
                  ),
              ]),
            ),
            IconButton(
              tooltip: 'Eu: ajustes e conta',
              onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const TelaEu())),
              icon: CircleAvatar(
                radius: 18,
                backgroundColor: c.eu,
                child: FittedBox(child: Padding(padding: const EdgeInsets.all(6), child: Text(_iniciais(eu.nome), style: TextStyle(fontWeight: FontWeight.w800, color: c.euTinta)))),
              ),
            ),
          ]),
        ),
      ),
    );
  }

  static String _iniciais(String nome) {
    final p = nome.trim().split(RegExp(r'\s+')).where((x) => x.isNotEmpty).toList();
    if (p.isEmpty) return 'Eu';
    return (p.length == 1 ? p.first.substring(0, 1) : '${p.first[0]}${p.last[0]}').toUpperCase();
  }
}

/// A folha "Escolher a loja": as favoritas primeiro, e a busca quando são muitas.
Future<void> escolherLoja(BuildContext context) => abrirFolha<void>(context, (_) => const _FolhaDaLoja());

class _FolhaDaLoja extends StatefulWidget {
  const _FolhaDaLoja();

  @override
  State<_FolhaDaLoja> createState() => _FolhaDaLojaState();
}

class _FolhaDaLojaState extends State<_FolhaDaLoja> {
  final _busca = TextEditingController();

  @override
  void dispose() {
    _busca.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final eu = estado.eu;
    if (eu == null) return const SizedBox.shrink();
    final b = paraBuscar(_busca.text);
    bool casa(String nome) => b.isEmpty || paraBuscar(nome).contains(b);
    final favoritas = [for (final l in eu.lojas) if (eu.ajustes.favoritas.contains(l.id) && casa(l.nome)) l];
    final outras = [for (final l in eu.lojas) if (!eu.ajustes.favoritas.contains(l.id) && casa(l.nome)) l];
    Widget opcao(String id, String nome) => Opcao(
          titulo: nome,
          escolhida: estado.loja == id,
          aoTocar: () {
            Navigator.of(context).pop();
            estado.trocarLoja(id);
          },
        );
    Widget grupo(String t) => Padding(
          padding: const EdgeInsets.only(top: 12, bottom: 2),
          child: Semantics(header: true, child: Text(t, style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w800, color: context.cores.tinta2))),
        );
    return Folha(
      titulo: 'Escolher a loja',
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (eu.lojas.length > 6)
          TextField(
            controller: _busca,
            onChanged: (_) => setState(() {}),
            decoration: const InputDecoration(labelText: 'Buscar loja', prefixIcon: Icon(Icons.search)),
          ),
        if (eu.podeJuntar && casa(eu.nomeDeTodas)) opcao(kTodas, eu.nomeDeTodas),
        if (favoritas.isNotEmpty) ...[grupo('Favoritas'), for (final l in favoritas) opcao(l.id, l.nome)],
        if (favoritas.isNotEmpty && outras.isNotEmpty) grupo('As outras'),
        for (final l in outras) opcao(l.id, l.nome),
        if (favoritas.isEmpty && outras.isEmpty) ...[
          const SizedBox(height: 12),
          Recado(
            icone: Icons.search_off,
            titulo: 'Nenhuma loja com esse nome.',
            acao: 'Limpar a busca',
            aoAgir: () => setState(_busca.clear),
          ),
        ],
      ]),
    );
  }
}

/// "Agora você está na Loja Norte." com "Desfazer". Fica até a próxima troca ou até a pessoa fechar.
class FaixaDaTroca extends StatelessWidget {
  const FaixaDaTroca({super.key});

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final t = estado.troca, eu = estado.eu;
    if (t == null || eu == null) return const SizedBox.shrink();
    final c = context.cores;
    final frase = t.para == kTodas
        ? (eu.nivel == 'presidente' ? 'Agora você vê todas as lojas.' : 'Agora você vê ${eu.nomeDeTodas.toLowerCase()}.')
        : 'Agora você está na ${eu.nomeDaLoja(t.para)}.';
    return Semantics(
      liveRegion: true,
      container: true,
      child: Container(
        margin: const EdgeInsets.only(bottom: 6),
        padding: const EdgeInsets.only(left: 12),
        decoration: BoxDecoration(color: c.eu, borderRadius: BorderRadius.circular(12)),
        child: Row(children: [
          Expanded(
            child: Wrap(crossAxisAlignment: WrapCrossAlignment.center, spacing: 6, children: [
              Padding(padding: const EdgeInsets.symmetric(vertical: 6), child: Text(frase, style: TextStyle(fontSize: 14.5, color: c.euTinta))),
              TextButton(
                onPressed: estado.desfazerTroca,
                style: TextButton.styleFrom(foregroundColor: c.euTinta),
                child: const Text('Desfazer', style: TextStyle(decoration: TextDecoration.underline)),
              ),
            ]),
          ),
          IconButton(tooltip: 'Fechar este aviso', onPressed: estado.fecharATroca, icon: Icon(Icons.close, size: 20, color: c.euTinta)),
        ]),
      ),
    );
  }
}

/// "Aqui: Loja Centro": a loja que vai com o pedido. Quem vê todas pode tirar, e o pedido vale para a empresa toda.
class ChipAqui extends StatelessWidget {
  const ChipAqui({super.key});

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final eu = estado.eu;
    if (eu == null) return const SizedBox.shrink();
    final c = context.cores;
    final paraTodas = estado.lojaDoPedido == kTodas && eu.podeJuntar;
    final podeTirar = eu.podeJuntar && estado.loja != kTodas;
    return Row(children: [
      Flexible(
        child: Text.rich(
          TextSpan(children: [
            TextSpan(text: paraTodas ? 'Vale para ' : 'Aqui: ', style: const TextStyle(fontWeight: FontWeight.w800)),
            TextSpan(text: paraTodas ? (eu.nivel == 'presidente' ? 'a empresa toda' : eu.nomeDeTodas.toLowerCase()) : estado.nomeDaLoja),
          ]),
          style: TextStyle(fontSize: 14, color: c.tinta),
        ),
      ),
      if (podeTirar)
        IconButton(
          tooltip: paraTodas ? 'Voltar o Aqui para ${estado.nomeDaLoja}' : 'Tirar o Aqui: o pedido passa a valer para a empresa toda',
          icon: Icon(paraTodas ? Icons.undo : Icons.close, size: 18, color: c.tinta2),
          onPressed: () => estado.mudarOAqui(!paraTodas),
        )
      else
        const SizedBox(height: 32),
    ]);
  }
}

/// A parte de baixo de toda tela: a barra que pede ao Mister e, no Início e em Lojas, os espaços.
class BaseDoMister extends StatelessWidget {
  final bool comEspacos;
  const BaseDoMister({super.key, this.comEspacos = false});

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final c = context.cores;
    final grande = letraGrande(context);
    return Material(
      color: c.topo,
      shape: Border(top: BorderSide(color: c.linha)),
      child: SafeArea(
        top: false,
        child: MeiaTela(
          margem: const EdgeInsets.fromLTRB(12, 8, 12, 0),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            const FaixaDaTroca(),
            // Com a letra muito grande as sugestões e o "Aqui" tomariam metade da tela: aí eles ficam só dentro de "Pedir ao Mister".
            if (comEspacos && !grande && estado.sugestoes.isNotEmpty)
              Wrap(spacing: 8, children: [for (final s in estado.sugestoes.take(2)) _Sugestao(s, aoTocar: () => mandarAoMister(context, s))]),
            if (!grande) const ChipAqui(),
            _Barra(aoTocar: () => pedirAoMister(context)),
            if (comEspacos) const _Espacos() else const SizedBox(height: 10),
          ]),
        ),
      ),
    );
  }
}

/// O que fica preso embaixo nunca passa de pouco mais da metade do que sobra da tela (sem o teclado): acima disso ele rola, com o fim à vista.
class MeiaTela extends StatelessWidget {
  final EdgeInsets margem;
  final Widget child;
  const MeiaTela({super.key, required this.margem, required this.child});

  @override
  Widget build(BuildContext context) => ConstrainedBox(
        constraints: BoxConstraints(maxHeight: (MediaQuery.sizeOf(context).height - MediaQuery.viewInsetsOf(context).bottom) * 0.55),
        child: SingleChildScrollView(reverse: true, padding: margem, child: child),
      );
}

class _Barra extends StatelessWidget {
  final VoidCallback aoTocar;
  const _Barra({required this.aoTocar});

  @override
  Widget build(BuildContext context) {
    final c = context.cores;
    return Semantics(
      button: true,
      label: 'Pedir ao Mister',
      excludeSemantics: true,
      onTap: aoTocar,
      child: InkWell(
        onTap: aoTocar,
        borderRadius: BorderRadius.circular(24),
        child: Container(
          constraints: const BoxConstraints(minHeight: 48),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
          decoration: BoxDecoration(color: c.campo, borderRadius: BorderRadius.circular(24), border: Border.all(color: c.linha2)),
          child: Row(children: [
            Expanded(child: Text('Pedir ao Mister…', style: TextStyle(fontSize: 15.5, color: c.tinta2))),
            Icon(Icons.auto_awesome, size: 20, color: c.ouroTexto),
          ]),
        ),
      ),
    );
  }
}

class _Sugestao extends StatelessWidget {
  final String texto;
  final VoidCallback aoTocar;
  const _Sugestao(this.texto, {required this.aoTocar});

  @override
  Widget build(BuildContext context) => ActionChip(
        label: Text(texto, style: TextStyle(fontSize: 13.5, letterSpacing: 0, fontWeight: FontWeight.w600, color: context.cores.ouroTexto)),
        labelPadding: const EdgeInsets.symmetric(horizontal: 3), // as duas numa linha só no celular comum
        onPressed: aoTocar,
        materialTapTargetSize: MaterialTapTargetSize.padded,
        backgroundColor: context.cores.ouroFundo,
        side: BorderSide(color: context.cores.ouro),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
      );
}

class _Espacos extends StatelessWidget {
  const _Espacos();

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final c = context.cores;
    Widget espaco(Espaco e, String nome, IconData icone, IconData cheio) {
      final aqui = estado.espaco == e;
      return Expanded(
        child: Semantics(
          button: true,
          selected: aqui,
          label: nome,
          excludeSemantics: true,
          onTap: () => estado.irPara(e),
          child: InkWell(
            onTap: () => estado.irPara(e),
            borderRadius: BorderRadius.circular(14),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 3),
                  decoration: BoxDecoration(color: aqui ? c.ouroFundo : null, borderRadius: BorderRadius.circular(14), border: Border.all(color: aqui ? c.ouro : Colors.transparent)),
                  child: Icon(aqui ? cheio : icone, size: 22, color: aqui ? c.ouroTexto : c.tinta2),
                ),
                const SizedBox(height: 2),
                Text(nome, style: TextStyle(fontSize: 13, fontWeight: aqui ? FontWeight.w800 : FontWeight.w600, color: aqui ? c.tinta : c.tinta2)),
              ]),
            ),
          ),
        ),
      );
    }

    return Row(children: [
      espaco(Espaco.inicio, 'Início', Icons.home_outlined, Icons.home),
      espaco(Espaco.lojas, 'Lojas', Icons.storefront_outlined, Icons.storefront),
    ]);
  }
}

/// Manda o pedido com a loja do "Aqui" e abre a conversa, onde a resposta chega.
void mandarAoMister(BuildContext context, String texto, {Assunto? sobre}) {
  final estado = EstadoDoApp.agora(context);
  final conversa = estado.conversa, eu = estado.eu;
  if (conversa == null || eu == null || texto.trim().isEmpty) return;
  final loja = estado.lojaDoPedido;
  unawaited(conversa.mandar(texto, loja: loja, nomeDaLoja: eu.nomeDaLoja(loja), sobre: sobre));
  if (estado.valeParaTodas) estado.mudarOAqui(false); // valeu para este pedido
  abrirConversa(context);
}

/// A folha "Pedir ao Mister": o campo, as sugestões, a loja com esse nome e a conversa inteira.
Future<void> pedirAoMister(BuildContext context) async {
  // O que a folha decide só acontece depois de ela fechar: a conversa abre no lugar dela, não por cima.
  final depois = await abrirFolha<void Function(BuildContext)>(context, (_) => const _FolhaDoPedido());
  if (depois != null && context.mounted) depois(context);
}

class _FolhaDoPedido extends StatefulWidget {
  const _FolhaDoPedido();

  @override
  State<_FolhaDoPedido> createState() => _FolhaDoPedidoState();
}

class _FolhaDoPedidoState extends State<_FolhaDoPedido> {
  final _campo = TextEditingController();

  @override
  void dispose() {
    _campo.dispose();
    super.dispose();
  }

  void _mandar(String t) {
    final texto = t.trim();
    if (texto.isEmpty || texto.length > kLetrasPorMensagem) return;
    Navigator.of(context).pop((BuildContext c) => mandarAoMister(c, texto));
  }

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final eu = estado.eu;
    if (eu == null) return const SizedBox.shrink();
    final t = _campo.text.trim();
    final b = paraBuscar(t);
    final lojas = b.length < 3 ? const <Loja>[] : [for (final l in eu.lojas) if (l.id != estado.loja && (paraBuscar(l.nome).contains(b) || b.contains(paraBuscar(l.nome)))) l].take(3);
    return Folha(
      titulo: 'Pedir ao Mister',
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        const ChipAqui(),
        TextField(
          controller: _campo,
          autofocus: true,
          minLines: 1,
          maxLines: 5,
          maxLength: kLetrasPorMensagem,
          buildCounter: contadorDeLetras,
          textCapitalization: TextCapitalization.sentences,
          textInputAction: TextInputAction.send,
          onChanged: (_) => setState(() {}),
          onSubmitted: _mandar,
          decoration: const InputDecoration(label: RotuloQueCabe('Pedir ao Mister'), hintText: 'Pergunte sobre hoje…'),
        ),
        const SizedBox(height: 10),
        FilledButton.icon(onPressed: t.isEmpty ? null : () => _mandar(t), icon: const Icon(Icons.send), label: const Text('Mandar ao Mister')),
        for (final l in lojas)
          LinhaTocavel(
            icone: Icons.storefront_outlined,
            titulo: 'Trocar para a ${l.nome}',
            detalhe: 'Muda a loja em uso',
            aoTocar: () => Navigator.of(context).pop((BuildContext _) => estado.trocarLoja(l.id)),
          ),
        if (t.isEmpty) ...[
          const SizedBox(height: 10),
          for (final s in estado.sugestoes.isEmpty ? kPerguntasProntas : estado.sugestoes)
            LinhaTocavel(icone: Icons.auto_awesome_outlined, titulo: s, aoTocar: () => _mandar(s)),
        ],
        const Divider(height: 20),
        LinhaTocavel(
          icone: Icons.forum_outlined,
          titulo: 'Ver a conversa',
          detalhe: 'O que você pediu e o que o Mister respondeu',
          fim: const Icon(Icons.chevron_right),
          aoTocar: () => Navigator.of(context).pop((BuildContext c) => abrirConversa(c)),
        ),
      ]),
    );
  }
}

/// A contagem das letras só aparece quando o limite está perto.
Widget? contadorDeLetras(BuildContext context, {required int currentLength, required bool isFocused, required int? maxLength}) {
  final faltam = (maxLength ?? 0) - currentLength;
  return faltam > 100 ? null : Text('Faltam $faltam letras', style: TextStyle(fontSize: 13, color: context.cores.tinta2));
}
