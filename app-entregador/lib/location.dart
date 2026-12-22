import 'dart:async';
import 'dart:io';
import 'package:flutter/widgets.dart';
// O geolocator 14 exporta também o AndroidSettings, o AppleSettings e o ForegroundNotificationConfig.
import 'package:geolocator/geolocator.dart';
import 'api.dart';

/// Envia a localização durante a ENTREGA ATIVA (LGPD: permissão pedida em contexto, ao
/// iniciar entregas). No Android usa FOREGROUND SERVICE → continua enviando com a tela
/// apagada / app em 2º plano (antes parava, com `Timer.periodic` o SO suspendia). Para
/// quando não há mais entregas.
///
/// Play (alvo 36, 12/2026): o app NÃO pede mais a localização "o tempo todo" (ACCESS_BACKGROUND_LOCATION saiu do
/// manifesto). O envio com a tela apagada vem do serviço em primeiro plano, que o Android só deixa SUBIR com o app na
/// tela (Android 14+: subir de fundo derruba o app) — por isso o `iniciar()` com o app fora da tela espera a volta.
class LocationSender {
  static StreamSubscription<Position>? _sub;
  static Timer? _pulso; // pulso periódico com getCurrentPosition (fallback do stream)
  static bool _iniciando = false;
  static AppLifecycleListener? _esperaAVolta;

  /// O aviso em destaque antes do pedido de permissão do sistema (política da Play). Quem monta o app (main.dart) liga
  /// aqui a tela do aviso; devolve true em "Continuar". Sem ele (testes), o pedido segue direto.
  static Future<bool> Function()? avisoAntesDaPermissao;
  // "Agora não" no aviso: a volta automática dos pedidos (a cada 30 s) não insiste nesta abertura do app; um toque do
  // entregador que precisa da posição (fila, rota, compartilhar) mostra o aviso de novo.
  static bool _avisoRecusado = false;
  static Future<LocationPermission>? _pedidoEmCurso;
  // UM envio por vez e sem repetir (revisão de 17/11/2026): o stream (10 s) e o pulso (12 s) mandavam os dois — ~11
  // envios por minuto — e, no 4G ruim, os envios presos se empilhavam. Agora o pulso só manda quando o stream ficou
  // mais de 9 s calado, e um envio novo espera o anterior voltar.
  static DateTime? _ultimoEnvio;
  static bool _enviando = false;

  /// O relógio dos envios (os testes trocam).
  @visibleForTesting
  static DateTime Function() agora = DateTime.now;

  static Future<void> _enviar(double lat, double lng, double? precisao) async {
    if (_enviando) return;
    _enviando = true;
    _ultimoEnvio = agora();
    try {
      await Api.enviarLocalizacao(lat, lng, precisao: precisao);
    } finally {
      _enviando = false;
    }
  }

  // Um envio nos últimos 9 s (do stream ou do pulso): o próximo espera — o espaço de ~10 s que o aviso promete.
  static bool get _streamRecente =>
      _ultimoEnvio != null && agora().difference(_ultimoEnvio!) < const Duration(seconds: 9);

  static Future<bool> _garantirPermissao({required bool peloToque}) async {
    if (!await Geolocator.isLocationServiceEnabled()) return false;
    var p = await Geolocator.checkPermission();
    if (p == LocationPermission.denied) {
      if (_avisoRecusado && !peloToque) return false;
      // Um aviso e um pedido por vez: a volta de 30 s e um toque ao mesmo tempo esperam a MESMA resposta (o plugin
      // recusa um segundo pedido com o primeiro aberto).
      p = await (_pedidoEmCurso ??= _avisarEPedir().whenComplete(() => _pedidoEmCurso = null));
    }
    // whileInUse basta: o serviço em primeiro plano (subido com o app na tela) mantém o envio
    // com a tela apagada. Recusou de vez → não envia.
    return p == LocationPermission.always || p == LocationPermission.whileInUse;
  }

  static Future<LocationPermission> _avisarEPedir() async {
    final aviso = avisoAntesDaPermissao;
    if (aviso != null && !await aviso()) {
      _avisoRecusado = true;
      return LocationPermission.denied;
    }
    _avisoRecusado = false;
    return Geolocator.requestPermission();
  }

  /// Só para os testes: volta tudo ao estado de um app recém-aberto.
  @visibleForTesting
  static void reiniciarParaTeste() {
    parar();
    avisoAntesDaPermissao = null;
    _avisoRecusado = false;
    _pedidoEmCurso = null;
    _iniciando = false;
    _ultimoEnvio = null;
    _enviando = false;
    agora = DateTime.now;
  }

  static bool get _appNaTela => WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed;

  // O app saiu da tela no meio (o pedido de permissão do sistema também tira o app de "resumed" até voltar): começa
  // na volta. Uma espera só; o parar() a desfaz (a entrega acabou enquanto o app estava fora).
  static void _iniciarNaVolta() {
    _esperaAVolta ??= AppLifecycleListener(onResume: () {
      _esperaAVolta?.dispose();
      _esperaAVolta = null;
      iniciar();
    });
  }

  // Envia a cada 10s (inclusive em 2º plano no Android, via foreground service).
  static LocationSettings _settings() {
    if (Platform.isAndroid) {
      return AndroidSettings(
        accuracy: LocationAccuracy.high,
        distanceFilter: 0,
        intervalDuration: const Duration(seconds: 10),
        foregroundNotificationConfig: const ForegroundNotificationConfig(
          notificationTitle: 'Entrega em andamento',
          notificationText: 'Compartilhando sua localização durante a entrega.',
          enableWakeLock: true,
        ),
      );
    }
    // iPhone (IOS-4, 22/12/2026): só a permissão "durante o uso" — o app nunca pede "sempre". Começado com o app na tela,
    // o envio segue com a tela apagada pelo modo de segundo plano "location" do Info.plist, e o iPhone mostra o indicador
    // azul no alto da tela (o da Apple para "durante o uso" em segundo plano). Sem o modo no Info.plist, o geolocator
    // desliga o segundo plano calado.
    if (Platform.isIOS) {
      return AppleSettings(
        accuracy: LocationAccuracy.high,
        distanceFilter: 0,
        allowBackgroundLocationUpdates: true,
        pauseLocationUpdatesAutomatically: false,
        showBackgroundLocationIndicator: true,
      );
    }
    return const LocationSettings(accuracy: LocationAccuracy.high, distanceFilter: 0);
  }

  /// Uma leitura PONTUAL da posição (p/ pedir a rota in-app ao backend). Tenta a atual com
  /// timeout curto; cai na última conhecida; null se sem permissão/indisponível. Não liga o
  /// stream de envio — é só para mandar o ponto de partida da rota.
  static Future<Position?> posicaoAtual() async {
    try {
      if (!await _garantirPermissao(peloToque: true)) return await Geolocator.getLastKnownPosition();
      return await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(accuracy: LocationAccuracy.high),
      ).timeout(const Duration(seconds: 6));
    } catch (_) {
      try {
        return await Geolocator.getLastKnownPosition();
      } catch (_) {
        return null;
      }
    }
  }

  /// Começa a enviar (a cada 10s, inclusive em 2º plano no Android) se houver permissão.
  /// Idempotente. Com o app fora da tela, espera a volta (o serviço em primeiro plano só sobe com o app na tela).
  static Future<void> iniciar() async {
    // O stream vivo basta; o stream que caiu (onError) é reaberto aqui — antes a guarda olhava também o pulso, e o
    // stream que caía não voltava até o fim das entregas.
    if (_sub != null || _iniciando) return;
    if (!_appNaTela) return _iniciarNaVolta();
    _iniciando = true;
    final geracao = _geracao;
    try {
      final permitido = await _garantirPermissao(peloToque: false).catchError((_) => false);
      if (!permitido || geracao != _geracao) return; // sem permissão, ou o parar() veio no meio
      if (!_appNaTela) return _iniciarNaVolta();
      _comecarOEnvio();
    } finally {
      _iniciando = false;
    }
  }

  // Cada parar() muda a geração: o iniciar() que estava esperando o aviso não começa depois de a entrega acabar.
  static int _geracao = 0;

  // A posição para o pulso: só com a permissão já dada — o pulso nunca abre aviso nem pedido do sistema.
  static Future<Position?> _posicaoSemPedir() async {
    try {
      final p = await Geolocator.checkPermission();
      if (p != LocationPermission.always && p != LocationPermission.whileInUse) return null;
      return await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(accuracy: LocationAccuracy.high),
      ).timeout(const Duration(seconds: 6));
    } catch (_) {
      return null;
    }
  }

  static void _comecarOEnvio() {
    // PULSO periódico com getCurrentPosition (localização fundida — funciona mesmo onde o
    // getPositionStream de alta precisão + foreground service NÃO emite, ex.: Android 14/15).
    // Garante atualização a cada 12s COM O APP ABERTO — antes o app postava só a posição inicial
    // e parava, o rastreio envelhecia (10 min) e sumia. O stream abaixo dá updates mais finos +
    // 2º plano quando o foreground service sobe.
    Future<void> pulsar() async {
      if (_streamRecente) return; // o stream está mandando: não gasta GPS nem dados de novo
      final p = await _posicaoSemPedir();
      if (p != null) await _enviar(p.latitude, p.longitude, p.accuracy);
    }

    if (_pulso == null) {
      pulsar(); // imediata
      _pulso = Timer.periodic(const Duration(seconds: 12), (_) => pulsar());
    }
    _sub = Geolocator.getPositionStream(locationSettings: _settings()).listen(
      (pos) {
        // iPhone (22/12/2026): o CLLocationManager não tem intervalo (o AppleSettings não tem o intervalDuration do
        // Android) e, em movimento, entrega uma posição a cada segundo, mais ou menos — sem esta espera o app mandava
        // uma por segundo, contra o "a cada 10 segundos, mais ou menos" do aviso. No Android, o stream de 10 s passa.
        if (_streamRecente) return;
        _enviar(pos.latitude, pos.longitude, pos.accuracy);
      },
      // Stream morreu (erro do provedor / foreground service / SO): zera _sub p/ reabrir no
      // próximo iniciar(). O pulso acima continua postando enquanto isso.
      onError: (_) {
        _sub?.cancel();
        _sub = null;
      },
      cancelOnError: true,
    );
  }

  static void parar() {
    _geracao++;
    _esperaAVolta?.dispose();
    _esperaAVolta = null;
    _sub?.cancel();
    _sub = null;
    _pulso?.cancel();
    _pulso = null;
  }
}
