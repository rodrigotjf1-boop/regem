import {
  BadRequestException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { and, eq, sql } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { integracao } from '../../../db/schema';
import { DeliveryService } from '../../delivery/delivery.service';
import { agendamentoCardapioWeb, mapStatusExterno, SOLICITACAO_DE_CANCELAMENTO_CW } from '../../delivery/adapters';
import { fetchExterno } from '../../../common/fetch-externo';
import { CanalSemLeituraValida } from '../../../common/falhas-do-poller';
import { custoDaImportacao } from '../../../common/custo-importado';
import { mesclarNoConfigDaIntegracao } from '../config-da-integracao';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { codigoDoItemCW, gruposDoItemCW, planoDosComplementosCW, type GrupoLocalCW, type TrocaDeCodigoCW } from './catalogo-cw';
import { operacaoDoCardapioWeb, type AcaoCardapioWeb } from './acoes-do-status';
import { NaoEnviado } from '../../delivery/pedido-envio';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Cliente da API Aberta do Cardápio Web (docs.cardapioweb.com).
// Auth = OAuth 2.0 authorization_code + PKCE ("CW App Store"): o app "Regem" é
// aprovado na App Store, a loja instala e autoriza por consentimento (portal),
// e cada instalação gera um par access_token (2h) + refresh_token vinculado a
// (app + loja). Guardamos por integração (canal 'cardapio_web'):
//   token = access_token  ·  config.refreshToken / config.tokenExp / config.env
//   merchantId = id do estabelecimento no CW (preenchido quando conhecido)
//   config.pendingState / config.codeVerifier = PKCE em voo (entre conectar e callback)
const CANAL = 'cardapio_web';

/**
 * O pedido que o Cardápio Web recebeu DO iFood (`sales_channel: 'ifood'`). A consulta dele devolve também esses
 * (docs.cardapioweb.com › Pedidos › Polling de pedidos: "Pedidos recebidos através de integrações como o iFood também
 * são retornados nesse endpoint"). Os outros valores (`catalog`, `store_front_catalog`, `portal`, `whatsapp_extension`)
 * são pedidos do próprio Cardápio Web.
 */
export const ehPedidoDoIfood = (o: any): boolean => String(o?.sales_channel ?? '').trim().toLowerCase() === 'ifood';

const temValor = (v: unknown): boolean => v != null && String(v).trim() !== '';

/**
 * A SITUAÇÃO A APLICAR quando a lista da consulta e o detalhe do pedido dizem coisas diferentes (INT-R3-02, auditoria de
 * Integrações, rodada 3, 01/12/2026). O detalhe é lido DEPOIS da lista: é o retrato mais novo. A lista dizia `ready`, a entrega
 * terminava enquanto o Regem buscava o detalhe (`delivered`), e a situação da LISTA vencia — o pedido ficava "pronto" e o
 * cursor andava. Agora vale o detalhe; a lista só vence com o `updated_at` dela mais novo que o do detalhe (os dois campos
 * são da documentação: docs.cardapioweb.com › Pedidos › Polling de pedidos e Consultar detalhes do pedido). Um lado sem a
 * situação: vale o outro (o aviso e a pendência não têm lista — só o detalhe).
 */
export function situacaoMaisNova(lista: any, detalhe: any): unknown {
  const daLista = lista?.status ?? lista?.order_status;
  const doDetalhe = detalhe?.status ?? detalhe?.order_status;
  if (!temValor(doDetalhe)) return daLista;
  if (!temValor(daLista)) return doDetalhe;
  const quandoLista = Date.parse(String(lista?.updated_at ?? ''));
  const quandoDetalhe = Date.parse(String(detalhe?.updated_at ?? ''));
  if (Number.isFinite(quandoLista) && Number.isFinite(quandoDetalhe) && quandoLista > quandoDetalhe) return daLista;
  return doDetalhe;
}

/**
 * A REVISÃO do Cardápio Web que acompanha a situação escolhida por `situacaoMaisNova` (INT-R4-03): o `updated_at` do lado que
 * venceu, em ms. `null` = o lado escolhido não trouxe a data (o caso abre e fecha como antes, sem comparar).
 */
export function revisaoDaSituacao(lista: any, detalhe: any): number | null {
  const daLista = lista?.status ?? lista?.order_status;
  const doDetalhe = detalhe?.status ?? detalhe?.order_status;
  const quandoLista = Date.parse(String(lista?.updated_at ?? ''));
  const quandoDetalhe = Date.parse(String(detalhe?.updated_at ?? ''));
  const venceuALista =
    !temValor(doDetalhe) ||
    (temValor(daLista) && Number.isFinite(quandoLista) && Number.isFinite(quandoDetalhe) && quandoLista > quandoDetalhe);
  const ms = venceuALista ? quandoLista : quandoDetalhe;
  return Number.isFinite(ms) ? ms : null;
}

/** A revisão guardada de cada pedido vale 12 h (os avisos fora de ordem chegam em minutos): a mais velha sai na gravação. */
const VALIDADE_DA_REVISAO_MS = 12 * 3_600_000;

/**
 * O servidor da loja ainda vai aceitar o pedido: o reflexo da situação foi ADIADO (`refletirStatusExterno` → 'adiado', V53).
 * Não é "aplicado" (INT-R4-02): quem chama guarda a pendência do pedido (retomada pelo id a cada ciclo, inclusive com a lista
 * vazia) antes de responder ao canal ou andar o cursor.
 */
export class ReflexoAdiadoNoCardapioWeb extends Error {
  constructor(readonly pedidoId: string) {
    super(`o servidor da loja ainda vai aceitar o pedido ${pedidoId.slice(0, 24)} — a situação do Cardápio Web fica pendente`);
  }
}

/** O pedido da lista que não foi tratado (o detalhe não veio, a gravação falhou) — vira pendência se o cursor passar dele. */
type PedidoQueFalhou = { id: string; atualizadoEm: string | null; erro: string };

/**
 * O que o aviso (webhook) fez com o pedido — a resposta 200 só sai com ele aplicado, barrado, guardado (INT-R3-01) ou
 * IGNORADO: o Cardápio Web disse que o pedido não existe (definitivo — nada de pendência).
 */
export type RespostaDoAviso = { ok: true; situacao: 'aplicado' | 'barrado' | 'pendente' | 'ignorado' };

/** Quantas pendências de detalhe cada ciclo retoma, no máximo (as mais antigas primeiro). */
const PENDENCIAS_POR_CICLO = 20;
/** Na 10ª tentativa (~1 h 15 min de espera somada: 30 s dobrando até 15 min) o log vira erro, uma vez. */
const TENTATIVAS_ATE_O_ERRO = 10;
/**
 * O TETO de pendências guardadas por integração. Sem ele, o aviso forjado com `order_id` inventado (na rota pública, a 120 por
 * minuto) enchia o `integracao.config` — e cada uma era tentada para sempre. No teto, a nova não entra: o aviso responde 503
 * (o Cardápio Web repete; a consulta de 30 s também pega o pedido real) e a consulta não anda o cursor.
 */
export const TETO_DE_PENDENCIAS = 200;
const erroCurto = (e: any): string => String(e?.message ?? e).slice(0, 160);

/**
 * O id do pedido do Cardápio Web: um número (docs.cardapioweb.com › Webhooks › Eventos: `order_id` number; Pedidos › Consultar
 * detalhes do pedido: o `id` inteiro). Fora disso, null — e o texto nunca vai ao caminho da URL do detalhe (antes o
 * `order_id` "../catalog" virava `GET /api/partner/v1/catalog`, que responde 200 com o cardápio).
 */
export const idDoPedidoCw = (v: unknown): string | null => {
  const s = String(v ?? '').trim();
  return /^\d{1,20}$/.test(s) ? s : null;
};

/**
 * O DETALHE DISSE QUE O PEDIDO NÃO EXISTE — definitivo, nunca pendência. Contrato: `GET /api/partner/v1/orders/{order_id}`
 * responde 404 `OrderNotFound` ("Pedido não encontrado", `code: 4041`) — docs.cardapioweb.com › Pedidos › Consultar detalhes
 * do pedido, lido em 01/12/2026. O 410 (não existe mais) e o id que não é número valem o mesmo. Tempo esgotado, rede, 429,
 * 5xx e 401/403 (credencial) são PASSAGEIROS: viram pendência.
 */
export class PedidoInexistenteNoCardapioWeb extends Error {
  constructor(
    readonly pedidoId: string,
    readonly status: number,
  ) {
    super(`o Cardápio Web diz que o pedido ${pedidoId.slice(0, 24)} não existe${status ? ` (HTTP ${status})` : ' (id inválido)'}`);
  }
}
const RESPOSTAS_DE_PEDIDO_INEXISTENTE = new Set([404, 410]);

/** A integração já tem `TETO_DE_PENDENCIAS` pendências guardadas: a nova não entra. */
export class TetoDePendenciasDoCardapioWeb extends Error {
  constructor() {
    super(`o teto de ${TETO_DE_PENDENCIAS} pendências do Cardápio Web foi atingido`);
  }
}

/** Uma linha de log por chave a cada `intervaloMs`, no máximo (o mapa é do processo: some no reinício, de propósito). */
function deVezEmQuando(mapa: Map<string, number>, chave: string, intervaloMs: number, agora = Date.now()): boolean {
  const ultima = mapa.get(chave) ?? 0;
  if (agora - ultima < intervaloMs) return false;
  mapa.set(chave, agora);
  return true;
}

type Ambiente = 'sandbox' | 'producao';

function bases(env: Ambiente) {
  return env === 'producao'
    ? {
        api: 'https://integracao.cardapioweb.com',
        portal: 'https://www.portal.cardapioweb.com/cw-apps',
      }
    : {
        api: 'https://integracao.sandbox.cardapioweb.com',
        portal: 'https://portal.sandbox.cardapioweb.com/cw-apps',
      };
}

function base64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export interface IntegCW {
  id: string;
  tenantId: string;
  unidadeId: string | null;
  merchantId: string | null;
  token: string | null;
  config: any;
}

@Injectable()
export class CardapioWebService {
  private readonly logger = new Logger('CardapioWeb');
  // As linhas de log com teto (por integração): o aviso aceito SEM o token (1 por hora) e o teto das pendências (1 por ciclo).
  private readonly avisoSemToken = new Map<string, number>();
  private readonly avisoDoTeto = new Map<string, number>();
  /**
   * O PRAZO DO AVISO (INT-R4-08): o Cardápio Web só dá o aviso por entregue com HTTP 200 em até 5 s (docs.cardapioweb.com ›
   * Webhooks › Visão geral, "Retornando HTTP 200"). O aviso tenta tratar o pedido até este prazo; passou dele (o detalhe
   * demorou), o pedido vira pendência durável e a resposta sai — o tratamento segue em segundo plano. A folga até os 5 s cobre a
   * rede e a gravação da pendência.
   */
  prazoDoAvisoMs = 3_000;
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    // forwardRef dos dois lados: DeliveryService também injeta este serviço
    // (status back) → dependência circular resolvida no bootstrap do Nest.
    @Inject(forwardRef(() => DeliveryService))
    private readonly delivery: DeliveryService,
    // O aviso à central quando abre/fecha a solicitação de cancelamento (INT-R2-01). Opcional: os testes montam sem ele.
    @Optional() private readonly events?: EventEmitter2,
    // A troca do código posicional na reimportação fica na trilha (V57: "de → para → id"). Opcional: os testes montam sem ela.
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  private get env(): Ambiente {
    return (process.env.CARDAPIOWEB_ENV as Ambiente) === 'producao' ? 'producao' : 'sandbox';
  }
  private get clientId(): string {
    return process.env.CARDAPIOWEB_CLIENT_ID ?? '';
  }
  private get redirectUri(): string {
    // Deve ser IDÊNTICA à Redirect URI registrada no app do Cardápio Web.
    const base = (process.env.API_PUBLIC_URL ?? process.env.APP_URL ?? '').replace(/\/+$/, '');
    return (
      process.env.CARDAPIOWEB_REDIRECT_URI ??
      `${base}/api/v1/integracoes/cardapio-web/oauth/callback`
    );
  }

  // ===== Persistência (uma integração 'cardapio_web' por tenant) =====
  // Grava SÓ as chaves dadas na configuração, mesclando no banco (ERR-475): o fim do ciclo de leitura regravava a cópia
  // inteira e devolvia o `refreshToken`/`tokenExp` velhos que a renovação tinha trocado no meio. Devolve o config.
  private gravarNoConfig(
    id: string,
    parcial: Record<string, unknown>,
    opcoes?: Parameters<typeof mesclarNoConfigDaIntegracao>[3],
  ): Promise<Record<string, any> | null> {
    return mesclarNoConfigDaIntegracao(this.db, id, parcial, opcoes);
  }

  private async doTenant(tenantId: string): Promise<IntegCW | null> {
    const [r] = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, CANAL)));
    if (!r) return null;
    return {
      id: r.id,
      tenantId: r.tenantId,
      unidadeId: r.unidadeId ?? null,
      merchantId: r.merchantId ?? null,
      token: r.token,
      config: r.config ?? {},
    };
  }

  private async porState(state: string): Promise<IntegCW | null> {
    // Callback é público (redirect do navegador) — achamos o tenant pelo state.
    const rows = await this.db.select().from(integracao).where(eq(integracao.canal, CANAL));
    const r = rows.find((x: any) => (x.config ?? {}).pendingState === state);
    if (!r) return null;
    return {
      id: r.id,
      tenantId: r.tenantId,
      unidadeId: r.unidadeId ?? null,
      merchantId: r.merchantId ?? null,
      token: r.token,
      config: r.config ?? {},
    };
  }

  // ===== 1) Iniciar consentimento (gera PKCE + URL do portal) =====
  async iniciarConexao(tenantId: string, unidadeId: string | null): Promise<{ url: string }> {
    if (!this.clientId) {
      throw new Error('CARDAPIOWEB_CLIENT_ID não configurado (registre o app na CW App Store).');
    }
    const state = base64url(randomBytes(24));
    const codeVerifier = base64url(randomBytes(48)); // 64 chars, dentro de 43–128
    const codeChallenge = base64url(createHash('sha256').update(codeVerifier).digest());
    const env = this.env;

    const existente = await this.doTenant(tenantId);
    const novaConfig = { env, pendingState: state, codeVerifier };
    if (existente) {
      await this.gravarNoConfig(existente.id, novaConfig);
    } else {
      await this.db.insert(integracao).values({
        tenantId,
        unidadeId,
        canal: CANAL,
        ativo: false,
        clientId: this.clientId,
        config: novaConfig,
      });
    }

    const p = new URLSearchParams({
      client_id: this.clientId,
      state,
      redirect_uri: this.redirectUri,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });
    return { url: `${bases(env).portal}?${p.toString()}` };
  }

  // ===== 2) Callback: troca code → tokens e ativa a integração =====
  async concluirConexao(code: string, state: string): Promise<{ ok: boolean; tenantId?: string }> {
    const ig = await this.porState(state);
    if (!ig) {
      this.logger.warn('callback com state desconhecido');
      return { ok: false };
    }
    const env: Ambiente = (ig.config?.env as Ambiente) ?? this.env;
    const codeVerifier = ig.config?.codeVerifier as string;
    try {
      const res = await fetchExterno(`${bases(env).api}/api/partner/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: this.clientId,
          code,
          redirect_uri: this.redirectUri,
          code_verifier: codeVerifier,
        }).toString(),
      });
      if (!res.ok) {
        this.logger.error(`token ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
        return { ok: false, tenantId: ig.tenantId };
      }
      const j: any = await res.json();
      const tokenExp = Date.now() + (Number(j.expires_in) || 7200) * 1000;
      // O que não veio na resposta sai da configuração (era o que a cópia inteira fazia), junto com o PKCE em voo.
      const vazios = [j.refresh_token == null && 'refreshToken', j.scope == null && 'scope'].filter(Boolean) as string[];
      await this.gravarNoConfig(
        ig.id,
        { env, tokenExp, refreshToken: j.refresh_token ?? undefined, scope: j.scope ?? undefined },
        { tirar: ['pendingState', 'codeVerifier', ...vazios], colunas: { token: j.access_token, ativo: true } },
      );
      this.logger.log(`conectado tenant=${ig.tenantId} scope=${j.scope}`);
      return { ok: true, tenantId: ig.tenantId };
    } catch (e: any) {
      this.logger.error(`callback falhou: ${e?.message ?? e}`);
      return { ok: false, tenantId: ig.tenantId };
    }
  }

  // ===== 3) Token válido (refresh reativo antes de expirar) =====
  private async tokenValido(ig: IntegCW): Promise<string | null> {
    const exp = Number(ig.config?.tokenExp ?? 0);
    if (ig.token && exp > Date.now() + 60000) return ig.token;
    const refresh = ig.config?.refreshToken as string | undefined;
    if (!refresh) return ig.token; // sem refresh: usa o que tem (pode 401 e reconectar)
    const env: Ambiente = (ig.config?.env as Ambiente) ?? this.env;
    try {
      const res = await fetchExterno(`${bases(env).api}/api/partner/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: this.clientId,
          refresh_token: refresh,
        }).toString(),
      });
      if (!res.ok) {
        this.logger.warn(`refresh ${res.status}`);
        return ig.token;
      }
      const j: any = await res.json();
      const tokenExp = Date.now() + (Number(j.expires_in) || 7200) * 1000;
      const parcial = { tokenExp, refreshToken: j.refresh_token ?? refresh };
      const config = await this.gravarNoConfig(ig.id, parcial, { colunas: { token: j.access_token } });
      ig.token = j.access_token;
      ig.config = config ?? { ...(ig.config ?? {}), ...parcial };
      return j.access_token;
    } catch (e: any) {
      this.logger.warn(`refresh falhou: ${e?.message ?? e}`);
      return ig.token;
    }
  }

  // true se a integração tem como autenticar (a chave/token fica na coluna token).
  private autenticavel(ig: IntegCW | null): ig is IntegCW {
    return !!(ig && ig.token);
  }

  private async req(ig: IntegCW, path: string, init: RequestInit = {}): Promise<Response> {
    const env: Ambiente = (ig.config?.env as Ambiente) ?? this.env;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...((init.headers as Record<string, string>) ?? {}),
    };
    // Modo chave (X-API-KEY): a chave está em `token` e NÃO há refreshToken.
    // Modo OAuth: há refreshToken → Bearer (com refresh reativo).
    if (ig.token && !ig.config?.refreshToken) {
      headers['X-API-KEY'] = ig.token;
    } else {
      const tk = await this.tokenValido(ig);
      if (!tk) throw new Error('sem token do Cardápio Web');
      headers['Authorization'] = `Bearer ${tk}`;
    }
    return fetchExterno(`${bases(env).api}${path}`, { ...init, headers });
  }

  // ===== 4) Pedidos (F2 usa isto no webhook/poller) =====
  // O detalhe do pedido. `null` = NÃO LEU agora (sem credencial, HTTP passageiro: 401/403, 429, 5xx); a falha de rede e o tempo
  // esgotado lançam. O pedido que NÃO EXISTE (404/410 da documentação, ou o id que não é número) lança
  // `PedidoInexistenteNoCardapioWeb` — definitivo, quem chama não guarda pendência dele.
  async pedido(tenantId: string, orderId: string): Promise<any | null> {
    const id = idDoPedidoCw(orderId);
    if (!id) throw new PedidoInexistenteNoCardapioWeb(String(orderId ?? ''), 0);
    const ig = await this.doTenant(tenantId);
    if (!this.autenticavel(ig)) return null;
    const res = await this.req(ig, `/api/partner/v1/orders/${id}`, { method: 'GET' });
    if (RESPOSTAS_DE_PEDIDO_INEXISTENTE.has(res.status)) throw new PedidoInexistenteNoCardapioWeb(id, res.status);
    return res.ok ? res.json().catch(() => null) : null;
  }

  // Polling de reconciliação (fallback do webhook): pedidos alterados desde X.
  // `null` = NÃO LEU (sem credencial, rede, HTTP fora de 2xx, corpo sem a lista) — diferente da lista vazia. INT-R1-14
  // (auditoria de Integrações, 28/11/2026): antes as duas viravam `[]`, e o poller andava o cursor depois de um 503 — o
  // pedido de antes da folga de 60 s saía da consulta seguinte e só voltava se mudasse de situação.
  async listarDesde(tenantId: string, desdeIso: string, status?: string[]): Promise<any[] | null> {
    const ig = await this.doTenant(tenantId);
    if (!this.autenticavel(ig)) {
      this.logger.warn(`listarDesde: tenant ${tenantId} SEM chave/token salvo (clicou Salvar?)`);
      return null;
    }
    const env: Ambiente = (ig.config?.env as Ambiente) ?? this.env;
    const p = new URLSearchParams({ updated_since: desdeIso });
    (status ?? []).forEach((s) => p.append('status[]', s));
    let res: Response;
    try {
      res = await this.req(ig, `/api/partner/v1/orders?${p.toString()}`, { method: 'GET' });
    } catch (e: any) {
      this.logger.warn(`listarDesde fetch falhou @${bases(env).api} [${env}]: ${e?.message ?? e}`);
      return null;
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      this.logger.warn(`listarDesde ${res.status} @${bases(env).api} [${env}]: ${body.slice(0, 250)}`);
      return null;
    }
    const j = await res.json().catch(() => null);
    const arr = Array.isArray(j) ? j : Array.isArray(j?.orders) ? j.orders : Array.isArray(j?.data) ? j.data : null;
    if (!arr) {
      this.logger.warn(`listarDesde tenant=${tenantId} [${env}]: resposta sem a lista de pedidos`);
      return null;
    }
    this.logger.log(`listarDesde tenant=${tenantId} [${env}]: ${arr.length} pedido(s) na janela`);
    return arr;
  }

  // ===== 5) Status de volta (Regem → Cardápio Web) =====
  // Endpoints reais do CW (docs.cardapioweb.com › Pedidos): confirm | start_preparation (o agendado: scheduled_confirmed →
  // confirmed) | prepared (a etapa `ready` do Regem: preparado na cozinha, NÃO liberado) | dispatch (libera a retirada —
  // waiting_to_catch — ou a saída para entrega — released) | delivered (só delivery já released) | finalize | cancel. Qual
  // mandar em cada etapa do Regem: `acoesDoCardapioWeb` (INT-R1-13); o caminho de cada uma: `operacaoDoCardapioWeb`
  // (INT-R1-71). Chamado pelo DeliveryService a cada transição do pedido. Best-effort.
  async statusBack(
    tenantId: string,
    orderId: string,
    acao: AcaoCardapioWeb,
    motivo?: string,
  ): Promise<boolean | NaoEnviado> {
    const operacao = operacaoDoCardapioWeb(acao);
    if (!operacao) return new NaoEnviado(`ação "${acao}" não existe no Cardápio Web`);
    const ig = await this.doTenant(tenantId);
    if (!this.autenticavel(ig)) return false;
    if (acao === 'start_preparation') {
      // INT-R1-78: "Iniciar preparação" só vale para o agendado AINDA em `scheduled_confirmed` (documentação: "O pedido deve ser
      // um pedido agendado e deve estar no status scheduled_confirmed"). O que já começou lá (a loja iniciou pelo portal, ou a
      // etapa repetiu) não leva a operação de novo — a repetição seria recusada (4003) e apareceria como falha. Sem a leitura
      // do detalhe (null, rede), manda: o canal decide.
      const atual = await this.pedido(tenantId, orderId).catch(() => null);
      const situacao = String(atual?.status ?? '').trim().toLowerCase();
      if (situacao && situacao !== 'scheduled_confirmed') {
        return new NaoEnviado(`o preparo já tinha começado no Cardápio Web (${situacao})`, false);
      }
    }
    const body =
      acao === 'cancel' && motivo ? JSON.stringify({ cancellation_reason: motivo }) : '{}';
    const res = await this.req(ig, `/api/partner/v1/orders/${orderId}/${operacao}`, {
      method: 'POST',
      body,
    }).catch(() => null);
    return !!res && res.ok;
  }

  // ===== Modo chave (X-API-KEY) — caminho rápido p/ uma loja =====
  // A loja gera a chave no painel (Configurações → Integrações → API de
  // integração) e informa o "código da loja"; guardamos e passamos a puxar.
  async salvarChave(
    tenantId: string,
    unidade: { escolhida: string | null; atual: string | null },
    apiKey: string,
    codigoLoja: string | null,
    ambiente?: string,
  ): Promise<{ ok: boolean }> {
    // A chave gerada no painel da loja é do ambiente daquela conta (a loja real
    // fica em produção). Default: CARDAPIOWEB_ENV.
    const existente = await this.doTenant(tenantId);
    // A LOJA que recebe os pedidos (INT-R1-64, auditoria de Integrações R2): na edição, só a escolha EXPRESSA muda (a
    // ausente mantém a ligada — V16; antes a loja do topo da sessão entrava no lugar e os pedidos passavam a cair em outra
    // loja); ligação nova: a escolhida ou a do topo. A escolhida é conferida na empresa antes de gravar (V130).
    if (unidade.escolhida) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(unidade.escolhida))
        throw new BadRequestException('Esta loja não é desta empresa.');
      const r: any = await this.db.execute(sql`
        select 1 from unidade where id = ${unidade.escolhida}::uuid and tenant_id = ${tenantId}::uuid and deleted_at is null`);
      if (!(r?.rows ?? r)?.length) throw new BadRequestException('Esta loja não é desta empresa.');
    }
    const unidadeId = existente ? unidade.escolhida : unidade.escolhida ?? unidade.atual;
    // Sem `ambiente` no pedido: MANTÉM o da integração existente. Antes caía no padrão do servidor
    // (CARDAPIOWEB_ENV — sandbox quando ausente) e SUBSTITUÍA a config: reproduzido (set/2026) que
    // salvar de novo o formulário levava a loja de produção para sandbox e apagava o resto da config.
    const envAtual = (existente?.config as any)?.env as Ambiente | undefined;
    const env: Ambiente =
      ambiente === 'producao' ? 'producao' : ambiente === 'sandbox' ? 'sandbox' : envAtual ?? this.env;
    // Modo chave: a chave vai na coluna `token` (convenção das integrações);
    // config guarda só o ambiente (sem resíduo do fluxo OAuth). Chave vazia
    // mantém a atual (padrão do painel: "deixe em branco para manter").
    const tokenNovo = apiKey && apiKey.trim() ? apiKey.trim() : undefined;
    // Troca de AMBIENTE zera o que era do outro ambiente; mesmo ambiente preserva o resto — mesclando no banco, e não
    // regravando a cópia (ERR-475: o cursor ou o token gravados no meio voltavam atrás).
    const config = { env };
    const colunas = {
      merchantId: codigoLoja ?? existente?.merchantId ?? null,
      ativo: true,
      ...(unidadeId ? { unidadeId } : {}),
      ...(tokenNovo ? { token: tokenNovo } : {}),
    };
    if (existente && envAtual === env) {
      await this.gravarNoConfig(existente.id, config, { colunas });
    } else if (existente) {
      await this.db
        .update(integracao)
        .set({ ...colunas, config, updatedAt: new Date() })
        .where(eq(integracao.id, existente.id));
    } else {
      await this.db.insert(integracao).values({
        tenantId,
        unidadeId,
        canal: CANAL,
        ativo: true,
        merchantId: codigoLoja,
        token: tokenNovo ?? null,
        config,
      });
    }
    return { ok: true };
  }

  // Unidade destino do pedido: a da integração ou, se não vinculada, a matriz
  // do tenant (senão fica com unidade_id null e some do painel filtrado por loja).
  private async unidadeDestino(tenantId: string, unidadeIg: string | null): Promise<string | null> {
    if (unidadeIg) return unidadeIg;
    const r: any = await this.db.execute(sql`
      select id from unidade
      where tenant_id = ${tenantId} and deleted_at is null
      order by (tipo = 'matriz') desc, created_at asc
      limit 1
    `);
    return (r?.rows ?? r)?.[0]?.id ?? null;
  }

  /**
   * O PEDIDO DO iFOOD QUE O CARDÁPIO WEB TAMBÉM DEVOLVE NÃO ENTRA QUANDO O iFOOD ESTÁ LIGADO DIRETO NO REGEM (decisão do
   * dono, 16/11/2026). A loja com o iFood ligado no Regem E dentro do Cardápio Web receberia o mesmo pedido duas vezes —
   * uma pelo canal `ifood`, outra pelo `cardapio_web` — e viraria duas vendas.
   *  · iFood direto = integração `ifood` ligada da MESMA loja de destino, ou sem loja (V4: da loja OU sem loja);
   *  · o pedido que JÁ entrou pelo Cardápio Web segue sendo acompanhado (as mudanças de situação dele continuam
   *    chegando) — a guarda só barra o que ainda não entrou;
   *  · o resto do Cardápio Web (cardápio, portal, extensão do WhatsApp) entra como sempre.
   */
  private async barrarPedidoDoIfood(tenantId: string, unidadeId: string | null, orderId: string): Promise<boolean> {
    const r: any = await this.db.execute(sql`
      select
        exists (
          select 1 from integracao
           where tenant_id = ${tenantId}::uuid and canal = 'ifood' and ativo = true
             and (unidade_id is null or ${unidadeId}::uuid is null or unidade_id = ${unidadeId}::uuid)
        ) as "ifoodDireto",
        exists (
          select 1 from pedido_externo
           where tenant_id = ${tenantId}::uuid and canal = ${CANAL} and external_id = ${orderId}
        ) as "jaEntrou"`);
    const l = (r.rows ?? r)[0] ?? {};
    return l.ifoodDireto === true && l.jaEntrou !== true;
  }

  /**
   * UM pedido do Cardápio Web — da lista da consulta, do aviso (webhook) ou da pendência: detalhe → `delivery.ingest`
   * (idempotente por externalId) → a situação. `o` = o pedido da lista (`{ id }` quando não há lista). Devolve 'entrou' ou
   * 'barrado' (o pedido do iFood com o iFood direto no Regem); LANÇA quando não tratou — o detalhe não veio, a gravação do
   * pedido ou da situação falhou —, e quem chama decide: o cursor fica, vira pendência, ou o aviso guarda e responde.
   */
  private async ingerirUm(tenantId: string, unidadeId: string | null, o: any): Promise<'entrou' | 'barrado'> {
    const id = o?.id != null ? String(o.id).trim() : '';
    if (!id) throw new Error('pedido sem id');
    // A lista já diz a origem (`sales_channel` do LiteOrder): o barrado nem tem o detalhe buscado.
    if (ehPedidoDoIfood(o) && (await this.barrarPedidoDoIfood(tenantId, unidadeId, id))) {
      this.logger.log(`CW pedido ${id} veio do iFood e o iFood está ligado direto no Regem — não entra (evita a venda em dobro)`);
      return 'barrado';
    }
    const raw = await this.pedido(tenantId, id);
    if (!raw) throw new Error('detalhe indisponível');
    // A lista sem a origem: confere pelo detalhe.
    if (!ehPedidoDoIfood(o) && ehPedidoDoIfood(raw) && (await this.barrarPedidoDoIfood(tenantId, unidadeId, id))) {
      this.logger.log(`CW pedido ${id} veio do iFood e o iFood está ligado direto no Regem — não entra (evita a venda em dobro)`);
      return 'barrado';
    }
    // O AGENDADO leva o início da janela (INT-R2-03): antes a consulta e o aviso gravavam `agendamento` nulo e o pedido ia
    // para a cozinha na hora — a janela ficava só no bruto.
    const agendado = agendamentoCardapioWeb(raw);
    // O pedido que JÁ CHEGA CANCELADO (o irmão do INT-R4-15 no Cardápio Web; V20/ERR-746): entra SEM o aceite automático — a
    // venda e a cozinha nunca abrem — e o cancelamento abaixo o encerra. Antes abria a comanda e mandava à cozinha primeiro.
    const jaCancelado = mapStatusExterno(situacaoMaisNova(o, raw)) === 'cancelado';
    await this.delivery.ingest(tenantId, unidadeId, CANAL, raw, {
      taxaEntrega: Number(raw?.delivery_fee) || 0,
      trocoPara: raw?.payments?.[0]?.change_for ?? undefined,
      ...(agendado ? { agendamento: agendado } : {}),
      ...(jaCancelado ? { naoAutoAceitar: true } : {}),
    });
    // O confirm no CW sai do fluxo do Regem (delivery.aceitar → statusBack). Aqui reflete a situação ATUAL do Cardápio Web —
    // a do detalhe, que é o retrato mais novo (INT-R3-02) —: o pedido que já está pronto/em rota/entregue/cancelado lá não fica
    // preso em "em produção" aqui. A revisão (o `updated_at` do lado escolhido) decide o caso da solicitação (INT-R4-03).
    await this.aplicarSituacao(tenantId, unidadeId, id, situacaoMaisNova(o, raw), revisaoDaSituacao(o, raw));
    return 'entrou';
  }

  /**
   * A situação do Cardápio Web no pedido do Regem. O reflexo que FALHA lança (a lista conta como falha e o cursor não anda; o
   * aviso guarda a pendência) — antes era engolido (INT-R1-14, INT-R3-01).
   *  · `canceling` (INT-R2-01) é SOLICITAÇÃO reversível — "irá para o status `canceled` ou então voltará para o status
   *    anterior" (documentação): o pedido NÃO muda (nada de estorno) e abre o caso de cancelamento na central, como o check 6
   *    da Anota Aí; o cancelamento e o estorno só com `canceled`.
   *  · qualquer outra situação encerra a solicitação aberta (o Cardápio Web decidiu: cancelou ou voltou), DEPOIS do reflexo.
   *  · o reflexo ADIADO (o servidor da loja ainda vai aceitar o pedido — V53) LANÇA `ReflexoAdiadoNoCardapioWeb` (INT-R4-02):
   *    antes ele era tratado como aplicado — o aviso respondia 200, a consulta andava o cursor, nada ficava guardado, e depois do
   *    aceite na loja o pedido ficava só "confirmado". Quem chama guarda a pendência do pedido.
   *  · abrir e fechar o caso só valem com a REVISÃO (`revisaoMs`) mais nova que a guardada para o pedido (INT-R4-03): o aviso
   *    mais velho que terminou por último não reabre o caso nem o fecha.
   */
  private async aplicarSituacao(
    tenantId: string,
    unidadeId: string | null,
    orderId: string,
    bruto: unknown,
    revisaoMs: number | null = null,
  ): Promise<void> {
    const s = String(bruto ?? '').trim().toLowerCase();
    if (s === SOLICITACAO_DE_CANCELAMENTO_CW) {
      const aberta = await this.abrirSolicitacaoDeCancelamento(tenantId, unidadeId, orderId, revisaoMs);
      this.logger.log(`CW pedido ${orderId} status='${s}' → sem mudança (cancelamento em andamento${aberta ? '; caso aberto na central' : ''})`);
      return;
    }
    const st = mapStatusExterno(bruto);
    this.logger.log(`CW pedido ${orderId} status='${s}' → ${st ?? 'fluxo normal'}`);
    if (st && (await this.delivery.refletirStatusExterno(tenantId, CANAL, orderId, st)) === 'adiado') throw new ReflexoAdiadoNoCardapioWeb(orderId);
    if (s) await this.fecharSolicitacaoDeCancelamento(tenantId, orderId, revisaoMs);
  }

  /**
   * A REVISÃO DO PEDIDO (INT-R4-03): grava em `integracao.config.revisaoDoPedidoCw[<pedido>]` a revisão do Cardápio Web —
   * SÓ se for mais nova que a guardada — e devolve a linha quando gravou. Vai num `with` da MESMA instrução que abre ou fecha o
   * caso: a trava da linha da integração ordena dois avisos do mesmo pedido, e o que perde relê a revisão nova e não faz nada.
   * Gravação no nível do item (V82); a entrada de mais de 12 h sai na mesma gravação. A repetição (mesma revisão) não refaz.
   */
  private revisaoMaisNova(tenantId: string, orderId: string, revisaoMs: number) {
    const corte = Date.now() - VALIDADE_DA_REVISAO_MS;
    return sql`
      update integracao
         set config = jsonb_set(
               coalesce(config, '{}'::jsonb), '{revisaoDoPedidoCw}',
               coalesce((select jsonb_object_agg(e.k, e.v)
                           from jsonb_each(case when jsonb_typeof(config -> 'revisaoDoPedidoCw') = 'object'
                                                then config -> 'revisaoDoPedidoCw' else '{}'::jsonb end) as e(k, v)
                          where jsonb_typeof(e.v) = 'number' and (e.v #>> '{}')::numeric > ${corte}::numeric), '{}'::jsonb)
               || jsonb_build_object(${orderId}::text, ${Math.trunc(revisaoMs)}::bigint))
       where tenant_id = ${tenantId}::uuid and canal = ${CANAL}
         and coalesce(case when jsonb_typeof(config -> 'revisaoDoPedidoCw' -> ${orderId}::text) = 'number'
                           then (config -> 'revisaoDoPedidoCw' ->> ${orderId}::text)::numeric end, -1) < ${Math.trunc(revisaoMs)}::numeric
      returning id`;
  }

  /**
   * O CANCELAMENTO EM ANDAMENTO no Cardápio Web (`canceling`, INT-R2-01) vira o caso de cancelamento da central — o mesmo
   * caminho do check 6 da Anota Aí (tipo `cancelamento`, ligado ao pedido; nada de tela nova). Um caso ABERTO por pedido: o
   * `externo_id` (`cancelamento:<pedido>:<n>`, n = os casos anteriores dele) cai no índice único da mig 351 — a consulta e o
   * aviso juntos abrem um só. Um caso RESOLVIDO não reabre (é terminal no sync — `ESTADOS_TERMINAIS`): uma nova solicitação
   * abre o seguinte. Pedido já cancelado ou concluído, ou que não está no Regem: nada. Sem o telefone: a central lê o caso com
   * telefone e sem canal conhecido como WhatsApp (`canalDoCaso`) — o pedido ligado dá o contato.
   */
  private async abrirSolicitacaoDeCancelamento(
    tenantId: string,
    unidadeId: string | null,
    orderId: string,
    revisaoMs: number | null = null,
  ): Promise<boolean> {
    const prefixo = `cancelamento:${orderId}:`;
    const mensagem =
      'Cardápio Web: cancelamento em andamento (pagamento online no cartão). O Cardápio Web confirma o cancelamento ou ' +
      'devolve o pedido à situação anterior — o Regem acompanha e fecha este caso sozinho. Até lá, não despache o pedido.';
    // Com a revisão: só abre se esta solicitação for MAIS NOVA que a última situação do pedido (INT-R4-03), na mesma instrução.
    const comRevisao = revisaoMs != null;
    const r: any = await this.db.execute(sql`
      ${comRevisao ? sql`with rev as (${this.revisaoMaisNova(tenantId, orderId, revisaoMs!)})` : sql``}
      insert into atendimento_chamado (tenant_id, unidade_id, tipo, cliente, pedido_numero, pedido_id, mensagem, canal, externo_id)
      select pe.tenant_id, coalesce(pe.unidade_id, ${unidadeId}::uuid), 'cancelamento', pe.cliente_nome, pe.numero::text, pe.id,
             ${mensagem}, ${CANAL},
             ${prefixo} || (select count(*) from atendimento_chamado c
                             where c.tenant_id = pe.tenant_id and c.canal = ${CANAL} and starts_with(c.externo_id, ${prefixo}))::text
        from pedido_externo pe
       where pe.tenant_id = ${tenantId}::uuid and pe.canal = ${CANAL} and pe.external_id = ${orderId}
         and pe.status not in ('cancelado', 'concluido')
         and not exists (select 1 from atendimento_chamado c
                          where c.tenant_id = pe.tenant_id and c.canal = ${CANAL} and starts_with(c.externo_id, ${prefixo})
                            and c.status = 'aberto')
         ${comRevisao ? sql`and exists (select 1 from rev)` : sql``}
      on conflict (tenant_id, canal, externo_id) where externo_id is not null do nothing
      returning id`);
    const [row] = (r?.rows ?? r) as any[];
    if (!row) return false;
    // Só o id: as telas e o aviso ao gestor relêem a fila, que filtra a loja e o perfil (realtime.gateway).
    this.events?.emit('atendimento.novo', { tenantId, chamado: { id: row.id } });
    return true;
  }

  /**
   * O Cardápio Web decidiu (cancelou ou voltou à situação anterior): o caso da solicitação, se aberto, é resolvido. Com a revisão,
   * só se esta situação for MAIS NOVA que a última do pedido (INT-R4-03) — e a revisão fica guardada mesmo sem caso aberto, para a
   * solicitação mais velha que chegar depois não abrir um.
   */
  private async fecharSolicitacaoDeCancelamento(tenantId: string, orderId: string, revisaoMs: number | null = null): Promise<void> {
    const comRevisao = revisaoMs != null;
    const r: any = await this.db.execute(sql`
      ${comRevisao ? sql`with rev as (${this.revisaoMaisNova(tenantId, orderId, revisaoMs!)})` : sql``}
      update atendimento_chamado set status = 'resolvido', resolvido_em = now(), aguardando_desde = null
       where tenant_id = ${tenantId}::uuid and canal = ${CANAL} and starts_with(externo_id, ${`cancelamento:${orderId}:`})
         and status = 'aberto'
         ${comRevisao ? sql`and exists (select 1 from rev)` : sql``}
      returning id`);
    for (const l of (r?.rows ?? r) as any[]) this.events?.emit('atendimento.mudou', { tenantId, id: l.id, motivo: 'resolveu' });
  }

  // ===== Pendências do detalhe (INT-R1-14) =====
  // O pedido que não foi tratado e que o cursor vai deixar para trás fica em `integracao.config.pendentesDetalhe[<id>]`
  // (quando, o `updated_at` do Cardápio Web, as tentativas e a próxima) e é retomado PELO ID a cada ciclo — o detalhe
  // (`/orders/{id}`) não tem a janela da consulta. Antes, com o cursor 3 h atrasado, o pedido de 75 min atrás que falhava no
  // primeiro detalhe ficava fora da janela seguinte e nunca era gravado. Cada gravação mexe SÓ na entrada do pedido, no banco
  // (V82): a tentativa soma lá. Fica até dar certo (V147); a espera dobra de 30 s até 15 min.

  // O TETO entra na MESMA gravação (V98): a pendência que já existe soma a tentativa sempre; a nova só com menos de
  // `TETO_DE_PENDENCIAS` guardadas — o banco confere e grava de uma vez, e duas chamadas juntas no teto não passam as duas.
  // Recusada pelo teto → `TetoDePendenciasDoCardapioWeb`.
  private async marcarPendente(integracaoId: string, orderId: string, dados: Record<string, unknown>): Promise<Record<string, any> | null> {
    const id = String(orderId);
    const r: any = await this.db.execute(sql`
      update integracao
         set config = jsonb_set(
               coalesce(config, '{}'::jsonb), '{pendentesDetalhe}',
               coalesce(config -> 'pendentesDetalhe', '{}'::jsonb) || jsonb_build_object(${id}::text,
                 ${JSON.stringify(dados)}::jsonb || jsonb_build_object(
                   'desdeMs', coalesce(config -> 'pendentesDetalhe' -> ${id}::text -> 'desdeMs',
                                       to_jsonb((extract(epoch from now()) * 1000)::bigint)),
                   'tentativas', coalesce((config -> 'pendentesDetalhe' -> ${id}::text ->> 'tentativas')::int, 0) + 1,
                   'proximaMs', (extract(epoch from now() + least(interval '15 minutes', interval '30 seconds' *
                                  power(2, least(coalesce((config -> 'pendentesDetalhe' -> ${id}::text ->> 'tentativas')::int, 0), 10))))
                                 * 1000)::bigint)))
       where id = ${integracaoId}::uuid
         and (coalesce(config -> 'pendentesDetalhe', '{}'::jsonb) ? ${id}::text
              or jsonb_array_length(jsonb_path_query_array(coalesce(config -> 'pendentesDetalhe', '{}'::jsonb), '$.*'))
                 < ${TETO_DE_PENDENCIAS})
      returning config -> 'pendentesDetalhe' -> ${id}::text as pend`);
    const [l] = (r?.rows ?? r) as any[];
    if (l) return (l.pend as Record<string, any>) ?? null;
    const existe: any = await this.db.execute(sql`select 1 from integracao where id = ${integracaoId}::uuid`);
    if (((existe?.rows ?? existe) as any[]).length) throw new TetoDePendenciasDoCardapioWeb();
    throw new Error('integração do Cardápio Web não encontrada para guardar a pendência');
  }

  /** O teto das pendências, no log: uma linha por integração a cada ciclo do poller (30 s), no máximo. */
  private avisarDoTeto(integracaoId: string, tenantId: string, origem: string): void {
    if (deVezEmQuando(this.avisoDoTeto, integracaoId, 30_000)) {
      this.logger.error(`tenant ${tenantId}: ${TETO_DE_PENDENCIAS} pendências do Cardápio Web guardadas — a nova (${origem}) não entrou; conferir avisos forjados e o detalhe dos pedidos`);
    }
  }

  // `seTentativas`: só tira se a pendência ainda tem essa contagem de tentativas (INT-R4-08 — a retirada em segundo plano não
  // apaga a pendência que outro aviso ou o ciclo gravou depois).
  private async tirarPendente(integracaoId: string, orderId: string, seTentativas?: number): Promise<void> {
    await this.db.execute(sql`
      update integracao set config = config #- array['pendentesDetalhe', ${String(orderId)}::text]
       where id = ${integracaoId}::uuid and config -> 'pendentesDetalhe' ? ${String(orderId)}::text
         ${seTentativas != null ? sql`and (config -> 'pendentesDetalhe' -> ${String(orderId)}::text ->> 'tentativas') = ${String(seTentativas)}` : sql``}`);
  }

  /** Retoma as pendências vencidas (as mais antigas primeiro, até `PENDENCIAS_POR_CICLO`). Devolve quantas entraram. */
  private async retomarPendentes(ig: IntegCW, unidadeId: string | null): Promise<number> {
    const agora = Date.now();
    const devidas = Object.entries((ig.config?.pendentesDetalhe ?? {}) as Record<string, any>)
      .filter(([, p]) => !(Number(p?.proximaMs) > agora))
      .sort((a, b) => (Number(a[1]?.proximaMs) || 0) - (Number(b[1]?.proximaMs) || 0))
      .slice(0, PENDENCIAS_POR_CICLO);
    let n = 0;
    let seguidas = 0;
    for (const [id] of devidas) {
      // Três falhas seguidas = o Cardápio Web (ou a rede) fora: o resto espera o próximo ciclo, sem segurar as outras lojas.
      if (seguidas >= 3) break;
      try {
        if ((await this.ingerirUm(ig.tenantId, unidadeId, { id })) === 'entrou') n++;
        seguidas = 0;
      } catch (e: any) {
        // O Cardápio Web diz que o pedido NÃO existe: definitivo — a pendência sai (o aviso forjado não fica para sempre).
        if (e instanceof PedidoInexistenteNoCardapioWeb) {
          await this.tirarPendente(ig.id, id);
          this.logger.warn(`pedido ${id.slice(0, 24)} pendente: ${e.message} — a pendência saiu`);
          continue;
        }
        seguidas++;
        // Não deu de novo: soma a tentativa (se nem isso grava, o ciclo falha e o poller conta).
        const pend = await this.marcarPendente(ig.id, id, { erro: erroCurto(e) });
        const t = Number(pend?.tentativas) || 0;
        if (t === TENTATIVAS_ATE_O_ERRO) {
          this.logger.error(`tenant ${ig.tenantId}: pedido ${id} do Cardápio Web pendente há ${t} tentativas (${erroCurto(e)}) — segue tentando; conferir no painel do CW`);
        } else {
          this.logger.warn(`pedido ${id} (pendente, tentativa ${t}): ${erroCurto(e)} — tenta de novo mais tarde`);
        }
        continue;
      }
      await this.tirarPendente(ig.id, id);
      this.logger.log(`pedido ${id} do Cardápio Web: a pendência do detalhe foi resolvida`);
    }
    return n;
  }

  // Ingere uma lista de LiteOrders (`ingerirUm` em cada um). Idempotente por externalId (re-puxar não duplica).
  // Retorna quantos entraram e os que FALHARAM (detalhe indisponível ou erro ao gravar) — com falha, o poller não avança o
  // cursor e a lista volta no próximo ciclo (ERR-061); passadas 2 h, eles viram pendência antes de o cursor andar (INT-R1-14).
  // O pedido do iFood barrado (`barrarPedidoDoIfood`) não conta nem como entrou nem como falha: o cursor anda.
  // O reflexo ADIADO pelo servidor da loja (INT-R4-02) vira pendência NA HORA (`integracaoId`): a situação fica guardada pelo id
  // e é retomada a cada ciclo — também quando a lista vier vazia, depois do aceite na loja — e o cursor anda (antes ele andava
  // sem guardar nada, e a mudança se perdia). Se a pendência não grava, conta como falha (o cursor fica).
  private async ingerirLista(
    tenantId: string,
    unidadeId: string | null,
    lite: any[],
    integracaoId?: string,
  ): Promise<{ n: number; falhas: number; falharam: PedidoQueFalhou[] }> {
    let n = 0;
    const falharam: PedidoQueFalhou[] = [];
    for (const o of lite) {
      const id = o?.id != null ? String(o.id).trim() : '';
      const atualizadoEm = o?.updated_at != null ? String(o.updated_at) : null;
      try {
        if ((await this.ingerirUm(tenantId, unidadeId, o)) === 'entrou') n++;
      } catch (e: any) {
        if (e instanceof ReflexoAdiadoNoCardapioWeb && integracaoId && idDoPedidoCw(id)) {
          try {
            await this.marcarPendente(integracaoId, id, { origem: 'consulta', atualizadoEm, erro: erroCurto(e) });
            this.logger.log(`pedido ${id}: ${erroCurto(e)} — guardado; retomado depois do aceite na loja`);
            continue;
          } catch (e2: any) {
            if (e2 instanceof TetoDePendenciasDoCardapioWeb) this.avisarDoTeto(integracaoId, tenantId, 'consulta (reflexo adiado)');
            falharam.push({ id, atualizadoEm, erro: erroCurto(e2) });
            continue;
          }
        }
        falharam.push({ id, atualizadoEm, erro: erroCurto(e) });
        this.logger.warn(`pedido ${o?.id}: ${erroCurto(e)} — volta no próximo ciclo`);
      }
    }
    return { n, falhas: falharam.length, falharam };
  }

  // Puxa manualmente os pedidos recentes (botão) — janela de 6h, sem filtro de
  // status (o CW pode já ter avançado o pedido). É o teste sem webhook.
  async puxarAgora(tenantId: string): Promise<{ total: number; ingeridos: number }> {
    const ig = await this.doTenant(tenantId);
    if (!this.autenticavel(ig)) return { total: 0, ingeridos: 0 };
    const unidadeId = await this.unidadeDestino(tenantId, ig.unidadeId);
    const desde = new Date(Date.now() - 6 * 3600 * 1000).toISOString();
    const lite = await this.listarDesde(tenantId, desde);
    // "Não li" não vira "nenhum pedido": a tela diz que o Cardápio Web não respondeu (V37).
    if (!lite) throw new ServiceUnavailableException('O Cardápio Web não respondeu à consulta dos pedidos. Tente de novo em instantes.');
    const { n: ingeridos } = await this.ingerirLista(tenantId, unidadeId, lite, ig.id);
    this.logger.log(`puxarAgora tenant=${tenantId}: ${ingeridos}/${lite.length}`);
    return { total: lite.length, ingeridos };
  }

  // ===== Sincronização automática (poller) =====
  // Integrações Cardápio Web ativas (todas as lojas) — iterado pelo poller.
  async integracoesAtivasCw(): Promise<{ tenantId: string }[]> {
    const rows = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.canal, CANAL), eq(integracao.ativo, true)));
    return rows.filter((r) => r.token).map((r) => ({ tenantId: r.tenantId }));
  }

  // Puxa só o que mudou desde o último ciclo (cursor `lastPollAt` em config).
  async sincronizar(tenantId: string): Promise<number> {
    const ig = await this.doTenant(tenantId);
    if (!this.autenticavel(ig)) return 0;
    const unidadeId = await this.unidadeDestino(tenantId, ig.unidadeId);
    const anterior = ig.config?.lastPollAt
      ? new Date(ig.config.lastPollAt).getTime()
      : Date.now() - 15 * 60 * 1000;
    // -60s de folga; teto de 23h (o CW exige updated_since dentro de 24h).
    const desdeMs = Math.max(anterior - 60 * 1000, Date.now() - 23 * 3600 * 1000);
    // As PENDÊNCIAS primeiro, pelo id, fora da janela (INT-R1-14) — mesmo quando a consulta abaixo não responder.
    const retomados = await this.retomarPendentes(ig, unidadeId);
    // Marca o início ANTES de listar: o que for criado durante a listagem entra no próximo.
    const inicio = new Date().toISOString();
    const lite = await this.listarDesde(tenantId, new Date(desdeMs).toISOString());
    // Não leu (503, rede, corpo inválido): o cursor FICA e o poller conta a falha (INT-R1-14). O teto de 23 h do
    // `desdeMs` já impede a janela de passar do que o Cardápio Web aceita. `CanalSemLeituraValida`: o poller conta como falha
    // passageira (aviso; erro só com 5 min sem leitura) — a causa o `listarDesde` já anotou (achado do vigia, 10/12/2026).
    if (!lite) throw new CanalSemLeituraValida('o Cardápio Web não respondeu à consulta dos pedidos — cursor mantido');
    const { n: daLista, falhas, falharam } = await this.ingerirLista(tenantId, unidadeId, lite, ig.id);
    const n = retomados + daLista;
    // Com falha, o cursor NÃO avança: a mesma janela é relida no próximo ciclo (o ingest é
    // idempotente). Antes avançava e o pedido que falhou só voltava se mudasse de status.
    // Teto de 2 h preso: uma falha PERMANENTE (pedido que nunca grava) não pode fazer a janela
    // relida crescer até 23 h a cada 30 s — aí o cursor avança, mas SÓ depois de cada pedido que falhou estar guardado como
    // pendência (retomada pelo id a cada ciclo). Antes avançava e o pedido ficava para trás para sempre (INT-R1-14: cursor 3 h
    // atrasado, o pedido de 75 min atrás falhou no 1º detalhe e a 2ª volta já não o via). Se a pendência não grava, lança: o
    // cursor fica.
    if (falhas && Date.now() - anterior < 2 * 3600 * 1000) {
      this.logger.warn(`tenant ${tenantId}: ${falhas} pedido(s) com falha — cursor mantido para repetir`);
      return n;
    }
    if (falhas) {
      for (const f of falharam) {
        if (!idDoPedidoCw(f.id)) continue;
        try {
          await this.marcarPendente(ig.id, f.id, { origem: 'consulta', atualizadoEm: f.atualizadoEm, erro: f.erro });
        } catch (e: any) {
          // No teto: o cursor NÃO anda (lança) — a janela é relida até as pendências descerem.
          if (e instanceof TetoDePendenciasDoCardapioWeb) this.avisarDoTeto(ig.id, tenantId, 'consulta');
          throw e;
        }
      }
      this.logger.error(
        `tenant ${tenantId}: ${falhas} pedido(s) do Cardápio Web falhando há 2 h — guardados como pendentes (retomados pelo id a cada ciclo); cursor avançado`,
      );
    }
    // Só o cursor: a cópia `ig` é do começo do ciclo, e a listagem e os pedidos podem ter renovado o token no meio.
    await this.gravarNoConfig(ig.id, { lastPollAt: inicio });
    return n;
  }

  // ===== Webhook (tempo real, produção) =====
  // Recebe {order_id} de um evento do CW → busca detalhe → ingere → reflete a situação (o mesmo `ingerirUm` da consulta).
  // Resolve o tenant pelo webhook token (config.webhookToken) ou, se só houver uma loja ativa, por ela.
  //
  // A RESPOSTA (INT-R3-01 e INT-R3-04, auditoria de Integrações, rodada 3, 01/12/2026). O Cardápio Web só dá o aviso por
  // entregue com HTTP 200 em até 5 s; qualquer outro código (o 201 que o Nest dava ao POST, inclusive) ou o tempo esgotado é
  // falha: ele repete até 15 vezes e, esgotadas, DESCARTA o aviso e PAUSA o webhook (docs.cardapioweb.com › Webhooks ›
  // Visão geral, "Retornando HTTP 200" e "Retentativas"). Antes, a gravação da situação que falhava era engolida e a resposta
  // dizia `{ok:true}` — o pedido ficava "confirmado" e o aviso morria. Agora:
  //  · aplicado (ou barrado) → `{ ok: true }` (o controller responde 200);
  //  · NÃO aplicado (detalhe indisponível, gravação que falhou) → o pedido vira PENDÊNCIA DURÁVEL (a mesma da consulta,
  //    retomada pelo id no ciclo seguinte do poller, ~30 s) e responde 200 — o aviso foi guardado; um pedido com defeito
  //    permanente não leva o Cardápio Web a pausar o webhook de todos os pedidos;
  //  · o Cardápio Web diz que o pedido NÃO existe (404 do detalhe) → `{ ok: true, situacao: 'ignorado' }` (200), SEM
  //    pendência: o aviso forjado com `order_id` inventado não enche o `integracao.config` (2ª parte da rodada 3);
  //  · nem a pendência grava, ou ela bate no `TETO_DE_PENDENCIAS` → `ServiceUnavailableException` (503): o Cardápio Web repete;
  //  · `order_id` que não é número → 400; integração não reconhecida → `UnauthorizedException` (401).
  // A repetição do mesmo aviso é idempotente (o ingest por externalId, o reflexo só para a frente, o caso pelo índice único).
  //
  // A AUTENTICAÇÃO (docs.cardapioweb.com › Webhooks › Visão geral, lida em 01/12/2026): o único jeito oficial é o cabeçalho
  // `X-Webhook-Token` — na integração legada (chave da API) o token é OPCIONAL e quem cadastra a URL no Portal o escolhe; no
  // app da CW App Store ele é gerado pelo Cardápio Web e mandado pelo suporte com o `client_id`. Não há assinatura HMAC nem
  // token na URL para os avisos de pedido (a HMAC é só dos avisos de cobrança). O Regem compara com `config.webhookToken`.
  // O RETORNO SEM TOKEN ("só há uma loja ativa") fica só enquanto essa loja não tem o `webhookToken` gravado — é como a
  // loja de produção recebe hoje. Cada aviso aceito assim deixa uma linha no log (uma por integração a cada hora). Quando a
  // loja tiver o token, o retorno deixa de valer para ela sozinho (o token errado ou ausente vira 401); depois, o retorno sai.
  async processarWebhook(token: string | undefined, orderId: string): Promise<RespostaDoAviso> {
    const id = idDoPedidoCw(orderId);
    if (!id) throw new BadRequestException('Aviso do Cardápio Web com order_id inválido.');
    const rows = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.canal, CANAL), eq(integracao.ativo, true)));
    const ativos = rows.filter((r) => r.token);
    let alvo = token ? ativos.find((r: any) => temValor((r.config ?? {}).webhookToken) && (r.config ?? {}).webhookToken === token) : undefined;
    if (!alvo && ativos.length === 1 && !temValor((ativos[0].config as any)?.webhookToken)) {
      alvo = ativos[0];
      if (deVezEmQuando(this.avisoSemToken, alvo.id, 3_600_000)) {
        this.logger.warn(
          `webhook CW: aviso aceito SEM o token (a única integração ativa, tenant ${alvo.tenantId}, não tem webhookToken) — ` +
            'configurar o token do webhook da loja; o retorno sem token sai quando ela tiver o token',
        );
      }
    }
    if (!alvo) {
      this.logger.warn('webhook: tenant não resolvido (token inválido?)');
      throw new UnauthorizedException('Aviso do Cardápio Web sem integração reconhecida.');
    }
    const unidadeId = await this.unidadeDestino(alvo.tenantId, alvo.unidadeId ?? null);
    const tinhaPendencia = !!(alvo.config as any)?.pendentesDetalhe?.[id];
    // O PRAZO DE 5 s DO CARDÁPIO WEB (INT-R4-08): antes o aviso esperava o detalhe inteiro (até o tempo do `fetchExterno`) — com
    // o detalhe levando 6 s, o 200 saía aos 6,2 s, o aviso contava como falha e entrava nas retentativas (15 falhas pausam o
    // webhook). Agora o tratamento corre até `prazoDoAvisoMs`; passou dele, o pedido vira PENDÊNCIA DURÁVEL (a mesma da
    // consulta, com o teto) e a resposta 200 sai no prazo, dizendo `pendente`. O tratamento que já começou segue em segundo
    // plano: deu certo → a pendência sai; o Cardápio Web diz que o pedido não existe (404/410) → a pendência sai; falhou → a
    // pendência fica e o próximo ciclo do poller retoma pelo id. A pendência que não grava → 503, como antes (o canal repete).
    const tentativa = this.ingerirUm(alvo.tenantId, unidadeId, { id }).then(
      (r) => ({ feito: true as const, r }),
      (e: any) => ({ feito: false as const, e }),
    );
    let relogio: ReturnType<typeof setTimeout> | undefined;
    const noPrazo = await Promise.race([
      tentativa,
      new Promise<null>((ok) => {
        relogio = setTimeout(() => ok(null), Math.max(0, this.prazoDoAvisoMs));
        relogio.unref?.();
      }),
    ]);
    if (relogio) clearTimeout(relogio);
    if (noPrazo === null) return this.guardarAvisoForaDoPrazo(alvo, id, tentativa);
    try {
      if (!noPrazo.feito) throw noPrazo.e;
      const r = noPrazo.r;
      // Tratado pelo aviso: a pendência que existia (de um aviso ou de uma consulta de antes) sai. Se a retirada falhar, o
      // ciclo seguinte trata de novo (idempotente) e tira.
      if (tinhaPendencia) {
        await this.tirarPendente(alvo.id, id).catch((e: any) => this.logger.warn(`webhook CW pedido ${id}: pendência não saiu (${erroCurto(e)})`));
      }
      return { ok: true, situacao: r === 'barrado' ? 'barrado' : 'aplicado' };
    } catch (e: any) {
      // NÃO EXISTE no Cardápio Web: definitivo. 200 (o canal não precisa repetir) e nada guardado.
      if (e instanceof PedidoInexistenteNoCardapioWeb) {
        this.logger.warn(`webhook CW: pedido ${id} não existe no Cardápio Web (HTTP ${e.status}) — aviso ignorado`);
        if (tinhaPendencia) await this.tirarPendente(alvo.id, id).catch(() => undefined);
        return { ok: true, situacao: 'ignorado' };
      }
      try {
        await this.marcarPendente(alvo.id, id, { origem: 'aviso', erro: erroCurto(e) });
      } catch (e2: any) {
        if (e2 instanceof TetoDePendenciasDoCardapioWeb) {
          this.avisarDoTeto(alvo.id, alvo.tenantId, `aviso do pedido ${id}`);
        } else {
          this.logger.error(`webhook CW pedido ${id}: não aplicado (${erroCurto(e)}) nem guardado (${erroCurto(e2)}) — 503, o Cardápio Web repete`);
        }
        throw new ServiceUnavailableException('O aviso do Cardápio Web não foi gravado. Tente de novo.');
      }
      this.logger.warn(`webhook CW pedido ${id}: não aplicado agora (${erroCurto(e)}) — guardado como pendência; o próximo ciclo retoma`);
      return { ok: true, situacao: 'pendente' };
    }
  }

  /**
   * O aviso que passou do prazo (INT-R4-08): grava a pendência ANTES de responder (o teto e a falha da gravação → 503) e deixa o
   * tratamento em curso terminar em segundo plano — a reação a ele só se liga DEPOIS de a pendência gravada, para a retirada
   * nunca correr antes da gravação. Nunca rejeita o que fica em segundo plano (V3).
   */
  private async guardarAvisoForaDoPrazo(
    alvo: { id: string; tenantId: string },
    id: string,
    tentativa: Promise<{ feito: true; r: 'entrou' | 'barrado' } | { feito: false; e: any }>,
  ): Promise<RespostaDoAviso> {
    let tentativas = 0;
    try {
      const pend = await this.marcarPendente(alvo.id, id, { origem: 'aviso', erro: `o detalhe passou de ${this.prazoDoAvisoMs} ms (prazo do aviso)` });
      tentativas = Number(pend?.tentativas) || 0;
    } catch (e2: any) {
      if (e2 instanceof TetoDePendenciasDoCardapioWeb) this.avisarDoTeto(alvo.id, alvo.tenantId, `aviso do pedido ${id}`);
      else this.logger.error(`webhook CW pedido ${id}: passou do prazo e a pendência não gravou (${erroCurto(e2)}) — 503, o Cardápio Web repete`);
      throw new ServiceUnavailableException('O aviso do Cardápio Web não foi gravado. Tente de novo.');
    }
    void tentativa
      .then(async (res) => {
        if (res.feito || res.e instanceof PedidoInexistenteNoCardapioWeb) {
          // Só a pendência que ESTE aviso gravou (a mesma contagem de tentativas): a que outro aviso ou o ciclo somou no meio fica.
          await this.tirarPendente(alvo.id, id, tentativas);
          this.logger.log(`webhook CW pedido ${id}: tratado depois do prazo do aviso${res.feito ? '' : ' (não existe no Cardápio Web)'} — a pendência saiu`);
        } else {
          this.logger.warn(`webhook CW pedido ${id}: não aplicado depois do prazo (${erroCurto(res.e)}) — a pendência fica; o próximo ciclo retoma`);
        }
      })
      .catch((e: any) => this.logger.warn(`webhook CW pedido ${id}: a pendência não saiu depois do prazo (${erroCurto(e)}) — o próximo ciclo trata`));
    this.logger.warn(`webhook CW pedido ${id}: o detalhe passou do prazo do aviso — guardado como pendência; 200 dentro do prazo`);
    return { ok: true, situacao: 'pendente' };
  }

  // ===== Importador de catálogo (onboarding) =====
  private async setorPadrao(tenantId: string): Promise<string | null> {
    const r: any = await this.db.execute(sql`
      select id from setor where tenant_id = ${tenantId} and deleted_at is null
      order by created_at asc limit 1`);
    return (r?.rows ?? r)?.[0]?.id ?? null;
  }

  // Puxa o catálogo do Cardápio Web (GET /catalog) e cria/atualiza os produtos no
  // Regem — categoria, preço, imagem e CÓDIGO (external_code || 'cw'+id, a mesma
  // regra do adapter → os pedidos casam sozinhos). Idempotente por (tenant, código).
  // INT-R1-50 (auditoria de Integrações, rodada 1 refeita, 03/12/2026): cada item — o produto e TODOS os complementos dele —
  // grava numa transação só (V118, V136: tudo pelo `tx`, em sequência). Antes cada linha gravava sozinha: o grupo e a opção A
  // entravam, a B falhava, e a reimportação pulava o produto porque ele "já tinha grupo" — o grupo ficava com uma opção para
  // sempre. Agora a falha desfaz o item inteiro e a reimportação reconcilia o que já existe (`planoDosComplementosCW`).
  async importarCatalogo(
    tenantId: string,
    ator: { id: string | null; perfil: string | null } = { id: null, perfil: null },
  ): Promise<{
    categorias: number;
    produtos: number;
    atualizados: number;
    complementos: number;
    gruposAcertados: number;
    codigosAcertados: number;
  }> {
    const ig = await this.doTenant(tenantId);
    if (!this.autenticavel(ig)) throw new BadRequestException('Conecte o Cardápio Web primeiro (salve a chave).');
    const res = await this.req(ig, '/api/partner/v1/catalog', { method: 'GET' });
    if (!res.ok) throw new BadRequestException(`Falha ao buscar o catálogo do Cardápio Web (${res.status}).`);
    const j: any = await res.json().catch(() => ({}));
    const cats: any[] = j.categories ?? j.data ?? [];
    // Diagnóstico: as chaves de UM item revelam onde vêm os complementos (o nome do
    // campo varia por plataforma). Ajuda a ajustar `extrairGruposCW` se preciso.
    const amostra = cats.find((c: any) => (c.items ?? c.itens ?? []).length)?.[('items' as any)]?.[0];
    if (amostra) this.logger.log(`importarCatalogo: campos de um item = ${Object.keys(amostra).join(', ')}`);
    const setor = await this.setorPadrao(tenantId);
    let nCat = 0, nProd = 0, nUpd = 0, nComp = 0, nGrupos = 0, nCodigos = 0;
    for (let i = 0; i < cats.length; i++) {
      const cat = cats[i];
      const ex: any = await this.db.execute(sql`select id from categoria_produto where tenant_id=${tenantId} and nome=${cat.name} limit 1`);
      let catId: string | null = (ex?.rows ?? ex)?.[0]?.id ?? null;
      if (!catId) {
        const ins: any = await this.db.execute(sql`insert into categoria_produto (tenant_id,nome,ordem,ativo,disponibilidade) values (${tenantId},${cat.name},${i},true,'{}'::jsonb) returning id`);
        catId = (ins?.rows ?? ins)?.[0]?.id ?? null;
        nCat++;
      }
      for (const it of cat.items ?? []) {
        // A mesma regra da entrada do pedido (`adaptarCardapioWeb`), num lugar só (`codigoDoItemCW`).
        const codigo = codigoDoItemCW(it?.external_code, it?.id);
        if (!codigo) continue;
        const preco = Number(it.price) || 0;
        const img = it.image?.image_url ?? null;
        const feito = await this.db.transaction(async (tx: any) => {
          // Trava o produto antes de mexer nos complementos dele: duas importações juntas não criam a mesma opção duas vezes.
          const found: any = await tx.execute(
            sql`select id from produto where tenant_id=${tenantId} and codigo=${codigo} and deleted_at is null for update`,
          );
          let prodId: string | null = (found?.rows ?? found)?.[0]?.id ?? null;
          const novo = !prodId;
          if (prodId) {
            await tx.execute(sql`update produto set nome=${it.name}, preco_venda=${preco}, categoria_id=${catId}, updated_at=now() where id=${prodId}`);
          } else {
            const ins: any = await tx.execute(sql`
              insert into produto (tenant_id,nome,tipo,unidade_medida,preco_venda,controla_estoque,vai_para_producao,ativo,selos,disponivel_cardapio,destaque,disponivel_balcao,pausado_estoque,permite_negativo,categoria_id,codigo,setor_producao_id,descricao,imagem_ref,preco_custo)
              values (${tenantId},${it.name},'simples',${(it.unit_type || 'un').toLowerCase()},${preco},false,true,true,'[]'::jsonb,true,false,true,false,false,${catId},${codigo},${setor},${it.description ?? null},${img},${custoDaImportacao(it.cost_price)})
              returning id`);
            prodId = (ins?.rows ?? ins)?.[0]?.id ?? null;
          }
          // Complementos/opções (etapas) — materializados em complemento_grupo/opcao, que é o que o motor (PDV/cardápio) lê.
          const comp = prodId ? await this.importarComplementosCW(tx, tenantId, prodId, codigo, it) : null;
          return { novo, comp };
        });
        if (feito.novo) nProd++;
        else nUpd++;
        if (feito.comp) {
          nComp += feito.comp.criadas;
          nGrupos += feito.comp.gruposAcertados;
          nCodigos += feito.comp.trocas.length;
          if (feito.comp.trocas.length) await this.auditarTrocasCW(tenantId, ator, codigo, feito.comp.trocas);
        }
      }
    }
    this.logger.log(
      `importarCatalogo tenant=${tenantId}: +${nCat} cat, +${nProd} prod, ${nUpd} atualizados, +${nComp} complementos(opções), ` +
        `${nGrupos} grupos acertados, ${nCodigos} códigos acertados`,
    );
    return { categorias: nCat, produtos: nProd, atualizados: nUpd, complementos: nComp, gruposAcertados: nGrupos, codigosAcertados: nCodigos };
  }

  /**
   * Os complementos de UM produto, pelo `tx` do item (INT-R1-49/50/51): lê o que o produto já tem, monta o plano
   * (`planoDosComplementosCW`: casa pela identidade na origem, acerta os limites do contrato, completa as opções que faltam e
   * troca o código posicional antigo pela chave estável) e grava em poucas instruções. Devolve as OPÇÕES criadas, os grupos
   * acertados e as trocas de código (para a trilha).
   */
  private async importarComplementosCW(
    tx: any,
    tenantId: string,
    produtoId: string,
    codigoBase: string,
    it: any,
  ): Promise<{ criadas: number; gruposAcertados: number; trocas: TrocaDeCodigoCW[] }> {
    const vazio = { criadas: 0, gruposAcertados: 0, trocas: [] as TrocaDeCodigoCW[] };
    if (!gruposDoItemCW(it).length) return vazio;
    const lidos: any = await tx.execute(sql`
      select g.id, g.nome, g.min, g.max, g.obrigatorio, g.origem_complemento_id is not null as "daEtapa",
             coalesce(json_agg(json_build_object('id', o.id, 'nome', o.nome, 'codigoPdv', o.codigo_pdv,
                                                 'daCatalogo', o.origem_opcao_id is not null, 'origem', o.origem_externa)
                               order by o.ordem, o.created_at) filter (where o.id is not null), '[]'::json) as opcoes
        from complemento_grupo g
        left join complemento_opcao o on o.grupo_id = g.id and o.tenant_id = g.tenant_id and o.deleted_at is null
       where g.tenant_id = ${tenantId} and g.produto_id = ${produtoId} and g.deleted_at is null
       group by g.id
       order by g.ordem, g.created_at`);
    const locais: GrupoLocalCW[] = ((lidos?.rows ?? lidos) as any[]).map((g) => ({
      id: String(g.id),
      nome: String(g.nome ?? ''),
      min: Number(g.min) || 0,
      max: g.max == null ? null : Number(g.max),
      obrigatorio: g.obrigatorio === true,
      daEtapa: g.daEtapa === true,
      opcoes: (Array.isArray(g.opcoes) ? g.opcoes : []).map((o: any) => ({
        id: String(o.id),
        nome: String(o.nome ?? ''),
        codigoPdv: o.codigoPdv ?? null,
        daCatalogo: o.daCatalogo === true,
        origem: typeof o.origem === 'string' ? o.origem : null,
      })),
    }));
    const plano = planoDosComplementosCW(codigoBase, it, locais);
    let criadas = 0;
    const trocas: TrocaDeCodigoCW[] = [];

    // Os grupos que já existem: os limites do contrato, numa instrução só.
    const comLimite = plano.acertar.filter((a) => a.limites);
    if (comLimite.length)
      await tx.execute(sql`
        update complemento_grupo g set min = v.min, max = v.max, obrigatorio = v.obrigatorio, updated_at = now()
          from (values ${sql.join(
            comLimite.map((a) => sql`(${a.grupoId}::uuid, ${a.limites!.min}::int, ${a.limites!.max}::int, ${a.limites!.obrigatorio}::boolean)`),
            sql`, `,
          )}) as v(id, min, max, obrigatorio)
         where g.id = v.id and g.tenant_id = ${tenantId}`);

    // O código posicional antigo → a chave estável, só onde ainda é o lido agora (gravação condicional).
    const aTrocar = plano.acertar.flatMap((a) => a.codigos);
    if (aTrocar.length) {
      const r: any = await tx.execute(sql`
        update complemento_opcao o set codigo_pdv = v.para, updated_at = now()
          from (values ${sql.join(aTrocar.map((t) => sql`(${t.opcaoId}::uuid, ${t.de}::text, ${t.para}::text)`), sql`, `)}) as v(id, de, para)
         where o.id = v.id and o.tenant_id = ${tenantId} and o.codigo_pdv = v.de
        returning o.id`);
      const feitos = new Set(((r?.rows ?? r) as any[]).map((x) => String(x.id)));
      trocas.push(...aTrocar.filter((t) => feitos.has(t.opcaoId)));
    }

    // INT-R1-51: a identidade da opção no Cardápio Web nas opções que já existem — a MESMA linha, o código fica (é do dono).
    const aIdentificar = plano.acertar.flatMap((a) => a.origens);
    if (aIdentificar.length)
      await tx.execute(sql`
        update complemento_opcao o set origem_externa = v.origem, updated_at = now()
          from (values ${sql.join(aIdentificar.map((x) => sql`(${x.opcaoId}::uuid, ${x.origem}::text)`), sql`, `)}) as v(id, origem)
         where o.id = v.id and o.tenant_id = ${tenantId} and o.origem_externa is distinct from v.origem`);

    // As opções que faltam nos grupos que já existem (o grupo gravado pela metade se completa aqui).
    const novas = plano.acertar.flatMap((a) => a.novas.map((o) => ({ ...o, grupoId: a.grupoId })));
    if (novas.length) {
      await tx.execute(sql`
        insert into complemento_opcao (tenant_id, grupo_id, nome, preco_delta, codigo_pdv, ordem, origem_externa)
        values ${sql.join(novas.map((o) => sql`(${tenantId}, ${o.grupoId}, ${o.nome}, ${o.precoDelta}, ${o.codigoPdv}, ${o.ordem}, ${o.origem})`), sql`, `)}`);
      criadas += novas.length;
    }

    // Os grupos que o produto ainda não tem: o grupo e as opções dele.
    for (const g of plano.criar) {
      const insG: any = await tx.execute(sql`
        insert into complemento_grupo (tenant_id, produto_id, nome, tipo, min, max, obrigatorio, ordem)
        values (${tenantId}, ${produtoId}, ${g.nome}, 'adicionar', ${g.min}, ${g.max}, ${g.obrigatorio}, ${g.ordem})
        returning id`);
      const grupoId = (insG?.rows ?? insG)?.[0]?.id;
      if (!grupoId) throw new Error(`o grupo "${g.nome}" não foi gravado`);
      // codigo_pdv presente = opção "real" (carrega preço/estoque); ausente = informativa (mig 126): a opção sempre leva um.
      await tx.execute(sql`
        insert into complemento_opcao (tenant_id, grupo_id, nome, preco_delta, codigo_pdv, ordem, origem_externa)
        values ${sql.join(g.opcoes.map((o) => sql`(${tenantId}, ${grupoId}, ${o.nome}, ${o.precoDelta}, ${o.codigoPdv}, ${o.ordem}, ${o.origem})`), sql`, `)}`);
      criadas += g.opcoes.length;
    }
    return { criadas, gruposAcertados: plano.acertar.filter((a) => a.limites || a.novas.length).length, trocas };
  }

  /** A troca de código das opções na reimportação, na trilha (V57: "de → para → id"), como a troca pela tela. */
  private async auditarTrocasCW(
    tenantId: string,
    ator: { id: string | null; perfil: string | null },
    codigoItem: string,
    trocas: TrocaDeCodigoCW[],
  ): Promise<void> {
    await this.auditoria?.registrar({
      tenantId,
      atorId: ator.id,
      atorPerfil: ator.perfil ?? '',
      tipo: 'cadastro',
      acao: 'trocou_codigo_pdv',
      entidadeTipo: 'catalogo',
      entidadeId: null,
      detalhe: {
        origem: 'importar_cardapio_web',
        produtoCodigo: codigoItem,
        trocas: trocas.map((t) => ({ tipo: 'opcao_do_produto', id: t.opcaoId, nome: t.nome, de: t.de, para: t.para })),
      },
    });
  }

  // ===== Exportar cardápio (Regem → Cardápio Web) =====
  // Cria as categorias/itens do Regem no CW (POST catalog/categories + catalog/items).
  // Idempotente: reusa categoria existente por nome e pula item que já existe (nome
  // único no CW). external_code = codigo do produto → o pedido de volta casa pelo
  // mesmo código. ⚠️ As rotas de ESCRITA do CW podem exigir X-API-KEY + X-PARTNER-KEY
  // (ou OAuth scope catalog); no modo chave (só X-API-KEY) pode dar 401/403.
  async exportarCatalogo(tenantId: string): Promise<{ categorias: number; produtos: number; erros: number }> {
    const ig = await this.doTenant(tenantId);
    if (!this.autenticavel(ig)) throw new BadRequestException('Conecte o Cardápio Web primeiro (salve a chave).');
    const { categorias, produtos } = await this.delivery.lerCatalogoParaExport(tenantId, 'cardapio_web');
    const prods = produtos.filter((p: any) => p.categoria_id && categorias.some((c: any) => c.id === p.categoria_id));
    if (!prods.length) throw new BadRequestException('Nenhum produto (com categoria) disponível no cardápio pra exportar.');
    // Catálogo atual do CW (idempotência).
    let catsCW: any[] = [];
    try {
      const res = await this.req(ig, '/api/partner/v1/catalog', { method: 'GET' });
      if (res.ok) {
        const j: any = await res.json().catch(() => ({}));
        catsCW = j.categories ?? j.data ?? [];
      }
    } catch {
      /* segue sem o catálogo atual (menos idempotente, mas funciona) */
    }
    const mapaCat = new Map(catsCW.map((c: any) => [String(c.name ?? c.nome ?? '').toLowerCase(), c.id]));
    const itensCW = new Set(catsCW.flatMap((c: any) => (c.items ?? c.itens ?? []).map((i: any) => String(i.name ?? i.nome ?? '').toLowerCase())));
    const catsRegem = categorias.filter((c: any) => prods.some((p: any) => p.categoria_id === c.id));
    let nCat = 0, nItem = 0, erros = 0;
    for (let i = 0; i < catsRegem.length; i++) {
      const c = catsRegem[i];
      let catId = mapaCat.get(String(c.nome).toLowerCase());
      if (!catId) {
        const rc = await this.req(ig, '/api/partner/v1/catalog/categories', {
          method: 'POST',
          body: JSON.stringify({ name: c.nome, index: i, status: 'ACTIVE' }),
        }).catch(() => null);
        if (rc && rc.ok) {
          const jc: any = await rc.json().catch(() => ({}));
          catId = jc.id ?? jc.data?.id;
          nCat++;
        } else {
          erros++;
          this.logger.warn(`criar categoria "${c.nome}" ${rc?.status ?? 'ERR'}`);
          continue;
        }
      }
      if (catId == null) { erros++; continue; }
      for (const p of prods.filter((x: any) => x.categoria_id === c.id)) {
        if (itensCW.has(String(p.nome).toLowerCase())) continue; // já existe no CW
        const ri = await this.req(ig, '/api/partner/v1/catalog/items', {
          method: 'POST',
          body: JSON.stringify({
            name: String(p.nome).slice(0, 500),
            category_id: Number(catId),
            price: Number(p.preco_venda) || 0,
            unit_type: 'UN',
            status: 'ACTIVE',
            ...(p.codigo ? { external_code: String(p.codigo).slice(0, 50) } : {}),
            ...(Number(p.preco_custo) ? { cost_price: Number(p.preco_custo) } : {}),
            ...(p.descricao ? { description: String(p.descricao).slice(0, 5000) } : {}),
          }),
        }).catch(() => null);
        if (ri && ri.ok) nItem++;
        else { erros++; this.logger.warn(`criar item "${p.nome}" ${ri?.status ?? 'ERR'}`); }
      }
    }
    this.logger.log(`exportarCatalogo tenant=${tenantId}: +${nCat} cat, +${nItem} itens, ${erros} erros`);
    return { categorias: nCat, produtos: nItem, erros };
  }

  // Exporta APENAS 1 item de teste (1 categoria "Regem (teste)" + 1 item) — pra
  // validar a auth/endpoint de ESCRITA sem despejar o cardápio inteiro. Idempotente
  // (se já existir, não recria). A mensagem de erro traz o status (ex.: 401/403 =
  // precisa de X-PARTNER-KEY / OAuth catalog).
  async exportarItemTeste(tenantId: string): Promise<{ ok: boolean; jaExistia?: boolean }> {
    const ig = await this.doTenant(tenantId);
    if (!this.autenticavel(ig)) throw new BadRequestException('Conecte o Cardápio Web primeiro (salve a chave).');
    const NOME_CAT = 'Regem (teste de integração)';
    const NOME_ITEM = 'Item de teste — Regem';
    let catId: any = null;
    let itemExiste = false;
    try {
      const res = await this.req(ig, '/api/partner/v1/catalog', { method: 'GET' });
      if (res.ok) {
        const j: any = await res.json().catch(() => ({}));
        const cats: any[] = j.categories ?? j.data ?? [];
        catId = cats.find((c: any) => String(c.name ?? c.nome ?? '').toLowerCase() === NOME_CAT.toLowerCase())?.id ?? null;
        itemExiste = cats.some((c: any) => (c.items ?? c.itens ?? []).some((i: any) => String(i.name ?? i.nome ?? '').toLowerCase() === NOME_ITEM.toLowerCase()));
      }
    } catch {
      /* segue sem o catálogo atual */
    }
    if (itemExiste) return { ok: true, jaExistia: true };
    if (catId == null) {
      const rc = await this.req(ig, '/api/partner/v1/catalog/categories', {
        method: 'POST',
        body: JSON.stringify({ name: NOME_CAT, status: 'ACTIVE' }),
      }).catch(() => null);
      if (!rc || !rc.ok) {
        const t = rc ? await rc.text().catch(() => '') : '';
        throw new BadRequestException(`Categoria de teste no CW falhou (${rc?.status ?? 'sem resposta'}): ${t.slice(0, 150)}`);
      }
      const jc: any = await rc.json().catch(() => ({}));
      catId = jc.id ?? jc.data?.id;
    }
    const ri = await this.req(ig, '/api/partner/v1/catalog/items', {
      method: 'POST',
      body: JSON.stringify({
        name: NOME_ITEM,
        category_id: Number(catId),
        price: 1,
        external_code: 'regem-teste',
        unit_type: 'UN',
        status: 'ACTIVE',
        description: 'Criado pelo Regem para validar a integração — pode excluir.',
      }),
    }).catch(() => null);
    if (!ri || !ri.ok) {
      const t = ri ? await ri.text().catch(() => '') : '';
      throw new BadRequestException(`Item de teste no CW falhou (${ri?.status ?? 'sem resposta'}): ${t.slice(0, 150)}`);
    }
    return { ok: true };
  }

  // ===== Status / desconectar (tela do gestor) =====
  async status(tenantId: string) {
    const ig = await this.doTenant(tenantId);
    const modo = ig?.config?.refreshToken ? 'oauth' : ig?.token ? 'chave' : null;
    const conectado = this.autenticavel(ig) && !ig.config?.pendingState;
    return {
      conectado,
      modo, // 'chave' | 'oauth' | null
      merchantId: ig?.merchantId ?? null, // código da loja no Cardápio Web
      escopos: ig?.config?.scope ?? null,
      ambiente: ig?.config?.env ?? this.env,
      oauthDisponivel: !!this.clientId, // se o fluxo App Store está configurado
    };
  }

  async desconectar(tenantId: string): Promise<{ ok: boolean }> {
    const ig = await this.doTenant(tenantId);
    if (!ig) return { ok: true };
    await this.db
      .update(integracao)
      .set({ ativo: false, token: null, config: { env: ig.config?.env ?? this.env }, updatedAt: new Date() })
      .where(eq(integracao.id, ig.id));
    return { ok: true };
  }
}
