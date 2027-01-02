import 'package:flutter/services.dart';

/// A CHAVE DESTE CELULAR: um par criado no cofre do Android. A parte secreta nunca sai dele; o app só pede a pública e a assinatura.
/// Os testes trocam por uma de mentira.
abstract class ChaveDoAparelho {
  /// A pública da chave que já existe (SPKI em base64); null quando não há nenhuma.
  Future<String?> publica();

  /// Cria a chave (trocando a de antes) e devolve a pública.
  Future<String> criar();

  /// SHA256withECDSA dos bytes UTF-8 de [texto], em DER e base64. Falha quando a chave não existe mais.
  Future<String> assinar(String texto);

  Future<void> apagar();
}

class ChaveNoCofreDoAndroid implements ChaveDoAparelho {
  static const _canal = MethodChannel('regem/chave');

  @override
  Future<String?> publica() => _canal.invokeMethod<String>('publica');

  @override
  Future<String> criar() async => (await _canal.invokeMethod<String>('criar'))!;

  @override
  Future<String> assinar(String texto) async => (await _canal.invokeMethod<String>('assinar', {'texto': texto}))!;

  @override
  Future<void> apagar() => _canal.invokeMethod<void>('apagar');
}
