import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../tema.dart';

/// A FOTO NA CONVERSA DO CASO (09/12/2026; pedido do dono: "tem casos que o cliente envia foto do erro no pedido e não
/// conseguimos visualizar"). Como no computador: não baixa sozinha (dados do celular) — "Toque para ver a foto"; aberta,
/// a miniatura amplia em tela cheia com zoom. A recusa mostra o motivo do servidor; a do prazo da Meta (7 dias) não
/// oferece "tentar de novo", porque não muda.
class FotoDaConversa extends StatefulWidget {
  final String id;
  final String jid;
  final bool daLoja;
  final bool figurinha;
  final String legenda;
  const FotoDaConversa({super.key, required this.id, required this.jid, required this.daLoja, required this.figurinha, required this.legenda});

  // As fotos já abertas, para a conversa relida a cada 5 s não baixar de novo. Só na memória, as 30 últimas.
  static final _guardadas = <String, Uint8List>{};
  static void esquecer() => _guardadas.clear();
  static void _guardar(String id, Uint8List b) {
    _guardadas.remove(id);
    _guardadas[id] = b;
    while (_guardadas.length > 30) {
      _guardadas.remove(_guardadas.keys.first);
    }
  }

  @override
  State<FotoDaConversa> createState() => _FotoDaConversaState();
}

class _FotoDaConversaState extends State<FotoDaConversa> {
  late Uint8List? _bytes = FotoDaConversa._guardadas[widget.id];
  bool _abrindo = false;
  String? _erro;
  bool _tentarDeNovo = true;

  String get _quem => widget.daLoja ? 'Foto enviada pela loja' : 'Foto enviada pelo cliente';

  Future<void> _abrir() async {
    if (_abrindo || _bytes != null) return;
    setState(() {
      _abrindo = true;
      _erro = null;
    });
    try {
      final b = await Api.fotoDaConversa(widget.id, widget.jid, widget.daLoja);
      FotoDaConversa._guardar(widget.id, b);
      if (mounted) setState(() => _bytes = b);
    } on ApiErro catch (e) {
      // 404 = a foto não existe mais para abrir (passou do prazo da Meta, não ficou guardada): tentar de novo não muda.
      if (mounted) {
        setState(() {
          _erro = e.mensagem;
          _tentarDeNovo = e.status != 404;
        });
      }
    } finally {
      if (mounted) setState(() => _abrindo = false);
    }
  }

  void _ampliar() {
    final b = _bytes;
    if (b == null) return;
    Navigator.of(context).push(MaterialPageRoute<void>(
      fullscreenDialog: true,
      builder: (_) => TelaDaFoto(bytes: b, titulo: _quem, legenda: widget.legenda),
    ));
  }

  @override
  Widget build(BuildContext context) {
    final b = _bytes;
    final Widget foto;
    if (b != null) {
      foto = Semantics(
        button: true,
        label: '$_quem — ampliar',
        child: InkWell(
          onTap: _ampliar,
          borderRadius: BorderRadius.circular(8),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(8),
            // No mínimo 48 × 48: a figurinha pequena (e a foto que ainda está desenhando) também se toca.
            child: ConstrainedBox(
              constraints: const BoxConstraints(minWidth: 48, minHeight: 48, maxHeight: 200),
              child: Image.memory(
                b,
                fit: BoxFit.contain,
                excludeFromSemantics: true,
                errorBuilder: (_, _, _) => const Padding(
                  padding: EdgeInsets.all(8),
                  child: Text('📷 Este celular não conseguiu mostrar a foto. Veja no computador.'),
                ),
              ),
            ),
          ),
        ),
      );
    } else if (_erro != null && !_tentarDeNovo) {
      foto = Text('📷 $_erro', style: TextStyle(color: widget.daLoja ? kTintaNoNavy : kTinta2));
    } else {
      final rotulo = _abrindo
          ? 'Abrindo a foto…'
          : _erro != null
              ? '$_erro Toque para tentar de novo.'
              : widget.figurinha
                  ? 'Figurinha — toque para ver'
                  : 'Toque para ver a foto';
      foto = OutlinedButton.icon(
        onPressed: _abrindo ? null : _abrir,
        icon: const Text('📷'),
        label: Text(rotulo, textAlign: TextAlign.left),
        // No balão da loja o fundo é escuro: a letra e a borda do botão clareiam.
        style: OutlinedButton.styleFrom(
          minimumSize: const Size(0, 48),
          alignment: Alignment.centerLeft,
          foregroundColor: widget.daLoja ? Colors.white : kNavy,
          disabledForegroundColor: widget.daLoja ? kTintaNoNavy : kTinta2,
          side: BorderSide(color: widget.daLoja ? Colors.white38 : kNavy.withValues(alpha: 0.2)),
        ),
      );
    }
    return Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
      foto,
      if (widget.legenda.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 4), child: Text(widget.legenda)),
    ]);
  }
}

/// A foto em tela cheia: fundo escuro, zoom com dois dedos (até 5×) e a legenda embaixo.
class TelaDaFoto extends StatelessWidget {
  final Uint8List bytes;
  final String titulo;
  final String legenda;
  const TelaDaFoto({super.key, required this.bytes, required this.titulo, required this.legenda});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        title: Text(titulo),
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
      ),
      body: SafeArea(
        child: Column(children: [
          Expanded(
            child: InteractiveViewer(
              minScale: 1,
              maxScale: 5,
              child: Center(child: Image.memory(bytes, fit: BoxFit.contain, semanticLabel: legenda.isNotEmpty ? legenda : titulo)),
            ),
          ),
          if (legenda.isNotEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
              child: Text(legenda, style: const TextStyle(color: Colors.white, fontSize: 15)),
            ),
        ]),
      ),
    );
  }
}
