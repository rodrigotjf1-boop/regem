import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:regem_atendimento/foto_para_mandar.dart';

// MANDAR FOTO PELO APP (Fase 2 da foto na conversa, 11/12/2026): as regras sem tela, na régua do servidor
// (`backend/src/modules/whatsapp/foto-para-mandar.ts`) e da tela do computador (`frontend/src/lib/foto-para-mandar.ts`).
void main() {
  final jpg = Uint8List.fromList([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
  final png = Uint8List.fromList([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);

  test('o tipo pelos primeiros bytes: JPG e PNG; WebP, PDF, GIF e o vazio, não', () {
    expect(tipoDaFotoPelosBytes(jpg), 'image/jpeg');
    expect(tipoDaFotoPelosBytes(png), 'image/png');
    expect(tipoDaFotoPelosBytes(Uint8List.fromList(utf8.encode('RIFF....WEBPVP8 '))), isNull);
    expect(tipoDaFotoPelosBytes(Uint8List.fromList(utf8.encode('%PDF-1.4'))), isNull);
    expect(tipoDaFotoPelosBytes(Uint8List.fromList(utf8.encode('GIF89a'))), isNull);
    expect(tipoDaFotoPelosBytes(Uint8List(0)), isNull);
    expect(tipoDaFotoPelosBytes(Uint8List.fromList([0xff, 0xd8])), isNull); // cortado
    expect(tipoDaFotoPelosBytes(Uint8List.fromList([0x89, 0x50, 0x4e, 0x47])), isNull); // PNG cortado
  });

  test('o que não serve: não é foto, ou passa de 5 MB (no limite, serve)', () {
    expect(motivoDeNaoServir(jpg), isNull);
    expect(motivoDeNaoServir(Uint8List.fromList(utf8.encode('%PDF-1.4'))), fotoNaoAbriu);
    final noLimite = Uint8List(maxFotoParaMandar)..setAll(0, jpg);
    expect(motivoDeNaoServir(noLimite), isNull);
    final passou = Uint8List(maxFotoParaMandar + 1)..setAll(0, jpg);
    expect(motivoDeNaoServir(passou), fotoGrandeDemais);
    expect(maxFotoParaMandar, 5 * 1024 * 1024);
    expect(maxLegendaDaFoto, 1024);
    expect(ladoMaximoDaFoto, 1600);
  });

  test('a foto vai como data URL do tipo dela', () {
    expect(dataUrlDaFoto(jpg), 'data:image/jpeg;base64,${base64Encode(jpg)}');
    expect(dataUrlDaFoto(png), startsWith('data:image/png;base64,'));
  });

  test('fora da janela só com a conversa fechada e nenhuma mensagem do cliente depois da que o servidor viu', () {
    final msgs = [
      {'fromMe': false, 'timestamp': 1000},
      {'fromMe': true, 'timestamp': 5000},
    ];
    expect(foraDaJanela('fechada', 1000, msgs), isTrue);
    // O cliente acabou de escrever (a conversa relê a cada 5 s): a janela reabriu.
    expect(foraDaJanela('fechada', 1000, [...msgs, {'fromMe': false, 'timestamp': 6000}]), isFalse);
    // A loja escrevendo depois não reabre.
    expect(foraDaJanela('fechada', 1000, [...msgs, {'fromMe': true, 'timestamp': 7000}]), isTrue);
    expect(foraDaJanela('aberta', 1000, msgs), isFalse);
    expect(foraDaJanela(null, null, msgs), isFalse); // sem a janela (Evolution, conversa nova): sem aviso
    expect(foraDaJanela('fechada', null, const []), isTrue);
  });

  test('o motivo do erro: a recusa diz o motivo do servidor; sem resposta = incerta, nunca "nada foi mandado"', () {
    const recusa = 'A Meta não aceitou a foto agora. Nada foi mandado. Tente de novo em instantes.';
    expect(motivoDoEnvioDaFoto(400, recusa), (texto: recusa, incerta: false));
    expect(motivoDoEnvioDaFoto(429, 'Muitas tentativas seguidas. Espere um minuto.').incerta, isFalse);
    expect(motivoDoEnvioDaFoto(400, '  ').texto, 'A foto não foi mandada. Tente de novo.');
    for (final s in [0, 502, 503, 504]) {
      final m = motivoDoEnvioDaFoto(s, 'Sem internet no celular. O app tenta de novo sozinho.');
      expect(m.incerta, isTrue, reason: '$s');
      expect(m.texto, fotoSemConfirmacao);
      expect(m.texto.toLowerCase(), isNot(contains('nada foi mandado')));
    }
  });

  test('os avisos: fora da janela com o nome; a frase incerta é a do servidor', () {
    expect(avisoDaJanelaDaFoto('Carlos'), startsWith('Carlos não escreve há mais de 24 horas.'));
    expect(avisoDaJanelaDaFoto('  '), startsWith('O cliente não escreve'));
    expect(fotoSemConfirmacao, 'Não deu para confirmar se a foto saiu. Veja na conversa: se ela não aparecer em instantes, mande de novo.');
  });
}
