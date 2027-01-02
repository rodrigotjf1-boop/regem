import 'dart:async';

import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';

import 'celular.dart';
import 'chave.dart';
import 'cofre.dart';
import 'conversa.dart';
import 'escrita.dart';
import 'leitura.dart';
import 'modelo.dart';
import 'porta.dart';

/// Onde a pessoa está: o caminho da entrada, na ordem, e o app aberto.
enum Passo { abrindo, naoAbriu, entrada, numero, codigo, empresa, semApp, semAcesso, loja, aceite, digital, dentro }

enum Espaco { inicio, lojas }

/// A versão do texto de "Antes de começar" que ESTE app mostra: é ela que a pessoa aceita.
const kVersaoDoAceite = '1';

/// O ESTADO DO APP: quem entrou, a empresa, a loja em uso, a internet e o bloqueio. As telas leem daqui e pedem daqui.
class Estado extends ChangeNotifier {
  final ChaveDoAparelho chave;
  final Celular celular;
  final Cofre cofre = Cofre();
  final navegador = GlobalKey<NavigatorState>();
  late final Porta porta;

  Estado({required this.chave, required this.celular, http.Client? cliente}) {
    porta = Porta(cliente: cliente ?? http.Client(), chave: chave, cofre: cofre)
      ..aoPerderAEntrada = _perdeu
      ..aoSaberDaInternet = _internet;
  }

  /// Fora do app por este tempo, a digital é pedida de novo.
  static const foraAte = Duration(minutes: 5);
  static const _tentarDeNovoEm = Duration(seconds: 10);

  Passo passo = Passo.abrindo;

  /// Por que a pessoa está neste passo ("Este celular foi desligado do Mister…").
  String? aviso;

  PedidoDoCodigo? pedido;
  DateTime? pedidoEm;

  Eu? eu;
  String? _loja;
  Espaco espaco = Espaco.inicio;

  /// A troca de loja que ainda dá para desfazer.
  ({String de, String para})? troca;

  /// A pessoa tirou o "Aqui": o próximo pedido vale para a empresa toda.
  bool valeParaTodas = false;

  bool semInternet = false;

  /// O app está coberto pela tela da digital.
  bool travado = false;
  bool _veioDoBloqueio = false;
  DateTime? _saiuEm;
  Timer? _tentar;
  bool _fim = false;

  Conversa? conversa;
  Leitura<Inicio>? inicio;
  Leitura<ResumoDasLojas>? lojas;
  Leitura<QuadroDasAreas>? areas;

  /// A lista de "Para você", pela situação, a loja e a busca escolhidas.
  Leitura<ParaVoce>? paraVoce;

  List<EmpresaNoCelular> get empresas => cofre.empresas;

  /// O Regem disse que o WhatsApp da pessoa não está ligado ao Mister: ela vê, mas não responde por aqui.
  bool get semWhatsapp => paraVoce?.dado?.whatsappLigado == false || conversa?.ligado == false;
  String get loja => _loja ?? kTodas;
  String get nomeDaLoja => eu?.nomeDaLoja(loja) ?? '';
  String get lojaDoPedido => valeParaTodas ? kTodas : loja;
  List<String> get sugestoes => inicio?.dado?.sugestoes ?? const [];

  // ---------------------------------------------------------------- abrir

  Future<void> iniciar() async {
    try {
      await cofre.abrir();
    } on Exception {
      // O cofre do celular não abriu (o aparelho foi restaurado): começa do zero.
      await cofre.esquecerTudo();
    }
    unawaited(celular.apagarArquivos());
    if (empresas.isEmpty) return _ir(Passo.entrada);
    await celular.esconderNosRecentes(cofre.digital);
    travado = cofre.digital;
    _avisar();
    // Nada é lido antes de a digital conferir.
    if (!travado) await _seguirNaEmpresa();
  }

  Future<void> _seguirNaEmpresa() async {
    final atual = empresas.where((e) => e.aparelhoId == cofre.atual).firstOrNull;
    if (atual == null && empresas.length > 1) return _ir(Passo.empresa);
    await abrirEmpresa((atual ?? empresas.first).aparelhoId);
  }

  /// Entra na empresa [id]: pede a entrada com a chave do celular, lê quem é a pessoa e segue o caminho.
  Future<void> abrirEmpresa(String id) async {
    _largarAsLeituras();
    eu = null;
    _loja = null;
    troca = null;
    valeParaTodas = false;
    espaco = Espaco.inicio;
    _ir(Passo.abrindo);
    await cofre.guardarAtual(id);
    await porta.usar(id);
    _prepararAsLeituras(id);
    try {
      await _lerEu(id);
    } on Recusa catch (e) {
      if (_fim || porta.aparelhoId != id || kFimDaEntrada.contains(e.codigo) || e.status == 401) return; // o `_perdeu` já levou a pessoa
      final guardado = e.semInternet ? await cofre.lidoDe(id, 'eu') : null;
      if (guardado == null) {
        aviso = e.frase;
        return _ir(Passo.naoAbriu, manterAviso: true);
      }
      eu = Eu.de(guardado);
    }
    await _escolherALoja(id);
    await _seguir();
  }

  Future<void> tentarAbrirDeNovo() => abrirEmpresa(cofre.atual ?? empresas.first.aparelhoId);

  Future<void> _lerEu(String id) async {
    final j = await porta.ler('/eu');
    if (porta.aparelhoId != id || _fim) return;
    eu = Eu.de(j);
    await cofre.guardarLido(id, 'eu', j);
    await cofre.guardarAparencia(eu!.ajustes.tema, eu!.ajustes.letra);
  }

  /// A loja ao abrir: a dos ajustes; senão, a última em uso. Sem nenhuma das duas e com mais de uma loja, o app pergunta.
  Future<void> _escolherALoja(String id) async {
    final e = eu!;
    if (e.umaLojaSo) {
      _loja = e.lojas.isEmpty ? kTodas : e.lojas.first.id;
      return;
    }
    for (final l in [e.ajustes.lojaAoAbrir, await cofre.lojaDe(id)]) {
      if (e.temLoja(l)) {
        _loja = l;
        return;
      }
    }
  }

  /// O próximo passo que falta, na ordem do protótipo: a loja, o aceite, a digital, o app.
  Future<void> _seguir() async {
    final e = eu;
    if (e == null) return;
    if (_loja == null) return _ir(Passo.loja);
    if (e.aceitouEm == null) return _ir(Passo.aceite, manterAviso: true);
    if (!cofre.digitalOferecida && await celular.temDigital()) return _ir(Passo.digital);
    _ir(Passo.dentro);
  }

  // ---------------------------------------------------------------- entrar

  void irParaONumero() => _ir(Passo.numero);

  /// Voltar na entrada: um passo por vez. `false` quando não há para onde voltar (o celular sai do app).
  bool voltarNaEntrada() {
    switch (passo) {
      case Passo.codigo:
        _ir(Passo.numero);
      case Passo.numero when _veioDoBloqueio:
        _veioDoBloqueio = false;
        travado = true;
        _ir(eu == null ? Passo.abrindo : Passo.dentro);
      case Passo.numero:
        _ir(Passo.entrada);
      default:
        return false;
    }
    return true;
  }

  Future<void> pedirCodigo(String telefone) async {
    final p = await porta.pedirCodigo(telefone);
    pedido = p;
    pedidoEm = agora();
    _ir(Passo.codigo);
  }

  Future<void> confirmarCodigo(String codigo) async {
    final p = pedido!;
    final String publica;
    try {
      publica = await chave.publica() ?? await chave.criar();
    } on Exception {
      throw const Recusa(400, 'Este celular não conseguiu guardar a sua entrada com segurança. Tente de novo.');
    }
    final novas = await porta.conferirCodigo(pedido: p.pedido, codigo: codigo, publica: publica, nomeDoCelular: await celular.nome());
    pedido = null;
    travado = false;
    _veioDoBloqueio = false;
    porta.largar();
    // O que era de outro número ou de um registro antigo deste celular sai.
    for (final e in empresas.where((e) => !novas.any((n) => n.aparelhoId == e.aparelhoId)).toList()) {
      await cofre.esquecerEmpresa(e.aparelhoId);
    }
    await cofre.guardarEmpresas(novas);
    if (novas.isEmpty) {
      aviso = null;
      return _ir(Passo.semApp);
    }
    if (novas.length > 1) return _ir(Passo.empresa);
    await abrirEmpresa(novas.first.aparelhoId);
  }

  Future<void> aceitar() async {
    final r = await porta.mandar('/aceite', {'versao': kVersaoDoAceite});
    eu = eu?.com(aceitouEm: DateTime.tryParse(r['aceitouEm'] as String? ?? '') ?? agora());
    aviso = null;
    await _seguir();
  }

  /// A loja escolhida no caminho da entrada.
  Future<void> comecarNaLoja(String id) async {
    _loja = id;
    await cofre.guardarLoja(porta.aparelhoId!, id);
    await _seguir();
  }

  // ---------------------------------------------------------------- a digital

  /// Liga depois de a pessoa provar que o celular a reconhece. Devolve o que o celular respondeu.
  Future<RespostaDaDigital> ligarDigital() async {
    final r = await celular.pedirDigital('Confirme que é você para ligar.');
    if (r == RespostaDaDigital.reconheceu) {
      await cofre.guardarDigital(true);
      await celular.esconderNosRecentes(true);
      if (passo == Passo.digital) await _seguir();
      _avisar();
    }
    return r;
  }

  Future<void> desligarDigital() async {
    await cofre.guardarDigital(false);
    await celular.esconderNosRecentes(false);
    if (passo == Passo.digital) await _seguir();
    _avisar();
  }

  Future<RespostaDaDigital> destravar() async {
    final r = await celular.pedirDigital('Entre para ver a sua loja.');
    if (r == RespostaDaDigital.reconheceu && travado) {
      travado = false;
      _saiuEm = null;
      _avisar();
      if (eu == null) {
        await _seguirNaEmpresa();
      } else {
        unawaited(relerEu());
      }
    }
    return r;
  }

  /// "Entrar com o código", na tela da digital. O que estava aberto continua coberto: só o código certo abre.
  void entrarComOCodigo() {
    _veioDoBloqueio = true;
    travado = false;
    _ir(Passo.numero);
  }

  /// O app saiu da frente (outro app, a tela apagada).
  void saiu() => _saiuEm ??= agora();

  /// O app voltou. A hora é a do relógio do celular: o cronômetro do Dart para enquanto o aparelho dorme. Relógio andado para trás também pede.
  void voltou() {
    final desde = _saiuEm;
    _saiuEm = null;
    if (desde == null || passo != Passo.dentro) return;
    final fora = agora().difference(desde);
    if (cofre.digital && (fora >= foraAte || fora.isNegative)) {
      travado = true;
      FocusManager.instance.primaryFocus?.unfocus();
      _avisar();
    } else if (!travado && fora > const Duration(seconds: 20)) {
      unawaited(relerEu());
      _relerAsTelas();
    }
  }

  // ---------------------------------------------------------------- a loja

  void trocarLoja(String id) {
    final e = eu, antes = _loja;
    if (e == null || id == antes || !e.temLoja(id)) return;
    troca = antes == null ? null : (de: antes, para: id);
    _porLoja(id);
  }

  void desfazerTroca() {
    final t = troca;
    if (t == null) return;
    troca = null;
    if (eu?.temLoja(t.de) ?? false) _porLoja(t.de);
    _avisar();
  }

  void fecharATroca() {
    troca = null;
    _avisar();
  }

  void _porLoja(String id) {
    _loja = id;
    valeParaTodas = false;
    unawaited(cofre.guardarLoja(porta.aparelhoId!, id));
    unawaited(inicio?.ler(id));
    unawaited(areas?.ler(id));
    _avisar();
  }

  void mudarOAqui(bool paraTodas) {
    valeParaTodas = paraTodas;
    _avisar();
  }

  void irPara(Espaco e) {
    if (espaco == e) return;
    espaco = e;
    _avisar();
    if (e == Espaco.lojas) _relerAsTelas();
  }

  // ---------------------------------------------------------------- "Eu"

  /// Relê quem é a pessoa: o acesso, as lojas e os ajustes podem ter mudado no Regem.
  Future<void> relerEu() async {
    final id = porta.aparelhoId;
    if (id == null || eu == null) return;
    try {
      await _lerEu(id);
    } on Recusa {
      return; // a falha de passagem não muda nada; a saída é do `_perdeu`
    }
    if (_fim || porta.aparelhoId != id) return;
    final e = eu!;
    if (e.aceitouEm == null && passo == Passo.dentro) return _ir(Passo.aceite);
    if (_loja != null && !e.temLoja(_loja)) {
      // A loja em uso saiu do acesso da pessoa: nada dela continua na tela.
      troca = null;
      _porLoja(e.umaLojaSo ? (e.lojas.isEmpty ? kTodas : e.lojas.first.id) : (e.podeJuntar ? kTodas : e.lojas.first.id));
    }
    _avisar();
  }

  Future<void> mudarAjustes(Json mudanca) async {
    final r = await porta.mudar('/ajustes', mudanca);
    final novos = Ajustes.de(r);
    eu = eu?.com(ajustes: novos);
    await cofre.guardarAparencia(novos.tema, novos.letra);
    _avisar();
  }

  void escolherEmpresa() => _ir(Passo.empresa);

  /// Desliga este celular nesta empresa. Havendo outra, a pessoa escolhe; sem nenhuma, o app volta ao começo.
  Future<void> sair() async {
    await porta.mandar('/sair');
    await _sairDaqui();
  }

  Future<void> excluirConta() async {
    await porta.mandar('/excluir-conta', {'confirmo': 'excluir'});
    await _sairDaqui();
  }

  Future<void> _sairDaqui() async {
    final id = porta.aparelhoId;
    porta.largar();
    _largarAsLeituras();
    eu = null;
    await celular.apagarArquivos();
    if (id != null) await cofre.esquecerEmpresa(id);
    if (empresas.isEmpty) return _comecarDeNovo(null);
    _ir(Passo.empresa);
  }

  /// Sai da tela "não está ativo na sua empresa": tenta a outra empresa do número, ou volta ao começo.
  Future<void> largarEmpresa() => _sairDaqui();

  Future<void> _comecarDeNovo(String? frase) async {
    porta.largar();
    _largarAsLeituras();
    eu = null;
    travado = false;
    _veioDoBloqueio = false;
    await cofre.esquecerTudo();
    await celular.esconderNosRecentes(false);
    unawaited(celular.apagarArquivos());
    try {
      await chave.apagar();
    } on Exception {
      // Sem a chave, o próximo código cria outra.
    }
    aviso = frase;
    _ir(Passo.entrada, manterAviso: true);
  }

  /// A entrada acabou. Para onde a pessoa vai depende do motivo.
  Future<void> _perdeu(Recusa r) async {
    if (_fim || passo.index < Passo.semApp.index && passo != Passo.abrindo && passo != Passo.naoAbriu) return;
    switch (r.codigo) {
      case 'APARELHO_DESLIGADO' || 'ASSINATURA':
        await _comecarDeNovo(r.frase);
      case 'FALTA_O_ACEITE':
        aviso = r.frase;
        _ir(Passo.aceite, manterAviso: true);
      case 'SEM_APP':
        aviso = r.frase;
        _ir(Passo.semApp, manterAviso: true);
      case 'SEM_ACESSO':
        aviso = r.frase;
        _ir(Passo.semAcesso, manterAviso: true);
      default:
        // 60 dias sem usar: o número de novo. Os ajustes deste celular ficam.
        final id = porta.aparelhoId;
        if (id != null) await cofre.apagarSessao(id);
        porta.largar();
        _largarAsLeituras();
        travado = false;
        aviso = r.frase;
        _ir(Passo.numero, manterAviso: true);
    }
  }

  // ---------------------------------------------------------------- as leituras

  void _prepararAsLeituras(String id) {
    String q(String loja) => 'loja=${Uri.encodeQueryComponent(loja)}';
    inicio = Leitura(
      pedir: (l) => porta.ler('/inicio?${q(l)}'),
      montar: Inicio.de,
      guardada: (l) => cofre.lidoDe(id, 'inicio:$l'),
      guardar: (l, j) => cofre.guardarLido(id, 'inicio:$l', j),
    )..addListener(_avisar);
    lojas = Leitura(
      pedir: (_) => porta.ler('/lojas'),
      montar: ResumoDasLojas.de,
      guardada: (_) => cofre.lidoDe(id, 'lojas'),
      guardar: (_, j) => cofre.guardarLido(id, 'lojas', j),
    )..addListener(_avisar);
    areas = Leitura(pedir: (l) => porta.ler('/areas?${q(l)}'), montar: QuadroDasAreas.de)..addListener(_avisar);
    paraVoce = Leitura(pedir: (filtro) => porta.ler('/para-voce?$filtro'), montar: ParaVoce.de)..addListener(_avisar);
    conversa = Conversa(porta: porta, aoTrocarLoja: (l) => trocarLoja(l.id));
  }

  void _largarAsLeituras() {
    inicio?.dispose();
    lojas?.dispose();
    areas?.dispose();
    paraVoce?.dispose();
    conversa?.dispose();
    inicio = null;
    lojas = null;
    areas = null;
    paraVoce = null;
    conversa = null;
  }

  /// A pessoa respondeu um cartão (ou ele mudou por fora): o que o mostra é lido de novo.
  void mudouUmCartao() {
    paraVoce?.soEsta();
    areas?.soEsta();
    _relerAsTelas();
  }

  void _relerAsTelas() {
    if (passo != Passo.dentro) return;
    unawaited(inicio?.ler(loja));
    unawaited(paraVoce?.ler());
    if (espaco == Espaco.lojas) {
      unawaited(lojas?.ler('todas'));
      unawaited(areas?.ler(loja));
    }
  }

  /// A internet caiu ou voltou. Enquanto falta, o app tenta sozinho a cada 10 segundos.
  void _internet(bool tem) {
    if (_fim || semInternet == !tem) return;
    semInternet = !tem;
    _tentar?.cancel();
    if (semInternet) {
      _tentar = Timer.periodic(_tentarDeNovoEm, (_) => unawaited(relerEu()));
    } else {
      // Fora desta volta: quem trouxe a notícia ainda está no meio do pedido dele.
      scheduleMicrotask(_relerAsTelas);
    }
    _avisar();
  }

  // ---------------------------------------------------------------- o caminho

  void _ir(Passo p, {bool manterAviso = false}) {
    if (_fim) return;
    if (!manterAviso) aviso = null;
    passo = p;
    // As folhas e as telas abertas por cima são do lugar de antes.
    navegador.currentState?.popUntil((r) => r.isFirst);
    _avisar();
    if (p == Passo.dentro) _relerAsTelas();
  }

  void _avisar() {
    if (!_fim) notifyListeners();
  }

  @override
  void dispose() {
    _fim = true;
    _tentar?.cancel();
    _largarAsLeituras();
    super.dispose();
  }
}

/// Deixa o estado à mão de toda tela: `EstadoDoApp.de(context)`.
class EstadoDoApp extends InheritedNotifier<Estado> {
  const EstadoDoApp({super.key, required Estado estado, required super.child}) : super(notifier: estado);

  /// Lê e redesenha quando muda.
  static Estado de(BuildContext context) => context.dependOnInheritedWidgetOfExactType<EstadoDoApp>()!.notifier!;

  /// Lê sem se inscrever: para usar num toque ou no `initState`.
  static Estado agora(BuildContext context) => context.getInheritedWidgetOfExactType<EstadoDoApp>()!.notifier!;
}
