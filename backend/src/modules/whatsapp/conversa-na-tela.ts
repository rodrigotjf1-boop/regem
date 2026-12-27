import { BadRequestException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { chaveTelefone, formasDaChaveTelefone, sqlChaveTelefone } from '../../common/telefone-chave';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A CAIXA DE CONVERSAS MOSTRA E COMO SE BUSCA NELA (22/12/2026 — o dono, no primeiro dia de produção da Mister
// Burguer só com o Regem: "o filtro não pega a pesquisa de um contato por número ou nome" e "mídias não estão aparecendo na
// conversa"). As regras valem para Delivery › WhatsApp e para a conversa do caso no Atendimento, nas duas vias (API oficial
// e Evolution), e para o servidor da loja (que repassa à nuvem).

/**
 * O tipo da Meta → o nome que a tela usa no campo `midia` (o da Evolution, `tipoMidia`, para foto, figurinha, áudio, vídeo
 * e documento). Antes só foto, figurinha e documento eram traduzidos e TODO o resto (os botões, os modelos, a localização, a
 * reação) chegava à tela como "mídia" — a conversa mostrava "[mídia] · Ver cardápio" nas falas com botão (ERR-1767 tratou
 * só a foto).
 */
export const MIDIA_NA_TELA: Record<string, string> = {
  image: 'imagem',
  sticker: 'figurinha',
  document: 'documento',
  audio: 'audio',
  video: 'video',
  location: 'localizacao',
  reaction: 'reacao',
  edit: 'editada',
  unsupported: 'nao_suportada',
  contacts: 'contato',
};

/** Os nomes que a tela sabe mostrar (`midia-msg.tsx`); o check do front compara com o MIDIA_NA_TELA (V74). */
export const MIDIAS_DA_TELA = ['imagem', 'figurinha', 'documento', 'audio', 'video', 'localizacao', 'reacao', 'editada', 'nao_suportada', 'contato', 'outro'] as const;

/** Os tipos da Meta que são FALA na tela (o texto do cliente ou da loja, com botões ou não): nada de "mídia". */
const FALA_NA_TELA = new Set(['text', 'interactive', 'button', 'template']);

/**
 * O `midia` de uma mensagem para a tela: `null` = fala (mostra o texto); o nome da tela para o que não é fala. Tipo que a
 * tela não conhece: fala quando tem texto, `outro` quando não tem (a tela diz que a caixa ainda não mostra esse tipo).
 */
export function midiaNaTela(tipo: unknown, texto: unknown): string | null {
  const t = String(tipo ?? '').trim();
  if (!t || FALA_NA_TELA.has(t)) return null;
  // A mensagem corrigida com o texto novo é fala ("✏️ …", `mensagem-corrigida.ts`); a antiga, gravada sem ele, segue com o aviso.
  if (t === 'edit' && String(texto ?? '').trim()) return null;
  const nome = MIDIA_NA_TELA[t];
  if (nome) return nome;
  return String(texto ?? '').trim() ? null : 'outro';
}

/** O começo da última mensagem na lista de conversas, quando ela não é fala (o texto, se houver, vai depois). */
const PREVIA: Record<string, string> = {
  image: '📷 Foto',
  sticker: '🏷️ Figurinha',
  document: '📄 Documento',
  audio: '🎤 Áudio',
  video: '🎬 Vídeo',
  location: '📍 Localização',
  reaction: 'Reação a uma mensagem',
  edit: '✏️ Mensagem editada',
  unsupported: '⚠️ Mensagem que o WhatsApp não repassou',
  contacts: '👤 Contato',
};

/** A última mensagem como a lista de conversas mostra (antes: vazio na foto sem legenda e "[unsupported]" no resto). */
export function previaNaLista(tipo: unknown, texto: unknown): string | null {
  const t = String(tipo ?? '').trim();
  const fala = String(texto ?? '').trim();
  if (!t || FALA_NA_TELA.has(t)) return fala || null;
  const rotulo = PREVIA[t];
  if (!rotulo || (t === 'edit' && fala)) return fala || null;
  // A localização guarda "[localização] lat,lng": a prévia fica só com o rótulo.
  return fala && t !== 'location' ? `${rotulo} · ${fala}` : rotulo;
}

// ===== A busca da lista de conversas =====

/** O texto da busca: mais que isto é 400 (a tela manda o que a pessoa digitou no campo). */
export const BUSCA_MAX = 60;
/** Quantas conversas a busca devolve (as mais recentes que casam). */
export const BUSCA_LIMITE = 30;
/** Letras para buscar pelo nome e algarismos para buscar pelo número — menos que isso, a tela filtra só o que já tem. */
const LETRAS_MIN = 2;
const DIGITOS_MIN = 3;

/** As letras acentuadas que a busca ignora: a MESMA troca no JS (`semAcento`) e no SQL (`translate`), letra por letra. */
export const ACENTOS = 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñ';
export const SEM_ACENTOS = 'AAAAAEEEEIIIIOOOOOUUUUCNaaaaaeeeeiiiiooooouuuucn';

/** O texto sem os acentos de `ACENTOS` e em minúsculas — a mesma conta do `translate(...) ilike` do banco. */
export function semAcento(s: unknown): string {
  let r = '';
  for (const ch of String(s ?? '').normalize('NFC')) {
    const i = ACENTOS.indexOf(ch);
    r += i >= 0 ? SEM_ACENTOS[i] : ch;
  }
  return r.toLowerCase();
}

/**
 * A coluna sem os acentos, no banco — a mesma troca do `semAcento`. Depois dela o `ilike` compara só letras sem acento: o
 * banco da loja e do CI (`--locale=C`) não sabe pôr "Á" em minúscula, e com a troca não precisa.
 */
export function sqlSemAcento(expr: SQL): SQL {
  return sql`translate(coalesce((${expr})::text, ''), ${ACENTOS}, ${SEM_ACENTOS})`;
}

/**
 * As chaves das CONVERSAS (`chavesDasConversas`: uma relação com a coluna `chave`, a `sqlChaveTelefone` do telefone de cada
 * conversa) cujo cliente do CADASTRO desta empresa tem o texto no nome, com um nome por chave. `nome` já vem do
 * `entenderBusca` (sem acento, sem curinga).
 *
 * O cruzamento com as conversas fica DENTRO da consulta, sem `limit` antes dele (V39): até 22/12/2026 os clientes eram
 * cortados em 500 ANTES de cruzar, e a busca curta ("ri": 2.653 clientes na empresa principal) perdia a conversa do cliente
 * que não estava entre os 500. O resultado é limitado pelas próprias conversas.
 */
export function sqlCadastroPeloNome(tenantId: string, nome: string, chavesDasConversas: SQL): SQL {
  return sql`
    select k.chave, min(c.nome) as nome
      from (select distinct kk.chave from ${chavesDasConversas} kk where kk.chave is not null) k
      join cliente c
        on c.tenant_id = ${tenantId}::uuid
       and c.telefone is not null
       and ${sqlChaveTelefone(sql`c.telefone`)} = k.chave
     where ${sqlSemAcento(sql`c.nome`)} ilike ${`%${nome}%`}
     group by k.chave`;
}

/** As chaves de uma lista de telefones já em memória (a lista da Evolution), como a relação que `sqlCadastroPeloNome` lê. */
export function sqlChavesDaLista(telefones: Iterable<unknown>): SQL {
  const chaves = [...new Set([...telefones].map((t) => chaveTelefone(t)).filter((k): k is string => !!k && /^\d{1,20}$/.test(k)))];
  return sql`(select unnest(${`{${chaves.join(',')}}`}::text[]) as chave)`;
}

export type BuscaDeConversa =
  | { tipo: 'nome'; nome: string }
  | { tipo: 'numero'; digitos: string; formas: string[] };

/**
 * O que a pessoa digitou: com letra, é um NOME (sem acento, sem os curingas do `like`); só algarismos e sinais, é um NÚMERO
 * (os algarismos e, com 10 ou mais, as formas do mesmo número — com e sem o 55 e o 9º dígito, `formasDaChaveTelefone`).
 * `null` = curto demais para ir ao servidor. Mais de `BUSCA_MAX` letras: 400 antes de qualquer leitura (V158).
 */
export function entenderBusca(bruto: unknown): BuscaDeConversa | null {
  const t = String(bruto ?? '').trim();
  if (!t) return null;
  if (t.length > BUSCA_MAX) throw new BadRequestException(`A busca aceita até ${BUSCA_MAX} letras.`);
  if (/\p{L}/u.test(t)) {
    // Os curingas do LIKE (% e _) e a barra saem: a busca é pelo texto, nunca um padrão.
    const nome = semAcento(t).replace(/[%_\\]/g, ' ').replace(/\s+/g, ' ').trim();
    return nome.replace(/[^\p{L}]/gu, '').length >= LETRAS_MIN ? { tipo: 'nome', nome } : null;
  }
  const digitos = t.replace(/\D/g, '');
  if (digitos.length < DIGITOS_MIN) return null;
  const formas = digitos.length >= 10 ? formasDaChaveTelefone(chaveTelefone(digitos)) : [];
  return { tipo: 'numero', digitos, formas };
}

/**
 * Os "8 últimos iguais" só valem para o número digitado SEM o DDD (8 ou 9 algarismos: "98765-4321"). Com 10 ou mais, o
 * número já tem o DDD e as formas (`formasDaChaveTelefone`: com e sem o 55 e o 9º dígito) cobrem o mesmo número — os 8
 * últimos casariam OUTRO DDD com o mesmo final (o caso do Atendimento abriria a conversa de outra pessoa).
 */
export function casaPelosOitoUltimos(digitos: string): boolean {
  return digitos.length >= 8 && digitos.length < 10;
}

/**
 * A conversa casa com a busca? Para a lista que já veio inteira (a da Evolution): o nome (sem acento), o número (os
 * algarismos dentro do telefone, os 8 últimos iguais só sem o DDD — `casaPelosOitoUltimos` — ou uma das formas) e, pelo
 * nome, o telefone de um cliente do cadastro com esse nome (`chavesDoCadastro`).
 */
export function casaComABusca(c: { nome?: unknown; telefone?: unknown }, b: BuscaDeConversa, chavesDoCadastro: Set<string>): boolean {
  const tel = String(c?.telefone ?? '').replace(/\D/g, '');
  if (b.tipo === 'nome') {
    if (semAcento(c?.nome).includes(b.nome)) return true;
    const chave = chaveTelefone(tel);
    return !!chave && chavesDoCadastro.has(chave);
  }
  if (!tel) return false;
  if (tel.includes(b.digitos)) return true;
  if (casaPelosOitoUltimos(b.digitos) && tel.slice(-8) === b.digitos.slice(-8)) return true;
  return b.formas.includes(tel);
}

// ===== A mídia aberta na tela =====

/** O que a tela abre (ouve, baixa): até 16 MB — o limite do áudio e do vídeo no WhatsApp. Conferido ANTES de baixar (V127). */
export const MAX_MIDIA_NA_TELA = 16 * 1024 * 1024;

/** Os tipos de arquivo que a tela abre, com o artigo para as frases ("a foto", "o áudio"). */
export const ARQUIVO_NA_TELA: Record<string, { o: string; O: string; este: string }> = {
  imagem: { o: 'a foto', O: 'A foto', este: 'esta' },
  figurinha: { o: 'a figurinha', O: 'A figurinha', este: 'esta' },
  audio: { o: 'o áudio', O: 'O áudio', este: 'este' },
  video: { o: 'o vídeo', O: 'O vídeo', este: 'este' },
  documento: { o: 'o documento', O: 'O documento', este: 'este' },
};

/** O tipo pelos PRIMEIROS BYTES do arquivo (V127) — nunca pelo que o canal declarou. `null` = não reconhecido. */
export function tipoPelosBytes(b: Buffer | null | undefined): string | null {
  if (!b || b.length < 3) return null;
  const ascii = (de: number, ate: number) => (b.length >= ate ? b.toString('latin1', de, ate) : '');
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (ascii(0, 4) === 'GIF8') return 'image/gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return 'audio/wav';
  if (ascii(0, 4) === 'OggS') return 'audio/ogg';
  if (ascii(0, 5) === '#!AMR') return 'audio/amr';
  if (ascii(0, 3) === 'ID3') return 'audio/mpeg';
  if (b[0] === 0xff && (b[1] & 0xf0) === 0xf0) return (b[1] & 0x06) === 0 ? 'audio/aac' : 'audio/mpeg';
  if (ascii(4, 8) === 'ftyp') {
    const marca = ascii(8, 12);
    if (marca.startsWith('3gp')) return 'video/3gpp';
    if (marca === 'M4A ' || marca === 'M4B ') return 'audio/mp4';
    return 'video/mp4';
  }
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video/webm';
  if (ascii(0, 5) === '%PDF-') return 'application/pdf';
  if (ascii(0, 4) === 'PK\x03\x04') return 'application/zip';
  if (b.length >= 8 && b.readUInt32BE(0) === 0xd0cf11e0 && b.readUInt32BE(4) === 0xa1b11ae1) return 'application/x-ole-storage';
  return null;
}

/** Os documentos do Office e do LibreOffice (um zip ou o formato antigo por dentro): o tipo declarado vale se os bytes batem. */
const DOCUMENTOS_ZIP = /^application\/(vnd\.openxmlformats-officedocument\.|vnd\.oasis\.opendocument\.|zip$)/;
const DOCUMENTOS_OLE = /^application\/(msword|vnd\.ms-excel|vnd\.ms-powerpoint)$/;

/**
 * O tipo com que a TELA recebe o arquivo, pelos bytes e pelo tipo da mensagem: a foto só como imagem, o áudio só como áudio
 * (o m4a vem num contêiner mp4), o vídeo só como vídeo — senão `null` (a tela diz que o arquivo não é o que a mensagem diz).
 * O documento sempre se baixa, mas com tipo seguro: o que os bytes não confirmam vai como `application/octet-stream` (o
 * navegador só guarda, nunca abre um HTML que se disse PDF). `tipo` vazio (a Evolution, que não diz): o que os bytes dizem.
 */
export function tipoParaATela(b: Buffer, tipo: string | null, declarado: string): string | null {
  const det = tipoPelosBytes(b);
  const decl = String(declarado ?? '').toLowerCase().split(';')[0].trim();
  switch (tipo) {
    case 'imagem':
    case 'figurinha':
      return det && det.startsWith('image/') ? det : null;
    case 'audio':
      if (det && det.startsWith('audio/')) return det;
      if (det === 'video/mp4' || det === 'video/3gpp') return 'audio/mp4';
      if (det === 'video/webm') return 'audio/webm';
      return null;
    case 'video':
      return det && det.startsWith('video/') ? det : null;
    case 'documento':
      if (det === 'application/zip') return DOCUMENTOS_ZIP.test(decl) ? decl : 'application/zip';
      if (det === 'application/x-ole-storage') return DOCUMENTOS_OLE.test(decl) ? decl : 'application/octet-stream';
      if (det === 'application/pdf' || det === 'image/jpeg' || det === 'image/png') return det;
      return 'application/octet-stream';
    default:
      // Sem o tipo da mensagem (a Evolution): o que os bytes dizem, com o documento do Office pelo declarado quando bate.
      if (det === 'application/zip') return DOCUMENTOS_ZIP.test(decl) ? decl : 'application/zip';
      if (det === 'application/x-ole-storage') return DOCUMENTOS_OLE.test(decl) ? decl : 'application/octet-stream';
      return det ?? 'application/octet-stream';
  }
}

/**
 * O `code` da recusa DEFINITIVA da mídia (passa do tamanho, o tipo não confere, a mensagem não tem arquivo): tentar de novo
 * não muda nada, e a tela não oferece (`midia-msg.tsx`). A falha passageira (a Meta ou a Evolution não entregou agora) vai
 * sem ele — a tela oferece tentar de novo. O 404 (não guardou, passou do prazo) já é definitivo pelo status.
 */
export const MIDIA_NAO_ABRE = 'MIDIA_NAO_ABRE';

/** A recusa definitiva da mídia (400 com `code: MIDIA_NAO_ABRE`). O corpo passa inteiro pelo repasse da loja. */
export function midiaNaoAbre(message: string): BadRequestException {
  return new BadRequestException({ statusCode: 400, message, code: MIDIA_NAO_ABRE });
}

/** A frase do arquivo grande demais (as duas vias). */
export function passaDoTeto(teto: number, quem = 'O arquivo'): string {
  return `${quem} passa de ${Math.round(teto / (1024 * 1024))} MB e não abre aqui — veja no WhatsApp do celular da loja.`;
}

/**
 * O arquivo de um data URL em base64 (o que a Evolution devolve), com o limite conferido pelo TAMANHO DO TEXTO antes de
 * montar o arquivo (4 letras a cada 3 bytes — V127). Lança 400 com o motivo: sem conteúdo, ou maior que `teto`.
 * O texto em si já chega limitado: a Evolution é lida com `lerCorpoAte` (`tetoDoBase64`).
 */
export function lerDataUrl(dataUrl: unknown, teto: number): { buffer: Buffer; declarado: string } {
  const texto = String(dataUrl ?? '');
  const virgula = texto.indexOf(',');
  const cabeca = virgula > 0 ? texto.slice(0, virgula) : '';
  if (!cabeca.startsWith('data:') || !/;base64$/i.test(cabeca)) throw midiaNaoAbre('Mídia sem conteúdo.');
  const corpo = texto.slice(virgula + 1);
  const grande = () => midiaNaoAbre(passaDoTeto(teto));
  if (Math.floor((corpo.length * 3) / 4) > teto + 2) throw grande();
  const buffer = Buffer.from(corpo, 'base64');
  if (!buffer.length) throw midiaNaoAbre('Mídia sem conteúdo.');
  if (buffer.length > teto) throw grande();
  return { buffer, declarado: cabeca.slice(5).split(';')[0].trim().toLowerCase() };
}

/**
 * Quanto ler, no máximo, da resposta da Evolution com o arquivo em base64 (JSON): o arquivo de `teto` bytes vira
 * `4 × teto / 3` letras, mais o envelope (o tipo, o nome do arquivo, a legenda) — passou disso, o arquivo passa do teto e a
 * leitura para ANTES de juntar tudo na memória (V127).
 */
export function tetoDoBase64(teto: number): number {
  return Math.ceil((teto * 4) / 3) + 256 * 1024;
}

/** A resposta da mídia à tela (as duas vias): o arquivo em data URL, o tipo conferido pelos bytes e o tamanho. */
export type MidiaParaATela = { dataUrl: string; mime: string; bytes: number };

export function respostaDaMidia(b: Buffer, mime: string): MidiaParaATela {
  return { dataUrl: `data:${mime};base64,${b.toString('base64')}`, mime, bytes: b.length };
}
