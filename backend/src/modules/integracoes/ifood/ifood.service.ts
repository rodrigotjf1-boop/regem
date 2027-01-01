import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { and, eq, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { foraDaEmpresa } from '../../../db/pool-com-empresa';
import { integracao } from '../../../db/schema';
import { fetchExterno } from '../../../common/fetch-externo';
import { registrarDisputa, registrarEncerramentoDaDisputa } from './ifood-disputa';
import {
  desfechosAntesDoPedido,
  DesfechosAntesDoPedido,
  marcarCancelPendente as marcarCancelPendenteNoBanco,
  tirarCancelPendente,
} from '../cancel-pendente';
import { esperaPedidaPeloCanal, RespostaRecusadaDoCanal } from '../../../common/falhas-do-poller';
import { mesclarNoConfigDaIntegracao } from '../config-da-integracao';
import { anotarEventoNaoTratado, anotarFormaDoCancelamento } from './ifood-eventos';
import { pedidoDoIfood, registrarAlteracaoIfood, registrarPedidoDeEnderecoIfood } from './ifood-alterado';
import {
  abrirCasoDoCancelamento,
  escolherMotivoDoCancelamento,
  motivoParaOCanal,
  registrarCancelamentoRecusadoIfood,
  resolverCancelamentoNaoFeito,
} from './ifood-cancelamento';
import { NaoEnviado } from '../../delivery/pedido-envio';
import { aceitesAntesDoPedido, AceitesAntesDoPedido } from './ifood-aceite-antes';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Cliente da API do iFood (merchant-api.ifood.com.br). Guardamos por integração
// (canal 'ifood'): merchantId = UUID da loja no iFood · clientId/clientSecret =
// credenciais do app (Portal do Desenvolvedor) · token = cache do access_token.
// OAuth client_credentials; eventos por polling (+ acknowledgment). Reusa o
// adaptarIfood + delivery.ingest que já existem.
const CANAL = 'ifood';
const BASE = 'https://merchant-api.ifood.com.br';
/** A saúde do canal anotada se reafirma no banco a cada tanto, mesmo sem mudar (ver `anotarSaude`). */
export const SAUDE_REAFIRMA_MS = 10 * 60_000;
/** Teto de páginas de 50 avaliações por leitura (1.000 avaliações em 7 dias — muito acima de uma loja). */
export const MAX_PAGINAS_AVALIACOES = 20;

export interface IntegIfood {
  id: string;
  tenantId: string;
  unidadeId: string | null;
  merchantId: string;
  clientId: string;
  clientSecret: string;
  token: string | null;
  config: any;
}

export type RespostaDoSobDemanda = { saiu: false; porque: 'sem_acesso' | 'sem_conexao' } | { saiu: true; status: number | null; corpo: unknown };

/** Os erros de rede de antes de a conexão abrir: nada chegou do outro lado. Qualquer outro (o tempo esgotado, a queda no meio) é dúvida. */
const ANTES_DE_ABRIR: ReadonlySet<string> = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);
export function conexaoNemAbriu(e: any): boolean {
  const codigos: unknown[] = [];
  for (let x = e, i = 0; x && i < 5; x = x.cause, i++) codigos.push(x.code, ...(Array.isArray(x.errors) ? x.errors.map((y: any) => y?.code) : []));
  return codigos.some((c) => ANTES_DE_ABRIR.has(String(c)));
}

@Injectable()
export class IfoodService {
  private readonly logger = new Logger('iFood');
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    // O aviso em tempo real do caso novo (disputa) — opcional: os testes montam o serviço sem ele.
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  // ===== Disputas (Plataforma de negociação) — a central de atendimento, Onda 1, PR 2 =====

  /** HSD: abre o caso da disputa (idempotente pelo id da disputa). */
  registrarDisputa(ig: IntegIfood, ev: any) {
    return registrarDisputa(this.db, (e, p) => this.events?.emit(e, p), ig, ev);
  }

  /**
   * HSS: grava como a disputa terminou e resolve o caso — e, sem o caso da abertura, grava o caso JÁ resolvido (INT-R2-05).
   * `false` = o evento não traz o id da disputa: o poller grava a forma na telemetria antes de confirmar.
   */
  registrarEncerramento(ig: IntegIfood, ev: any): Promise<boolean> {
    return registrarEncerramentoDaDisputa(this.db, (e, p) => this.events?.emit(e, p), ig, ev);
  }

  /** O evento que o Regem ainda não trata vai à telemetria da distribuição — a forma, sem valores (ERR-421). Nunca rejeita. */
  /**
   * O pedido ALTERADO pelo iFood (OPA, INT-R1-08): o caso "Mudança no pedido" com o que saiu, lido do detalhe de agora.
   * `gravado = false` (sem o detalhe, ou o pedido ainda fora do Regem): o poller não confirma e o evento volta.
   */
  async registrarPedidoAlterado(ig: IntegIfood, ev: any): Promise<{ gravado: boolean; aberto: boolean }> {
    const orderId = String(ev?.orderId ?? '');
    if (!orderId) return { gravado: true, aberto: false };
    const agora = await this.pedido(ig, orderId);
    if (!agora) {
      this.logger.warn(`pedido ${orderId.slice(0, 8)} alterado pelo iFood: detalhe indisponível — sem ACK, volta no próximo polling`);
      return { gravado: false, aberto: false };
    }
    const r = await registrarAlteracaoIfood(this.db, (e, p) => this.events?.emit(e, p), ig, orderId, agora, ev);
    return { gravado: r.achou, aberto: r.aberto };
  }

  /** O pedido de mudança de endereço (DAR, INT-R1-21): caso urgente na central. `gravado = false`: o pedido ainda não chegou. */
  async registrarPedidoDeEndereco(ig: IntegIfood, ev: any): Promise<{ gravado: boolean; aberto: boolean }> {
    const orderId = String(ev?.orderId ?? '');
    if (!orderId) return { gravado: true, aberto: false };
    const r = await registrarPedidoDeEnderecoIfood(this.db, (e, p) => this.events?.emit(e, p), ig, orderId, ev);
    return { gravado: r.achou, aberto: r.aberto };
  }

  anotarEventoNaoTratado(ig: IntegIfood, ev: any) {
    return anotarEventoNaoTratado(this.db, ig, ev, (m) => this.logger.warn(m));
  }
  anotarFormaDoCancelamento(ig: IntegIfood, ev: any) {
    return anotarFormaDoCancelamento(this.db, ig, ev, (m) => this.logger.warn(m));
  }

  /**
   * Responde à disputa: `accept` | `reject` | `alternative` (POST /order/v1.0/disputes/{id}/…). O iFood aceita UMA resposta
   * por disputa (422 DISPUTE_ALREADY_ANSWERED). Devolve o que o iFood respondeu — quem chama decide a mensagem.
   */
  async responderDisputa(
    ig: IntegIfood,
    disputa: string,
    acao: 'accept' | 'reject' | 'alternative',
    corpo: Record<string, unknown>,
  ): Promise<{ ok: boolean; status: number; codigo: string | null; mensagem: string | null }> {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(disputa)) return { ok: false, status: 400, codigo: 'ID', mensagem: 'id da disputa inválido' };
    const res = await this.req(ig, `/order/v1.0/disputes/${disputa}/${acao}`, { method: 'POST', body: JSON.stringify(corpo) });
    if (res.ok) {
      this.logger.log(`disputa ${disputa.slice(0, 8)} ${acao} OK`);
      return { ok: true, status: res.status, codigo: null, mensagem: null };
    }
    const txt = await res.text().catch(() => '');
    let j: any = null;
    try {
      j = JSON.parse(txt);
    } catch {
      /* corpo sem JSON */
    }
    const codigo = j?.code ?? j?.error?.code ?? null;
    const mensagem = j?.message ?? j?.error?.message ?? (txt.slice(0, 160) || null);
    this.logger.warn(`disputa ${disputa.slice(0, 8)} ${acao} ${res.status}: ${codigo ?? ''} ${String(mensagem ?? '').slice(0, 120)}`);
    return { ok: false, status: res.status, codigo, mensagem };
  }

  // ===== Avaliações (Review API v2.0) — a central de atendimento, checkpoint item 4 (06/11/2026) =====

  /**
   * As avaliações da loja de `desde` até agora, a mais nova primeiro, até `paginas` páginas de 50 (o máximo do iFood).
   * `ok: false` com o status quando o iFood recusa (401/403: o módulo de avaliações não está liberado no app).
   */
  // A janela inteira, não só as 3 primeiras páginas (INT-R1-25): com 151 avaliações em 7 dias a 151ª nunca era lida, e a
  // falha na página 2 voltava como sucesso com 50. Agora lê até o fim da janela (teto de MAX_PAGINAS_AVALIACOES, 1.000
  // avaliações — muito acima de uma loja em 7 dias) e a falha depois da 1ª página volta como `incompleto` com a página que
  // faltou: o que já foi lido é tratado (abrir caso é idempotente) e a volta seguinte continua pelo cursor (abaixo).
  // O TETO (INT-R1-25, rodada 3): com 1.001 avaliações, as 20 páginas cheias somavam mil e a leitura dizia "acabou". A página
  // cheia no teto é "pode haver mais" (o total do iFood não é conferido): volta `incompleto` (`motivo: 'teto'`) com o
  // `cursor` — a MESMA janela (dateFrom/dateTo fixos: as páginas não andam com as avaliações novas) e a página onde
  // continuar —, que a rotina grava na integração e devolve aqui na volta seguinte, até uma página vir com menos de 50. A
  // falha no meio também devolve o cursor (`motivo: 'falha'`). A continuação começa UMA página antes da primeira não lida:
  // se a janela perdeu avaliações (descartadas), as páginas sobem e a sobreposição não deixa nenhuma para trás — ler de novo
  // não abre caso repetido.
  // A falha de TRANSPORTE também é por página (INT-R4-11, rodada 4): o tempo esgotado ou a conexão caída na página 2 LANÇAVA
  // e descartava as 50 da página 1 (a nota 1 que pedia caso não virava caso, e o cursor não era gravado). Agora vale o mesmo
  // da resposta recusada: as já lidas voltam `incompleto` (`status` 0 e o `erro`) com o cursor. Na 1ª página, antes de haver
  // conteúdo, a falha continua LANÇANDO (nada a tratar; o cursor de antes fica para a volta seguinte).
  async avaliacoes(
    ig: IntegIfood,
    o: { desde: Date; paginas?: number; cursor?: { merchantId: string; dateFrom: string; dateTo: string; pagina: number } | null },
  ): Promise<{
    ok: boolean;
    status: number;
    itens: any[];
    incompleto?: { pagina: number; status: number; motivo: 'falha' | 'teto'; erro?: string };
    cursor?: { merchantId: string; dateFrom: string; dateTo: string; pagina: number };
  }> {
    const itens: any[] = [];
    const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
    const dateFrom = iso(o.cursor ? new Date(o.cursor.dateFrom) : o.desde);
    const dateTo = iso(o.cursor ? new Date(o.cursor.dateTo) : new Date());
    const inicio = o.cursor?.pagina ?? 1;
    const fim = inicio + (o.paginas ?? MAX_PAGINAS_AVALIACOES);
    const daqui = (naoLida: number) => ({ merchantId: ig.merchantId, dateFrom, dateTo, pagina: Math.max(1, naoLida - 1) });
    for (let page = inicio; page < fim; page++) {
      const q = new URLSearchParams({
        page: String(page),
        pageSize: '50',
        addCount: 'true',
        dateFrom,
        dateTo,
        sort: 'DESC',
        sortBy: 'CREATED_AT',
      });
      let res: Response;
      try {
        res = await this.req(ig, `/review/v2.0/merchants/${encodeURIComponent(ig.merchantId)}/reviews?${q}`, { method: 'GET' });
      } catch (e: any) {
        if (page === inicio) throw e;
        const erro = String(e?.message ?? e).slice(0, 160);
        return { ok: true, status: 0, itens, incompleto: { pagina: page, status: 0, motivo: 'falha', erro }, cursor: daqui(page) };
      }
      if (!res.ok) {
        if (page === inicio) return { ok: false, status: res.status, itens: [] };
        return { ok: true, status: res.status, itens, incompleto: { pagina: page, status: res.status, motivo: 'falha' }, cursor: daqui(page) };
      }
      const j: any = await res.json().catch(() => null);
      const lote: any[] | null = Array.isArray(j) ? j : (j?.reviews ?? j?.items ?? j?.data ?? null);
      // Corpo ilegível na página seguinte: o mesmo que a falha (não é "acabou a janela").
      if (!Array.isArray(lote)) {
        if (page === inicio) return { ok: false, status: 502, itens: [] };
        return { ok: true, status: 502, itens, incompleto: { pagina: page, status: 502, motivo: 'falha' }, cursor: daqui(page) };
      }
      itens.push(...lote);
      if (lote.length < 50) return { ok: true, status: 200, itens };
    }
    return { ok: true, status: 200, itens, incompleto: { pagina: fim, status: 200, motivo: 'teto' }, cursor: daqui(fim) };
  }

  /**
   * Responde à avaliação: `POST /review/v2.0/merchants/{merchantId}/reviews/{id}/answers` com `{ text }`. O iFood aceita UMA
   * resposta (409/422 depois de respondida ou publicada) e de 10 a 300 caracteres (400). Devolve o que o iFood respondeu.
   */
  async responderAvaliacao(ig: IntegIfood, reviewId: string, texto: string): Promise<{ ok: boolean; status: number; codigo: string | null; mensagem: string | null }> {
    if (!/^[A-Za-z0-9_-]{1,120}$/.test(reviewId)) return { ok: false, status: 400, codigo: 'ID', mensagem: 'id da avaliação inválido' };
    const res = await this.req(ig, `/review/v2.0/merchants/${encodeURIComponent(ig.merchantId)}/reviews/${reviewId}/answers`, {
      method: 'POST',
      body: JSON.stringify({ text: texto }),
    });
    if (res.ok) {
      this.logger.log(`avaliação ${reviewId.slice(0, 8)} respondida`);
      return { ok: true, status: res.status, codigo: null, mensagem: null };
    }
    const txt = await res.text().catch(() => '');
    let j: any = null;
    try {
      j = JSON.parse(txt);
    } catch {
      /* corpo sem JSON */
    }
    const codigo = j?.code ?? j?.error?.code ?? null;
    const mensagem = j?.message ?? j?.error?.message ?? (txt.slice(0, 160) || null);
    this.logger.warn(`avaliação ${reviewId.slice(0, 8)} resposta ${res.status}: ${codigo ?? ''} ${String(mensagem ?? '').slice(0, 120)}`);
    return { ok: false, status: res.status, codigo, mensagem };
  }

  /**
   * A FOTO que o cliente mandou na disputa. O endereço vem do iFood e pede o token da loja — por isso só vale o próprio
   * `https://merchant-api.ifood.com.br/…` (o token nunca vai para outro endereço — V68). Até 8 MB, só imagem.
   */
  async fotoDaDisputa(ig: IntegIfood, url: string): Promise<{ tipo: string; bytes: Buffer } | null> {
    let alvo: URL;
    try {
      alvo = new URL(url);
    } catch {
      return null;
    }
    if (alvo.protocol !== 'https:' || alvo.host !== 'merchant-api.ifood.com.br') return null;
    const res = await this.req(ig, `${alvo.pathname}${alvo.search}`, { method: 'GET', headers: { Accept: 'image/*' } });
    if (!res.ok) return null;
    const tipo = String(res.headers.get('content-type') ?? '');
    if (!tipo.startsWith('image/')) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > 8 * 1024 * 1024) return null;
    return { tipo, bytes };
  }

  private mapRow(r: any): IntegIfood | null {
    // Client ID/Secret são do APP PARCEIRO da Regem — globais (env), iguais p/ todas
    // as lojas. Só o merchantId é por loja. Fallback para credenciais na própria
    // linha mantém retrocompat com integrações antigas (preenchidas no card).
    if (!r || !r.merchantId) return null;
    const clientId = ((r.clientId as string) || process.env.IFOOD_CLIENT_ID || '').trim();
    const clientSecret = ((r.clientSecret as string) || process.env.IFOOD_CLIENT_SECRET || '').trim();
    if (!clientId || !clientSecret) return null;
    return {
      id: r.id,
      tenantId: r.tenantId,
      unidadeId: r.unidadeId ?? null,
      merchantId: (r.merchantId as string).trim(),
      clientId,
      clientSecret,
      token: r.token,
      config: r.config ?? {},
    };
  }

  // Integrações iFood ativas (todas as lojas) — usado pelo poller.
  async integracoesAtivas(): Promise<IntegIfood[]> {
    const rows = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.canal, CANAL), eq(integracao.ativo, true)));
    return rows.map((r) => this.mapRow(r)).filter((x): x is IntegIfood => !!x);
  }

  // Integração iFood de um tenant (para o status back a partir do kanban).
  async integracaoDoTenant(tenantId: string): Promise<IntegIfood | null> {
    const [r] = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, CANAL), eq(integracao.ativo, true)));
    return this.mapRow(r);
  }

  /**
   * A ligação do iFood DESTA loja (V59): a dela; sem ela, a que não diz a loja, só na empresa de uma loja. Nunca a de outra filial.
   */
  async integracaoDaLoja(tenantId: string, unidadeId: string): Promise<IntegIfood | null> {
    const rows = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, CANAL), eq(integracao.ativo, true)));
    const daLoja = rows.find((r) => r.unidadeId === unidadeId);
    if (daLoja) return this.mapRow(daLoja);
    const semLoja = rows.find((r) => !r.unidadeId);
    if (!semLoja) return null;
    const u: any = await this.db.execute(sql`select count(*)::int as n from unidade where tenant_id = ${tenantId}::uuid and deleted_at is null`);
    return Number((u?.rows ?? u)?.[0]?.n ?? 0) === 1 ? this.mapRow(semLoja) : null;
  }

  // ===== A porta do Sob Demanda (o entregador de fora, mig 656) =====
  // Quem sabe o que mandar e o que a resposta quer dizer é `modules/entregador-de-fora`. Aqui fica só a conversa, com o mesmo acesso do
  // aplicativo. O módulo de lá se apresenta ao subir (`definirSobDemanda`): o módulo daqui não o importa, e sem ele nada muda.

  /**
   * Uma chamada, e o que se sabe dela. `saiu: false` = o iFood com certeza não recebeu (sem acesso, ou a conexão nem abriu). `status: null` =
   * saiu e a resposta se perdeu: NÃO se sabe se ele recebeu. Nunca lança.
   */
  async sobDemanda(ig: IntegIfood, caminho: string, init: RequestInit = {}): Promise<RespostaDoSobDemanda> {
    if (!(await this.token(ig))) return { saiu: false, porque: 'sem_acesso' };
    try {
      const res = await this.req(ig, caminho, init);
      const texto = await res.text().catch(() => null);
      let corpo: unknown = null;
      try {
        corpo = texto ? JSON.parse(texto) : null;
      } catch {
        corpo = null;
      }
      return { saiu: true, status: res.status, corpo };
    } catch (e: any) {
      return conexaoNemAbriu(e) ? { saiu: false, porque: 'sem_conexao' } : { saiu: true, status: null, corpo: null };
    }
  }

  private donoDoSobDemanda?: (ig: IntegIfood, ev: any) => Promise<'nao' | 'feito' | 'volta'>;
  definirSobDemanda(fn: NonNullable<IfoodService['donoDoSobDemanda']>): void {
    this.donoDoSobDemanda = fn;
  }
  /**
   * O evento é de uma corrida que o Regem chamou? `feito`: guardado, pode confirmar. `volta`: ainda não, sem confirmar. `nao`: é de um pedido
   * da loja, e segue o caminho de sempre.
   */
  async eventoDoSobDemanda(ig: IntegIfood, ev: any): Promise<'nao' | 'feito' | 'volta'> {
    return this.donoDoSobDemanda ? this.donoDoSobDemanda(ig, ev) : 'nao';
  }

  // ===== Fluxo de integração (modelo parceiro) =====
  // Client ID/Secret são GLOBAIS da Regem (env) — a loja não os informa. A loja só
  // DISPARA o pedido; a distribuição pede a autorização do merchant no Portal do
  // Desenvolvedor e finaliza com o Merchant ID. Até lá a integração fica ativo=false
  // (o poller ignora — integracoesAtivas filtra por ativo=true).
  async solicitarIntegracao(tenantId: string, unidadeId: string | null, solicitanteId?: string | null) {
    const [existente] = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, CANAL)));
    const cfgAtual: any = existente?.config ?? {};
    const jaPendente = cfgAtual?.pedidoIntegracao?.status === 'pendente';
    // Só o pedido NOVO entra; o já pendente fica como está no banco (a cópia inteira apagava o que o poller ou a
    // distribuição gravaram no meio — ERR-475).
    const config = jaPendente
      ? {}
      : { pedidoIntegracao: { status: 'pendente', solicitadoEm: new Date().toISOString(), solicitadoPorId: solicitanteId ?? null } };
    if (existente) {
      await mesclarNoConfigDaIntegracao(this.db, existente.id, config, { colunas: { ativo: false, ...(unidadeId ? { unidadeId } : {}) } });
    } else {
      await this.db.insert(integracao).values({ tenantId, unidadeId, canal: CANAL, ativo: false, config });
    }
    if (!jaPendente) void this.alertarDistribuicao(tenantId, 'pedido_integracao');
    return { ok: true };
  }

  // A loja desativa: o iFood não tem revoke self-service confiável, então marcamos
  // "pendente_remocao" e avisamos a distribuição para tirar a loja do app no portal.
  async desativarIntegracao(tenantId: string) {
    const [existente] = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, CANAL)));
    if (!existente) return { ok: true };
    const cfgAtual: any = existente.config ?? {};
    const pedido = {
      ...(cfgAtual.pedidoIntegracao ?? {}),
      status: 'pendente_remocao',
      removidoSolicitadoEm: new Date().toISOString(),
    };
    // Só a chave do pedido, mesclada no banco: o resto da configuração fica como está (ERR-475).
    await mesclarNoConfigDaIntegracao(this.db, existente.id, { pedidoIntegracao: pedido }, { colunas: { ativo: false } });
    void this.alertarDistribuicao(tenantId, 'remocao_integracao');
    return { ok: true };
  }

  async statusIntegracao(tenantId: string) {
    const [r] = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, CANAL)));
    const cfg: any = r?.config ?? {};
    return {
      ativo: !!r?.ativo,
      pedidoStatus: cfg?.pedidoIntegracao?.status ?? null,
      temMerchant: !!r?.merchantId,
    };
  }

  // Avisa a distribuição de um pedido/remoção (e-mail via DIST_ALERT_WEBHOOK/n8n).
  // Best-effort — nunca quebra a ação principal.
  private async alertarDistribuicao(tenantId: string, evento: string) {
    try {
      const hook = (process.env.DIST_ALERT_WEBHOOK ?? '').trim();
      if (!hook) return;
      const emp: any = await this.db.execute(sql`select nome, cnpj from empresa where id = ${tenantId} limit 1`);
      const row = (emp?.rows ?? emp)?.[0] ?? {};
      const dst: any = await foraDaEmpresa(this.db, this.db, (db) =>
        db.execute(sql`select email from usuario_distribuicao where perfil in ('diretoria','tecnico') and ativo = true`),
      );
      const destinatarios = (dst?.rows ?? dst).map((x: any) => x.email).filter(Boolean);
      await fetchExterno(hook, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          evento,
          canal: CANAL,
          loja: row.nome ?? 'Loja',
          cnpj: row.cnpj ?? null,
          tenantId,
          destinatarios,
          em: new Date().toISOString(),
        }),
      }).catch(() => {});
    } catch {
      /* best-effort */
    }
  }

  // OAuth client_credentials → accessToken (cache em token + config.tokenExp).
  private async token(ig: IntegIfood): Promise<string | null> {
    const exp = Number(ig.config?.tokenExp ?? 0);
    if (ig.token && exp > Date.now() + 60000) return ig.token;
    try {
      const res = await fetchExterno(`${BASE}/authentication/v1.0/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grantType: 'client_credentials',
          clientId: ig.clientId,
          clientSecret: ig.clientSecret,
        }).toString(),
      });
      if (!res.ok) {
        this.logger.error(`token ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
        return null;
      }
      const j: any = await res.json();
      const access = j.accessToken as string;
      const tokenExp = Date.now() + (Number(j.expiresIn) || 21600) * 1000;
      // Só a chave dele, mesclando no banco (V82): uma cópia da config em memória apagaria o ajuste que a tela gravou
      // entre a leitura da integração e a renovação do token (o "Avaliações do iFood na fila", por exemplo).
      await this.db
        .update(integracao)
        .set({ token: access, config: sql`coalesce(${integracao.config}, '{}'::jsonb) || jsonb_build_object('tokenExp', ${tokenExp}::bigint)` })
        .where(eq(integracao.id, ig.id));
      ig.token = access;
      ig.config = { ...(ig.config ?? {}), tokenExp };
      return access;
    } catch (e: any) {
      this.logger.error(`token falhou: ${e?.message ?? e}`);
      return null;
    }
  }

  private async req(ig: IntegIfood, path: string, init: RequestInit = {}): Promise<Response> {
    const tk = await this.token(ig);
    if (!tk) throw new Error('sem token iFood');
    return fetchExterno(`${BASE}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${tk}`,
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    });
  }

  // Polling de eventos (filtra pela loja via x-polling-merchants). 204 = vazio.
  // A saúde do canal sai DAQUI (aviso "iFood desconectado" do Mister) e o resultado é EXPLÍCITO (INT-R3-03): a lista (ou o
  // 204) é a leitura válida; o limite (429, com a espera do `Retry-After`) e a resposta recusada (401, 403, 5xx, 200 sem a
  // lista) LANÇAM `RespostaRecusadaDoCanal`. Antes viravam lista vazia, o poller contava "voltou a responder" e o 429 no
  // meio de tempos esgotados zerava a sequência — o erro dos 5 min só voltava na 13ª volta.
  async polling(ig: IntegIfood): Promise<any[]> {
    let res: Response;
    try {
      res = await this.req(ig, '/events/v1.0/events:polling', {
        method: 'GET',
        headers: { 'x-polling-merchants': ig.merchantId },
      });
    } catch (e: any) {
      await this.anotarSaude(ig.id, true, String(e?.message ?? '') === 'sem token iFood' ? 'sem_token' : 'sem_resposta');
      throw e;
    }
    if (res.status === 204) {
      await this.anotarSaude(ig.id, false);
      return [];
    }
    if (!res.ok) {
      await this.anotarSaude(ig.id, true, `http_${res.status}`);
      const corpo = (await res.text().catch(() => '')).slice(0, 150);
      if (res.status === 429) {
        // O limite de requisições: a loja espera o que o iFood pediu (sem o cabeçalho, uma volta a mais); as outras seguem.
        const esperaMs = esperaPedidaPeloCanal(res.headers?.get?.('retry-after') ?? null);
        throw new RespostaRecusadaDoCanal(`polling HTTP 429 (limite de requisições; nova consulta em ${Math.round(esperaMs / 1000)} s)`, 429, esperaMs);
      }
      throw new RespostaRecusadaDoCanal(`polling HTTP ${res.status}${corpo ? `: ${corpo}` : ''}`, res.status);
    }
    // 200 com corpo ilegível ou sem a LISTA de eventos (INT-R1-28): não é "fila vazia e saudável" — antes caía no mesmo
    // `[]` do 204 e limpava a marca de falha. Agora marca a saúde com o motivo e LANÇA como o erro HTTP acima (INT-R3-03):
    // nada foi lido, nada é confirmado, a próxima volta tenta de novo e a sequência de falhas não zera. O log diz a forma,
    // nunca o conteúdo.
    const texto = await res.text().catch(() => null);
    let j: unknown;
    try {
      j = texto == null || texto === '' ? undefined : JSON.parse(texto);
    } catch {
      j = undefined;
    }
    if (!Array.isArray(j)) {
      await this.anotarSaude(ig.id, true, 'resposta_invalida');
      const forma = texto == null || texto === '' ? 'sem corpo' : j === undefined ? 'JSON ilegível' : `um ${typeof j} em vez da lista`;
      throw new RespostaRecusadaDoCanal(`polling 200 sem a lista de eventos (${forma}) — tenta de novo na próxima volta`, 200);
    }
    await this.anotarSaude(ig.id, false);
    return j;
  }

  // ===== A saúde do canal (aviso do Mister "iFood ou 99 desconectado", F1.2c) =====
  // "Sem resposta desde" fica na PRÓPRIA integração (`config.semRespostaDesde` e o motivo), que é só da nuvem. A gravação é
  // condicional — marca só se ainda não estava marcado, limpa só se estava — e mescla só as suas chaves (V82). Para não
  // ir ao banco a cada 30 s, este processo lembra o último estado anotado; e reafirma a cada 10 min, porque a rota genérica
  // do delivery regrava o `config` a partir de uma cópia em memória e pode ressuscitar uma marca já limpa. Nunca lança:
  // a entrada de pedidos não pode parar por causa disto.
  private readonly saudeAnotada = new Map<string, { falhando: boolean; em: number }>();

  async anotarSaude(integracaoId: string, falhou: boolean, motivo: string | null = null, agora = Date.now()): Promise<void> {
    const antes = this.saudeAnotada.get(integracaoId);
    if (antes && antes.falhando === falhou && agora - antes.em < SAUDE_REAFIRMA_MS) return;
    try {
      if (falhou) {
        await this.db.execute(sql`
          update integracao
             set config = coalesce(config, '{}'::jsonb) || jsonb_build_object('semRespostaDesde', ${new Date(agora).toISOString()}::text, 'semRespostaMotivo', ${motivo}::text)
           where id = ${integracaoId}::uuid and not jsonb_exists(coalesce(config, '{}'::jsonb), 'semRespostaDesde')`);
      } else {
        await this.db.execute(sql`
          update integracao set config = config - 'semRespostaDesde' - 'semRespostaMotivo'
           where id = ${integracaoId}::uuid and jsonb_exists(coalesce(config, '{}'::jsonb), 'semRespostaDesde')`);
      }
      this.saudeAnotada.set(integracaoId, { falhando: falhou, em: agora });
    } catch (e: any) {
      this.logger.warn(`a saúde da integração ${integracaoId} não foi anotada: ${e?.message ?? e}`);
    }
  }

  // Acknowledgment: descarta os eventos já lidos (lotes de até 2000). Devolve QUANTOS o iFood aceitou e quantos não
  // (INT-R1-27): antes a falha de rede e o 503 eram engolidos e o lote contava como confirmado. O lote recusado não é
  // perdido — o iFood manda os mesmos eventos de novo no próximo polling e o processamento é idempotente —, mas o log e
  // quem chama sabem que ele não foi confirmado. Só os lotes que falharam ficam pendentes (os outros não se repetem).
  async acknowledge(ig: IntegIfood, eventos: any[]): Promise<{ confirmados: number; pendentes: number; falhas: string[] }> {
    const out = { confirmados: 0, pendentes: 0, falhas: [] as string[] };
    if (!eventos.length) return out;
    const corpo = eventos.map((e) => ({ id: e.id }));
    for (let i = 0; i < corpo.length; i += 2000) {
      const lote = corpo.slice(i, i + 2000);
      let motivo: string | null = null;
      try {
        const res = await this.req(ig, '/events/v1.0/events/acknowledgment', { method: 'POST', body: JSON.stringify(lote) });
        // A doc do iFood responde 202 (Accepted); qualquer 2xx vale.
        if (!res.ok) motivo = `HTTP ${res.status}`;
      } catch (e: any) {
        motivo = String(e?.message ?? e).slice(0, 120) || 'sem resposta';
      }
      if (motivo) {
        out.pendentes += lote.length;
        out.falhas.push(motivo);
      } else out.confirmados += lote.length;
    }
    if (out.pendentes)
      this.logger.warn(`loja ${ig.tenantId}: ${out.pendentes} evento(s) sem confirmação de leitura (${out.falhas.join('; ')}) — o iFood manda de novo`);
    return out;
  }

  async pedido(ig: IntegIfood, orderId: string): Promise<any | null> {
    const res = await this.req(ig, `/order/v1.0/orders/${orderId}`, { method: 'GET' });
    return res.ok ? res.json().catch(() => null) : null;
  }

  // ===== Status back (Regem → iFood) =====
  // Retorna true se o iFood aceitou (res.ok) — usado pela blindagem do cancel.
  private async acao(ig: IntegIfood, orderId: string, ep: string, body = '{}'): Promise<boolean> {
    try {
      const res = await this.req(ig, `/order/v1.0/orders/${orderId}/${ep}`, { method: 'POST', body });
      if (res.ok) {
        this.logger.log(`${ep} ${orderId.slice(0, 8)} OK`);
        return true;
      }
      this.logger.warn(`${ep} ${orderId.slice(0, 8)} ${res.status}: ${(await res.text().catch(() => '')).slice(0, 120)}`);
      return false;
    } catch (e: any) {
      this.logger.warn(`${ep} ${orderId.slice(0, 8)} falhou: ${e?.message ?? e}`);
      return false;
    }
  }
  async confirmar(ig: IntegIfood, orderId: string) {
    await this.acao(ig, orderId, 'confirm');
  }
  async prontoRetirada(ig: IntegIfood, orderId: string) {
    await this.acao(ig, orderId, 'readyToPickup');
  }
  async despachar(ig: IntegIfood, orderId: string) {
    await this.acao(ig, orderId, 'dispatch');
  }
  // POST /order/v1.0/orders/{id}/verifyDeliveryCode {code} → { valid: true } e o iFood
  // marca o pedido como CONCLUDED automaticamente. ENTREGA PRÓPRIA (deliveredBy=MERCHANT):
  // o cliente informa o código de entrega ao entregador, que digita no Regem. É o módulo
  // ORDER (que o app do Regem tem) — NÃO a Logistics API (essa é p/ operadores de logística,
  // e o app do Regem só tem order+events). O `dispatch` já é feito no despacho normal.
  async verificarCodigoEntrega(
    ig: IntegIfood,
    orderId: string,
    codigo: string,
  ): Promise<{ ok: boolean; valid: boolean }> {
    try {
      const res = await this.req(ig, `/order/v1.0/orders/${orderId}/verifyDeliveryCode`, {
        method: 'POST',
        body: JSON.stringify({ code: String(codigo ?? '').trim() }),
      });
      if (!res.ok) {
        // 404 = pedido não elegível a código · 422 = código não confere.
        this.logger.warn(`verifyDeliveryCode ${orderId.slice(0, 8)} ${res.status}`);
        return { ok: false, valid: false };
      }
      const j: any = await res.json().catch(() => ({}));
      const valid = j?.valid === true || j?.success === true;
      this.logger.log(`verifyDeliveryCode ${orderId.slice(0, 8)} valid=${valid}`);
      return { ok: true, valid };
    } catch (e: any) {
      this.logger.warn(`verifyDeliveryCode ${orderId.slice(0, 8)} falhou: ${e?.message ?? e}`);
      return { ok: false, valid: false };
    }
  }
  // Consulta os motivos de cancelamento VÁLIDOS para este pedido. O iFood exige
  // essa consulta antes de cancelar (homologação) — o código válido varia por
  // pedido/estado. Resposta oficial: { reasons: [{ code, description }] } (algumas
  // contas retornam o array direto). Normalizamos para [{ code, description }].
  // O resultado é EXPLÍCITO (INT-R1-82): a lista lida (inclusive a VAZIA — o 204 "nenhuma política encontrada" da doc
  // "Cancelamento", ou `reasons: []`) × a leitura que falhou (rede, 4xx/5xx, corpo sem a lista). Antes a falha virava lista
  // vazia, e o cancelamento saía mesmo assim com o 501 — o código que o iFood não tinha oferecido.
  async motivosCancelamento(
    ig: IntegIfood,
    orderId: string,
  ): Promise<{ ok: true; lista: Array<{ code: string; description: string }> } | { ok: false; erro: string }> {
    try {
      const res = await this.req(ig, `/order/v1.0/orders/${orderId}/cancellationReasons`, { method: 'GET' });
      if (res.status === 204) {
        this.logger.warn(`cancellationReasons ${orderId.slice(0, 8)} 204: o iFood não ofereceu motivo`);
        return { ok: true, lista: [] };
      }
      if (!res.ok) {
        this.logger.warn(`cancellationReasons ${orderId.slice(0, 8)} ${res.status}`);
        return { ok: false, erro: `HTTP ${res.status}` };
      }
      const j: any = await res.json().catch(() => undefined);
      const bruto: any[] | null = Array.isArray(j) ? j : Array.isArray(j?.reasons) ? j.reasons : null;
      if (!bruto) {
        this.logger.warn(`cancellationReasons ${orderId.slice(0, 8)}: resposta sem a lista de motivos`);
        return { ok: false, erro: 'resposta sem a lista de motivos' };
      }
      const lista = bruto
        .map((m: any) => ({
          code: String(m?.code ?? m?.cancelCodeId ?? m?.cancellationCode ?? ''),
          description: String(m?.description ?? m?.reason ?? ''),
        }))
        .filter((m: { code: string }) => m.code);
      // A lista com itens que não se leem (nenhum com código) não é "o iFood não ofereceu motivo": é leitura que falhou.
      if (bruto.length && !lista.length) return { ok: false, erro: 'motivos sem código' };
      this.logger.log(`cancellationReasons ${orderId.slice(0, 8)} OK (${lista.length} motivos)`);
      return { ok: true, lista };
    } catch (e: any) {
      this.logger.warn(`cancellationReasons ${orderId.slice(0, 8)} falhou: ${e?.message ?? e}`);
      return { ok: false, erro: String(e?.message ?? e) };
    }
  }

  /**
   * Pede o cancelamento ao iFood. `true` = o iFood aceitou o PEDIDO de cancelar (202 — o resultado vem depois, pelo CAN ou
   * pelo CARF); `false` = não saiu ou foi recusado na hora (fica pendente e a reconciliação tenta de novo); `'sem_motivo'` = o
   * iFood respondeu que não há motivo de cancelamento para este pedido — não há como pedir (INT-R1-82).
   */
  async cancelar(ig: IntegIfood, orderId: string, _motivo?: string): Promise<boolean | 'sem_motivo'> {
    // 0) Consulta os detalhes do pedido antes de cancelar (requisito do iFood:
    //    confirmação/cancelamento só são permitidos após consultar o pedido).
    await this.pedido(ig, orderId).catch(() => null);
    // 1) Consulta os motivos válidos para o pedido (exigido pela homologação). A leitura que falhou NÃO envia (INT-R1-82):
    //    antes saía o 501 sem o iFood o ter oferecido; agora fica pendente e a reconciliação tenta de novo.
    const motivos = await this.motivosCancelamento(ig, orderId);
    if (!motivos.ok) {
      this.logger.warn(`requestCancellation ${orderId.slice(0, 8)} não enviado: os motivos não foram lidos (${motivos.erro}) — fica pendente`);
      return false;
    }
    // 2) O código sai SEMPRE da lista deste pedido, pelo que a loja escreveu (INT-R1-82: "Item indisponível" saía com o 501
    //    — "problemas de sistema" — mesmo com o 503 oferecido). Lista vazia: não há o que pedir.
    const motivo = escolherMotivoDoCancelamento(motivos.lista, _motivo);
    if (!motivo) {
      this.logger.warn(`requestCancellation ${orderId.slice(0, 8)} não enviado: o iFood não ofereceu motivo de cancelamento`);
      return 'sem_motivo';
    }
    // 3) O corpo do requestCancellation exige DOIS campos: `cancellationCode` (o
    //    CÓDIGO do motivo, ex.: "501") e `reason` (a DESCRIÇÃO/texto). Mandar só
    //    `reason` dá 400 "Field 'cancellationCode' is required". O texto da loja vai SEM
    //    o "(autorizado por …)" — o nome de quem autorizou não é do iFood.
    const reason = motivoParaOCanal(_motivo) || motivo.description || 'Problema no estabelecimento';
    return this.acao(
      ig,
      orderId,
      'requestCancellation',
      JSON.stringify({ cancellationCode: motivo.code, reason }),
    );
  }

  // ===== Blindagem do cancel (não repetir a falha da homologação) =====
  // O cancel do kanban NÃO é mais fire-and-forget: se o requestCancellation falhar
  // (rede/queda/status), o pedido entra em config.pendingCancels e o poller reenvia
  // com backoff até o iFood aceitar. Evita "cancelado local, não cancelado no iFood".
  // Devolve se o iFood aceitou AGORA (false = ficou pendente para o reenvio) — só para o registro
  // do envio na linha do tempo do pedido; o envio e a blindagem são os mesmos.
  // O iFood sem motivo para o pedido (INT-R1-82): não há o que reenviar — o caso na central, e o registro do envio diz por quê.
  async cancelarComBlindagem(tenantId: string, orderId: string, motivo?: string): Promise<boolean | NaoEnviado> {
    const ig = await this.integracaoDoTenant(tenantId);
    if (!ig) return false;
    const r = await this.cancelar(ig, orderId, motivo);
    if (r === true) {
      await this.limparCancelPendente(ig, orderId);
      return true;
    }
    if (r === 'sem_motivo' && (await this.avisarCancelamentoNaoFeito(ig, orderId, 'sem-motivo'))) {
      await this.limparCancelPendente(ig, orderId);
      return new NaoEnviado('o iFood não ofereceu motivo de cancelamento para este pedido — ele segue ativo no iFood (caso na central)');
    }
    // A falha (ou o caso do "sem motivo" que não gravou): pendente, e a reconciliação tenta de novo.
    await this.marcarCancelPendente(ig, orderId, motivo);
    return false;
  }

  /**
   * O caso na central do cancelamento que não valeu no iFood (`ifood-cancelamento.ts`). `true` = gravado (ou já existia, ou o
   * pedido não está no Regem); `false` = a gravação falhou — quem chama mantém o pendente e tenta de novo (V147).
   */
  private async avisarCancelamentoNaoFeito(
    ig: IntegIfood,
    orderId: string,
    tipo: 'sem-motivo' | 'desistido',
    info: { tentativas?: number } = {},
  ): Promise<boolean> {
    try {
      const ped = await pedidoDoIfood(this.db, ig.tenantId, orderId);
      if (!ped) {
        this.logger.warn(`cancel ${orderId.slice(0, 8)} (${tipo}): o pedido não está no Regem — sem caso`);
        return true;
      }
      const r = await abrirCasoDoCancelamento(this.db, (e, p) => this.events?.emit(e, p), ig, orderId, ped, tipo, tipo, info);
      if (r.aberto) this.logger.warn(`cancel ${orderId.slice(0, 8)} (${tipo}): o pedido segue ativo no iFood — caso na central`);
      return true;
    } catch (e: any) {
      this.logger.warn(`cancel ${orderId.slice(0, 8)} (${tipo}): o caso não gravou — ${e?.message ?? e} — fica pendente`);
      return false;
    }
  }

  /**
   * O CARF — o iFood RECUSOU o cancelamento (INT-R1-73): o caso na central, gravado antes da confirmação. `gravado = false`: não
   * gravou (o poller não confirma e o evento volta). Sem o id do pedido no evento: a forma vai à telemetria (ERR-421).
   */
  async registrarCancelamentoRecusado(ig: IntegIfood, ev: any): Promise<{ gravado: boolean; aberto: boolean }> {
    if (!String(ev?.orderId ?? '').trim()) return { gravado: await this.anotarEventoNaoTratado(ig, ev), aberto: false };
    const r = await registrarCancelamentoRecusadoIfood(this.db, (e, p) => this.events?.emit(e, p), ig, ev);
    if (!r.achou) this.logger.warn(`cancelamento recusado pelo iFood do pedido ${String(ev.orderId).slice(0, 8)}, que não está no Regem`);
    return { gravado: true, aberto: r.aberto };
  }

  /** O CAN chegou: os casos do cancelamento que não valeu deste pedido saem da fila. Lança se não gravou (o CAN volta). */
  resolverCancelamentoNaoFeito(ig: IntegIfood, orderId: string): Promise<number> {
    return resolverCancelamentoNaoFeito(this.db, (e, p) => this.events?.emit(e, p), ig.tenantId, orderId);
  }

  /** O desfecho que o iFood mandou ANTES do pedido chegar (CAN ou CON antes do PLC, INT-R2-02): guardado por pedido (V82). */
  desfechosAntesDoPedido(ig: IntegIfood): DesfechosAntesDoPedido {
    return desfechosAntesDoPedido(this.db, ig.id);
  }

  /** O aceite (CFM) que o iFood mandou ANTES do pedido chegar (INT-R1-44): guardado por pedido (V82). */
  aceitesAntesDoPedido(ig: IntegIfood): AceitesAntesDoPedido {
    return aceitesAntesDoPedido(this.db, ig.id);
  }

  // Só a entrada DESTE pedido, mesclada no banco (ERR-474): a cópia da config em memória apagava o pendente de outro
  // pedido cancelado ao mesmo tempo (e qualquer chave gravada no meio por outro escritor).
  private async marcarCancelPendente(ig: IntegIfood, orderId: string, motivo?: string): Promise<void> {
    const pend = await marcarCancelPendenteNoBanco(this.db, ig.id, orderId, { motivo });
    ig.config = { ...(ig.config ?? {}), pendingCancels: pend };
    this.logger.warn(`cancel ${orderId.slice(0, 8)} pendente (reconciliação vai reenviar)`);
  }

  private async limparCancelPendente(ig: IntegIfood, orderId: string): Promise<void> {
    if (!ig.config?.pendingCancels?.[orderId]) return;
    const pend = await tirarCancelPendente(this.db, ig.id, orderId);
    if (pend) ig.config = { ...(ig.config ?? {}), pendingCancels: pend };
  }

  // Reenvia os cancelamentos pendentes de uma loja (chamado pelo poller a cada 30s).
  // Desiste após 20 tentativas, pra não reenviar eternamente — e a desistência vira caso na central ANTES de o pendente sair
  // (antes era só uma linha de log: o pedido ficava cancelado no Regem e ativo no iFood sem ninguém saber — V147). O "sem
  // motivo" do iFood (INT-R1-82) também sai do pendente com o caso. Cada pedido grava só a entrada dele (ERR-474).
  async reconciliarCancels(ig: IntegIfood): Promise<number> {
    const pend = { ...(ig.config?.pendingCancels ?? {}) };
    const ids = Object.keys(pend);
    if (!ids.length) return 0;
    let feitos = 0;
    for (const orderId of ids) {
      const p = pend[orderId] ?? {};
      let agora: Record<string, any> | null;
      if ((p.attempts ?? 0) >= 20) {
        // O caso não gravou: o pendente fica e o próximo ciclo tenta de novo (sem somar tentativa).
        if (!(await this.avisarCancelamentoNaoFeito(ig, orderId, 'desistido', { tentativas: Number(p.attempts) || 20 }))) continue;
        agora = await tirarCancelPendente(this.db, ig.id, orderId);
        this.logger.warn(`cancel ${orderId.slice(0, 8)} DESISTIDO após 20 tentativas — caso na central`);
      } else {
        const r = await this.cancelar(ig, orderId, p.motivo);
        if (r === true) {
          agora = await tirarCancelPendente(this.db, ig.id, orderId);
          feitos++;
        } else if (r === 'sem_motivo' && (await this.avisarCancelamentoNaoFeito(ig, orderId, 'sem-motivo'))) {
          agora = await tirarCancelPendente(this.db, ig.id, orderId);
        } else {
          agora = await marcarCancelPendenteNoBanco(this.db, ig.id, orderId, {});
        }
      }
      if (agora) ig.config = { ...(ig.config ?? {}), pendingCancels: agora };
    }
    return feitos;
  }
}
