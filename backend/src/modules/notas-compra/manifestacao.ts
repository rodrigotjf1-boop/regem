import { cnpjLimpo } from '../../common/cnpj';
import { montarProcEvento } from '../fiscal/sefaz/evento-cancelamento';
import { abrirXml, NS_NFE, textoDe } from './distribuicao';
import {
  chaveSoDeDigitos,
  DESC_DO_EVENTO,
  EVENTO,
  justificativaValida,
  ORGAO_DO_AMBIENTE_NACIONAL,
  situacaoDoEvento,
  type SituacaoDoEvento,
  type TipoDeResposta,
} from './notas-compra.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A RESPOSTA À SEFAZ (Manifestação do Destinatário, NT 2020.001 v1.50): o `envEvento` de um evento só, para o Ambiente Nacional
// (`cOrgao` 91), assinado no `<infEvento>` com o certificado da empresa (`fiscal/assinatura.ts` → `assinarEvento`, a mesma
// assinatura do cancelamento do cupom). O `Id` é "ID" + tpEvento (6) + chave (44) + nSeqEvento (2): 54 posições.
//
// A sequência é 1: a primeira resposta de cada tipo. A NT permite uma segunda do mesmo tipo (a correção em 30 dias, Ajuste SINIEF
// 43/23) — fora desta fase: a nota respondida não recebe outra resposta pelo Regem ainda.
//
// Fail-closed: a chave com letras e o CNPJ com letras não saem no evento — o leiaute do Id e do CNPJ do evento com letras (NT
// 2026.004) ainda não foi conferido [confirmar]. A nota fica guardada e legível; a resposta espera.

export function montarEventoDeManifestacao(p: {
  ambiente: string;
  cnpj: string; // o CNPJ da loja (destinatária)
  chave: string;
  tipo: TipoDeResposta;
  justificativa?: string | null;
  dhEvento: string; // com o fuso (`fiscal/fuso-fiscal.ts` → `dhEmiSefaz`)
  idLote: string;
}): string {
  if (!chaveSoDeDigitos(p.chave)) throw new Error('A resposta com a chave de letras ainda não sai pelo Regem.');
  const cnpj = cnpjLimpo(p.cnpj);
  if (!/^\d{14}$/.test(cnpj)) throw new Error('A resposta com o CNPJ de letras ainda não sai pelo Regem.');
  const tp = EVENTO[p.tipo];
  const just = p.tipo === 'nao_realizada' ? String(p.justificativa ?? '').trim() : '';
  if (p.tipo === 'nao_realizada' && !justificativaValida(just)) throw new Error('A justificativa precisa ter de 15 a 255 letras.');
  if (!/^\d{1,15}$/.test(p.idLote)) throw new Error('Lote inválido.');
  const amb = String(p.ambiente) === '2' ? '2' : '1';
  const esc = (s: string) => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c] as string);
  return (
    `<envEvento versao="1.00" xmlns="${NS_NFE}"><idLote>${p.idLote}</idLote><evento versao="1.00">` +
    `<infEvento Id="ID${tp}${p.chave}01"><cOrgao>${ORGAO_DO_AMBIENTE_NACIONAL}</cOrgao><tpAmb>${amb}</tpAmb>` +
    `<CNPJ>${cnpj}</CNPJ><chNFe>${p.chave}</chNFe><dhEvento>${p.dhEvento}</dhEvento><tpEvento>${tp}</tpEvento>` +
    `<nSeqEvento>1</nSeqEvento><verEvento>1.00</verEvento><detEvento versao="1.00"><descEvento>${DESC_DO_EVENTO[tp]}</descEvento>` +
    (just ? `<xJust>${esc(just)}</xJust>` : '') +
    `</detEvento></infEvento></evento></envEvento>`
  );
}

export interface RetornoDaManifestacao {
  situacao: SituacaoDoEvento;
  cStat: string;
  motivo: string;
  protocolo: string | null;
  registradaEm: Date | null;
  /** O comprovante (evento assinado + retorno), quando registrada. */
  procEvento: string | null;
}

function elementoXml(xml: string, nome: string): string | null {
  const m = new RegExp(`<(?:\\w+:)?${nome}\\b[\\s\\S]*?</(?:\\w+:)?${nome}>`).exec(xml);
  return m ? m[0] : null;
}

/** Lê o `retEnvEvento` (os dois níveis: o do lote — 128 — e o do evento). */
export function lerRetornoDaManifestacao(retorno: string, eventoAssinado: string): RetornoDaManifestacao {
  const doc = abrirXml(retorno);
  if (!doc) return { situacao: 'rejeitada', cStat: '', motivo: 'Resposta da SEFAZ ilegível.', protocolo: null, registradaEm: null, procEvento: null };
  const ret = doc.getElementsByTagNameNS('*', 'retEvento')[0];
  if (!ret)
    return {
      situacao: 'rejeitada',
      cStat: textoDe(doc, 'cStat') ?? '',
      motivo: textoDe(doc, 'xMotivo') ?? 'Lote de evento recusado.',
      protocolo: null,
      registradaEm: null,
      procEvento: null,
    };
  const cStat = textoDe(ret, 'cStat') ?? '';
  // V20: o retorno é DESTE evento (a chave e o tipo que saíram). Outro evento no retorno = não se sabe do nosso: fica "rejeitada"
  // (a nota volta a pedir resposta; se o nosso tiver chegado, a repetição volta 573 e vale como registrada).
  const enviado = abrirXml(eventoAssinado);
  const chaveEnviada = enviado ? textoDe(enviado, 'chNFe') : null;
  const tipoEnviado = enviado ? textoDe(enviado, 'tpEvento') : null;
  const chaveDoRetorno = textoDe(ret, 'chNFe');
  const tipoDoRetorno = textoDe(ret, 'tpEvento');
  if ((chaveDoRetorno && chaveDoRetorno !== chaveEnviada) || (tipoDoRetorno && tipoDoRetorno !== tipoEnviado))
    return { situacao: 'rejeitada', cStat, motivo: 'A resposta da SEFAZ não é deste evento.', protocolo: null, registradaEm: null, procEvento: null };
  const situacao = situacaoDoEvento(cStat);
  const quando = textoDe(ret, 'dhRegEvento');
  const d = quando ? new Date(quando) : null;
  const retXml = elementoXml(retorno, 'retEvento');
  return {
    situacao,
    cStat,
    motivo: textoDe(ret, 'xMotivo') ?? '',
    protocolo: textoDe(ret, 'nProt'),
    registradaEm: d && !Number.isNaN(d.getTime()) ? d : null,
    procEvento: situacao === 'registrada' && retXml ? montarProcEvento(eventoAssinado, retXml) : null,
  };
}
