import 'package:material_ui/material_ui.dart';

import 'widgets/link_da_politica.dart';

/// O aviso em destaque ANTES do pedido de permissão de localização do sistema (política de dados do usuário da Play:
/// dizer o que é coletado, para quê e quando, e só então abrir o pedido do sistema; no iPhone, o mesmo aviso vem antes
/// do pedido da Apple, que mostra a frase do `NSLocationWhenInUseUsageDescription` do Info.plist). Devolve true em
/// "Continuar".
///
/// ERR-1781 (12/12/2026): o aviso dizia "Fora das entregas, a sua localização não é enviada", e o "Entrar na fila" já
/// mandava uma leitura fora de qualquer entrega. O texto sai da lista de TODA leitura da posição no código, nas duas
/// formas: o envio contínuo durante as entregas (`LocationSender.iniciar`, com o serviço em primeiro plano) e as leituras
/// de uma vez no toque (`LocationSender.posicaoAtual`: a fila, a rota, "mandar minha posição" — pelo WhatsApp da loja e
/// pelo do entregador — e o "Concluir entrega" do pedido sem código). Leitura nova = frase nova aqui, na política
/// (`/privacidade`, a linha "Entrega" e "Localização do entregador") e nos textos da Play; o
/// `test/aviso_cobre_cada_leitura_test.dart` reprova a leitura que ficar de fora.
const tituloDoAvisoDeLocalizacao = 'Como o app usa a sua localização';

const rotuloDuranteAsEntregas = 'Durante as entregas';
// iPhone (22/12/2026): o aviso "Entrega em andamento" é a notificação do serviço do Android; no iPhone, quem mostra que a
// localização está em uso com o app fora da tela é o indicador azul da Apple. O texto cita os dois.
const textoDuranteAsEntregas =
    'Enquanto você tem entregas em andamento, o app envia a sua localização a cada 10 segundos, mais ou menos, '
    'inclusive com a tela apagada ou o app em segundo plano, até a última entrega terminar. Nesse tempo, o celular '
    'mostra que a localização está em uso: no Android, o aviso "Entrega em andamento" na barra; no iPhone, o indicador '
    'azul no alto da tela. A loja e o cliente acompanham a entrega e o cliente pode ser avisado quando você está '
    'chegando; nos pedidos da 99 que a loja entrega, a 99 também recebe a posição.';

const rotuloUmaVezNoToque = 'Uma vez, quando você toca';
const textoUmaVezNoToque =
    'Com o app aberto, a sua localização é lida uma única vez quando você entra na fila da loja (para conferir que '
    'você está lá), abre a rota de um pedido, manda a sua posição ao cliente ou conclui uma entrega sem código (para '
    'conferir o endereço).';

const textoForaDessesMomentos = 'Fora desses momentos, o app não lê nem envia a sua localização.';
const rodapeDoAvisoDeLocalizacao = 'Em seguida, o celular pede a permissão de localização.';

Future<bool> mostrarAvisoDeLocalizacao(BuildContext context) async {
  final ok = await showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (ctx) => AlertDialog(
      icon: const Icon(Icons.location_on_outlined, size: 36),
      title: const Text(tituloDoAvisoDeLocalizacao),
      content: const _ConteudoDoAviso(),
      actions: [
        TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('Agora não')),
        FilledButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('Continuar')),
      ],
    ),
  );
  return ok == true;
}

/// O texto do aviso. No celular comum ele não cabe inteiro: a barra de rolagem fica SEMPRE à vista, para quem lê saber
/// que há a segunda parte ("Uma vez, quando você toca") abaixo da primeira.
class _ConteudoDoAviso extends StatefulWidget {
  const _ConteudoDoAviso();

  @override
  State<_ConteudoDoAviso> createState() => _ConteudoDoAvisoState();
}

class _ConteudoDoAvisoState extends State<_ConteudoDoAviso> {
  final _rolagem = ScrollController();

  @override
  void dispose() {
    _rolagem.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scrollbar(
        controller: _rolagem,
        thumbVisibility: true,
        child: SingleChildScrollView(
          controller: _rolagem,
          // A barra fica à direita, fora do texto.
          padding: const EdgeInsets.only(right: 12),
          child: const Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              _RotuloDoAviso(rotuloDuranteAsEntregas),
              SizedBox(height: 4),
              Text(textoDuranteAsEntregas),
              SizedBox(height: 12),
              _RotuloDoAviso(rotuloUmaVezNoToque),
              SizedBox(height: 4),
              Text(textoUmaVezNoToque),
              SizedBox(height: 12),
              Text(textoForaDessesMomentos),
              SizedBox(height: 12),
              Text(rodapeDoAvisoDeLocalizacao, style: TextStyle(fontWeight: FontWeight.w600)),
              SizedBox(height: 4),
              // A política inteira, para quem quer ler antes de decidir (o aviso em si continua aqui, como a Play pede).
              LinkDaPolitica(),
            ],
          ),
        ),
      );
}

// O nome de cada parte do aviso: em negrito e anunciado como título pelo leitor de tela.
class _RotuloDoAviso extends StatelessWidget {
  const _RotuloDoAviso(this.texto);
  final String texto;

  @override
  Widget build(BuildContext context) =>
      Semantics(header: true, child: Text(texto, style: const TextStyle(fontWeight: FontWeight.w700)));
}
