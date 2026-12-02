import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { integracao } from '../../../db/schema';
import { fetchExterno } from '../../../common/fetch-externo';
import { fetchNoIpConferido, urlPublicaSegura } from '../../../common/ssrf-guard';
import { mesclarNoConfigDaIntegracao } from '../config-da-integracao';
import { desfechosAntesDoPedido, DesfechosAntesDoPedido } from '../cancel-pendente';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Cliente da Open Delivery API (padrão Abrasel). Várias PLATAFORMAS expõem a mesma
// spec numa base URL própria (ex.: Delivery Direto) — cada uma vira um canal
// branded, mas todas usam este mesmo motor. Guardamos por integração:
//   merchantId = baseUrl da API  ·  clientId/clientSecret = OAuth  ·  token = cache
// Canais atendidos: 'open_delivery' (genérico) e 'delivery_direto' (plataforma).
const CANAIS = ['open_delivery', 'delivery_direto'];

export interface IntegOD {
  id: string;
  tenantId: string;
  unidadeId: string | null;
  canal: string;
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  token: string | null;
  config: any;
}

@Injectable()
export class OpenDeliveryService {
  private readonly logger = new Logger('OpenDelivery');
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  private mapRow(r: any): IntegOD | null {
    if (!r || !r.merchantId || !r.clientId || !r.clientSecret) return null;
    return {
      id: r.id,
      tenantId: r.tenantId,
      unidadeId: r.unidadeId ?? null,
      canal: r.canal,
      baseUrl: (r.merchantId as string).replace(/\/+$/, ''),
      clientId: r.clientId as string,
      clientSecret: r.clientSecret as string,
      token: r.token,
      config: r.config ?? {},
    };
  }

  // Integrações Open Delivery ativas (todas as lojas/plataformas) — usado pelo poller.
  async integracoesAtivas(): Promise<IntegOD[]> {
    const rows = await this.db
      .select()
      .from(integracao)
      .where(and(inArray(integracao.canal, CANAIS), eq(integracao.ativo, true)));
    return rows.map((r) => this.mapRow(r)).filter((x): x is IntegOD => !!x);
  }

  // Integração de um pedido (para o status back a partir do kanban). O `canal`
  // vem do próprio pedido (open_delivery ou delivery_direto).
  async integracaoDoTenant(tenantId: string, canal = 'open_delivery'): Promise<IntegOD | null> {
    const [r] = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, canal), eq(integracao.ativo, true)));
    return this.mapRow(r);
  }

  // OAuth client_credentials → access_token (cacheado em integracao.token +
  // config.tokenExp). Reusa até ~1 min antes de expirar.
  private async token(ig: IntegOD): Promise<string | null> {
    const exp = Number(ig.config?.tokenExp ?? 0);
    if (ig.token && exp > Date.now() + 60000) return ig.token;
    try {
      const res = await fetchExterno(`${ig.baseUrl}/oauth/token`, {
        method: 'POST',
        redirect: 'manual', // ver `req`
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: ig.clientId,
          client_secret: ig.clientSecret,
        }).toString(),
      }, undefined, fetchNoIpConferido); // conecta no endereço conferido (A-05)
      if (!res.ok) {
        this.logger.error(`token ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
        return null;
      }
      const j: any = await res.json();
      const access = j.access_token as string;
      const tokenExp = Date.now() + (Number(j.expires_in) || 3600) * 1000;
      // Só o `tokenExp`, mesclado no banco: a cópia `ig` pode ser de antes de outra gravação na configuração (ERR-475).
      const config = await mesclarNoConfigDaIntegracao(this.db, ig.id, { tokenExp }, { colunas: { token: access } });
      ig.token = access;
      ig.config = config ?? { ...(ig.config ?? {}), tokenExp };
      return access;
    } catch (e: any) {
      this.logger.error(`token falhou: ${e?.message ?? e}`);
      return null;
    }
  }

  private async req(ig: IntegOD, path: string, init: RequestInit = {}): Promise<any> {
    // Anti-SSRF: a base URL é digitada pela loja (Delivery › Configurações). Sem a trava, a nuvem
    // chamaria qualquer endereço da rede interna; e, sem `redirect: 'manual'`, um destino público
    // redirecionaria para lá depois da trava. Cobre o token também (só `req` chama `token`).
    if (!(await urlPublicaSegura(ig.baseUrl))) {
      this.logger.warn(`Open Delivery bloqueado (URL não-pública): ${ig.baseUrl.slice(0, 80)}`);
      throw new Error('endereço da plataforma bloqueado (não é público)');
    }
    const tk = await this.token(ig);
    if (!tk) throw new Error('sem token');
    const res = await fetchExterno(`${ig.baseUrl}${path}`, {
      ...init,
      redirect: 'manual',
      headers: {
        Authorization: `Bearer ${tk}`,
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    }, undefined, fetchNoIpConferido); // conecta no endereço conferido (A-05)
    return res;
  }

  // Polling de eventos: 200 com lista, 204 vazio. Erro e corpo que não é lista LANÇAM: "não li" não é "não há eventos" —
  // o poller conta a falha (FalhasDoPoller) em vez de seguir como se a fila estivesse vazia.
  async polling(ig: IntegOD): Promise<any[]> {
    const res = await this.req(ig, '/events:polling', { method: 'GET' });
    if (res.status === 204) return [];
    if (!res.ok) throw new Error(`polling respondeu HTTP ${res.status}`);
    const j = await res.json().catch(() => null);
    const lista = Array.isArray(j) ? j : Array.isArray(j?.events) ? j.events : null;
    if (!lista) throw new Error('polling respondeu sem a lista de eventos');
    return lista;
  }

  /**
   * Acknowledgment (descarta os eventos do polling). INT-R1-11 (auditoria de Integrações, 28/11/2026): o endereço do
   * contrato Open Delivery 1.0 é `POST /events/acknowledgment` (o mesmo prefixo do `/events:polling`), o corpo leva o
   * identificador do EVENTO no campo `id` — e o evento do polling o traz em `eventId` — e o sucesso é `202 Accepted`.
   * Antes ia a `/acknowledgment`, com `id: e.id` (vazio): o provedor respondia 404, o erro era engolido e os eventos
   * voltavam para sempre. Agora cada lote confere a resposta; o que não foi aceito volta no próximo polling (o ingest é
   * idempotente) e a falha vai ao log. Devolve quantos eventos o provedor aceitou.
   */
  async acknowledge(ig: IntegOD, eventos: any[]): Promise<{ confirmados: number; falharam: number }> {
    if (!eventos.length) return { confirmados: 0, falharam: 0 };
    const corpo = eventos.map((e) => ({ id: String(e.eventId ?? e.id ?? ''), orderId: e.orderId, eventType: e.eventType }));
    let confirmados = 0;
    let falharam = 0;
    for (let i = 0; i < corpo.length; i += 100) {
      const lote = corpo.slice(i, i + 100);
      const res = await this.req(ig, '/events/acknowledgment', { method: 'POST', body: JSON.stringify(lote) }).catch((e: any) => {
        this.logger.warn(`acknowledgment: ${e?.message ?? e}`);
        return null;
      });
      if (res && res.status >= 200 && res.status < 300) confirmados += lote.length;
      else {
        falharam += lote.length;
        if (res) this.logger.warn(`acknowledgment respondeu HTTP ${res.status}: ${lote.length} evento(s) voltam no próximo polling`);
      }
    }
    return { confirmados, falharam };
  }

  /** O desfecho que o canal mandou ANTES do pedido chegar (o cancelamento, INT-R2-02): guardado na integração, por pedido (V82). */
  desfechosAntesDoPedido(ig: IntegOD): DesfechosAntesDoPedido {
    return desfechosAntesDoPedido(this.db, ig.id);
  }

  async pedido(ig: IntegOD, orderId: string): Promise<any | null> {
    const res = await this.req(ig, `/orders/${orderId}`, { method: 'GET' });
    return res.ok ? res.json().catch(() => null) : null;
  }

  // ===== Status back (kanban → marketplace) =====
  async confirmar(ig: IntegOD, orderId: string, orderExternalCode?: string) {
    await this.req(ig, `/orders/${orderId}/confirm`, {
      method: 'POST',
      body: JSON.stringify({ createdAt: new Date().toISOString(), orderExternalCode }),
    }).catch(() => {});
  }
  async despachar(ig: IntegOD, orderId: string) {
    await this.req(ig, `/orders/${orderId}/dispatch`, { method: 'POST', body: '{}' }).catch(() => {});
  }
  async cancelar(ig: IntegOD, orderId: string, reason = 'Cancelado pela loja') {
    await this.req(ig, `/orders/${orderId}/requestCancellation`, {
      method: 'POST',
      body: JSON.stringify({ reason, code: 'OTHER' }),
    }).catch(() => {});
  }
}
