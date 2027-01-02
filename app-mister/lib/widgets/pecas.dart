import 'dart:math';

import 'package:material_ui/material_ui.dart';

import '../porta.dart';
import '../tema.dart';

// AS PEÇAS que se repetem em toda tela: o cartão, o selo, o esqueleto de quem está lendo, o vazio, o erro com "Tentar de novo".

/// A letra está muito grande (mais de 140%): o que se repete na tela sai, para sobrar lugar ao que importa.
bool letraGrande(BuildContext context) => MediaQuery.textScalerOf(context).scale(10) > 14;

enum Tom { neutro, ok, aviso, erro, info, ouro }

extension CorDoTom on Cores {
  ({Color tinta, Color fundo}) doTom(Tom t) => switch (t) {
        Tom.neutro => (tinta: tinta2, fundo: cartao2),
        Tom.ok => (tinta: ok, fundo: okFundo),
        Tom.aviso => (tinta: aviso, fundo: avisoFundo),
        Tom.erro => (tinta: erro, fundo: erroFundo),
        Tom.info => (tinta: info, fundo: infoFundo),
        Tom.ouro => (tinta: ouroTexto, fundo: ouroFundo),
      };
}

/// Um selo pequeno: a situação escrita, com a cor ao lado. O nome comprido quebra a linha, nunca é cortado.
class Selo extends StatelessWidget {
  final String texto;
  final Tom tom;
  final IconData? icone;
  const Selo(this.texto, {super.key, this.tom = Tom.neutro, this.icone});

  @override
  Widget build(BuildContext context) {
    final c = context.cores.doTom(tom);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(color: c.fundo, borderRadius: BorderRadius.circular(8), border: Border.all(color: c.tinta.withValues(alpha: 0.25))),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        if (icone != null) Padding(padding: const EdgeInsets.only(right: 4), child: Icon(icone, size: 15, color: c.tinta)),
        Flexible(child: Text(texto, style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: c.tinta))),
      ]),
    );
  }
}

/// O cartão branco do Início e das listas.
class Cartao extends StatelessWidget {
  final Widget child;
  final VoidCallback? aoTocar;
  final EdgeInsets margem;
  final Color? borda;
  const Cartao({super.key, required this.child, this.aoTocar, this.margem = const EdgeInsets.all(16), this.borda});

  @override
  Widget build(BuildContext context) {
    final c = context.cores;
    final forma = RoundedRectangleBorder(borderRadius: BorderRadius.circular(kRaio), side: BorderSide(color: borda ?? c.linha, width: borda == null ? 1 : 2));
    return Material(
      color: c.cartao,
      shape: forma,
      clipBehavior: Clip.antiAlias,
      child: aoTocar == null ? Padding(padding: margem, child: child) : InkWell(onTap: aoTocar, customBorder: forma, child: Padding(padding: margem, child: child)),
    );
  }
}

/// O alto de um cartão: o nome dele e a hora da leitura, que desce de linha quando os dois não cabem.
class AltoDoCartao extends StatelessWidget {
  final String titulo;
  final String? lido;
  const AltoDoCartao(this.titulo, {super.key, this.lido});

  @override
  Widget build(BuildContext context) => Wrap(
        alignment: WrapAlignment.spaceBetween,
        crossAxisAlignment: WrapCrossAlignment.center,
        spacing: 10,
        runSpacing: 2,
        children: [
          Semantics(header: true, child: Text(titulo, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800))),
          if (lido != null) Text(lido!, style: TextStyle(fontSize: 13, color: context.cores.tinta2)),
        ],
      );
}

/// As barras cinzas de quem ainda está lendo. Paradas: nada pisca para quem pediu menos movimento.
class Lendo extends StatelessWidget {
  final int linhas;
  final String oQue;
  const Lendo({super.key, this.linhas = 3, this.oQue = 'Lendo'});

  @override
  Widget build(BuildContext context) => Semantics(
        label: oQue,
        liveRegion: true,
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          for (var i = 0; i < linhas; i++)
            FractionallySizedBox(
              widthFactor: i.isEven ? 0.55 : 0.9,
              child: Container(
                height: 16,
                margin: const EdgeInsets.symmetric(vertical: 6),
                decoration: BoxDecoration(color: context.cores.esqueleto, borderRadius: BorderRadius.circular(8)),
              ),
            ),
        ]),
      );
}

/// Um estado escrito: o ícone, a frase, o que ela quer dizer e, quando há, o que fazer.
class Recado extends StatelessWidget {
  final IconData icone;
  final String titulo;
  final String? texto;
  final Tom tom;
  final String? acao;
  final VoidCallback? aoAgir;
  const Recado({super.key, required this.icone, required this.titulo, this.texto, this.tom = Tom.neutro, this.acao, this.aoAgir});

  @override
  Widget build(BuildContext context) {
    final cores = context.cores;
    final c = cores.doTom(tom);
    return Semantics(
      container: true,
      liveRegion: tom != Tom.neutro,
      child: Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: c.fundo, borderRadius: BorderRadius.circular(12)),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Icon(icone, size: 22, color: c.tinta),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(titulo, style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700, color: cores.tinta)),
              if (texto != null) Padding(padding: const EdgeInsets.only(top: 2), child: Text(texto!, style: TextStyle(fontSize: 14, color: cores.tinta))),
              if (acao != null) Padding(padding: const EdgeInsets.only(top: 10), child: OutlinedButton(onPressed: aoAgir, child: Text(acao!))),
            ]),
          ),
        ]),
      ),
    );
  }
}

/// "Não consegui ler": nunca quer dizer que não há nada.
class NaoLi extends StatelessWidget {
  final String titulo;
  final Recusa? motivo;
  final String? texto;
  final VoidCallback? aoTentar;
  const NaoLi(this.titulo, {super.key, this.motivo, this.texto, this.aoTentar});

  @override
  Widget build(BuildContext context) => Recado(
        icone: (motivo?.semInternet ?? false) ? Icons.wifi_off : Icons.error_outline,
        tom: Tom.aviso,
        titulo: titulo,
        texto: [?motivo?.frase, ?texto].join(' '),
        acao: aoTentar == null ? null : 'Tentar de novo',
        aoAgir: aoTentar,
      );
}

/// O aviso de que a tela mostra uma leitura antiga.
class FaixaSemInternet extends StatelessWidget {
  final String? lido;
  const FaixaSemInternet({super.key, this.lido});

  @override
  Widget build(BuildContext context) => Recado(
        icone: Icons.wifi_off,
        tom: Tom.aviso,
        titulo: 'Sem internet',
        texto: lido == null ? 'As ações voltam com a internet.' : 'Mostrando o que foi $lido. As ações voltam com a internet.',
      );
}

/// Um botão que espera: enquanto o pedido vai e volta, ele diz o que está fazendo e não aceita outro toque.
class BotaoQueEspera extends StatefulWidget {
  final String texto, fazendo;
  final Future<void> Function()? aoTocar;
  final bool principal;
  const BotaoQueEspera(this.texto, {super.key, required this.aoTocar, this.fazendo = 'Um instante…', this.principal = true});

  @override
  State<BotaoQueEspera> createState() => _BotaoQueEsperaState();
}

class _BotaoQueEsperaState extends State<BotaoQueEspera> {
  bool _indo = false;

  Future<void> _tocar() async {
    if (_indo) return;
    setState(() => _indo = true);
    try {
      await widget.aoTocar!();
    } finally {
      if (mounted) setState(() => _indo = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final filho = Text(_indo ? widget.fazendo : widget.texto, textAlign: TextAlign.center);
    final aoTocar = widget.aoTocar == null || _indo ? null : _tocar;
    return widget.principal ? FilledButton(onPressed: aoTocar, child: filho) : OutlinedButton(onPressed: aoTocar, child: filho);
  }
}

/// O rótulo de um campo: com a letra muito grande ele encolhe até caber, em vez de terminar em reticências.
class RotuloQueCabe extends StatelessWidget {
  final String texto;
  const RotuloQueCabe(this.texto, {super.key});

  @override
  Widget build(BuildContext context) => FittedBox(fit: BoxFit.scaleDown, alignment: Alignment.centerLeft, child: Text(texto));
}

/// Um texto que nunca parte uma palavra no meio: se a maior não cabe numa linha (letra muito grande em celular estreito), a letra diminui só até
/// ela caber.
class TextoInteiro extends StatelessWidget {
  final String texto;
  final TextStyle style;
  const TextoInteiro(this.texto, {super.key, required this.style});

  @override
  Widget build(BuildContext context) {
    if (!letraGrande(context)) return Text(texto, style: style);
    return LayoutBuilder(builder: (context, espaco) {
      final estilo = DefaultTextStyle.of(context).style.merge(style);
      var maior = 0.0;
      for (final palavra in texto.split(RegExp('[ \n]'))) {
        final p = TextPainter(text: TextSpan(text: palavra, style: estilo), textDirection: TextDirection.ltr, textScaler: MediaQuery.textScalerOf(context))..layout();
        maior = max(maior, p.width);
        p.dispose();
      }
      return Text(texto, style: maior <= espaco.maxWidth ? estilo : estilo.copyWith(fontSize: estilo.fontSize! * espaco.maxWidth / maior * 0.97));
    });
  }
}

/// Uma linha tocável das folhas e das listas: o ícone, o nome, o que ela faz.
class LinhaTocavel extends StatelessWidget {
  final IconData? icone;
  final String titulo;
  final String? detalhe;
  final VoidCallback? aoTocar;
  final Widget? fim;
  final bool escolhida;
  const LinhaTocavel({super.key, this.icone, required this.titulo, this.detalhe, required this.aoTocar, this.fim, this.escolhida = false});

  @override
  Widget build(BuildContext context) {
    final c = context.cores;
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: aoTocar,
        borderRadius: BorderRadius.circular(12),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 52),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 8),
            child: Row(children: [
              if (icone != null) Padding(padding: const EdgeInsets.only(right: 12), child: Icon(icone, size: 22, color: c.tinta2)),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                  TextoInteiro(titulo, style: TextStyle(fontSize: 15.5, fontWeight: escolhida ? FontWeight.w800 : FontWeight.w600, color: aoTocar == null ? c.tinta2 : c.tinta)),
                  if (detalhe != null) TextoInteiro(detalhe!, style: TextStyle(fontSize: 13.5, color: c.tinta2)),
                ]),
              ),
              if (fim != null) Padding(padding: const EdgeInsets.only(left: 8), child: fim),
            ]),
          ),
        ),
      ),
    );
  }
}

/// Uma opção entre várias (a loja, o tema, a letra): a escolhida leva o certo, não só a cor.
class Opcao extends StatelessWidget {
  final String titulo;
  final String? detalhe;
  final bool escolhida;
  final VoidCallback? aoTocar;
  final Widget? fim;
  const Opcao({super.key, required this.titulo, this.detalhe, required this.escolhida, required this.aoTocar, this.fim});

  @override
  Widget build(BuildContext context) {
    final c = context.cores;
    return Semantics(
      inMutuallyExclusiveGroup: true,
      checked: escolhida,
      button: true,
      child: LinhaTocavel(
        icone: escolhida ? Icons.radio_button_checked : Icons.radio_button_unchecked,
        titulo: titulo,
        detalhe: detalhe,
        escolhida: escolhida,
        aoTocar: aoTocar,
        fim: fim ?? (escolhida ? Icon(Icons.check, color: c.ok, size: 22) : null),
      ),
    );
  }
}

/// Um filtro tocável (a situação, a loja): o escolhido fica cheio e com o certo.
class Pilula extends StatelessWidget {
  final String texto;
  final bool escolhida;
  final VoidCallback? aoTocar;
  const Pilula(this.texto, {super.key, required this.escolhida, required this.aoTocar});

  @override
  Widget build(BuildContext context) {
    final c = context.cores;
    return Semantics(
      button: true,
      selected: escolhida,
      child: InkWell(
        onTap: aoTocar,
        borderRadius: BorderRadius.circular(24),
        // O toque tem 48 de altura; o desenho, 36.
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48),
          child: Center(
            widthFactor: 1,
            child: Container(
              constraints: const BoxConstraints(minHeight: 36),
              margin: const EdgeInsets.symmetric(vertical: 3), // com a letra grande, uma linha de botões não encosta na outra
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
              decoration: BoxDecoration(
                color: escolhida ? c.eu : c.cartao,
                borderRadius: BorderRadius.circular(18),
                border: Border.all(color: escolhida ? c.eu : c.linha2),
              ),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                if (escolhida) Padding(padding: const EdgeInsets.only(right: 6), child: Icon(Icons.check, size: 16, color: c.euTinta)),
                Flexible(child: Text(texto, style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: escolhida ? c.euTinta : c.tinta))),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}
