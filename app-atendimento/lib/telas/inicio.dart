import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import '../api.dart';
import '../avisos.dart';
import '../fila.dart';
import '../modelo.dart';
import '../rascunhos.dart';
import '../tema.dart';
import 'aba_eu.dart';
import 'abas_da_fila.dart';
import 'cabeca_da_fila.dart';
import 'caso.dart';
import 'folha.dart';
import 'folha_do_filtro.dart';
import 'linha_do_caso.dart';
import 'topo_da_fila.dart';

/// Os motivos do "Ocupado" (protótipo: "Ocupado: embalando"; no "Passar o caso": "ocupada: caixa").
const motivosDeOcupado = ['embalando', 'no caixa', 'na cozinha', 'entregando', 'em outro atendimento'];

/// A FILA (desenho limpo, 1.3 — `mockups/regem-atendimento-limpo.html`): a mesma ordem do computador, com uma busca, um filtro e
/// três abas. "Ocupado" tira a pessoa da vez sem sair do app — o app só toca para o que tem prazo. Relê a fila a cada 10 s e avisa a
/// cada minuto que a pessoa está no app (sem aviso por 3 min, ela sai da vez).
class TelaInicio extends StatefulWidget {
  final VoidCallback aoSair;
  const TelaInicio({super.key, required this.aoSair});

  @override
  State<TelaInicio> createState() => _TelaInicioState();
}

class _TelaInicioState extends State<TelaInicio> with WidgetsBindingObserver {
  final Sessao _eu = Api.sessao!;
  List<Caso> _casos = const [];
  List<Caso>? _feitos;
  bool _lida = false;
  String? _erro;
  DateTime? _lidaEm;
  DateTime _agora = DateTime.now();
  String _estado = 'disponivel';
  String? _motivo;
  // As vistas da barra de baixo: 0 a fila · 1 os resolvidos de hoje · 2 eu.
  int _vista = 0;
  String? _erroDosFeitos;
  AbaDaFila _aba = AbaDaFila.abertos;
  OrdemDaFila _ordem = OrdemDaFila.prioridade;
  FiltroDaFila _filtro = const FiltroDaFila();
  final _busca = TextEditingController();
  Timer? _tFila;
  Timer? _tPresenca;
  Timer? _tRelogio;
  bool _lendo = false;

  // O que já foi visto (para avisar só do que é NOVO desde a leitura anterior; a primeira leitura não avisa).
  Set<String>? _vistos;
  final Set<String> _urgentesVistos = {};
  final Set<String> _escaladosVistos = {};
  final Set<String> _deNovoAvisadas = {};

  // Os avisos da disputa (ajuste do iFood, vêm com a fila): avisar quando chega; de novo quando faltarem N min.
  bool _avisarDisputa = true;
  int _deNovoMin = 2;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    Rascunhos.daPessoa(_eu.colaboradorId);
    _busca.addListener(() {
      if (mounted) setState(() {});
    });
    _comecarPresenca();
    _ler();
    _tFila = Timer.periodic(const Duration(seconds: 10), (_) => _ler());
    _tPresenca = Timer.periodic(const Duration(seconds: 60), (_) => _avisarPresenca());
    _tRelogio = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted && _casos.any((c) => c.prazoEm != null)) setState(() => _agora = DateTime.now());
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _tFila?.cancel();
    _tPresenca?.cancel();
    _tRelogio?.cancel();
    _busca.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState s) {
    // Voltou para a frente: lê na hora (o Android pode ter segurado o app parado no fundo).
    if (s == AppLifecycleState.resumed) {
      _ler();
      _avisarPresenca();
    }
  }

  // ===================== Disponível / Ocupado =====================

  Future<void> _comecarPresenca() async {
    try {
      final p = await Api.presenca();
      final eu = p['eu'];
      if (eu is Map) {
        _estado = '${eu['estado']}';
        _motivo = eu['motivo'] as String?;
      }
    } catch (_) {/* sem rede: começa disponível e tenta no próximo aviso */}
    await _avisarPresenca();
  }

  Future<void> _avisarPresenca() async {
    try {
      await Api.marcar(_estado, motivo: _estado == 'ocupado' ? _motivo : null);
    } catch (_) {/* o próximo aviso (1 min) tenta de novo; a sessão vencida já foi tratada pela Api */}
    if (mounted) setState(() {});
  }

  Future<void> _ficarDisponivel() async {
    setState(() {
      _estado = 'disponivel';
      _motivo = null;
    });
    await _avisarPresenca();
  }

  Future<void> _ficarOcupado() async {
    // A lista rola: em tela baixa (celular deitado, aparelho pequeno) os 5 motivos não cabem na metade da tela.
    final m = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (ctx) => SafeArea(
        child: ListView(
          shrinkWrap: true,
          children: [
            const Padding(
              padding: EdgeInsets.fromLTRB(20, 0, 20, 8),
              child: Text('Ocupado com o quê?', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
            ),
            for (final m in motivosDeOcupado) ListTile(title: Text('Ocupado: $m'), onTap: () => Navigator.pop(ctx, m)),
          ],
        ),
      ),
    );
    if (m == null) return;
    setState(() {
      _estado = 'ocupado';
      _motivo = m;
    });
    await _avisarPresenca();
  }

  // ===================== A fila =====================

  Future<void> _ler() async {
    if (_lendo) return;
    _lendo = true;
    try {
      final r = await Api.fila();
      final casos = ((r['casos'] as List?) ?? const []).whereType<Map>().map((m) => Caso(Map<String, dynamic>.from(m))).toList();
      final disputa = (r['avisos'] is Map) ? (r['avisos'] as Map)['disputa'] : null;
      if (disputa is Map) {
        _avisarDisputa = disputa['avisar'] != false;
        _deNovoMin = (disputa['deNovoMin'] as num?)?.toInt() ?? 2;
      }
      _avisarNovidades(casos);
      if (!mounted) return;
      setState(() {
        _casos = casos;
        _lida = true;
        _erro = null;
        _lidaEm = DateTime.now();
        _agora = DateTime.now();
      });
      if (_vista == 1) _lerFeitos();
    } on ApiErro catch (e) {
      if (mounted) setState(() => _erro = e.mensagem);
    } finally {
      _lendo = false;
    }
  }

  Future<void> _lerFeitos() async {
    try {
      final r = await Api.resolvidos();
      if (!mounted) return;
      setState(() {
        _feitos = r.whereType<Map>().map((m) => Caso(Map<String, dynamic>.from(m))).toList();
        _erroDosFeitos = null;
      });
    } on ApiErro catch (e) {
      if (mounted) setState(() => _erroDosFeitos = e.mensagem);
    }
  }

  /// O que mudou desde a leitura anterior vira aviso: caso novo (ocupado: só o que tem prazo), caso que virou urgente
  /// e, para gerente e presidente, o caso que ninguém pegou no tempo do ajuste. Disputa do iFood e pedido da 99: só
  /// quem responde (gerente e presidente) é avisado — a disputa segue o ajuste do iFood, com o "de novo" perto do prazo.
  void _avisarNovidades(List<Caso> casos) {
    final primeira = _vistos == null;
    final vistos = _vistos ?? <String>{};
    final agora = DateTime.now();
    for (final c in casos) {
      final novo = !vistos.contains(c.id);
      // A TRIAGEM (Q2, mig 534/538): o aviso forte é o do nível — "toca na hora no Imediato; no Muito urgente, quando passa
      // do alvo" (o aviso ao gerente, um por nível: o caso que sobe avisa de novo).
      final ficouUrgente = c.imediato && !_urgentesVistos.contains(c.id);
      final chaveDoAviso = '${c.id}:${c.escalado?.nivel ?? ''}';
      final escalou = c.escalado != null && !_escaladosVistos.contains(chaveDoAviso);
      if (!primeira && c.daPlataforma) {
        if (_eu.decide && c.aberto) {
          final prazo = c.prazoEm != null ? ' · vence em ${tempoAte(c.prazoEm, agora)}' : '';
          if (novo && (c.tipo != 'disputa' || _avisarDisputa)) {
            Avisos.mostrar(c.tipo == 'disputa' ? '🔔 Disputa do iFood — só gerente e presidente respondem' : '🔔 ${c.rotulo}', '${c.titulo}$prazo', urgente: true);
          } else if (c.tipo == 'disputa' && _avisarDisputa && c.detalhe['resposta'] == null && c.prazoEm != null && !_deNovoAvisadas.contains(c.id)) {
            final falta = c.prazoEm!.difference(agora);
            if (falta > Duration.zero && falta <= Duration(minutes: _deNovoMin)) {
              _deNovoAvisadas.add(c.id);
              Avisos.mostrar('⏰ Disputa sem resposta', '${c.titulo}$prazo', urgente: true);
            }
          }
        }
      } else if (!primeira) {
        if (escalou && _eu.decide) {
          final n = c.escalado!.nivel;
          final nivel = n != null ? '${emojiDoNivel[n]} ${nomeDoNivel[n]} · ' : '';
          Avisos.mostrar('⏰ ${nivel}Ninguém pegou em ${c.escalado!.minutos} min', '${c.titulo}${c.porque != null ? ' — ${c.porque}' : ''}', urgente: true);
        } else if (novo && c.aberto && c.responsavelId == null) {
          // O título do aviso começa pelo nível escrito (o protótipo da triagem, "Avisos com o celular bloqueado").
          if (_estado == 'disponivel' || c.prazoEm != null || c.imediato) {
            Avisos.mostrar('${c.seloDoNivel} · ${c.rotulo}', '${c.titulo}${(c.porque ?? c.linhaCurta) != null ? ' — ${c.porque ?? c.linhaCurta}' : ''}', urgente: c.imediato);
          }
        } else if (ficouUrgente && c.responsavelId == null) {
          Avisos.mostrar('${c.seloDoNivel}${c.porque != null ? ' · ${c.porque}' : ''}', c.titulo, urgente: true);
        }
      }
      vistos.add(c.id);
      if (c.imediato) _urgentesVistos.add(c.id);
      if (c.escalado != null) _escaladosVistos.add(chaveDoAviso);
    }
    _vistos = vistos;
  }

  Future<void> _abrir(Caso c) async {
    FocusManager.instance.primaryFocus?.unfocus();
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => TelaCaso(caso: c)));
    if (mounted) setState(() {}); // o "Rascunho" aparece na hora, sem esperar a leitura
    _ler();
  }

  Future<void> _sair() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Sair do app?'),
        content: const Text('Você sai da vez na hora. O celular continua pareado: a próxima pessoa entra com o PIN dela.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Voltar')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Sair')),
        ],
      ),
    );
    if (ok != true) return;
    await Api.sair();
    Rascunhos.esquecer(); // o celular passa para outra pessoa
    widget.aoSair();
  }

  // ===================== Tela =====================

  void _trocarVista(int i) {
    FocusManager.instance.primaryFocus?.unfocus();
    setState(() => _vista = i);
    if (i == 1) _lerFeitos();
  }

  Future<void> _reler() async {
    await _ler();
    if (_vista == 1) await _lerFeitos();
  }

  /// Os casos da aba que a busca acha (o que o filtro conta antes de filtrar).
  List<Caso> get _daAbaEDaBusca => _casos.where((c) => naAba(c, _aba, _eu.colaboradorId) && achaNaBusca(c, _busca.text)).toList();

  Future<void> _abrirFiltro() async {
    FocusManager.instance.primaryFocus?.unfocus();
    final f = await abrirFolha<FiltroDaFila>(
      context,
      (_) => FolhaDoFiltro(filtro: _filtro, casos: _daAbaEDaBusca, eu: _eu.colaboradorId, agora: _agora),
    );
    if (f != null && mounted) setState(() => _filtro = f);
  }

  @override
  Widget build(BuildContext context) {
    final ocupado = _estado == 'ocupado';
    // Com o teclado da busca aberto, a barra navy dá o lugar dela à lista.
    final teclado = MediaQuery.viewInsetsOf(context).bottom > 0;
    final abertos = _casos.where((c) => c.aberto).length;
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.light,
      child: Scaffold(
        backgroundColor: Colors.white,
        body: Column(children: [
          Container(color: kNavy, height: MediaQuery.viewPaddingOf(context).top),
          if (!teclado)
            TopoDaFila(
              eu: _eu,
              lidaEm: _lidaEm,
              erro: _erro,
              ocupado: ocupado,
              motivo: _motivo,
              aoFicarDisponivel: _ficarDisponivel,
              aoFicarOcupado: _ficarOcupado,
            ),
          Expanded(
            child: switch (_vista) {
              0 => _fila(ocupado),
              1 => _resolvidos(),
              _ => AbaEu(eu: _eu, ocupado: ocupado, motivo: _motivo, aoSair: _sair),
            },
          ),
        ]),
        bottomNavigationBar: NavigationBar(
          height: 66,
          selectedIndex: _vista,
          onDestinationSelected: _trocarVista,
          destinations: [
            // Quem está em "Feitos" ou "Eu" continua vendo quantos esperam.
            NavigationDestination(
              icon: Badge.count(count: abertos, isLabelVisible: abertos > 0, backgroundColor: kPerigo, child: const Icon(Icons.inbox_outlined)),
              label: 'Fila',
              tooltip: abertos == 1 ? 'Fila, 1 caso aberto' : 'Fila, $abertos casos abertos',
            ),
            const NavigationDestination(icon: Icon(Icons.task_alt), label: 'Feitos'),
            const NavigationDestination(icon: Icon(Icons.account_circle_outlined), label: 'Eu'),
          ],
        ),
      ),
    );
  }

  Widget _titulo({required bool resolvidos}) => TituloDaFila(resolvidos: resolvidos, aoTrocar: (r) => _trocarVista(r ? 1 : 0));

  Widget _fila(bool ocupado) {
    final daAba = _daAbaEDaBusca;
    final casos = emOrdem(daAba.where((c) => _filtro.aceita(c, _eu.colaboradorId, _agora)).toList(), _ordem);
    final procurando = _busca.text.trim().isNotEmpty || !_filtro.vazio;
    return RefreshIndicator(
      onRefresh: _reler,
      child: CustomScrollView(
        key: const PageStorageKey('fila'),
        physics: const AlwaysScrollableScrollPhysics(),
        slivers: [
          SliverToBoxAdapter(
            child: CabecaDaFila(
              titulo: _titulo(resolvidos: false),
              ordem: _ordem,
              aoOrdenar: (o) => setState(() => _ordem = o),
              busca: _busca,
              filtro: _filtro,
              aoFiltrar: (f) => setState(() => _filtro = f),
              aoAbrirFiltro: _abrirFiltro,
            ),
          ),
          // As abas ficam à vista enquanto a lista rola.
          PinnedHeaderSliver(
            child: AbasDaFila(
              aba: _aba,
              aoTrocar: (a) => setState(() => _aba = a),
              quantos: {for (final a in AbaDaFila.values) a: _casos.where((c) => naAba(c, a, _eu.colaboradorId)).length},
            ),
          ),
          if (ocupado)
            const SliverToBoxAdapter(
              child: ColoredBox(
                color: kCreme,
                child: Padding(
                  padding: EdgeInsets.fromLTRB(14, 10, 14, 10),
                  child: Text('Você está ocupado: o app só toca para o que tem prazo. Os outros casos vão para quem está disponível.', style: TextStyle(fontSize: 13.5)),
                ),
              ),
            ),
          if (!_lida)
            SliverToBoxAdapter(child: _erro == null ? const _Carregando() : _NaoLeu('Não consegui ler a fila agora. $_erro', _ler))
          else if (casos.isEmpty)
            SliverToBoxAdapter(child: procurando ? _semResultado() : _Vazio(_vazioDaAba))
          else
            SliverList.builder(
              itemCount: casos.length,
              itemBuilder: (_, i) => LinhaDoCaso(
                key: ValueKey('caso-${casos[i].id}'),
                caso: casos[i],
                eu: _eu.colaboradorId,
                agora: _agora,
                naAbaAguardando: _aba == AbaDaFila.aguardando,
                aoTocar: () => _abrir(casos[i]),
              ),
            ),
        ],
      ),
    );
  }

  String get _vazioDaAba => switch (_aba) {
        AbaDaFila.abertos => 'Ninguém esperando agora. Quando chegar um caso, ele aparece aqui.',
        AbaDaFila.comigo => 'Nenhum caso com você agora.',
        AbaDaFila.aguardando => 'Nenhum caso esperando o cliente agora.',
      };

  Widget _semResultado() => Padding(
        padding: const EdgeInsets.symmetric(vertical: 36, horizontal: 20),
        child: Column(children: [
          Text(
            _filtro.vazio ? 'Nenhum caso em "${nomeDaAba[_aba]}" com essa busca.' : 'Nenhum caso em "${nomeDaAba[_aba]}" com esse filtro.',
            textAlign: TextAlign.center,
            style: const TextStyle(color: kTinta2),
          ),
          const SizedBox(height: 10),
          OutlinedButton(
            onPressed: () {
              _busca.clear();
              setState(() => _filtro = const FiltroDaFila());
            },
            child: const Text('Ver a fila completa'),
          ),
        ]),
      );

  Widget _resolvidos() {
    final f = _feitos;
    return RefreshIndicator(
      onRefresh: _reler,
      child: ListView(
        key: const PageStorageKey('feitos'),
        physics: const AlwaysScrollableScrollPhysics(),
        padding: EdgeInsets.zero,
        children: [
          Container(
            padding: const EdgeInsets.fromLTRB(14, 4, 14, 4),
            decoration: BoxDecoration(border: Border(bottom: BorderSide(color: kDivisa))),
            child: Align(alignment: Alignment.centerLeft, child: _titulo(resolvidos: true)),
          ),
          if (f == null && _erroDosFeitos == null) const _Carregando(),
          if (_erroDosFeitos != null) _NaoLeu('Não consegui ler os resolvidos agora. $_erroDosFeitos', _lerFeitos),
          if (f != null && f.isEmpty) const _Vazio('Nenhum caso resolvido hoje ainda.'),
          for (final c in f ?? const <Caso>[])
            LinhaDoCaso(key: ValueKey('feito-${c.id}'), caso: c, eu: _eu.colaboradorId, agora: _agora, aoTocar: () => _abrir(c)),
        ],
      ),
    );
  }
}

class _Vazio extends StatelessWidget {
  final String texto;
  const _Vazio(this.texto);

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 40, horizontal: 20),
        child: Text(texto, textAlign: TextAlign.center, style: const TextStyle(color: kTinta2)),
      );
}

class _Carregando extends StatelessWidget {
  const _Carregando();

  @override
  Widget build(BuildContext context) => const Padding(padding: EdgeInsets.symmetric(vertical: 48), child: Center(child: CircularProgressIndicator()));
}

/// "Não li" não é "vazio": diz o motivo e deixa tentar de novo.
class _NaoLeu extends StatelessWidget {
  final String texto;
  final Future<void> Function() aoTentar;
  const _NaoLeu(this.texto, this.aoTentar);

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 28, horizontal: 20),
        child: Column(children: [
          Text(texto, textAlign: TextAlign.center, style: const TextStyle(color: kPerigo, fontWeight: FontWeight.w600)),
          const SizedBox(height: 10),
          OutlinedButton(onPressed: aoTentar, child: const Text('Tentar de novo')),
        ]),
      );
}
