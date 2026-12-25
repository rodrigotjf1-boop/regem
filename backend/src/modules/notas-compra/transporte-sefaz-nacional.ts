import { Injectable } from '@nestjs/common';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { CertificadoCliente, extrairResultado, postarNaSefaz, SefazRecusouChamada } from '../fiscal/sefaz/soap';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O TRANSPORTE ATÉ O AMBIENTE NACIONAL DA NF-e — a distribuição das notas (NFeDistribuicaoDFe 1.00) e a recepção do evento
// (NFeRecepcaoEvento4). É o mesmo caminho da emissão do cupom (`fiscal/sefaz/soap.ts`: o certificado da empresa no TLS, o
// servidor conferido contra a raiz da ICP-Brasil, a causa certa de cada falha).
//
// Os testes NUNCA usam este transporte: o serviço recebe o transporte pelo símbolo `TRANSPORTE_DA_SEFAZ_NACIONAL`, e a spec
// põe no lugar um falso com as respostas da NT. Nenhuma SEFAZ de verdade e nenhum certificado real nos testes.
//
// Endereços — portal da SEFAZ-SP, "URL WEBSERVICES", seção Ambiente Nacional (lido em 22/12/2026; o portal nacional
// nfe.fazenda.gov.br/portal/webServices.aspx não abriu, "too many redirects"). Os mesmos caminhos e métodos no mapa da
// biblioteca sped-nfe (storage/wsnfe_4.00_mod55.xml), que dá o host `hom1.` na homologação [confirmar na homologação].
// O método e o namespace (WSDL) de cada serviço: o mapa da sped-nfe (operation NFeDistribuicaoDFe / método nfeDistDFeInteresse;
// operation NFeRecepcaoEvento4 / método nfeRecepcaoEvento) e a NT 2014.002 (o `nfeDistDFeInteresse` com o `nfeDadosMsg`).
//
// SOAP 1.2, como a emissão. [confirmar] Os exemplos da NT 2014.002 mostram o envelope SOAP 1.1; o serviço .asmx responde aos
// dois. Se a homologação recusar, a falha chega como "a SEFAZ recusou a chamada" (nada é gravado como lido) e o envelope muda aqui.

export const ENDERECOS_DO_AMBIENTE_NACIONAL = {
  distribuicao: {
    '1': 'https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx',
    '2': 'https://hom.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx',
  },
  evento: {
    '1': 'https://www.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx',
    '2': 'https://hom.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx',
  },
} as const;

export const NS_DA_DISTRIBUICAO = 'http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe';
export const NS_DO_EVENTO_NACIONAL = 'http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4';
export const ACAO_DA_DISTRIBUICAO = `${NS_DA_DISTRIBUICAO}/nfeDistDFeInteresse`;
export const ACAO_DO_EVENTO_NACIONAL = `${NS_DO_EVENTO_NACIONAL}/nfeRecepcaoEvento`;
/** A resposta da distribuição tem até 50 documentos em gzip: 16 MB é muito mais que o maior lote de verdade. */
export const LIMITE_DA_RESPOSTA_BYTES = 16 * 1024 * 1024;
/** Prazo TOTAL de cada chamada (a rotina não tem gente esperando; a busca pela chave tem). */
export const PRAZO_DA_CHAMADA_MS = 45_000;

export const TRANSPORTE_DA_SEFAZ_NACIONAL = Symbol('TRANSPORTE_DA_SEFAZ_NACIONAL');

export interface TransporteDaSefazNacional {
  /** Manda o `distDFeInt` e devolve o `retDistDFeInt` (o XML). */
  distribuir(p: { ambiente: '1' | '2'; pedidoXml: string; cert: CertificadoCliente }): Promise<string>;
  /** Manda o `envEvento` assinado e devolve o `retEnvEvento` (o XML). */
  enviarEvento(p: { ambiente: '1' | '2'; eventoAssinado: string; cert: CertificadoCliente }): Promise<string>;
}

export function envelopeDaDistribuicao(pedidoXml: string): string {
  return (
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body>' +
    `<nfeDistDFeInteresse xmlns="${NS_DA_DISTRIBUICAO}"><nfeDadosMsg>${pedidoXml}</nfeDadosMsg></nfeDistDFeInteresse>` +
    '</soap12:Body></soap12:Envelope>'
  );
}

export function envelopeDoEventoNacional(eventoAssinado: string): string {
  return (
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body>' +
    `<nfeDadosMsg xmlns="${NS_DO_EVENTO_NACIONAL}">${eventoAssinado.replace(/^\s*<\?xml[^>]*\?>/, '')}</nfeDadosMsg>` +
    '</soap12:Body></soap12:Envelope>'
  );
}

/** Tira o `retDistDFeInt` de dentro da resposta SOAP (`nfeDistDFeInteresseResponse/nfeDistDFeInteresseResult`). */
export function extrairRetornoDaDistribuicao(respostaSoap: string): string {
  let doc: any;
  try {
    doc = new DOMParser({ onError: () => undefined } as any).parseFromString(respostaSoap, 'text/xml');
  } catch {
    throw new SefazRecusouChamada('resposta ilegível');
  }
  const falha = doc?.getElementsByTagNameNS?.('*', 'Fault')?.[0];
  if (falha) {
    const t = falha.getElementsByTagNameNS('*', 'Text')[0] ?? falha.getElementsByTagNameNS('*', 'faultstring')[0];
    throw new SefazRecusouChamada(String(t?.textContent ?? 'SOAP Fault sem motivo').trim().slice(0, 300));
  }
  const ret = doc?.getElementsByTagNameNS?.('*', 'retDistDFeInt')?.[0];
  if (!ret) throw new SefazRecusouChamada('resposta sem <retDistDFeInt>');
  return new XMLSerializer().serializeToString(ret);
}

@Injectable()
export class TransporteSefazNacionalReal implements TransporteDaSefazNacional {
  distribuir(p: { ambiente: '1' | '2'; pedidoXml: string; cert: CertificadoCliente }): Promise<string> {
    return postarNaSefaz({
      url: ENDERECOS_DO_AMBIENTE_NACIONAL.distribuicao[p.ambiente],
      envelope: envelopeDaDistribuicao(p.pedidoXml),
      acao: ACAO_DA_DISTRIBUICAO,
      cert: p.cert,
      timeoutMs: PRAZO_DA_CHAMADA_MS,
      prazoTotalMs: PRAZO_DA_CHAMADA_MS,
      extrair: extrairRetornoDaDistribuicao,
      limiteBytes: LIMITE_DA_RESPOSTA_BYTES,
    });
  }

  enviarEvento(p: { ambiente: '1' | '2'; eventoAssinado: string; cert: CertificadoCliente }): Promise<string> {
    return postarNaSefaz({
      url: ENDERECOS_DO_AMBIENTE_NACIONAL.evento[p.ambiente],
      envelope: envelopeDoEventoNacional(p.eventoAssinado),
      acao: ACAO_DO_EVENTO_NACIONAL,
      cert: p.cert,
      timeoutMs: PRAZO_DA_CHAMADA_MS,
      prazoTotalMs: PRAZO_DA_CHAMADA_MS,
      extrair: extrairResultado,
      limiteBytes: 1024 * 1024,
    });
  }
}
