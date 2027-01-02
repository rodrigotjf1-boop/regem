import 'package:material_ui/material_ui.dart';

import '../escrita.dart';
import '../estado.dart';
import '../modelo.dart';
import '../tema.dart';
import '../widgets/pecas.dart';
import 'base.dart';
import 'cartao_para_voce.dart';
import 'lojas.dart';
import 'para_voce.dart';

/// O APP ABERTO: a moldura e o espaço escolhido.
class TelaDentro extends StatelessWidget {
  const TelaDentro({super.key});

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final noInicio = estado.espaco == Espaco.inicio;
    // O voltar do celular sobe um nível: de Lojas para o Início, e só do Início ele sai do app.
    return PopScope(
      canPop: noInicio,
      onPopInvokedWithResult: (saiu, _) => saiu ? null : estado.irPara(Espaco.inicio),
      child: Scaffold(
        body: Column(children: [const TopoDoApp(), Expanded(child: noInicio ? const CorpoDoInicio() : const CorpoDasLojas())]),
        bottomNavigationBar: const BaseDoMister(comEspacos: true),
      ),
    );
  }
}

/// O Início: o que pede a pessoa, as vendas de agora e o caixa.
class CorpoDoInicio extends StatelessWidget {
  const CorpoDoInicio({super.key});

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final leitura = estado.inicio;
    if (leitura == null) return const SizedBox.shrink();
    final i = leitura.dado;
    Future<void> reler() => leitura.ler(estado.loja);
    return RefreshIndicator(
      onRefresh: reler,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 12, 14, 20),
        physics: const AlwaysScrollableScrollPhysics(),
        children: [
          if (estado.semInternet) Padding(padding: const EdgeInsets.only(bottom: 12), child: FaixaSemInternet(lido: i == null ? null : lidoEscrito(i.lidoEm))),
          const _ChipsDasLojas(),
          if (i == null && leitura.erro != null)
            NaoLi('Não consegui ler o Início agora.', motivo: leitura.erro, aoTentar: reler)
          else ...[
            if (i != null && leitura.erro != null && !estado.semInternet)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: NaoLi('Não consegui atualizar agora.', texto: 'O que você vê foi ${lidoEscrito(i.lidoEm)}.', aoTentar: reler),
              ),
            _PedeVoce(i),
            const SizedBox(height: 12),
            CartaoDasVendas(i?.vendas, lido: i?.lidoEm, aoTentar: reler),
            const SizedBox(height: 12),
            _CartaoDoTurno(i?.turno, lido: i?.lidoEm, aoTentar: reler),
            const SizedBox(height: 14),
            Text('Nada some daqui sem você resolver ou dispensar.', textAlign: TextAlign.center, style: TextStyle(fontSize: 13.5, color: context.cores.tinta2)),
          ],
        ],
      ),
    );
  }
}

/// A troca de loja num toque: "Todas", as favoritas (ou as primeiras) e, quando são muitas, a folha inteira.
class _ChipsDasLojas extends StatelessWidget {
  const _ChipsDasLojas();

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final eu = estado.eu;
    if (eu == null || eu.umaLojaSo) return const SizedBox.shrink();
    var mostrar = eu.lojas;
    if (eu.lojas.length > 4) {
      final favoritas = [for (final l in eu.lojas) if (eu.ajustes.favoritas.contains(l.id)) l];
      mostrar = (favoritas.isEmpty ? eu.lojas : favoritas).take(3).toList();
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Semantics(
        label: 'Trocar a loja',
        container: true,
        explicitChildNodes: true,
        child: Wrap(spacing: 8, children: [
          if (eu.podeJuntar) Pilula(eu.nomeDeTodas, escolhida: estado.loja == kTodas, aoTocar: () => estado.trocarLoja(kTodas)),
          for (final l in mostrar) Pilula(l.nome, escolhida: estado.loja == l.id, aoTocar: () => estado.trocarLoja(l.id)),
          if (mostrar.length < eu.lojas.length) Pilula('Ver as ${eu.lojas.length} lojas', escolhida: false, aoTocar: () => escolherLoja(context)),
        ]),
      ),
    );
  }
}

class _PedeVoce extends StatelessWidget {
  final Inicio? i;
  const _PedeVoce(this.i);

  @override
  Widget build(BuildContext context) {
    final i = this.i;
    final c = context.cores;
    return Cartao(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        AltoDoCartao(i == null || i.pedeTotal == 0 ? 'Pede você' : 'Pede você (${i.pedeTotal})', lido: i == null ? null : lidoEscrito(i.lidoEm)),
        const SizedBox(height: 8),
        if (i == null)
          const Lendo(linhas: 4, oQue: 'Lendo o que pede você')
        else if (i.pedeTotal == 0)
          const Recado(
            icone: Icons.check_circle_outline,
            titulo: 'Nada pede você agora.',
            texto: 'Quando uma conta, um envio ou um aviso esperar você, ele aparece aqui.',
          )
        else ...[
          for (final x in i.pede) ...[
            LinhaTocavel(
              icone: x.obrigatorio ? Icons.lock_outline : Icons.radio_button_unchecked,
              titulo: x.titulo,
              detalhe: [if (x.obrigatorio) 'Aviso obrigatório', if (x.ate != null) 'Responder até ${prazoEscrito(x.ate!)}', if (x.loja != null) x.loja!].join(' · '),
              fim: Icon(Icons.chevron_right, color: c.tinta2),
              aoTocar: () => abrirCartao(context, x),
            ),
            const Divider(),
          ],
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton(onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const TelaParaVoce())), child: const Text('Ver tudo')),
          ),
        ],
        if (i != null && i.pedeTotal == 0)
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton(onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const TelaParaVoce())), child: const Text('Ver o que já respondi')),
          ),
      ]),
    );
  }
}

/// As vendas de hoje até agora: o número grande, quantos pedidos e a comparação com o mesmo trecho da semana passada.
class CartaoDasVendas extends StatelessWidget {
  final Vendas? vendas;
  final DateTime? lido;
  final VoidCallback? aoTentar;
  const CartaoDasVendas(this.vendas, {super.key, required this.lido, this.aoTentar});

  @override
  Widget build(BuildContext context) => Cartao(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          AltoDoCartao('Vendas de hoje', lido: lido == null ? null : lidoEscrito(lido!)),
          const SizedBox(height: 8),
          if (vendas == null) const Lendo(oQue: 'Lendo as vendas') else ResumoDasVendas(vendas!, aoTentar: aoTentar),
        ]),
      );
}

String _pedidos(int n) => n == 1 ? '1\u00a0pedido' : '${milhar(n)}\u00a0pedidos';

class ResumoDasVendas extends StatelessWidget {
  final Vendas vendas;
  final VoidCallback? aoTentar;

  /// No cartão de cada loja: o número menor e sem as explicações.
  final bool curto;
  const ResumoDasVendas(this.vendas, {super.key, this.aoTentar, this.curto = false});

  @override
  Widget build(BuildContext context) {
    final v = vendas, c = context.cores;
    final ate = v.ateAsHoras == null ? '' : ' até\u00a0${v.ateAsHoras}';
    Widget numero(String t) => Align(
          alignment: Alignment.centerLeft,
          // O valor nunca quebra nem é cortado: com a letra grande, ele encolhe até caber.
          child: FittedBox(fit: BoxFit.scaleDown, child: Text(t, maxLines: 1, style: TextStyle(fontSize: curto ? 22 : 34, fontWeight: FontWeight.w800, color: c.tinta))),
        );
    Widget linha(String t) => Text(t, style: TextStyle(fontSize: 14.5, color: c.tinta2));

    switch (v.situacao) {
      case SituacaoDaLeitura.erro:
        return NaoLi('Não consegui ler as vendas agora.', texto: curto ? null : 'Os outros cartões continuam valendo.', aoTentar: aoTentar);
      case SituacaoDaLeitura.semDado:
        return linha(v.frase.isEmpty ? 'Sem dado das vendas.' : '${v.frase}.'.replaceAll('..', '.'));
      case SituacaoDaLeitura.semValores:
        return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          if (v.vendas == null) linha(v.frase) else if (v.vendas == 0) linha('Sem vendas ainda hoje.') else ...[numero(_pedidos(v.vendas!)), if (ate.isNotEmpty) linha(ate.trim())],
          if (!curto) ...[
            const SizedBox(height: 10),
            const Recado(icone: Icons.visibility_off_outlined, titulo: 'Sem valores em reais', texto: 'Você vê os pedidos. Quem libera os valores é o presidente.'),
          ],
        ]);
      case SituacaoDaLeitura.ok:
        if (v.centavos == null) return linha(v.frase);
        final c = v.comparacao;
        return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          if (v.vendas == 0) linha('Sem vendas ainda hoje.') else ...[numero(reais(v.centavos!)), linha(v.vendas == null ? ate.trim() : '${_pedidos(v.vendas!)}$ate')],
          if (c != null) Padding(padding: const EdgeInsets.only(top: 8), child: _Comparacao(c)),
        ]);
    }
  }
}

class _Comparacao extends StatelessWidget {
  final Comparacao c;
  const _Comparacao(this.c);

  @override
  Widget build(BuildContext context) {
    final d = c.diferencaCentavos;
    if (d == null || c.rotulo.isEmpty) return const SizedBox.shrink();
    final cores = context.cores;
    final (icone, frase) = c.centavos == 0
        ? (Icons.remove, 'Nenhuma venda em ${c.rotulo}')
        : d > 0
            ? (Icons.arrow_upward, '${reais(d)} a mais que ${c.rotulo}')
            : d < 0
                ? (Icons.arrow_downward, '${reais(-d)} a menos que ${c.rotulo}')
                : (Icons.drag_handle, 'Igual a ${c.rotulo}');
    return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Icon(icone, size: 20, color: d > 0 ? cores.ok : cores.tinta2),
      const SizedBox(width: 6),
      Expanded(child: Text(frase, style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600, color: cores.tinta))),
    ]);
  }
}

class _CartaoDoTurno extends StatelessWidget {
  final Turno? turno;
  final DateTime? lido;
  final VoidCallback aoTentar;
  const _CartaoDoTurno(this.turno, {required this.lido, required this.aoTentar});

  @override
  Widget build(BuildContext context) {
    final t = turno;
    return Cartao(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        AltoDoCartao('Caixa', lido: lido == null ? null : lidoEscrito(lido!)),
        const SizedBox(height: 8),
        if (t == null)
          const Lendo(linhas: 2, oQue: 'Lendo o caixa')
        else if (t.situacao == SituacaoDoTurno.erro)
          NaoLi('Não consegui ler o caixa agora.', texto: 'Não quer dizer que ele está fechado.', aoTentar: aoTentar)
        else
          Wrap(spacing: 8, runSpacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
            t.situacao == SituacaoDoTurno.aberto
                ? const Selo('Aberto', tom: Tom.ok, icone: Icons.lock_open_outlined)
                : const Selo('Fechado', icone: Icons.lock_outline),
            Text(t.frase, style: TextStyle(fontSize: 15, color: context.cores.tinta)),
          ]),
      ]),
    );
  }
}
