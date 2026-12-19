import { Injectable, Logger } from '@nestjs/common';
import { buscarUrlPublica, lerCorpoAte } from '../../common/ssrf-guard';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CLIENTE DA ZAPSIGN (frente 2 da contratação, mig 584; CI-23 e CI-24): a conta é da DISTRIBUIÇÃO (a DMS), nunca da loja.
// A chave vem só da env `ZAPSIGN_API_TOKEN` e a base de `ZAPSIGN_API_URL` (produção `https://api.zapsign.com.br`; o teste
// da ZapSign `https://sandbox.api.zapsign.com.br` — https://docs.zapsign.com.br/zapsign-api/english/zapsign-environments.md).
// A chave NUNCA vai ao log nem à mensagem de erro (o corpo de erro que a ZapSign devolve passa por `semAChave`).
//
// As chamadas (documentação oficial):
//   criar      POST {base}/api/v1/docs/                — https://docs.zapsign.com.br/documentos/criar-documento
//   detalhar   GET  {base}/api/v1/docs/{doc_token}/    — https://docs.zapsign.com.br/documentos/detalhar-documento
//   signatário GET  {base}/api/v1/signers/{token}/     — https://docs.zapsign.com.br/signatarios/detalhar-signatario
//   recusar    POST {base}/api/v1/refuse/              — https://docs.zapsign.com.br/zapsign-api/english/documentos/cancel-document.md
//              (o cabeçalho User-Agent é obrigatório; o cancelamento é assíncrono)
// O documento recusado: o exemplo oficial traz `"status": "recusado"` (em português) — https://docs.zapsign.com.br/webhooks/eventos/document/documento-recusado.md
// — e a API em inglês diz `refused`: as duas contam como recusa.
//
// Cada chamada tem PRAZO TOTAL (V106): o `AbortSignal.timeout` vale para a conexão e para ler a resposta inteira. O PDF
// assinado (`signed_file`) é um endereço de FORA que a ZapSign devolve: baixado só por `buscarUrlPublica` (o IP conferido,
// cada redirecionamento conferido — V68) e até 5 MB lidos (`lerCorpoAte`, V127). O endereço do PDF nunca vai ao log (ele
// abre o arquivo por 60 minutos).

export const PRAZO_DA_API_MS = 15_000;
export const PRAZO_DO_ENVIO_MS = 30_000;
export const LIMITE_DO_PDF_ASSINADO = 5 * 1024 * 1024;
const AGENTE = 'Regem/1.0 (contratacao)';

export interface ConfigDaZapsign {
  token: string;
  base: string;
}

/** A conta da distribuição está ligada? (a env presente). Lida a cada chamada: trocar a env não pede reiniciar o teste. */
export function configDaZapsign(): ConfigDaZapsign | null {
  const token = String(process.env.ZAPSIGN_API_TOKEN ?? '').trim();
  if (!token) return null;
  const base = String(process.env.ZAPSIGN_API_URL || 'https://api.zapsign.com.br')
    .trim()
    .replace(/\/+$/, '');
  return { token, base };
}

export class ErroDaZapsign extends Error {
  constructor(
    /** A frase para a tela (sem a chave, sem endereço). */
    readonly motivo: string,
    readonly status: number | null = null,
  ) {
    super(motivo);
  }
}

export interface SignatarioDaZapsign {
  token: string;
  externalId: string | null;
  nome: string | null;
  /** new | link-opened | signed | (refused/recusado) */
  status: string;
  signUrl: string | null;
  assinadoEm: string | null;
  ultimaVisitaEm: string | null;
  vezesVisto: number;
}

export interface DocumentoDaZapsign {
  token: string;
  /** pending | signed | refused/recusado */
  status: string;
  apagado: boolean;
  signedFile: string | null;
  recusaMotivo: string | null;
  signatarios: SignatarioDaZapsign[];
}

export interface ProvaDoSignatario {
  status: string | null;
  assinadoEm: string | null;
  ultimaVisitaEm: string | null;
  vezesVisto: number | null;
  ip: string | null;
  autenticacao: string | null;
  latitude: string | null;
  longitude: string | null;
}

export interface SignatarioParaCriar {
  nome: string;
  /** O número sem o 55 (10 ou 11 dígitos). */
  telefone: string | null;
  externalId: 'pessoa' | 'loja';
  ordem: number;
  qualificacao: string;
}

export interface PedidoParaCriar {
  nome: string;
  pdf: Buffer;
  externalId: string;
  venceEm: Date;
  permitirRecusa: boolean;
  signatarios: SignatarioParaCriar[];
}

/** Tira a chave (e o que parecer um Bearer) de um texto que veio de fora antes de ir para a tela ou o log. */
export function semAChave(texto: string, token: string): string {
  let t = String(texto ?? '');
  if (token) t = t.split(token).join('***');
  return t.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***').slice(0, 200);
}

const ehRecusa = (s: unknown) => ['refused', 'recusado', 'rejected'].includes(String(s ?? '').toLowerCase());

/** O documento como o Regem lê (a resposta do criar e do detalhar têm o mesmo formato). */
export function lerDocumento(j: any): DocumentoDaZapsign {
  const signatarios: SignatarioDaZapsign[] = (Array.isArray(j?.signers) ? j.signers : []).map((s: any) => ({
    token: String(s?.token ?? ''),
    externalId: s?.external_id ? String(s.external_id) : null,
    nome: s?.name ? String(s.name) : null,
    status: String(s?.status ?? ''),
    signUrl: typeof s?.sign_url === 'string' ? s.sign_url : null,
    assinadoEm: s?.signed_at ? String(s.signed_at) : null,
    ultimaVisitaEm: s?.last_view_at ? String(s.last_view_at) : null,
    vezesVisto: Number(s?.times_viewed ?? 0) || 0,
  }));
  return {
    token: String(j?.token ?? ''),
    status: String(j?.status ?? ''),
    apagado: j?.deleted === true,
    signedFile: typeof j?.signed_file === 'string' && j.signed_file ? j.signed_file : null,
    recusaMotivo: j?.rejected_reason ? String(j.rejected_reason).slice(0, 300) : null,
    signatarios,
  };
}

/** O documento foi recusado (o documento ou algum signatário). */
export function documentoRecusado(d: DocumentoDaZapsign): boolean {
  return ehRecusa(d.status) || d.signatarios.some((s) => ehRecusa(s.status));
}

/** O signatário da pessoa e o da loja: pelo `external_id` que o Regem mandou; sem ele, pela ordem. */
export function signatariosDoEnvelope(d: DocumentoDaZapsign): { pessoa: SignatarioDaZapsign | null; loja: SignatarioDaZapsign | null } {
  const pessoa = d.signatarios.find((s) => s.externalId === 'pessoa') ?? d.signatarios[0] ?? null;
  const loja = d.signatarios.find((s) => s.externalId === 'loja') ?? d.signatarios.find((s) => s !== pessoa) ?? null;
  return { pessoa, loja };
}

/** O endereço de assinatura só da própria ZapSign (o link vai à pessoa e ao botão da gaveta). */
export function linkDeAssinaturaValido(u: string | null): string | null {
  if (!u) return null;
  try {
    const url = new URL(u);
    if (url.protocol !== 'https:') return null;
    if (!/(^|\.)zapsign\.com\.br$/i.test(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

@Injectable()
export class ZapsignCliente {
  private readonly log = new Logger('ZapSign');
  /** Só os testes trocam: o GET do PDF assinado (em produção, preso ao IP conferido — `fetchNoIpConferido`). */
  buscarDeFora?: (url: string, init: { method?: string; headers?: Record<string, string>; signal?: AbortSignal | null }) => Promise<Response>;

  private async chamar(caminho: string, init: { method: 'GET' | 'POST'; corpo?: unknown; prazoMs?: number }): Promise<any> {
    const cfg = configDaZapsign();
    if (!cfg) throw new ErroDaZapsign('A DMS ainda não ligou a conta da assinatura.');
    let res: Response;
    try {
      res = await fetch(`${cfg.base}${caminho}`, {
        method: init.method,
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          'User-Agent': AGENTE,
          Accept: 'application/json',
          ...(init.corpo !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: init.corpo !== undefined ? JSON.stringify(init.corpo) : undefined,
        redirect: 'manual',
        signal: AbortSignal.timeout(init.prazoMs ?? PRAZO_DA_API_MS),
      });
    } catch (e: any) {
      const tempo = e?.name === 'TimeoutError' || e?.name === 'AbortError';
      this.log.warn(`ZapSign sem resposta em ${init.method} ${caminho.split('/').slice(0, 4).join('/')}: ${tempo ? 'tempo esgotado' : (e?.code ?? e?.name ?? 'falha')}`);
      throw new ErroDaZapsign(tempo ? 'A ZapSign não respondeu a tempo.' : 'Não deu para falar com a ZapSign.');
    }
    let texto = '';
    try {
      texto = await res.text();
    } catch {
      throw new ErroDaZapsign('A resposta da ZapSign chegou cortada.', res.status);
    }
    if (!res.ok) {
      this.log.warn(`ZapSign recusou ${init.method} ${caminho.split('/').slice(0, 4).join('/')} com ${res.status}: ${semAChave(texto, cfg.token)}`);
      const motivo =
        res.status === 401 || res.status === 403
          ? 'A ZapSign recusou a chave da DMS.'
          : res.status === 404
            ? 'O documento não existe mais na ZapSign.'
            : res.status === 429
              ? 'A ZapSign pediu para esperar um pouco.'
              : `A ZapSign recusou o pedido (${res.status}).`;
      throw new ErroDaZapsign(motivo, res.status);
    }
    if (!texto) return {};
    try {
      return JSON.parse(texto);
    } catch {
      throw new ErroDaZapsign('A ZapSign respondeu num formato que o Regem não entende.', res.status);
    }
  }

  async criar(p: PedidoParaCriar): Promise<DocumentoDaZapsign> {
    const corpo = {
      name: p.nome.slice(0, 255),
      base64_pdf: p.pdf.toString('base64'),
      lang: 'pt-br',
      external_id: p.externalId,
      disable_signer_emails: true,
      signature_order_active: true,
      allow_refuse_signature: p.permitirRecusa,
      date_limit_to_sign: p.venceEm.toISOString(),
      signers: p.signatarios.map((s) => ({
        name: s.nome.slice(0, 255),
        ...(s.telefone ? { phone_country: '55', phone_number: s.telefone } : {}),
        // O código de uso único pelo WhatsApp (a assinatura na tela + o token no WhatsApp); sem telefone, só a assinatura na tela.
        auth_mode: s.telefone ? 'assinaturaTela-tokenWhatsapp' : 'assinaturaTela',
        send_automatic_email: false,
        send_automatic_whatsapp: false,
        send_automatic_whatsapp_signed_file: false,
        lock_name: true,
        lock_phone: !!s.telefone,
        order_group: s.ordem,
        external_id: s.externalId,
        qualification: s.qualificacao.slice(0, 100),
      })),
    };
    const j = await this.chamar('/api/v1/docs/', { method: 'POST', corpo, prazoMs: PRAZO_DO_ENVIO_MS });
    const d = lerDocumento(j);
    if (!d.token) throw new ErroDaZapsign('A ZapSign não devolveu o documento criado.');
    return d;
  }

  async detalhar(docToken: string): Promise<DocumentoDaZapsign> {
    const j = await this.chamar(`/api/v1/docs/${encodeURIComponent(docToken)}/`, { method: 'GET' });
    return lerDocumento(j);
  }

  async detalharSignatario(signerToken: string): Promise<ProvaDoSignatario> {
    const j = await this.chamar(`/api/v1/signers/${encodeURIComponent(signerToken)}/`, { method: 'GET' });
    const s = (v: unknown) => (v === null || v === undefined || v === '' ? null : String(v).slice(0, 120));
    return {
      status: s(j?.status),
      assinadoEm: s(j?.signed_at),
      ultimaVisitaEm: s(j?.last_view_at),
      vezesVisto: j?.times_viewed === undefined ? null : Number(j.times_viewed) || 0,
      ip: s(j?.ip),
      autenticacao: s(j?.auth_mode),
      latitude: s(j?.geo_latitude),
      longitude: s(j?.geo_longitude),
    };
  }

  async recusar(docToken: string, motivo: string): Promise<void> {
    await this.chamar('/api/v1/refuse/', { method: 'POST', corpo: { doc_token: docToken, rejected_reason: motivo.slice(0, 250) } });
  }

  /**
   * Baixa o PDF assinado do endereço que a ZapSign devolveu (`signed_file`, vale 60 minutos): só endereço público (V68), até
   * 5 MB (V127), com prazo total. Devolve os bytes, ou lança `ErroDaZapsign` com o motivo (sem o endereço).
   */
  async baixarAssinado(url: string): Promise<Buffer> {
    let res: Response | null;
    try {
      res = await buscarUrlPublica(url, { signal: AbortSignal.timeout(PRAZO_DO_ENVIO_MS) }, 3, this.buscarDeFora);
    } catch (e: any) {
      const tempo = e?.name === 'TimeoutError' || e?.name === 'AbortError';
      throw new ErroDaZapsign(tempo ? 'O PDF assinado não chegou a tempo.' : 'Não deu para baixar o PDF assinado.');
    }
    if (!res) throw new ErroDaZapsign('O endereço do PDF assinado não é público: o Regem não baixa.');
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new ErroDaZapsign(`O PDF assinado não veio (${res.status}).`, res.status);
    }
    let bytes: Buffer | null;
    try {
      bytes = await lerCorpoAte(res, LIMITE_DO_PDF_ASSINADO);
    } catch {
      throw new ErroDaZapsign('O PDF assinado chegou cortado.');
    }
    if (!bytes) throw new ErroDaZapsign('O PDF assinado passa de 5 MB.');
    return bytes;
  }
}
