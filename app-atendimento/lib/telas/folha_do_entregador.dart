import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../entregador_do_caso.dart';
import '../modelo.dart';
import '../pedido_do_caso.dart';
import '../rascunhos.dart';
import '../tema.dart';
import 'barra_de_escrever.dart';
import 'folha.dart';
import 'lista_de_mensagens.dart';

/// "CONVERSA COM O ENTREGADOR": os recados deste pedido (do robô e da equipe), o que ele respondeu e o campo do recado novo. Chega no app
/// dele com o pedido; o cliente não vê nada daqui. Relê a cada 20 s enquanto está aberta.
class FolhaDoEntregador extends StatefulWidget {
  final Caso caso;

  /// O que a tela do caso já tinha lido (a folha abre sem esperar).
  final EntregadorDoCaso? lido;

  /// O texto da mensagem que a pessoa tocou em "Encaminhar".
  final String? encaminhar;

  /// A última mensagem do cliente, para o botão "Encaminhar mensagem do cliente".
  final String? ultimaDoCliente;

  /// Cada leitura da folha, para a tela do caso saber o que a pessoa já viu.
  final void Function(EntregadorDoCaso)? aoLer;
  const FolhaDoEntregador({super.key, required this.caso, this.lido, this.encaminhar, this.ultimaDoCliente, this.aoLer});

  @override
  State<FolhaDoEntregador> createState() => _FolhaDoEntregadorState();
}

class _FolhaDoEntregadorState extends State<FolhaDoEntregador> {
  late EntregadorDoCaso? _e = widget.lido;
  String? _erro;
  int _leitura = 0;
  Timer? _t;
  bool _enviando = false;
  String _motivo = motivoDoRecado;

  /// O que aconteceu com o recado ("Aviso enviado…", "Ligue para ele", o motivo da recusa).
  ({String texto, bool erro})? _aviso;

  /// O recado começado também fica guardado, à parte da resposta ao cliente.
  String get _chave => 'entregador:${widget.caso.id}';
  late final _texto = TextEditingController(text: widget.encaminhar != null ? _com(Rascunhos.de(_chave), widget.encaminhar!) : Rascunhos.de(_chave));

  /// A mensagem do cliente depois do que a pessoa já tinha escrito — encaminhar não apaga o recado começado.
  static String _com(String jaTinha, String mensagem) => paraORecado(jaTinha.trim().isEmpty ? mensagem : '${jaTinha.trim()}\n$mensagem');

  @override
  void initState() {
    super.initState();
    _texto.addListener(() => Rascunhos.guardar(_chave, _texto.text));
    _ler();
    _t = Timer.periodic(const Duration(seconds: 20), (_) => _ler());
  }

  @override
  void dispose() {
    _t?.cancel();
    _texto.dispose();
    super.dispose();
  }

  Future<void> _ler() async {
    final n = ++_leitura;
    try {
      final e = EntregadorDoCaso.ler(await Api.entregadorDoCaso(widget.caso.id));
      if (!mounted || n != _leitura) return;
      widget.aoLer?.call(e);
      setState(() {
        _e = e;
        _erro = null;
        if (!e.motivos.any((m) => m.valor == _motivo)) _motivo = e.motivos.first.valor;
      });
    } on ApiErro catch (e) {
      if (mounted && n == _leitura) setState(() => _erro = e.status == 404 ? '' : e.mensagem);
    }
  }

  /// No "Recado do atendimento", o recado É o texto; nos outros assuntos, o assunto já diz e a nota é opcional.
  bool get _podeEnviar {
    final t = _texto.text.trim();
    return !_enviando && t.length <= maxDoRecado && (t.isNotEmpty || _motivo != motivoDoRecado);
  }

  Future<void> _enviar() async {
    if (!_podeEnviar) return;
    final t = _texto.text.trim();
    setState(() {
      _enviando = true;
      _aviso = null;
    });
    try {
      final ligado = await Api.avisarEntregador(widget.caso.id, _motivo, t);
      if (!mounted) {
        Rascunhos.saiu(_chave, t); // foi depois de a folha fechar: não volta como se faltasse mandar
        return;
      }
      tirarDoCampo(_texto, t);
      setState(() {
        _motivo = motivoDoRecado;
        _aviso = ligado
            ? (texto: 'Aviso enviado ao app do entregador.', erro: false)
            : (texto: 'O aviso ficou no app do entregador, mas o app dele não está aberto. Ligue para ele.', erro: true);
      });
    } on ApiErro catch (e) {
      if (mounted) setState(() => _aviso = (texto: e.mensagem, erro: true)); // o texto fica no campo
    } finally {
      if (mounted) {
        setState(() => _enviando = false);
        _ler(); // também na falha: se o recado entrou e só a resposta se perdeu, ele aparece aqui
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final e = _e;
    final c = widget.caso;
    final linha = [
      ['Pedido', ?c.referenciaDoPedido].join(' '),
      c.nome,
      if (c.pedidoStatus != null) situacaoDoPedido(c.pedidoStatus),
    ].join(' · ');
    return Folha(
      titulo: e?.nome ?? 'Conversa com o entregador',
      subtitulo: linha,
      comecaNoFim: true,
      filho: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (e == null && _erro == null) const Padding(padding: EdgeInsets.symmetric(vertical: 40), child: Center(child: CircularProgressIndicator())),
        if (_erro != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Text('Não foi possível ler o entregador do pedido.${_erro!.isEmpty ? '' : ' $_erro'}', style: const TextStyle(color: kPerigo, fontWeight: FontWeight.w600)),
          ),
        if (e != null) ...[
          if (e.avisos.isEmpty) _vazio(e) else _avisos(e),
          if (e.podeAvisar) _escrever(e) else _naoDa(e),
        ],
      ]),
    );
  }

  Widget _vazio(EntregadorDoCaso e) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 18),
        child: Column(children: [
          const Icon(Icons.two_wheeler, size: 34, color: kTinta2),
          const SizedBox(height: 8),
          Text(e.temEntregador ? 'Fale com ${e.primeiroNome}' : 'Sem entregador', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800, color: kNavy)),
          const SizedBox(height: 4),
          Text('Esta conversa é separada da conversa com ${widget.caso.primeiroNome}.', textAlign: TextAlign.center, style: const TextStyle(color: kTinta2)),
        ]),
      );

  /// Os recados como conversa: o nosso à direita e, embaixo dele, o que o entregador fez.
  Widget _avisos(EntregadorDoCaso e) => LayoutBuilder(
        builder: (context, cx) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          for (final a in e.avisos) ...[
            BolhaDaConversa(
              key: ValueKey('recado-${a.id}'),
              largura: cx.maxWidth,
              mensagem: MensagemNaTela(id: a.id, daLoja: true, quem: '${a.rotulo} · ${a.quemMandou}', quando: a.em, conteudo: Text(a.texto ?? a.rotulo)),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(2, 0, 2, 8),
              child: Text(
                a.andamento,
                textAlign: a.respondidoEm != null ? TextAlign.left : TextAlign.right,
                style: TextStyle(fontSize: 13, color: a.respondidoEm != null ? kNavy : kTinta2, fontWeight: a.respondidoEm != null ? FontWeight.w700 : FontWeight.w400),
              ),
            ),
          ],
        ]),
      );

  Widget _naoDa(EntregadorDoCaso e) => Padding(
        padding: const EdgeInsets.only(top: 6),
        child: Text(e.porQueNao ?? 'Não dá para avisar o entregador deste pedido agora.', style: const TextStyle(color: kTinta2)),
      );

  Widget _escrever(EntregadorDoCaso e) => ListenableBuilder(
        listenable: _texto,
        builder: (context, _) {
          final n = _texto.text.trim().length;
          final ultima = (widget.ultimaDoCliente ?? '').trim();
          return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            if (e.appLigado == false)
              Container(
                margin: const EdgeInsets.only(top: 4, bottom: 10),
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(color: kCreme, borderRadius: BorderRadius.circular(10), border: Border.all(color: kOuro.withValues(alpha: 0.5))),
                child: const Text('O app dele não dá sinal há mais de 10 minutos: ele pode não ver o aviso. Se for urgente, ligue para ele.', style: TextStyle(fontSize: 13.5, color: kNavy)),
              ),
            const SizedBox(height: 6),
            DropdownButtonFormField<String>(
              key: ValueKey('assunto-$_motivo'),
              initialValue: _motivo,
              isExpanded: true,
              decoration: const InputDecoration(labelText: 'Assunto', labelStyle: TextStyle(color: kTinta2), isDense: true),
              items: [for (final m in e.motivos) DropdownMenuItem(value: m.valor, child: Text(m.rotulo, overflow: TextOverflow.ellipsis))],
              onChanged: _enviando ? null : (v) => setState(() => _motivo = v ?? motivoDoRecado),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _texto,
              minLines: 2,
              maxLines: 5,
              textCapitalization: TextCapitalization.sentences,
              decoration: InputDecoration(
                hintText: _motivo == motivoDoRecado ? 'Escreva para ${e.primeiroNome}…' : 'Quer dizer mais alguma coisa? (opcional)',
                hintStyle: const TextStyle(color: kTinta2),
                isDense: true,
              ),
            ),
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Text('$n / $maxDoRecado', textAlign: TextAlign.right, style: TextStyle(fontSize: 12.5, color: n > maxDoRecado ? kPerigo : kTinta2, fontWeight: n > maxDoRecado ? FontWeight.w700 : FontWeight.w400)),
            ),
            if (_aviso != null)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Semantics(liveRegion: true, child: Text(_aviso!.texto, style: TextStyle(fontWeight: FontWeight.w700, color: _aviso!.erro ? kPerigo : kVerde))),
              ),
            const SizedBox(height: 10),
            FilledButton(onPressed: _podeEnviar ? _enviar : null, child: RotuloQueCabe(_enviando ? 'Enviando…' : 'Enviar ao entregador')),
            if (ultima.isNotEmpty) ...[
              const SizedBox(height: 8),
              OutlinedButton(onPressed: _enviando ? null : () => porNoCampo(_texto, _com(_texto.text, ultima)), child: const RotuloQueCabe('Encaminhar mensagem do cliente')),
            ],
            const SizedBox(height: 10),
            const Text(
              'O aviso chega no app do entregador com o pedido. Ele pode ligar, mandar mensagem ou avisar o cliente que está a caminho, que '
              'chegou ou que teve um imprevisto — e o que ele fizer aparece aqui.',
              style: TextStyle(fontSize: 12.5, color: kTinta2),
            ),
          ]);
        },
      );
}
