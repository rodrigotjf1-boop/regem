import type { DeFora } from '../avaliacoes-de-fora';
import { credencialDoGoogle, PERMISSAO_DO_GOOGLE, voltaDoGoogle } from './google-config';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONVERSA COM O GOOGLE (Perfil da Empresa): a autorização, os perfis da pessoa, as avaliações e a resposta. Sem banco e sem o Nest. Os
// endereços são fixos, nada é redirecionado, e o que ele responde não vai ao log: só o motivo da recusa, já em palavras daqui. O nome de quem
// avaliou vem na resposta dele e não sai deste arquivo.

const AUTORIZAR = 'https://accounts.google.com/o/oauth2/v2/auth';
const ACESSO = 'https://oauth2.googleapis.com';
const CONTAS = 'https://mybusinessaccountmanagement.googleapis.com/v1';
const LOCAIS = 'https://mybusinessbusinessinformation.googleapis.com/v1';
const AVALIACOES = 'https://mybusiness.googleapis.com/v4';

const PRAZO_MS = 15_000;
const PAGINAS = 20;
const CONTAS_NO_MAXIMO = 20;

/**
 * `esperando`: o Google ainda não liberou a porta para a DMS. `acesso`: a loja tirou a autorização, ou ela não alcança este perfil. `fora`: não
 * respondeu agora. `texto`: não aceitou o que foi escrito. `sumiu`: a avaliação não está mais lá. `incerta`: o pedido saiu e a resposta se perdeu.
 */
export type MotivoDoGoogle = 'esperando' | 'acesso' | 'fora' | 'texto' | 'sumiu' | 'incerta';
export class GoogleRecusou extends Error {
  constructor(readonly motivo: MotivoDoGoogle, readonly status: number | null = null, readonly razao = '') {
    super(`o Google recusou: ${motivo}${status ? ` (${status}${razao ? ` ${razao}` : ''})` : ''}`);
    this.name = 'GoogleRecusou';
  }
}

export interface PerfilDaLoja {
  /** `accounts/…/locations/…`, como a porta das avaliações o chama. */
  perfil: string;
  nome: string;
  endereco: string;
}
/** O que o Google diz da resposta que a loja mandou. */
export interface RespostaNoGoogle {
  situacao: 'confirmada' | 'conferindo' | 'recusada';
  em: string | null;
}

const CONTA = /^accounts\/[\w-]{1,64}$/;
const LOCAL = /^locations\/[\w-]{1,64}$/;
export const FORMATO_DO_PERFIL = /^accounts\/[\w-]{1,64}\/locations\/[\w-]{1,64}$/;
const NOTAS: Readonly<Record<string, number>> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
const texto = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const lista = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/** Por que o Google recusou, pelo código e pela razão que ele escreve no corpo. */
export function motivoDaRecusa(status: number, corpo: any, escrevendo = false): GoogleRecusou {
  const detalhes = lista(corpo?.error?.details);
  const razao = texto(detalhes.find((d) => d?.reason)?.reason, 60).replace(/[^A-Z_]/g, '');
  // Antes da aprovação, a porta existe com a cota em zero; ou nem está ligada no projeto da DMS.
  const cotaZero = detalhes.some((d) => String(d?.metadata?.quota_limit_value ?? '') === '0');
  if (razao === 'SERVICE_DISABLED' || (status === 429 && cotaZero)) return new GoogleRecusou('esperando', status, razao);
  if (status === 401 || status === 403) return new GoogleRecusou('acesso', status, razao);
  if (status === 404) return new GoogleRecusou('sumiu', status, razao);
  if (status === 400 && escrevendo) return new GoogleRecusou('texto', status, razao);
  return new GoogleRecusou('fora', status, razao);
}

/** Uma avaliação do Google como a lista a guarda. Sem o número ou sem a hora, não dá para guardar. */
export function doGoogle(r: any): DeFora | null {
  const externoId = texto(r?.reviewId, 300);
  const quando = texto(r?.updateTime, 40) || texto(r?.createTime, 40);
  if (!externoId || !Number.isFinite(Date.parse(quando))) return null;
  const resposta = r?.reviewReply;
  const estado = texto(resposta?.reviewReplyState, 40);
  // A resposta em análise e a recusada ainda não aparecem para ninguém. A sem estado é a que já estava lá antes de ele existir.
  const publicada = !!resposta && !['PENDING', 'REJECTED'].includes(estado);
  return {
    externoId, nota: NOTAS[texto(r?.starRating, 10)] ?? null, texto: texto(r?.comment, 5000) || null, avaliadaEm: quando, mudouEm: quando,
    noLugar: publicada ? 'respondida' : 'aberta', resposta: publicada ? texto(resposta?.comment, 5000) || null : null, respondidaEm: publicada ? texto(resposta?.updateTime, 40) || null : null,
    daResposta: estado === 'PENDING' ? 'conferindo' : estado === 'REJECTED' ? 'recusada' : null,
  };
}

export class PerfilNoGoogle {
  /** Os testes trocam por um Google de mentira. */
  buscar: typeof fetch = (url, init) => fetch(url, init);

  private credencial() {
    const c = credencialDoGoogle();
    if (!c) throw new GoogleRecusou('esperando');
    return c;
  }

  /** A página do Google em que o presidente autoriza. O acesso que dura (`offline`) só vem com o consentimento pedido de novo. */
  pagina(estado: string, desafio: string): string {
    const u = new URL(AUTORIZAR);
    const q = {
      client_id: this.credencial().cliente, redirect_uri: voltaDoGoogle(), response_type: 'code', scope: PERMISSAO_DO_GOOGLE, access_type: 'offline', prompt: 'consent',
      state: estado, code_challenge: desafio, code_challenge_method: 'S256',
    };
    for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
    return u.toString();
  }

  /** O código da volta pelo acesso que dura. Sem a permissão das avaliações, o acesso não serve para nada, e não é guardado. */
  async trocarCodigo(code: string, verificador: string): Promise<{ renovacao: string; acesso: string }> {
    const r = await this.pedirAcesso({ grant_type: 'authorization_code', code, code_verifier: verificador, redirect_uri: voltaDoGoogle() });
    const permissoes = texto(r?.scope, 2000).split(/\s+/);
    if (!permissoes.includes(PERMISSAO_DO_GOOGLE) || !texto(r?.refresh_token, 2000)) throw new GoogleRecusou('acesso', null, 'SEM_A_PERMISSAO');
    return { renovacao: r.refresh_token, acesso: r.access_token };
  }

  /** O acesso de uma hora, pedido a cada volta. Não fica guardado em lugar nenhum. */
  async renovar(renovacao: string): Promise<string> {
    return (await this.pedirAcesso({ grant_type: 'refresh_token', refresh_token: renovacao })).access_token;
  }

  private async pedirAcesso(campos: Record<string, string>): Promise<any> {
    const { cliente, segredo } = this.credencial();
    const { status, corpo } = await this.falar(`${ACESSO}/token`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ...campos, client_id: cliente, client_secret: segredo }).toString(),
    });
    if (status === 200 && texto(corpo?.access_token, 4000)) return corpo;
    // `invalid_grant`: a loja tirou a autorização, ou ela venceu. O resto é do lado do Google ou da credencial da DMS.
    throw new GoogleRecusou(corpo?.error === 'invalid_grant' ? 'acesso' : 'fora', status, texto(corpo?.error, 40).replace(/[^a-z_]/g, '').toUpperCase());
  }

  /** Tira a autorização do lado do Google. */
  async revogar(renovacao: string): Promise<void> {
    await this.falar(`${ACESSO}/revoke`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: renovacao }).toString() });
  }

  /** Os perfis que a pessoa que autorizou administra. */
  async perfis(acesso: string): Promise<PerfilDaLoja[]> {
    const achados: PerfilDaLoja[] = [];
    const contas = lista((await this.ler(`${CONTAS}/accounts?pageSize=${CONTAS_NO_MAXIMO}`, acesso))?.accounts).map((c) => String(c?.name ?? '')).filter((n) => CONTA.test(n));
    for (const conta of contas.slice(0, CONTAS_NO_MAXIMO)) {
      let pagina = '';
      for (let i = 0; i < PAGINAS; i++) {
        const u = new URL(`${LOCAIS}/${conta}/locations`);
        u.searchParams.set('readMask', 'name,title,storefrontAddress');
        u.searchParams.set('pageSize', '100');
        if (pagina) u.searchParams.set('pageToken', pagina);
        const r = await this.ler(u.toString(), acesso);
        for (const l of lista(r?.locations)) {
          if (!LOCAL.test(String(l?.name ?? ''))) continue;
          const e = l.storefrontAddress;
          achados.push({ perfil: `${conta}/${l.name}`, nome: texto(l.title, 120) || 'Sem nome no Google', endereco: [...lista(e?.addressLines), e?.locality].map((x) => texto(x, 120)).filter(Boolean).join(', ') });
        }
        pagina = texto(r?.nextPageToken, 2000);
        if (!pagina) break;
      }
    }
    return achados.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR') || (a.perfil < b.perfil ? -1 : 1));
  }

  /** As avaliações mexidas de `desde` para cá. `completa`: a leitura chegou ao fim do período, e o que não veio não está mais lá. */
  async avaliacoes(acesso: string, perfil: string, desde: number): Promise<{ itens: DeFora[]; completa: boolean }> {
    if (!FORMATO_DO_PERFIL.test(perfil)) throw new GoogleRecusou('sumiu');
    const itens: DeFora[] = [];
    let pagina = '';
    for (let i = 0; i < PAGINAS; i++) {
      const u = new URL(`${AVALIACOES}/${perfil}/reviews`);
      u.searchParams.set('pageSize', '50');
      u.searchParams.set('orderBy', 'updateTime desc');
      if (pagina) u.searchParams.set('pageToken', pagina);
      const r = await this.ler(u.toString(), acesso);
      for (const bruto of lista(r?.reviews)) {
        const a = doGoogle(bruto);
        if (!a) continue;
        if (Date.parse(a.avaliadaEm!) < desde) return { itens, completa: true };
        itens.push(a);
      }
      pagina = texto(r?.nextPageToken, 2000);
      if (!pagina) return { itens, completa: true };
    }
    return { itens, completa: false };
  }

  /** Publica a resposta, ou troca a que estava lá: mandar o mesmo texto duas vezes dá no mesmo. Só o "aprovada" dele vale como publicada. */
  async responder(acesso: string, perfil: string, avaliacao: string, resposta: string): Promise<RespostaNoGoogle> {
    if (!FORMATO_DO_PERFIL.test(perfil)) throw new GoogleRecusou('acesso');
    const { status, corpo } = await this.falar(`${AVALIACOES}/${perfil}/reviews/${encodeURIComponent(avaliacao)}/reply`, {
      method: 'PUT', headers: { authorization: `Bearer ${acesso}`, 'content-type': 'application/json' }, body: JSON.stringify({ comment: resposta }),
    }, 'incerta');
    if (status !== 200) throw motivoDaRecusa(status, corpo, true);
    const estado = texto(corpo?.reviewReplyState, 40);
    return { situacao: estado === 'APPROVED' ? 'confirmada' : estado === 'REJECTED' ? 'recusada' : 'conferindo', em: texto(corpo?.updateTime, 40) || null };
  }

  /** Como o público vê este perfil agora: o horário, os feriados e o telefone. Já com o que o próprio Google trocou (fase VI2). */
  async mostrado(acesso: string, perfil: string): Promise<any> {
    return this.ler(`${LOCAIS}/${this.local(perfil)}:getGoogleUpdated?readMask=regularHours,specialHours,phoneNumbers`, acesso);
  }

  /** Muda UM campo do perfil. `soConferir`: o Google só diz se aceitaria, e nada muda. */
  async mudar(acesso: string, perfil: string, mascara: 'regularHours' | 'specialHours' | 'phoneNumbers', corpo: unknown, soConferir: boolean): Promise<void> {
    const r = await this.falar(`${LOCAIS}/${this.local(perfil)}?updateMask=${mascara}${soConferir ? '&validateOnly=true' : ''}`, {
      method: 'PATCH', headers: { authorization: `Bearer ${acesso}`, 'content-type': 'application/json' }, body: JSON.stringify(corpo),
    }, soConferir ? 'fora' : 'incerta');
    if (r.status !== 200) throw motivoDaRecusa(r.status, r.corpo, true);
  }

  /** `locations/…`: a porta das informações não leva a conta na frente. */
  private local(perfil: string): string {
    if (!FORMATO_DO_PERFIL.test(perfil)) throw new GoogleRecusou('sumiu');
    return perfil.slice(perfil.indexOf('locations/'));
  }

  private async ler(url: string, acesso: string): Promise<any> {
    const { status, corpo } = await this.falar(url, { headers: { authorization: `Bearer ${acesso}` } });
    if (status !== 200 || corpo === null || typeof corpo !== 'object') throw status === 200 ? new GoogleRecusou('fora', status) : motivoDaRecusa(status, corpo);
    return corpo;
  }

  private async falar(url: string, init: RequestInit, semResposta: MotivoDoGoogle = 'fora'): Promise<{ status: number; corpo: any }> {
    try {
      const r = await this.buscar(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(PRAZO_MS) });
      return { status: r.status, corpo: await r.json().catch(() => null) };
    } catch {
      // O erro da rede leva o endereço, e o da troca do código leva o pedido: nada dele sai daqui.
      throw new GoogleRecusou(semResposta);
    }
  }
}
