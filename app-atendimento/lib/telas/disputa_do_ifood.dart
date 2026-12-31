import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../modelo.dart';
import '../tema.dart';
import 'pedir_pin.dart';
import 'relogio_da_plataforma.dart';

/// A DISPUTA DO IFOOD: o relógio, o que o cliente pede e — só para gerente e presidente — a resposta, confirmada com o PIN.
class DisputaDoIfood extends StatefulWidget {
  final Caso caso;
  final DateTime agora;
  final bool decide;
  final Future<void> Function() aoResponder;
  const DisputaDoIfood({super.key, required this.caso, required this.agora, required this.decide, required this.aoResponder});

  @override
  State<DisputaDoIfood> createState() => _DisputaDoIfoodState();
}

class _DisputaDoIfoodState extends State<DisputaDoIfood> {
  bool _enviando = false;
  final Map<int, Uint8List> _fotos = {};

  Map<String, dynamic> get _d => widget.caso.detalhe['disputa'] is Map ? Map<String, dynamic>.from(widget.caso.detalhe['disputa'] as Map) : const {};

  Future<void> _verFoto(int n) async {
    try {
      final b = _fotos[n] ?? await Api.fotoDaDisputa(widget.caso.id, n);
      _fotos[n] = b;
      if (!mounted) return;
      showDialog(context: context, builder: (_) => Dialog(child: InteractiveViewer(child: Image.memory(b))));
    } on ApiErro catch (e) {
      if (mounted) avisar(context, e.mensagem, erro: true);
    }
  }

  Future<void> _responder(String acao, {Map<String, dynamic>? alt}) async {
    final d = _d;
    String? motivo;
    int? centavos;
    int? minutos;
    if (acao == 'aceitar') {
      final aceite = (d['motivosParaAceitar'] as List?)?.map((e) => '$e').toList() ?? const [];
      motivo = aceite.isEmpty ? null : await _escolher('Por que aceitar?', aceite);
      if (aceite.isNotEmpty && motivo == null) return;
    } else if (acao == 'recusar') {
      motivo = await _escolher('Por que recusar?', motivoIfood.keys.toList());
      if (motivo == null) return;
    } else if (alt != null) {
      final tipo = '${alt['tipo']}';
      if (tipo == 'ADDITIONAL_TIME') {
        final ops = (alt['minutos'] as List?)?.map((e) => (e as num).toInt()).toList() ?? const <int>[];
        if (ops.isEmpty) return;
        final m = await _escolher('Quanto tempo a mais?', ops.map((e) => '$e').toList(), rotulo: (s) => '$s min');
        if (m == null) return;
        minutos = int.parse(m);
        final mot = (alt['motivos'] as List?)?.map((e) => '$e').toList() ?? const [];
        if (mot.isNotEmpty) motivo = mot.first;
      } else {
        final max = (alt['maxCentavos'] as num?)?.toInt();
        final v = await _valor(max);
        if (v == null) return;
        centavos = v;
      }
    }
    if (!mounted) return;
    final pin = await pedirPin(context, acao == 'aceitar' ? 'Aceitar o pedido do cliente' : acao == 'recusar' ? 'Recusar o pedido do cliente' : nomeDaProposta['${alt?['tipo']}'] ?? 'Propor');
    if (pin == null || pin.isEmpty) return;
    setState(() => _enviando = true);
    try {
      await Api.responderDisputa(widget.caso.id, {
        'acao': acao,
        'pin': pin,
        'motivo': ?motivo,
        if (alt != null) 'tipo': '${alt['tipo']}',
        'centavos': ?centavos,
        'minutos': ?minutos,
      });
      if (mounted) avisar(context, 'Resposta enviada ao iFood.');
      await widget.aoResponder();
    } on ApiErro catch (e) {
      if (mounted) avisar(context, e.mensagem, erro: true);
    } finally {
      if (mounted) setState(() => _enviando = false);
    }
  }

  Future<String?> _escolher(String titulo, List<String> opcoes, {String Function(String)? rotulo}) => showModalBottomSheet<String>(
        context: context,
        showDragHandle: true,
        builder: (ctx) => SafeArea(
          child: ListView(shrinkWrap: true, children: [
            Padding(padding: const EdgeInsets.fromLTRB(20, 0, 20, 8), child: Text(titulo, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800))),
            for (final o in opcoes) ListTile(title: Text(rotulo?.call(o) ?? (motivoIfood[o] ?? o)), onTap: () => Navigator.pop(ctx, o)),
          ]),
        ),
      );

  Future<int?> _valor(int? maxCentavos) {
    final c = TextEditingController();
    return showDialog<int>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Quanto devolver?'),
        content: TextField(
          controller: c,
          autofocus: true,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          decoration: InputDecoration(labelText: 'Valor em reais', helperText: maxCentavos != null ? 'O iFood aceita no máximo ${brl(maxCentavos)}.' : null),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Voltar')),
          FilledButton(
            onPressed: () {
              final v = (double.tryParse(c.text.replaceAll('.', '').replaceAll(',', '.')) ?? 0) * 100;
              final cent = v.round();
              if (cent <= 0 || (maxCentavos != null && cent > maxCentavos)) return;
              Navigator.pop(ctx, cent);
            },
            child: const Text('Continuar'),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final d = _d;
    if (d.isEmpty) return const SizedBox.shrink();
    final c = widget.caso;
    final resposta = c.detalhe['resposta'];
    final prazo = tempoAte(c.prazoEm, widget.agora);
    final aberta = c.aberto && resposta == null && prazo != 'venceu';
    final itens = (d['itens'] as List?) ?? const [];
    final fotos = (d['fotos'] as List?)?.length ?? 0;
    final alternativas = ((d['alternativas'] as List?) ?? const []).whereType<Map>().map((m) => Map<String, dynamic>.from(m)).toList();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (aberta && prazo.isNotEmpty)
        RelogioDaPlataforma(prazo: prazo, texto: 'Se ninguém responder até ${hora(c.prazoEm)}, ${sozinhoIfood['${d['acaoAutomatica']}'] ?? 'o iFood decide sozinho.'}'),
      Container(
        margin: const EdgeInsets.only(bottom: 10),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(14), border: Border.all(color: kNavy.withValues(alpha: 0.08))),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('O que o cliente pede ao iFood', style: TextStyle(fontWeight: FontWeight.w800)),
          const SizedBox(height: 6),
          Text(d['mensagem'] != null ? '"${d['mensagem']}"' : 'O cliente não escreveu nada.'),
          for (final i in itens.whereType<Map>())
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Text('${i['quantidade'] ?? 1}× ${i['nome'] ?? i['codigo'] ?? 'item'}${i['centavos'] != null ? ' · ${valorInteiro(brl((i['centavos'] as num).toInt()))}' : ''}'),
            ),
          if (fotos > 0) ...[
            const SizedBox(height: 8),
            Wrap(spacing: 6, children: [for (var n = 0; n < fotos; n++) ActionChip(label: Text('Foto ${n + 1}'), onPressed: () => _verFoto(n))]),
          ],
        ]),
      ),
      if (resposta is Map)
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: Text('${resposta['por'] ?? 'A loja'} respondeu: ${resposta['acao']}${resposta['motivo'] != null ? ' (${motivoIfood[resposta['motivo']] ?? resposta['motivo']})' : ''}.',
              style: const TextStyle(fontWeight: FontWeight.w600)),
        ),
      if (aberta && !widget.decide)
        const Padding(
          padding: EdgeInsets.only(bottom: 10),
          child: Text('Só gerente e presidente respondem à disputa. Chame o gerente.', style: TextStyle(fontWeight: FontWeight.w600, color: kAviso)),
        ),
      if (aberta && widget.decide) ...[
        FilledButton(
          style: FilledButton.styleFrom(backgroundColor: kPerigo, foregroundColor: Colors.white),
          onPressed: _enviando ? null : () => _responder('aceitar'),
          child: const Text('Aceitar o pedido do cliente'),
        ),
        const SizedBox(height: 8),
        for (final a in alternativas) ...[
          OutlinedButton(onPressed: _enviando ? null : () => _responder('propor', alt: a), child: Text(nomeDaProposta['${a['tipo']}'] ?? 'Propor outra coisa')),
          const SizedBox(height: 8),
        ],
        OutlinedButton(onPressed: _enviando ? null : () => _responder('recusar'), child: const Text('Recusar')),
        const SizedBox(height: 10),
      ],
    ]);
  }
}
