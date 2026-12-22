import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:regem_entregador/notificacoes.dart';

// O APP DO ENTREGADOR NO IPHONE (fase I1 do plano aprovado pelo dono em 22/12/2026, IOS-1 a IOS-5). O PC é Windows e não
// compila para o iPhone: o que dá para conferir daqui — o Info.plist, o projeto do Xcode, o que o código pede ao sistema
// e os avisos do iPhone — está aqui; o app gerado de verdade se confere no Mac do GitHub
// (.github/workflows/ios-entregador.yml + ios/ci/conferir-o-app.sh). Estes testes rodam lá também.

String _ler(String caminho) => File(caminho).readAsStringSync();

/// O valor de uma chave do Info.plist: o texto de `<string>`, `true`/`false`, ou a lista de `<string>` de um `<array>`.
/// Null se a chave não está lá.
Object? _valorNoPlist(String plist, String chave) {
  final m = RegExp(
    '<key>${RegExp.escape(chave)}</key>\\s*(?:<string>(.*?)</string>|<(true|false)/>|<array>(.*?)</array>)',
    dotAll: true,
  ).firstMatch(plist);
  if (m == null) return null;
  if (m.group(1) != null) return m.group(1);
  if (m.group(2) != null) return m.group(2) == 'true';
  return RegExp(r'<string>(.*?)</string>').allMatches(m.group(3)!).map((s) => s.group(1)).toList();
}

// Linhas de comentário não contam.
String _semComentarios(String codigo) => codigo.split('\n').where((l) => !l.trimLeft().startsWith('//')).join('\n');

Iterable<(String, String)> _codigoDoApp() sync* {
  for (final f in Directory('lib').listSync(recursive: true).whereType<File>()) {
    if (f.path.endsWith('.dart')) yield (f.path.replaceAll(r'\', '/'), _semComentarios(f.readAsStringSync()));
  }
}

const _permissoesQueOAppPede = {'camera'};

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('o Info.plist', () {
    final plist = _ler('ios/Runner/Info.plist');

    test('a câmera e a localização "durante o uso", com a frase de cada uma; nunca o "sempre" (IOS-4)', () {
      expect(_valorNoPlist(plist, 'NSCameraUsageDescription'), contains('QR code do pedido'));
      expect(_valorNoPlist(plist, 'NSLocationWhenInUseUsageDescription'), contains('Durante as entregas'));
      for (final chave in ['NSLocationAlwaysAndWhenInUseUsageDescription', 'NSLocationAlwaysUsageDescription']) {
        expect(_valorNoPlist(plist, chave), isNull, reason: 'o app não pede a localização "sempre" (IOS-4)');
      }
    });

    test('o modo de segundo plano é só o de localização: a entrega segue com a tela apagada, com o indicador azul', () {
      // Sem ele, o geolocator desliga o segundo plano calado (GeolocationHandler.shouldEnableBackgroundLocationUpdates).
      expect(_valorNoPlist(plist, 'UIBackgroundModes'), ['location']);
      expect(_ler('lib/location.dart'), contains('allowBackgroundLocationUpdates: true'));
      expect(_ler('lib/location.dart'), contains('showBackgroundLocationIndicator: true'));
    });

    test('a criptografia é isenta: o app só fala HTTPS e só resume (sha256), não cifra', () {
      expect(_valorNoPlist(plist, 'ITSAppUsesNonExemptEncryption'), false);
      for (final (caminho, codigo) in _codigoDoApp()) {
        expect(codigo.contains("'http://"), isFalse, reason: '$caminho: endereço sem TLS');
      }
      expect(_ler('lib/api.dart'), contains("base = 'https://"));
      final pubspec = _ler('pubspec.yaml');
      for (final cifra in ['encrypt', 'pointycastle', 'cryptography', 'steel_crypt', 'fast_rsa']) {
        expect(RegExp('^\\s+$cifra:', multiLine: true).hasMatch(pubspec), isFalse,
            reason: 'pacote de cifra: a resposta da criptografia ao App Store Connect muda (ITSAppUsesNonExemptEncryption)');
      }
    });

    test('o url_launcher abre só https e tel, sem canLaunchUrl: o iPhone não precisa do LSApplicationQueriesSchemes', () {
      // O LSApplicationQueriesSchemes só vale para o canLaunchUrl (README do url_launcher, "iOS"); o launchUrl abre o
      // https (o Google Maps e o WhatsApp abrem pelo link universal) e o tel sem ele. O "Navegar" não usa o Waze.
      final esquemas = <String>{};
      for (final (caminho, codigo) in _codigoDoApp()) {
        expect(RegExp(r'\bcanLaunch(Url)?\(').hasMatch(codigo), isFalse,
            reason: '$caminho: canLaunchUrl no iPhone precisa do esquema no LSApplicationQueriesSchemes');
        for (final m in RegExp(r"Uri\.parse\(\s*'([a-zA-Z][a-zA-Z0-9+.\-]*):").allMatches(codigo)) {
          esquemas.add(m.group(1)!);
        }
        for (final m in RegExp(r"scheme:\s*'([^']+)'").allMatches(codigo)) {
          esquemas.add(m.group(1)!);
        }
        expect(RegExp(r"'[a-z]+://").allMatches(codigo).map((m) => m.group(0)).where((e) => e != "'https://"), isEmpty,
            reason: '$caminho: esquema próprio de outro app (waze://, comgooglemaps://)');
      }
      expect(esquemas, {'https', 'tel'});
      expect(_valorNoPlist(plist, 'LSApplicationQueriesSchemes'), isNull);
    });
  });

  group('o projeto do Xcode', () {
    final projeto = _ler('ios/Runner.xcodeproj/project.pbxproj');

    test('as permissões do permission_handler: só a câmera, e o Mac compila só ela', () {
      // Swift Package Manager: o Package.swift do permission_handler_apple liga cada permissão pelo ambiente ou pela frase
      // no Info.plist; a que não liga responde "negada para sempre" sem mostrar o pedido. O workflow fixa as macros.
      final pedidas = <String>{};
      for (final (_, codigo) in _codigoDoApp()) {
        for (final m in RegExp(r'(?<![A-Za-z])Permission\.([a-z][A-Za-z]*)').allMatches(codigo)) {
          pedidas.add(m.group(1)!);
        }
      }
      expect(pedidas, _permissoesQueOAppPede,
          reason: 'permissão nova pelo permission_handler: a frase no Info.plist e a macro PERMISSION_* = 1 no '
              '.github/workflows/ios-entregador.yml e no ios/ci/conferir-o-app.sh');
      final workflow = _ler('../.github/workflows/ios-entregador.yml');
      final conferencia = _ler('ios/ci/conferir-o-app.sh');
      for (final macro in [
        "PERMISSION_CAMERA: '1'",
        "PERMISSION_LOCATION: '0'",
        "PERMISSION_LOCATION_WHENINUSE: '0'",
        "PERMISSION_LOCATION_ALWAYS: '0'",
        "PERMISSION_NOTIFICATIONS: '0'",
        "BYPASS_PERMISSION_LOCATION_ALWAYS: '1'",
      ]) {
        expect(workflow, contains(macro));
        expect(conferencia, contains(macro.replaceAll(": '", '=').replaceAll("'", '')));
      }
    });

    test('Swift Package Manager, sem Podfile: o padrão do Flutter 3.50, com o projeto já integrado', () {
      // Com o Podfile, o Flutter só avisa que ele sobrou (todos os pacotes têm o Package.swift) e o post_install das
      // macros não vale. Voltar ao CocoaPods = as macros no post_install, e este teste muda junto.
      expect(File('ios/Podfile').existsSync(), isFalse);
      expect(projeto, contains('FlutterGeneratedPluginSwiftPackage'));
      final pubspec = _ler('pubspec.yaml');
      expect(pubspec, isNot(contains('enable-swift-package-manager: false')));
      expect(pubspec, isNot(contains('disable-swift-package-manager')));
    });

    test('o iOS mínimo é o do Flutter (15.0), acima do que cada pacote pede; só iPhone', () {
      final alvos = RegExp(r'IPHONEOS_DEPLOYMENT_TARGET = ([0-9.]+);').allMatches(projeto).map((m) => m.group(1)).toSet();
      expect(alvos, {'15.0'});
      expect(RegExp(r'TARGETED_DEVICE_FAMILY = ([^;]+);').allMatches(projeto).map((m) => m.group(1)).toSet(), {'1'});

      // O do próprio Flutter: o modelo de app da versão em uso (e a migração dele sobe o projeto até lá).
      final raiz = Platform.environment['FLUTTER_ROOT'];
      if (raiz != null) {
        final modelo = File('$raiz/packages/flutter_tools/templates/app/ios.tmpl/Runner.xcodeproj/project.pbxproj.tmpl');
        final doFlutter = RegExp(r'IPHONEOS_DEPLOYMENT_TARGET = ([0-9.]+);').firstMatch(modelo.readAsStringSync())!;
        expect(double.parse(doFlutter.group(1)!), lessThanOrEqualTo(15.0),
            reason: 'o Flutter novo pede o iOS ${doFlutter.group(1)}: suba o projeto e a conferência do Mac');
      }

      // O de cada pacote com código do iPhone (o Package.swift de cada um, pela lista do pub get).
      final config = jsonDecode(_ler('.dart_tool/package_config.json')) as Map<String, dynamic>;
      final base = Directory('.dart_tool').absolute.uri;
      final minimos = <String, double>{};
      for (final p in (config['packages'] as List).cast<Map<String, dynamic>>()) {
        final nome = p['name'] as String;
        final pasta = base.resolve(p['rootUri'] as String).toFilePath();
        for (final lado in ['ios', 'darwin']) {
          final manifesto = File('$pasta/$lado/$nome/Package.swift');
          if (!manifesto.existsSync()) continue;
          final ios = RegExp(r'\.iOS\("([0-9.]+)"\)').firstMatch(manifesto.readAsStringSync());
          if (ios != null) minimos[nome] = double.parse(ios.group(1)!);
        }
      }
      expect(minimos.keys, containsAll(['permission_handler_apple', 'mobile_scanner', 'geolocator_apple',
          'flutter_local_notifications', 'url_launcher_ios', 'shared_preferences_foundation', 'connectivity_plus']));
      for (final e in minimos.entries) {
        expect(e.value, lessThanOrEqualTo(15.0), reason: '${e.key} pede o iOS ${e.value}');
      }
    });

    test('o AppDelegate entrega as notificações ao pacote dos avisos (README do flutter_local_notifications)', () {
      expect(_semComentarios(_ler('ios/Runner/AppDelegate.swift')),
          contains('UNUserNotificationCenter.current().delegate = self'));
    });
  });

  group('os avisos no iPhone', () {
    final chamadas = <MethodCall>[];
    const canal = MethodChannel('dexterous.com/flutter/local_notifications');

    setUp(() {
      chamadas.clear();
      debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
      IOSFlutterLocalNotificationsPlugin.registerWith();
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(canal, (c) async {
        chamadas.add(c);
        return c.method == 'initialize' ? true : null;
      });
    });
    tearDown(() {
      debugDefaultTargetPlatformOverride = null;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(canal, null);
    });

    test('o início leva os ajustes do iPhone (sem eles o pacote recusava e o app ficava sem aviso) e o aviso sai', () async {
      await Notificacoes.iniciar();
      final inicio = chamadas.where((c) => c.method == 'initialize').single.arguments as Map;
      expect(inicio['requestAlertPermission'], isTrue);
      expect(inicio['requestSoundPermission'], isTrue);
      expect(inicio['requestBadgePermission'], isFalse, reason: 'o app não usa o número no ícone');

      await Notificacoes.mostrar('Pedido oferecido', 'Responda no app', canal: CanalDeAviso.pedidoOferecido);
      final aviso = chamadas.where((c) => c.method == 'show').single.arguments as Map;
      expect(aviso['title'], 'Pedido oferecido');
      expect((aviso['platformSpecifics'] as Map)['threadIdentifier'], CanalDeAviso.pedidoOferecido.id);
    });
  });
}
