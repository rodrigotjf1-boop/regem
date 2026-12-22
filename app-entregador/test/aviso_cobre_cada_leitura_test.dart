import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:regem_entregador/aviso_localizacao.dart';

// ERR-1781 (12/12/2026): o aviso antes da permissão dizia "Fora das entregas, a sua localização não é enviada", e o
// "Entrar na fila" já mandava uma leitura fora de qualquer entrega. O aviso, a política (/privacidade) e os textos da
// Play saem da lista de TODA leitura da posição no código — e esta lista é o teste: cada lugar que lê a posição está
// aqui com a frase do aviso que o cobre. Uma leitura nova, ou que mudou de lugar, reprova até entrar no aviso, na
// política e nos textos da Play (e esta lista ganhar a linha dela).

// As duas formas de ler a posição: o envio contínuo durante as entregas (serviço em primeiro plano, tela apagada) e a
// leitura de uma vez no toque. O plugin do GPS, direto, só no location.dart.
final _envioContinuo = RegExp(r'LocationSender\.iniciar\(');
final _leituraDeUmaVez = RegExp(r'LocationSender\.posicaoAtual\(');
final _gpsDireto = RegExp(r'\bGeolocator\.|getCurrentPosition|getPositionStream|getLastKnownPosition');

/// Cada leitura de uma vez, com a frase do aviso que a cobre (na ordem em que aparecem no arquivo).
const _leiturasDeUmaVez = <String, List<String>>{
  // _entrarFila: a posição vai ao servidor, que confere a distância da loja (150 m) e não a guarda.
  'lib/screens/home_screen.dart': ['entra na fila da loja'],
  'lib/screens/pedido_screen.dart': [
    // _posicaoPeloMeuWhatsapp: "Não acho o endereço: mandar minha posição (meu WhatsApp)" — vai num link de mapa pelo
    // WhatsApp do próprio entregador, sem passar pelo servidor.
    'manda a sua posição ao cliente',
    // _compartilharPosicao: "Não acho o endereço: mandar minha posição" — vai ao cliente pelo WhatsApp da loja.
    'manda a sua posição ao cliente',
    // _localDoToque: o "Concluir entrega" do pedido sem código; o servidor confere se foi perto do endereço.
    'conclui uma entrega sem código',
  ],
  // _carregar: o ponto de partida da rota até o endereço do pedido (o servidor traça e não guarda).
  'lib/screens/rota_screen.dart': ['abre a rota de um pedido'],
};

/// A mesma lista na frase do pedido de localização do iPhone (o `NSLocationWhenInUseUsageDescription` do Info.plist, que
/// o iPhone mostra no pedido do sistema — 22/12/2026): cada leitura de uma vez com a frase que a cobre lá.
const _leiturasNoPedidoDoIphone = <String, List<String>>{
  'lib/screens/home_screen.dart': ['ao entrar na fila'],
  'lib/screens/pedido_screen.dart': ['mandar a sua posição', 'mandar a sua posição', 'concluir uma entrega sem código'],
  'lib/screens/rota_screen.dart': ['abrir a rota'],
};

String _fraseDoPedidoDoIphone() {
  final plist = File('ios/Runner/Info.plist').readAsStringSync();
  final m = RegExp(r'<key>NSLocationWhenInUseUsageDescription</key>\s*<string>(.*?)</string>', dotAll: true)
      .firstMatch(plist);
  expect(m, isNotNull, reason: 'o Info.plist sem a frase da localização');
  return m!.group(1)!;
}

// Linhas de comentário não contam: um comentário que cita a chamada não é leitura.
String _semComentarios(String codigo) =>
    codigo.split('\n').where((l) => !l.trimLeft().startsWith('//')).join('\n');

Map<String, int> _contar(RegExp padrao, {Set<String> fora = const {}}) {
  final achados = <String, int>{};
  for (final f in Directory('lib').listSync(recursive: true).whereType<File>()) {
    final caminho = f.path.replaceAll(r'\', '/');
    if (!caminho.endsWith('.dart') || fora.contains(caminho)) continue;
    final n = padrao.allMatches(_semComentarios(f.readAsStringSync())).length;
    if (n > 0) achados[caminho] = n;
  }
  return achados;
}

// A política publicada (app.dmsregem.com/privacidade) mora no frontend do mesmo repositório.
String _politica() => File('../frontend/src/app/privacidade/page.tsx').readAsStringSync().replaceAll(RegExp(r'\s+'), ' ');

void main() {
  test('cada leitura de uma vez da posição está no código onde o aviso diz, e o aviso a cobre', () {
    expect(
      _contar(_leituraDeUmaVez),
      {for (final e in _leiturasDeUmaVez.entries) e.key: e.value.length},
      reason: 'leitura nova da posição: frase no aviso (textoUmaVezNoToque), na política (/privacidade) e nos textos '
          'da Play, e a linha dela aqui',
    );
    for (final frase in _leiturasDeUmaVez.values.expand((l) => l)) {
      expect(textoUmaVezNoToque, contains(frase));
    }
    expect(textoUmaVezNoToque, contains('Com o app aberto'));
    expect(textoUmaVezNoToque, contains('uma única vez'));
  });

  test('o envio contínuo liga só na tela inicial, com entrega em andamento, e o aviso diz que segue com a tela apagada', () {
    expect(_contar(_envioContinuo), {'lib/screens/home_screen.dart': 1});
    expect(textoDuranteAsEntregas, contains('Enquanto você tem entregas em andamento'));
    expect(textoDuranteAsEntregas, contains('inclusive com a tela apagada ou o app em segundo plano'));
    expect(textoDuranteAsEntregas, contains('a 99 também recebe a posição'));
    expect(textoDuranteAsEntregas, contains('até a última entrega terminar'));
    expect(textoForaDessesMomentos, 'Fora desses momentos, o app não lê nem envia a sua localização.');
  });

  test('no iPhone, a frase do pedido do sistema cobre as duas formas e cada leitura de uma vez', () {
    final frase = _fraseDoPedidoDoIphone();
    expect(_leiturasNoPedidoDoIphone.map((k, v) => MapEntry(k, v.length)),
        {for (final e in _leiturasDeUmaVez.entries) e.key: e.value.length},
        reason: 'as duas listas andam juntas: leitura nova ganha a frase no aviso e no Info.plist');
    for (final parte in _leiturasNoPedidoDoIphone.values.expand((l) => l)) {
      expect(frase, contains(parte));
    }
    expect(frase, contains('Durante as entregas'));
    expect(frase, contains('também com a tela apagada'));
    expect(frase, contains('só a lê uma vez quando você toca'));
    // O aviso do app (antes do pedido) cita o que o iPhone mostra com o app fora da tela.
    expect(textoDuranteAsEntregas, contains('no iPhone, o indicador azul no alto da tela'));
  });

  test('o GPS só é chamado pelo location.dart, e a notificação que o aviso cita é a do serviço', () {
    expect(_contar(_gpsDireto, fora: {'lib/location.dart'}), isEmpty,
        reason: 'leitura da posição fora do LocationSender escapa desta lista e do aviso');
    final location = File('lib/location.dart').readAsStringSync();
    final titulo = RegExp(r"notificationTitle: '([^']+)'").firstMatch(location)?.group(1);
    expect(titulo, isNotNull);
    expect(textoDuranteAsEntregas, contains('"$titulo"'));
  });

  test('a política publicada diz o mesmo: as duas formas, cada leitura de uma vez e a 99', () {
    final p = _politica();
    for (final frase in [
      'Durante as entregas:',
      'inclusive com a tela apagada ou o app em segundo plano',
      '“Entrega em andamento”',
      'no iPhone, o indicador azul no alto da tela',
      'Nos pedidos da 99 que a loja entrega, a 99 recebe a posição',
      'Uma vez, no toque, com o app aberto:',
      'ao entrar na fila de entregas da loja',
      'ao abrir a rota de um pedido',
      '“Não acho o endereço: mandar minha posição”',
      'ao concluir uma entrega sem código',
      'Fora desses momentos, o app não lê nem envia a localização',
    ]) {
      expect(p, contains(frase));
    }
    expect(p, isNot(contains('o app não envia a localização')), reason: 'a frase antiga só falava de envio');
  });
}
