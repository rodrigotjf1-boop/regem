// Ajudante dos testes das notas de compra (o nome termina em `spec.ts` — fora do build — sem ser `.spec.ts`: o jest não o roda
// sozinho). Tudo nasce na hora e some com o processo: o certificado (RSA de teste, autoassinado por uma "AC DE TESTE"), a nota
// assinada, o `docZip` e as respostas da SEFAZ montadas pelos leiautes das NT. Nenhum certificado real e nenhuma SEFAZ real.
//
// CNPJs de exemplo (dígitos válidos, de documentação pública — nenhum é de loja ou de fornecedor do Regem):
//   • a loja (destinatária): 12.345.678/0001-95;
//   • o fornecedor (emitente): 11.222.333/0001-81.
import { generateKeyPairSync } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import * as forge from 'node-forge';
import { assinarNfe } from '../fiscal/assinatura';
import type { CertificadoA1 } from '../fiscal/certificado';

export const CNPJ_DA_LOJA = '12345678000195';
export const CNPJ_DO_FORNECEDOR = '11222333000181';
/** O fornecedor do cadastro no teste do casamento (fase N2) e um emitente que ninguém da empresa conhece. */
export const CNPJ_DO_ATACADO = '11444777000161';
export const CNPJ_SEM_CADASTRO = '98765432000198';
export const NS = 'http://www.portalfiscal.inf.br/nfe';

const AC = (() => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 1024 });
  return {
    priv: privateKey.export({ type: 'pkcs1', format: 'pem' }).toString(),
    pub: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
})();

/** Um certificado A1 de teste, com o CNPJ no CN ("RAZÃO:CNPJ", como a ICP-Brasil). */
export function certificadoDeTeste(cnpj: string, o: { venceEmDias?: number; razao?: string } = {}): CertificadoA1 {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 1024 });
  const c = forge.pki.createCertificate();
  c.publicKey = forge.pki.publicKeyFromPem(publicKey.export({ type: 'spki', format: 'pem' }).toString());
  c.serialNumber = String(10_000_000 + Math.floor(Math.random() * 1e7));
  const validoDe = new Date(Date.now() - 86_400_000);
  const validoAte = new Date(Date.now() + (o.venceEmDias ?? 365) * 86_400_000);
  c.validity.notBefore = validoDe;
  c.validity.notAfter = validoAte;
  c.setSubject([{ name: 'commonName', value: `${o.razao ?? 'EMPRESA DE TESTE LTDA'}:${cnpj}` }]);
  c.setIssuer([{ name: 'commonName', value: 'AC DE TESTE' }]);
  c.sign(forge.pki.privateKeyFromPem(AC.priv), forge.md.sha256.create());
  return {
    titular: o.razao ?? 'EMPRESA DE TESTE LTDA',
    cnpj,
    serial: c.serialNumber,
    validoDe,
    validoAte,
    chavePrivadaPem: privateKey.export({ type: 'pkcs1', format: 'pem' }).toString(),
    certificadoPem: forge.pki.certificateToPem(c),
  };
}

/** Uma chave de acesso de 44 dígitos (cUF 35, AAMM, CNPJ do emitente, modelo, série, número, tpEmis, cNF, DV). */
export function chaveDeTeste(numero: number, o: { emitente?: string; modelo?: string } = {}): string {
  const base = `352612${o.emitente ?? CNPJ_DO_FORNECEDOR}${o.modelo ?? '55'}001${String(numero).padStart(9, '0')}1${String(10_000_000 + numero).slice(-8)}`;
  let soma = 0;
  let peso = 2;
  for (let i = base.length - 1; i >= 0; i--) {
    soma += Number(base[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  return base + String(resto < 2 ? 0 : 11 - resto);
}

export interface ItemDeTeste {
  codigo: string;
  descricao: string;
  quantidade: number;
  valorUnitario: number;
  /** A unidade impressa (`uCom`); sem ela, "UN". */
  unidade?: string;
}

/** A NF-e assinada pelo emitente e autorizada (`nfeProc` com o `protNFe` e o `digVal` = DigestValue). */
export function notaAutorizada(p: {
  chave: string;
  certDoEmitente: CertificadoA1;
  emitente?: string;
  destinatario?: string;
  valor?: number;
  emitidaEm?: string;
  itens?: ItemDeTeste[];
  cStat?: string;
  digVal?: string;
  /** O que o fornecedor escreveu na nota (`infAdic/infCpl`). */
  recado?: string;
}): string {
  const itens = p.itens ?? [{ codigo: 'P1', descricao: 'Pao de hamburguer', quantidade: 24, valorUnitario: 1.5 }];
  const det = itens
    .map(
      (it, i) =>
        `<det nItem="${i + 1}"><prod><cProd>${it.codigo}</cProd><cEAN>SEM GTIN</cEAN><xProd>${it.descricao}</xProd><NCM>19059090</NCM>` +
        `<CFOP>5102</CFOP><uCom>${it.unidade ?? 'UN'}</uCom><qCom>${it.quantidade.toFixed(4)}</qCom><vUnCom>${it.valorUnitario.toFixed(10)}</vUnCom>` +
        `<vProd>${(it.quantidade * it.valorUnitario).toFixed(2)}</vProd></prod></det>`,
    )
    .join('');
  const valor = p.valor ?? itens.reduce((s, it) => s + it.quantidade * it.valorUnitario, 0);
  const nfe =
    `<NFe xmlns="${NS}"><infNFe versao="4.00" Id="NFe${p.chave}"><ide><cUF>35</cUF><mod>55</mod><serie>1</serie>` +
    `<dhEmi>${p.emitidaEm ?? '2026-12-20T10:00:00-03:00'}</dhEmi><tpNF>1</tpNF></ide>` +
    `<emit><CNPJ>${p.emitente ?? CNPJ_DO_FORNECEDOR}</CNPJ><xNome>FORNECEDOR DE TESTE LTDA</xNome><IE>111111111111</IE></emit>` +
    `<dest><CNPJ>${p.destinatario ?? CNPJ_DA_LOJA}</CNPJ><xNome>LOJA DE TESTE</xNome></dest>${det}` +
    `<total><ICMSTot><vNF>${valor.toFixed(2)}</vNF></ICMSTot></total>` +
    (p.recado ? `<infAdic><infCpl>${p.recado}</infCpl></infAdic>` : '') +
    `</infNFe></NFe>`;
  const assinada = assinarNfe(nfe, p.certDoEmitente);
  const digest = /<DigestValue>([^<]+)<\/DigestValue>/.exec(assinada)?.[1] ?? '';
  return (
    `<nfeProc versao="4.00" xmlns="${NS}">${assinada}<protNFe versao="4.00"><infProt><tpAmb>1</tpAmb><verAplic>AN_TESTE</verAplic>` +
    `<chNFe>${p.chave}</chNFe><dhRecbto>2026-12-20T10:00:05-03:00</dhRecbto><nProt>135260000000001</nProt>` +
    `<digVal>${p.digVal ?? digest}</digVal><cStat>${p.cStat ?? '100'}</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe></nfeProc>`
  );
}

/** O resumo da nota (`resNFe`, leiaute da NT 2014.002). */
export function resumoDaNota(p: { chave: string; valor?: number; emitidaEm?: string; autorizadaEm?: string; situacao?: string; emitente?: string }): string {
  return (
    `<resNFe versao="1.01" xmlns="${NS}"><chNFe>${p.chave}</chNFe><CNPJ>${p.emitente ?? CNPJ_DO_FORNECEDOR}</CNPJ>` +
    `<xNome>FORNECEDOR DE TESTE LTDA</xNome><IE>111111111111</IE><dhEmi>${p.emitidaEm ?? '2026-12-20T10:00:00-03:00'}</dhEmi>` +
    `<tpNF>1</tpNF><vNF>${(p.valor ?? 36).toFixed(2)}</vNF><digVal>AAAA</digVal><dhRecbto>${p.autorizadaEm ?? '2026-12-20T10:00:05-03:00'}</dhRecbto>` +
    `<nProt>135260000000001</nProt><cSitNFe>${p.situacao ?? '1'}</cSitNFe></resNFe>`
  );
}

/** O resumo de um evento (`resEvento`): o cancelamento do emitente ou uma manifestação feita fora do Regem. */
export function resumoDoEvento(p: { chave: string; tpEvento: string; autor?: string; quando?: string; seq?: number }): string {
  return (
    `<resEvento versao="1.01" xmlns="${NS}"><cOrgao>91</cOrgao><CNPJ>${p.autor ?? CNPJ_DO_FORNECEDOR}</CNPJ><chNFe>${p.chave}</chNFe>` +
    `<dhEvento>${p.quando ?? '2026-12-21T09:00:00-03:00'}</dhEvento><tpEvento>${p.tpEvento}</tpEvento><nSeqEvento>${p.seq ?? 1}</nSeqEvento>` +
    `<xEvento>Evento de teste</xEvento><dhRecbto>${p.quando ?? '2026-12-21T09:00:00-03:00'}</dhRecbto><nProt>135260000000009</nProt></resEvento>`
  );
}

/** Um `docZip` (gzip + base64). */
export const docZip = (xml: string): string => gzipSync(Buffer.from(xml, 'utf8')).toString('base64');

/** O `retDistDFeInt` com os documentos. */
export function retornoDaDistribuicao(p: {
  cStat: string;
  xMotivo?: string;
  ultNSU?: string;
  maxNSU?: string;
  docs?: { nsu: string; schema: string; xml?: string; bruto?: string }[];
}): string {
  const lote = p.docs?.length
    ? `<loteDistDFeInt>${p.docs.map((d) => `<docZip NSU="${d.nsu}" schema="${d.schema}">${d.bruto ?? docZip(d.xml ?? '')}</docZip>`).join('')}</loteDistDFeInt>`
    : '';
  return (
    `<retDistDFeInt versao="1.01" xmlns="${NS}"><tpAmb>1</tpAmb><verAplic>AN_TESTE</verAplic><cStat>${p.cStat}</cStat>` +
    `<xMotivo>${p.xMotivo ?? 'Teste'}</xMotivo><dhResp>2026-12-23T10:00:00-03:00</dhResp>` +
    `${p.ultNSU ? `<ultNSU>${p.ultNSU}</ultNSU>` : ''}${p.maxNSU ? `<maxNSU>${p.maxNSU}</maxNSU>` : ''}${lote}</retDistDFeInt>`
  );
}

/** O `retEnvEvento` de um evento só (o lote 128 e o evento com o código pedido). */
export function retornoDoEvento(p: { cStat: string; chave: string; tpEvento: string; nProt?: string; xMotivo?: string }): string {
  return (
    `<retEnvEvento versao="1.00" xmlns="${NS}"><idLote>1</idLote><tpAmb>1</tpAmb><verAplic>AN_TESTE</verAplic><cOrgao>91</cOrgao>` +
    `<cStat>128</cStat><xMotivo>Lote de evento processado</xMotivo><retEvento versao="1.00"><infEvento><tpAmb>1</tpAmb>` +
    `<verAplic>AN_TESTE</verAplic><cOrgao>91</cOrgao><cStat>${p.cStat}</cStat><xMotivo>${p.xMotivo ?? 'Evento registrado e vinculado a NF-e'}</xMotivo>` +
    `<chNFe>${p.chave}</chNFe><tpEvento>${p.tpEvento}</tpEvento><nSeqEvento>1</nSeqEvento><dhRegEvento>2026-12-23T10:00:01-03:00</dhRegEvento>` +
    `${p.cStat === '135' || p.cStat === '573' ? `<nProt>${p.nProt ?? '891260000000001'}</nProt>` : ''}</infEvento></retEvento></retEnvEvento>`
  );
}
