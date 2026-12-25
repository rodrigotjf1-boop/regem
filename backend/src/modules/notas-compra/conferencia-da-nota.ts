import * as forge from 'node-forge';
import { SignedXml } from 'xml-crypto';
import { cnpjLimpo, raizDoCnpj } from '../../common/cnpj';
import { cnpjDoCertificadoPem } from '../fiscal/certificado';
import { abrirXml, textoDe } from './distribuicao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONFERÊNCIA DA NOTA INTEIRA (`nfeProc`) ANTES DE USAR (NS, fase N1 — Ajuste SINIEF 07/05, cl. 10ª §1º, pelo protótipo:
// o destinatário confere a assinatura e a autorização antes de usar a nota).
//
// O que se confere, nesta ordem, e o que cada um pega:
//   1. um `<NFe>` e um `<infNFe>` só, com o `Id` "NFe" + a chave — duas cópias são o jeito de enganar quem lê a primeira e confere
//      a outra (a "troca da parte assinada");
//   2. a assinatura do `<NFe>` (XML-DSig, a mesma régua da nossa emissão: `fiscal/assinatura.ts`) com o certificado que vem nela, e
//      a referência UMA só, apontando para o `#NFe<chave>`. Os campos da nota são lidos da PARTE ASSINADA que a biblioteca devolve
//      (`getSignedReferences`), nunca do documento cru;
//   3. o certificado é do emitente: a raiz do CNPJ dele igual à do CNPJ do emitente (a SEFAZ rejeita a nota com outra raiz — 213);
//      emitente pessoa física (produtor rural): o CPF do certificado igual ao do emitente;
//   4. a autorização (`protNFe/infProt`): a mesma chave, o código 100 (autorizado o uso) ou 150 (autorizado fora de prazo) e o
//      `digVal` igual ao `DigestValue` da assinatura — é o que amarra o protocolo da SEFAZ a ESTE conteúdo.
// A cadeia do certificado do emitente até a raiz da ICP-Brasil não é conferida aqui: o XML traz só o certificado de quem assinou.
// A origem é o Ambiente Nacional, por TLS com o servidor conferido contra a raiz da ICP-Brasil (`fiscal/sefaz/soap.ts`), e o
// `digVal` do protocolo amarra o conteúdo à autorização.

export interface ItemDaNota {
  numero: number;
  codigo: string | null;
  ean: string | null;
  descricao: string | null;
  ncm: string | null;
  cfop: string | null;
  unidade: string | null;
  quantidade: number | null;
  valorUnitario: number | null;
  valorTotal: number | null;
}

export interface NotaConferida {
  chave: string;
  modelo: string | null;
  emitenteDocumento: string;
  emitenteNome: string | null;
  emitenteIe: string | null;
  destinatarioDocumento: string;
  emitidaEm: Date | null;
  tipoNf: string | null;
  valor: number | null;
  protocolo: string;
  autorizadaEm: Date | null;
  digVal: string;
}

export type ResultadoDaConferencia = { ok: true; nota: NotaConferida } | { ok: false; motivo: string; chave: string | null };

const soDig = (s: unknown) => String(s ?? '').replace(/\D/g, '');
const AUTORIZADA = new Set(['100', '150']);

function todos(no: any, nome: string): any[] {
  const l = no?.getElementsByTagNameNS?.('*', nome);
  const r: any[] = [];
  for (let i = 0; l && i < l.length; i++) r.push(l[i]);
  return r;
}
function filhoDireto(no: any, nome: string): any {
  for (let n = no?.firstChild; n; n = n.nextSibling) if (n.nodeType === 1 && n.localName === nome) return n;
  return null;
}
const dataOuNulo = (s: string | null): Date | null => {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
};
const numeroOuNulo = (s: string | null): number | null => (s && /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null);
const documentoDe = (no: any): string => {
  const cnpj = no ? textoDe(no, 'CNPJ') : null;
  if (cnpj) return cnpjLimpo(cnpj);
  return soDig(no ? textoDe(no, 'CPF') : '');
};
const recusa = (motivo: string, chave: string | null = null): ResultadoDaConferencia => ({ ok: false, motivo, chave });

/** O certificado em PEM a partir do conteúdo do `<X509Certificate>` (base64 do DER). */
function pemDoX509(b64: string): string {
  const limpo = b64.replace(/\s+/g, '');
  return `-----BEGIN CERTIFICATE-----\n${limpo.replace(/(.{64})/g, '$1\n')}\n-----END CERTIFICATE-----\n`;
}

/** O CPF do certificado de pessoa física (o CN "NOME:CPF" da ICP-Brasil). */
function cpfDoCertificadoPem(pem: string): string {
  try {
    const cert = forge.pki.certificateFromPem(pem);
    const cn = String(cert.subject.getField('CN')?.value ?? '');
    const d = soDig(cn.split(':').pop());
    return d.length === 11 ? d : '';
  } catch {
    return '';
  }
}

/** Confere a nota inteira recebida da SEFAZ. Nunca lança: o que não confere volta com o motivo. */
export function conferirNotaCompleta(xml: string): ResultadoDaConferencia {
  const doc = abrirXml(xml);
  if (!doc) return recusa('O arquivo da nota não é um XML válido.');
  const raiz = doc.documentElement;
  if (raiz.localName !== 'nfeProc') return recusa('O arquivo não é uma nota autorizada (falta o nfeProc).');

  // 1. Um NFe e um infNFe só, e o Id com a chave.
  const nfes = todos(doc, 'NFe');
  const infs = todos(doc, 'infNFe');
  if (nfes.length !== 1 || infs.length !== 1) return recusa('O arquivo traz mais de uma nota (ou nenhuma).');
  const inf = infs[0];
  const id = String(inf.getAttribute('Id') ?? '');
  const chave = id.startsWith('NFe') ? id.slice(3) : '';
  if (!/^[0-9A-Z]{44}$/.test(chave)) return recusa('A nota não traz a chave de acesso no Id.');
  if (todos(doc, '*').filter((e: any) => e.getAttribute?.('Id') === id).length !== 1) return recusa('O Id da nota aparece mais de uma vez.', chave);

  // 2. A assinatura do NFe.
  const assinatura = filhoDireto(nfes[0], 'Signature');
  if (!assinatura) return recusa('A nota não está assinada.', chave);
  const x509 = textoDe(assinatura, 'X509Certificate');
  if (!x509) return recusa('A assinatura não traz o certificado de quem assinou.', chave);
  const pem = pemDoX509(x509);
  let partesAssinadas: string[] = [];
  let digestValue = '';
  try {
    const v = new SignedXml({ publicCert: pem });
    v.loadSignature(assinatura);
    if (!v.checkSignature(xml)) return recusa('A assinatura da nota não confere.', chave);
    const refs = v.getReferences();
    if (refs.length !== 1 || refs[0].uri !== `#${id}`) return recusa('A assinatura não cobre a nota inteira.', chave);
    digestValue = String(textoDe(assinatura, 'DigestValue') ?? '');
    partesAssinadas = v.getSignedReferences();
  } catch {
    return recusa('A assinatura da nota não confere.', chave);
  }
  if (partesAssinadas.length !== 1) return recusa('A assinatura não cobre a nota inteira.', chave);
  const assinado = abrirXml(partesAssinadas[0]);
  const infAssinado = assinado?.documentElement;
  if (!infAssinado || infAssinado.localName !== 'infNFe' || infAssinado.getAttribute('Id') !== id)
    return recusa('A parte assinada não é a nota.', chave);

  // 3. O certificado é do emitente (lido da parte assinada).
  const emit = todos(infAssinado, 'emit')[0];
  const dest = todos(infAssinado, 'dest')[0];
  const ide = todos(infAssinado, 'ide')[0];
  const emitenteDocumento = documentoDe(emit);
  if (!emitenteDocumento) return recusa('A nota não traz o documento do emitente.', chave);
  if (emitenteDocumento.length === 14) {
    const doCert = cnpjDoCertificadoPem(pem);
    if (!doCert || raizDoCnpj(doCert) !== raizDoCnpj(emitenteDocumento))
      return recusa('O certificado que assinou não é do emitente da nota.', chave);
  } else if (cpfDoCertificadoPem(pem) !== emitenteDocumento) {
    return recusa('O certificado que assinou não é do emitente da nota.', chave);
  }

  // 4. A autorização.
  const prot = todos(doc, 'protNFe')[0];
  const infProt = prot ? todos(prot, 'infProt')[0] : null;
  if (!infProt) return recusa('A nota não traz a autorização da SEFAZ.', chave);
  if (cnpjLimpo(textoDe(infProt, 'chNFe')) !== chave) return recusa('A autorização é de outra nota.', chave);
  const cStat = String(textoDe(infProt, 'cStat') ?? '');
  if (!AUTORIZADA.has(cStat)) return recusa(`A SEFAZ não autorizou esta nota (código ${cStat || 'sem código'}).`, chave);
  const digVal = String(textoDe(infProt, 'digVal') ?? '');
  if (!digVal || digVal !== digestValue) return recusa('A autorização não é deste conteúdo da nota.', chave);
  const protocolo = soDig(textoDe(infProt, 'nProt'));
  if (!protocolo) return recusa('A autorização não traz o protocolo.', chave);

  const total = todos(infAssinado, 'ICMSTot')[0];
  return {
    ok: true,
    nota: {
      chave,
      modelo: ide ? textoDe(ide, 'mod') : null,
      emitenteDocumento,
      emitenteNome: emit ? textoDe(emit, 'xNome') : null,
      emitenteIe: emit ? textoDe(emit, 'IE') : null,
      destinatarioDocumento: documentoDe(dest),
      emitidaEm: dataOuNulo(ide ? textoDe(ide, 'dhEmi') : null),
      tipoNf: ide ? textoDe(ide, 'tpNF') : null,
      valor: numeroOuNulo(total ? textoDe(total, 'vNF') : null),
      protocolo,
      autorizadaEm: dataOuNulo(textoDe(infProt, 'dhRecbto')),
      digVal,
    },
  };
}

/**
 * O que o fornecedor escreveu na nota (as informações complementares, `infAdic/infCpl`), da nota inteira JÁ conferida (um `<infNFe>`
 * só). É DADO, nunca instrução (protótipo, NS-9): a tela mostra como só leitura e nada daqui vira ação no Regem nem no Mister. Uma
 * linha só, sem os caracteres de controle, até 500 letras.
 */
export function recadoDaNota(xml: string): string | null {
  const doc = abrirXml(xml);
  const inf = doc ? todos(doc, 'infNFe') : [];
  if (inf.length !== 1) return null;
  const adic = todos(inf[0], 'infAdic')[0];
  const t = adic ? textoDe(adic, 'infCpl') : null;
  const limpo = String(t ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return limpo ? limpo.slice(0, 500) : null;
}

/**
 * Os itens da nota inteira (já conferida na chegada). Até 990, o máximo do leiaute. Só os `det` de dentro do `infNFe` — a
 * parte que a assinatura cobre; um `det` posto fora dele (no protocolo, por exemplo) não é item da nota. Lê o XML inteiro: roda
 * UMA vez por nota, quando ela chega (`nota_compra.itens`, mig 612) — nunca a cada leitura da lista (`itensGuardados`).
 */
export function itensDaNota(xml: string): ItemDaNota[] {
  const doc = abrirXml(xml);
  const inf = doc ? todos(doc, 'infNFe') : [];
  if (inf.length !== 1) return [];
  return todos(inf[0], 'det')
    .slice(0, 990)
    .map((det: any, i: number) => {
      const prod = todos(det, 'prod')[0];
      const t = (n: string) => (prod ? textoDe(prod, n) : null);
      return {
        numero: Number(det.getAttribute('nItem')) || i + 1,
        codigo: t('cProd'),
        ean: t('cEAN'),
        descricao: t('xProd'),
        ncm: t('NCM'),
        cfop: t('CFOP'),
        unidade: t('uCom'),
        quantidade: numeroOuNulo(t('qCom')),
        valorUnitario: numeroOuNulo(t('vUnCom')),
        valorTotal: numeroOuNulo(t('vProd')),
      };
    });
}

const textoGuardado = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const numeroGuardado = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Os itens como a nota os guardou (`nota_compra.itens`, o jsonb gravado por `itensDaNota` na mesma instrução que grava a nota
 * inteira e conferida). `null` = ainda não guardados (a nota só com o resumo, ou a guardada antes da coluna): quem lê decide se
 * lê o XML UMA vez e grava (`itensDasNotas`, `leitura-do-casamento.ts`). Cada campo volta do tipo certo; o que não é, fica nulo.
 */
export function itensGuardados(v: unknown): ItemDaNota[] | null {
  let lista = v;
  if (typeof lista === 'string')
    try {
      lista = JSON.parse(lista);
    } catch {
      return null;
    }
  if (!Array.isArray(lista)) return null;
  return lista
    .filter((o) => o != null && typeof o === 'object' && !Array.isArray(o))
    .slice(0, 990)
    .map((o: any, i: number) => ({
      // A mesma regra de `itensDaNota` (`Number(nItem) || i + 1`): o guardado volta igual ao lido.
      numero: numeroGuardado(o.numero) || i + 1,
      codigo: textoGuardado(o.codigo),
      ean: textoGuardado(o.ean),
      descricao: textoGuardado(o.descricao),
      ncm: textoGuardado(o.ncm),
      cfop: textoGuardado(o.cfop),
      unidade: textoGuardado(o.unidade),
      quantidade: numeroGuardado(o.quantidade),
      valorUnitario: numeroGuardado(o.valorUnitario),
      valorTotal: numeroGuardado(o.valorTotal),
    }));
}
