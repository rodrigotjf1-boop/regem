import 'dart:async';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../escrita.dart';
import '../estado.dart';
import '../modelo.dart';
import '../porta.dart';
import '../tema.dart';
import '../widgets/pecas.dart';
import '../widgets/topo_da_tela.dart';
import 'cartao_para_voce.dart';

/// Abre a conferência com o PIN do pedido [id].
Future<void> abrirPin(BuildContext context, String id) => Navigator.of(context).push(MaterialPageRoute<void>(fullscreenDialog: true, builder: (_) => TelaDoPin(id)));

/// "VOU FAZER", COM O PIN. O Regem monta o que vai acontecer; a pessoa confere a frase dela e digita. Enquanto esta tela está aberta, o
/// celular não deixa fotografar nem gravar, e a barra do Mister some.
class TelaDoPin extends StatefulWidget {
  final String id;
  const TelaDoPin(this.id, {super.key});

  @override
  State<TelaDoPin> createState() => _TelaDoPinState();
}

class _TelaDoPinState extends State<TelaDoPin> {
  final _pin = TextEditingController();
  final _foco = FocusNode();
  late final Estado _estado = EstadoDoApp.agora(context);
  PedidoComPin? _v;

  /// O que se pediu: depois da resposta, o Regem não repete.
  String _pedido = '';
  Recusa? _naoLeu;
  String? _aviso;

  /// 'autorizar' ou 'nao', enquanto vai e volta.
  String? _indo;
  int _vez = 0;
  Timer? _relogio;

  @override
  void initState() {
    super.initState();
    _estado.celular.telaComPin(true);
    _ler();
  }

  @override
  void dispose() {
    _relogio?.cancel();
    _pin.dispose();
    _foco.dispose();
    _estado.celular.telaComPin(false);
    super.dispose();
  }

  Future<void> _ler() async {
    final vez = ++_vez;
    _relogio?.cancel();
    try {
      final v = PedidoComPin.de(await _estado.porta.ler(rotaDoCartao(widget.id, 'pin')));
      if (!mounted || vez != _vez) return;
      _receber(v);
    } on Recusa catch (e) {
      if (!mounted || vez != _vez) return;
      setState(() => _naoLeu = e);
      _marcar();
    }
  }

  void _receber(PedidoComPin v) {
    final terminou = _v != null && _v!.estado != v.estado;
    final primeira = _v == null;
    setState(() {
      _v = v;
      if (v.titulo.isNotEmpty) _pedido = v.titulo;
      _naoLeu = null;
    });
    if (terminou) _estado.mudouUmCartao();
    if (primeira && v.podeDigitar) _foco.requestFocus();
    _marcar();
  }

  /// Enquanto o Regem faz, acompanha a cada 3 segundos.
  void _marcar() {
    _relogio?.cancel();
    if (_v?.estado == EstadoDoPedido.fazendo) _relogio = Timer(const Duration(seconds: 3), _ler);
  }

  Future<void> _responder(String qual) async {
    final v = _v;
    if (v == null || _indo != null) return;
    setState(() {
      _indo = qual;
      _aviso = null;
    });
    _vez++; // a leitura que estava no caminho não vale mais
    try {
      final r = qual == 'autorizar'
          ? await _estado.porta.mandar(rotaDoCartao(widget.id, 'pin'), {'versao': v.versao, 'pin': _pin.text})
          : await _estado.porta.mandar(rotaDoCartao(widget.id, 'pin/nao'));
      if (!mounted) return;
      final novo = PedidoComPin.de(r);
      _receber(novo);
      if (novo.erro != null) setState(() => _aviso = novo.erro);
    } on Recusa catch (e) {
      if (!mounted) return;
      setState(() => _aviso = e.semInternet ? 'Não consegui falar com o Regem. Confira a internet: não sei se o seu pedido chegou.' : e.frase);
      // O pedido pode ter mudado, vencido ou sido respondido pelo WhatsApp.
      unawaited(_ler());
    } finally {
      _pin.clear();
      if (mounted) {
        setState(() => _indo = null);
        if (_v?.podeDigitar ?? false) _foco.requestFocus();
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final v = _v;
    final pedindo = v?.estado == EstadoDoPedido.proposta;
    final titulo = !pedindo ? 'Autorização' : (v!.faltaCriarOPin ? 'Crie antes o seu PIN de aprovação' : 'Confirme com o seu PIN');
    return Scaffold(
      body: Column(children: [
        TopoDaTela(titulo, detalhe: v?.empresa),
        Expanded(
          child: SafeArea(
            top: false,
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(16, 14, 16, 24),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                if (v == null)
                  _naoLeu == null ? const Cartao(child: Lendo(linhas: 4, oQue: 'Lendo o pedido')) : NaoLi('Não consegui abrir esta autorização.', motivo: _naoLeu, aoTentar: () {
                    setState(() => _naoLeu = null);
                    _ler();
                  })
                else if (pedindo)
                  ..._conferir(v)
                else
                  _Desfecho(v, _pedido),
                if (v != null && !pedindo) ...[const SizedBox(height: 16), OutlinedButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Fechar'))],
              ]),
            ),
          ),
        ),
      ]),
    );
  }

  List<Widget> _conferir(PedidoComPin v) {
    final cores = context.cores;
    final semInternet = EstadoDoApp.de(context).semInternet;
    return [
      Cartao(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Wrap(spacing: 8, runSpacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
            Semantics(header: true, child: const Text('Vou fazer', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800))),
            const Selo('pede o PIN', tom: Tom.ouro, icone: Icons.lock_outline),
          ]),
          const SizedBox(height: 8),
          Text(v.titulo, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
          if (v.detalhe != null) Padding(padding: const EdgeInsets.only(top: 2), child: Text(v.detalhe!, style: TextStyle(fontSize: 14.5, color: cores.tinta2))),
          if (v.reais != null)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Align(
                alignment: Alignment.centerLeft,
                child: FittedBox(fit: BoxFit.scaleDown, child: Text(reais((v.reais! * 100).round()), maxLines: 1, style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w800))),
              ),
            ),
          if (v.itens.isNotEmpty) ...[
            const SizedBox(height: 8),
            Semantics(
              label: 'O que vai acontecer',
              container: true,
              explicitChildNodes: true,
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                for (final i in v.itens)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 4),
                    child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [const ExcludeSemantics(child: Text('•  ')), Expanded(child: Text(i, style: const TextStyle(fontSize: 14.5)))]),
                  ),
              ]),
            ),
          ],
          if (v.pedidoPor != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text(v.pedidoPor!, style: TextStyle(fontSize: 14, color: cores.tinta2))),
          if (v.valeAteHora != null)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text.rich(TextSpan(children: [const TextSpan(text: 'Vale até '), TextSpan(text: v.valeAteHora, style: const TextStyle(fontWeight: FontWeight.w700)), const TextSpan(text: '.')]), style: const TextStyle(fontSize: 14.5)),
            ),
          const SizedBox(height: 6),
          Text('Montado pelo Regem. O Mister não muda nada sozinho.', style: TextStyle(fontSize: 13.5, color: cores.tinta2)),
        ]),
      ),
      const SizedBox(height: 14),
      if (v.faltaCriarOPin)
        const Recado(
          icone: Icons.info_outline,
          tom: Tom.info,
          titulo: 'Por aqui, só o PIN de aprovação autoriza.',
          texto: 'É um PIN só seu, de 6 a 8 números, que você nunca digita no ponto, na cozinha nem no caixa. Crie no Regem, em Mister › Pessoas. Se preferir, responda pelo link que chegou no seu WhatsApp.',
        )
      else if (!v.podeDigitar)
        const Recado(
          icone: Icons.gpp_maybe_outlined,
          tom: Tom.erro,
          titulo: 'A sua frase secreta não apareceu. Não digite o PIN.',
          texto: 'No computador, entre no Regem e troque o PIN em Mister › Pessoas. Se não resolver, fale com o suporte.',
        )
      else ...[
        if (v.pinDeAprovacao)
          Padding(
            padding: const EdgeInsets.only(bottom: 14),
            child: Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(color: cores.infoFundo, borderRadius: BorderRadius.circular(12)),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                const Text('A sua frase secreta', style: TextStyle(fontSize: 14)),
                Text(v.fraseSecreta!, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
                const Text('Se esta não for a sua frase, não digite o PIN.', style: TextStyle(fontSize: 14)),
              ]),
            ),
          ),
        Text(v.pinDeAprovacao ? 'Para confirmar, digite o seu PIN de aprovação' : 'Para confirmar, digite o seu PIN', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
        const SizedBox(height: 8),
        Semantics(
          label: 'PIN',
          child: TextField(
            key: const ValueKey('pin'),
            controller: _pin,
            focusNode: _foco,
            enabled: _indo == null,
            obscureText: true,
            enableSuggestions: false,
            autocorrect: false,
            // O PIN não é senha de site: o celular não oferece guardar.
            autofillHints: null,
            enableInteractiveSelection: false,
            keyboardType: TextInputType.number,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(v.maximoDoPin)],
            onChanged: (_) => setState(() {}),
            onSubmitted: (_) => _pin.text.length >= v.minimoDoPin ? _responder('autorizar') : null,
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w800, letterSpacing: 8),
            decoration: InputDecoration(helperText: v.pinDeAprovacao ? 'De 6 a 8 números. O do ponto e do caixa não vale aqui.' : 'O mesmo PIN que você usa para entrar no Regem.', helperMaxLines: 4),
          ),
        ),
      ],
      if (_aviso != null) Padding(padding: const EdgeInsets.only(top: 10), child: Recado(icone: Icons.error_outline, tom: Tom.erro, titulo: _aviso!)),
      if (semInternet) const Padding(padding: EdgeInsets.only(top: 10), child: Recado(icone: Icons.wifi_off, tom: Tom.aviso, titulo: 'Sem internet', texto: 'Confirmar só com internet.')),
      const SizedBox(height: 16),
      if (v.podeDigitar) ...[
        FilledButton(
          onPressed: _indo != null || semInternet || _pin.text.length < v.minimoDoPin ? null : () => _responder('autorizar'),
          child: Text(_indo == 'autorizar' ? 'Conferindo o PIN…' : v.botao, textAlign: TextAlign.center),
        ),
        const SizedBox(height: 8),
      ],
      OutlinedButton(onPressed: _indo != null || semInternet ? null : () => _responder('nao'), child: Text(_indo == 'nao' ? 'Enviando…' : 'Não autorizar', textAlign: TextAlign.center)),
      TextButton(onPressed: _indo != null ? null : () => Navigator.of(context).pop(), child: const Text('Voltar')),
    ];
  }
}

/// Como terminou. O verde só aparece no que deu certo.
class _Desfecho extends StatelessWidget {
  final PedidoComPin v;
  final String pedido;
  const _Desfecho(this.v, this.pedido);

  static String _maiuscula(String t) => t.isEmpty ? t : t[0].toUpperCase() + t.substring(1);

  @override
  Widget build(BuildContext context) {
    final r = v.respondida;
    final resultado = v.resultado == null ? null : _maiuscula(v.resultado!);
    final (icone, tom, titulo, texto) = switch (v.estado) {
      EstadoDoPedido.fazendo => (Icons.hourglass_top, Tom.info, 'Fazendo agora…', 'O PIN conferiu e o Regem está fazendo o que você autorizou. Pode fechar: o resultado também chega no WhatsApp.'),
      EstadoDoPedido.feito => (Icons.check_circle, Tom.ok, v.concluidaHora == null ? 'Feito' : 'Feito às ${v.concluidaHora}', resultado),
      EstadoDoPedido.recusou => (Icons.block, Tom.neutro, 'Você não autorizou', 'Nada foi feito. Se mudar de ideia, peça de novo ao Mister.'),
      EstadoDoPedido.venceu => (Icons.timer_off_outlined, Tom.aviso, 'Este pedido venceu', '${v.valeAteHora == null ? '' : 'Ele valia até ${v.valeAteHora}. '}Nada foi feito. Se ainda precisar, peça de novo ao Mister.'),
      EstadoDoPedido.bloqueado => (Icons.lock_outline, Tom.erro, 'Bloqueado por segurança', 'O PIN foi digitado errado 5 vezes. Nada foi feito. Para tentar de novo, peça ao Mister outra vez.'),
      _ => (Icons.error_outline, Tom.erro, 'Não deu', resultado ?? 'Não consegui confirmar o que aconteceu. Confira no Regem antes de pedir de novo.'),
    };
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (pedido.isNotEmpty) Padding(padding: const EdgeInsets.only(bottom: 10), child: Text(pedido, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700))),
      Recado(icone: icone, tom: tom, titulo: titulo, texto: texto),
      if (v.estado == EstadoDoPedido.feito) const Padding(padding: EdgeInsets.only(top: 10), child: Align(alignment: Alignment.centerLeft, child: Selo('feito e conferido', tom: Tom.ok, icone: Icons.check))),
      if (r != null)
        Padding(
          padding: const EdgeInsets.only(top: 10),
          child: Text(
            '${v.estado == EstadoDoPedido.recusou ? 'Respondido' : 'Autorizado'} às ${r.hora} por ${r.nome}${r.finalDoNumero == null ? '' : ' (telefone com final ${r.finalDoNumero})'}.',
            style: TextStyle(fontSize: 14, color: context.cores.tinta2),
          ),
        ),
    ]);
  }
}
