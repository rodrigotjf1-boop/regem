import 'dart:convert';
import 'dart:typed_data';

/// A FOTO QUE A EQUIPE MANDA AO CLIENTE PELO APP (Fase 2 do protótipo `mockups/regem-foto-na-conversa.html`, aprovado pelo
/// dono em 11/12/2026 com as recomendadas, FC-1 a FC-7). As regras sem tela — a mesma régua do servidor
/// (`backend/src/modules/whatsapp/foto-para-mandar.ts`) e da tela do computador (`frontend/src/lib/foto-para-mandar.ts`):
/// - FC-2: o celular reduz a foto (lado maior até 1600 px, JPG) antes de mandar — os dados do celular e os 5 MB da Meta;
/// - o que serve: JPG ou PNG pelos primeiros bytes (o servidor confere de novo), até 5 MB;
/// - FC-3: fora da janela de 24 h da API oficial, a prévia avisa e não deixa mandar (o servidor confere de novo);
/// - o motivo do erro: a recusa ("nada foi mandado") × a resposta que não veio (a foto pode ter saído — nunca "nada foi
///   mandado").

/// FC-2: o lado maior da foto que vai ao cliente.
const ladoMaximoDaFoto = 1600.0;

/// A qualidade do JPG (0 a 100): a foto de 1600 px fica em poucas centenas de KB.
const qualidadeDaFoto = 85;

/// O teto da Meta para foto: 5 MB.
const maxFotoParaMandar = 5 * 1024 * 1024;

/// A legenda que a Meta aceita (`caption`): até 1024 letras.
const maxLegendaDaFoto = 1024;

const fotoNaoAbriu = 'Não consegui abrir esta foto. Escolha outra.';
const fotoGrandeDemais = 'A foto passa de 5 MB, o limite do WhatsApp. Escolha outra foto.';

/// A foto pode ter saído (a resposta não veio): a pessoa confere na conversa antes de mandar de novo.
const fotoSemConfirmacao = 'Não deu para confirmar se a foto saiu. Veja na conversa: se ela não aparecer em instantes, mande de novo.';

/// O aviso fora da janela de 24 h da API oficial (FC-3), com o nome de quem está na conversa.
String avisoDaJanelaDaFoto(String nome) {
  final n = nome.trim().isEmpty ? 'O cliente' : nome.trim();
  return '$n não escreve há mais de 24 horas. Pela regra da Meta, foto e texto livres só até 24 horas depois da última '
      'mensagem do cliente. Quando escrever de novo, dá para mandar.';
}

/// O tipo da foto pelos primeiros bytes (nunca pelo nome): JPG ou PNG; o resto, `null`.
String? tipoDaFotoPelosBytes(Uint8List b) {
  if (b.length >= 3 && b[0] == 0xff && b[1] == 0xd8 && b[2] == 0xff) return 'image/jpeg';
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length >= png.length) {
    var igual = true;
    for (var i = 0; i < png.length; i++) {
      if (b[i] != png[i]) {
        igual = false;
        break;
      }
    }
    if (igual) return 'image/png';
  }
  return null;
}

/// Por que a foto escolhida não serve (`null` = serve): não é JPG nem PNG, ou passa de 5 MB.
String? motivoDeNaoServir(Uint8List b) {
  if (tipoDaFotoPelosBytes(b) == null) return fotoNaoAbriu;
  if (b.length > maxFotoParaMandar) return fotoGrandeDemais;
  return null;
}

/// A foto como o servidor recebe: `data:image/jpeg;base64,…`.
String dataUrlDaFoto(Uint8List b) => 'data:${tipoDaFotoPelosBytes(b) ?? 'image/jpeg'};base64,${base64Encode(b)}';

/// Fora da janela de 24 h: a conversa fechada (como a lista do servidor diz) e nenhuma mensagem do cliente depois da que o
/// servidor viu — a MESMA régua do computador (`foraDaJanela` de `whatsapp-entrega.ts`).
bool foraDaJanela(String? janela, num? ultimaEntrada, Iterable<Map<String, dynamic>> msgs) {
  if (janela != 'fechada') return false;
  final vista = ultimaEntrada ?? 0;
  return !msgs.any((m) => m['fromMe'] != true && ((m['timestamp'] as num?) ?? 0) > vista);
}

/// O motivo do erro ao mandar: sem resposta (status 0: sem internet, o Regem não respondeu a tempo) e o 502/503/504 = INCERTA
/// — a foto pode ter saído; o resto (400 com o motivo do servidor, 429, 403…) = a recusa, com o texto dele.
({String texto, bool incerta}) motivoDoEnvioDaFoto(int status, String mensagem) {
  if (status == 0 || status == 502 || status == 503 || status == 504) return (texto: fotoSemConfirmacao, incerta: true);
  final m = mensagem.trim();
  return (texto: m.isEmpty ? 'A foto não foi mandada. Tente de novo.' : m, incerta: false);
}
