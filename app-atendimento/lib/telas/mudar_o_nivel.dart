import 'package:material_ui/material_ui.dart';
import '../modelo.dart';
import '../tema.dart';

/// "MUDAR O NÍVEL" no app (a triagem, TR-5; protótipo `mockups/regem-triagem-atendimento.html`, "O caso no app" — a mesma
/// escolha do computador): o nível novo e o motivo, sempre obrigatório (fica na auditoria). Devolve a escolha; quem grava é a
/// tela do caso. Descer abaixo do que os sinais pedem só gerente e presidente — o SERVIDOR decide; aqui só se avisa antes.
class MudarONivel extends StatefulWidget {
  final int agora;
  final int? minimo;
  final bool decide;
  const MudarONivel({super.key, required this.agora, required this.minimo, required this.decide});

  @override
  State<MudarONivel> createState() => _MudarONivelState();
}

class _MudarONivelState extends State<MudarONivel> {
  static const _maxMotivo = 300;
  final _motivo = TextEditingController();
  int? _para;
  bool _semMotivo = false;
  bool _semNivel = false;

  @override
  void dispose() {
    _motivo.dispose();
    super.dispose();
  }

  void _mudar() {
    final m = _motivo.text.replaceAll(RegExp(r'\s+'), ' ').trim();
    setState(() {
      _semNivel = _para == null;
      _semMotivo = m.isEmpty;
    });
    if (_para == null || m.isEmpty) return;
    Navigator.pop(context, (nivel: _para!, motivo: m));
  }

  @override
  Widget build(BuildContext context) {
    final minimo = widget.minimo;
    final abaixo = _para != null && minimo != null && _para! > minimo;
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(20, 0, 20, 16 + MediaQuery.of(context).viewInsets.bottom),
        child: SingleChildScrollView(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
            const Text('Mudar o nível', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
            const SizedBox(height: 6),
            Text(
              'Agora: ${emojiDoNivel[widget.agora]} ${nomeDoNivel[widget.agora]}.'
              '${minimo != null ? ' Os sinais pedem no mínimo ${emojiDoNivel[minimo]} ${nomeDoNivel[minimo]}.' : ''}',
              style: const TextStyle(color: kTinta2),
            ),
            const SizedBox(height: 8),
            RadioGroup<int>(
              groupValue: _para,
              onChanged: (v) => setState(() {
                _para = v;
                _semNivel = false;
              }),
              child: Column(children: [
                for (final n in const [1, 2, 3, 4, 5])
                  RadioListTile<int>(
                    value: n,
                    // O de agora não se escolhe (seria mudar para o mesmo).
                    enabled: n != widget.agora,
                    contentPadding: EdgeInsets.zero,
                    dense: true,
                    activeColor: corDoNivel(n),
                    title: Text('${emojiDoNivel[n]} ${nomeDoNivel[n]}${n == widget.agora ? ' (o de agora)' : ''}'),
                  ),
              ]),
            ),
            if (_semNivel) const Text('Escolha o nível novo.', style: TextStyle(color: kPerigo)),
            if (abaixo)
              Container(
                margin: const EdgeInsets.only(top: 6),
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(color: kAviso.withValues(alpha: 0.08), borderRadius: BorderRadius.circular(10), border: Border.all(color: kAviso.withValues(alpha: 0.4))),
                child: Text(
                  'Abaixo do que os sinais pedem (${nomeDoNivel[minimo]}): só gerente e presidente podem descer — o servidor confere.'
                  '${widget.decide ? ' Depois disso, o Regem só sobe de novo por um sinal novo ou pela espera.' : ' Peça a um gerente.'}',
                ),
              ),
            const SizedBox(height: 10),
            TextField(
              controller: _motivo,
              maxLength: _maxMotivo,
              minLines: 2,
              maxLines: 4,
              onChanged: (t) {
                if (_semMotivo && t.trim().isNotEmpty) setState(() => _semMotivo = false);
              },
              decoration: InputDecoration(
                labelText: 'Motivo (obrigatório)',
                hintText: 'Ex.: falei com a cliente, ela pode esperar o próximo entregador',
                helperText: 'Fica na auditoria com o seu nome e a hora.',
                errorText: _semMotivo ? 'Escreva o motivo: ele fica na auditoria.' : null,
                border: const OutlineInputBorder(),
              ),
            ),
            const SizedBox(height: 8),
            // Numa tela de 320 dp cada botão tem ~136 dp: o "Mudar o nível" quebrava com a margem do Material 3.
            Row(children: [
              Expanded(
                child: OutlinedButton(
                  style: OutlinedButton.styleFrom(padding: kMargemDeBotaoApertado),
                  onPressed: () => Navigator.pop(context),
                  child: const RotuloQueCabe('Voltar'),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: FilledButton(
                  style: FilledButton.styleFrom(padding: kMargemDeBotaoApertado),
                  onPressed: _mudar,
                  child: const RotuloQueCabe('Mudar o nível'),
                ),
              ),
            ]),
          ]),
        ),
      ),
    );
  }
}
