import 'package:material_ui/material_ui.dart';

import '../modelo.dart';
import '../tema.dart';

/// Uma mensagem como a tela mostra — a mesma peça para o WhatsApp, o chat da plataforma, o Direct, o Messenger e o entregador.
class MensagemNaTela {
  final String id;
  final bool daLoja;

  /// Quem falou, quando ajuda (o robô, "loja · pelo app da plataforma", o nome de quem respondeu).
  final String? quem;
  final DateTime? quando;
  final Widget conteudo;

  /// Como está o envio ("✓ enviada", "✕ não saiu: …").
  final String? situacao;
  final bool falhou;

  /// O texto que "Encaminhar ao entregador" leva (null = a mensagem não se encaminha).
  final String? paraEncaminhar;
  const MensagemNaTela({
    required this.id,
    required this.daLoja,
    this.quem,
    this.quando,
    required this.conteudo,
    this.situacao,
    this.falhou = false,
    this.paraEncaminhar,
  });
}

/// A CONVERSA, ocupando o que sobra da tela: abre na última mensagem, separa os dias e só desce sozinha quando a pessoa já estava no
/// fim — quem subiu para reler não é puxado para baixo.
class ListaDeMensagens extends StatefulWidget {
  final List<MensagemNaTela> mensagens;

  /// O que vem depois da última mensagem (a regra do canal, a janela de 24 h).
  final Widget? rodape;
  final void Function(String texto)? aoEncaminhar;
  const ListaDeMensagens({super.key, required this.mensagens, this.rodape, this.aoEncaminhar});

  @override
  State<ListaDeMensagens> createState() => _ListaDeMensagensState();
}

class _ListaDeMensagensState extends State<ListaDeMensagens> {
  final _rolagem = ScrollController();

  @override
  void dispose() {
    _rolagem.dispose();
    super.dispose();
  }

  @override
  void didUpdateWidget(ListaDeMensagens antes) {
    super.didUpdateWidget(antes);
    // A lista é ancorada no fim (`reverse`): a mensagem nova empurraria para cima o que a pessoa está lendo. Quem não estava no fim
    // fica onde estava.
    if (!_rolagem.hasClients || _rolagem.offset < 40) return;
    final altura = _rolagem.position.maxScrollExtent;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !_rolagem.hasClients) return;
      final cresceu = _rolagem.position.maxScrollExtent - altura;
      if (cresceu > 0) _rolagem.jumpTo((_rolagem.offset + cresceu).clamp(0.0, _rolagem.position.maxScrollExtent));
    });
  }

  @override
  Widget build(BuildContext context) => LayoutBuilder(
        builder: (context, cx) => SingleChildScrollView(
          controller: _rolagem,
          reverse: true,
          child: ConstrainedBox(
            constraints: BoxConstraints(minHeight: cx.maxHeight),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(12, 10, 12, 12),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: _linhas(cx.maxWidth)),
            ),
          ),
        ),
      );

  List<Widget> _linhas(double largura) {
    final agora = DateTime.now();
    final saida = <Widget>[];
    String? dia;
    for (final m in widget.mensagens) {
      final d = m.quando == null ? null : nomeDoDia(m.quando!, agora);
      if (d != null && d != dia) {
        saida.add(_SeparadorDoDia(d));
        dia = d;
      }
      saida.add(BolhaDaConversa(key: ValueKey('msg-${m.id}'), mensagem: m, largura: largura, aoEncaminhar: widget.aoEncaminhar));
    }
    if (widget.rodape != null) saida.add(widget.rodape!);
    return saida;
  }
}

/// "Hoje", "Ontem" ou "28/12".
String nomeDoDia(DateTime t, DateTime agora) {
  final dia = DateTime(t.year, t.month, t.day);
  final dias = DateTime(agora.year, agora.month, agora.day).difference(dia).inHours / 24;
  if (dias.round() == 0) return 'Hoje';
  if (dias.round() == 1) return 'Ontem';
  String d(int n) => n.toString().padLeft(2, '0');
  return '${d(t.day)}/${d(t.month)}';
}

class _SeparadorDoDia extends StatelessWidget {
  final String texto;
  const _SeparadorDoDia(this.texto);

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 24),
        child: Row(children: [
          Expanded(child: Divider(color: kDivisa)),
          Padding(padding: const EdgeInsets.symmetric(horizontal: 12), child: Text(texto, style: const TextStyle(fontSize: 12.5, color: kTinta2, fontWeight: FontWeight.w600))),
          Expanded(child: Divider(color: kDivisa)),
        ]),
      );
}

/// O balão: o cliente à esquerda, em branco; a loja à direita, em navy.
class BolhaDaConversa extends StatelessWidget {
  final MensagemNaTela mensagem;
  final double largura;
  final void Function(String texto)? aoEncaminhar;
  const BolhaDaConversa({super.key, required this.mensagem, required this.largura, this.aoEncaminhar});

  @override
  Widget build(BuildContext context) {
    final m = mensagem;
    final quem = (m.quem ?? '').trim();
    final pequena = m.daLoja ? kTintaNoNavy : kTinta2;
    final balao = Container(
      margin: const EdgeInsets.symmetric(vertical: 4),
      padding: const EdgeInsets.fromLTRB(12, 9, 12, 8),
      constraints: BoxConstraints(maxWidth: largura * 0.78),
      decoration: BoxDecoration(
        color: m.daLoja ? kBalaoDaLoja : Colors.white,
        border: m.daLoja ? null : Border.all(color: kNavy.withValues(alpha: 0.10)),
        borderRadius: BorderRadius.only(
          topLeft: Radius.circular(m.daLoja ? 16 : 4),
          topRight: Radius.circular(m.daLoja ? 4 : 16),
          bottomLeft: const Radius.circular(16),
          bottomRight: const Radius.circular(16),
        ),
      ),
      child: DefaultTextStyle.merge(
        style: TextStyle(color: m.daLoja ? Colors.white : kNavy, fontSize: 15.5, height: 1.35),
        // A largura do balão é a da parte mais comprida, com a hora sempre à direita dela.
        child: IntrinsicWidth(
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
            if (quem.isNotEmpty) Text(quem, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: pequena)),
            Align(alignment: Alignment.centerLeft, child: m.conteudo),
            if (m.quando != null) Text(hora(m.quando), textAlign: TextAlign.right, style: TextStyle(fontSize: 12, color: pequena)),
            if (m.situacao != null)
              Text(
                m.situacao!,
                textAlign: TextAlign.right,
                style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: m.falhou ? (m.daLoja ? const Color(0xFFFFC2BA) : kPerigo) : pequena),
              ),
          ]),
        ),
      ),
    );
    final encaminhar = aoEncaminhar != null && !m.daLoja && (m.paraEncaminhar ?? '').trim().isNotEmpty;
    return Row(
      mainAxisAlignment: m.daLoja ? MainAxisAlignment.end : MainAxisAlignment.start,
      children: [
        Flexible(child: balao),
        if (encaminhar)
          IconButton(
            tooltip: 'Encaminhar ao entregador',
            icon: const Icon(Icons.shortcut, size: 21, color: kTinta2),
            onPressed: () => aoEncaminhar!(m.paraEncaminhar!.trim()),
          ),
      ],
    );
  }
}
