/* eslint-disable @typescript-eslint/no-explicit-any */

// O GOOGLE DE MENTIRA das provas: responde como a documentação do Perfil da Empresa diz (a autorização, as contas, os locais, as avaliações e
// a resposta), confere o acesso que chega e guarda o que foi pedido. Nada sai desta máquina.

export const CLIENTE = 'cliente-de-teste.apps.example';
export const SEGREDO = 'segredo-de-mentira-da-dms';
export const PERMISSAO = 'https://www.googleapis.com/auth/business.manage';

export interface AvaliacaoLa {
  reviewId: string;
  starRating?: string;
  comment?: string;
  createTime?: string;
  updateTime?: string;
  reviewer?: { displayName?: string; profilePhotoUrl?: string };
  reviewReply?: { comment?: string; updateTime?: string; reviewReplyState?: string; policyViolation?: string };
}
type Resposta = { status: number; corpo?: unknown } | 'cai';
export interface Pedido {
  metodo: string;
  url: URL;
  corpo: string;
  acesso: string | null;
}

/** As recusas como o Google as escreve. */
export const RECUSA = {
  cotaZero: { status: 429, corpo: { error: { code: 429, status: 'RESOURCE_EXHAUSTED', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'RATE_LIMIT_EXCEEDED', metadata: { quota_limit_value: '0' } }] } } },
  cotaCheia: { status: 429, corpo: { error: { code: 429, status: 'RESOURCE_EXHAUSTED', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'RATE_LIMIT_EXCEEDED', metadata: { quota_limit_value: '300' } }] } } },
  desligada: { status: 403, corpo: { error: { code: 403, status: 'PERMISSION_DENIED', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'SERVICE_DISABLED' }] } } },
  semPermissao: { status: 403, corpo: { error: { code: 403, status: 'PERMISSION_DENIED' } } },
  texto: { status: 400, corpo: { error: { code: 400, status: 'INVALID_ARGUMENT' } } },
  sumiu: { status: 404, corpo: { error: { code: 404, status: 'NOT_FOUND' } } },
  fora: { status: 503, corpo: { error: { code: 503, status: 'UNAVAILABLE' } } },
} satisfies Record<string, Resposta>;

export class GoogleDeMentira {
  readonly pedidos: Pedido[] = [];
  /** O acesso que dura, ainda aceito. */
  renovacao = 'renovacao-de-mentira';
  aceita = true;
  escopo = PERMISSAO;
  /** O que o código da volta tem de trazer: o desafio que foi na página. */
  desafio: string | null = null;
  contas: { name: string }[] = [{ name: 'accounts/11' }];
  locais: Record<string, any[]> = { 'accounts/11': [{ name: 'locations/21', title: 'Bar do Teste, Centro', storefrontAddress: { addressLines: ['Rua do Teste, 10'], locality: 'Rio de Janeiro' } }] };
  avaliacoes: Record<string, AvaliacaoLa[]> = {};
  /** O que o público vê de cada local (`:getGoogleUpdated`), pelo nome dele (`locations/21`). */
  mostrados: Record<string, any> = {};
  /** As mudanças que o Google aceitou. A que veio com `validateOnly` não muda nada. */
  mudancas: { local: string; mascara: string; corpo: any; soConferir: boolean }[] = [];
  /** `false`: aceita a mudança e ainda não a mostra, como quando ela fica em análise. */
  publicaNaHora = true;
  /** Quantas avaliações por página. */
  porPagina = 50;
  /** A resposta mandada fica assim. */
  estadoDaResposta: string | null = 'APPROVED';
  /** Troca a resposta de um pedido (casa pelo começo do endereço ou por `/reply`). */
  recusar: { parte: string; com: Resposta } | null = null;
  /** Roda antes de responder a um pedido de avaliações. */
  noMeio: (() => Promise<void>) | null = null;

  buscar = (async (entrada: any, init: any = {}) => {
    const url = new URL(String(entrada));
    const acesso = /^Bearer (.+)$/.exec(String(init.headers?.authorization ?? ''))?.[1] ?? null;
    this.pedidos.push({ metodo: init.method ?? 'GET', url, corpo: String(init.body ?? ''), acesso });
    if (init.redirect !== 'manual') throw new Error('o pedido ao Google seguiria um desvio');
    const r = this.recusar && url.href.includes(this.recusar.parte) ? this.recusar.com : await this.responder(url, init, acesso);
    if (r === 'cai') throw new TypeError('fetch failed');
    return new Response(r.corpo === undefined ? '' : JSON.stringify(r.corpo), { status: r.status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;

  private async responder(url: URL, init: any, acesso: string | null): Promise<Resposta> {
    if (url.origin === 'https://oauth2.googleapis.com') {
      const c = new URLSearchParams(String(init.body));
      if (url.pathname === '/revoke') {
        if (c.get('token') === this.renovacao) this.aceita = false;
        return { status: 200, corpo: {} };
      }
      if (c.get('client_id') !== CLIENTE || c.get('client_secret') !== SEGREDO) return { status: 401, corpo: { error: 'invalid_client' } };
      if (c.get('grant_type') === 'authorization_code') {
        const { createHash } = await import('node:crypto');
        const bate = createHash('sha256').update(c.get('code_verifier') ?? '', 'ascii').digest('base64url') === this.desafio;
        if (c.get('code') !== 'codigo-bom' || !bate) return { status: 400, corpo: { error: 'invalid_grant' } };
        this.aceita = true;
        return { status: 200, corpo: { access_token: 'acesso-de-uma-hora', refresh_token: this.renovacao, expires_in: 3599, scope: this.escopo, token_type: 'Bearer' } };
      }
      if (!this.aceita || c.get('refresh_token') !== this.renovacao) return { status: 400, corpo: { error: 'invalid_grant' } };
      return { status: 200, corpo: { access_token: 'acesso-de-uma-hora', expires_in: 3599, scope: this.escopo, token_type: 'Bearer' } };
    }
    if (acesso !== 'acesso-de-uma-hora') return { status: 401, corpo: { error: { code: 401, status: 'UNAUTHENTICATED' } } };
    if (url.pathname === '/v1/accounts') return { status: 200, corpo: { accounts: this.contas } };
    const locais = /^\/v1\/(accounts\/\w+)\/locations$/.exec(url.pathname);
    if (locais) return { status: 200, corpo: { locations: this.locais[locais[1]] ?? [] } };
    const mostrado = /^\/v1\/(locations\/\w+):getGoogleUpdated$/.exec(url.pathname);
    if (mostrado) {
      await this.noMeio?.();
      const l = this.mostrados[mostrado[1]];
      return l ? { status: 200, corpo: l } : RECUSA.sumiu;
    }
    const local = /^\/v1\/(locations\/\w+)$/.exec(url.pathname);
    if (local && init.method === 'PATCH') {
      const l = this.mostrados[local[1]], corpo = JSON.parse(init.body), mascara = url.searchParams.get('updateMask') ?? '';
      // O campo da máscara é trocado inteiro: o que não veio nele some.
      if (!l || Object.keys(corpo).join() !== mascara) return RECUSA.texto;
      const soConferir = url.searchParams.get('validateOnly') === 'true';
      this.mudancas.push({ local: local[1], mascara, corpo, soConferir });
      if (!soConferir && this.publicaNaHora) l.location = { ...l.location, ...corpo };
      return { status: 200, corpo: { ...l.location, ...corpo } };
    }
    const resposta = /^\/v4\/(accounts\/\w+\/locations\/\w+)\/reviews\/([^/]+)\/reply$/.exec(url.pathname);
    if (resposta && init.method === 'PUT') {
      const a = this.avaliacoes[resposta[1]]?.find((x) => x.reviewId === decodeURIComponent(resposta[2]));
      if (!a) return RECUSA.sumiu;
      a.reviewReply = { comment: JSON.parse(init.body).comment, updateTime: new Date().toISOString(), ...(this.estadoDaResposta ? { reviewReplyState: this.estadoDaResposta } : {}) };
      return { status: 200, corpo: a.reviewReply };
    }
    const lista = /^\/v4\/(accounts\/\w+\/locations\/\w+)\/reviews$/.exec(url.pathname);
    if (lista) {
      await this.noMeio?.();
      const todas = this.avaliacoes[lista[1]] ?? [];
      const de = Number(url.searchParams.get('pageToken') ?? 0);
      const pagina = todas.slice(de, de + this.porPagina);
      // Sem nenhuma, o Google responde um objeto vazio.
      return { status: 200, corpo: pagina.length ? { reviews: pagina, averageRating: 4.4, totalReviewCount: todas.length, ...(de + this.porPagina < todas.length ? { nextPageToken: String(de + this.porPagina) } : {}) } : {} };
    }
    return RECUSA.sumiu;
  }

  pedidosA = (parte: string): Pedido[] => this.pedidos.filter((p) => p.url.href.includes(parte));
}
