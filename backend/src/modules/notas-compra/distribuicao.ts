import { gunzipSync } from 'node:zlib';
import { DOMParser } from '@xmldom/xmldom';
import { cnpjLimpo } from '../../common/cnpj';
import { NSU_ZERO, nsuValido } from './notas-compra.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A DISTRIBUIÇÃO DAS NOTAS (NFeDistribuicaoDFe, NT 2014.002 v1.40): o pedido `distDFeInt` e a leitura do `retDistDFeInt`.
//
// O pedido tem três formas — a fila pelo último NSU (`distNSU/ultNSU`), um NSU só (`consNSU`) e a nota pela chave
// (`consChNFe/chNFe`); o Regem usa a primeira e a última. O retorno traz até 50 documentos, cada um num `<docZip NSU="…"
// schema="…">` em gzip e base64: o resumo da nota (`resNFe`), a nota inteira (`procNFe`), o resumo de um evento (`resEvento`)
// e o evento inteiro (`procEventoNFe`). O documento que não abre conta como ilegível e não derruba a página.

export const NS_NFE = 'http://www.portalfiscal.inf.br/nfe';
/** A versão do leiaute do pedido (NT 2014.002 v1.40: `distDFeInt versao="1.01"`). */
export const VERSAO_DA_DISTRIBUICAO = '1.01';
/** O documento aberto nunca passa disto (uma NF-e grande tem algumas centenas de KB): defesa contra o gzip que explode. */
export const LIMITE_DO_DOCUMENTO_BYTES = 4 * 1024 * 1024;

const soDig = (s: unknown) => String(s ?? '').replace(/\D/g, '');

function cabecalho(p: { ambiente: string; cnpj: string; codigoUf?: string | number | null }): string {
  const amb = String(p.ambiente) === '2' ? '2' : '1';
  const cnpj = cnpjLimpo(p.cnpj);
  if (!/^[0-9A-Z]{12}\d{2}$/.test(cnpj)) throw new Error('CNPJ inválido para buscar as notas.');
  const uf = soDig(p.codigoUf);
  // `cUFAutor` é opcional (0-1) no leiaute: vai só quando a UF da loja é conhecida.
  return `<tpAmb>${amb}</tpAmb>${uf.length === 2 ? `<cUFAutor>${uf}</cUFAutor>` : ''}<CNPJ>${cnpj}</CNPJ>`;
}

/** O pedido da fila: os documentos depois do último NSU que a loja já leu. */
export function montarPedidoPeloNsu(p: { ambiente: string; cnpj: string; codigoUf?: string | number | null; ultNsu: string }): string {
  const ult = p.ultNsu || NSU_ZERO;
  if (!nsuValido(ult)) throw new Error('NSU inválido (precisa de 15 dígitos).');
  return (
    `<distDFeInt versao="${VERSAO_DA_DISTRIBUICAO}" xmlns="${NS_NFE}">${cabecalho(p)}` +
    `<distNSU><ultNSU>${ult}</ultNSU></distNSU></distDFeInt>`
  );
}

/** O pedido de uma nota pela chave de acesso. */
export function montarPedidoPelaChave(p: { ambiente: string; cnpj: string; codigoUf?: string | number | null; chave: string }): string {
  if (!/^[0-9A-Z]{44}$/.test(p.chave)) throw new Error('Chave de acesso inválida (precisa de 44 posições).');
  return (
    `<distDFeInt versao="${VERSAO_DA_DISTRIBUICAO}" xmlns="${NS_NFE}">${cabecalho(p)}` +
    `<consChNFe><chNFe>${p.chave}</chNFe></consChNFe></distDFeInt>`
  );
}

export interface DocumentoDistribuido {
  nsu: string;
  schema: string;
  xml: string;
}

export interface RetornoDaDistribuicao {
  cStat: string;
  xMotivo: string;
  ultNSU: string | null;
  maxNSU: string | null;
  documentos: DocumentoDistribuido[];
  /** Os `docZip` que não abriram (base64 ou gzip quebrados, grandes demais, NSU fora da forma). */
  ilegiveis: number;
}

function primeiro(no: any, nome: string): any {
  const l = no?.getElementsByTagNameNS?.('*', nome);
  return l && l.length ? l[0] : null;
}

/** O texto do primeiro elemento com o nome (por nome local, com qualquer prefixo). */
export function textoDe(no: any, nome: string): string | null {
  const el = primeiro(no, nome);
  return el ? String(el.textContent ?? '').trim() : null;
}

/** Abre um XML: nunca lança — devolve `null` quando não é um XML bem formado. */
export function abrirXml(xml: string): any | null {
  let erro = false;
  try {
    const doc = new DOMParser({
      onError: (nivel: string) => {
        if (nivel !== 'warning') erro = true;
      },
    } as any).parseFromString(xml, 'text/xml');
    return erro || !doc?.documentElement ? null : doc;
  } catch {
    return null;
  }
}

/** Abre um `docZip` (base64 + gzip), com o limite de tamanho. `null` quando não abre. */
export function abrirDocZip(base64: string): string | null {
  const limpo = String(base64 ?? '').replace(/\s+/g, '');
  if (!limpo || !/^[A-Za-z0-9+/]+={0,2}$/.test(limpo)) return null;
  try {
    return gunzipSync(Buffer.from(limpo, 'base64'), { maxOutputLength: LIMITE_DO_DOCUMENTO_BYTES }).toString('utf8');
  } catch {
    return null;
  }
}

/** Lê o `retDistDFeInt`. Lança só quando nem o código da SEFAZ se lê (a resposta inteira é ilegível). */
export function lerRetornoDaDistribuicao(xml: string): RetornoDaDistribuicao {
  const doc = abrirXml(xml);
  const raiz = doc && (doc.documentElement?.localName === 'retDistDFeInt' ? doc.documentElement : primeiro(doc, 'retDistDFeInt'));
  const cStat = raiz ? textoDe(raiz, 'cStat') : null;
  if (!raiz || !cStat) throw new Error('Resposta da distribuição sem o código da SEFAZ.');
  const documentos: DocumentoDistribuido[] = [];
  let ilegiveis = 0;
  const zips = raiz.getElementsByTagNameNS('*', 'docZip');
  for (let i = 0; i < zips.length; i++) {
    const z = zips[i];
    const nsu = String(z.getAttribute('NSU') ?? '');
    const schema = String(z.getAttribute('schema') ?? '');
    const aberto = abrirDocZip(String(z.textContent ?? ''));
    if (!aberto || !nsuValido(nsu)) {
      ilegiveis++;
      continue;
    }
    documentos.push({ nsu, schema, xml: aberto });
  }
  const ult = textoDe(raiz, 'ultNSU');
  const max = textoDe(raiz, 'maxNSU');
  return {
    cStat,
    xMotivo: textoDe(raiz, 'xMotivo') ?? '',
    ultNSU: nsuValido(ult) ? ult : null,
    maxNSU: nsuValido(max) ? max : null,
    documentos,
    ilegiveis,
  };
}

// ── Os documentos ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ResumoDaNota {
  tipo: 'resumo';
  chave: string;
  emitenteDocumento: string; // CNPJ (limpo) ou CPF (11 dígitos)
  emitenteNome: string | null;
  emitenteIe: string | null;
  emitidaEm: Date | null;
  tipoNf: string | null; // 0 entrada, 1 saída
  valor: number | null;
  digVal: string | null;
  autorizadaEm: Date | null;
  protocolo: string | null;
  situacaoSefaz: string | null; // 1 autorizada, 2 denegada, 3 cancelada
}

export interface EventoDaNota {
  tipo: 'evento';
  chave: string;
  tipoEvento: string;
  seq: number;
  autorDocumento: string;
  orgao: string | null;
  quando: Date | null;
  descricao: string | null;
  protocolo: string | null;
  /** O código do retorno do evento, quando o evento chegou inteiro (`procEventoNFe`). */
  cStat: string | null;
}

export type DocumentoLido =
  | ResumoDaNota
  | EventoDaNota
  | { tipo: 'completa'; xml: string }
  | { tipo: 'desconhecido'; schema: string };

const dataOuNulo = (s: string | null): Date | null => {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
};
const numeroOuNulo = (s: string | null): number | null => {
  if (s == null || s === '' || !/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
};
const documentoDe = (no: any): string => {
  const cnpj = textoDe(no, 'CNPJ');
  if (cnpj) return cnpjLimpo(cnpj);
  return soDig(textoDe(no, 'CPF'));
};

/** Lê um documento da distribuição pelo elemento raiz (o `schema` só confirma). */
export function lerDocumento(d: DocumentoDistribuido): DocumentoLido {
  const doc = abrirXml(d.xml);
  const raiz = doc?.documentElement;
  const nome = String(raiz?.localName ?? '');
  if (!raiz) return { tipo: 'desconhecido', schema: d.schema };
  if (nome === 'nfeProc') return { tipo: 'completa', xml: d.xml };
  if (nome === 'resNFe') {
    const chave = cnpjLimpo(textoDe(raiz, 'chNFe'));
    if (!/^[0-9A-Z]{44}$/.test(chave)) return { tipo: 'desconhecido', schema: d.schema };
    return {
      tipo: 'resumo',
      chave,
      emitenteDocumento: documentoDe(raiz),
      emitenteNome: textoDe(raiz, 'xNome'),
      emitenteIe: textoDe(raiz, 'IE'),
      emitidaEm: dataOuNulo(textoDe(raiz, 'dhEmi')),
      tipoNf: textoDe(raiz, 'tpNF'),
      valor: numeroOuNulo(textoDe(raiz, 'vNF')),
      digVal: textoDe(raiz, 'digVal'),
      autorizadaEm: dataOuNulo(textoDe(raiz, 'dhRecbto')),
      protocolo: textoDe(raiz, 'nProt'),
      situacaoSefaz: textoDe(raiz, 'cSitNFe'),
    };
  }
  if (nome === 'resEvento' || nome === 'procEventoNFe') {
    // No evento inteiro, os campos do pedido estão no `evento/infEvento` e os do registro no `retEvento/infEvento`.
    const pedido = nome === 'procEventoNFe' ? primeiro(primeiro(raiz, 'evento'), 'infEvento') ?? raiz : raiz;
    const registro = nome === 'procEventoNFe' ? primeiro(primeiro(raiz, 'retEvento'), 'infEvento') : raiz;
    const chave = cnpjLimpo(textoDe(pedido, 'chNFe'));
    const tipoEvento = soDig(textoDe(pedido, 'tpEvento'));
    if (!/^[0-9A-Z]{44}$/.test(chave) || tipoEvento.length !== 6) return { tipo: 'desconhecido', schema: d.schema };
    return {
      tipo: 'evento',
      chave,
      tipoEvento,
      seq: Number(soDig(textoDe(pedido, 'nSeqEvento')) || '1'),
      autorDocumento: documentoDe(pedido),
      orgao: textoDe(pedido, 'cOrgao'),
      quando: dataOuNulo(textoDe(pedido, 'dhEvento')),
      descricao: textoDe(registro, 'xEvento') ?? textoDe(pedido, 'descEvento'),
      protocolo: textoDe(registro, 'nProt'),
      cStat: nome === 'procEventoNFe' ? textoDe(registro, 'cStat') : null,
    };
  }
  return { tipo: 'desconhecido', schema: d.schema };
}
