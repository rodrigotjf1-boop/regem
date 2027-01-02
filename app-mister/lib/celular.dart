import 'dart:io';

import 'package:flutter/services.dart';
import 'package:local_auth/local_auth.dart';
import 'package:local_auth_android/local_auth_android.dart';
import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';
import 'package:url_launcher/url_launcher.dart';

enum RespostaDaDigital { reconheceu, naoReconheceu, bloqueada, semDigital }

/// O QUE O APP PEDE AO CELULAR: a digital, abrir um link, abrir um PDF, esconder a tela. Tudo num lugar só, para os testes trocarem.
abstract class Celular {
  /// Tem digital ou rosto cadastrado, pronto para usar?
  Future<bool> temDigital();

  Future<RespostaDaDigital> pedirDigital(String motivo);

  /// Abre fora do app (o WhatsApp, o navegador). `false` quando nada no celular abre o link.
  Future<bool> abrirLink(Uri link);

  /// Guarda o PDF na pasta temporária do app e abre no leitor do celular. `false` quando não há leitor.
  Future<bool> abrirPdf(String nome, Uint8List bytes);

  /// Apaga os PDFs que já foram abertos (ao abrir o app e ao sair).
  Future<void> apagarArquivos();

  /// Com o PIN na tela, o celular não deixa fotografar nem gravar.
  Future<void> telaComPin(bool ligado);

  /// Com a digital ligada, a prévia do app some da lista de recentes.
  Future<void> esconderNosRecentes(bool ligado);

  /// "Samsung SM-A155M", para a lista dos celulares.
  Future<String> nome();
}

class CelularAndroid implements Celular {
  static const _tela = MethodChannel('regem/tela');
  final _digital = LocalAuthentication();

  @override
  Future<bool> temDigital() async {
    try {
      return (await _digital.getAvailableBiometrics()).isNotEmpty;
    } on Exception {
      return false;
    }
  }

  @override
  Future<RespostaDaDigital> pedirDigital(String motivo) async {
    try {
      final ok = await _digital.authenticate(
        localizedReason: motivo,
        biometricOnly: true,
        authMessages: const [AndroidAuthMessages(signInTitle: 'Mister', signInHint: 'Digital ou rosto', cancelButton: 'Cancelar')],
      );
      return ok ? RespostaDaDigital.reconheceu : RespostaDaDigital.naoReconheceu;
    } on LocalAuthException catch (e) {
      return switch (e.code) {
        LocalAuthExceptionCode.temporaryLockout || LocalAuthExceptionCode.biometricLockout => RespostaDaDigital.bloqueada,
        LocalAuthExceptionCode.noBiometricsEnrolled ||
        LocalAuthExceptionCode.noBiometricHardware ||
        LocalAuthExceptionCode.noCredentialsSet =>
          RespostaDaDigital.semDigital,
        _ => RespostaDaDigital.naoReconheceu,
      };
    }
  }

  @override
  Future<bool> abrirLink(Uri link) async {
    try {
      return await launchUrl(link, mode: LaunchMode.externalApplication);
    } on PlatformException {
      return false;
    }
  }

  /// A pasta temporária do app: só ele entra nela (o leitor recebe o arquivo pelo Android, só para ler).
  Future<Directory> _pasta() async => Directory('${(await getTemporaryDirectory()).path}/do-mister');

  @override
  Future<bool> abrirPdf(String nome, Uint8List bytes) async {
    final pasta = await (await _pasta()).create(recursive: true);
    final limpo = nome.replaceAll(RegExp(r'[^\w\-. À-ÿ]'), '-');
    final arquivo = File('${pasta.path}/${limpo.toLowerCase().endsWith('.pdf') ? limpo : '$limpo.pdf'}');
    await arquivo.writeAsBytes(bytes, flush: true);
    final r = await OpenFilex.open(arquivo.path, type: 'application/pdf');
    return r.type == ResultType.done;
  }

  @override
  Future<void> apagarArquivos() async {
    try {
      final pasta = await _pasta();
      if (await pasta.exists()) await pasta.delete(recursive: true);
    } on FileSystemException {
      // Um PDF ainda aberto no leitor: sai na próxima vez que o app abrir.
    }
  }

  @override
  Future<void> telaComPin(bool ligado) => _tela.invokeMethod('comPin', ligado);

  @override
  Future<void> esconderNosRecentes(bool ligado) => _tela.invokeMethod('comDigital', ligado);

  @override
  Future<String> nome() async => await _tela.invokeMethod<String>('nome') ?? 'Celular Android';
}
