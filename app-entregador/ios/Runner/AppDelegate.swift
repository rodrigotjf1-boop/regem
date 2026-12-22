import Flutter
import UIKit
import UserNotifications

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    // Os avisos locais do app (flutter_local_notifications): no iPhone, o pacote pede que o AppDelegate seja o delegado da
    // central de notificações — é o que deixa o aviso aparecer também com o app aberto (README do pacote, "iOS setup ›
    // General setup"; o mesmo do app de exemplo dele). O registro de plugins para as ações do aviso não entra: o app não
    // usa ações.
    UNUserNotificationCenter.current().delegate = self as UNUserNotificationCenterDelegate
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
  }
}
