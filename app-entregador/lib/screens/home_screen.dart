import 'dart:async';
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart'; // SystemSound/HapticFeedback — alerta de pedido pronto
import 'package:connectivity_plus/connectivity_plus.dart';
import '../acerto.dart';
import '../api.dart';
import '../bordas.dart';
import '../location.dart';
import '../oferta.dart';
import '../outbox.dart';
import '../recursos.dart';
import '../theme.dart';
import '../widgets/regem_mark.dart';
import '../widgets/cartao_do_acerto.dart';
import '../widgets/cartao_do_prestador.dart';
import '../widgets/link_da_politica.dart';
import '../widgets/logo_do_canal.dart';
import '../chat_visto.dart';
import '../notificacoes.dart';
import 'aviso_screen.dart';
import 'entregas_screen.dart';
import 'login_screen.dart';
import 'scanner_screen.dart';
import 'pedido_screen.dart';

/// Quem não usa a fila, no app sem as opções trabalhistas: o motivo e o que fazer, sem falar do vínculo.
const kFilaNaoLiberada = 'A fila não está liberada para o seu cadastro';
const kPedirALoja = 'Peça à loja para conferir. Enquanto isso, escaneie o cupom do pedido para levar uma entrega.';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> with WidgetsBindingObserver {
  Map<String, dynamic>? _perfil;
  List<dynamic> _pedidos = [];
  Map<String, dynamic>? _saida; // { saida, paradas: [...] } — roteiro multi-parada
  Map<String, dynamic>? _ganhos;
  // AE-12 (08/12/2026) — "A acertar com a loja": as comandas que ainda estão comigo e o total por forma, com o troco (o número da
  // gaveta do acerto na loja). `_acerto` é a última leitura que deu certo; a falha fica marcada à parte (V37: "não li" nunca vira
  // "nada em aberto"). O servidor sem a rota (404, antes do deploy) esconde o cartão até a próxima leitura completa.
  Map<String, dynamic>? _acerto;
  DateTime? _acertoLidoEm;
  bool _acertoFalhou = false;
  bool _acertoSemRota = false;
  String? _marcaDoAcerto; // a marca dos pedidos na última leitura do cartão: mudou, a volta de 30 s relê
  bool _lendoAcerto = false;
  bool _compartilhaContato = false; // opt-in: mandar meu contato no aviso ao cliente
  Map<String, dynamic>? _fila; // estado do botão da fila (máquina de estados — Frente 2)
  bool _filaBusy = false; // ação da fila em andamento (evita duplo toque)
  Timer? _filaTimer; // poll do estado da fila (posição/pronto) — do MEI prestador, o dos pedidos oferecidos
  // O MEI prestador (frente 5 da contratação) não entra na fila: fica disponível de onde estiver e aceita ou recusa o pedido que a
  // loja oferece. Ficar disponível não lê nem manda a posição. SÓ no app gerado com as opções trabalhistas (`recursos.dart`): o que
  // vai aos entregadores hoje não leva esta tela, e o servidor não a liga.
  late final PainelDoPrestador? _prestador =
      kTrabalhistasNoCodigo && opcoesTrabalhistas ? PainelDoPrestador(aoOferecer: _pedidoOferecido) : null;
  bool get _ehPrestador => opcoesTrabalhistas && _semFila;

  /// O cadastro da pessoa na loja é de quem não usa a fila (o MEI prestador). Vale a última resposta da fila; antes dela, o perfil.
  bool get _semFila {
    final fila = _fila;
    if (fila != null) return fila['botao'] == 'prestador';
    return _perfil?['prestador'] == true;
  }

  bool _alertaProntoArmado = false; // já alertei p/ o pronto atual (não repete a cada poll)
  String? _erro;
  bool _carregando = true;
  bool _online = true; // indicador de conexão (offline-first)
  int _pendentes = 0; // entregas na fila local aguardando envio
  Set<String> _pendentesIds = {}; // pedidos guardados sem sinal, aguardando confirmação
  Set<String> _chatNovos = {}; // pedidos em que o cliente escreveu no chat do iFood/99 e o entregador não viu
  StreamSubscription<List<ConnectivityResult>>? _connSub;
  // A lista dos pedidos se atualiza sozinha (revisão de 17/11/2026): o pedido que a loja despacha para mim pelo painel
  // aparecia só quando eu puxava a tela — e o GPS da entrega só ligava aí. Em segundo plano, só os avisos continuam.
  Timer? _pedidosTimer;
  bool _emSegundoPlano = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _carregar();
    _pedidosTimer = Timer.periodic(const Duration(seconds: 30), (_) {
      if (!_emSegundoPlano) _carregar(quieto: true);
    });
    _sincronizarPendentes();
    _carregarFila();
    // Poll leve do estado da fila: posição na fila muda quando outros entram/saem, e o
    // botão "Procurar" aparece quando eu viro o 1º. 8s equilibra responsividade × bateria.
    _filaTimer = Timer.periodic(const Duration(seconds: 8), (_) {
      if (!_emSegundoPlano) _carregarFila();
    });
    // Os avisos do atendimento (mig 391): a cada 20 s — com o app aberto ou em segundo plano (a localização da entrega
    // mantém o app vivo); aviso novo toca a notificação do celular.
    Notificacoes.iniciar().then((_) => _carregarAvisos());
    _avisosTimer = Timer.periodic(const Duration(seconds: 20), (_) {
      _carregarAvisos();
      if (kTrabalhistasNoCodigo && _emSegundoPlano && _ehPrestador) _prestador?.ler(); // na tela, quem lê é a volta de 8 s
    });
    _connSub = Connectivity().onConnectivityChanged.listen((r) {
      final on = r.any((x) => x != ConnectivityResult.none);
      if (mounted) setState(() => _online = on);
      if (on) _sincronizarPendentes(); // reconectou → esvazia a fila
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _connSub?.cancel();
    _filaTimer?.cancel();
    _avisosTimer?.cancel();
    _pedidosTimer?.cancel();
    _prestador?.dispose();
    super.dispose();
  }

  // Voltou para o app: atualiza na hora os pedidos, a fila, os avisos e as entregas guardadas sem sinal.
  @override
  void didChangeAppLifecycleState(AppLifecycleState estado) {
    _emSegundoPlano = estado != AppLifecycleState.resumed;
    if (estado == AppLifecycleState.resumed) {
      _carregar(quieto: true);
      _carregarFila();
      _carregarAvisos();
      _sincronizarPendentes();
    }
  }

  // ===== Os avisos do atendimento (mig 391, 10/11/2026) =====
  List<dynamic> _avisos = [];
  final Set<String> _avisosTocados = {}; // os que já tocaram a notificação (não toca de novo a cada volta)
  Timer? _avisosTimer;

  Future<void> _carregarAvisos() async {
    if (_perfil != null && _perfil!['ehEntregador'] != true) return;
    try {
      final lista = await Api.avisos();
      if (!mounted) return;
      for (final x in lista) {
        final a = x as Map;
        final id = a['id']?.toString() ?? '';
        if (id.isEmpty || _avisosTocados.contains(id)) continue;
        _avisosTocados.add(id);
        if (a['vistoEm'] != null) continue; // já abriu antes (o app reabriu): não toca de novo
        final p = (a['pedido'] as Map?) ?? const {};
        HapticFeedback.heavyImpact();
        Notificacoes.mostrar(
          '🔔 ${a['rotulo'] ?? 'Aviso do atendimento'}',
          '${tituloDoPedido(p)} · ${p['cliente'] ?? 'Cliente'}${(a['texto'] ?? '').toString().isNotEmpty ? ' — “${a['texto']}”' : ''}',
        );
      }
      setState(() => _avisos = lista);
    } catch (_) {
      // sem rede ou servidor antigo: tenta na próxima volta
    }
  }

  Future<void> _abrirAviso(Map<String, dynamic> a) async {
    await Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => AvisoScreen(aviso: a)));
    _carregarAvisos();
    _carregar();
  }

  // Esvazia a fila offline e atualiza o contador de pendentes. Se algo saiu,
  // recarrega para refletir os status já atualizados no servidor. Recusa (código errado,
  // pedido fora de rota) NUNCA some calada: avisa o entregador — o pedido segue em rota.
  Future<void> _sincronizarPendentes() async {
    final r = await Outbox.flush();
    final ids = await Outbox.pendentesIds();
    if (mounted) {
      setState(() {
        _pendentes = ids.length;
        _pendentesIds = ids;
      });
    }
    if (r.confirmadas > 0 && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('${r.confirmadas} entrega(s) pendente(s) confirmada(s) ✅')),
      );
    }
    if (r.recusadas.isNotEmpty) _avisarRecusadas(r.recusadas);
    if (r.confirmadas > 0 || r.recusadas.isNotEmpty) _carregar();
  }

  void _avisarRecusadas(List<Map<String, dynamic>> recusadas) {
    if (!mounted) return;
    HapticFeedback.heavyImpact();
    showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        icon: const Icon(Icons.error_outline, color: Colors.red, size: 36),
        title: Text(recusadas.length > 1
            ? '${recusadas.length} entregas não foram confirmadas'
            : 'Entrega não confirmada'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ...recusadas.map((e) => Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Text('Pedido #${e['numero'] ?? '?'}: ${e['motivo'] ?? 'recusado'}'),
                )),
            const Text(
              'O pedido continua em rota. Confira o código com o cliente e conclua de novo.',
              style: TextStyle(fontWeight: FontWeight.w600),
            ),
          ],
        ),
        actions: [
          FilledButton(onPressed: () => Navigator.pop(ctx), child: const Text('Entendi')),
        ],
      ),
    );
  }

  String _brl(dynamic centavos) {
    final v = (num.tryParse('${centavos ?? 0}') ?? 0) / 100.0;
    return 'R\$ ${v.toStringAsFixed(2).replaceAll('.', ',')}';
  }

  // `quieto` (a volta de 30 s e o voltar ao app): só os pedidos e o roteiro, sem a faixa de erro se a rede falhar.
  // Completo: o perfil, os ganhos e a preferência também — tudo AO MESMO TEMPO (antes, um depois do outro: cinco
  // esperas seguidas no 4G).
  Future<void> _carregar({bool quieto = false}) async {
    if (!quieto) setState(() => _erro = null);
    try {
      final r = await Future.wait<dynamic>([
        Api.pedidos(),
        Api.saida().then<dynamic>((v) => v, onError: (_) => null),
        if (!quieto) ...[
          Api.perfil(),
          // Ganhos do dia — best-effort (se a loja não configurou, vem zerado).
          Api.ganhos().then<dynamic>((v) => v, onError: (_) => <String, dynamic>{}),
          Api.preferencia().then<dynamic>((v) => v, onError: (_) => false),
        ],
      ]);
      final peds = r[0] as List<dynamic>;
      final saida = r[1] as Map<String, dynamic>?;
      if (mounted) {
        setState(() {
          if (!quieto) {
            _perfil = r[2] as Map<String, dynamic>;
            _ganhos = r[3] as Map<String, dynamic>;
            _compartilhaContato = r[4] as bool;
          }
          _pedidos = peds;
          _saida = saida;
          _carregando = false;
        });
      }
      // "A acertar com a loja" (AE-12): a leitura completa (abrir o app, puxar a tela) sempre relê o cartão; a volta de 30 s relê
      // enquanto houver comanda em aberto (o atendente pode receber a qualquer momento), quando a última leitura falhou ou quando
      // os pedidos mudaram (um despacho novo, uma entrega). Em paralelo com o resto: o GPS abaixo não espera o cartão.
      final marca = marcaDosPedidos(peds, saida);
      final leituraDoAcerto = _deveLerOAcerto(quieto, marca) ? _carregarAcerto(marca) : null;
      // "O cliente escreveu no chat" (09/11/2026): a última fala do cliente que o entregador ainda não viu.
      final novos = <String>{};
      for (final x in [...peds, ...((saida?['paradas'] as List?) ?? const [])]) {
        final m = x as Map;
        if (await ChatVisto.temNova('${m['id']}', m['ultimaNoChat'])) novos.add('${m['id']}');
      }
      if (mounted) setState(() => _chatNovos = novos);
      // GPS só com entrega ativa (LGPD + bateria): pedidos avulsos em rota OU paradas pendentes
      // numa saída (roteiro). Antes só olhava `peds` → no roteiro o GPS não ligava.
      final temSaidaAtiva =
          (saida?['paradas'] as List?)?.any((p) => (p as Map)['entregue'] != true) ?? false;
      if (peds.isNotEmpty || temSaidaAtiva) {
        LocationSender.iniciar();
      } else {
        LocationSender.parar();
      }
      // Puxar a tela termina com o cartão já relido (a leitura não lança: a falha fica no cartão).
      if (!quieto && leituraDoAcerto != null) await leituraDoAcerto;
    } catch (e) {
      // A volta automática que falha (sem rede) não pinta a tela de erro: fica o que já estava.
      if (mounted && (!quieto || _carregando)) {
        setState(() {
          _erro = e.toString().replaceFirst('Exception: ', '');
          _carregando = false;
        });
      }
    }
  }

  /// Ler o cartão "A acertar com a loja" agora? Só do entregador; a leitura completa sempre; a volta de 30 s, só quando pode ter
  /// mudado (veja `_carregar`). Uma leitura por vez.
  bool _deveLerOAcerto(bool quieto, String marca) {
    if (_lendoAcerto) return false;
    if (_perfil != null && _perfil!['ehEntregador'] != true) return false;
    if (!quieto) return true;
    if (_acertoSemRota) return false;
    return temComandaEmAberto(_acerto) || _acerto == null || _acertoFalhou || marca != _marcaDoAcerto;
  }

  /// Lê o cartão. Nunca lança: a falha marca o cartão ("não li", ou os dados de antes com a hora deles).
  Future<void> _carregarAcerto(String marca) async {
    _lendoAcerto = true;
    try {
      final a = await Api.acerto();
      if (!mounted) return;
      setState(() {
        _acerto = a;
        _acertoLidoEm = DateTime.now();
        _acertoFalhou = false;
        _acertoSemRota = false;
        _marcaDoAcerto = marca;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _acertoFalhou = true;
        // O servidor ainda sem a rota (antes do deploy): o cartão some — não há o que ler, não é "não li".
        if (e is ApiErro && e.status == 404) _acertoSemRota = true;
      });
    } finally {
      _lendoAcerto = false;
    }
  }

  Future<void> _escanear() async {
    final r = await Navigator.push<Object?>(
      context,
      MaterialPageRoute(builder: (_) => const ScannerScreen()),
    );
    if (r == null || r == false) return;
    _carregar();
    _carregarFila(); // scan em modo carrinho muda o botão p/ "Iniciar entrega(s)"
    // Pedido em rota comigo: abre direto, com o campo do código pronto.
    if (r is Map && r['abrir'] is Map) {
      await _abrir(Map<String, dynamic>.from(r['abrir'] as Map), focarCodigo: true);
    }
  }

  Future<void> _abrir(Map<String, dynamic> ped, {bool focarCodigo = false}) async {
    final ok = await Navigator.push<bool>(
      context,
      MaterialPageRoute(builder: (_) => PedidoScreen(pedido: ped, focarCodigo: focarCodigo)),
    );
    if (ok == true) {
      final ids = await Outbox.pendentesIds();
      if (mounted) {
        setState(() {
          _pendentesIds = ids;
          _pendentes = ids.length;
        });
      }
      _carregar();
    }
  }

  // Guardado sem sinal (99 ou código da loja), ainda não confirmado pelo servidor.
  bool _aguardando(Map m) => _pendentesIds.contains(m['id']);

  /// A linha de baixo do pedido na lista: o cliente e o endereço — ou o que pede atenção (sem sinal, mensagem no chat).
  String _linhaDoPedido(Map m) {
    if (_aguardando(m)) return 'Aguardando confirmação · envia quando o sinal voltar';
    if (_chatNovos.contains(m['id'])) return '💬 O cliente escreveu no chat · ${m['cliente'] ?? 'Cliente'}';
    final end = m['endereco']?.toString() ?? '';
    return '${m['cliente'] ?? 'Cliente'}${end.isNotEmpty ? ' · $end' : ''}';
  }

  Future<void> _toggleContato(bool v) async {
    setState(() => _compartilhaContato = v);
    try {
      final r = await Api.salvarPreferencia(v);
      if (mounted) setState(() => _compartilhaContato = r);
    } catch (e) {
      if (mounted) {
        setState(() => _compartilhaContato = !v); // desfaz no erro
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
        );
      }
    }
  }

  List<dynamic> get _roteiro => (_saida?['paradas'] as List?) ?? [];

  // ===== Fila (Frente 2) — máquina de estados do botão =====
  Future<void> _carregarFila() async {
    final prestador = _prestador;
    if (kTrabalhistasNoCodigo && _ehPrestador && prestador != null) {
      await prestador.ler();
      if (!mounted || !prestador.naoEhPrestador) return;
      // A loja mudou o vínculo com o app aberto: a fila volta a valer.
      setState(() {
        _perfil = _perfil == null ? null : {..._perfil!, 'prestador': false};
        _fila = null;
      });
    }
    try {
      final f = await Api.estadoFila();
      if (mounted) setState(() => _fila = f);
      if (f['botao'] == 'prestador') {
        await prestador?.ler();
        return;
      }
      // Frente 2d — alerta ao 1º da fila quando surge pedido pronto p/ puxar. Só quando a
      // condição VIRA verdadeira (não repete a cada poll); rearma quando ela sai (novo pronto
      // volta a alertar). Cobre o caso "entregador distraído" com o app aberto; o push em 2º
      // plano (tela apagada) depende de FCM/Firebase — follow-up documentado.
      final prontos = (f['prontosDisponiveis'] as num?)?.toInt() ?? 0;
      final deveAlertar = f['botao'] == 'procurar' && prontos > 0;
      if (deveAlertar && !_alertaProntoArmado) {
        _alertaProntoArmado = true;
        _alertarPedidoPronto(prontos);
      } else if (!deveAlertar) {
        _alertaProntoArmado = false;
      }
    } catch (_) {/* best-effort — não trava a home */}
  }

  // Alerta sonoro + tátil + banner: "tem pedido pronto, você é o próximo".
  void _alertarPedidoPronto(int n) {
    SystemSound.play(SystemSoundType.alert);
    Future.delayed(const Duration(milliseconds: 600), () => SystemSound.play(SystemSoundType.alert));
    HapticFeedback.heavyImpact();
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text(n > 1
          ? '🛵 $n pedidos prontos! Você é o 1º — puxe os pedidos.'
          : '🛵 Pedido pronto! Você é o 1º — puxe o pedido.'),
      backgroundColor: kVerde,
      duration: const Duration(seconds: 6),
    ));
  }

  /// A loja ofereceu um pedido: som, vibração e a notificação do celular (uma vez por oferta). Vale com o app aberto ou em segundo
  /// plano; com ele fechado não há aviso, e o cartão diz isso.
  void _pedidoOferecido(Map<String, dynamic> oferta) {
    SystemSound.play(SystemSoundType.alert);
    HapticFeedback.heavyImpact();
    Notificacoes.mostrar(
      tituloDaOferta(oferta),
      '${ondeRetirar(oferta)} · responda em ${tempoQueFalta(_prestador?.faltam(oferta) ?? 0)}',
      canal: CanalDeAviso.pedidoOferecido,
    );
  }

  void _snack(String msg, {bool erro = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(msg), backgroundColor: erro ? Colors.red : null),
    );
  }

  Future<void> _entrarFila() async {
    setState(() => _filaBusy = true);
    try {
      final p = await LocationSender.posicaoAtual();
      if (p == null) {
        throw Exception('Não consegui a sua localização. Ative o GPS e tente de novo.');
      }
      final f = await Api.filaEntrar(p.latitude, p.longitude);
      if (mounted) setState(() => _fila = f);
    } catch (e) {
      _snack(e.toString().replaceFirst('Exception: ', ''), erro: true);
    } finally {
      if (mounted) setState(() => _filaBusy = false);
    }
  }

  Future<void> _sairFila() async {
    setState(() => _filaBusy = true);
    try {
      await Api.filaSair();
      await _carregarFila();
      await _carregar();
    } catch (e) {
      _snack(e.toString().replaceFirst('Exception: ', ''), erro: true);
    } finally {
      if (mounted) setState(() => _filaBusy = false);
    }
  }

  Future<void> _procurar() async {
    setState(() => _filaBusy = true);
    try {
      final f = await Api.procurarPedidos();
      if (mounted) setState(() => _fila = f);
      final n = (f['reservados'] as num?)?.toInt() ?? 0;
      _snack(n > 0
          ? '$n pedido(s) no carrinho. Escaneie mais ou inicie a entrega.'
          : 'Nenhum pedido pronto agora. Você pode escanear um cupom ou aguardar.');
    } catch (e) {
      _snack(e.toString().replaceFirst('Exception: ', ''), erro: true);
    } finally {
      if (mounted) setState(() => _filaBusy = false);
    }
  }

  Future<void> _iniciar() async {
    setState(() => _filaBusy = true);
    try {
      await Api.iniciarEntregas();
      await _carregar(); // agora tenho saída → o roteiro aparece
      await _carregarFila(); // botão → em_entrega
    } catch (e) {
      _snack(e.toString().replaceFirst('Exception: ', ''), erro: true);
    } finally {
      if (mounted) setState(() => _filaBusy = false);
    }
  }

  // O botão principal muda conforme o meu estado na fila.
  Widget _botaoFila() {
    final botao = _fila?['botao'] as String? ?? 'entrar_fila';
    final pos = (_fila?['posicao'] as num?)?.toInt();
    final reservados = (_fila?['reservados'] as num?)?.toInt() ?? 0;
    final busy = _filaBusy;
    Widget primary(String label, IconData icon, VoidCallback? onTap) => SizedBox(
          width: double.infinity,
          child: FilledButton.icon(
            onPressed: busy ? null : onTap,
            icon: busy
                ? const SizedBox(
                    width: 18, height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                : Icon(icon),
            label: Text(label, style: const TextStyle(fontWeight: FontWeight.w700)),
          ),
        );
    final sair = TextButton.icon(
      onPressed: busy ? null : _sairFila,
      icon: const Icon(Icons.logout, size: 18),
      label: const Text('Sair da fila'),
    );
    switch (botao) {
      case 'na_fila':
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Card(
              color: kNavy.withValues(alpha: 0.06),
              child: ListTile(
                leading: const Icon(Icons.groups_rounded, color: kNavy),
                title: Text('${pos ?? '-'}º da fila',
                    style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 18)),
                subtitle: const Text('Aguarde a sua vez para puxar pedidos.'),
              ),
            ),
            sair,
          ],
        );
      case 'procurar':
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Card(
              color: kOuro.withValues(alpha: 0.12),
              child: const ListTile(
                leading: Icon(Icons.emoji_events_rounded, color: kOuro),
                title: Text('Você é o 1º da fila', style: TextStyle(fontWeight: FontWeight.w800)),
                subtitle: Text('Puxe os pedidos prontos ou escaneie os cupons.'),
              ),
            ),
            const SizedBox(height: 8),
            primary('Procurar pedido', Icons.search_rounded, _procurar),
            sair,
          ],
        );
      case 'iniciar':
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Card(
              color: kVerde.withValues(alpha: 0.10),
              child: ListTile(
                leading: const Icon(Icons.shopping_bag_rounded, color: kVerde),
                title: Text('$reservados no carrinho',
                    style: const TextStyle(fontWeight: FontWeight.w800)),
                subtitle: const Text('Escaneie ou puxe mais, e inicie quando quiser.'),
              ),
            ),
            const SizedBox(height: 8),
            primary('Iniciar entrega(s) ($reservados)', Icons.play_arrow_rounded, _iniciar),
            const SizedBox(height: 6),
            OutlinedButton.icon(
              onPressed: busy ? null : _procurar,
              icon: const Icon(Icons.add, size: 18),
              label: const Text('Puxar mais prontos'),
            ),
            sair,
          ],
        );
      case 'em_entrega':
        return const SizedBox.shrink(); // o roteiro da saída é mostrado abaixo
      case 'prestador': // só chega aqui no app sem as opções trabalhistas: com elas, o cartão próprio fica no alto
        return const Card(
          child: ListTile(
            leading: Icon(Icons.info_outline_rounded, color: kNavy),
            title: Text(kFilaNaoLiberada, style: TextStyle(fontWeight: FontWeight.w800)),
            subtitle: Text(kPedirALoja),
          ),
        );
      default: // entrar_fila
        return primary('Entrar na fila', Icons.login_rounded, _entrarFila);
    }
  }

  Widget _paradaCard(dynamic parada, int idx) {
    final m = parada as Map<String, dynamic>;
    final entregue = m['entregue'] == true;
    final ordem = m['ordemParada'] ?? (idx + 1);
    // Próxima = 1ª parada ainda não entregue (todas as anteriores já entregues).
    final proxima = !entregue && _roteiro.take(idx).every((x) => (x as Map)['entregue'] == true);
    const gold = Color(0xFFE2A340);
    return Card(
      color: proxima ? gold.withValues(alpha: 0.10) : null,
      child: ListTile(
        leading: CircleAvatar(
          radius: 15,
          backgroundColor: entregue ? Colors.green : (proxima ? gold : Colors.grey),
          child: entregue
              ? const Icon(Icons.check, color: Colors.white, size: 18)
              : Text('$ordem', style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
        ),
        title: Row(
          children: [
            LogoDoCanal(canal: m['canal'], logoDaLoja: m['logoDaLoja']?.toString(), tamanho: 22),
            const SizedBox(width: 6),
            Expanded(child: Text(tituloDoPedido(m), overflow: TextOverflow.ellipsis)),
          ],
        ),
        subtitle: Text(_linhaDoPedido(m)),
        trailing: entregue
            ? const Text('entregue', style: TextStyle(color: Colors.green, fontSize: 12))
            : _aguardando(m)
                ? Icon(Icons.schedule, color: Colors.orange.shade800)
                : const Icon(Icons.chevron_right),
        onTap: entregue ? null : () => _abrir(m),
      ),
    );
  }

  Future<void> _sair() async {
    // Entrega guardada sem sinal ainda não enviada: avisa antes (ela fica no celular até a próxima entrada).
    final pendentes = await Outbox.pendentes();
    if (pendentes > 0 && mounted) {
      final sair = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(pendentes > 1 ? '$pendentes entregas ainda não foram enviadas' : '1 entrega ainda não foi enviada'),
          content: const Text(
            'Ela foi guardada sem sinal e sai quando a internet voltar, com você logado neste celular. '
            'Se sair agora, ela espera a sua próxima entrada.',
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Sair assim mesmo')),
            FilledButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Ficar')),
          ],
        ),
      );
      if (sair != true) return;
    }
    LocationSender.parar();
    await Api.sair();
    if (mounted) {
      Navigator.pushReplacement(
        context,
        MaterialPageRoute(builder: (_) => const LoginScreen()),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        titleSpacing: 16,
        title: const Row(
          children: [
            RegemMark(size: 34, fundo: kNavy),
            SizedBox(width: 10),
            Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text('Regem',
                    style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800, color: kNavy, height: 1)),
                Text('ENTREGADOR',
                    style: TextStyle(fontSize: 9.5, fontWeight: FontWeight.w700, color: kOuro, letterSpacing: 2)),
              ],
            ),
          ],
        ),
        actions: [
          IconButton(onPressed: _sair, icon: const Icon(Icons.logout_rounded), tooltip: 'Sair'),
          const SizedBox(width: 4),
        ],
      ),
      body: RefreshIndicator(onRefresh: _carregar, child: _corpo()),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: _escanear,
        backgroundColor: kNavy,
        foregroundColor: Colors.white,
        icon: const Icon(Icons.qr_code_scanner_rounded),
        label: const Text('Escanear', style: TextStyle(fontWeight: FontWeight.w700)),
      ),
    );
  }

  Widget _corpo() {
    if (_carregando) {
      return const Center(child: CircularProgressIndicator());
    }
    return ListView(
      // fimExtra: o botão "Escanear" flutua sobre o fim da lista.
      padding: respiroDaLista(context, fimExtra: 72),
      children: [
        // Os avisos do atendimento (mig 391): no topo, um cartão por aviso — o toque abre as opções.
        ..._avisos.map((x) {
          final a = Map<String, dynamic>.from(x as Map);
          final p = Map<String, dynamic>.from((a['pedido'] as Map?) ?? const {});
          return Card(
            color: Colors.orange.withValues(alpha: 0.16),
            child: ListTile(
              leading: const Icon(Icons.notifications_active, color: Color(0xFFB45309)),
              title: Text(a['rotulo']?.toString() ?? 'Aviso do atendimento', style: const TextStyle(fontWeight: FontWeight.w800)),
              subtitle: Text('${tituloDoPedido(p)} · ${p['cliente'] ?? 'Cliente'}'
                  '${(a['texto'] ?? '').toString().isNotEmpty ? '\n“${a['texto']}”' : ''}'),
              isThreeLine: (a['texto'] ?? '').toString().isNotEmpty,
              trailing: const Icon(Icons.chevron_right),
              onTap: () => _abrirAviso(a),
            ),
          );
        }),
        if (!_online || _pendentes > 0)
          Card(
            color: (_online ? Colors.orange : Colors.grey).withValues(alpha: 0.12),
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Row(
                children: [
                  Icon(_online ? Icons.sync : Icons.cloud_off,
                      size: 18, color: _online ? Colors.orange.shade800 : Colors.grey.shade700),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      !_online
                          ? (_pendentes > 0
                              ? 'Sem conexão · $_pendentes entrega(s) na fila, enviam ao reconectar.'
                              : 'Sem conexão · você ainda pode concluir entregas offline.')
                          : '$_pendentes entrega(s) na fila, enviando…',
                      style: TextStyle(
                        fontSize: 12,
                        color: _online ? Colors.orange.shade900 : Colors.grey.shade800,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        if (_erro != null)
          Card(
            color: Colors.red.withValues(alpha: 0.08),
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Text(_erro!, style: const TextStyle(color: Colors.red)),
            ),
          ),
        if (_perfil != null) ...[
          Text(
              kTrabalhistasNoCodigo && _ehPrestador
                  ? '${_perfil!['nome'] ?? 'Entregador'} · MEI prestador'
                  : 'Olá, ${_perfil!['nome'] ?? 'entregador'}',
              style: Theme.of(context).textTheme.titleMedium),
          if (_perfil!['ehEntregador'] != true)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(
                'Sua conta não está marcada como "entregador". Peça ao gestor.',
                style: TextStyle(color: Colors.orange.shade800),
              ),
            ),
          const SizedBox(height: 12),
        ],
        // O MEI prestador: no alto, porque o pedido oferecido tem prazo — também com uma entrega em andamento.
        if (kTrabalhistasNoCodigo && _perfil?['ehEntregador'] == true && _ehPrestador) ...[
          CartaoDoPrestador(
            painel: _prestador!,
            aoAceitar: () => _carregar(quieto: true),
          ),
          const SizedBox(height: 12),
        ],
        // AE-12 — "A acertar com a loja", acima de "Meus ganhos" (o protótipo): aparece depois da primeira leitura (ou da falha dela).
        if (_perfil?['ehEntregador'] == true && !_acertoSemRota && (_acerto != null || _acertoFalhou)) ...[
          CartaoDoAcerto(acerto: _acerto, falhou: _acertoFalhou, lidoEm: _acertoLidoEm),
          const SizedBox(height: 12),
        ],
        if (_ganhos != null && _perfil?['ehEntregador'] == true) ...[
          // Tocar em "Meus ganhos" abre "Minhas entregas" — as entregas que compõem o valor (10/11/2026).
          Card(
            color: const Color(0xFFE2A340).withValues(alpha: 0.12),
            clipBehavior: Clip.antiAlias,
            child: InkWell(
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(builder: (_) => EntregasScreen(ganhos: _ganhos)),
              ),
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            _ganhos!['estimado'] == true ? 'Meus ganhos estimados' : 'Meus ganhos',
                            style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
                          ),
                          Text('${_ganhos!['entregas'] ?? 0} entrega(s)',
                              style: const TextStyle(fontSize: 12, color: Colors.black54)),
                          if ((_ganhos!['pendentesConferencia'] ?? 0) > 0)
                            Text(
                              '${_ganhos!['pendentesConferencia']} aguardando conferência',
                              style: const TextStyle(fontSize: 11, color: Color(0xFF7A5011)),
                            ),
                          const Text('Ver minhas entregas ›',
                              style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: Color(0xFF7A5011))),
                        ],
                      ),
                    ),
                    Text(
                      _brl(_ganhos!['total']),
                      style: const TextStyle(
                          fontSize: 20, fontWeight: FontWeight.bold, color: Color(0xFF0F2230)),
                    ),
                  ],
                ),
              ),
            ),
          ),
          const SizedBox(height: 16),
        ],
        if (_perfil?['ehEntregador'] == true) ...[
          Card(
            child: SwitchListTile(
              value: _compartilhaContato,
              onChanged: _toggleContato,
              title: const Text('Compartilhar meu contato no aviso'),
              subtitle: const Text(
                'Ao avisar o cliente que estou chegando, enviar também meu nome e telefone para facilitar o contato.',
              ),
            ),
          ),
          const SizedBox(height: 16),
        ],
        if (_roteiro.isNotEmpty) ...[
          Row(
            children: [
              const Icon(Icons.route, size: 18),
              const SizedBox(width: 6),
              Text('Roteiro da saída · ${_roteiro.length} parada(s)',
                  style: const TextStyle(fontWeight: FontWeight.w600)),
            ],
          ),
          const SizedBox(height: 8),
          ..._roteiro.asMap().entries.map((e) => _paradaCard(e.value, e.key)),
        ] else ...[
          if (_perfil?['ehEntregador'] == true && !_ehPrestador) _botaoFila(),
          const SizedBox(height: 12),
          if (_pedidos.isEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 24),
              child: Center(
                child: Text(
                  kTrabalhistasNoCodigo && _ehPrestador
                      ? 'Nenhum pedido em rota.\nAceite um pedido oferecido ou escaneie o cupom.'
                      : _semFila
                          ? 'Nenhum pedido em rota.\nEscaneie o cupom do pedido.'
                          : 'Nenhum pedido em rota.\nEntre na fila e puxe ou escaneie os cupons.',
                  textAlign: TextAlign.center,
                ),
              ),
            )
          else
            ..._pedidos.map((p) {
              final m = p as Map<String, dynamic>;
              return Card(
                child: ListTile(
                  // De onde veio o pedido, como no painel: a logo do canal (no cardápio, a da loja).
                  leading: LogoDoCanal(canal: m['canal'], logoDaLoja: m['logoDaLoja']?.toString()),
                  title: Text(tituloDoPedido(m), style: const TextStyle(fontWeight: FontWeight.w700)),
                  subtitle: Text(_linhaDoPedido(m)),
                  trailing: _aguardando(m)
                      ? Icon(Icons.schedule, color: Colors.orange.shade800)
                      : _chatNovos.contains(m['id'])
                          ? const Badge(child: Icon(Icons.forum_outlined))
                          : const Icon(Icons.chevron_right),
                  onTap: () => _abrir(m),
                ),
              );
            }),
        ],
        // A política de privacidade dentro do app (a Play exige): no fim da lista, acima do respiro do "Escanear".
        const SizedBox(height: 8),
        const LinkDaPolitica(),
      ],
    );
  }
}
