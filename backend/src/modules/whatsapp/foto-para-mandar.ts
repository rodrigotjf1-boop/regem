import { BadRequestException } from '@nestjs/common';
import { IsOptional, IsString, MaxLength } from 'class-validator';

// A FOTO QUE A EQUIPE MANDA AO CLIENTE (Fase 2 do protótipo `mockups/regem-foto-na-conversa.html`, aprovado pelo dono em
// 11/12/2026 com as recomendadas, FC-1 a FC-7 — o dono, 09/12/2026: "na conversa de atendimento tambem visualizar imagem e
// enviar"). Delivery › WhatsApp, a conversa do caso no Atendimento e o app de atendimento mandam a foto JÁ REDUZIDA (FC-2: JPG
// de até 1600 px no lado maior); o servidor confere de novo o que chegou, pelos bytes (V127), antes de mandar:
// - só JPG e PNG (a tela converte o resto para JPG): a doc "Media" da Cloud API aceita imagem JPEG e PNG de até 5 MB;
// - o tamanho, conferido no base64 ANTES de decodificar e de novo nos bytes;
// - a legenda até 1024 letras (o `caption` da Meta).
// A janela de 24 h (FC-3) e o robô calado (FC-4) ficam com quem manda (`WhatsappProvedorService.enviarFoto`).

/** O teto da Meta para foto (doc "Media": imagem até 5 MB). */
export const MAX_FOTO_PARA_MANDAR = 5 * 1024 * 1024;
/** O base64 dos 5 MB (4 letras para cada 3 bytes), conferido antes de decodificar. */
export const MAX_BASE64_DA_FOTO = Math.ceil(MAX_FOTO_PARA_MANDAR / 3) * 4;
/** O `caption` da Meta: até 1024 letras. */
export const MAX_LEGENDA_DA_FOTO = 1024;

export const NAO_E_FOTO = 'Este arquivo não é uma foto. Escolha um JPG ou PNG.';
export const FOTO_GRANDE_DEMAIS = 'A foto passa de 5 MB, o limite do WhatsApp. Escolha outra foto.';
export const FOTO_FORA_DA_JANELA =
  'O cliente não escreve há mais de 24 horas. Pela regra da Meta, foto e texto livres só chegam até 24 horas depois da última mensagem dele. Quando ele escrever de novo, dá para mandar.';
export const META_NAO_ACEITOU_A_FOTO = 'A Meta não aceitou a foto agora. Nada foi mandado. Tente de novo em instantes.';
export const WHATSAPP_NAO_ACEITOU_A_FOTO = 'O WhatsApp não aceitou a foto agora. Nada foi mandado. Tente de novo em instantes.';
/** Sem resposta depois de pedir o envio: a foto pode ter saído — nunca dizer "nada foi mandado" (V142). */
export const FOTO_SEM_CONFIRMACAO = 'Não deu para confirmar se a foto saiu. Veja na conversa: se ela não aparecer em instantes, mande de novo.';
export const FOTO_SO_NO_WHATSAPP = 'A foto só vai pela conversa do WhatsApp.';

/** O corpo de `POST whatsapp/enviar-foto` (e do repasse do servidor da loja, `whatsapp/da-loja/enviar-foto`). */
export class EnviarFotoDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  numero?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  jid?: string;

  /** A foto em base64 (com ou sem o "data:image/…;base64,"). O tamanho exato se confere em `conferirFoto`. */
  @IsString()
  @MaxLength(MAX_BASE64_DA_FOTO + 64)
  foto!: string;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_LEGENDA_DA_FOTO)
  legenda?: string;
}

export type FotoConferida = { buffer: Buffer; mime: 'image/jpeg' | 'image/png'; extensao: 'jpg' | 'png' };

const ASSINATURA_DO_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** O tipo da foto pelos primeiros bytes (nunca pelo nome nem pelo que o corpo diz): JPG ou PNG; o resto, `null`. */
export function tipoDaFotoPelosBytes(b: Buffer): Omit<FotoConferida, 'buffer'> | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: 'image/jpeg', extensao: 'jpg' };
  if (b.length >= 8 && b.subarray(0, 8).equals(ASSINATURA_DO_PNG)) return { mime: 'image/png', extensao: 'png' };
  return null;
}

/** Uma letra que não é do base64 (procura simples, sem repetição: não cresce com o tamanho da foto). */
const LETRA_FORA_DO_BASE64 = /[^A-Za-z0-9+/=]/;

/** A foto do corpo → os bytes conferidos. Recusa (400, com o motivo) antes de qualquer envio. */
export function conferirFoto(entrada: unknown): FotoConferida {
  let s = typeof entrada === 'string' ? entrada.trim() : '';
  const prefixo = /^data:[a-z0-9.+/-]{1,64};base64,/i.exec(s);
  if (prefixo) s = s.slice(prefixo[0].length);
  if (!s) throw new BadRequestException(NAO_E_FOTO);
  if (s.length > MAX_BASE64_DA_FOTO) throw new BadRequestException(FOTO_GRANDE_DEMAIS);
  // O base64 se confere pelas letras e pelo "=" do fim — sem expressão com repetição sobre a cadeia inteira (até 7 milhões
  // de letras). No CI (Linux, Node 24), a cadeia do teto lançou aqui um erro que NÃO era a recusa — a expressão
  // `^[A-Za-z0-9+/]+={0,2}$` ou o Buffer de 5 MB decodificado só para ser recusado; no Windows não se reproduziu — e a foto
  // grande demais teria virado 500 em vez de 400 (ERR-1774).
  const igual = s.indexOf('=');
  const preenchimento = igual === -1 ? 0 : s.length - igual;
  if (
    s.length % 4 !== 0 ||
    preenchimento > 2 ||
    (preenchimento === 2 && s[s.length - 1] !== '=') ||
    LETRA_FORA_DO_BASE64.test(s)
  ) {
    throw new BadRequestException(NAO_E_FOTO);
  }
  // O tamanho em bytes pela conta (4 letras = 3 bytes, menos o "=" do fim), ANTES de decodificar (V127): a foto grande
  // demais nem chega a ocupar a memória.
  if ((s.length / 4) * 3 - preenchimento > MAX_FOTO_PARA_MANDAR) throw new BadRequestException(FOTO_GRANDE_DEMAIS);
  const buffer = Buffer.from(s, 'base64');
  if (buffer.length > MAX_FOTO_PARA_MANDAR) throw new BadRequestException(FOTO_GRANDE_DEMAIS);
  const tipo = tipoDaFotoPelosBytes(buffer);
  if (!tipo) throw new BadRequestException(NAO_E_FOTO);
  return { buffer, ...tipo };
}

/** A legenda como vai à Meta: sem espaço nas pontas, até 1024 letras; vazia = sem legenda. */
export function legendaDaFoto(l: unknown): string {
  // Por letra (não por unidade do UTF-16): o emoji no fim não sai partido.
  return Array.from((typeof l === 'string' ? l : '').trim()).slice(0, MAX_LEGENDA_DA_FOTO).join('').trim();
}
