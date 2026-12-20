import 'dart:async';
import 'package:material_ui/material_ui.dart';
import '../oferta.dart';
import '../theme.dart';

/// O botão só de texto desta tela: navy, porque o dourado da marca sobre o branco mal chega a 2:1 e não se lê na rua.
final _botaoDeTexto = TextButton.styleFrom(foregroundColor: kNavy);

/// A tela do MEI prestador na tela inicial (frente 5 da contratação, CI-10), no lugar da fila: "Disponível para pedidos", o pedido
/// oferecido com o tempo que falta, "Aceitar" e "Recusar", e quem vai no lugar dele. O estado é do [PainelDoPrestador]; aqui, o
/// desenho e os toques.
class CartaoDoPrestador extends StatefulWidget {
  final PainelDoPrestador painel;

  /// Ele aceitou e o pedido saiu com ele: a tela inicial relê os pedidos.
  final VoidCallback? aoAceitar;

  const CartaoDoPrestador({super.key, required this.painel, this.aoAceitar});

  @override
  State<CartaoDoPrestador> createState() => _CartaoDoPrestadorState();
}

class _CartaoDoPrestadorState extends State<CartaoDoPrestador> {
  static const _detalhe = TextStyle(fontSize: 12.5, color: kTinta2);
  static const _alerta = TextStyle(fontSize: 13, color: Color(0xFF9A3412));

  Timer? _segundo; // o tempo que falta, só enquanto há pedido esperando a resposta
  final Set<String> _comOSubstituto = {}; // as ofertas em que ele escolheu mandar quem vai no lugar dele

  PainelDoPrestador get _p => widget.painel;

  @override
  void initState() {
    super.initState();
    _p.addListener(_mudou);
    _acertarORelogio();
  }

  @override
  void didUpdateWidget(CartaoDoPrestador antes) {
    super.didUpdateWidget(antes);
    if (antes.painel == widget.painel) return;
    antes.painel.removeListener(_mudou);
    _p.addListener(_mudou);
    _acertarORelogio();
  }

  @override
  void dispose() {
    _p.removeListener(_mudou);
    _segundo?.cancel();
    super.dispose();
  }

  void _mudou() {
    _acertarORelogio();
    if (mounted) setState(() {});
  }

  void _acertarORelogio() {
    if (_p.abertas.isEmpty) {
      _segundo?.cancel();
      _segundo = null;
    } else {
      _segundo ??= Timer.periodic(const Duration(seconds: 1), (_) {
        if (mounted) setState(() {});
      });
    }
  }

  void _dizer(String? erro) {
    if (erro == null || !mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(erro), backgroundColor: Colors.red.shade800));
  }

  Future<void> _responder(Map<String, dynamic> oferta, bool aceita) async {
    final id = '${oferta['id']}';
    final r = await _p.responder(id, aceita: aceita, substitutoId: _vaiOSubstituto(id) ? '${_p.substituto!['id']}' : null);
    _dizer(r.erro);
    if (r.oferta?['situacao'] == 'aceita') widget.aoAceitar?.call();
  }

  bool _vaiOSubstituto(String oferta) => _p.substituto != null && _comOSubstituto.contains(oferta);

  Future<void> _indicar() async {
    await showDialog<void>(context: context, builder: (_) => _IndicarSubstituto(painel: _p));
  }

  Future<void> _tirar(String nome) async {
    final sim = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Tirar $nome?'),
        content: const Text('Essa pessoa deixa de poder ir no seu lugar. Se indicar de novo, a loja confere os documentos outra vez.'),
        actions: [
          TextButton(style: _botaoDeTexto, onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancelar')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Tirar')),
        ],
      ),
    );
    if (sim == true) _dizer(await _p.tirarSubstituto());
  }

  @override
  Widget build(BuildContext context) {
    final ofertas = _p.ofertas;
    final abertas = _p.abertas;
    final acabaram = [for (final o in ofertas) (o, fimDaOferta(o, disponivel: _p.disponivel))].where((x) => x.$2 != null);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final o in abertas) _oferta(o),
        for (final (_, fim) in acabaram) _faixa(fim!),
        Card(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              SwitchListTile(
                value: _p.disponivel,
                onChanged: !_p.leu || _p.ocupado ? null : (v) async => _dizer(await _p.ficarDisponivel(v)),
                title: const Text('Disponível para pedidos', style: TextStyle(fontWeight: FontWeight.w800)),
                subtitle: Text(_p.leu && !_p.disponivel ? textoDesligado : textoDisponivel(_p.loja)),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (_p.falhou)
                      const Text(textoNaoLiOfertas, style: _alerta)
                    else if (!_p.leu)
                      const Text('Lendo os pedidos oferecidos…', style: _detalhe)
                    else if (abertas.isEmpty && _p.disponivel)
                      const Text(textoSemPedido, style: TextStyle(fontSize: 13.5, color: kNavy)),
                    if (_p.disponivel) ...[
                      const SizedBox(height: 6),
                      const Text(textoAppAberto, style: _detalhe),
                    ],
                  ],
                ),
              ),
              const Divider(),
              _quemVai(),
            ],
          ),
        ),
      ],
    );
  }

  Widget _oferta(Map<String, dynamic> o) {
    final id = '${o['id']}';
    final faltam = _p.faltam(o);
    final respondendo = _p.respondendo == id;
    final podeResponder = faltam > 0 && _p.respondendo == null;
    final substituto = _p.substituto;
    return Card(
      key: ValueKey('oferta-$id'),
      color: const Color(0xFFFBF1DF), // o dourado da marca a 15% sobre o branco: o texto navy passa de 12:1
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Semantics(
              header: true,
              child: Text(tituloDaOferta(o), style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800, color: kNavy)),
            ),
            const SizedBox(height: 4),
            Text(
              faltam > 0 ? 'Responda em ${tempoQueFalta(faltam)}' : textoPrazoAcabou,
              style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: faltam > 60 ? kNavy : const Color(0xFF9A3412)),
            ),
            const SizedBox(height: 8),
            Text(ondeRetirar(o)),
            Text(ondeEntregar(o)),
            const Text(textoDaTaxa),
            if (substituto != null) ...[
              const SizedBox(height: 8),
              const Text('Quem vai', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: kTinta2)),
              Wrap(
                spacing: 8,
                children: [
                  ChoiceChip(
                    label: const Text('Eu'),
                    selected: !_vaiOSubstituto(id),
                    onSelected: podeResponder ? (_) => setState(() => _comOSubstituto.remove(id)) : null,
                  ),
                  ChoiceChip(
                    label: Text('${substituto['nome']}'),
                    selected: _vaiOSubstituto(id),
                    onSelected: podeResponder ? (_) => setState(() => _comOSubstituto.add(id)) : null,
                  ),
                ],
              ),
              if (_vaiOSubstituto(id)) Text(textoDoCelularComOSubstituto('${substituto['nome']}'), style: _detalhe),
            ],
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(
                  child: FilledButton(
                    style: const ButtonStyle(padding: WidgetStatePropertyAll(kMargemDeBotaoApertado)),
                    onPressed: podeResponder ? () => _responder(o, true) : null,
                    child: RotuloQueCabe(respondendo ? 'Enviando…' : 'Aceitar'),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: OutlinedButton(
                    style: const ButtonStyle(padding: WidgetStatePropertyAll(kMargemDeBotaoApertado)),
                    onPressed: podeResponder ? () => _responder(o, false) : null,
                    child: const RotuloQueCabe('Recusar'),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            const Text(textoRecusarSemEfeito, style: _detalhe),
          ],
        ),
      ),
    );
  }

  Widget _faixa(({String titulo, String detalhe, bool bom}) fim) => Semantics(
        liveRegion: true,
        child: Container(
          margin: const EdgeInsets.symmetric(vertical: 6),
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: fim.bom ? const Color(0xFFE2F1EC) : const Color(0xFFE4EAF1),
            borderRadius: BorderRadius.circular(14),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(fim.titulo, style: const TextStyle(fontWeight: FontWeight.w800, color: kNavy)),
              Text(fim.detalhe, style: const TextStyle(fontSize: 13, color: kNavy)),
            ],
          ),
        ),
      );

  Widget _quemVai() {
    final nome = _p.substituto?['nome']?.toString();
    final pode = _p.leu && !_p.ocupado;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 10, 8, 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text('Quem vai no meu lugar', style: TextStyle(fontWeight: FontWeight.w800, color: kNavy)),
          if (_p.leu) Text(nome ?? 'Ninguém indicado.', style: const TextStyle(color: kNavy)),
          const Text(textoDosDocumentos, style: _detalhe),
          TextButton(
            style: _botaoDeTexto.copyWith(padding: const WidgetStatePropertyAll(EdgeInsets.only(right: 8))),
            onPressed: !pode ? null : (nome == null ? _indicar : () => _tirar(nome)),
            child: Text(nome == null ? 'Indicar uma pessoa' : 'Tirar a indicação'),
          ),
        ],
      ),
    );
  }
}

/// "Quem vai no meu lugar": só o nome. O erro fica na própria janela, com o que foi escrito.
class _IndicarSubstituto extends StatefulWidget {
  final PainelDoPrestador painel;
  const _IndicarSubstituto({required this.painel});

  @override
  State<_IndicarSubstituto> createState() => _IndicarSubstitutoState();
}

class _IndicarSubstitutoState extends State<_IndicarSubstituto> {
  final _nome = TextEditingController();
  String? _erro;
  bool _salvando = false;

  @override
  void dispose() {
    _nome.dispose();
    super.dispose();
  }

  Future<void> _salvar() async {
    final nome = _nome.text.replaceAll(RegExp(r'\s+'), ' ').trim();
    if (nome.length < 3) {
      setState(() => _erro = 'Escreva o nome de quem vai no seu lugar.');
      return;
    }
    setState(() {
      _erro = null;
      _salvando = true;
    });
    final erro = await widget.painel.indicarSubstituto(nome);
    if (!mounted) return;
    if (erro == null) {
      Navigator.pop(context);
      return;
    }
    setState(() {
      _erro = erro;
      _salvando = false;
    });
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: const Text('Quem vai no meu lugar'),
        scrollable: true,
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            TextField(
              controller: _nome,
              autofocus: true,
              enabled: !_salvando,
              maxLength: 80,
              textCapitalization: TextCapitalization.words,
              decoration: InputDecoration(labelText: 'Nome completo', errorText: _erro, errorMaxLines: 4),
              onSubmitted: (_) => _salvar(),
            ),
            const SizedBox(height: 8),
            const Text('Aqui vai só o nome. $textoDosDocumentos', style: TextStyle(fontSize: 13, color: kTinta2)),
          ],
        ),
        actions: [
          TextButton(
            style: _botaoDeTexto,
            onPressed: _salvando ? null : () => Navigator.pop(context),
            child: const Text('Cancelar'),
          ),
          FilledButton(onPressed: _salvando ? null : _salvar, child: Text(_salvando ? 'Salvando…' : 'Indicar')),
        ],
      );
}
