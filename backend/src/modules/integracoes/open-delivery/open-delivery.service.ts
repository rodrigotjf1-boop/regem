import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { integracao } from '../../../db/schema';
import { fetchExterno } from '../../../common/fetch-externo';
import { fetchNoIpConferido, urlPublicaSegura } from '../../../common/ssrf-guard';
import { mesclarNoConfigDaIntegracao } from '../config-da-integracao';
import { desfechosAntesDoPedido, DesfechosAntesDoPedido } from '../cancel-pendente';
import { ehServidorLocal } from '../../../common/modo';
import { gravarEnvio } from '../../delivery/pedido-envio';
import {
  confirmacoesDevidas,
  encerrarConfirmacao,
  esperaDaConfirmacaoMs,
  EstadoDaConfirmacao,
  guardarConfirmacao,
  reservarConfirmacao,
} from './confirmacao-pendente';
import { anotarDetalheAusente, DetalheAusente, encerrarDetalheAusente, tirarDetalheAusente } from './detalhe-ausente';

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
  // config.tokenExp). Reusa até ~1 min antes de expirar. O corpo pelo contrato de CADA provedor (`pedidoDoToken`, INT-R1-57).
  private async token(ig: IntegOD): Promise<string | null> {
    const exp = Number(ig.config?.tokenExp ?? 0);
    if (ig.token && exp > Date.now() + 60000) return ig.token;
    try {
      const pedido = pedidoDoToken(ig);
      const res = await fetchExterno(`${ig.baseUrl}/oauth/token`, {
        method: 'POST',
        redirect: 'manual', // ver `req`
        headers: pedido.headers,
        body: pedido.body,
      }, undefined, fetchNoIpConferido); // conecta no endereço conferido (A-05)
      if (!res.ok) {
        this.logger.error(`token ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
        return null;
      }
      const j: any = await res.json().catch(() => null);
      // A spec do provedor (`OAuthClientCredentialsGrant`) manda `access_token` e `expires_in`; a prosa da mesma página fala em
      // `accessToken`/`expiresIn` — os dois são lidos. Sem o token na resposta, nada fica guardado (antes guardava `undefined`).
      const access = typeof (j?.access_token ?? j?.accessToken) === 'string' ? String(j.access_token ?? j.accessToken) : '';
      if (!access) {
        this.logger.error(`token: a resposta (HTTP ${res.status}) veio sem o access_token`);
        return null;
      }
      const tokenExp = Date.now() + (Number(j?.expires_in ?? j?.expiresIn) || 3600) * 1000;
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

  /**
   * O detalhe do pedido. `diag` (opcional) recebe o HTTP da resposta que não trouxe o detalhe (INT-R1-63): o 404 ("ID inválido
   * ou pedido expirado", na doc do provedor) tem desfecho próprio no poller; o resto é falha passageira.
   */
  async pedido(ig: IntegOD, orderId: string, diag?: { status?: number | null }): Promise<any | null> {
    const res = await this.req(ig, `/orders/${orderId}`, { method: 'GET' });
    if (diag) diag.status = res?.status ?? null;
    return res.ok ? res.json().catch(() => null) : null;
  }

  /** Anota mais um 404 do detalhe deste pedido (INT-R1-63). `null` = a integração não foi achada. */
  anotarDetalheAusente(ig: IntegOD, orderId: string, evento: string | null, agora = Date.now()): Promise<DetalheAusente | null> {
    return anotarDetalheAusente(this.db, ig.id, orderId, evento, agora);
  }

  /** Encerra a contagem do 404 persistente (o evento vai ser reconhecido; fica o rastro). */
  encerrarDetalheAusente(ig: IntegOD, orderId: string, agora = Date.now()): Promise<void> {
    return encerrarDetalheAusente(this.db, ig.id, orderId, agora);
  }

  /** O detalhe veio: a contagem do 404 sai. */
  tirarDetalheAusente(ig: IntegOD, orderId: string): Promise<void> {
    return tirarDetalheAusente(this.db, ig.id, orderId);
  }

  /**
   * O que o canal diz do pedido AGORA, pelo `lastEvent` do detalhe (`GET /orders/{id}`; spec do Delivery Direto: "O último
   * evento válido consultado (seja reconhecido ou não) ou enviado via webhook"). 404 = o canal não tem mais o pedido (a doc:
   * "O pedido está expirado (de acordo com a política do Ordering Application)"). Sem resposta, outro erro ou evento fora da
   * lista = 'nao_lida': não se conclui nada (INT-R1-41).
   */
  async situacaoNoCanal(ig: IntegOD, orderId: string): Promise<SituacaoNoCanalOD> {
    const res = await this.req(ig, `/orders/${orderId}`, { method: 'GET' }).catch(() => null);
    if (!res) return 'nao_lida';
    if (res.status === 404) return 'expirado';
    if (!res.ok) return 'nao_lida';
    const j: any = await res.json().catch(() => null);
    return situacaoPeloUltimoEvento(j?.lastEvent);
  }

  // ===== Status back (kanban → marketplace) =====
  /**
   * `POST /orders/{id}/confirm` com o resultado CONFERIDO (INT-R1-41): antes qualquer resposta era engolida. Contrato (Open
   * Delivery 1.0.1 `confirmOrder` e a spec do Delivery Direto): corpo `{ createdAt, orderExternalCode }` (os dois obrigatórios
   * na spec oficial); 202 = aceito; 404 = pedido não encontrado/expirado; 422 = "Verifique se a instrução não foi enviada
   * anteriormente"; 400/401/403/503 = recusa ou indisponível. Nunca lança.
   */
  async confirmar(ig: IntegOD, orderId: string, orderExternalCode?: string): Promise<EnvioAoCanalOD> {
    let motivo = 'sem resposta do canal';
    const res = await this.req(ig, `/orders/${orderId}/confirm`, {
      method: 'POST',
      body: JSON.stringify({ createdAt: new Date().toISOString(), orderExternalCode }),
    }).catch((e: any) => {
      motivo = `sem resposta do canal (${String(e?.message ?? e).slice(0, 120)})`;
      return null;
    });
    if (!res) return { resultado: 'falhou', status: null, motivo };
    if (res.status >= 200 && res.status < 300) return { resultado: 'aceito', status: res.status, motivo: null };
    if (res.status === 404) return { resultado: 'inexistente', status: 404, motivo: 'o canal não tem mais o pedido (HTTP 404)' };
    return {
      resultado: 'falhou',
      status: res.status,
      motivo: res.status === 422 ? 'HTTP 422 — o canal diz que a instrução pode já ter sido enviada' : `HTTP ${res.status}`,
    };
  }

  /**
   * A obrigação de confirmar o pedido, guardada ANTES da confirmação de leitura (INT-R1-41, V147). Devolve o estado: `nova`,
   * `pendente` ou `encerrada` (o desfecho já conhecido — INT-R1-58: o CREATED reenviado não confirma de novo). `null` =
   * integração não achada.
   */
  guardarConfirmacao(ig: IntegOD, orderId: string, codigo: string | null, agora = Date.now()): Promise<EstadoDaConfirmacao | null> {
    return guardarConfirmacao(this.db, ig.id, orderId, codigo, agora);
  }

  /**
   * O detalhe do CREATED já diz que o pedido está confirmado no canal (o `lastEvent` CONFIRMED ou adiante — INT-R1-58): a
   * obrigação recém-guardada é ENCERRADA sem chamar o canal. O registro de envios diz o que aconteceu: a tentativa anterior
   * (pendente, sem resposta) chegou — "enviado"; sem tentativa nossa, nada saiu — "nao_enviado".
   */
  async encerrarPeloCanal(
    ig: IntegOD,
    orderId: string,
    pedidoId: string | null,
    estado: EstadoDaConfirmacao,
    agora = Date.now(),
  ): Promise<void> {
    await encerrarConfirmacao(this.db, ig.id, orderId, 'confirmado', agora);
    if (pedidoId)
      await gravarEnvio(this.db, {
        tenantId: ig.tenantId,
        pedidoId,
        destino: ig.canal,
        acao: 'confirm',
        resultado: estado === 'pendente' ? 'enviado' : 'nao_enviado',
        motivo: 'o canal já mostra o pedido confirmado — nada a enviar de novo',
      });
  }

  /**
   * UMA tentativa de cumprir a obrigação de confirmar (INT-R1-41): reserva a vez (a próxima já fica marcada — a falha não
   * precisa gravar nada), e então
   *  · o pedido não está no Regem ou foi cancelado aqui: a obrigação sai, sem chamar o canal;
   *  · da 2ª tentativa em diante (a anterior pode ter chegado ao canal sem resposta): o `lastEvent` decide antes — já
   *    confirmado (ou adiante) = feito; cancelado no canal = sai (o CANCELLED do polling cancela no Regem); 404 = sai com erro;
   *  · senão `POST /confirm`: 202 = feito; 404 = sai com erro; 422 = confere o `lastEvent` na hora; o resto fica para a
   *    próxima vez. Cada resultado vai ao registro de envios do pedido (o aviso de falhas do painel) e ao log.
   * Lança só se o banco falhar (a obrigação continua guardada e a próxima volta retoma).
   */
  async tentarConfirmar(
    ig: IntegOD,
    orderId: string,
    pedido: { id: string | null; status: string | null; codigo?: string | null } | null,
    agora = Date.now(),
  ): Promise<'confirmado' | 'pendente' | 'sem_efeito' | 'ocupado'> {
    const vez = await reservarConfirmacao(this.db, ig.id, orderId, agora);
    if (!vez) return 'ocupado';
    const curto = String(orderId).slice(0, 8);
    const registrar = (resultado: 'enviado' | 'falhou', motivo: string | null, httpStatus: number | null = null) =>
      pedido?.id ? gravarEnvio(this.db, { tenantId: ig.tenantId, pedidoId: pedido.id, destino: ig.canal, acao: 'confirm', resultado, motivo, httpStatus }) : undefined;
    if (!pedido?.id || pedido.status === 'cancelado') {
      await encerrarConfirmacao(this.db, ig.id, orderId, 'sem_efeito', agora);
      return 'sem_efeito';
    }
    const fechar = async (s: SituacaoNoCanalOD): Promise<'confirmado' | 'sem_efeito' | null> => {
      if (s === 'confirmado') {
        await encerrarConfirmacao(this.db, ig.id, orderId, 'confirmado', agora);
        await registrar('enviado', 'o canal já mostra o pedido confirmado');
        return 'confirmado';
      }
      if (s === 'cancelado') {
        await encerrarConfirmacao(this.db, ig.id, orderId, 'sem_efeito', agora);
        this.logger.warn(`pedido ${curto}: o canal já o mostra cancelado — a confirmação não é mais devida`);
        return 'sem_efeito';
      }
      if (s === 'expirado') {
        await encerrarConfirmacao(this.db, ig.id, orderId, 'sem_efeito', agora);
        await registrar('falhou', 'o canal não tem mais o pedido (HTTP 404) — confirmação não feita', 404);
        this.logger.error(`pedido ${curto}: o canal não tem mais o pedido (404) — a confirmação não foi feita (${vez.tentativas}ª tentativa)`);
        return 'sem_efeito';
      }
      return null;
    };
    if (vez.tentativas > 1) {
      const feito = await fechar(await this.situacaoNoCanal(ig, orderId));
      if (feito) return feito;
    }
    const r = await this.confirmar(ig, orderId, vez.codigo ?? pedido.codigo ?? undefined);
    if (r.resultado === 'aceito') {
      await encerrarConfirmacao(this.db, ig.id, orderId, 'confirmado', agora);
      await registrar('enviado', null, r.status);
      return 'confirmado';
    }
    if (r.resultado === 'inexistente') return (await fechar('expirado')) ?? 'sem_efeito';
    if (r.status === 422) {
      const feito = await fechar(await this.situacaoNoCanal(ig, orderId));
      if (feito) return feito;
    }
    await registrar('falhou', `${r.motivo ?? 'falhou'} — nova tentativa em ${Math.round(esperaDaConfirmacaoMs(vez.tentativas) / 1000)} s`, r.status);
    const texto = `pedido ${curto}: a confirmação ao canal falhou (${r.motivo ?? 'falhou'}; ${vez.tentativas}ª tentativa) — fica guardada e volta`;
    if (vez.tentativas === 5 || vez.tentativas % 30 === 0) this.logger.error(texto);
    else this.logger.warn(texto);
    return 'pendente';
  }

  /**
   * A ROTINA das confirmações pendentes (INT-R1-41; chamada pelo poller, SÓ na nuvem): as obrigações devidas desta loja, as
   * mais atrasadas primeiro, até `CONFIRMACOES_POR_VOLTA` (a espera no `where`). Devolve quantas foram confirmadas. A falha de
   * um pedido não para os outros (fica no log; a obrigação segue guardada).
   */
  async retomarConfirmacoes(ig: IntegOD, agora = Date.now()): Promise<number> {
    if (ehServidorLocal()) return 0;
    let feitas = 0;
    for (const l of await confirmacoesDevidas(this.db, ig.id, agora)) {
      try {
        const pedido = l.pedidoId ? { id: l.pedidoId, status: l.status, codigo: l.codigo ?? l.displayId } : null;
        if ((await this.tentarConfirmar(ig, l.orderId, pedido, agora)) === 'confirmado') feitas++;
      } catch (e: any) {
        this.logger.warn(`pedido ${l.orderId.slice(0, 8)}: a confirmação pendente não andou (${e?.message ?? e}) — volta na próxima`);
      }
    }
    return feitas;
  }

  async despachar(ig: IntegOD, orderId: string) {
    await this.req(ig, `/orders/${orderId}/dispatch`, { method: 'POST', body: '{}' }).catch(() => {});
  }

  /**
   * `POST /orders/{id}/requestCancellation` (INT-R1-47). O corpo pela spec: `reason`, `code` e `mode` OBRIGATÓRIOS (Open
   * Delivery 1.0.1 `RequestCancelled`, `required: ["reason", "code", "mode"]`; a spec do Delivery Direto também, com `mode`
   * AUTO | MANUAL — "Indica se a solicitação de cancelamento foi feita por um processo automático ou manual"). Antes ia sem
   * `mode` e com `code: 'OTHER'` (fora da lista) — o canal respondia 400 e o método terminava como se tivesse dado certo.
   * Agora `corpoDoCancelamentoOD` monta o corpo e devolve o RESULTADO: `true` só com 2xx (202 Accepted) — quem acompanha o
   * cancelamento (o registro de envios do pedido) vê a recusa com o HTTP.
   */
  async cancelar(ig: IntegOD, orderId: string, reason?: string, modo: ModoDoCancelamentoOD = 'MANUAL'): Promise<boolean> {
    const corpo = corpoDoCancelamentoOD(reason, modo);
    const res = await this.req(ig, `/orders/${orderId}/requestCancellation`, {
      method: 'POST',
      body: JSON.stringify(corpo),
    }).catch((e: any) => {
      this.logger.warn(`requestCancellation ${String(orderId).slice(0, 8)}: sem resposta (${e?.message ?? e})`);
      return null;
    });
    if (res && res.status >= 200 && res.status < 300) return true;
    if (res) this.logger.warn(`requestCancellation ${String(orderId).slice(0, 8)} respondeu HTTP ${res.status} (code ${corpo.code}, mode ${corpo.mode})`);
    return false;
  }
}

/**
 * O pedido de token pelo contrato de CADA provedor (INT-R1-57). O Delivery Direto publica `POST /oauth/token` com
 * `application/json` e o corpo `{ client_id, client_secret, grant_type: "client_credentials" }` (spec dele, `AccessToken`, os
 * três obrigatórios); antes ia como formulário e o simulador com o contrato respondia 415 — nenhuma consulta saía. A spec
 * oficial do Open Delivery (1.0.1, `requestBodies.Token`) usa `application/x-www-form-urlencoded`: vale para o canal genérico
 * (`open_delivery`, fora da matriz — ninguém o liga sem passar por ela).
 */
export function pedidoDoToken(ig: Pick<IntegOD, 'canal' | 'clientId' | 'clientSecret'>): { headers: Record<string, string>; body: string } {
  const campos = { client_id: ig.clientId, client_secret: ig.clientSecret, grant_type: 'client_credentials' };
  if (ig.canal === 'delivery_direto') return { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(campos) };
  return { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(campos).toString() };
}

/** O resultado de uma chamada ao canal Open Delivery que a loja manda (a confirmação). */
export type EnvioAoCanalOD = { resultado: 'aceito' | 'inexistente' | 'falhou'; status: number | null; motivo: string | null };

/** O que o `lastEvent` do detalhe diz do pedido. */
export type SituacaoNoCanalOD = 'aguardando' | 'confirmado' | 'cancelado' | 'expirado' | 'nao_lida';

/**
 * A lista OFICIAL do `lastEvent` (spec do Delivery Direto, `OrderDetails.lastEvent`): CREATED, CONFIRMED, DISPATCHED,
 * READY_FOR_PICKUP, PICKED_UP, DELIVERED, CONCLUDED, CANCELLED. Do CONFIRMED em diante a confirmação já aconteceu; CANCELLED
 * encerra; CREATED ainda espera a confirmação. Fora da lista ou ausente = 'nao_lida' (não se conclui nada).
 */
export function situacaoPeloUltimoEvento(ultimo: unknown): SituacaoNoCanalOD {
  const ev = typeof ultimo === 'string' ? ultimo.trim() : '';
  if (ev === 'CREATED') return 'aguardando';
  if (['CONFIRMED', 'DISPATCHED', 'READY_FOR_PICKUP', 'PICKED_UP', 'DELIVERED', 'CONCLUDED'].includes(ev)) return 'confirmado';
  if (ev === 'CANCELLED') return 'cancelado';
  return 'nao_lida';
}

/**
 * Os valores de `code` do cancelamento na lista OFICIAL do Open Delivery (`RequestCancelled.code`), iguais da 1.1.1 à 1.7.1
 * (a 1.0.x grafava RESTAURANT_WITHOUT_DELIVERY_MAN e "INTERNAL_DIFFICULTIES_OF THE RESTAURANT"; a 1.2.0 acrescentou
 * DELIVERY_PROBLEM, que fica de fora por não existir nas anteriores). NÃO há "OTHER". A página do Delivery Direto mostra, por
 * engano, a lista de veículos no `code` — qual lista a conta aceita é a confirmar com o provedor (sem pedido real até hoje).
 */
export const CODIGOS_DO_CANCELAMENTO_OD = [
  'SYSTEMIC_ISSUES',
  'DUPLICATE_APPLICATION',
  'UNAVAILABLE_ITEM',
  'RESTAURANT_WITHOUT_DELIVERY_PERSON',
  'OUTDATED_MENU',
  'ORDER_OUTSIDE_THE_DELIVERY_AREA',
  'BLOCKED_CUSTOMER',
  'OUTSIDE_DELIVERY_HOURS',
  'INTERNAL_DIFFICULTIES_OF_THE_RESTAURANT',
  'RISK_AREA',
] as const;
export type CodigoDoCancelamentoOD = (typeof CODIGOS_DO_CANCELAMENTO_OD)[number];

/** `mode` do cancelamento (lista oficial): AUTO = processo automático do sistema da loja; MANUAL = uma pessoa pediu. */
export const MODOS_DO_CANCELAMENTO_OD = ['AUTO', 'MANUAL'] as const;
export type ModoDoCancelamentoOD = (typeof MODOS_DO_CANCELAMENTO_OD)[number];

/**
 * O `code` pelo motivo escrito na loja (texto livre; o "(autorizado por …)" do painel não conta). Sem correspondência, a
 * dificuldade interna do restaurante — o código genérico da lista (não há "OTHER").
 */
export function codigoDoCancelamentoOD(motivo: string | null | undefined): CodigoDoCancelamentoOD {
  const t = String(motivo ?? '')
    .replace(/\(autorizado por [^)]*\)\s*$/i, '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
  if (/duplicad|repetid|em dobro|pedido igual/.test(t)) return 'DUPLICATE_APPLICATION';
  if (/fechad|fora do horario|horario de funcionamento|nao abrimos|encerramos/.test(t)) return 'OUTSIDE_DELIVERY_HOURS';
  if (/area de risco/.test(t)) return 'RISK_AREA';
  if (/fora da area|area de entrega|nao entregamos|muito longe|distancia/.test(t)) return 'ORDER_OUTSIDE_THE_DELIVERY_AREA';
  if (/entregador|motoboy|motoqueiro|sem entrega/.test(t)) return 'RESTAURANT_WITHOUT_DELIVERY_PERSON';
  if (/indisponi|em falta|acabou|esgot|sem estoque|falta de|nao temos/.test(t)) return 'UNAVAILABLE_ITEM';
  if (/cardapio|preco errado|desatualiz/.test(t)) return 'OUTDATED_MENU';
  if (/bloquead|fraude|golpe|trote/.test(t)) return 'BLOCKED_CUSTOMER';
  if (/sistema|falha tecnica|erro tecnico|instabilidade/.test(t)) return 'SYSTEMIC_ISSUES';
  return 'INTERNAL_DIFFICULTIES_OF_THE_RESTAURANT';
}

/** O corpo do `requestCancellation` (INT-R1-47): os três campos obrigatórios, `mode` só da lista (outro valor lança). */
export function corpoDoCancelamentoOD(
  motivo: string | null | undefined,
  modo: ModoDoCancelamentoOD,
): { reason: string; code: CodigoDoCancelamentoOD; mode: ModoDoCancelamentoOD } {
  if (!(MODOS_DO_CANCELAMENTO_OD as readonly string[]).includes(modo)) throw new Error(`modo de cancelamento fora da lista do Open Delivery: ${String(modo)}`);
  const reason = String(motivo ?? '').trim() || 'Cancelado pela loja';
  return { reason, code: codigoDoCancelamentoOD(reason), mode: modo };
}
