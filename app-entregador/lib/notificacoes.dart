import 'package:flutter_local_notifications/flutter_local_notifications.dart';

/// Os canais de aviso do Android: a pessoa pode calar um sem calar o outro.
enum CanalDeAviso {
  atendimento('avisos_atendimento', 'Avisos do atendimento',
      'O cliente perguntando pelo pedido, reclamando da demora ou um recado do atendimento'),
  pedidoOferecido('pedidos_oferecidos', 'Pedidos oferecidos',
      'A loja ofereceu um pedido a você (MEI prestador): aceite ou recuse no app');

  final String id, nome, descricao;
  const CanalDeAviso(this.id, this.nome, this.descricao);
}

/// OS AVISOS DO ATENDIMENTO NO CELULAR (mig 391, 10/11/2026): o cliente perguntando pelo pedido, reclamando da demora, o
/// atendimento encaminhando um problema. Avisos LOCAIS (o mesmo pacote do app de atendimento): o app pede os avisos a
/// cada volta enquanto está aberto ou em segundo plano — durante a entrega o serviço de localização mantém o app vivo,
/// então o aviso toca com o celular no bolso. Com o app fechado de vez, o aviso aparece quando ele abre (o push pelo
/// Firebase fica para depois).
class Notificacoes {
  static final _plugin = FlutterLocalNotificationsPlugin();
  static bool _pronto = false;
  static int _id = 0;

  /// iPhone (22/12/2026): sem os ajustes do iOS o pacote recusa o `initialize` (ArgumentError "iOS settings must be set")
  /// e o app ficava sem aviso nenhum. Pede o alerta e o som na primeira abertura — o mesmo momento do pedido do Android
  /// 13+; o número no ícone não, o app não usa.
  static const ajustesDeInicio = InitializationSettings(
    android: AndroidInitializationSettings('@mipmap/ic_launcher'),
    iOS: DarwinInitializationSettings(requestBadgePermission: false),
  );

  static Future<void> iniciar() async {
    try {
      await _plugin.initialize(settings: ajustesDeInicio);
      // Android 13+: pede a permissão de avisar na primeira vez (o entregador pode negar — o app segue, só sem o toque).
      await _plugin.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>()?.requestNotificationsPermission();
      _pronto = true;
    } catch (_) {
      _pronto = false; // sem notificação neste aparelho: o aviso continua na tela do app
    }
  }

  static Future<void> mostrar(String titulo, String texto, {CanalDeAviso canal = CanalDeAviso.atendimento}) async {
    if (!_pronto) return;
    final android = AndroidNotificationDetails(
      canal.id,
      canal.nome,
      channelDescription: canal.descricao,
      importance: Importance.max,
      priority: Priority.high,
      category: AndroidNotificationCategory.message,
    );
    // No iPhone, os avisos de cada canal ficam agrupados juntos na central (o canal do Android vira o grupo).
    final iphone = DarwinNotificationDetails(threadIdentifier: canal.id);
    try {
      await _plugin.show(
          id: ++_id, title: titulo, body: texto, notificationDetails: NotificationDetails(android: android, iOS: iphone));
    } catch (_) {/* a notificação não pode derrubar a lista */}
  }
}
