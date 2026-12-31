import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../conversa.dart';
import '../modelo.dart';
import '../rascunhos.dart';
import '../tema.dart';
import 'barra_de_escrever.dart';
import 'folha_das_prontas.dart';
import 'lista_de_mensagens.dart';
import 'tira_da_conversa.dart';

/// A CONVERSA DO CASO NO APP (1.1): o chat do iFood e da 99 (pela ponte do PC da loja), o Direct do Instagram e o Messenger
/// — as mesmas conversas da tela Atendimento do computador, pelas mesmas rotas. Relê a cada 5 s (só a leitura mais nova vale —
/// V64); "não li" aparece diferente de "vazio" (V37). Responde quem responde no computador (presidente, gerente e supervisão
/// — o servidor confere); as respostas prontas e a sugestão do copiloto vão para o campo, nunca saem sozinhas.
class ConversaDoCanal extends StatefulWidget {
  final Caso caso;
  final CanalDaConversa canal;
  final bool podeResponder;

  /// O campo é da tela do caso, que guarda o texto começado.
  final TextEditingController texto;
  final FocusNode foco;

  final AntesDeEnviar antesDeEnviar;
  final void Function(String texto)? aoEncaminhar;
  final void Function(String? texto) aoLerUltima;

  const ConversaDoCanal({
    super.key,
    required this.caso,
    required this.canal,
    required this.podeResponder,
    required this.texto,
    required this.foco,
    required this.antesDeEnviar,
    required this.aoEncaminhar,
    required this.aoLerUltima,
  });

  @override
  State<ConversaDoCanal> createState() => _ConversaDoCanalState();
}

class _ConversaDoCanalState extends State<ConversaDoCanal> {
  ConversaLida? _conv;
  String? _erro;
  int _leitura = 0;
  /// Leituras em curso: numa rede lenta o relógio espera a anterior — senão cada volta jogaria fora a resposta da outra.
  int _lendo = 0;
  Timer? _t;
  bool _enviando = false;
  String? _aviso;
  bool _avisoDeErro = true;

  String get _parte => caminhoDaConversa(widget.canal);

  @override
  void initState() {
    super.initState();
    _ler();
    _t = Timer.periodic(const Duration(seconds: 5), (_) {
      if (_lendo == 0) _ler();
    });
  }

  @override
  void dispose() {
    _t?.cancel();
    super.dispose();
  }

  Future<void> _ler() async {
    final n = ++_leitura;
    _lendo++;
    try {
      final j = await Api.conversaDoCaso(widget.caso.id, _parte);
      if (!mounted || n != _leitura) return;
      final conv = lerConversa(widget.canal, widget.caso, j);
      setState(() {
        _conv = conv;
        _erro = null;
      });
      final doCliente = conv.mensagens.reversed.where(_encaminhavel);
      widget.aoLerUltima(doCliente.isEmpty ? null : doCliente.first.texto.trim());
    } on ApiErro catch (e) {
      if (mounted && n == _leitura) setState(() => _erro = e.mensagem);
    } finally {
      _lendo--;
    }
  }

  /// O que se encaminha ao entregador: a fala do cliente ("[foto]" sozinho não diz nada a ele).
  static bool _encaminhavel(MensagemDaConversa m) => !m.daLoja && m.texto.trim().isNotEmpty && !m.texto.startsWith('[');

  String get _rotuloDoEnvio => switch (widget.canal) {
        CanalDaConversa.chat => widget.caso.canal == 'ifood' ? 'Enviar pelo iFood' : 'Enviar pela 99',
        CanalDaConversa.direct => 'Enviar no Direct',
        CanalDaConversa.messenger => 'Enviar no Messenger',
      };

  Future<void> _enviar() async {
    final t = widget.texto.text.trim();
    final problema = conferirTexto(widget.canal, t);
    if (problema != null) {
      setState(() {
        _aviso = problema;
        _avisoDeErro = true;
      });
      return;
    }
    if (_enviando) return;
    setState(() {
      _enviando = true;
      _aviso = null;
    });
    try {
      final porQueNao = await widget.antesDeEnviar();
      if (!mounted) return; // saiu da tela antes: nada foi, e o texto ficou guardado
      if (porQueNao != null) {
        setState(() {
          _aviso = porQueNao;
          _avisoDeErro = true;
        });
        return;
      }
      await Api.responderNoCaso(widget.caso.id, _parte, t);
      if (!mounted) {
        Rascunhos.saiu(widget.caso.id, t);
        return;
      }
      tirarDoCampo(widget.texto, t);
      avisar(context, widget.canal == CanalDaConversa.chat ? 'Na fila da ponte: sai pelo PC da loja.' : 'Mensagem enviada.', folga: 84);
      await _ler();
    } on ApiErro catch (e) {
      // O texto fica no campo.
      if (mounted) {
        setState(() {
          _aviso = e.mensagem;
          _avisoDeErro = true;
        });
      }
    } finally {
      if (mounted) setState(() => _enviando = false);
    }
  }

  Future<void> _verProntas() async {
    final r = await escolherResposta(
      context,
      casoId: widget.caso.id,
      prontas: prontasDaConversa(widget.canal),
      temDoCliente: temMensagemDoCliente(_conv?.mensagens ?? const []),
      mensagens: () => paraOCopiloto(_conv?.mensagens ?? const []),
    );
    if (r == null || !mounted) return;
    porNoCampo(widget.texto, r.texto);
    setState(() {
      _aviso = r.doCopiloto ? 'Sugestão do copiloto: confira e mude o que quiser antes de enviar.' : null;
      _avisoDeErro = false;
    });
    widget.foco.requestFocus();
  }

  @override
  Widget build(BuildContext context) {
    final conv = _conv;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (_erro != null) TiraDaConversa('Não consegui ler a conversa agora ($_erro). ${conv != null ? 'Mostrando a última leitura; ' : ''}tentando de novo em instantes.', erro: true),
      if (conv?.aviso != null) TiraDaConversa(conv!.aviso!),
      Expanded(
        child: conv == null
            ? (_erro == null ? const Center(child: CircularProgressIndicator()) : const SizedBox.shrink())
            : conv.mensagens.isEmpty
                ? VazioDaConversa(['Ainda não há mensagens desta conversa.', ?conv.rodape].join('\n\n'))
                : ListaDeMensagens(
                    mensagens: [for (final m in conv.mensagens) _naTela(m)],
                    aoEncaminhar: widget.aoEncaminhar,
                    rodape: conv.rodape == null
                        ? null
                        : Padding(
                            padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
                            child: Text(conv.rodape!, textAlign: TextAlign.center, style: const TextStyle(fontSize: 12, color: kTinta2)),
                          ),
                  ),
      ),
      ?_embaixo(conv),
    ]);
  }

  /// A barra de escrever, ou por que não se escreve agora.
  Widget? _embaixo(ConversaLida? conv) {
    final c = widget.caso;
    if (!c.aberto) return CasoResolvido(c);
    if (!widget.podeResponder) return const NoLugarDaBarra('Quem responde é a gerência ou a supervisão. Assuma o caso e chame quem responde.');
    if (conv == null) return null;
    if (!conv.podeEnviar) return conv.motivoSemEnvio == null ? null : NoLugarDaBarra(conv.motivoSemEnvio!);
    return BarraDeEscrever(
      texto: widget.texto,
      foco: widget.foco,
      dica: 'Responder a ${c.primeiroNome}…',
      rotuloDoEnvio: _rotuloDoEnvio,
      enviando: _enviando,
      aoEnviar: _enviar,
      aoVerProntas: _verProntas,
      maximo: widget.canal == CanalDaConversa.chat ? textoMaxDoChat : null,
      aviso: _aviso,
      avisoDeErro: _avisoDeErro,
    );
  }

  MensagemNaTela _naTela(MensagemDaConversa m) => MensagemNaTela(
        id: m.id,
        daLoja: m.daLoja,
        quem: m.quem,
        quando: m.quando,
        conteudo: Text(m.texto),
        situacao: m.situacao,
        falhou: m.falhou,
        paraEncaminhar: _encaminhavel(m) ? m.texto : null,
      );
}
