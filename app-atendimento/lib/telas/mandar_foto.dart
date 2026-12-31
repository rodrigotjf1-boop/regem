import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';

import '../api.dart';
import '../conversa.dart';
import '../foto_para_mandar.dart';
import '../tema.dart';

// MANDAR FOTO AO CLIENTE PELO APP (Fase 2 do protótipo `mockups/regem-foto-na-conversa.html`, aba "Mandar foto", aprovado
// pelo dono em 11/12/2026 com as recomendadas). O 📷 ao lado do campo da conversa do WhatsApp no caso: "Tirar foto" ou
// "Escolher da galeria" → a prévia em tela cheia "Mandar para <cliente>" com a legenda → "Mandar foto". O celular reduz a
// foto antes (FC-2); fora da janela de 24 h, a prévia avisa e não deixa mandar (FC-3 — o servidor confere de novo); mandada,
// o robô fica calado na conversa (FC-4, no servidor). A recusa diz que nada saiu e deixa tentar de novo; a resposta que não
// veio diz para conferir na conversa antes de mandar de novo (a foto pode ter saído).

enum OrigemDaFoto { camera, galeria }

/// A foto que o celular entregou (já reduzida pelo seletor).
class FotoEscolhida {
  final Uint8List bytes;
  final String nome;
  const FotoEscolhida(this.bytes, this.nome);
}

typedef EscolherFoto = Future<FotoEscolhida?> Function(OrigemDaFoto origem);

/// O seletor do Android: a câmera (pelo app de câmera do celular) ou a galeria (o seletor de fotos do Android, que não pede
/// permissão), já reduzindo a foto a 1600 px no lado maior e a JPG (o PNG com transparência fica PNG).
Future<FotoEscolhida?> _peloSeletorDoAndroid(OrigemDaFoto origem) async {
  final x = await ImagePicker().pickImage(
    source: origem == OrigemDaFoto.camera ? ImageSource.camera : ImageSource.gallery,
    maxWidth: ladoMaximoDaFoto,
    maxHeight: ladoMaximoDaFoto,
    imageQuality: qualidadeDaFoto,
    requestFullMetadata: false,
  );
  if (x == null) return null;
  return FotoEscolhida(await x.readAsBytes(), x.name);
}

class MandarFoto {
  /// Quem entrega a foto: o seletor do Android; os testes trocam por um falso.
  static EscolherFoto escolher = _peloSeletorDoAndroid;
  static void voltarAoPadrao() => escolher = _peloSeletorDoAndroid;
}

/// O 📷 da conversa: a folha (câmera, galeria, cancelar) e a prévia. Devolve `true` quando a foto foi (o servidor
/// confirmou), `false` quando a resposta não veio (a conversa relida mostra se saiu) e `null` quando a pessoa desistiu.
Future<bool?> mandarFotoNaConversa(
  BuildContext context, {
  required String numero,
  required String nome,
  required bool foraDaJanela,
  AntesDeEnviar? antesDeEnviar,
}) async {
  final origem = await showModalBottomSheet<OrigemDaFoto>(
    context: context,
    showDragHandle: true,
    builder: (ctx) => SafeArea(
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        const Padding(
          padding: EdgeInsets.fromLTRB(20, 0, 20, 8),
          child: Text('Mandar foto', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
        ),
        ListTile(
          leading: const Text('📸', style: TextStyle(fontSize: 22)),
          title: const Text('Tirar foto'),
          onTap: () => Navigator.of(ctx).pop(OrigemDaFoto.camera),
        ),
        ListTile(
          leading: const Text('🖼', style: TextStyle(fontSize: 22)),
          title: const Text('Escolher da galeria'),
          onTap: () => Navigator.of(ctx).pop(OrigemDaFoto.galeria),
        ),
        ListTile(
          title: const Text('Cancelar', style: TextStyle(color: kTinta2)),
          onTap: () => Navigator.of(ctx).pop(),
        ),
        const SizedBox(height: 8),
      ]),
    ),
  );
  if (origem == null || !context.mounted) return null;
  FotoEscolhida? foto;
  try {
    foto = await MandarFoto.escolher(origem);
  } on PlatformException catch (e) {
    if (context.mounted) {
      avisar(
        context,
        e.code.contains('camera')
            ? 'O Android não deixou abrir a câmera. Libere a câmera para o Regem Atendimento nas configurações do celular.'
            : 'Não deu para abrir a galeria agora. Tente de novo.',
        erro: true,
        folga: 84, // acima da barra de escrever: o 📷 continua à mão
      );
    }
    return null;
  }
  final escolhida = foto;
  if (escolhida == null || !context.mounted) return null; // desistiu na câmera ou na galeria
  return Navigator.of(context).push<bool>(MaterialPageRoute<bool>(
    fullscreenDialog: true,
    builder: (_) => TelaMandarFoto(foto: escolhida, numero: numero, nome: nome, foraDaJanela: foraDaJanela, antesDeEnviar: antesDeEnviar),
  ));
}

/// A prévia em tela cheia: a foto, os avisos, a legenda e o botão.
class TelaMandarFoto extends StatefulWidget {
  final FotoEscolhida foto;
  final String numero;
  final String nome;
  final bool foraDaJanela;
  final AntesDeEnviar? antesDeEnviar;
  const TelaMandarFoto({super.key, required this.foto, required this.numero, required this.nome, required this.foraDaJanela, this.antesDeEnviar});

  @override
  State<TelaMandarFoto> createState() => _TelaMandarFotoState();
}

enum _Etapa { previa, mandando, recusou, incerta, naoServe }

class _TelaMandarFotoState extends State<TelaMandarFoto> {
  final _legenda = TextEditingController();
  late final String? _naoServe = motivoDeNaoServir(widget.foto.bytes);
  late _Etapa _etapa = _naoServe != null ? _Etapa.naoServe : _Etapa.previa;
  String? _motivo;
  // A resposta que não veio: se a pessoa sair, a conversa é relida (a foto pode ter saído).
  bool _ficouIncerta = false;

  @override
  void initState() {
    super.initState();
    // O aviso de rodapé de outra ação ("O caso é seu.", a câmera negada) passa para esta tela e cobriria o "Mandar foto".
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) ScaffoldMessenger.maybeOf(context)?.removeCurrentSnackBar();
    });
  }

  @override
  void dispose() {
    _legenda.dispose();
    super.dispose();
  }

  bool get _podeMandar => _etapa != _Etapa.mandando && _etapa != _Etapa.naoServe && !widget.foraDaJanela;

  Future<void> _mandar() async {
    if (!_podeMandar) return;
    setState(() => _etapa = _Etapa.mandando);
    // A foto também é uma resposta: assume o caso de ninguém antes. O motivo aparece aqui — o aviso de rodapé cobriria o botão.
    final porQueNao = await widget.antesDeEnviar?.call();
    if (!mounted) return;
    if (porQueNao != null) {
      setState(() {
        _etapa = _Etapa.recusou;
        _motivo = porQueNao;
      });
      return;
    }
    try {
      await Api.enviarFoto(widget.numero, dataUrlDaFoto(widget.foto.bytes), _legenda.text);
      if (mounted) Navigator.of(context).pop(true);
    } on ApiErro catch (e) {
      final m = motivoDoEnvioDaFoto(e.status, e.mensagem);
      if (!mounted) return;
      setState(() {
        _etapa = m.incerta ? _Etapa.incerta : _Etapa.recusou;
        _motivo = m.texto;
        _ficouIncerta = _ficouIncerta || m.incerta;
      });
    }
  }

  void _sair() {
    if (_etapa == _Etapa.mandando) return; // o envio já saiu daqui: a resposta decide o que fica
    Navigator.of(context).pop(_ficouIncerta ? false : null);
  }

  Widget _alerta(String icone, String texto, Color cor) => Semantics(
        liveRegion: true,
        child: Container(
          margin: const EdgeInsets.only(bottom: 10),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: BoxDecoration(color: cor.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(10)),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(icone, style: const TextStyle(fontSize: 16)),
            const SizedBox(width: 8),
            Expanded(child: Text(texto, style: TextStyle(color: cor == kPerigo ? kNavy : cor, fontWeight: FontWeight.w600))),
          ]),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final rotulo = switch (_etapa) {
      _Etapa.mandando => 'Mandando…',
      _Etapa.recusou => 'Tentar de novo',
      _Etapa.incerta => 'Mandar de novo',
      _ => 'Mandar foto',
    };
    final temFoto = _etapa != _Etapa.naoServe;
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (saiu, _) {
        if (!saiu) _sair();
      },
      child: Scaffold(
        backgroundColor: Colors.black,
        appBar: AppBar(
          backgroundColor: Colors.black,
          foregroundColor: Colors.white,
          leading: IconButton(tooltip: 'Cancelar', icon: const Icon(Icons.close), onPressed: _etapa == _Etapa.mandando ? null : _sair),
          title: Text('Mandar para ${widget.nome}', overflow: TextOverflow.ellipsis),
        ),
        body: SafeArea(
          child: Column(children: [
            Expanded(
              child: Center(
                child: temFoto
                    ? Image.memory(
                        widget.foto.bytes,
                        fit: BoxFit.contain,
                        semanticLabel: 'A foto que vai para o cliente',
                        errorBuilder: (_, _, _) => const Padding(
                          padding: EdgeInsets.all(24),
                          child: Text(fotoNaoAbriu, style: TextStyle(color: Colors.white)),
                        ),
                      )
                    : Padding(padding: const EdgeInsets.all(20), child: _alerta('⚠', _naoServe!, kPerigo)),
              ),
            ),
            Container(
              color: Colors.white,
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
                if (temFoto && widget.foraDaJanela) _alerta('⏱', avisoDaJanelaDaFoto(widget.nome), kAviso),
                if ((_etapa == _Etapa.recusou || _etapa == _Etapa.incerta) && _motivo != null) _alerta('⚠', _motivo!, kPerigo),
                if (temFoto)
                  TextField(
                    controller: _legenda,
                    enabled: _etapa != _Etapa.mandando,
                    maxLength: maxLegendaDaFoto,
                    minLines: 1,
                    maxLines: 3,
                    textCapitalization: TextCapitalization.sentences,
                    decoration: const InputDecoration(labelText: 'Legenda (opcional)'),
                  ),
                const SizedBox(height: 4),
                FilledButton(onPressed: _podeMandar ? _mandar : null, child: Text(rotulo)),
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}
