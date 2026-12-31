import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import '../abrir.dart';
import '../api.dart';
import '../conversa.dart';
import '../entregador_do_caso.dart';
import '../historico_do_cliente.dart';
import '../modelo.dart';
import '../rascunhos.dart';
import '../tema.dart';
import 'barra_de_escrever.dart';
import 'bloco_da_decisao.dart';
import 'cabecalho_do_caso.dart';
import 'conversa_do_canal.dart';
import 'conversa_do_whatsapp.dart';
import 'corpo_sem_conversa.dart';
import 'disputa_do_ifood.dart';
import 'endereco_depois_que_saiu.dart';
import 'faixa_do_caso.dart';
import 'folha.dart';
import 'folha_do_entregador.dart';
import 'folha_do_historico.dart';
import 'folha_do_pedido.dart';
import 'folha_do_problema.dart';
import 'mudar_o_nivel.dart';
import 'passar_o_caso.dart';
import 'pedido_da_99.dart';

/// UM CASO: a conversa ocupa a tela, com a barra de escrever presa embaixo. Em cima, o cabeçalho (quem é, assumir, resolver e o ⋮), a
/// faixa Problema · Pedido · Entregador · Histórico (cada um abre a sua folha) e, quando há o que decidir, o bloco da decisão. As ações são as
/// mesmas do computador; quem confere cada uma é o servidor.
class TelaCaso extends StatefulWidget {
  final Caso caso;
  const TelaCaso({super.key, required this.caso});

  @override
  State<TelaCaso> createState() => _TelaCasoState();
}

/// Altura da barra de escrever: o aviso de rodapé aparece acima dela, sem cobrir o campo.
const _alturaDaBarra = 84.0;

class _TelaCasoState extends State<TelaCaso> {
  final Sessao _eu = Api.sessao!;
  late Caso _c = widget.caso;
  DateTime _agora = DateTime.now();
  Timer? _tCaso;
  Timer? _tRelogio;
  Timer? _tEntregador;
  int _leitura = 0;
  /// Leituras em curso: numa rede lenta o relógio espera a anterior — senão cada volta jogaria fora a resposta da outra.
  int _lendo = 0;
  bool _fazendo = false;
  bool _decisaoAberta = true;

  // O texto da resposta mora aqui: a decisão ("Não dá: responder ao cliente") também escreve nele, e ele fica guardado por caso.
  late final _texto = TextEditingController(text: Rascunhos.de(widget.caso.id));
  final _campo = FocusNode();

  EntregadorDoCaso? _entregador;
  int _leituraDoEntregador = 0;

  /// Os outros pedidos e as reclamações de quem está no caso (null = ainda não li, ou não consegui).
  HistoricoDoCliente? _historico;
  int _leituraDoHistorico = 0;

  /// Até quando a pessoa já viu o que o entregador fez, por caso. Só na memória do app: é um sinal, não um registro.
  static final Map<String, DateTime> _vistoAte = {};
  bool get _entregadorRespondeu {
    final ultima = _entregador?.ultimaResposta;
    final visto = _vistoAte[_c.id];
    return ultima != null && (visto == null || ultima.isAfter(visto));
  }
  String? _ultimaDoCliente;

  bool get _whatsapp => _c.canal == 'whatsapp' && (_c.telefone ?? '').isNotEmpty;
  bool get _temConversa => (_whatsapp && _eu.conversa) || conversaDoCaso(_c) != null;
  bool get _meu => _c.responsavelId == _eu.colaboradorId;

  /// O caso da plataforma se fecha pela resposta a ela (ou pelo prazo dela): assumir, aguardar e resolver o esconderiam.
  bool get _podeAgir => _c.aberto && !_c.daPlataforma;
  bool get _naRua => _c.pedidoStatus == 'despachado';

  @override
  void initState() {
    super.initState();
    _texto.addListener(() => Rascunhos.guardar(_c.id, _texto.text));
    _campo.addListener(() {
      if (mounted) setState(() {});
    });
    _tCaso = Timer.periodic(const Duration(seconds: 10), (_) {
      if (_lendo == 0) _reler();
    });
    _tRelogio = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted && _c.prazoEm != null) setState(() => _agora = DateTime.now());
    });
    _tEntregador = Timer.periodic(const Duration(seconds: 20), (_) {
      if (_naRua) _lerEntregador();
    });
    _lerEntregador();
    _lerHistorico();
  }

  @override
  void dispose() {
    _tCaso?.cancel();
    _tRelogio?.cancel();
    _tEntregador?.cancel();
    _texto.dispose();
    _campo.dispose();
    super.dispose();
  }

  void _avisar(String texto, {bool erro = false}) => avisar(context, texto, erro: erro, folga: _temConversa ? _alturaDaBarra : 0);

  /// O caso como está agora (outra pessoa pode ter pegado ou resolvido).
  Future<void> _reler() async {
    final n = ++_leitura;
    _lendo++;
    try {
      final r = await Api.fila();
      final achou = ((r['casos'] as List?) ?? const []).whereType<Map>().where((m) => '${m['id']}' == _c.id).toList();
      if (!mounted || n != _leitura) return;
      if (achou.isEmpty) {
        // Saiu da fila aberta: foi resolvido (aqui ou no computador).
        if (_c.aberto) setState(() => _c = Caso({..._c.bruto, 'situacao': 'resolvido'}));
        return;
      }
      final antes = _c.pedidoStatus;
      setState(() {
        _c = Caso(Map<String, dynamic>.from(achou.first));
        _agora = DateTime.now();
      });
      if (_c.pedidoStatus != antes) _lerEntregador();
    } catch (_) {
      // sem rede: fica o que está na tela
    } finally {
      _lendo--;
    }
  }

  /// Quem está com o pedido (a faixa, o "Encaminhar" e o ⋮). Só depois que ele sai da loja; não leu, a tela segue sem isso — a folha
  /// diz o porquê a quem a abrir.
  Future<void> _lerEntregador() async {
    if (!_c.temPedido || !const {'despachado', 'entregue', 'concluido'}.contains(_c.pedidoStatus)) return;
    final n = ++_leituraDoEntregador;
    try {
      final e = EntregadorDoCaso.ler(await Api.entregadorDoCaso(_c.id));
      if (mounted && n == _leituraDoEntregador) setState(() => _entregador = e);
    } on ApiErro {/* fica o que já se sabia */}
  }

  /// Uma vez, ao abrir: a faixa só fala do histórico quando sabe que há. Não leu, a tela segue sem isso e o ⋮ continua abrindo a folha,
  /// que diz o porquê.
  Future<void> _lerHistorico() async {
    final n = ++_leituraDoHistorico;
    try {
      final h = HistoricoDoCliente.ler(await Api.historicoDoCliente(_c.id));
      if (mounted && h != null && n == _leituraDoHistorico) setState(() => _historico = h);
    } on ApiErro {/* a folha diz o porquê */}
  }

  Future<void> _fazer(Future<void> Function() acao, String feito, {bool sai = false}) async {
    if (_fazendo) return;
    setState(() => _fazendo = true);
    try {
      await acao();
      if (!mounted) return;
      if (sai) {
        avisar(context, feito);
        Navigator.of(context).pop();
        return;
      }
      _avisar(feito);
      await _reler();
    } on ApiErro catch (e) {
      if (mounted) _avisar(e.mensagem, erro: true);
      await _reler();
    } finally {
      if (mounted) setState(() => _fazendo = false);
    }
  }

  void _assumir() => _fazer(() => Api.pegar(_c.id), 'O caso é seu.');

  void _aguardar() => _fazer(
        () => Api.aguardar(_c.id, _c.situacao != 'aguardando'),
        _c.situacao == 'aguardando' ? 'O caso voltou.' : 'Aguardando o cliente.',
      );

  /// Responder a um caso sem ninguém assume antes. O servidor decide: se outra pessoa pegou no meio (409), nada sai e a barra diz quem foi.
  /// Outra falha não segura a resposta ao cliente: assumir é ajuda (a mesma regra do computador).
  Future<String?> _assumirAntes() async {
    if (!_podeAgir || _c.responsavelId != null) return null;
    try {
      await Api.pegar(_c.id);
      if (!mounted) return null;
      setState(() {
        _c = Caso({
          ..._c.bruto,
          'responsavelId': _eu.colaboradorId,
          'responsavelNome': _eu.nome,
          'pegoEm': DateTime.now().toUtc().toIso8601String(),
          if (_c.situacao == 'fila') 'situacao': 'com_alguem',
        });
      });
      _reler();
      return null;
    } on ApiErro catch (e) {
      _reler();
      return e.status == 409 ? e.mensagem : null;
    }
  }

  // ===================== O endereço depois que o pedido saiu (PR 3b-2) =====================

  /// "Mudar o endereço e avisar o entregador": a mesma ação do computador. Mudou, abre a mensagem pronta no WhatsApp do
  /// entregador (fora do app); foi ao servidor da loja, avisa que vale quando a loja aplicar.
  Future<void> _mudarEndereco(String taxa, Uri? link) async {
    if (_fazendo) return;
    setState(() => _fazendo = true);
    try {
      final r = await Api.mudarEnderecoDepoisQueSaiu(_c.id, taxa);
      if (!mounted) return;
      final repetido = r['repetido'] == true;
      _avisar(
        repetido
            ? 'Este endereço já tinha sido mudado.'
            : r['situacao'] == 'pedida'
                ? 'Mudança enviada ao servidor da loja: vale quando a loja aplicar.'
                : 'Endereço mudado. Avise o entregador pela mensagem pronta.',
      );
      if (!repetido && link != null) await abrirLink(context, link);
    } on ApiErro catch (e) {
      if (mounted) _avisar(e.mensagem, erro: true);
    } finally {
      if (mounted) setState(() => _fazendo = false);
      await _reler();
    }
  }

  /// "Não dá: responder ao cliente": o rascunho vai para o campo da conversa (nunca sai sozinho).
  Future<void> _responderNaoDa(String texto) async {
    porNoCampo(_texto, texto);
    _campo.requestFocus();
  }

  // ===================== As ações do ⋮ =====================

  Future<void> _passar() async {
    List<dynamic> equipe;
    try {
      equipe = await Api.equipe();
    } on ApiErro catch (e) {
      if (mounted) _avisar(e.mensagem, erro: true);
      return;
    }
    if (!mounted) return;
    final para = await escolherParaQuem(context, caso: _c, equipe: equipe.whereType<Map>().toList());
    if (para == null || !mounted) return;
    await _fazer(() => Api.passar(_c.id, para == 'fila' ? null : para), para == 'fila' ? 'O caso voltou para a fila.' : 'Caso passado.', sai: true);
  }

  /// O nível novo e o motivo numa folha; vai junto o nível que a pessoa viu (`visto`). Se o caso mudou no meio, o servidor
  /// recusa (409 `NIVEL_MUDOU`, nada gravado) e o app relê; descer abaixo dos sinais o servidor só deixa a gerente e o
  /// presidente — a folha só avisa antes.
  Future<void> _mudarNivel() async {
    final visto = _c.nivel;
    final escolha = await showModalBottomSheet<({int nivel, String motivo})>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (ctx) => MudarONivel(agora: visto, minimo: _c.minimoDosSinais, decide: _eu.decide),
    );
    if (escolha == null || !mounted || _fazendo) return;
    setState(() => _fazendo = true);
    try {
      await Api.mudarNivel(_c.id, escolha.nivel, escolha.motivo, visto);
      if (mounted) _avisar('Nível mudado para ${nomeDoNivel[escolha.nivel]}. Ficou na auditoria com o motivo.');
    } on ApiErro catch (e) {
      // NIVEL_MUDOU: o caso mudou de nível enquanto a folha estava aberta — o servidor não gravou; o app relê.
      if (mounted) _avisar(e.mensagem, erro: true);
    } finally {
      if (mounted) setState(() => _fazendo = false);
      await _reler();
    }
  }

  Future<void> _resolver() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Resolver o caso?'),
        content: Text('O caso sai da fila e vai para "Feitos".${_whatsapp ? ' O robô volta a responder na conversa.' : ''}'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Voltar')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Resolver')),
        ],
      ),
    );
    if (ok == true && mounted) await _fazer(() => Api.resolver(_c.id), 'Caso resolvido.', sai: true);
  }

  Future<void> _ligar() async {
    final uri = ligarPara(_c);
    if (uri == null) return;
    var abriu = false;
    try {
      abriu = await Abrir.link(uri);
    } catch (_) {/* sem app de telefone */}
    if (!abriu && mounted) _avisar('Não deu para abrir o telefone neste celular.', erro: true);
  }

  Future<void> _verProblema() async {
    final a = await abrirFolha<AcaoDoCaso>(
      context,
      (_) => FolhaDoProblema(
        caso: _c,
        meu: _meu,
        podeMudarNivel: _acoes.contains(AcaoDoCaso.mudarNivel),
        podeLigar: _acoes.contains(AcaoDoCaso.ligar),
        comWhatsapp: _whatsapp && _eu.conversa,
        agora: DateTime.now(),
      ),
    );
    if (a != null && mounted) _escolher(a);
  }

  void _verPedido() => abrirFolha<void>(context, (_) => FolhaDoPedido(caso: _c));

  void _verHistorico() => abrirFolha<void>(
        context,
        (_) => FolhaDoHistorico(
          caso: _c,
          lido: _historico,
          aoLer: (h) {
            _leituraDoHistorico++; // a leitura da abertura, se ainda está a caminho, é mais velha que esta
            if (mounted) setState(() => _historico = h);
          },
        ),
      );

  Future<void> _verEntregador([String? encaminhar]) async {
    await abrirFolha<void>(context, (_) => FolhaDoEntregador(caso: _c, lido: _entregador, encaminhar: encaminhar, ultimaDoCliente: _ultimaDoCliente, aoLer: (e) => _entregador = e));
    if (!mounted) return;
    final ultima = _entregador?.ultimaResposta;
    setState(() {
      if (ultima != null) _vistoAte[_c.id] = ultima;
    });
    _lerEntregador();
  }

  /// O que o ⋮ oferece agora.
  List<AcaoDoCaso> get _acoes => [
        // Aguardando e sem ninguém: o botão do cabeçalho é o "Retomar"; assumir fica aqui.
        if (_podeAgir && _c.responsavelId == null && _c.situacao == 'aguardando') AcaoDoCaso.assumir,
        if (_podeAgir) ...[AcaoDoCaso.passar, AcaoDoCaso.aguardar],
        if (_podeAgir && _c.triagem != null) AcaoDoCaso.mudarNivel,
        AcaoDoCaso.detalhes,
        if (_c.temPedido) AcaoDoCaso.pedido,
        AcaoDoCaso.historico,
        if (_entregador?.temEntregador ?? false) AcaoDoCaso.entregador,
        if (ligarPara(_c) != null) AcaoDoCaso.ligar,
      ];

  void _escolher(AcaoDoCaso a) {
    switch (a) {
      case AcaoDoCaso.assumir:
        _assumir();
      case AcaoDoCaso.passar:
        _passar();
      case AcaoDoCaso.aguardar:
        _aguardar();
      case AcaoDoCaso.mudarNivel:
        _mudarNivel();
      case AcaoDoCaso.detalhes:
        _verProblema();
      case AcaoDoCaso.pedido:
        _verPedido();
      case AcaoDoCaso.historico:
        _verHistorico();
      case AcaoDoCaso.entregador:
        _verEntregador();
      case AcaoDoCaso.ligar:
        _ligar();
    }
  }

  // ===================== Tela =====================

  /// O que a loja precisa decidir neste caso (nulo = nada): as mesmas peças e condições do computador.
  ({String titulo, Widget corpo})? get _decisao {
    if (_c.tipo == 'disputa') {
      return (titulo: 'Disputa do iFood', corpo: DisputaDoIfood(caso: _c, agora: _agora, decide: _eu.decide, aoResponder: _reler));
    }
    if (_c.tipo == 'cancelamento_99' || _c.tipo == 'reembolso_99') {
      return (titulo: _c.rotulo, corpo: PedidoDa99(caso: _c, agora: _agora, decide: _eu.decide, aoResponder: _reler));
    }
    if (_c.endereco != null) {
      return (
        titulo: 'Endereço depois que o pedido saiu',
        corpo: EnderecoDepoisQueSaiu(
          caso: _c,
          e: _c.endereco!,
          fazendo: _fazendo,
          aoMudar: _mudarEndereco,
          aoResponder: _temConversa && _eu.conversa && _c.aberto ? _responderNaoDa : null,
        ),
      );
    }
    if (_c.tipo == 'cancelamento' && _c.aberto) {
      return (
        titulo: 'Aceitar ou recusar o cancelamento',
        corpo: const Padding(
          padding: EdgeInsets.only(bottom: 10),
          child: Text('No computador, na tela Atendimento, com a senha de quem decide (lá dá para escolher o que volta para o estoque).', style: TextStyle(color: kNavy)),
        ),
      );
    }
    // O prazo que se responde FORA do Regem (a mudança que o cliente pediu pelo app do iFood, 5 min): o que ele pediu, onde e até quando.
    if (_c.prazoEm != null && _c.aberto) {
      return (
        titulo: _c.detalhe['mudancaPeloApp'] is Map ? 'Responder no Gestor do iFood' : 'Tem prazo para responder',
        corpo: Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: Text((_c.mensagem ?? '').trim().isEmpty ? 'Até ${hora(_c.prazoEm)} para responder.' : _c.mensagem!.trim(), style: const TextStyle(color: kNavy)),
        ),
      );
    }
    return null;
  }

  bool get _prazoCorrendo => _c.aberto && _c.prazoEm != null && _c.detalhe['resposta'] == null;

  /// [escrevendo]: com o teclado aberto, fica só o título com o relógio.
  Widget? _blocoDaDecisao(double? alturaMax, {bool escrevendo = false}) {
    final d = _decisao;
    if (d == null) return null;
    final correndo = _prazoCorrendo;
    final aberta = _decisaoAberta && !escrevendo;
    // A disputa e o pedido da 99 já mostram o relógio deles por extenso; o prazo que se responde fora do Regem só tem o do título.
    final comRelogioDentro = _c.daPlataforma;
    return BlocoDaDecisao(
      titulo: d.titulo,
      relogio: correndo && !(aberta && comRelogioDentro) ? tempoAte(_c.prazoEm, _agora) : '',
      apertado: correndo && _c.prazoEm!.difference(_agora).inSeconds < 120,
      aberta: aberta,
      aoAlternar: () {
        if (escrevendo) _campo.unfocus(); // quem toca no título quer ver a decisão: o teclado dá o lugar a ela
        setState(() => _decisaoAberta = escrevendo || !_decisaoAberta);
      },
      alturaMax: alturaMax,
      filho: d.corpo,
    );
  }

  @override
  Widget build(BuildContext context) {
    // Escrevendo com o teclado aberto, o lugar é da conversa: a faixa e a decisão voltam quando ele fecha. O prazo que corre não some: dele
    // fica o título com o relógio.
    final escrevendo = _temConversa && _campo.hasFocus && MediaQuery.viewInsetsOf(context).bottom > 0;
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.dark,
      child: Scaffold(
        backgroundColor: Colors.white,
        body: SafeArea(
          bottom: false,
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            CabecalhoDoCaso(
              caso: _c,
              meu: _meu,
              podeAgir: _podeAgir,
              fazendo: _fazendo,
              aoAssumir: _assumir,
              aoRetomar: _aguardar,
              aoResolver: _resolver,
              acoes: _acoes,
              aoEscolher: _escolher,
            ),
            Expanded(
              child: _temConversa
                  ? LayoutBuilder(
                      builder: (context, cx) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                        Offstage(offstage: escrevendo, child: _faixa()),
                        Offstage(
                          offstage: escrevendo && !_prazoCorrendo,
                          child: _blocoDaDecisao(cx.maxHeight * 0.45, escrevendo: escrevendo) ?? const SizedBox.shrink(),
                        ),
                        Expanded(child: ColoredBox(color: kFundoDaConversa, child: _conversa())),
                      ]),
                    )
                  : SingleChildScrollView(
                      child: SafeArea(
                        top: false,
                        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                          _faixa(),
                          ?_blocoDaDecisao(null),
                          CorpoSemConversa(caso: _c, semPermissao: _whatsapp && !_eu.conversa),
                        ]),
                      ),
                    ),
            ),
          ]),
        ),
      ),
    );
  }

  Widget _faixa() => FaixaDoCaso(
        caso: _c,
        entregador: _naRua && (_entregador?.temEntregador ?? false) ? (_entregador!.nome ?? 'Entregador') : null,
        respondeu: _entregadorRespondeu,
        aoVerProblema: _verProblema,
        aoVerPedido: _verPedido,
        aoVerEntregador: _verEntregador,
        historico: _historico,
        aoVerHistorico: _verHistorico,
      );

  Widget _conversa() {
    final encaminhar = _c.aberto && _naRua && (_entregador?.podeAvisar ?? false) ? (String t) => unawaited(_verEntregador(t)) : null;
    void ultima(String? t) => _ultimaDoCliente = t;
    final canal = conversaDoCaso(_c);
    if (canal != null) {
      return ConversaDoCanal(
        key: ValueKey('conversa-${_c.id}'),
        caso: _c,
        canal: canal,
        podeResponder: _eu.conversa,
        texto: _texto,
        foco: _campo,
        antesDeEnviar: _assumirAntes,
        aoEncaminhar: encaminhar,
        aoLerUltima: ultima,
      );
    }
    return ConversaDoWhatsapp(
      key: ValueKey('conversa-${_c.id}'),
      caso: _c,
      texto: _texto,
      foco: _campo,
      antesDeEnviar: _assumirAntes,
      aoEncaminhar: encaminhar,
      aoLerUltima: ultima,
    );
  }
}
