import { DOMParser } from '@xmldom/xmldom';
import { cnpjLimpo } from '../../common/cnpj';
import type { Ambiente } from './esocial-xml';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O LOTE, O ENVELOPE SOAP 1.1 E A LEITURA DAS RESPOSTAS DO eSOCIAL (frente 2 da contratação).
//
// Fontes:
//   • MOD v1.16, itens 7.6 (envio do lote: grupo, ideEmpregador, ideTransmissor) e 7.6.10/8.6 (os códigos de resposta do
//     lote e do evento) — https://www.gov.br/esocial/pt-br/documentacao-tecnica/manuais/996775-manualorientacaodesenvolvedoresocialv1-16.pdf
//   • a prova de 15/12/2026 (o envio aceito na produção restrita): o lote com `grupo="2"` (os não periódicos), o envelope
//     SOAP 1.1 com `text/xml` e o `SOAPAction` entre aspas, o endereço do envio.
//   • a CONSULTA do resultado (o "ConsultarLoteEventos"): o namespace, a ação e o endereço vêm do pacote de comunicação
//     (WSDL) e de implementações abertas (sped-esocial) — [confirmar no WSDL do pacote de comunicação v1.6 da documentação
//     técnica antes de ligar a produção]. A leitura das respostas é pelo NOME LOCAL dos elementos, sem depender do
//     namespace exato da versão do retorno.

export const NS_LOTE_ENVIO = 'http://www.esocial.gov.br/schema/lote/eventos/envio/v1_1_1';
export const NS_SERVICO_ENVIO = 'http://www.esocial.gov.br/servicos/empregador/lote/eventos/envio/v1_1_0';
export const ACAO_ENVIO = `${NS_SERVICO_ENVIO}/ServicoEnviarLoteEventos/EnviarLoteEventos`;

export const NS_SERVICO_CONSULTA =
  'http://www.esocial.gov.br/servicos/empregador/lote/eventos/envio/consulta/retornoProcessamento/v1_1_0';
export const NS_CONSULTA = 'http://www.esocial.gov.br/schema/lote/eventos/envio/consulta/retornoProcessamento/v1_0_0';
export const ACAO_CONSULTA = `${NS_SERVICO_CONSULTA}/ServicoConsultarLoteEventos/ConsultarLoteEventos`;

export const ENDERECO: Record<Ambiente, { envio: string; consulta: string }> = {
  producao: {
    envio: 'https://webservices.envio.esocial.gov.br/servicos/empregador/enviarloteeventos/WsEnviarLoteEventos.svc',
    consulta: 'https://webservices.consulta.esocial.gov.br/servicos/empregador/consultarloteeventos/WsConsultarLoteEventos.svc',
  },
  restrita: {
    envio:
      'https://webservices.producaorestrita.esocial.gov.br/servicos/empregador/enviarloteeventos/WsEnviarLoteEventos.svc',
    // [confirmar] o caminho da consulta na produção restrita (o mesmo da produção, no host da restrita).
    consulta:
      'https://webservices.producaorestrita.esocial.gov.br/servicos/empregador/consultarloteeventos/WsConsultarLoteEventos.svc',
  },
};

const ENVELOPE_INICIO =
  '<?xml version="1.0" encoding="utf-8"?>' +
  '<soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" ' +
  'xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Header></soap:Header><soap:Body>';
const ENVELOPE_FIM = '</soap:Body></soap:Envelope>';

/**
 * O lote com UM evento já assinado (o grupo 2, os não periódicos). O empregador vai pela raiz de 8 do CNPJ; o transmissor é
 * quem assina — a DMS, pelo CNPJ inteiro do certificado dela.
 */
export function montarLote(p: { cnpjDoEmpregador: string; cnpjDoTransmissor: string; idEvento: string; eventoAssinado: string }): string {
  const raiz = cnpjLimpo(p.cnpjDoEmpregador).slice(0, 8);
  const transmissor = cnpjLimpo(p.cnpjDoTransmissor);
  const evento = p.eventoAssinado.replace(/^<\?xml[^>]*\?>/, '');
  return (
    `<eSocial xmlns="${NS_LOTE_ENVIO}"><envioLoteEventos grupo="2">` +
    `<ideEmpregador><tpInsc>1</tpInsc><nrInsc>${raiz}</nrInsc></ideEmpregador>` +
    `<ideTransmissor><tpInsc>1</tpInsc><nrInsc>${transmissor}</nrInsc></ideTransmissor>` +
    `<eventos><evento Id="${p.idEvento}">${evento}</evento></eventos>` +
    '</envioLoteEventos></eSocial>'
  );
}

export function envelopeDoEnvio(lote: string): string {
  return `${ENVELOPE_INICIO}<EnviarLoteEventos xmlns="${NS_SERVICO_ENVIO}"><loteEventos>${lote}</loteEventos></EnviarLoteEventos>${ENVELOPE_FIM}`;
}

const PROTOCOLO = /^[0-9.]{5,40}$/;

export function envelopeDaConsulta(protocolo: string): string {
  if (!PROTOCOLO.test(protocolo)) throw new Error('protocolo fora da forma');
  return (
    `${ENVELOPE_INICIO}<ConsultarLoteEventos xmlns="${NS_SERVICO_CONSULTA}"><consulta>` +
    `<eSocial xmlns="${NS_CONSULTA}"><consultaLoteEventos><protocoloEnvio>${protocolo}</protocoloEnvio></consultaLoteEventos></eSocial>` +
    `</consulta></ConsultarLoteEventos>${ENVELOPE_FIM}`
  );
}

/** Os cabeçalhos do SOAP 1.1 (a ação entre aspas, como na prova). */
export const cabecalhosSoap = (acao: string, tamanho: number) => ({
  'Content-Type': 'text/xml; charset=utf-8',
  SOAPAction: `"${acao}"`,
  'Content-Length': String(tamanho),
});

// ── A leitura ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
function documento(xml: string): any | null {
  if (!xml || typeof xml !== 'string') return null;
  try {
    // O xmldom avisa e segue em XML quebrado; o erro fatal vira nulo.
    return new DOMParser({ onError: () => undefined } as any).parseFromString(xml, 'text/xml');
  } catch {
    return null;
  }
}

function todosPorNome(no: any, nome: string): any[] {
  if (!no) return [];
  const lista = no.getElementsByTagNameNS('*', nome);
  const r: any[] = [];
  for (let i = 0; lista && i < lista.length; i++) r.push(lista[i]);
  return r;
}
const primeiro = (no: any, nome: string) => todosPorNome(no, nome)[0] ?? null;
const texto = (no: any, nome: string): string | null => {
  const el = primeiro(no, nome);
  const t = el ? String(el.textContent ?? '').trim() : '';
  return t || null;
};

/** Um SOAP Fault (o serviço recusou a CHAMADA, não o evento): o motivo, cortado. */
export function falhaSoap(xml: string): string | null {
  const doc = documento(xml);
  const f = primeiro(doc, 'Fault');
  if (!f) return null;
  return (texto(f, 'faultstring') ?? texto(f, 'Text') ?? 'SOAP Fault sem motivo').slice(0, 300);
}

export interface Ocorrencia {
  /** O código oficial (do eSocial) ou o do Regem (`regem-…`). */
  codigo: string;
  /** A frase oficial, como veio (sem dado pessoal: o eSocial descreve a regra). */
  descricao: string;
  tipo: string | null;
  localizacao: string | null;
}

export interface RespostaDoEnvio {
  cdResposta: string | null;
  descResposta: string | null;
  protocolo: string | null;
  ocorrencias: Ocorrencia[];
}

function ocorrenciasDe(no: any): Ocorrencia[] {
  return todosPorNome(no, 'ocorrencia')
    .slice(0, 50)
    .map((o) => ({
      codigo: (texto(o, 'codigo') ?? '').slice(0, 20),
      descricao: (texto(o, 'descricao') ?? '').slice(0, 500),
      tipo: texto(o, 'tipo'),
      localizacao: (texto(o, 'localizacao') ?? '').slice(0, 200) || null,
    }))
    .filter((o) => o.codigo || o.descricao);
}

/** A resposta do EnviarLoteEventos: o status do lote, o protocolo e as ocorrências do lote. */
export function lerRespostaDoEnvio(xml: string): RespostaDoEnvio | null {
  const doc = documento(xml);
  const ret = primeiro(doc, 'retornoEnvioLoteEventos');
  if (!ret) return null;
  const status = primeiro(ret, 'status');
  return {
    cdResposta: texto(status, 'cdResposta'),
    descResposta: (texto(status, 'descResposta') ?? '').slice(0, 500) || null,
    protocolo: texto(primeiro(ret, 'dadosRecepcaoLote'), 'protocoloEnvio'),
    ocorrencias: ocorrenciasDe(status),
  };
}

export interface ResultadoDoEvento {
  idEvento: string | null;
  cdResposta: string | null;
  descResposta: string | null;
  recibo: string | null;
  ocorrencias: Ocorrencia[];
}

export interface RespostaDaConsulta {
  cdResposta: string | null;
  descResposta: string | null;
  /** Segundos que o eSocial estima para concluir (só com o lote em processamento). */
  tempoEstimadoSeg: number | null;
  /** As ocorrências do LOTE (quando o lote inteiro foi recusado). */
  ocorrenciasDoLote: Ocorrencia[];
  eventos: ResultadoDoEvento[];
}

/** A resposta do ConsultarLoteEventos. */
export function lerRespostaDaConsulta(xml: string): RespostaDaConsulta | null {
  const doc = documento(xml);
  const ret = primeiro(doc, 'retornoProcessamentoLoteEventos');
  if (!ret) return null;
  const status = primeiro(ret, 'status');
  const tempo = Number(texto(status, 'tempoEstimadoConclusao'));
  const eventos = todosPorNome(ret, 'evento')
    .filter((ev) => primeiro(ev, 'retornoEvento'))
    .map((ev) => {
      const proc = primeiro(ev, 'processamento');
      return {
        idEvento: ev.getAttribute?.('Id') || null,
        cdResposta: texto(proc, 'cdResposta'),
        descResposta: (texto(proc, 'descResposta') ?? '').slice(0, 500) || null,
        recibo: texto(primeiro(ev, 'recibo'), 'nrRecibo'),
        ocorrencias: ocorrenciasDe(proc),
      };
    });
  return {
    cdResposta: texto(status, 'cdResposta'),
    descResposta: (texto(status, 'descResposta') ?? '').slice(0, 500) || null,
    tempoEstimadoSeg: Number.isFinite(tempo) && tempo > 0 ? tempo : null,
    ocorrenciasDoLote: ocorrenciasDe(status),
    eventos,
  };
}

/** O número do recibo na forma do eSocial (TS_nrRecibo do `tipos.xsd`: "1." + 1 dígito + "." + 19 dígitos). */
export const FORMA_DO_RECIBO = /^1\.\d\.\d{19}$/;
