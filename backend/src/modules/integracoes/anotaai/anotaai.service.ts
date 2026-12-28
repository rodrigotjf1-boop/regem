import { createHash } from 'node:crypto';
import { BadRequestException, forwardRef, Inject, Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { and, eq, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { foraDaEmpresa } from '../../../db/pool-com-empresa';
import { integracao, pedidoExterno, atendimentoChamado } from '../../../db/schema';
import { DeliveryService } from '../../delivery/delivery.service';
import { agendamentoAnotaAi, idDoPedidoAnotaAi } from '../../delivery/adapters';
import { recusadoNoDiaFechado } from '../../../common/dia-fechado';
import { fetchExterno } from '../../../common/fetch-externo';
import { ehFalhaPassageira, RespostaRecusadaDoCanal } from '../../../common/falhas-do-poller';
import { tirarCancelPendente, VALIDADE_DO_CANCELADO_ANTES_MS } from '../cancel-pendente';
import { mesclarNoConfigDaIntegracao } from '../config-da-integracao';
import { atrasoDoStatus } from './anotaai-atraso';
import { desfechoDoAnotaAi, mensagemDoAnotaAi, recusouNoCorpo, type AcaoDoAnotaAi } from './anotaai-desfecho';
import { DesfechoNoCanal } from '../../delivery/pedido-envio';
import { CuidadosAnotaAiService } from '../../cuidados-anotaai/cuidados-anotaai.service';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Cliente da API de Pedidos da Anota Aí (api-parceiros.anota.ai). Auth = token da
// LOJA no header `Authorization` (obtido no Portal de Integração ao adicionar a
// loja). Recebe pedidos por POLLING (PING - LIST ORDERS a cada 30s) — igual ao
// Cardápio Web, então NÃO precisa de URL pública/túnel pra testar (roda local).
// Guardamos por integração (canal 'anotaai'):
//   token = token da loja (Authorization) · merchantId = ID da loja (Root)
//   clientId/clientSecret = credenciais da conta parceira (Portal) · config.seen = ids já ingeridos
const CANAL = 'anotaai';
const BASE = process.env.ANOTAAI_BASE_URL ?? 'https://api-parceiros.anota.ai/partnerauth';
// O cardápio (menu) fica em OUTRO domínio (api-menu), não no de pedidos (api-parceiros).
const MENU_BASE = process.env.ANOTAAI_MENU_URL ?? 'https://api-menu.anota.ai/partnerauth';

// Rotas CONFIRMADAS na doc (anota-ai.stoplight.io, API de Pedidos v1):
const EP_LIST = '/ping/list';
const EP_GET = (id: string) => `/ping/get/${id}`;
const EP_ACEITAR = (id: string) => `/order/accept/${id}`;
const EP_PRONTO = (id: string) => `/order/ready/${id}`;
const EP_FINALIZAR = (id: string) => `/order/finalize/${id}`; // "finalize", não "finish"
const EP_CANCELAR = (id: string) => `/order/cancel/${id}`; // body { justification }

/**
 * As situações (`check`) em que o Anota Aí JÁ ENCERROU o pedido: 4 = cancelado e 5 = negado (API de Pedidos v1,
 * anota-ai.stoplight.io; a lista inteira está no reflexo de `sincronizar`). Pedido que chega assim não é aceito (INT-R4-15).
 */
const CHECK_ENCERRADO = new Set([4, 5]);
/** 3 = finalizado: encerramento definitivo, como 4 e 5 — a leitura seguinte que diz outra coisa não o desfaz. */
const CHECK_FINALIZADO = 3;
/**
 * As situações (`check`) que o Regem conhece (API de Pedidos v1, guia legado do Anota Aí): -2 agendado, 0 em análise,
 * 1 em produção, 2 pronto para entrega, 3 finalizado, 4 cancelado, 5 negado, 6 o cliente pediu o cancelamento.
 */
const CHECKS_CONHECIDOS = new Set([-2, 0, 1, 2, 3, 4, 5, 6]);

/**
 * A SITUAÇÃO VIGENTE de um pedido novo (INT-R1-76, auditoria de Integrações R1 d8e23ffe): a lista e o detalhe, lido DEPOIS
 * — vale a leitura mais nova (V20). Antes só o cancelado/negado do detalhe passava por cima da lista: a lista em análise (0)
 * com o detalhe já finalizado (3) ou com o pedido de cancelamento (6) era ACEITA no Anota Aí, sem o reflexo da conclusão e
 * sem o caso da solicitação. Regras: o detalhe sem `check` (ausente, nulo, vazio) ou com um valor desconhecido não muda nada
 * (campo ausente nunca vale zero — V20/ERR-748); o cancelado/negado do detalhe vence sempre; o encerramento definitivo da
 * lista (finalizado, cancelado, negado) não volta por um detalhe que diga outra coisa; no resto, vale o detalhe.
 */
export function situacaoVigenteAnotaAi(daLista: number, doDetalhe: unknown): number {
  if (doDetalhe === null || doDetalhe === undefined || doDetalhe === '' || typeof doDetalhe === 'boolean') return daLista;
  const d = Number(doDetalhe);
  if (!Number.isInteger(d) || !CHECKS_CONHECIDOS.has(d)) return daLista;
  if (CHECK_ENCERRADO.has(d)) return d;
  if (CHECK_ENCERRADO.has(daLista) || daLista === CHECK_FINALIZADO) return daLista;
  return d;
}

/**
 * A resposta de uma ação no Anota Aí (aceitar, pronto, finalizar, cancelar) que veio 2xx (lateral da p.16 da auditoria de
 * Integrações R1 d8e23ffe): `success === false` EXPLÍCITO no corpo é recusa — com o motivo que o canal deu; o corpo sem o
 * campo (ou sem corpo, ou não JSON) segue como antes: o 2xx vale. Devolve o motivo da recusa, ou `null` quando valeu.
 */
export function recusaNoCorpoDoAnotaAi(corpo: unknown): string | null {
  // As duas grafias que o Anota Aí manda: `success` e `sucess` (a do "Esse pedido já foi cancelado", 22/12/2026).
  if (!recusouNoCorpo(corpo)) return null;
  const c = corpo as any;
  const motivo = [c.message, c.msg, c.error, c.info?.message].find((m) => typeof m === 'string' && m.trim());
  return String(motivo ?? JSON.stringify(c)).slice(0, 160);
}

/**
 * A volta que leu a lista mas não trouxe o detalhe de pedido(s) novo(s) (INT-R1-52): o canal respondeu, não com o que se
 * pediu — conta na MESMA sequência das falhas passageiras do poller (o nome do erro é o da `RespostaRecusadaDoCanal`), com o
 * HTTP mais recente do detalhe (0 = sem resposta). `pedidos` = os que ficaram de fora (voltam no próximo ciclo).
 */
export class LeituraIncompletaDoAnotaAi extends RespostaRecusadaDoCanal {
  constructor(readonly pedidos: Array<{ orderId: string; status: number | null; motivo: string }>) {
    super(
      `leitura incompleta do Anota Aí: o detalhe de ${pedidos.length} pedido(s) novo(s) não veio (${pedidos[0]?.motivo ?? 'indisponível'}) — voltam no próximo ciclo`,
      pedidos.find((p) => p.status != null)?.status ?? 0,
    );
  }
}

/**
 * A volta em que o cliente pediu o cancelamento (6) e o caso não foi aberto no Atendimento (INT-R1-85, auditoria de
 * Integrações R1 d8e23ffe): a falha é do Regem (a gravação), não do canal — o poller dá o erro na hora; o "Puxar agora" diz
 * que a solicitação não chegou ao Atendimento. `semDetalhe` = quantos pedidos novos também ficaram sem o detalhe nesta volta.
 */
export class SolicitacaoSemCasoDoAnotaAi extends Error {
  constructor(
    readonly pedidos: Array<{ orderId: string; motivo: string }>,
    readonly semDetalhe = 0,
  ) {
    super(
      `${pedidos.length} solicitação(ões) de cancelamento do Anota Aí sem o caso aberto no Atendimento neste ciclo ` +
        `(${pedidos[0]?.orderId.slice(0, 8)}: ${pedidos[0]?.motivo}) — tenta no próximo ciclo` +
        (semDetalhe ? `; mais ${semDetalhe} pedido(s) novo(s) sem o detalhe` : ''),
    );
    this.name = 'SolicitacaoSemCasoDoAnotaAi';
  }
}

export interface IntegAnota {
  id: string;
  tenantId: string;
  unidadeId: string | null;
  token: string;
  lojaId: string | null;
  config: any;
}

@Injectable()
export class AnotaAiService {
  private readonly logger = new Logger('AnotaAi');
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(forwardRef(() => DeliveryService))
    private readonly delivery: DeliveryService,
    private readonly events: EventEmitter2,
    // O endereço que parece fora da área (mig 652): o aviso na cozinha e o caso, na loja que ligou.
    @Optional() private readonly cuidados?: CuidadosAnotaAiService,
  ) {}

  private mapRow(r: any): IntegAnota | null {
    if (!r || !r.token) return null;
    return {
      id: r.id,
      tenantId: r.tenantId,
      unidadeId: r.unidadeId ?? null,
      token: (r.token as string).trim(),
      lojaId: r.merchantId ?? null,
      config: r.config ?? {},
    };
  }

  // Grava SÓ as chaves dadas na configuração, mesclando no banco (ERR-475): o fim do ciclo regravava a cópia inteira e
  // devolvia o pedido de integração a "pendente" depois de a distribuição concluí-lo no console. Devolve o config.
  private gravarNoConfig(
    id: string,
    parcial: Record<string, unknown>,
    opcoes?: Parameters<typeof mesclarNoConfigDaIntegracao>[3],
  ): Promise<Record<string, any> | null> {
    return mesclarNoConfigDaIntegracao(this.db, id, parcial, opcoes);
  }

  async integracaoDoTenant(tenantId: string): Promise<IntegAnota | null> {
    const [r] = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, CANAL), eq(integracao.ativo, true)));
    return this.mapRow(r);
  }

  async integracoesAtivas(): Promise<IntegAnota[]> {
    const rows = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.canal, CANAL), eq(integracao.ativo, true)));
    return rows.map((r) => this.mapRow(r)).filter((x): x is IntegAnota => !!x);
  }

  private async req(ig: IntegAnota, path: string, init: RequestInit = {}): Promise<Response> {
    return fetchExterno(`${BASE}${path}`, {
      ...init,
      headers: { Authorization: ig.token, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    });
  }

  // PING - GET ORDER → objeto do pedido (dentro de info). `diag` (opcional) recebe o porquê de não ter vindo — o HTTP ou a
  // falha de transporte — para quem precisa contar a falha por pedido (INT-R1-52).
  async pedido(ig: IntegAnota, orderId: string, diag?: { status?: number | null; motivo?: string }): Promise<any | null> {
    const res = await this.req(ig, EP_GET(orderId), { method: 'GET' }).catch((e: any) => {
      if (diag) diag.motivo = `sem resposta (${String(e?.message ?? e).slice(0, 80)})`;
      return null;
    });
    if (!res) return null;
    if (!res.ok) {
      if (diag) Object.assign(diag, { status: res.status, motivo: `HTTP ${res.status}` });
      return null;
    }
    const j: any = await res.json().catch(() => null);
    if (!j?.info && diag) Object.assign(diag, { status: res.status, motivo: 'resposta sem o pedido' });
    return j?.info ?? null;
  }

  // PING - LIST ORDERS → [{ _id, check, from, ... }]. excludeIfood=1 (não traz
  // pedidos de origem iFood — esses vêm pelo conector iFood direto, evita duplicar).
  //
  // A VARREDURA (INT-R4-04, auditoria de Integrações, rodada 4): sem ela, cada ciclo lia SEMPRE as páginas 1 a 4 — na
  // retomada com 101 pedidos do dia, o 101º (página 5) nunca entrava em consulta nenhuma: zero registros e zero aceites. Com
  // `varredura`, o ciclo lê a página 1 (os mais novos, sempre) e mais `paginas - 1` a partir de `varredura.aPartirDe`, e diz
  // em `varredura.seguinte` de onde o próximo ciclo continua: a página seguinte à última lida, a 2 de novo quando a lista
  // acabou (página vazia ou com menos de 25), ou a MESMA página quando ela falhou. Uma lista de N páginas é percorrida inteira
  // em ⌈(N − 1) / (paginas − 1)⌉ ciclos (30 s cada). Sem `varredura`, as páginas 1 a `paginas`, como antes.
  //
  // INT-R4-10 (auditoria de Integrações, rodada 4): a página que falha (rede, HTTP não-2xx, 200 sem `info.docs`) fica em
  // `leitura.falha` — antes era só um aviso e um `break`, a volta "dava certo" com a lista vazia e o poller nunca alertava.
  // As páginas válidas antes dela seguem na lista (quem chama trata o que veio e depois informa a falha).
  async listar(
    ig: IntegAnota,
    paginas = 4,
    varredura?: { aPartirDe: number; seguinte?: number },
    leitura: { falha?: unknown } = {},
  ): Promise<any[]> {
    // A LIST paginа (~25/página). Puxamos algumas páginas para reverificar também
    // os pedidos ATIVOS mais antigos (não só os 25 recentes) — assim, ao reabrir o
    // backend, o status de todo pedido ainda aberto na Anota Aí é reconciliado.
    const todos: any[] = [];
    const vistos = new Set<string>();
    const inicio = varredura ? Math.max(2, Math.floor(Number(varredura.aPartirDe)) || 2) : 2;
    const ordem = [1, ...Array.from({ length: Math.max(0, paginas - 1) }, (_, i) => inicio + i)];
    for (const p of ordem) {
      const res = await this.req(ig, `${EP_LIST}?currentpage=${p}&excludeIfood=1`, { method: 'GET' }).catch((e) => {
        leitura.falha = e;
        return null;
      });
      if (!res || !res.ok) {
        const body = res ? await res.text().catch(() => '') : '';
        this.logger.warn(`listar p${p} ${res?.status ?? 'ERR'}: ${body.slice(0, 150)}`);
        if (res) leitura.falha = new RespostaRecusadaDoCanal(`a lista do Anota Aí (página ${p}) respondeu HTTP ${res.status}`, res.status);
        // A página da continuação que falhou é relida no próximo ciclo (a 1ª falhando: a continuação fica onde estava).
        if (varredura) varredura.seguinte = p === 1 ? inicio : p;
        break;
      }
      const j: any = await res.json().catch(() => ({}));
      if (!Array.isArray(j?.info?.docs)) {
        leitura.falha = new RespostaRecusadaDoCanal(`a lista do Anota Aí (página ${p}) veio sem a lista de pedidos`, res.status);
        // Também é falha da página: a continuação a relê no próximo ciclo (junção do INT-R4-04 com o INT-R4-10).
        if (varredura) varredura.seguinte = p === 1 ? inicio : p;
        break;
      }
      const docs: any[] = j?.info?.docs ?? [];
      for (const d of docs) {
        const id = String(d._id ?? d.id ?? '');
        if (id && !vistos.has(id)) { vistos.add(id); todos.push(d); }
      }
      // Página vazia ou com menos que o tamanho cheio: a lista acabou — a próxima varredura recomeça da página 2.
      if (docs.length < 25) {
        if (varredura) varredura.seguinte = 2;
        break;
      }
      if (varredura) varredura.seguinte = p === 1 ? inicio : p + 1;
    }
    return todos;
  }

  // ===== Status back (kanban → Anota Aí) — rotas confirmadas na doc. =====
  // `doStatus` (pronto, finalizar, cancelar): a resposta que NÃO é falha do envio volta como `DesfechoNoCanal` — o pedido já
  // estava finalizado/cancelado lá, ou o 410 (`anotaai-desfecho.ts`; pedido do dono, 22/12/2026). O aceite (do poller) segue
  // verdadeiro/falso.
  private async acao(ig: IntegAnota, path: string, body = '{}', doStatus?: AcaoDoAnotaAi): Promise<boolean | DesfechoNoCanal> {
    const res = await this.req(ig, path, { method: 'POST', body }).catch(() => null);
    if (!res) {
      this.logger.warn(`acao ${path} ERR`);
      return false;
    }
    const corpo = await res.json().catch(() => null);
    if (res.ok) {
      // HTTP 2xx com `success: false` explícito é recusa (lateral da p.16, d8e23ffe): antes contava como feito. Sem o campo,
      // como antes (o 2xx vale). O contrato v1 usar essa resposta para recusar fica a confirmar com o Anota Aí.
      const recusa = recusaNoCorpoDoAnotaAi(corpo);
      if (recusa === null) return true;
      const desfecho = doStatus ? desfechoDoAnotaAi(doStatus, res.status, mensagemDoAnotaAi(corpo)) : null;
      if (desfecho) return new DesfechoNoCanal(desfecho.resultado, desfecho.motivo);
      this.logger.warn(`acao ${path} recusada pelo Anota Aí (HTTP ${res.status}, success=false): ${recusa}`);
      return false;
    }
    const desfecho = doStatus ? desfechoDoAnotaAi(doStatus, res.status, mensagemDoAnotaAi(corpo)) : null;
    if (desfecho) return new DesfechoNoCanal(desfecho.resultado, desfecho.motivo);
    this.logger.warn(`acao ${path} ${res.status}`);
    return false;
  }
  async aceitar(ig: IntegAnota, id: string): Promise<boolean> {
    return (await this.acao(ig, EP_ACEITAR(id))) === true;
  }
  async pronto(ig: IntegAnota, id: string) {
    return this.acao(ig, EP_PRONTO(id), '{}', 'ready');
  }
  async finalizar(ig: IntegAnota, id: string) {
    return this.acao(ig, EP_FINALIZAR(id), '{}', 'finalizar');
  }
  // Cancelar exige body { justification }.
  async cancelar(ig: IntegAnota, id: string, justification?: string) {
    return this.acao(ig, EP_CANCELAR(id), JSON.stringify({ justification: justification || 'Cancelado pela loja' }), 'cancel');
  }

  private async unidadeDestino(tenantId: string, unidadeIg: string | null): Promise<string | null> {
    if (unidadeIg) return unidadeIg;
    const r: any = await this.db.execute(sql`
      select id from unidade where tenant_id = ${tenantId} and deleted_at is null
      order by (tipo = 'matriz') desc, created_at asc limit 1`);
    return (r?.rows ?? r)?.[0]?.id ?? null;
  }

  // ===== Poller: puxa a lista, ingere os NOVOS (por externalId), auto-aceita. =====
  // Idempotente: usa config.seen (últimos ~500 ids) pra não re-processar. Pedidos
  // cancelados/negados (check 4/5) refletem localmente. Pedido de mesa agrupado
  // (from='table-merged') é ignorado por ora (as ações exigem o orderId original).
  async sincronizar(tenantId: string, agora: number = Date.now()): Promise<number> {
    const ig = await this.integracaoDoTenant(tenantId);
    if (!ig) return 0;
    const unidadeId = await this.unidadeDestino(tenantId, ig.unidadeId);
    const leitura: { falha?: unknown } = {}; // INT-R4-10: a falha da lista sai no fim, depois de tratar as páginas válidas
    // A continuação da varredura por integração (INT-R4-04): de onde este ciclo segue depois da página 1. Fora de 2…1000
    // (ausente, ilegível) → a página 2.
    const guardada = Math.floor(Number(ig.config?.paginaSeguinte));
    const varredura: { aPartirDe: number; seguinte?: number } = { aPartirDe: guardada >= 2 && guardada <= 1000 ? guardada : 2 };
    const docs = await this.listar(ig, 4, varredura, leitura);
    const seen: string[] = Array.isArray(ig.config?.seen) ? ig.config.seen : [];
    const seenSet = new Set(seen);
    // A LEITURA INCOMPLETA (INT-R1-52, auditoria de Integrações R1 refeita, 03/12/2026): o pedido NOVO que a lista trouxe e que
    // não entrou neste ciclo — o detalhe não veio, ou a gravação falhou. Antes o `continue` era calado: 12 ciclos com a lista
    // 200 e o detalhe 503 davam zero entradas e 12 "ciclos bem-sucedidos", com a "última consulta" andando. Agora cada falha é
    // anotada por pedido e, no fim (depois de gravar o que foi tratado), a volta LANÇA: o poller conta na sequência (o erro
    // dos 5 min) e o "puxar agora" diz que a leitura veio incompleta.
    const semDetalhe: Array<{ orderId: string; status: number | null; motivo: string }> = [];
    const naoGravados: Array<{ orderId: string; motivo: string }> = [];
    // A solicitação de cancelamento (6) cujo caso não foi aberto agora (INT-R1-85): pendente, a volta não é "completa".
    const semCaso: Array<{ orderId: string; motivo: string }> = [];
    // Os pedidos que a loja RECUSOU no dia fechado e que a Anota Aí ainda não mostrou encerrados (ERR-1939): nenhum dos dois aceites
    // abaixo vale para eles. Vêm com a integração (sem consulta a mais) e valem mesmo com a recusa desligada depois.
    const recusas: Record<string, any> = ig.config?.pendingCancels ?? {};
    let n = 0;
    for (const d of docs) {
      const orderId = String(d._id ?? d.id ?? '');
      if (!orderId) continue;
      if (String(d.from ?? '') === 'table-merged') continue; // ação exige orderId original
      let check = Number(d.check);
      const eraNovo = !seenSet.has(orderId);
      try {
        // 1) Ingere se for NOVO. Aceita só quem está EM ANÁLISE (check 0) ou
        //    agendado (-2) — senão o accept dá 400 (pedido já avançado).
        let raw: any = null;
        if (!seenSet.has(orderId)) {
          const diag: { status?: number | null; motivo?: string } = {};
          raw = await this.pedido(ig, orderId, diag);
          if (!raw) {
            // Detalhe indisponível: não marca como visto → tenta no próximo ciclo; a falha fica anotada (INT-R1-52).
            semDetalhe.push({ orderId, status: diag.status ?? null, motivo: diag.motivo ?? 'detalhe indisponível' });
            this.logger.warn(`pedido ${orderId.slice(0, 8)}: o detalhe não veio (${diag.motivo ?? 'indisponível'}) — tenta no próximo ciclo`);
            continue;
          }
          // A IDENTIDADE DO DETALHE (INT-R1-65): a consulta de A que devolvia 200 com o pedido B (ou com o corpo vazio) gravava
          // B — ou um pedido sem identidade — e o ciclo aceitava A na Anota Aí e o marcava como visto: A nunca mais entrava. Agora
          // o detalhe só vale com o id IGUAL ao que a lista trouxe (o MESMO id que o adaptador grava, `idDoPedidoAnotaAi`); a
          // divergência é leitura incompleta deste pedido — não grava, não aceita, não vira visto, volta no próximo ciclo.
          const doDetalhe = idDoPedidoAnotaAi(raw);
          if (doDetalhe !== orderId) {
            const motivo = doDetalhe ? `o detalhe veio de outro pedido (${doDetalhe.slice(0, 8)})` : 'o detalhe veio sem o id do pedido';
            semDetalhe.push({ orderId, status: diag.status ?? 200, motivo });
            this.logger.warn(`pedido ${orderId.slice(0, 8)}: ${motivo} — não gravado, tenta no próximo ciclo`);
            continue;
          }
          // O PEDIDO QUE JÁ CHEGA ENCERRADO (INT-R4-15, auditoria de Integrações, rodada 4): a lista ou o detalhe — lido
          // depois, o retrato mais novo — já dizem cancelado (4) ou negado (5). Antes ele entrava com o aceite automático: a
          // venda abria e a cozinha recebia o pedido, e só depois o reflexo abaixo o cancelava. Agora entra SEM o aceite
          // automático, não é aceito na Anota Aí, e o cancelamento abaixo vale para ele antes de qualquer efeito da venda.
          // INT-R1-76 (d8e23ffe): a situação do DETALHE vale para TUDO o que vem abaixo (aceite, venda, reflexo e o caso da
          // solicitação de cancelamento), não só o cancelado/negado — a lista em análise (0) com o detalhe já finalizado (3)
          // ou com o pedido de cancelamento (6) não é mais aceita no Anota Aí.
          check = situacaoVigenteAnotaAi(check, raw?.check);
          const encerrado = CHECK_ENCERRADO.has(check);
          // Grava PRIMEIRO. Só depois marca como visto e aceita na Anota Aí. Antes marcava
          // antes, engolia o erro do ingest e aceitava: numa falha passageira do banco o
          // cliente via o pedido ACEITO e a loja nunca o recebia (ERR-061). O ingest já é
          // idempotente (índice único) — duplicado não lança; erro aqui é falha real.
          const gravado: any = await this.delivery.ingest(tenantId, unidadeId, CANAL, raw, {
            taxaEntrega: Number(raw?.deliveryFee) || 0,
            agendamento: agendamentoAnotaAi(raw) ?? undefined,
            ...(encerrado
              ? { naoAutoAceitar: true }
              : {
                  // Entre a gravação e o aceite, o aviso do endereço chega à cozinha junto com o pedido. Nunca segura o aceite (false).
                  antesDoAceite: async (row) => {
                    await this.cuidados?.aoEntrar(
                      (evento, dado) => this.events.emit(evento, dado),
                      { ...row, raw },
                      () => this.delivery.travaValeNaLoja(tenantId, unidadeId),
                    );
                    return false;
                  },
                }),
            // Perguntado só no pedido que a loja recusaria pelo dia fechado (ERR-1939): só se recusa o que ainda espera o aceite.
            canalJaDecidiu: async () => check !== 0 && check !== -2,
          });
          // Só aceita e marca como visto o MESMO pedido que a gravação confirmou (INT-R1-65): sem a linha gravada com este id,
          // é falha da gravação — não vira visto e volta no próximo ciclo.
          if (String(gravado?.externalId ?? '') !== orderId)
            throw new Error(`a gravação não confirmou o pedido ${orderId.slice(0, 8)} (gravou ${String(gravado?.externalId ?? 'nada').slice(0, 8)})`);
          seenSet.add(orderId);
          // O recusado no dia fechado nunca é aceito: o `ingest` já mandou, ou deixou guardado, o cancelamento dele (ERR-1939).
          if ((check === 0 || check === -2) && !recusadoNoDiaFechado(gravado)) await this.aceitar(ig, orderId);
          n++;
        } else if (recusas[orderId]) {
          await this.seguirARecusa(ig, orderId, recusas[orderId], check, agora);
        } else if (check === 0 || check === -2) {
          // JÁ GRAVADO e a Anota Aí ainda o mostra EM ANÁLISE: o aceite de antes não pegou (rede, 5xx). INT-R1-15 (auditoria
          // de Integrações, 28/11/2026): o "visto" era a deduplicação do pedido E da confirmação — depois da 1ª falha o
          // aceite nunca mais era tentado e o pedido vencia lá. Agora a confirmação pendente se repete a cada ciclo
          // enquanto a lista disser 0/-2 (o pedido já está no Regem: a ordem "grava antes de confirmar" segue valendo).
          if (!(await this.aceitar(ig, orderId))) this.logger.warn(`pedido ${orderId.slice(0, 8)}: aceite na Anota Aí ainda pendente — tenta no próximo ciclo`);
        }
        // 2) Reflete o status vindo DA Anota Aí (bidirecional; vale p/ já ingeridos).
        //    A Anota Aí só expõe o `check` numérico (a LIST não traz status textual):
        //    1 = EM PRODUÇÃO · 2 = "PRONTOS PARA ENTREGA" · 3 = finalizado · 4 = cancelado ·
        //    5 = negado · 6 = CLIENTE PEDIU CANCELAMENTO (loja aprova → sino).
        //    Check 2 → 'pronto', NUNCA 'despachado' (ERR-1885, 22/12/2026): o "pronto" do KDS do Regem vai ao Anota Aí
        //    (`/order/ready`), o Anota Aí passa o pedido a 2 e a leitura seguinte trazia esse eco como "Em rota" — sem
        //    entregador e sem o "Quem leva?" (AE-1: o pedido a receber só sai com um entregador). O Anota Aí não tem
        //    situação de "saiu para entrega": quem diz que saiu é o despacho no Regem (Painel ou KDS de despacho).
        let alvo: 'pronto' | 'despachado' | 'concluido' | 'cancelado' | null = null;
        if (check === 6) {
          // Não auto-cancela: abre um chamado no sino p/ a loja aceitar/recusar.
          // A falha não some (INT-R1-85, d8e23ffe): antes o `.catch(() => {})` engolia a gravação que falhou e a volta
          // terminava "bem-sucedida", com a "última consulta" andando e a solicitação do cliente fora da fila. Agora fica
          // anotada por pedido: a volta trata os outros, não anda a "última consulta" e termina com o erro no fim; o próximo
          // ciclo tenta de novo (a abertura é idempotente — INT-R1-84).
          try {
            await this.abrirChamadoCancelamento(tenantId, unidadeId, orderId);
          } catch (e: any) {
            semCaso.push({ orderId, motivo: String(e?.message ?? e).slice(0, 120) });
            this.logger.warn(`pedido ${orderId.slice(0, 8)}: o caso da solicitação de cancelamento não foi aberto (${e?.message ?? e}) — tenta no próximo ciclo`);
          }
        } else if (check === 4 || check === 5) alvo = 'cancelado';
        else if (check === 3) alvo = 'concluido';
        else if (check === 2) alvo = 'pronto';
        // A partir de "aceito na Anota Aí" (check ≥ 1), garante que o pedido está
        // MATERIALIZADO localmente (vira 'confirmado' = coluna Produção). Sem isso o
        // pedido fica preso em "Em análise" e parece que "não atualiza".
        // A VENDA ANTES DO STATUS (V20 ampliada; o mesmo defeito do INT-R1-02 no iFood): se a materialização falhou, o
        // pedido segue "novo" e o reflexo deste ciclo NÃO anda — antes o erro era engolido e o reflexo levava o pedido a
        // "despachado"/"concluído" sem venda. A lista da Anota Aí traz o mesmo `check` no próximo ciclo: tenta de novo.
        if (check >= 1 && check <= 3 && (await this.materializarSeNovo(tenantId, orderId)) === 'falhou') {
          this.logger.warn(`pedido ${orderId.slice(0, 8)}: a venda não nasceu — o status da Anota Aí espera o próximo ciclo`);
          continue;
        }
        if (alvo) {
          const feito = await this.delivery.refletirStatusExterno(tenantId, CANAL, orderId, alvo);
          if (feito === 'aplicado') await this.medirAtrasoDoStatus(ig, unidadeId, orderId, alvo, d);
        }
      } catch (e: any) {
        this.logger.warn(`pedido ${orderId}: ${e?.message ?? e}`);
        // O pedido NOVO que não chegou a ser gravado (não virou "visto") é leitura incompleta (INT-R1-52).
        if (eraNovo && !seenSet.has(orderId)) naoGravados.push({ orderId, motivo: String(e?.message ?? e).slice(0, 120) });
      }
    }
    // A recusa que a lista não traz mais há 2 dias sai: não há o que mandar de novo, nem o que aceitar por engano.
    for (const [id, recusa] of Object.entries(recusas)) {
      if (Number(recusa?.naoAntesDe) > agora - VALIDADE_DO_CANCELADO_ANTES_MS || docs.some((d) => String(d._id ?? d.id ?? '') === id)) continue;
      await tirarCancelPendente(this.db, ig.id, id).catch((e: any) => this.logger.warn(`recusa antiga ${id.slice(0, 8)} não saiu da fila: ${e?.message ?? e}`));
    }
    // Persiste os últimos 500 ids vistos.
    const novoSeen = Array.from(seenSet).slice(-500);
    const incompleta = semDetalhe.length + naoGravados.length + semCaso.length > 0;
    // Só as chaves do ciclo: a cópia `ig` é do começo, e a distribuição pode ter concluído o pedido de integração no meio.
    // A "última consulta" só com a lista lida inteira (INT-R4-10) E todos os pedidos novos dela gravados (INT-R1-52); sem
    // página válida nenhuma, nada a gravar. A continuação (INT-R4-04) e os vistos andam com o que foi tratado (V147) — a
    // retomada do que entrou é preservada; o que falhou não vira visto e volta no próximo ciclo.
    if (docs.length || !leitura.falha)
      await this.gravarNoConfig(ig.id, {
        seen: novoSeen,
        ...(leitura.falha || incompleta ? {} : { lastPollAt: new Date().toISOString() }),
        ...(varredura.seguinte != null ? { paginaSeguinte: varredura.seguinte } : {}),
      });
    if (n) this.logger.log(`tenant ${tenantId}: ${n} pedido(s) novo(s)`);
    // A volta sem leitura válida LANÇA (o poller conta na sequência e dá o erro dos 5 min; o "puxar agora" mostra a falha).
    if (leitura.falha) throw leitura.falha;
    // A gravação que falhou é do Regem (banco, código), não do canal: o erro de sempre, na hora (INT-R1-52).
    if (naoGravados.length)
      throw new Error(
        `${naoGravados.length} pedido(s) novo(s) do Anota Aí não foram gravados neste ciclo (${naoGravados[0].orderId.slice(0, 8)}: ${naoGravados[0].motivo})` +
          (semDetalhe.length ? `; mais ${semDetalhe.length} sem o detalhe` : '') +
          (semCaso.length ? `; mais ${semCaso.length} solicitação(ões) de cancelamento sem o caso aberto` : ''),
      );
    // O caso da solicitação de cancelamento que não foi aberto (INT-R1-85): também é do Regem — o erro de sempre, na hora.
    if (semCaso.length) throw new SolicitacaoSemCasoDoAnotaAi(semCaso, semDetalhe.length);
    if (semDetalhe.length) throw new LeituraIncompletaDoAnotaAi(semDetalhe);
    return n;
  }

  /**
   * O PEDIDO QUE A LOJA RECUSOU NO DIA FECHADO (ERR-1939) e a Anota Aí ainda traz na lista. No Regem ele nasceu cancelado; enquanto
   * ela o mostrar por decidir, o cancelamento vai de novo a cada ciclo, como o aceite pendente — a Anota Aí responde "já foi
   * cancelado" ao repetido. A guarda só sai quando a LISTA mostra o fim: tirada no "cancelou" da resposta, a lista atrasada (0)
   * levaria ao aceite do pedido recusado. O que alguém aceitou lá antes de a recusa chegar não é cancelado: quem decide é a equipe.
   */
  private async seguirARecusa(ig: IntegAnota, orderId: string, recusa: any, check: number, agora: number): Promise<void> {
    if (!CHECKS_CONHECIDOS.has(check)) return; // a lista não disse a situação: não se sabe, espera a próxima
    if (check === 0 || check === -2 || check === 6) {
      if (Number(recusa?.naoAntesDe) > agora) return; // a entrada do pedido ainda está mandando
      const r = await this.cancelar(ig, orderId, recusa?.motivo);
      if (r !== true && !(r instanceof DesfechoNoCanal && r.resultado === 'enviado'))
        this.logger.warn(`pedido ${orderId.slice(0, 8)}: a recusa do dia fechado ainda não chegou à Anota Aí — tenta no próximo ciclo`);
      return;
    }
    await tirarCancelPendente(this.db, ig.id, orderId);
    if (!CHECK_ENCERRADO.has(check))
      this.logger.warn(`pedido ${orderId.slice(0, 8)}: recusado no Regem pelo dia fechado, mas a Anota Aí o mostra aceito (situação ${check}) — conferir com a loja`);
  }

  /**
   * Quanto o Regem demorou para ver a mudança de status, pela hora do próprio Anota Aí (`updatedAt`). SÓ MEDE: nenhum horário
   * do pedido muda, porque a API não documenta o que esse campo significa. Vai à telemetria da distribuição, uma linha por
   * status e faixa de atraso, sem dado do pedido. Nunca derruba a rotina.
   */
  async medirAtrasoDoStatus(ig: IntegAnota, unidadeId: string | null, orderId: string, alvo: string, doc: any): Promise<void> {
    try {
      const vistoEm = new Date();
      const noCanal = doc?.updatedAt ?? (await this.pedido(ig, orderId))?.updatedAt;
      const medida = atrasoDoStatus(noCanal, vistoEm);
      if (!medida) return;
      const hash = createHash('sha256').update(`anotaai|status|${alvo}|${medida.faixa}`).digest('hex');
      const contexto = { alvo, faixa: medida.faixa, ultimoAtrasoSegundos: medida.segundos };
      await this.db.execute(sql`
        insert into telemetria_evento (tenant_id, unidade_id, origem, nivel, tipo, mensagem, hash, contexto, resolvido)
        values (${ig.tenantId}, ${unidadeId}, 'anotaai', 'info', 'status_atraso',
                ${`Status "${alvo}" do Anota Aí visto em ${medida.faixa}`}, ${hash}, ${JSON.stringify(contexto)}::jsonb, true)
        on conflict (coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), hash) do update
          set ocorrencias = telemetria_evento.ocorrencias + 1, ultimo_em = now(), contexto = excluded.contexto`);
    } catch (e: any) {
      this.logger.warn(`medida do atraso do status não gravada: ${e?.message ?? e}`);
    }
  }

  // Materializa (aceita) o pedido localmente se ainda estiver 'novo' — o Anota Aí já
  // aceitou do lado dele, então aqui só criamos a venda + produção e movemos para
  // 'confirmado' (Produção). `aceitar` não manda status-back p/ Anota Aí (só CW/iFood/
  // Food99). Idempotente (só age em 'novo'). Mesma regra do iFood: com o servidor da loja
  // LIGADO, quem aceita é ele — antes a nuvem aceitava aqui ~30 s depois, o pedido descia já
  // aceito e não saía no papel, ou os dois aceitavam e a venda ficava em DOBRO (ERR-251).
  private async materializarSeNovo(tenantId: string, orderId: string) {
    // Erro inesperado (banco fora) também é "a venda não nasceu": devolve 'falhou' em vez de seguir.
    const r = await this.delivery.materializarSeNovoExterno(tenantId, CANAL, orderId).catch((e: any) => {
      this.logger.warn(`materializar ${orderId.slice(0, 8)}: ${e?.message ?? e}`);
      return 'falhou' as const;
    });
    if (r === 'nao-encontrado') this.logger.warn(`materializar: pedido ${orderId.slice(0, 8)} não encontrado (externalId?)`);
    return r;
  }

  // Cliente pediu cancelamento na Anota Aí (check 6): abre um chamado no SINO
  // (atendimento tipo 'cancelamento') com o telefone de quem pediu, para a loja
  // aceitar (cancela de fato + status-back) ou recusar. Idempotente por pedido.
  //
  // UMA abertura por solicitação (INT-R1-84, auditoria de Integrações R1 d8e23ffe): o "já existe?" e a gravação eram duas
  // instruções soltas — o "Puxar agora" e a rotina dos 30 s liam os dois "não há caso" antes de qualquer gravação e abriam DOIS
  // chamados para a mesma decisão do cliente. Agora a conferência e a gravação vão numa transação com a linha do PEDIDO
  // travada (`for update`): a segunda espera a primeira e vê o caso dela. Sem índice único: `atendimento_chamado` sincroniza
  // nos dois sentidos (V24). O aviso em tempo real sai depois do commit (V167) e só da gravação que de fato abriu o caso.
  // LANÇA a falha (INT-R1-85): quem chama anota e termina a volta como leitura incompleta.
  private async abrirChamadoCancelamento(
    tenantId: string,
    unidadeId: string | null,
    orderId: string,
  ): Promise<'aberto' | 'ja_aberto' | 'sem_pedido'> {
    const r = await this.db.transaction(async (tx) => {
      const [ped] = await tx
        .select({
          id: pedidoExterno.id,
          numero: pedidoExterno.numero,
          clienteNome: pedidoExterno.clienteNome,
          clienteTelefone: pedidoExterno.clienteTelefone,
          status: pedidoExterno.status,
        })
        .from(pedidoExterno)
        .where(and(eq(pedidoExterno.tenantId, tenantId), eq(pedidoExterno.canal, CANAL), eq(pedidoExterno.externalId, orderId)))
        .for('update');
      if (!ped || ped.status === 'cancelado' || ped.status === 'concluido') return { feito: 'sem_pedido' as const };
      // Já existe um chamado aberto para este pedido? Não duplica a cada poll.
      const [ex] = await tx
        .select({ id: atendimentoChamado.id })
        .from(atendimentoChamado)
        .where(
          and(
            eq(atendimentoChamado.tenantId, tenantId),
            eq(atendimentoChamado.pedidoId, ped.id),
            eq(atendimentoChamado.tipo, 'cancelamento'),
            eq(atendimentoChamado.status, 'aberto'),
          ),
        );
      if (ex) return { feito: 'ja_aberto' as const };
      const [row] = await tx
        .insert(atendimentoChamado)
        .values({
          tenantId,
          unidadeId: unidadeId ?? null,
          tipo: 'cancelamento',
          cliente: ped.clienteNome ?? null,
          telefone: ped.clienteTelefone ?? null,
          pedidoNumero: ped.numero != null ? String(ped.numero) : null,
          pedidoId: ped.id,
          mensagem: 'Cliente pediu cancelamento na Anota Aí',
          canal: 'anotaai',
        })
        .returning();
      return { feito: 'aberto' as const, row, numero: ped.numero };
    });
    if (r.feito === 'aberto') {
      this.events.emit('atendimento.novo', { tenantId, chamado: r.row });
      this.logger.log(`chamado de cancelamento (Anota Aí) aberto p/ pedido #${r.numero ?? '?'}`);
    }
    return r.feito;
  }

  // Puxa agora (botão de teste).
  async puxarAgora(tenantId: string): Promise<{ ingeridos: number }> {
    try {
      return { ingeridos: await this.sincronizar(tenantId) };
    } catch (e) {
      // O detalhe de pedido(s) novo(s) que não veio (INT-R1-52): a tela diz quantos ficaram de fora, não "nenhum pedido".
      if (e instanceof LeituraIncompletaDoAnotaAi)
        throw new ServiceUnavailableException(
          `O Anota Aí não entregou o detalhe de ${e.pedidos.length} pedido(s) novo(s) agora (o que veio foi gravado). Tente de novo em instantes.`,
        );
      // O pedido de cancelamento do cliente sem o caso no Atendimento (INT-R1-85): a consulta não foi completa.
      if (e instanceof SolicitacaoSemCasoDoAnotaAi)
        throw new ServiceUnavailableException(
          `O pedido de cancelamento de ${e.pedidos.length} pedido(s) do Anota Aí não chegou ao Atendimento agora (o resto foi gravado). Tente de novo em instantes.`,
        );
      // "Não li" não vira "nenhum pedido" nem 500 (V37, INT-R4-10): a lista que não veio inteira diz isso na tela.
      if (ehFalhaPassageira(e))
        throw new ServiceUnavailableException('O Anota Aí não respondeu à consulta dos pedidos (o que veio foi gravado). Tente de novo em instantes.');
      throw e;
    }
  }

  // ===== Credenciais (tela do gestor) =====
  async salvarCredenciais(
    tenantId: string,
    unidadeId: string | null,
    token: string,
    lojaId: string | null,
    solicitanteId?: string | null,
  ): Promise<{ ok: boolean }> {
    const [existente] = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, CANAL)));
    const tokenNovo = token && token.trim() ? token.trim() : undefined; // vazio mantém
    // Um token NOVO gera um "pedido de integração": a distribuição finaliza a conexão
    // no Portal de Integração da Anota Aí. Fica no config da integração (a distribuição
    // lê cross-tenant). Não recria se já está pendente.
    const cfgAtual: any = existente?.config ?? {};
    const jaPendente = cfgAtual?.pedidoIntegracao?.status === 'pendente';
    const criarPedido = !!tokenNovo && !jaPendente;
    // Só o pedido NOVO entra na configuração; sem ele, o que está gravado fica como está (regravar o da cópia desfaria a
    // conclusão que a distribuição fez no meio — ERR-475).
    const config = criarPedido
      ? { pedidoIntegracao: { status: 'pendente', solicitadoEm: new Date().toISOString(), solicitadoPorId: solicitanteId ?? null } }
      : {};
    if (existente) {
      await this.gravarNoConfig(existente.id, config, {
        colunas: {
          merchantId: lojaId ?? existente.merchantId,
          ativo: true,
          ...(unidadeId ? { unidadeId } : {}),
          ...(tokenNovo ? { token: tokenNovo } : {}),
        },
      });
    } else {
      await this.db.insert(integracao).values({
        tenantId,
        unidadeId,
        canal: CANAL,
        ativo: true,
        merchantId: lojaId,
        token: tokenNovo ?? null,
        config,
      });
    }
    // Alerta à distribuição (e-mail p/ diretoria + técnico via webhook) na 1ª solicitação.
    if (criarPedido) void this.alertarPedidoIntegracao(tenantId, tokenNovo as string);
    return { ok: true };
  }

  // Avisa a distribuição de um novo pedido de integração da Anota Aí. Reaproveita o
  // DIST_ALERT_WEBHOOK (n8n): manda a loja, o token e os e-mails da diretoria+técnico
  // p/ o webhook disparar o e-mail. Best-effort — nunca quebra o salvamento.
  private async alertarPedidoIntegracao(tenantId: string, token: string) {
    try {
      const hook = (process.env.DIST_ALERT_WEBHOOK ?? '').trim();
      if (!hook) return;
      const emp: any = await this.db.execute(
        sql`select nome from empresa where id = ${tenantId} limit 1`,
      );
      const loja = (emp?.rows ?? emp)?.[0]?.nome ?? 'Loja';
      const dst: any = await foraDaEmpresa(this.db, this.db, (db) =>
        db.execute(sql`select email from usuario_distribuicao where perfil in ('diretoria','tecnico') and ativo = true`),
      );
      const destinatarios = (dst?.rows ?? dst).map((x: any) => x.email).filter(Boolean);
      await fetchExterno(hook, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          evento: 'pedido_integracao',
          canal: CANAL,
          loja,
          tenantId,
          token,
          destinatarios,
          em: new Date().toISOString(),
        }),
      }).catch(() => {});
    } catch {
      /* nunca quebra o salvamento por causa do alerta */
    }
  }

  async status(tenantId: string) {
    const ig = await this.integracaoDoTenant(tenantId);
    return { conectado: !!ig, lojaId: ig?.lojaId ?? null };
  }

  // ===== Importador de cardápio (onboarding) =====
  private async setorPadrao(tenantId: string): Promise<string | null> {
    const r: any = await this.db.execute(sql`
      select id from setor where tenant_id = ${tenantId} and deleted_at is null
      order by created_at asc limit 1`);
    return (r?.rows ?? r)?.[0]?.id ?? null;
  }

  // Puxa o cardápio da Anota Aí (GET simple-item/export/v2, em api-menu) e cria/
  // atualiza os produtos no Regem — categoria, preço e CÓDIGO (external_id || id,
  // a mesma regra do adapter → os pedidos casam sozinhos). Pula categorias de
  // adicionais (is_additional). Idempotente por (tenant, código).
  async importarCatalogo(
    tenantId: string,
  ): Promise<{ categorias: number; produtos: number; atualizados: number; complementos: number }> {
    const ig = await this.integracaoDoTenant(tenantId);
    if (!ig) throw new BadRequestException('Conecte a Anota Aí primeiro (salve o token da loja).');
    const res = await fetchExterno(`${MENU_BASE}/v2/nm-category/rest/simple-item/export/v2`, {
      headers: { Authorization: ig.token, 'Content-Type': 'application/json' },
    }).catch(() => null);
    if (!res || !res.ok) throw new BadRequestException(`Falha ao buscar o cardápio da Anota Aí (${res?.status ?? 'sem resposta'}).`);
    const j: any = await res.json().catch(() => ({}));
    const todas: any[] = j.categories ?? [];
    const cats: any[] = todas.filter((c: any) => !c.is_additional);
    // Adicionais vivem em categorias is_additional; os produtos as referenciam.
    const addById = new Map<string, any>(
      todas.filter((c: any) => c.is_additional).map((c: any) => [String(c.id), c]),
    );
    // Diagnóstico (o formato do Anota Aí não é fixo na doc): campos de um item +
    // exemplo de categoria de adicional — ajuda a ajustar `gruposAnota` se preciso.
    const amostraItem = cats.find((c: any) => (c.itens ?? []).length)?.itens?.[0];
    if (amostraItem) this.logger.log(`importarCatalogo Anota: campos de um item = ${Object.keys(amostraItem).join(', ')}`);
    const amostraAdd = todas.find((c: any) => c.is_additional);
    if (amostraAdd) this.logger.log(`importarCatalogo Anota: categoria de adicional = ${JSON.stringify(amostraAdd).slice(0, 400)}`);
    const setor = await this.setorPadrao(tenantId);
    let nCat = 0, nProd = 0, nUpd = 0, nComp = 0;
    for (let i = 0; i < cats.length; i++) {
      const cat = cats[i];
      const nome = cat.title ?? 'Categoria';
      const ex: any = await this.db.execute(sql`select id from categoria_produto where tenant_id=${tenantId} and nome=${nome} limit 1`);
      let catId: string | null = (ex?.rows ?? ex)?.[0]?.id ?? null;
      if (!catId) {
        const ins: any = await this.db.execute(sql`insert into categoria_produto (tenant_id,nome,ordem,ativo,disponibilidade) values (${tenantId},${nome},${i},true,'{}'::jsonb) returning id`);
        catId = (ins?.rows ?? ins)?.[0]?.id ?? null;
        nCat++;
      }
      for (const it of cat.itens ?? []) {
        // De-para: external_id (código PDV) se a loja preencheu; senão o id interno
        // do item — a mesma regra do adaptarAnotaAi, então o pedido casa sozinho.
        const codigo = it.external_id || (it.id != null ? String(it.id) : undefined);
        if (!codigo) continue;
        const preco = Number(it.price) || 0;
        const found: any = await this.db.execute(sql`select id from produto where tenant_id=${tenantId} and codigo=${codigo} and deleted_at is null`);
        let prodId: string | null = (found?.rows ?? found)?.[0]?.id ?? null;
        if (prodId) {
          await this.db.execute(sql`update produto set nome=${it.title}, preco_venda=${preco}, categoria_id=${catId}, updated_at=now() where id=${prodId}`);
          nUpd++;
        } else {
          // Custo manual NULL (= usa a ficha ou o estoque): o Anota Aí não manda custo, e o 0 que se gravava aqui virava
          // "R$ 0,00 override manual", escondendo a ficha (ERR-636, `common/custo-importado.ts`).
          const ins: any = await this.db.execute(sql`
            insert into produto (tenant_id,nome,tipo,unidade_medida,preco_venda,controla_estoque,vai_para_producao,ativo,selos,disponivel_cardapio,destaque,disponivel_balcao,pausado_estoque,permite_negativo,categoria_id,codigo,setor_producao_id,descricao,imagem_ref,preco_custo)
            values (${tenantId},${it.title},'simples','un',${preco},false,true,true,'[]'::jsonb,true,false,true,false,false,${catId},${codigo},${setor},null,null,null)
            returning id`);
          prodId = (ins?.rows ?? ins)?.[0]?.id ?? null;
          nProd++;
        }
        if (prodId) nComp += await this.importarComplementosAnota(tenantId, prodId, String(codigo), it, addById);
      }
    }
    this.logger.log(`importarCatalogo tenant=${tenantId}: +${nCat} cat, +${nProd} prod, ${nUpd} atualizados, +${nComp} complementos(opções)`);
    return { categorias: nCat, produtos: nProd, atualizados: nUpd, complementos: nComp };
  }

  // Resolve os grupos de adicional de um item do Anota Aí. Tolera: referência por
  // id de categoria is_additional, grupo com opções inline, e vários nomes de campo
  // (a doc não fixa). Devolve grupos já normalizados {nome,min,max,obrig,opcoes}.
  private gruposAnota(
    it: any,
    addById: Map<string, any>,
  ): Array<{ nome: string; min: number; max: number | null; obrig: boolean; opcoes: any[] }> {
    const refs =
      it.complements ?? it.additionals ?? it.additional_categories ?? it.additionalCategories ??
      it.complementGroups ?? it.optionGroups ?? it.adicionais ?? it.nm_additional ?? it.groups ?? [];
    if (!Array.isArray(refs) || !refs.length) return [];
    const out: Array<{ nome: string; min: number; max: number | null; obrig: boolean; opcoes: any[] }> = [];
    for (const g of refs) {
      if (g == null) continue;
      // Referência simples (id da categoria de adicional).
      if (typeof g === 'number' || typeof g === 'string') {
        const cat = addById.get(String(g));
        const opcoes = cat?.itens ?? cat?.items ?? [];
        if (opcoes.length) out.push({ nome: String(cat?.title ?? 'Complemento'), min: 0, max: null, obrig: false, opcoes });
        continue;
      }
      // Objeto: pode referenciar uma categoria E/OU trazer as opções inline.
      const catRef =
        g.category_id ?? g.categoryId ?? g.additional_id ?? g.additionalId ?? g.id_category ?? g.nm_category_id ?? null;
      const cat = catRef != null ? addById.get(String(catRef)) : null;
      const inline = g.itens ?? g.items ?? g.options ?? g.complements ?? g.additionals ?? g.opcoes;
      const opcoes = Array.isArray(inline) && inline.length ? inline : cat?.itens ?? cat?.items ?? [];
      if (!Array.isArray(opcoes) || !opcoes.length) continue;
      const maxRaw = g.max ?? g.max_quantity ?? g.maximum ?? null;
      out.push({
        nome: String(g.title ?? g.name ?? cat?.title ?? 'Complemento').slice(0, 200),
        min: Number(g.min ?? g.min_quantity ?? g.minimum ?? 0) || 0,
        max: maxRaw != null && Number(maxRaw) ? Number(maxRaw) : null,
        obrig: Boolean(g.required ?? g.obrigatorio ?? g.is_required ?? g.mandatory),
        opcoes,
      });
    }
    return out;
  }

  // Materializa os complementos do Anota Aí em complemento_grupo/opcao (o que o motor
  // lê). Idempotente (não duplica se o produto já tem grupos). Devolve nº de opções.
  private async importarComplementosAnota(
    tenantId: string,
    produtoId: string,
    codigoBase: string,
    it: any,
    addById: Map<string, any>,
  ): Promise<number> {
    const grupos = this.gruposAnota(it, addById);
    if (!grupos.length) return 0;
    const jaTem: any = await this.db.execute(sql`select 1 from complemento_grupo where produto_id=${produtoId} and deleted_at is null limit 1`);
    if ((jaTem?.rows ?? jaTem)?.length) return 0;
    let n = 0;
    for (let gi = 0; gi < grupos.length; gi++) {
      const g = grupos[gi];
      const insG: any = await this.db.execute(sql`
        insert into complemento_grupo (tenant_id, produto_id, nome, tipo, min, max, obrigatorio, ordem)
        values (${tenantId}, ${produtoId}, ${g.nome}, 'adicionar', ${g.min}, ${g.max}, ${g.obrig}, ${gi})
        returning id`);
      const grupoId = (insG?.rows ?? insG)?.[0]?.id;
      if (!grupoId) continue;
      for (let oi = 0; oi < g.opcoes.length; oi++) {
        const o = g.opcoes[oi];
        const onome = String(o?.title ?? o?.name ?? o?.nome ?? '').slice(0, 200);
        if (!onome) continue;
        const preco = Number(o?.price ?? o?.preco ?? o?.additional_price ?? o?.value ?? 0) || 0;
        const cod = o?.external_id || o?.code || o?.codigo || (o?.id != null ? String(o.id) : `${codigoBase}c${gi}o${oi}`);
        await this.db.execute(sql`
          insert into complemento_opcao (tenant_id, grupo_id, nome, preco_delta, codigo_pdv, ordem)
          values (${tenantId}, ${grupoId}, ${onome}, ${preco}, ${String(cod).slice(0, 60)}, ${oi})`);
        n++;
      }
    }
    return n;
  }

  async desconectar(tenantId: string): Promise<{ ok: boolean }> {
    const [ig] = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, CANAL)));
    if (!ig) return { ok: true };
    await this.db
      .update(integracao)
      .set({ ativo: false, token: null, config: {}, updatedAt: new Date() })
      .where(eq(integracao.id, ig.id));
    return { ok: true };
  }
}
