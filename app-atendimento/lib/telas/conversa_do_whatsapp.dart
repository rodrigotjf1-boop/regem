import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../conversa.dart';
import '../foto_para_mandar.dart';
import '../modelo.dart';
import '../rascunhos.dart';
import '../tema.dart';
import 'barra_de_escrever.dart';
import 'folha_das_prontas.dart';
import 'foto_da_conversa.dart';
import 'lista_de_mensagens.dart';
import 'mandar_foto.dart';
import 'tira_da_conversa.dart';

/// A CONVERSA DO WHATSAPP do caso (a mesma caixa de Delivery › WhatsApp): as mensagens ocupam a tela e a barra de escrever fica presa
/// embaixo. Relê a cada 5 s — só a leitura mais nova vale, e "não li" aparece sem apagar o que estava.
class ConversaDoWhatsapp extends StatefulWidget {
  final Caso caso;

  /// O campo é da tela do caso: a decisão ("Não dá: responder ao cliente") também escreve nele, e o texto fica guardado por caso.
  final TextEditingController texto;
  final FocusNode foco;

  final AntesDeEnviar antesDeEnviar;
  final void Function(String texto)? aoEncaminhar;

  /// A última mensagem do cliente (o "Encaminhar mensagem do cliente" da folha do entregador).
  final void Function(String? texto) aoLerUltima;
  const ConversaDoWhatsapp({
    super.key,
    required this.caso,
    required this.texto,
    required this.foco,
    required this.antesDeEnviar,
    required this.aoEncaminhar,
    required this.aoLerUltima,
  });

  @override
  State<ConversaDoWhatsapp> createState() => _ConversaDoWhatsappState();
}

class _ConversaDoWhatsappState extends State<ConversaDoWhatsapp> {
  String? _jids;
  List<Map<String, dynamic>>? _msgs;

  /// A mensagem que está saindo: aparece na hora, com "enviando…", até a leitura seguinte trazer a de verdade.
  Map<String, dynamic>? _saindo;
  String? _erro;
  int _leitura = 0;
  /// Leituras em curso: numa rede lenta o relógio espera a anterior — senão cada volta jogaria fora a resposta da outra.
  int _lendo = 0;
  bool _abrindo = false;
  bool _enviando = false;
  String? _aviso;
  bool _avisoDeErro = true;
  Timer? _t;
  // A janela de 24 h da API oficial, como a lista de conversas do servidor diz (a foto fora dela não sai — FC-3).
  String? _janela;
  num? _ultimaEntrada;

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

  /// Acha a conversa do cliente na caixa (uma vez) e lê as mensagens. Sem rede na primeira vez, a volta seguinte tenta de novo.
  Future<void> _ler() async {
    if (_jids == null) {
      if (_abrindo) return;
      _abrindo = true;
      try {
        final numero = numeroDoWhatsapp(widget.caso.telefone);
        final lista = await Api.conversas();
        final achou = lista.whereType<Map>().where((x) => mesmoNumero('${x['telefone'] ?? ''}', numero)).toList();
        final jids = achou.isNotEmpty && achou.first['jids'] is List && (achou.first['jids'] as List).isNotEmpty
            ? (achou.first['jids'] as List).join(',')
            : '$numero@s.whatsapp.net';
        if (!mounted) return;
        setState(() {
          _jids = jids;
          _janela = achou.isNotEmpty ? achou.first['janela'] as String? : null;
          _ultimaEntrada = achou.isNotEmpty ? achou.first['ultimaEntrada'] as num? : null;
        });
      } on ApiErro catch (e) {
        if (mounted) setState(() => _erro = e.mensagem);
        return;
      } finally {
        _abrindo = false;
      }
    }
    final n = ++_leitura;
    _lendo++;
    try {
      final m = await Api.mensagens(_jids!);
      if (!mounted || n != _leitura) return;
      final todas = m.whereType<Map>().map((x) => Map<String, dynamic>.from(x)).toList();
      setState(() {
        _msgs = todas.length > 40 ? todas.sublist(todas.length - 40) : todas;
        if (!_enviando) _saindo = null;
        _erro = null;
      });
      final doCliente = todas.reversed.where((x) => x['fromMe'] != true && legendaDaMidia(x['texto']).isNotEmpty);
      widget.aoLerUltima(doCliente.isEmpty ? null : legendaDaMidia(doCliente.first['texto']));
    } on ApiErro catch (e) {
      if (mounted && n == _leitura) setState(() => _erro = e.mensagem);
    } finally {
      _lendo--;
    }
  }

  void _relerLogo() => Future<void>.delayed(const Duration(milliseconds: 800), () {
        if (mounted) _ler();
      });

  Future<void> _enviar() async {
    final t = widget.texto.text.trim();
    if (t.isEmpty || _enviando) return;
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
      tirarDoCampo(widget.texto, t);
      setState(() => _saindo = {'id': 'saindo', 'fromMe': true, 'texto': t, 'timestamp': DateTime.now().millisecondsSinceEpoch ~/ 1000});
      await Api.enviar(numeroDoWhatsapp(widget.caso.telefone), t);
      _relerLogo();
    } on ApiErro catch (e) {
      _devolver(t);
      if (mounted) {
        setState(() {
          _saindo = null;
          _aviso = e.mensagem;
          _avisoDeErro = true;
        });
        _relerLogo();
      }
    } finally {
      if (mounted) setState(() => _enviando = false);
    }
  }

  /// A mensagem não foi: o texto volta para o campo, sem apagar o que a pessoa começou depois — ou para o rascunho, se ela já saiu.
  void _devolver(String t) {
    if (!mounted) {
      final outro = Rascunhos.de(widget.caso.id).trim();
      Rascunhos.guardar(widget.caso.id, outro.isEmpty ? t : '$t\n$outro');
      return;
    }
    final outro = widget.texto.text.trim();
    porNoCampo(widget.texto, outro.isEmpty ? t : '$t\n$outro');
  }

  /// O 📷 (Fase 2 da foto na conversa): a câmera ou a galeria → a prévia → "Mandar foto". Foi, ou a resposta não veio:
  /// a conversa é relida (mostra a foto que saiu).
  Future<void> _mandarFoto() async {
    final nome = (widget.caso.cliente ?? '').trim();
    final r = await mandarFotoNaConversa(
      context,
      numero: numeroDoWhatsapp(widget.caso.telefone),
      nome: nome.isEmpty ? 'O cliente' : nome,
      foraDaJanela: foraDaJanela(_janela, _ultimaEntrada, _msgs ?? const []),
      antesDeEnviar: widget.antesDeEnviar,
    );
    if (!mounted || r == null) return;
    if (r) avisar(context, 'Foto mandada.', folga: 84);
    _relerLogo();
  }

  List<String> get _prontas => prontasDoTipo[widget.caso.tipo] ?? prontasDoTipo['geral']!;

  Future<void> _verProntas() async {
    final r = await escolherResposta(
      context,
      casoId: widget.caso.id,
      prontas: _prontas,
      temDoCliente: (_msgs ?? const []).any((m) => m['fromMe'] != true && '${m['texto'] ?? ''}'.trim().isNotEmpty),
      mensagens: () => [
        for (final m in _msgs ?? const <Map<String, dynamic>>[])
          if ('${m['texto'] ?? ''}'.trim().isNotEmpty) {'de': m['fromMe'] == true ? 'loja' : 'cliente', 'texto': '${m['texto']}'},
      ],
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
    final c = widget.caso;
    final msgs = _msgs;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (_erro != null) TiraDaConversa('Não consegui ler a conversa agora ($_erro). ${msgs != null ? 'Mostrando a última leitura; ' : ''}tentando de novo em instantes.', erro: true),
      Expanded(
        child: msgs == null
            ? (_erro == null ? const Center(child: CircularProgressIndicator()) : const SizedBox.shrink())
            : msgs.isEmpty && _saindo == null
                ? const VazioDaConversa('Ainda não há mensagens com este cliente. Você pode escrever a primeira.')
                : ListaDeMensagens(mensagens: [for (final m in msgs) _naTela(m), if (_saindo != null) _naTela(_saindo!, saindo: true)], aoEncaminhar: widget.aoEncaminhar),
      ),
      if (c.aberto)
        BarraDeEscrever(
          texto: widget.texto,
          foco: widget.foco,
          dica: 'Responder a ${c.primeiroNome}…',
          rotuloDoEnvio: 'Enviar',
          enviando: _enviando,
          aoEnviar: _enviar,
          aoVerProntas: _verProntas,
          aoMandarFoto: _mandarFoto,
          fotoLigada: _jids != null,
          aviso: _aviso,
          avisoDeErro: _avisoDeErro,
        )
      else
        CasoResolvido(c),
    ]);
  }

  MensagemNaTela _naTela(Map<String, dynamic> m, {bool saindo = false}) {
    final minha = m['fromMe'] == true;
    final texto = (m['texto'] ?? '').toString();
    final ts = (m['timestamp'] as num?)?.toInt() ?? 0;
    final midia = m['midia'];
    final legenda = legendaDaMidia(texto);
    final Widget conteudo;
    final mk = m['midiaKey'];
    final id = '${(mk is Map ? mk['id'] : null) ?? m['id'] ?? ''}';
    if (ehFoto(midia)) {
      // A foto (09/12/2026): a mesma rota da tela do computador, pelo id da mensagem e o 1º jid da conversa.
      conteudo = FotoDaConversa(
        key: ValueKey('foto-$id'),
        id: id,
        jid: (_jids ?? '').split(',').first,
        daLoja: minha,
        figurinha: midia == 'figurinha',
        legenda: legenda,
      );
    } else if (midia != null) {
      conteudo = Text(legenda.isEmpty ? rotuloDaMidia(midia) : '${rotuloDaMidia(midia)} · $legenda');
    } else {
      conteudo = Text(texto);
    }
    return MensagemNaTela(
      id: '${m['id'] ?? ts}',
      daLoja: minha,
      quando: ts > 0 ? DateTime.fromMillisecondsSinceEpoch(ts * 1000) : null,
      conteudo: conteudo,
      situacao: saindo ? 'enviando…' : null,
      paraEncaminhar: minha ? null : legenda,
    );
  }
}
