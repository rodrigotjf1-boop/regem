import { BadRequestException, ConflictException, forwardRef, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { createHash } from 'node:crypto';
import {
  Ajuste99,
  TipoDoPedido99,
  ajusteDa99,
  lerPedidoDoCliente,
  registrarPedidoDoCliente,
} from './food99-pedido-cliente';
import { abrirCasoDoCancelamentoNa99 } from './food99-cancelamento';
import { esperaOAceiteNa99, lerCancelamentoParcial, registrarCancelamentoParcial, situacaoFinal99 } from './food99-parcial';
import { situacaoDa99, situacaoVelha, type SituacaoNoCanal } from './situacao-99';
import {
  conciliarPausaDa99,
  LIMITE_DESCRICAO_99,
  LIMITE_NOME_99,
  PausaDaExportacao99,
  selecaoDaExportacao99,
} from './food99-catalogo.regras';
import {
  pegarPosseDaExportacao,
  perdeuAVezNa99,
  POSSE_99_SEGURAR_INCERTO_SEGUNDOS,
  type PosseDaExportacao,
  reconciliarDepoisDaExportacao,
  renovarPosseDaExportacao,
  soltarPosseDaExportacao,
} from './food99-posse';
import { and, eq, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { foraDaEmpresa } from '../../../db/pool-com-empresa';
import { integracao } from '../../../db/schema';
import { DeliveryService, semRecusaSaindo } from '../../delivery/delivery.service';
import { fetchExterno } from '../../../common/fetch-externo';
import { precosNa99Ligado } from '../../../common/precos-na-99';
import { ehServidorLocal } from '../../../common/modo';
import { lojaDa99NaMarca } from '../../../common/pausa-do-canal';
import { anotarAberturaNa99 } from '../../../common/reabertura-do-canal';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { marcarCancelPendente as marcarCancelPendenteNoBanco, tirarCancelPendente } from '../cancel-pendente';
import { mesclarNoConfigDaIntegracao } from '../config-da-integracao';
import {
  Entregador99,
  STATUS_ENTREGA_99,
  dadosDoEntregador,
  lerDeliveryStatus,
  limitesDaEntrega,
  saiuParaEntregaNa99,
  unix,
  vencedorNoEmpate99,
} from './entregador-99';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Cliente da API do 99Food / DiDi Food (openapi.didi-food.com). É a API
// PROPRIETÁRIA do DiDi (NÃO é Open Delivery, apesar do 99food também falar
// Open Delivery na Abrasel). Diferenças-chave em relação ao iFood:
//  - Recebe pedido por WEBHOOK/push (orderNew/orderCancel/orderFinish) no callback
//    público — não por polling. Precisa de URL pública (nuvem).
//  - Auth por LOJA: auth_token obtido com (app_id + app_secret + app_shop_id),
//    cache até expirar, refresh 1x/2min, erro 10102 = expirado.
//  - Status back com auth_token+order_id no corpo/query. Cancel usa reason_id (enum).
//  - IDs de pedido são inteiro 64-bit (long): o order_id NUNCA passa por
//    JSON.parse (corromperia) — extraímos como STRING do corpo cru e injetamos
//    literal nos JSON de saída.
// Guardamos por integração (canal '99food'):
//   clientId = app_id · clientSecret = app_secret · merchantId = app_shop_id
//   token = auth_token (cache) · config.tokenExp = validade (ms)
//   config.pendingCancels = { [orderId]: { reasonId, reason, attempts, naoAntesDe? } }  (blindagem)
const CANAL = '99food';
// Domínio migrado didi-food.com → 99food.com (changelog 29/04/2026; o antigo morreu
// em 29/05/2026). Env FOOD99_BASE_URL sobrepõe se precisar.
const BASE = process.env.FOOD99_BASE_URL ?? 'https://openapi.99food.com';
// O `reason_id` do cancelamento pela loja (Order API › Cancel Order, conferida no portal em 03/12/2026): 1010 item esgotado,
// 1020 loja fechada no dia, 1030 loja sem dar conta, 1040 acidente ou falta de luz/água, 1050 problema com o cliente, 1060 sem
// entregador (só entrega própria), 1070 cardápio precisa de ajuste, 1071 fora da área (só entrega própria), 1072 endereço
// inseguro (só entrega própria), 1073 suspeita de fraude ou trote, 1074 dúvida sobre taxa ou promoção, 1080 outro motivo.
// O Regem mandava 1010 em TODO cancelamento ("problema no estabelecimento", até ter os rótulos oficiais) — e 1010 é "item
// esgotado". O motivo da tela é texto livre, então vai o 1080 com esse texto: a doc pede o 1080 SEMPRE com a descrição
// ("Do not use 'Other reason' (ID: 1080) with a blank description").
const CANCEL_REASON_PADRAO = Number(process.env.FOOD99_CANCEL_REASON ?? 1080);
/** A descrição do 1080 quando a tela não mandou motivo (a 99 pede o 1080 sempre com texto). */
const MOTIVO_SEM_TEXTO = 'Cancelado pela loja no sistema';
// A saída da ENTREGA DA LOJA pelo app da 99 (verificarSaidaPeloAppDa99): cada pedido perguntado no máximo 1×/min, até
// 15 por loja a cada volta do poller (30 s).
const PERGUNTAR_99_MS = 60_000;
const POR_VOLTA_99 = 15;

/**
 * O DESPACHO ADIADO da 99 (INT-R4-02, 2ª parte): o 140 ("saiu com o pedido", com o detalhe da 99 confirmando a saída) que
 * chegou com o pedido ainda por aceitar no servidor da loja fica guardado POR PEDIDO em `integracao.config.despachosAdiados99`
 * (gravação no nível do item — V82), e a rotina da nuvem (`retomarDespachosAdiados`, pelo poller) aplica o despacho quando o
 * pedido deixa de ser 'novo'. O reenvio da 99 sozinho não bastava: se o aceite na loja demorasse mais que os reenvios, o 140
 * se perdia. Teto por integração (na MESMA instrução que grava — V98) e validade da espera.
 */
export const TETO_DE_DESPACHOS_ADIADOS_99 = 200;
export const VALIDADE_DO_DESPACHO_ADIADO_99_MS = 12 * 3_600_000;
/**
 * Quantos detalhes a rotina pergunta à 99 por loja a cada volta (só dos pedidos já aceitos na loja). A VEZ (INT-R1-75): cada
 * pergunta grava `perguntadoMs` na entrada do pedido e a volta seguinte começa pelos nunca perguntados, depois pelos
 * perguntados há mais tempo — dez pedidos que a 99 ainda mostra "não saiu" não seguram o 11º que já saiu.
 */
export const DESPACHOS_ADIADOS_POR_VOLTA = 10;

/**
 * Uma volta da conferência da saída pelo app da 99 (INT-R4-10): `perguntados` > 0 e `comResposta` 0 = a 99 não deu o
 * detalhe de nenhum (a volta sem leitura válida, que o poller conta na sequência de falhas da loja); `perguntados` 0 = não
 * havia a quem perguntar nesta volta (nem falha, nem recuperação).
 */
export type ConferenciaDaSaida99 = { saidas: number; perguntados: number; comResposta: number };

export interface IntegFood99 {
  id: string;
  tenantId: string;
  unidadeId: string | null;
  appId: string;
  appSecret: string;
  appShopId: string;
  token: string | null;
  config: any;
}

/** O que `situacaoDaLoja` pede à 99: pausar, reabrir ou só ler como a loja está lá. */
type PedidoDaSituacao = { pausar: { pauseTime: number; motivo: number } } | { reabrir: true } | { ler: true };
/** O que a 99 respondeu, ou por que nada saiu. */
type RespostaDaSituacao = {
  ok: boolean;
  errno: number;
  errmsg: string | null;
  semIntegracao?: true;
  vinculoMudou?: true;
  venceu?: true;
  mudou?: true;
  enviado?: true;
  situacao?: SituacaoNoCanal | null;
  loja99?: string;
};

@Injectable()
export class Food99Service {
  private readonly logger = new Logger('99Food');
  /** Última tentativa de reler a situação da loja, por integração: a falha não repete a cada volta de 30 s da rotina. */
  private readonly releituraDaSituacao = new Map<string, number>();
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    // forwardRef dos dois lados: DeliveryService injeta este serviço (status back).
    @Inject(forwardRef(() => DeliveryService))
    private readonly delivery: DeliveryService,
    // O aviso em tempo real do caso novo (pedido do cliente) — opcional: os testes montam o serviço sem ele.
    @Optional() private readonly events?: EventEmitter2,
    // A loja que abriu na 99 com a pausa do Regem valendo aqui (ERR-1939) — opcional pelo mesmo motivo.
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  // App de PRODUÇÃO: app_id/app_secret são GLOBAIS (1 app da SISTER p/ TODAS as
  // lojas) e vêm do ambiente (FOOD99_APP_ID / FOOD99_APP_SECRET). Fallback: credencial
  // por tenant no banco (modelo de teste). Por loja guardamos só o app_shop_id
  // (merchantId = UUID que o 99food gera no vínculo) + auth_token (cache).
  private appIdEnv(): string {
    return (process.env.FOOD99_APP_ID ?? '').trim();
  }
  private appSecretEnv(): string {
    return (process.env.FOOD99_APP_SECRET ?? '').trim();
  }

  private mapRow(r: any): IntegFood99 | null {
    if (!r || !r.merchantId) return null;
    const appId = this.appIdEnv() || (r.clientId ? String(r.clientId).trim() : '');
    const appSecret = this.appSecretEnv() || (r.clientSecret ? String(r.clientSecret).trim() : '');
    if (!appId || !appSecret) return null;
    return {
      id: r.id,
      tenantId: r.tenantId,
      unidadeId: r.unidadeId ?? null,
      appId,
      appSecret,
      appShopId: String(r.merchantId).trim(),
      token: r.token,
      config: r.config ?? {},
    };
  }

  // Integrações 99food ativas (todas as lojas) — usado pelo poller de reconciliação.
  async integracoesAtivas(): Promise<IntegFood99[]> {
    const rows = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.canal, CANAL), eq(integracao.ativo, true)));
    return rows.map((r) => this.mapRow(r)).filter((x): x is IntegFood99 => !!x);
  }

  // Integração 99food de um tenant (para o status back a partir do kanban).
  async integracaoDoTenant(tenantId: string): Promise<IntegFood99 | null> {
    const [r] = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, CANAL), eq(integracao.ativo, true)));
    return this.mapRow(r);
  }

  // Resolve a loja pelo app_shop_id (chega no webhook). Se só há uma loja ativa,
  // usa ela (webhook sem app_shop_id identificável).
  private async porAppShopId(appShopId: string | undefined): Promise<IntegFood99 | null> {
    const ativos = await this.integracoesAtivas();
    if (appShopId) {
      const alvo = ativos.find((x) => x.appShopId === appShopId);
      if (alvo) return alvo;
    }
    return ativos.length === 1 ? ativos[0] : null;
  }

  // Grava SÓ as chaves dadas na configuração da integração, mesclando no banco (`jsonb ||`): cada rotina escreve a sua
  // chave sem regravar as outras com a cópia que tinha em memória — o token renovado no meio de um ciclo apagava o
  // ajuste do atendimento que a loja acabara de salvar (Onda 1, PR 3). `token` (opcional) vai junto.
  private async mesclarNoConfig(id: string, parcial: Record<string, unknown>, token?: string | null): Promise<void> {
    await this.db
      .update(integracao)
      .set({ config: sql`coalesce(${integracao.config}, '{}'::jsonb) || ${JSON.stringify(parcial)}::jsonb`, ...(token !== undefined ? { token } : {}) })
      .where(eq(integracao.id, id));
  }

  // ===== Auth (auth_token por loja, cache + refresh) =====
  private async persistToken(ig: IntegFood99, token: string, expMs: number): Promise<void> {
    await this.mesclarNoConfig(ig.id, { tokenExp: expMs, lastAuthErrno: null }, token);
    ig.token = token;
    ig.config = { ...(ig.config ?? {}), tokenExp: expMs, lastAuthErrno: null };
  }

  // Registra o último erro de auth (errno do get/refresh) no config e zera o token,
  // p/ o /status refletir a saúde REAL do auth sem forçar uma chamada a cada poll.
  private async persistAuthErro(ig: IntegFood99, errno: number): Promise<void> {
    await this.mesclarNoConfig(ig.id, { tokenExp: 0, lastAuthErrno: errno }, null);
    ig.token = null;
    ig.config = { ...(ig.config ?? {}), tokenExp: 0, lastAuthErrno: errno };
  }

  // GET authtoken/get: read-only. Retorna o token vigente; errno 10102 = expirado.
  private async fetchTokenGet(ig: IntegFood99): Promise<{ token?: string; exp?: number; errno: number }> {
    try {
      const q = new URLSearchParams({
        app_id: ig.appId,
        app_secret: ig.appSecret,
        app_shop_id: ig.appShopId,
      }).toString();
      const res = await fetchExterno(`${BASE}/v1/auth/authtoken/get?${q}`, { method: 'GET' });
      const j: any = await res.json().catch(() => ({ errno: -1 }));
      if (j?.errno === 0 && j?.data?.auth_token) {
        return { token: j.data.auth_token, exp: (Number(j.data.token_expiration_time) || 0) * 1000, errno: 0 };
      }
      return { errno: Number(j?.errno ?? -1) };
    } catch (e: any) {
      this.logger.warn(`authtoken/get falhou: ${e?.message ?? e}`);
      return { errno: -1 };
    }
  }

  // GET authtoken/refresh: gera um novo token (limite 1x/2min); depois é preciso
  // buscá-lo com authtoken/get. Loga o errno da resposta (10101 = "store authorization
  // information does not exist" → loja não provisionada no v1 do 99food, apesar de
  // aparecer bound no getAuthorizedShops v3 → ticket no 99food).
  private async refreshToken(ig: IntegFood99): Promise<number> {
    try {
      const q = new URLSearchParams({
        app_id: ig.appId,
        app_secret: ig.appSecret,
        app_shop_id: ig.appShopId,
      }).toString();
      const res = await fetchExterno(`${BASE}/v1/auth/authtoken/refresh?${q}`, { method: 'GET' }).catch(() => null);
      const j: any = res ? await res.json().catch(() => ({ errno: -1 })) : { errno: -1 };
      const errno = Number(j?.errno ?? -1);
      if (errno !== 0) {
        this.logger.warn(`authtoken/refresh loja=${ig.appShopId} errno=${errno}: ${String(j?.errmsg ?? '').slice(0, 120)}`);
      }
      return errno;
    } catch (e: any) {
      this.logger.warn(`authtoken/refresh falhou: ${e?.message ?? e}`);
      return -1;
    }
  }

  // auth_token válido: usa o cache; se expirou (ou errno 10102), refresh + get.
  private async authToken(ig: IntegFood99): Promise<string | null> {
    const exp = Number(ig.config?.tokenExp ?? 0);
    if (ig.token && exp > Date.now() + 60000) return ig.token;
    let r = await this.fetchTokenGet(ig);
    if (r.errno !== 0 || !r.token) {
      await this.refreshToken(ig);
      r = await this.fetchTokenGet(ig);
    }
    if (r.errno !== 0 || !r.token) {
      this.logger.warn(`sem auth_token loja=${ig.appShopId} (errno=${r.errno})`);
      await this.persistAuthErro(ig, r.errno);
      return null;
    }
    await this.persistToken(ig, r.token, r.exp || Date.now() + 10 * 60 * 1000);
    return r.token;
  }

  // ===== Onboarding self-service (produção) =====
  // O lojista NÃO digita credencial. Ele autoriza a loja pelo link do getUrl; o
  // 99food avisa por webhook shopBindStatus; a gente atribui ao tenant que clicou
  // "Conectar" e ele confirma o nome da loja. app_id/app_secret são globais (env).

  // Token EFÊMERO (não persiste) para uma loja recém-vinculada ainda sem linha própria.
  private async tokenEfemero(appShopId: string): Promise<string | null> {
    const appId = this.appIdEnv();
    const appSecret = this.appSecretEnv();
    if (!appId || !appSecret) return null;
    const r = await this.fetchTokenGet({ appId, appSecret, appShopId, config: {} } as any);
    return r.errno === 0 && r.token ? r.token : null;
  }

  // GET /v1/shop/shop/detail — nome/endereço da loja (usa auth_token).
  private async shopDetail(appShopId: string): Promise<any | null> {
    const tk = await this.tokenEfemero(appShopId);
    if (!tk) return null;
    const q = new URLSearchParams({ auth_token: tk }).toString();
    const res = await fetchExterno(`${BASE}/v1/shop/shop/detail?${q}`, { method: 'GET' }).catch(() => null);
    const j: any = res ? await res.json().catch(() => null) : null;
    return j?.errno === 0 ? j.data : null;
  }

  // ===== A situação da loja na 99 (aberta, pausada, fechada, desconectada) — para o atendente virtual =====
  /**
   * Grava a situação em `config.situacaoDaLoja` (V82: só esta chave, mesclada no banco), e SÓ se for mais nova que a
   * guardada — um aviso atrasado não desfaz a mudança que chegou antes dele. Devolve se gravou.
   */
  private async gravarSituacao(ig: IntegFood99, s: SituacaoNoCanal): Promise<boolean> {
    const r: any = await this.db.execute(sql`
      update integracao
         set config = coalesce(config, '{}'::jsonb) || jsonb_build_object('situacaoDaLoja', ${JSON.stringify(s)}::jsonb)
       where id = ${ig.id}
         and (config #>> '{situacaoDaLoja,em}' is null or config #>> '{situacaoDaLoja,em}' < ${s.em})
      returning id`);
    const gravou = (r?.rows ?? r ?? []).length > 0;
    if (gravou) ig.config = { ...(ig.config ?? {}), situacaoDaLoja: s };
    return gravou;
  }

  /**
   * O aviso `shopStatus` (já com a assinatura conferida): a hora é a do aviso; corpo que não se lê é só registrado. "A loja abriu" com
   * uma pausa do Regem ainda valendo aqui muda a linha da pausa (`anotarAberturaNa99`, ERR-1939): só pelo AVISO, que tem a hora da
   * abertura — a leitura do detalhe diz como a loja está, não desde quando. A gravação que falhou sobe: a 99 reenvia.
   */
  private async guardarSituacaoDoAviso(ig: IntegFood99, raw: string): Promise<void> {
    let corpo: any = null;
    try {
      corpo = JSON.parse(raw);
      if (typeof corpo?.data === 'string') corpo.data = JSON.parse(corpo.data);
    } catch {
      this.logger.warn(`shopStatus da loja ${ig.appShopId}: corpo que não se lê — ignorado`);
      return;
    }
    const seg = Number(corpo?.timestamp);
    const em = Number.isFinite(seg) && seg > 0 ? new Date(seg * 1000) : new Date();
    const s = situacaoDa99(corpo?.data, em, 'aviso');
    if (!s) {
      this.logger.warn(`shopStatus da loja ${ig.appShopId}: sem situação reconhecível — ignorado`);
      return;
    }
    const gravou = await this.gravarSituacao(ig, s);
    this.logger.log(`shopStatus da loja ${ig.appShopId}: ${s.estado}${s.motivo ? ` (${s.motivo})` : ''}${gravou ? '' : ' — mais velho que o guardado'}`);
    if (s.estado !== 'aberta') return;
    // Também com o aviso repetido (`gravou` falso): a primeira entrega pode ter guardado a situação e caído antes daqui.
    const onde = { tenantId: ig.tenantId, integracaoId: ig.id, loja99: lojaDa99NaMarca(ig.appShopId), em };
    const pausas = await anotarAberturaNa99(this.db, onde, this.auditoria);
    if (pausas) this.logger.warn(`a loja ${ig.appShopId} abriu na 99 com a pausa do Regem ainda valendo: a pausa não segura mais o canal`);
  }

  /**
   * A rotina relê o detalhe da loja só quando a situação falta ou passou de 6 h (o aviso pode ter se perdido, ou a
   * integração é nova): no máximo umas 4 leituras por dia por loja; falhou, espera 30 min. Nunca lança (V3).
   */
  async atualizarSituacaoSeVelha(ig: IntegFood99, agora = new Date()): Promise<SituacaoNoCanal | null> {
    try {
      if (!situacaoVelha(ig.config?.situacaoDaLoja, agora)) return null;
      const ultima = this.releituraDaSituacao.get(ig.id) ?? 0;
      if (agora.getTime() - ultima < 30 * 60_000) return null;
      this.releituraDaSituacao.set(ig.id, agora.getTime());
      if (!ig.appShopId) return null;
      const s = situacaoDa99(await this.shopDetail(ig.appShopId), agora, 'leitura');
      if (!s) return null;
      await this.gravarSituacao(ig, s);
      return s;
    } catch (e: any) {
      this.logger.warn(`situação da loja ${ig.appShopId} na 99: ${e?.message ?? e}`);
      return null;
    }
  }

  /**
   * A situação da loja na 99 lida NA HORA (05/12/2026 — o `consultar_loja` com aplicativo = 99, quando o cliente pergunta se a
   * loja está aberta na 99): o detalhe da loja, gravado como a releitura (só se for mais novo que o guardado). A integração
   * vale só se for desta loja ou sem loja (V59: filtra, não só ordena). Nunca lança (V3): sem integração, sem resposta ou sem
   * campo de situação reconhecível → `null` (quem chama usa o último aviso guardado).
   */
  async situacaoAgora(tenantId: string, unidadeId: string | null, agora = new Date()): Promise<SituacaoNoCanal | null> {
    try {
      const ig = await this.integracaoDoTenant(tenantId);
      if (!ig?.appShopId) return null;
      if (ig.unidadeId && unidadeId && ig.unidadeId !== unidadeId) return null;
      const s = situacaoDa99(await this.shopDetail(ig.appShopId), agora, 'leitura');
      if (!s) return null;
      await this.gravarSituacao(ig, s).catch((e: any) => this.logger.warn(`situação da loja ${ig.appShopId} na 99 não gravou: ${e?.message ?? e}`));
      return s;
    } catch (e: any) {
      this.logger.warn(`situação da loja na 99 (empresa ${tenantId}): ${e?.message ?? e}`);
      return null;
    }
  }

  // Gera o link de autorização (getUrl) p/ o lojista conectar a loja 99food dele ao
  // NOSSO app. Só precisa do app_id (global). Marca bindPending no tenant p/ atribuir
  // o shopBindStatus que vier a seguir.
  async conectar(tenantId: string, unidadeId: string | null): Promise<{ url: string }> {
    const appId = this.appIdEnv();
    if (!appId) throw new BadRequestException('99Food não configurado no servidor (defina FOOD99_APP_ID/FOOD99_APP_SECRET).');
    const [ex] = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, CANAL)));
    // O vínculo grava SÓ as chaves dele, mesclando no banco: regravar a cópia apagava o que o poller gravou no meio — um
    // cancelamento pendente, a situação da loja (ERR-345 deixou estas de fora; ERR-475 as fechou).
    const config = { bindPending: Date.now() };
    if (ex) {
      await mesclarNoConfigDaIntegracao(this.db, ex.id, config, { colunas: unidadeId ? { unidadeId } : {} });
    } else {
      await this.db.insert(integracao).values({ tenantId, unidadeId, canal: CANAL, ativo: false, config });
    }
    // app_id é 64-bit → LITERAL no corpo (bigint-safe).
    const res = await fetchExterno(`${BASE}/v1/auth/authorizationpage/getUrl`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: `{"app_id":${appId}}`,
    }).catch(() => null);
    const j: any = res ? await res.json().catch(() => ({ errno: -1 })) : { errno: -1 };
    if (j?.errno !== 0 || !j?.data?.url) {
      this.logger.warn(`getUrl errno=${j?.errno}: ${JSON.stringify(j).slice(0, 160)}`);
      throw new BadRequestException(`99Food recusou gerar o link (errno ${j?.errno}).`);
    }
    return { url: j.data.url };
  }

  // Webhook shopBindStatus: o lojista autorizou (ou desvinculou) a loja pelo link.
  // data.appShopIDList = UUID(s) da loja no nosso app; data.bindStatus = bind|unbind.
  // LANÇA quando o efeito não foi gravado ou não deu para conferir agora (INT-R1-46): quem chama responde errno≠0 e a 99
  // reenvia. Os "ignora" (sem lista, diferente do que a 99 informa, sem empresa aguardando o vínculo) são definitivos: errno 0.
  private async tratarBind(raw: string, assinada: boolean): Promise<void> {
    const bindStatus = ((raw.match(/"bindStatus"\s*:\s*"?(bind|unbind)"?/i) || [])[1] || '').toLowerCase();
    const lista = (raw.match(/"appShopIDList"\s*:\s*\[([^\]]*)\]/) || [])[1] || '';
    let uuids = (lista.match(/"([^"]+)"/g) || []).map((s) => s.replace(/"/g, ''));
    if (!uuids.length) {
      this.logger.warn('shopBindStatus sem appShopIDList');
      return;
    }
    // Sem assinatura válida, o aviso só vale se a própria 99 confirmar: forjado, ele desligava a loja de alguém (S2-03).
    if (!assinada) {
      const consulta = await this.consultarLojasAutorizadas();
      // "Não consegui conferir agora" não é "conferi e é falso" (V20): antes o aviso era ignorado com errno 0 e o desvínculo
      // legítimo se perdia na falha passageira da consulta. Agora a 99 reenvia.
      if (!consulta.ok) throw new Error('shopBindStatus sem assinatura e a 99 não respondeu à conferência agora');
      const autorizadas = new Set(consulta.lojas.map((s) => s.appShopId));
      uuids = uuids.filter((u) => autorizadas.has(u) === (bindStatus !== 'unbind'));
      if (!uuids.length) {
        this.logger.warn('shopBindStatus sem assinatura e diferente do que a 99 informa: aviso ignorado');
        return;
      }
    }
    if (bindStatus === 'unbind') {
      // A gravação que falha SOBE (INT-R1-46): antes o `catch` de quem chama engolia e a 99 recebia errno 0 com a linha ainda
      // ativa. Reenviado, o desvínculo é idempotente (desativar de novo a mesma linha).
      for (const u of uuids) {
        const [row] = await this.db.select().from(integracao).where(and(eq(integracao.canal, CANAL), eq(integracao.merchantId, u)));
        if (row) await this.db.update(integracao).set({ ativo: false, token: null, updatedAt: new Date() }).where(eq(integracao.id, row.id));
      }
      this.logger.log(`shopBindStatus unbind: ${uuids.join(',')}`);
      return;
    }
    // bind: atribui ao tenant que clicou "Conectar" mais recentemente e guarda a loja
    // para ELE confirmar (nome/endereço) — evita atribuir à loja errada.
    const alvo = await this.tenantBindPendente();
    if (!alvo) {
      this.logger.warn(`shopBindStatus bind ${uuids.join(',')} sem tenant aguardando (ignora)`);
      return;
    }
    const u = uuids[0];
    const detail = await this.shopDetail(u).catch(() => null);
    const nome = detail?.shop_name ?? detail?.name ?? null;
    const addr = detail?.shop_addr ?? detail?.address ?? null;
    // Só as chaves do vínculo (ERR-475): entre ler o `alvo` e gravar há a consulta à 99 (`shopDetail`).
    // `recebidoEm` é a VERSÃO da candidata (INT-R1-93): a recusa da tela leva o id e a versão que mostrou, e só limpa esta.
    await mesclarNoConfigDaIntegracao(this.db, alvo.id, { pendingBind: { appShopId: u, nome, addr, recebidoEm: Date.now() }, bindPending: null });
    this.logger.log(`shopBindStatus bind ${u} → tenant ${alvo.tenant_id ?? alvo.tenantId} (aguarda confirmação: ${nome ?? '?'})`);
  }

  // Assinatura de request (endpoints v3 de auth/store SEM auth_token): ordena as
  // chaves A→Z, monta "k=v" unido por "&", concatena o app_secret no fim, MD5.
  // (Algoritmo "List Bind Stores" da doc.) app_id vai como string decimal (bigint-safe).
  private assinarRequest(params: Record<string, string | number>): string {
    const secret = this.appSecretEnv();
    const keys = Object.keys(params)
      .filter((k) => k !== 'sign' && params[k] !== '' && params[k] !== null && params[k] !== undefined)
      .sort();
    const base = keys.map((k) => `${k}=${params[k]}`).join('&') + secret;
    return createHash('md5').update(base).digest('hex');
  }

  // POST /v3/auth/authorization/getAuthorizedShops — lista as lojas autorizadas ao
  // nosso app (independe do webhook shopBindStatus). Paginado. app_id LITERAL no corpo.
  private async getAuthorizedShops(): Promise<Array<{ appShopId: string; nome: string | null }>> {
    return (await this.consultarLojasAutorizadas()).lojas;
  }

  // A lista de lojas autorizadas ao app. `ok: false` = a 99 não respondeu por inteiro: quem decide por ela não pode ler
  // "não está na lista" como "foi desautorizada".
  private async consultarLojasAutorizadas(): Promise<{ ok: boolean; lojas: Array<{ appShopId: string; nome: string | null }> }> {
    const appId = this.appIdEnv();
    const secret = this.appSecretEnv();
    if (!appId || !secret) return { ok: false, lojas: [] };
    const out: Array<{ appShopId: string; nome: string | null }> = [];
    for (let page = 1; page <= 10; page++) {
      const ts = Math.floor(Date.now() / 1000);
      const sign = this.assinarRequest({ app_id: appId, page_no: page, page_size: 50, timestamp: ts });
      const body = `{"app_id":${appId},"page_no":${page},"page_size":50,"timestamp":${ts},"sign":${JSON.stringify(sign)}}`;
      const res = await fetchExterno(`${BASE}/v3/auth/authorization/getAuthorizedShops`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      }).catch(() => null);
      const j: any = res ? await res.json().catch(() => ({ errno: -1 })) : { errno: -1 };
      if (j?.errno !== 0) {
        this.logger.warn(`getAuthorizedShops errno=${j?.errno}: ${JSON.stringify(j).slice(0, 160)}`);
        return { ok: false, lojas: out };
      }
      const d = j?.data ?? {};
      const shops: any[] = d.shops ?? d.list ?? d.shop_list ?? d.shop_infos ?? (Array.isArray(d) ? d : []);
      for (const s of shops) {
        const id = String(s.app_shop_id ?? s.appShopId ?? '');
        if (id) out.push({ appShopId: id, nome: s.shop_name ?? s.name ?? null });
      }
      if (shops.length < 50) return { ok: true, lojas: out };
    }
    return { ok: false, lojas: out }; // mais de 10 páginas: a lista veio cortada
  }

  // A loja da 99 é de UMA empresa: o app é global e o id basta para pegar o token dela (S2-02).
  private async recusarLojaDeOutraEmpresa(tenantId: string, appShopId: string) {
    if (!appShopId) return;
    const linhas = await foraDaEmpresa(this.db, this.db, (db) =>
      db
        .select({ tenantId: integracao.tenantId })
        .from(integracao)
        .where(and(eq(integracao.canal, CANAL), eq(integracao.merchantId, appShopId))),
    );
    if (linhas.some((l: any) => l.tenantId !== tenantId))
      throw new BadRequestException('Esta loja da 99 já está ligada a outra empresa.');
  }

  // Lojas autorizadas ao app que AINDA não estão vinculadas a nenhum tenant do Regem
  // (o lojista escolhe a dele). Enriquecemos o nome via shop/detail se faltar.
  async lojasAutorizadas(_tenantId: string): Promise<{ lojas: Array<{ appShopId: string; nome: string | null }> }> {
    const todas = await this.getAuthorizedShops();
    // As já ligadas de TODAS as empresas: a loja de outra empresa nunca aparece como livre.
    const claimed = await foraDaEmpresa(this.db, this.db, (db) =>
      db
        .select()
        .from(integracao)
        .where(and(eq(integracao.canal, CANAL), eq(integracao.ativo, true))),
    );
    const claimedIds = new Set(claimed.map((r: any) => String(r.merchantId)));
    const livres = todas.filter((s) => !claimedIds.has(s.appShopId));
    for (const s of livres) {
      if (!s.nome) s.nome = (await this.shopDetail(s.appShopId).catch(() => null))?.shop_name ?? null;
    }
    return { lojas: livres };
  }

  // Linha 99food com bindPending mais recente (o lojista que acabou de clicar Conectar).
  private async tenantBindPendente(): Promise<any | null> {
    const r: any = await this.db.execute(sql`
      select * from integracao
      where canal = ${CANAL} and (config->>'bindPending') is not null
      order by (config->>'bindPending')::bigint desc
      limit 1
    `);
    return (r?.rows ?? r)?.[0] ?? null;
  }

  // Confirma o vínculo (o lojista disse "é a minha loja"): grava o app_shop_id,
  // ativa, liga cancel/refund do cliente e ajusta o aceite p/ API.
  async vincular(tenantId: string, appShopId: string): Promise<{ ok: boolean }> {
    const [row] = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, CANAL)));
    if (!row) throw new BadRequestException('Nada para vincular — clique em "Conectar com 99Food" primeiro.');
    const pend = (row.config as any)?.pendingBind;
    const alvoId = appShopId || pend?.appShopId;
    if (!alvoId) throw new BadRequestException('Nenhuma loja recém-vinculada para confirmar.');
    await this.recusarLojaDeOutraEmpresa(tenantId, String(alvoId));
    // nome: do webhook (pendingBind) ou busca no shop/detail (fluxo pull getAuthorizedShops).
    let nome = pend?.appShopId === alvoId ? pend?.nome ?? null : null;
    if (!nome) nome = (await this.shopDetail(alvoId).catch(() => null))?.shop_name ?? null;
    await mesclarNoConfigDaIntegracao(
      this.db,
      row.id,
      { tokenExp: 0, shopName: nome, pendingBind: null, bindPending: null },
      { colunas: { merchantId: alvoId, ativo: true, token: null } },
    );
    const ig = await this.integracaoDoTenant(tenantId);
    if (ig) {
      await this.configurarApply(ig, true, true).catch(() => false);
      await this.definirAceiteApi(ig).catch(() => false);
    }
    return { ok: true };
  }

  /**
   * Descarta a loja recém-vinculada oferecida (não era a do lojista) — SÓ a que a tela mostrou (INT-R1-93, auditoria de
   * Integrações R1 d8e23ffe). Antes a recusa não dizia qual: a tela que ainda mostrava a Unidade Norte (já recusada noutra
   * tela) apagava a Unidade Sul, que tinha chegado depois e ninguém tinha visto. Agora a tela manda o id (`appShopId`) e a
   * versão (`recebidoEm`) da candidata exibida, e a gravação é CONDICIONAL (V141): limpa só se a candidata de agora é a mesma
   * (a de antes da versão, sem `recebidoEm`, confere só pelo id). A candidata que mudou volta 409 `CANDIDATA_MUDOU` com a de
   * agora; sem candidata nenhuma (já recusada ou já ligada), nada muda e a resposta diz `jaSemCandidata`.
   */
  async recusarBind(
    tenantId: string,
    candidata: { appShopId?: string | null; recebidoEm?: number | null },
  ): Promise<{ ok: boolean; jaSemCandidata?: boolean }> {
    const appShopId = String(candidata?.appShopId ?? '').trim();
    if (!appShopId)
      throw new BadRequestException({
        statusCode: 400,
        code: 'CANDIDATA_SEM_ID',
        message: 'Não deu para saber qual loja você está recusando. Recarregue a página e responda de novo.',
      });
    const versao = candidata?.recebidoEm == null ? null : String(Math.trunc(Number(candidata.recebidoEm)));
    const r: any = await this.db.execute(sql`
      update integracao
         set config = jsonb_set(config, '{pendingBind}', 'null'::jsonb), updated_at = now()
       where tenant_id = ${tenantId} and canal = ${CANAL}
         and jsonb_typeof(config -> 'pendingBind') = 'object'
         and config -> 'pendingBind' ->> 'appShopId' = ${appShopId}
         and (jsonb_typeof(config -> 'pendingBind' -> 'recebidoEm') is distinct from 'number'
              or (config -> 'pendingBind' ->> 'recebidoEm') = ${versao})
      returning id`);
    if ((r.rows ?? r).length) return { ok: true };
    // Nada limpo: ou não há mais candidata (a recusa já feita, ou a loja já ligada), ou é OUTRA — a tela relê e pergunta de novo.
    const [row] = await this.db.select().from(integracao).where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, CANAL)));
    const atual = (row?.config as any)?.pendingBind;
    if (!atual || typeof atual !== 'object') return { ok: true, jaSemCandidata: true };
    throw new ConflictException({
      statusCode: 409,
      code: 'CANDIDATA_MUDOU',
      message: `A loja aguardando a sua confirmação mudou: agora é ${atual.nome ?? atual.appShopId}. Confira antes de responder.`,
      details: { pendingBind: atual },
    });
  }

  // POST setconfirmmethod {auth_token, order_confirm_method:2} — aceite via API.
  private async definirAceiteApi(ig: IntegFood99): Promise<boolean> {
    const tk = await this.authToken(ig);
    if (!tk) return false;
    const j = await this.postJson('/v1/shop/shop/setconfirmmethod', tk, ['"order_confirm_method":2']);
    if (j?.errno !== 0) this.logger.warn(`setconfirmmethod loja=${ig.appShopId} errno=${j?.errno}`);
    return j?.errno === 0;
  }

  // ===== Pedido =====
  async pedido(ig: IntegFood99, orderId: string): Promise<any | null> {
    const tk = await this.authToken(ig);
    if (!tk) return null;
    const q = new URLSearchParams({ auth_token: tk, order_id: orderId }).toString();
    const res = await fetchExterno(`${BASE}/v1/order/order/detail?${q}`, { method: 'GET' }).catch(() => null);
    if (!res) return null;
    const j: any = await res.json().catch(() => null);
    return j?.errno === 0 ? j.data : null;
  }

  // ===== Status back (Regem → 99food) =====
  // order_id é injetado como INTEIRO LITERAL no JSON (bigint-safe). Exige dígitos.
  private soDigitos(orderId: string): boolean {
    return /^\d+$/.test(orderId);
  }

  async confirmar(ig: IntegFood99, orderId: string): Promise<boolean> {
    if (!this.soDigitos(orderId)) return false;
    const tk = await this.authToken(ig);
    if (!tk) return false;
    const body = `{"auth_token":${JSON.stringify(tk)},"order_id":${orderId}}`;
    const res = await fetchExterno(`${BASE}/v1/order/order/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    }).catch(() => null);
    const j: any = res ? await res.json().catch(() => ({ errno: -1 })) : { errno: -1 };
    if (j?.errno === 0) this.logger.log(`confirm ${orderId} OK`);
    else this.logger.warn(`confirm ${orderId} errno=${j?.errno}`);
    return j?.errno === 0;
  }

  // GET ready — meal prepared.
  async pronto(ig: IntegFood99, orderId: string): Promise<boolean> {
    if (!this.soDigitos(orderId)) return false;
    const tk = await this.authToken(ig);
    if (!tk) return false;
    const q = new URLSearchParams({ auth_token: tk, order_id: orderId }).toString();
    const res = await fetchExterno(`${BASE}/v1/order/order/ready?${q}`, { method: 'GET' }).catch(() => null);
    const j: any = res ? await res.json().catch(() => ({ errno: -1 })) : { errno: -1 };
    return j?.errno === 0;
  }

  // GET delivered — conclusão (só self-delivery).
  async entregue(ig: IntegFood99, orderId: string): Promise<boolean> {
    if (!this.soDigitos(orderId)) return false;
    const tk = await this.authToken(ig);
    if (!tk) return false;
    const q = new URLSearchParams({ auth_token: tk, order_id: orderId }).toString();
    const res = await fetchExterno(`${BASE}/v1/order/order/delivered?${q}`, { method: 'GET' }).catch(() => null);
    const j: any = res ? await res.json().catch(() => ({ errno: -1 })) : { errno: -1 };
    return j?.errno === 0;
  }

  /**
   * A PAUSA DA LOJA NA 99 (F5 da pausa por canal; doc 1949 "Set Store Status"): `store_status` 3 com o `pause_time` (1 a 4)
   * e o `pause_reason_code` (1001 a 1006), ou `store_status` 1 para reabrir. `errno 0` = a 99 ACEITOU o pedido — a mudança
   * é assíncrona (o aviso `shopStatus` confirma). Nunca rejeita: a falha volta com o errno e a mensagem da 99.
   *
   * `vinculo` (INT-R1-45): a loja do Regem da pausa e, se ela já ficou na 99, a loja da 99 da marca (`lojaDaMarcaDa99`).
   * Conferidos com a integração lida AQUI, a mesma que faria o envio: ligada a outra loja → nada sai (`vinculoMudou`). A
   * resposta leva a loja da 99 de agora (`loja99`), para a marca da pausa aplicada. A leitura da integração que falha é
   * "a 99 não respondeu" (repete), nunca "sem integração".
   *
   * Rodada 2 (INT-R1-45 persistia; mig 551): `vinculo.lojaDaIntencao` é a loja da 99 gravada NO CLIQUE — antes da 1ª ida a
   * marca não existe, e a troca da loja da 99 nesse meio mandava a pausa (e a reabertura) à loja nova. Confere também.
   * `prazo` (INT-R1-62): o fim da pausa e o relógio — conferido logo antes do envio da pausa (a leitura do token pode levar
   * segundos): vencido, nada sai (`venceu`) e a rotina reconcilia sem iniciar pausa nova.
   *
   * INT-R1-72 (auditoria de Integrações R1 d8e23ffe): `antesDoEnvio` roda LOGO ANTES do POST da pausa, depois de todas as
   * conferências — a rotina grava ali a marca da tentativa (a pausa pode ficar na 99 mesmo sem a resposta chegar); devolve
   * false quando a pausa mudou no meio, e nada sai (`mudou`). `enviado` = o POST saiu (a resposta pode ter se perdido). E
   * `{ ler: true }` lê o detalhe da loja (doc 1943 `GET /v1/shop/shop/detail`, o mesmo `auth_token` do envio) com as mesmas
   * conferências do vínculo: é por ele que a reabertura confere se a pausa cuja resposta se perdeu ficou lá (`situacao`;
   * nula = não deu para ler).
   *
   * ERR-1939: a 99 pode deixar de aceitar o `auth_token` guardado antes do prazo dele (errno 10102), e a pausa, a reabertura e a
   * leitura repetiam com o mesmo até o prazo acabar. Aqui também se pega um novo e se tenta UMA vez mais, como o `comToken` faz com
   * o cardápio — com o prazo e a tentativa conferidos antes de cada envio.
   */
  async situacaoDaLoja(
    tenantId: string,
    pedido: PedidoDaSituacao,
    vinculo?: { unidadeId: string | null; loja99?: string | null; lojaDaIntencao?: string | null },
    prazo?: { ate: Date; relogio: () => Date },
    antesDoEnvio?: (loja99: string) => Promise<boolean>,
  ): Promise<RespostaDaSituacao> {
    let ig: IntegFood99 | null;
    try {
      ig = await this.integracaoDoTenant(tenantId);
    } catch (e: any) {
      this.logger.warn(`setStatus: a integração da empresa ${tenantId} não foi lida — ${e?.message ?? e}`);
      return { ok: false, errno: -1, errmsg: null };
    }
    if (!ig) return { ok: false, errno: -2, errmsg: null, semIntegracao: true };
    const loja99 = lojaDa99NaMarca(ig.appShopId);
    const outraLoja99 = (x: string | null | undefined) => !!x && x !== loja99;
    if (
      vinculo &&
      ((ig.unidadeId ?? null) !== (vinculo.unidadeId ?? null) || outraLoja99(vinculo.loja99) || outraLoja99(vinculo.lojaDaIntencao))
    ) {
      this.logger.warn(`setStatus loja=${ig.appShopId}: a pausa é de outro vínculo da 99 (a integração mudou de loja) — nada enviado`);
      return { ok: false, errno: -4, errmsg: null, vinculoMudou: true, loja99 };
    }
    const tk = await this.authToken(ig).catch(() => null);
    if (!tk) return { ok: false, errno: 10100, errmsg: null };
    const r = await this.situacaoComOToken(ig, tk, loja99, pedido, prazo, antesDoEnvio);
    if (r.errno !== 10102) return r;
    const novo = await this.authToken({ ...ig, token: null, config: { ...ig.config, tokenExp: 0 } }).catch(() => null); // config-em-memoria
    if (!novo || novo === tk) return r;
    const outra = await this.situacaoComOToken(ig, novo, loja99, pedido, prazo, antesDoEnvio);
    // A pausa acabou enquanto o token novo vinha: vale a 1ª resposta, e a volta seguinte reconcilia pela marca da tentativa.
    return outra.venceu ? r : outra;
  }

  /** A ida de `situacaoDaLoja` à 99 com este `auth_token` (as conferências do vínculo já passaram). */
  private async situacaoComOToken(
    ig: IntegFood99,
    tk: string,
    loja99: string,
    pedido: PedidoDaSituacao,
    prazo?: { ate: Date; relogio: () => Date },
    antesDoEnvio?: (loja99: string) => Promise<boolean>,
  ): Promise<RespostaDaSituacao> {
    if ('ler' in pedido) {
      const q = new URLSearchParams({ auth_token: tk }).toString();
      const res = await fetchExterno(`${BASE}/v1/shop/shop/detail?${q}`, { method: 'GET' }).catch(() => null);
      const j: any = res ? await res.json().catch(() => null) : null;
      const errno = Number(j?.errno ?? -1);
      // Sem o detalhe, ou sem campo de situação reconhecível: "não li" (nunca "aberta").
      const situacao = errno === 0 ? situacaoDa99(j?.data, new Date(), 'leitura') : null;
      if (!situacao) this.logger.warn(`shop/detail loja=${ig.appShopId} errno=${errno}: a situação da loja não foi lida para a pausa`);
      return { ok: !!situacao, errno, errmsg: j?.errmsg ? String(j.errmsg).slice(0, 200) : null, situacao, loja99 };
    }
    if ('pausar' in pedido) {
      const { pauseTime, motivo } = pedido.pausar;
      if (![1, 2, 3, 4].includes(pauseTime) || !(motivo >= 1001 && motivo <= 1006 && Number.isInteger(motivo)))
        return { ok: false, errno: 10002, errmsg: 'tempo ou motivo fora da lista da 99' };
      if (prazo && prazo.relogio().getTime() >= prazo.ate.getTime()) return { ok: false, errno: -5, errmsg: null, venceu: true, loja99 };
      if (antesDoEnvio) {
        let seguir = false;
        try {
          seguir = await antesDoEnvio(loja99);
        } catch (e: any) {
          this.logger.warn(`setStatus loja=${ig.appShopId}: a tentativa não foi gravada — nada enviado (${e?.message ?? e})`);
          return { ok: false, errno: -1, errmsg: null, loja99 };
        }
        if (!seguir) return { ok: false, errno: -6, errmsg: null, mudou: true, loja99 };
      }
    }
    const campos =
      'pausar' in pedido
        ? ['"store_status":3', `"pause_time":${pedido.pausar.pauseTime}`, `"pause_reason_code":${pedido.pausar.motivo}`]
        : ['"store_status":1'];
    const j = await this.postJson('/v1/shop/shop/setStatus', tk, campos).catch(() => ({ errno: -1 }));
    const errno = Number(j?.errno ?? -1);
    if (errno !== 0) this.logger.warn(`setStatus loja=${ig.appShopId} errno=${errno}: ${String(j?.errmsg ?? '').slice(0, 120)}`);
    return { ok: errno === 0, errno, errmsg: j?.errmsg ? String(j.errmsg).slice(0, 200) : null, loja99, enviado: true };
  }

  // ===== O cardápio item a item (R3 F2 da Gestão do catálogo; mig 402) =====
  // Quem chama é o despacho `Food99CatalogoEnvioService` (só nuvem). Nunca rejeitam: a falha volta com o errno da 99
  // (-1 = a 99 não respondeu; -2 = sem auth_token da loja; -3 = resposta sem o que a doc promete) e a mensagem dela.

  /** A integração da 99 pelo id, se ainda ativa (a fila guarda o id da integração = a loja na 99). */
  async integracaoAtivaPorId(id: string): Promise<IntegFood99 | null> {
    const [r] = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.id, id), eq(integracao.canal, CANAL), eq(integracao.ativo, true)));
    return this.mapRow(r);
  }

  /** Chama a 99 com o auth_token da loja; com "autorização expirada" (errno 10102), pega um token novo e tenta UMA vez mais. */
  private async comToken(ig: IntegFood99, chamar: (tk: string) => Promise<any>): Promise<any> {
    const tk = await this.authToken(ig).catch(() => null);
    if (!tk) return { errno: -2, errmsg: 'sem auth_token da loja na 99' };
    let j = await chamar(tk).catch(() => ({ errno: -1 }));
    if (Number(j?.errno) === 10102) {
      const novo = await this.authToken({ ...ig, token: null, config: { ...ig.config, tokenExp: 0 } }).catch(() => null); // config-em-memoria
      if (novo) j = await chamar(novo).catch(() => ({ errno: -1 }));
    }
    return j ?? { errno: -1 };
  }

  private static resposta(j: any): { errno: number; errmsg: string | null } {
    return { errno: Number(j?.errno ?? -1), errmsg: j?.errmsg ? String(j.errmsg).slice(0, 200) : null };
  }

  /**
   * O cardápio INTEIRO da loja na 99 (doc 1961 `GET /v3/item/item/list`), o `data` como veio: categorias, itens e grupos de
   * complementos — o que "Conferir com os apps" (R3 F4a) compara com o Regem (`conferencia.regras.ts`). Errno ≠ 0 volta
   * sem o `data`; a queda de rede vira errno -1 (o `comToken`).
   */
  async cardapioDaLoja(ig: IntegFood99): Promise<{ errno: number; errmsg: string | null; data: any }> {
    const j = await this.comToken(ig, async (tk) => {
      const res = await fetchExterno(`${BASE}/v3/item/item/list?${new URLSearchParams({ auth_token: tk }).toString()}`, { method: 'GET' });
      return res.json();
    });
    const r = Food99Service.resposta(j);
    return { ...r, data: r.errno === 0 ? j?.data ?? null : null };
  }

  /**
   * O cardápio da loja na 99 (doc 1961 "Get Store Menu Details", `GET /v3/item/item/list`): os itens por `app_item_id` e
   * os grupos de complementos (`modifier_groups`, cada um com as opções e o preço delas NO grupo).
   */
  async itensDoCardapio(ig: IntegFood99): Promise<{ errno: number; errmsg: string | null; itens: Map<string, any>; grupos: any[] }> {
    const j = await this.comToken(ig, async (tk) => {
      const res = await fetchExterno(`${BASE}/v3/item/item/list?${new URLSearchParams({ auth_token: tk }).toString()}`, { method: 'GET' });
      return res.json();
    });
    const r = Food99Service.resposta(j);
    const itens = new Map<string, any>();
    if (r.errno !== 0) return { ...r, itens, grupos: [] };
    if (!Array.isArray(j?.data?.items)) return { errno: -3, errmsg: 'a 99 respondeu sem a lista de itens', itens, grupos: [] };
    for (const it of j.data.items) if (it?.app_item_id != null) itens.set(String(it.app_item_id), it);
    const grupos = Array.isArray(j?.data?.modifier_groups) ? (j.data.modifier_groups as any[]) : [];
    return { ...r, itens, grupos };
  }

  /**
   * "Update Modifier Group" (doc 1971, `POST /v3/item/item/updateModifierGroup`): manda o grupo de complementos INTEIRO
   * (nome, regra de escolha e a lista das opções com o preço delas no grupo — quem monta é `grupoParaAtualizar`).
   */
  async atualizarGrupo(ig: IntegFood99, grupo: Record<string, unknown>): Promise<{ errno: number; errmsg: string | null }> {
    const j = await this.comToken(ig, async (tk) => {
      const res = await fetchExterno(`${BASE}/v3/item/item/updateModifierGroup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ auth_token: tk, ...grupo }),
      });
      return res.json();
    });
    return Food99Service.resposta(j);
  }

  /**
   * "Update One Item" (doc 1967, `POST /v3/item/item/updateItem`): manda o item INTEIRO — a 99 exige nome, preço, situação
   * e "vende separado" em toda chamada (quem monta é `itemParaAtualizar`, com o resto como a 99 tem).
   */
  async atualizarItem(ig: IntegFood99, item: Record<string, unknown>): Promise<{ errno: number; errmsg: string | null }> {
    const j = await this.comToken(ig, async (tk) => {
      const res = await fetchExterno(`${BASE}/v3/item/item/updateItem`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ auth_token: tk, ...item }),
      });
      return res.json();
    });
    return Food99Service.resposta(j);
  }

  /**
   * "Update Item Status" (doc 1969, `POST /v3/item/item/updateItemStatus`): 1 = disponível, 2 = indisponível. A 99 diz,
   * item a item, o que deu certo (`data.success`) e o que não (`data.failed`).
   */
  async situacaoDosItens(
    ig: IntegFood99,
    ids: string[],
    status: 1 | 2,
  ): Promise<{ errno: number; errmsg: string | null; sucesso: string[]; falha: string[] }> {
    const j = await this.comToken(ig, async (tk) => {
      const res = await fetchExterno(`${BASE}/v3/item/item/updateItemStatus`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ auth_token: tk, app_item_ids: ids, status }),
      });
      return res.json();
    });
    const lista = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
    return { ...Food99Service.resposta(j), sucesso: lista(j?.data?.success), falha: lista(j?.data?.failed) };
  }

  // POST body JSON bigint-safe (order_id/apply_id como LITERAIS, nunca via JSON.stringify).
  private async postJson(caminho: string, tk: string, campos: string[]): Promise<any> {
    const body = `{${[`"auth_token":${JSON.stringify(tk)}`, ...campos].join(',')}}`;
    const res = await fetchExterno(`${BASE}${caminho}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    }).catch(() => null);
    return res ? await res.json().catch(() => ({ errno: -1 })) : { errno: -1 };
  }

  // POST /v1/order/selfdelivery/verifyDeliveryCode {auth_token, order_id, delivery_code}
  // — ENTREGA PRÓPRIA: valida o código que o cliente passa ao entregador → pedido vira 600.
  // Doc oficial: `delivery_code` é INTEIRO. Até set/2026 o Regem mandava `takeaway_code`
  // (que é o código de RETIRADA, campo de resposta do detalhe) e a 99 recusava todo código
  // válido (ERR-059).
  async verificarCodigoEntrega(
    ig: IntegFood99,
    orderId: string,
    codigo: string,
  ): Promise<{ ok: boolean; errno: number; errmsg?: string }> {
    if (!this.soDigitos(orderId)) return { ok: false, errno: -1, errmsg: 'pedido sem id numérico da 99' };
    const cod = String(codigo ?? '').replace(/\D/g, '');
    if (!cod || cod.length > 9) return { ok: false, errno: -1, errmsg: 'código deve ter só números' };
    const tk = await this.authToken(ig);
    if (!tk) return { ok: false, errno: -1, errmsg: 'sem autorização da loja na 99' };
    const j = await this.postJson('/v1/order/selfdelivery/verifyDeliveryCode', tk, [
      `"order_id":${orderId}`,
      `"delivery_code":${Number(cod)}`, // número JSON (sem zero à esquerda)
    ]);
    const errno = Number(j?.errno ?? -1);
    const errmsg = j?.errmsg ? String(j.errmsg).slice(0, 200) : undefined;
    if (errno === 0) this.logger.log(`verifyDeliveryCode ${orderId} OK`);
    else this.logger.warn(`verifyDeliveryCode ${orderId} errno=${errno} ${errmsg ?? ''}`);
    return { ok: errno === 0, errno, errmsg };
  }

  // POST /v1/order/order/finish — RETIRADA (fulfillment_mode=1): a loja confirma que o
  // cliente retirou. Só depois de confirm/ready. Sucesso = pedido 600. (Confirm Order Pickup,
  // 28/08/2026 — a 99 exige a implementação até 12/10/2026.)
  async finalizarRetirada(ig: IntegFood99, orderId: string): Promise<boolean> {
    if (!this.soDigitos(orderId)) return false;
    const tk = await this.authToken(ig);
    if (!tk) return false;
    const j = await this.postJson('/v1/order/order/finish', tk, [`"order_id":${orderId}`]);
    if (j?.errno === 0) this.logger.log(`finish (retirada) ${orderId} OK`);
    else this.logger.warn(`finish (retirada) ${orderId} errno=${j?.errno} ${j?.errmsg ?? ''}`);
    return j?.errno === 0;
  }

  // POST /v1/shop/apply/set — LIGA o recebimento de cancelamento/reembolso do cliente
  // (é o que dispara orderCancelApply/orderRefundApply). receive_*: 0=não, 1=sim.
  async configurarApply(ig: IntegFood99, receberCancel: boolean, receberRefund: boolean): Promise<boolean> {
    const tk = await this.authToken(ig);
    if (!tk) return false;
    const j = await this.postJson('/v1/shop/apply/set', tk, [
      `"receive_cancel_apply":${receberCancel ? 1 : 0}`,
      `"receive_refund_apply":${receberRefund ? 1 : 0}`,
    ]);
    if (j?.errno !== 0) this.logger.warn(`apply/set loja=${ig.appShopId} errno=${j?.errno}`);
    return j?.errno === 0;
  }

  // ===== Pedido do cliente (cancelamento/reembolso) na central de atendimento — Onda 1, PR 3 =====

  /** O ajuste da loja para a 99 (em `integracao.config.atendimento99`), completado pelo padrão. */
  ajusteDoAtendimento(ig: IntegFood99): Ajuste99 {
    return ajusteDa99(ig.config);
  }

  /** Grava o ajuste da loja para a 99 (só o que veio muda; o resto do `config` da integração fica). */
  async salvarAjusteDoAtendimento(tenantId: string, parcial: Partial<Ajuste99>): Promise<Ajuste99 | null> {
    const ig = await this.integracaoDoTenant(tenantId);
    if (!ig) return null;
    const novo = ajusteDa99({ atendimento99: { ...ajusteDa99(ig.config), ...parcial } });
    await this.mesclarNoConfig(ig.id, { atendimento99: novo });
    return novo;
  }

  private async receberPedidoDoCliente(ig: IntegFood99, raw: string, tipo: TipoDoPedido99) {
    const p = lerPedidoDoCliente(raw, tipo);
    if (!p) return;
    const ajuste = ajusteDa99(ig.config);
    const emitir = (e: string, d: any) => this.events?.emit(e, d);
    if (tipo === 'cancelamento' && !ajuste.decidirCancelamento) {
      // O caso já existe (a 99 reenviou)? Não responde de novo.
      const ja: any = await this.db.execute(
        sql`select 1 from atendimento_chamado where tenant_id = ${ig.tenantId} and canal = '99food' and externo_id = ${p.applyId}`,
      );
      if ((ja.rows ?? ja).length) return;
      const r = await this.responderCancelamento(ig, p.pedidoExterno, p.applyId, true);
      await registrarPedidoDoCliente(this.db, emitir, ig, p, ajuste, r.ok ? 'aceito_automatico' : null);
      return;
    }
    const r = await registrarPedidoDoCliente(this.db, emitir, ig, p, ajuste);
    if (r.aberto) this.logger.log(`loja ${ig.tenantId}: pedido de ${tipo} do cliente (99 ${p.pedidoExterno}) na central`);
  }

  // POST /v1/order/apply/cancel — responde ao cancelamento PEDIDO PELO CLIENTE (aviso orderCancelApply). Doc oficial
  // (Handle Cancellation Requests, conferida em 02/11/2026): `agree` booleano (true aceita, false recusa) e `reason` da
  // lista que veio no aviso. Até 02/11 o Regem mandava `agree_type: 1|2`, campo que não existe (ERR-344).
  async responderCancelamento(
    ig: IntegFood99,
    orderId: string,
    applyId: string,
    agree: boolean,
    reason?: string,
  ): Promise<{ ok: boolean; errno: number; errmsg?: string }> {
    if (!this.soDigitos(orderId) || !this.soDigitos(applyId)) return { ok: false, errno: -1 };
    const tk = await this.authToken(ig);
    if (!tk) return { ok: false, errno: -1 };
    const campos = [`"order_id":${orderId}`, `"apply_id":${applyId}`, `"agree":${agree ? 'true' : 'false'}`];
    if (reason) campos.push(`"reason":${JSON.stringify(reason)}`);
    const j = await this.postJson('/v1/order/apply/cancel', tk, campos);
    this.logger.log(`apply/cancel ${orderId} agree=${agree} errno=${j?.errno}`);
    return { ok: j?.errno === 0, errno: Number(j?.errno ?? -1), errmsg: j?.errmsg ? String(j.errmsg) : undefined };
  }

  // POST /v1/order/apply/refund — responde ao reembolso pedido pelo cliente (aviso orderRefundApply). Doc oficial (Handle
  // Refund Requests): `agree` booleano; na RECUSA, `base_reason_id` e `base_reason` da lista que veio no aviso são
  // obrigatórios e `custom_reason` é a explicação opcional (ERR-344).
  async responderReembolso(
    ig: IntegFood99,
    orderId: string,
    applyId: string,
    agree: boolean,
    recusa?: { baseId: string; base: string; explicacao?: string | null },
  ): Promise<{ ok: boolean; errno: number; errmsg?: string }> {
    if (!this.soDigitos(orderId) || !this.soDigitos(applyId)) return { ok: false, errno: -1 };
    if (!agree && (!recusa?.baseId || !recusa?.base)) return { ok: false, errno: -1, errmsg: 'recusa sem o motivo da lista' };
    const tk = await this.authToken(ig);
    if (!tk) return { ok: false, errno: -1 };
    const campos = [`"order_id":${orderId}`, `"apply_id":${applyId}`, `"agree":${agree ? 'true' : 'false'}`];
    if (!agree && recusa) {
      campos.push(`"base_reason_id":${JSON.stringify(String(recusa.baseId))}`, `"base_reason":${JSON.stringify(recusa.base)}`);
      if (recusa.explicacao) campos.push(`"custom_reason":${JSON.stringify(String(recusa.explicacao).slice(0, 200))}`);
    }
    const j = await this.postJson('/v1/order/apply/refund', tk, campos);
    this.logger.log(`apply/refund ${orderId} agree=${agree} errno=${j?.errno}`);
    return { ok: j?.errno === 0, errno: Number(j?.errno ?? -1), errmsg: j?.errmsg ? String(j.errmsg) : undefined };
  }

  // POST cancel {auth_token, order_id, reason_id, reason}. Retorna errno p/ a blindagem.
  private async cancelarApi(
    ig: IntegFood99,
    orderId: string,
    reasonId: number,
    reason?: string,
  ): Promise<{ ok: boolean; errno: number }> {
    if (!this.soDigitos(orderId)) return { ok: false, errno: -1 };
    const tk = await this.authToken(ig);
    if (!tk) return { ok: false, errno: -1 };
    const parts = [
      `"auth_token":${JSON.stringify(tk)}`,
      `"order_id":${orderId}`,
      `"reason_id":${reasonId}`,
    ];
    const texto = String(reason ?? '').trim().slice(0, 200) || (reasonId === 1080 ? MOTIVO_SEM_TEXTO : '');
    if (texto) parts.push(`"reason":${JSON.stringify(texto)}`);
    const res = await fetchExterno(`${BASE}/v1/order/order/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: `{${parts.join(',')}}`,
    }).catch(() => null);
    const j: any = res ? await res.json().catch(() => ({ errno: -1 })) : { errno: -1 };
    const ok = j?.errno === 0;
    if (ok) this.logger.log(`cancel ${orderId} OK`);
    else this.logger.warn(`cancel ${orderId} errno=${j?.errno}`);
    return { ok, errno: Number(j?.errno ?? -1) };
  }

  // ===== Blindagem do cancel (não repetir o erro do iFood) =====
  // O cancel outbound NÃO é fire-and-forget: se a chamada falhar (rede/token/
  // errno), o pedido entra em config.pendingCancels e o poller reenvia com backoff
  // até o 99food aceitar (errno 0). Evita "cancelado local, não cancelado no 99food".
  async cancelarComBlindagem(
    tenantId: string,
    orderId: string,
    reason?: string,
    reasonId: number = CANCEL_REASON_PADRAO,
  ): Promise<boolean> {
    const ig = await this.integracaoDoTenant(tenantId);
    if (!ig) return false;
    const r = await this.cancelarApi(ig, orderId, reasonId, reason);
    if (r.ok) await this.limparCancelPendente(ig, orderId);
    else await this.marcarCancelPendente(ig, orderId, reasonId, reason);
    // Devolve se a 99 aceitou AGORA (false = ficou pendente para o reenvio) — só para o registro
    // do envio na linha do tempo do pedido; o envio e a blindagem são os mesmos.
    return r.ok;
  }

  // Liga na loja o recebimento de cancelamento/reembolso do cliente (apply/set) —
  // é o que faz o 99food enviar orderCancelApply/orderRefundApply.
  async ativarApply(tenantId: string, cancel = true, refund = true): Promise<{ ok: boolean }> {
    const ig = await this.integracaoDoTenant(tenantId);
    if (!ig) throw new BadRequestException('99Food não configurado para esta loja.');
    return { ok: await this.configurarApply(ig, cancel, refund) };
  }

  // Confirma a entrega self-delivery pelo código do cliente (verifyDeliveryCode → 600).
  async verificarEntregaPorTenant(tenantId: string, orderId: string, codigo: string): Promise<{ ok: boolean; errno: number; errmsg?: string }> {
    const ig = await this.integracaoDoTenant(tenantId);
    if (!ig) throw new BadRequestException('99Food não configurado para esta loja.');
    return this.verificarCodigoEntrega(ig, orderId, codigo);
  }

  private async marcarCancelPendente(
    ig: IntegFood99,
    orderId: string,
    reasonId: number,
    reason?: string,
  ): Promise<void> {
    // Só a entrada DESTE pedido (ERR-474): mesclar o `pendingCancels` inteiro da cópia em memória apagava o pendente de
    // outro pedido cancelado ao mesmo tempo.
    const pend = await marcarCancelPendenteNoBanco(this.db, ig.id, orderId, { reasonId, reason });
    ig.config = { ...(ig.config ?? {}), pendingCancels: pend };
    this.logger.warn(`cancel ${orderId} pendente (reconciliação vai reenviar)`);
  }

  private async limparCancelPendente(ig: IntegFood99, orderId: string): Promise<void> {
    if (!ig.config?.pendingCancels?.[orderId]) return;
    const pend = await tirarCancelPendente(this.db, ig.id, orderId);
    if (pend) ig.config = { ...(ig.config ?? {}), pendingCancels: pend };
  }

  // ===== O entregador na 99 (mig 294) =====

  /**
   * ENTREGA DA LOJA: avisa a 99 que o pedido saiu para entrega, com o entregador e a previsão
   * (`POST /v1/order/selfdelivery/dispatch`). É o que faz o cliente ver no app da 99 quem está
   * levando o pedido. `order_id` vai LITERAL (64 bits); os textos, por JSON.stringify.
   */
  async despacharEntrega(
    ig: IntegFood99,
    orderId: string,
    entregador: Entregador99,
    limites: { coleta: Date; entrega: Date },
  ): Promise<{ ok: boolean; errno: number; errmsg?: string }> {
    if (!this.soDigitos(orderId)) return { ok: false, errno: -1, errmsg: 'pedido sem id numérico da 99' };
    const tk = await this.authToken(ig);
    if (!tk) return { ok: false, errno: -1, errmsg: 'sem autorização da loja na 99' };
    const j = await this.postJson('/v1/order/selfdelivery/dispatch', tk, [
      `"order_id":${orderId}`,
      `"courier_info":${JSON.stringify(entregador)}`,
      `"limit_time":${JSON.stringify({ pickup_time: unix(limites.coleta), delivery_time: unix(limites.entrega) })}`,
    ]);
    const errno = Number(j?.errno ?? -1);
    const errmsg = j?.errmsg ? String(j.errmsg).slice(0, 200) : undefined;
    if (errno === 0) this.logger.log(`selfdelivery/dispatch ${orderId} OK`);
    else this.logger.warn(`selfdelivery/dispatch ${orderId} errno=${errno} ${errmsg ?? ''}`);
    return { ok: errno === 0, errno, errmsg };
  }

  /** ENTREGA DA LOJA: a posição do entregador para o cliente acompanhar (`updateCourierTrack`). */
  async rastrearEntregador(
    ig: IntegFood99,
    orderId: string,
    lat: number,
    lng: number,
    limites: { coleta: Date; entrega: Date },
  ): Promise<boolean> {
    if (!this.soDigitos(orderId)) return false;
    if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return false;
    const tk = await this.authToken(ig);
    if (!tk) return false;
    const j = await this.postJson('/v1/order/selfdelivery/updateCourierTrack', tk, [
      `"order_id":${orderId}`,
      `"limit_time":${JSON.stringify({ pickup_time: unix(limites.coleta), delivery_time: unix(limites.entrega) })}`,
      `"coordinate":${JSON.stringify({ longitude: lng, latitude: lat, timestamp: unix(new Date()) })}`,
    ]);
    return Number(j?.errno) === 0;
  }

  /**
   * Verificador (chamado pelo poller, SÓ na nuvem): todo pedido da 99 de ENTREGA DA LOJA que saiu
   * para entrega e ainda não foi avisado à 99 é avisado agora. Serve do mesmo jeito para o despacho
   * feito na nuvem e no servidor da loja (lá a integração não existe: o pedido sobe pelo sync e é
   * daqui que o aviso sai). Idempotente pela linha de `pedido_logistica`; até 5 tentativas.
   */
  async reconciliarDespachos(ig: IntegFood99): Promise<number> {
    if (ehServidorLocal()) return 0;
    const r: any = await this.db.execute(sql`
      select p.id, p.tenant_id, p.unidade_id, p.external_id, p.entregador_id, p.entregador_nome,
             p.despachado_em, p.raw->>'expected_arrived_eta' as eta_99,
             c.nome as colaborador_nome, c.telefone as colaborador_telefone,
             coalesce(ep.compartilha_contato, false) as compartilha
        from pedido_externo p
        left join pedido_logistica l on l.pedido_id = p.id
        left join colaborador c on c.id = p.entregador_id and c.tenant_id = p.tenant_id
        left join entregador_preferencia ep on ep.colaborador_id = p.entregador_id
       where p.tenant_id = ${ig.tenantId} and p.canal = ${CANAL} and p.status = 'despachado'
         and p.despachado_em > now() - interval '3 hours'
         and p.tipo <> 'retirada'
         and coalesce(p.raw->>'delivery_type', '') <> '1'
         and coalesce(p.raw->>'fulfillment_mode', '') <> '1'
         ${ig.unidadeId ? sql`and (p.unidade_id = ${ig.unidadeId} or p.unidade_id is null)` : sql``}
         and (l.id is null or (l.despacho_enviado_em is null and l.despacho_tentativas < 5))
       order by p.despachado_em
       limit 50`);
    const pedidos = (r.rows ?? r) as any[];
    if (!pedidos.length) return 0;
    const lojaR: any = await this.db.execute(sql`
      select contato_loja, whatsapp from cardapio_config
       where tenant_id = ${ig.tenantId}
         ${ig.unidadeId ? sql`and (unidade_id = ${ig.unidadeId} or unidade_id is null)` : sql``}
       order by (unidade_id is null) asc limit 1`);
    const loja = (lojaR.rows ?? lojaR)[0];
    const telefoneLoja = loja?.contato_loja || loja?.whatsapp || null;

    let avisados = 0;
    for (const p of pedidos) {
      const quem = dadosDoEntregador({
        nome: p.entregador_nome || p.colaborador_nome,
        telefoneEntregador: p.colaborador_telefone,
        compartilhaContato: p.compartilha === true,
        telefoneLoja,
      });
      const limites = limitesDaEntrega(new Date(p.despachado_em), p.eta_99);
      const res = quem
        ? await this.despacharEntrega(ig, String(p.external_id ?? ''), quem.dados, limites)
        : { ok: false, errno: -1, errmsg: 'sem telefone para a 99: cadastre o telefone de contato da loja' };
      await this.db.execute(sql`
        insert into pedido_logistica (tenant_id, pedido_id, canal, modo, entregador_nome,
                                      despacho_enviado_em, despacho_erro, despacho_tentativas,
                                      limite_coleta, limite_entrega)
        values (${p.tenant_id}, ${p.id}, ${CANAL}, 'propria_canal', ${quem?.dados.courier_name ?? null},
                ${res.ok ? new Date().toISOString() : null}::timestamptz,
                ${res.ok ? null : `errno ${res.errno}${res.errmsg ? `: ${res.errmsg}` : ''}`},
                ${quem ? 1 : 5}, ${limites.coleta.toISOString()}::timestamptz, ${limites.entrega.toISOString()}::timestamptz)
        on conflict (pedido_id) do update set
          entregador_nome = excluded.entregador_nome,
          despacho_enviado_em = excluded.despacho_enviado_em,
          despacho_erro = excluded.despacho_erro,
          -- sem telefone não adianta insistir: esgota as tentativas de uma vez
          despacho_tentativas = case when ${quem ? 1 : 5} = 5 then 5
                                     else pedido_logistica.despacho_tentativas + 1 end,
          limite_coleta = excluded.limite_coleta,
          limite_entrega = excluded.limite_entrega`);
      if (res.ok) avisados++;
    }
    return avisados;
  }

  /**
   * A VEZ da conferência da saída, por integração e pedido (INT-R4-14, rodada 4; V151): quem foi perguntado à 99 e quando
   * mora no `config.saidaPerguntadoEm` da integração ({ id do pedido: ms }), não na memória do processo — duas instâncias da
   * nuvem perguntavam os MESMOS 15 pedidos na mesma volta (30 consultas para 15). A seleção roda com a linha da integração
   * travada (`for update`): a 2ª instância espera a 1ª gravar a vez dos 15 dela e escolhe os 15 seguintes (o pulo de 1 min e
   * a ordem "nunca perguntado, depois o perguntado há mais tempo" seguem no `where`/`order by`, antes do `limit` — V84). A
   * trava é só da loja e só durante a seleção (as perguntas à 99 saem depois do `commit`). A marca vale 1 min (o vencimento
   * da vez); a de mais de 6 h sai (a janela é de 4 h). Só a chave dela, mesclada no banco (V82). Integração que não existe
   * mais: ninguém a perguntar.
   */
  private async reservarVezDaSaida(ig: IntegFood99, agora: number): Promise<any[]> {
    return this.db.transaction(async (tx) => {
      const r0: any = await tx.execute(sql`select config -> 'saidaPerguntadoEm' as mapa from integracao where id = ${ig.id} for update`);
      const linha = (r0.rows ?? r0)[0];
      if (!linha) return [];
      const antes = linha.mapa && typeof linha.mapa === 'object' ? (linha.mapa as Record<string, unknown>) : {};
      const mapa: Record<string, number> = {};
      for (const [k, v] of Object.entries(antes))
        if (/^[0-9a-f-]{36}$/i.test(k) && Number.isFinite(Number(v)) && agora - Number(v) <= 6 * 3_600_000) mapa[k] = Number(v);
      const ids = Object.keys(mapa);
      const quando = ids.map((k) => mapa[k]);
      const r: any = await tx.execute(sql`
        select p.id, p.external_id
          from pedido_externo p
          left join unnest(${`{${ids.join(',')}}`}::uuid[], ${`{${quando.join(',')}}`}::bigint[]) as v(id, em) on v.id = p.id
         where p.tenant_id = ${ig.tenantId} and p.canal = ${CANAL} and p.status in ('confirmado', 'pronto')
           and p.criado_em > now() - interval '4 hours'
           and p.tipo <> 'retirada'
           and coalesce(p.raw->>'delivery_type', '') = '2'
           and coalesce(p.raw->>'fulfillment_mode', '') <> '1'
           and p.external_id ~ '^[0-9]+$'
           and (v.em is null or v.em <= ${agora - PERGUNTAR_99_MS})
           ${ig.unidadeId ? sql`and (p.unidade_id = ${ig.unidadeId} or p.unidade_id is null)` : sql``}
         order by v.em asc nulls first, p.criado_em, p.id
         limit ${POR_VOLTA_99}`);
      const vez = (r.rows ?? r) as any[];
      for (const p of vez) mapa[p.id] = agora;
      // Grava quando há vez a marcar ou marca velha a tirar (sem nada a mudar, nenhuma escrita a cada 30 s).
      if (vez.length || ids.length !== Object.keys(antes).length) await mesclarNoConfigDaIntegracao(tx, ig.id, { saidaPerguntadoEm: mapa });
      return vez;
    });
  }

  /**
   * Verificador (chamado pelo poller, SÓ na nuvem): a ENTREGA DA LOJA despachada pelo APP/PORTAL da 99. A 99 não avisa
   * por webhook — a doc "Order Webhooks" (lida em 09/11/2026) só tem orderNew, orderConfirm, orderReady, orderCancel,
   * orderPartialCancel, orderFinish e os pedidos do cliente —, então o pedido ficava "em produção" no Regem e o aviso
   * "saiu" do chat não nascia (09/11, pedido 436004). Pergunta à 99 (`order/detail`) o estado dos pedidos de entrega da
   * loja ainda abertos aqui (confirmado ou pronto, até 4 h); 400/500 = saiu:
   *  1. anota em `pedido_logistica` que a 99 JÁ SABE da saída — o `reconciliarDespachos` não manda o telefone da loja
   *     por cima do entregador que a equipe pôs no app da 99;
   *  2. anda pelo MESMO reflexo dos avisos do canal (`refletirStatusExterno` → despachado — não regride, V43).
   * Cada pedido no máximo 1×/min (`PERGUNTAR_99_MS`), até `POR_VOLTA_99` por volta; quem foi perguntado há mais tempo
   * vai primeiro — o que a 99 ainda não despachou volta para o fim da fila e não toma a vez dos outros (V84).
   * A ordem e o pulo ficam NO `where`/`order by`, antes do `limit` (INT-R2-09, rodada 3 de Integrações): antes a leitura
   * pegava os 500 mais antigos e só eles entravam na fila — com 501 abertos e os 500 mais antigos sem sair, o 501º nunca
   * era perguntado (36 voltas, 540 perguntas, 500 pedidos distintos). Agora o banco recebe quando cada pedido desta loja
   * foi perguntado, tira quem foi há menos de 1 min, põe o nunca perguntado na frente, depois o perguntado há mais tempo,
   * com o desempate estável por criação e id; o código da 99 que não é número também sai no `where` (não ocupa a vez).
   * Devolve quantos pedidos andaram para "em rota" (`saidas`), quantos foram perguntados e quantos a 99 respondeu com o
   * detalhe (INT-R4-10, rodada 4): antes só a contagem das saídas — a volta em que NENHUM detalhe respondeu (195 tempos
   * esgotados em 13 voltas) era igual à volta sem nada a perguntar, e o poller nunca dava o erro dos 5 min nem a volta.
   */
  async verificarSaidaPeloAppDa99(ig: IntegFood99, agora = Date.now()): Promise<ConferenciaDaSaida99> {
    if (ehServidorLocal()) return { saidas: 0, perguntados: 0, comResposta: 0 };
    // A vez desta volta, reservada no banco por integração e pedido (INT-R4-14): outra instância na mesma volta pega outros.
    const vez = await this.reservarVezDaSaida(ig, agora);
    let saidas = 0;
    let comResposta = 0;
    for (const p of vez) {
      const ext = String(p.external_id);
      const d = await this.pedido(ig, ext);
      if (d) comResposta++;
      if (!d || !saiuParaEntregaNa99(d.status)) continue;
      const lim = limitesDaEntrega(new Date(agora), d.expected_arrived_eta, new Date(agora));
      await this.db.execute(sql`
        insert into pedido_logistica (tenant_id, pedido_id, canal, modo, despacho_enviado_em, despacho_tentativas,
                                      limite_coleta, limite_entrega)
        values (${ig.tenantId}, ${p.id}, ${CANAL}, 'propria_canal', now(), 0,
                ${lim.coleta.toISOString()}::timestamptz, ${lim.entrega.toISOString()}::timestamptz)
        on conflict (pedido_id) do update set
          despacho_enviado_em = coalesce(pedido_logistica.despacho_enviado_em, excluded.despacho_enviado_em),
          despacho_erro = null,
          limite_coleta = coalesce(pedido_logistica.limite_coleta, excluded.limite_coleta),
          limite_entrega = coalesce(pedido_logistica.limite_entrega, excluded.limite_entrega)`);
      const feito = await this.delivery.refletirStatusExterno(ig.tenantId, CANAL, ext, 'despachado');
      if (feito === 'aplicado') {
        saidas++;
        this.logger.log(`pedido ${ext.slice(-6)} saiu pelo app da 99 (status ${d.status}) → em rota no Regem`);
      }
    }
    return { saidas, perguntados: vez.length, comResposta };
  }

  // Última posição mandada à 99 por pedido: o app manda a cada ~10 s, a 99 recebe a cada 30 s.
  private readonly ultimaPosicao = new Map<string, number>();

  /**
   * ENTREGA DA LOJA: a posição que o app do entregador acabou de mandar (nuvem) vai para a 99 em
   * todo pedido dele em rota que já foi avisado como "saiu para entrega". Nunca rejeita (é chamado
   * em segundo plano a cada posição — V3).
   */
  async rastrearPedidosDoEntregador(tenantId: string, colaboradorId: string, lat: number, lng: number) {
    try {
      if (ehServidorLocal()) return;
      const r: any = await this.db.execute(sql`
        select p.id, p.external_id, l.limite_coleta, l.limite_entrega
          from pedido_externo p
          join pedido_logistica l on l.pedido_id = p.id
         where p.tenant_id = ${tenantId} and p.entregador_id = ${colaboradorId}
           and p.canal = ${CANAL} and p.status = 'despachado' and l.despacho_enviado_em is not null`);
      const pedidos = (r.rows ?? r) as any[];
      if (!pedidos.length) return;
      const agora = Date.now();
      const devidos = pedidos.filter((p) => agora - (this.ultimaPosicao.get(p.id) ?? 0) >= 30_000);
      if (!devidos.length) return;
      const ig = await this.integracaoDoTenant(tenantId);
      if (!ig) return;
      for (const p of devidos) {
        this.ultimaPosicao.set(p.id, agora);
        await this.rastrearEntregador(ig, String(p.external_id ?? ''), lat, lng, {
          coleta: new Date(p.limite_coleta),
          entrega: new Date(p.limite_entrega),
        });
      }
      if (this.ultimaPosicao.size > 5000) {
        for (const [k, v] of this.ultimaPosicao) if (agora - v > 3 * 3_600_000) this.ultimaPosicao.delete(k);
      }
    } catch (e: any) {
      this.logger.warn(`rastreio 99 do entregador ${colaboradorId}: ${e?.message ?? e}`);
    }
  }

  /**
   * LOGÍSTICA DA 99: o webhook `deliveryStatus` (entregador designado, chegou na loja, saiu, …).
   * Grava em `pedido_logistica` (desce para o servidor da loja: painel e KDS mostram). Evento mais
   * velho que o já gravado é ignorado (webhooks chegam fora de ordem). Quando o entregador SAI com o
   * pedido (140) e o detalhe da 99 confirma a saída (400/500), o pedido anda para "em rota" no Regem.
   * `false` = a 99 reenvia o aviso (ERR-061): o pedido ainda não chegou ao Regem, o detalhe da 99 não
   * veio agora, ou ela ainda não confirma a saída do 140.
   */
  async registrarLogistica(ig: IntegFood99, orderId: string, raw: string): Promise<boolean> {
    const ev = lerDeliveryStatus(raw);
    if (!ev) {
      this.logger.warn(`deliveryStatus ${orderId}: corpo sem delivery_status — ignorado`);
      return true;
    }
    const pr: any = await this.db.execute(sql`
      select id from pedido_externo
       where tenant_id = ${ig.tenantId} and canal = ${CANAL} and external_id = ${orderId} limit 1`);
    const ped = (pr.rows ?? pr)[0];
    if (!ped) return false;
    // Fora de ordem (INT-R1-10): o evento MAIS VELHO que o gravado não muda nada — nem a logística, nem o pedido. Antes a
    // gravação protegia a logística, mas o "saiu com o pedido" (140) atrasado despachava o pedido mesmo depois da entrega
    // cancelada (170). E o evento SEM horário passava por cima e apagava o carimbo que protege a ordem; agora ele só vale
    // enquanto nenhum evento com horário chegou, e o horário gravado nunca some (o último confiável fica).
    const r: any = await this.db.execute(sql`
      insert into pedido_logistica (tenant_id, pedido_id, canal, modo, status, entregador_nome,
                                    entregador_telefone, chegada_loja_prevista, evento_em)
      values (${ig.tenantId}, ${ped.id}, ${CANAL}, 'logistica_canal', ${ev.status}, ${ev.entregadorNome},
              ${ev.entregadorTelefone}, ${ev.chegadaLojaPrevista?.toISOString() ?? null}::timestamptz,
              ${ev.eventoEm?.toISOString() ?? null}::timestamptz)
      on conflict (pedido_id) do update set
        modo = 'logistica_canal',
        status = excluded.status,
        entregador_nome = coalesce(excluded.entregador_nome, pedido_logistica.entregador_nome),
        entregador_telefone = coalesce(excluded.entregador_telefone, pedido_logistica.entregador_telefone),
        chegada_loja_prevista = coalesce(excluded.chegada_loja_prevista, pedido_logistica.chegada_loja_prevista),
        evento_em = coalesce(excluded.evento_em, pedido_logistica.evento_em)
      where pedido_logistica.evento_em is null
         or (excluded.evento_em is not null
             and (excluded.evento_em > pedido_logistica.evento_em
                  or (excluded.evento_em = pedido_logistica.evento_em
                      and excluded.status is not distinct from pedido_logistica.status)))
      returning status`);
    const gravou = !!(r.rows ?? r)[0];
    if (!gravou) {
      // O EMPATE (INT-R1-10, rodada 3): o mesmo horário (até o segundo) com outra situação — 170 e 140 juntos. Antes o
      // último a chegar vencia (170→140 terminava em 140 e despachava; 140→170 terminava em 170). Agora o detalhe vigente
      // da 99 decide, igual nas duas ordens; sem ele agora, nada muda e a 99 reenvia.
      const lr: any = await this.db.execute(sql`
        select status, evento_em from pedido_logistica where pedido_id = ${ped.id}`);
      const atual = (lr.rows ?? lr)[0];
      const empate =
        !!ev.eventoEm && atual?.evento_em != null && atual.status != null &&
        new Date(atual.evento_em).getTime() === ev.eventoEm.getTime() && Number(atual.status) !== ev.status;
      if (!empate) {
        this.logger.log(`deliveryStatus ${orderId}: ${ev.status} chegou depois de um evento mais novo — ignorado`);
        return true;
      }
      const d = await this.pedido(ig, orderId);
      if (!d) {
        this.logger.warn(`deliveryStatus ${orderId}: ${atual.status} e ${ev.status} no mesmo horário, sem o detalhe da 99 agora — pedindo reenvio`);
        return false;
      }
      const saiu = saiuParaEntregaNa99((d?.order_info ?? d)?.status);
      const vence = vencedorNoEmpate99(Number(atual.status), ev.status, saiu);
      this.logger.log(`deliveryStatus ${orderId}: ${atual.status} e ${ev.status} no mesmo horário — o detalhe da 99 diz ${saiu ? 'saiu' : 'não saiu'}: vale ${vence}`);
      if (vence === ev.status) {
        // Condicional ao que foi lido: mudou no meio → a 99 reenvia e o empate se decide de novo.
        const u: any = await this.db.execute(sql`
          update pedido_logistica set
            modo = 'logistica_canal',
            status = ${ev.status},
            entregador_nome = coalesce(${ev.entregadorNome}, entregador_nome),
            entregador_telefone = coalesce(${ev.entregadorTelefone}, entregador_telefone),
            chegada_loja_prevista = coalesce(${ev.chegadaLojaPrevista?.toISOString() ?? null}::timestamptz, chegada_loja_prevista)
           where pedido_id = ${ped.id} and status = ${Number(atual.status)}
             and evento_em = ${ev.eventoEm!.toISOString()}::timestamptz
          returning status`);
        if (!(u.rows ?? u)[0]) return false;
      }
      // O despacho ADIADO pelo servidor da loja (INT-R4-02): guardado por pedido (a rotina aplica depois do aceite na loja) e
      // sem errno 0 — a 99 reenvia, e o mesmo aviso repetido passa de novo.
      if (vence === 140 && saiu) {
        if ((await this.delivery.refletirStatusExterno(ig.tenantId, CANAL, orderId, 'despachado')) === 'adiado') {
          await this.guardarDespachoAdiado(ig, orderId);
          this.logger.warn(`deliveryStatus ${orderId}: 140 com o pedido ainda por aceitar no servidor da loja — guardado; pedindo reenvio`);
          return false;
        }
        await this.arrumarDespachoAdiado(ig, orderId);
      }
      return true;
    }
    this.logger.log(`deliveryStatus ${orderId}: ${ev.status} (${STATUS_ENTREGA_99[ev.status] ?? '?'})`);
    // O efeito no pedido só com o evento ACEITO pela gravação condicional (V20, V43) — e, no 140, só com o detalhe da 99
    // dizendo que saiu (400/500; INT-R1-10, rodada 3): o 170 do mesmo segundo pode chegar DEPOIS, e o despacho não se
    // desfaz. Sem o detalhe agora ou ainda sem a saída lá: a logística fica gravada e a 99 reenvia o aviso; o pedido que a
    // 99 já encerrou (600/9xx) recebe o fim pelo aviso próprio.
    if (ev.status === 140) {
      const d = await this.pedido(ig, orderId);
      if (!d) {
        this.logger.warn(`deliveryStatus ${orderId}: 140 sem o detalhe da 99 agora — pedindo reenvio`);
        return false;
      }
      if (saiuParaEntregaNa99((d?.order_info ?? d)?.status)) {
        // O SERVIDOR DA LOJA AINDA VAI ACEITAR o pedido (INT-R4-02, V53): o reflexo devolve 'adiado' e o despacho NÃO entrou.
        // Antes a resposta era errno 0 — a 99 dava o aviso por entregue, o 140 ficava só na logística e, depois do aceite na
        // loja, o pedido ficava "confirmado". Agora a 99 reenvia (a logística já está gravada: o mesmo aviso repetido passa
        // pela gravação condicional e o reflexo é tentado de novo — uma vez só, porque só anda para a frente).
        // E o despacho fica GUARDADO por pedido (2ª parte): se o aceite na loja demorar mais que os reenvios da 99, a rotina
        // da nuvem (`retomarDespachosAdiados`) o aplica quando o pedido deixar de ser 'novo'.
        if ((await this.delivery.refletirStatusExterno(ig.tenantId, CANAL, orderId, 'despachado')) === 'adiado') {
          await this.guardarDespachoAdiado(ig, orderId);
          this.logger.warn(`deliveryStatus ${orderId}: 140 com o pedido ainda por aceitar no servidor da loja — guardado; pedindo reenvio`);
          return false;
        }
        await this.arrumarDespachoAdiado(ig, orderId);
      } else if (!situacaoFinal99(d)) {
        this.logger.warn(`deliveryStatus ${orderId}: 140, mas o detalhe da 99 ainda diz ${(d?.order_info ?? d)?.status} — pedindo reenvio`);
        return false;
      }
    }
    return true;
  }

  /**
   * Guarda o despacho ADIADO do pedido (INT-R4-02, 2ª parte) em `config.despachosAdiados99[<pedido>]` = { desdeMs, avisos }:
   * só a entrada dele (V82); o reaviso soma `avisos` e mantém o `desdeMs`; a entrada vencida (mais de 12 h esperando) sai na
   * mesma gravação; o TETO (`TETO_DE_DESPACHOS_ADIADOS_99` válidas) é conferido na MESMA instrução (V98) — o pedido novo não
   * entra no teto (a 99 ainda reenvia o aviso; erro no log), o que já está guardado sempre soma. Nunca lança por teto.
   */
  private async guardarDespachoAdiado(ig: IntegFood99, orderId: string, agora = Date.now()): Promise<boolean> {
    const corte = agora - VALIDADE_DO_DESPACHO_ADIADO_99_MS;
    const id = String(orderId);
    const r: any = await this.db.execute(sql`
      update integracao
         set config = jsonb_set(
               coalesce(config, '{}'::jsonb), '{despachosAdiados99}',
               coalesce((select jsonb_object_agg(e.k, e.v)
                           from jsonb_each(case when jsonb_typeof(config -> 'despachosAdiados99') = 'object'
                                                then config -> 'despachosAdiados99' else '{}'::jsonb end) as e(k, v)
                          where jsonb_typeof(e.v -> 'desdeMs') = 'number' and (e.v ->> 'desdeMs')::numeric > ${corte}::numeric), '{}'::jsonb)
               -- O reaviso conserva o resto da entrada (a última pergunta à 99, perguntadoMs — INT-R1-75): o 140 reenviado
               -- não devolve à frente da fila o pedido que a rotina acabou de perguntar.
               || jsonb_build_object(${id}::text,
                    case when jsonb_typeof(config -> 'despachosAdiados99' -> ${id}::text) = 'object'
                         then config -> 'despachosAdiados99' -> ${id}::text else '{}'::jsonb end
                    || jsonb_build_object(
                    'desdeMs', coalesce(case when jsonb_typeof(config -> 'despachosAdiados99' -> ${id}::text -> 'desdeMs') = 'number'
                                             then config -> 'despachosAdiados99' -> ${id}::text -> 'desdeMs' end,
                                        to_jsonb(${agora}::bigint)),
                    'avisos', coalesce((config -> 'despachosAdiados99' -> ${id}::text ->> 'avisos')::int, 0) + 1)))
       where id = ${ig.id}::uuid
         and (jsonb_typeof(config -> 'despachosAdiados99' -> ${id}::text) = 'object'
              or (select count(*)
                    from jsonb_each(case when jsonb_typeof(config -> 'despachosAdiados99') = 'object'
                                         then config -> 'despachosAdiados99' else '{}'::jsonb end) as e(k, v)
                   where jsonb_typeof(e.v -> 'desdeMs') = 'number' and (e.v ->> 'desdeMs')::numeric > ${corte}::numeric)
                 < ${TETO_DE_DESPACHOS_ADIADOS_99})
      returning id`);
    if ((r.rows ?? r).length) return true;
    this.logger.error(
      `deliveryStatus ${id}: o despacho adiado NÃO foi guardado (teto de ${TETO_DE_DESPACHOS_ADIADOS_99} da loja ${ig.appShopId}) — fica só o reenvio da 99`,
    );
    return false;
  }

  /**
   * Depois do despacho APLICADO pelo próprio aviso: tira o que tinha ficado guardado, como arrumação — a falha não derruba o
   * aviso (o efeito já está feito; a rotina tira a entrada quando vê o pedido despachado). Nunca lança.
   */
  private async arrumarDespachoAdiado(ig: IntegFood99, orderId: string): Promise<void> {
    await this.tirarDespachoAdiado(ig.id, orderId).catch((e: any) =>
      this.logger.warn(`deliveryStatus ${orderId}: o despacho adiado guardado não saiu agora (${e?.message ?? e}) — a rotina tira`),
    );
  }

  /** Tira o despacho adiado do pedido (aplicado, ou sem mais o que aplicar). Sem a entrada, nada é gravado. */
  private async tirarDespachoAdiado(integracaoId: string, orderId: string): Promise<void> {
    await this.db.execute(sql`
      update integracao set config = config #- array['despachosAdiados99', ${String(orderId)}::text]
       where id = ${integracaoId}::uuid and jsonb_typeof(config -> 'despachosAdiados99' -> ${String(orderId)}::text) = 'object'`);
  }

  /**
   * A ROTINA DO DESPACHO ADIADO (INT-R4-02, 2ª parte; chamada pelo poller, SÓ na nuvem): para cada pedido guardado,
   *  · ainda 'novo' (o servidor da loja não aceitou): espera — sem pergunta à 99; passou da validade, sai com erro no log;
   *  · já cancelado, concluído, entregue ou despachado, ou que sumiu: sai (nada a aplicar);
   *  · a logística já não diz 140 (a entrega da 99 foi cancelada, 170, ou outro evento mais novo): sai sem despachar;
   *  · aceito (confirmado/pronto): o detalhe da 99 confere a saída (400/500 — o despacho não se desfaz, INT-R1-10) e o
   *    despacho vai pelo MESMO reflexo dos avisos (`refletirStatusExterno`, só para a frente). A entrada só sai com o efeito
   *    aplicado (ou já feito) — V147; sem o detalhe agora, falha, ou ainda 'adiado': fica para a próxima volta.
   * A leitura é uma consulta só (o mapa da loja com o pedido e a logística, por igualdade — V85); até
   * `DESPACHOS_ADIADOS_POR_VOLTA` perguntas à 99 por volta. Devolve quantos pedidos andaram para "em rota".
   * A VEZ (INT-R1-75, V84): a ordem é pela última pergunta à 99 (`perguntadoMs`; nunca perguntado primeiro) e só depois pela
   * espera — antes era só `desdeMs`, e dez pedidos que a 99 ainda mostrava "não saiu" (200) ou sem detalhe ocupavam as dez
   * perguntas de TODA volta: o 11º, que já tinha saído, nunca era perguntado e ficava em produção no Regem. Cada pergunta
   * (respondida, sem resposta ou com falha) grava a marca no fim da volta, numa gravação só.
   */
  async retomarDespachosAdiados(ig: IntegFood99, agora = Date.now()): Promise<number> {
    if (ehServidorLocal()) return 0;
    const r: any = await this.db.execute(sql`
      select e.k as ext, (e.v ->> 'desdeMs')::numeric as desde, pe.status, pl.status as logistica,
             case when jsonb_typeof(e.v -> 'perguntadoMs') = 'number' then (e.v ->> 'perguntadoMs')::numeric end as perguntado
        from integracao i
        cross join lateral jsonb_each(case when jsonb_typeof(i.config -> 'despachosAdiados99') = 'object'
                                           then i.config -> 'despachosAdiados99' else '{}'::jsonb end) as e(k, v)
        left join pedido_externo pe on pe.tenant_id = i.tenant_id and pe.canal = ${CANAL} and pe.external_id = e.k
        left join pedido_logistica pl on pl.pedido_id = pe.id
       where i.id = ${ig.id}::uuid
       order by perguntado nulls first, desde nulls first, e.k`);
    const corte = agora - VALIDADE_DO_DESPACHO_ADIADO_99_MS;
    let perguntas = 0;
    let feitos = 0;
    const perguntados: string[] = [];
    try {
      feitos = await this.retomarAsEntradas(ig, (r.rows ?? r) as any[], corte, (ext) => {
        if (perguntas >= DESPACHOS_ADIADOS_POR_VOLTA) return false;
        perguntas++;
        perguntados.push(ext);
        return true;
      });
    } finally {
      if (perguntados.length) await this.marcarPerguntaDoDespachoAdiado(ig.id, perguntados, agora);
    }
    return feitos;
  }

  /**
   * Grava a última pergunta à 99 (`perguntadoMs`) nas entradas perguntadas nesta volta (INT-R1-75) — uma gravação só, sobre a
   * configuração de AGORA (V82: a entrada que saiu no meio não volta, a que entrou fica). A falha não derruba a volta: só a
   * vez se perde (a próxima volta pergunta os mesmos), nada do despacho. Nunca lança.
   */
  private async marcarPerguntaDoDespachoAdiado(integracaoId: string, ids: string[], agora: number): Promise<void> {
    await this.db
      .execute(
        sql`
      update integracao
         set config = jsonb_set(config, '{despachosAdiados99}',
               coalesce((select jsonb_object_agg(e.k, case when jsonb_typeof(e.v) = 'object'
                                                            and e.k in (select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))
                                                           then e.v || jsonb_build_object('perguntadoMs', ${agora}::bigint)
                                                           else e.v end)
                           from jsonb_each(config -> 'despachosAdiados99') as e(k, v)), '{}'::jsonb))
       where id = ${integracaoId}::uuid and jsonb_typeof(config -> 'despachosAdiados99') = 'object'`,
      )
      .catch((e: any) =>
        this.logger.warn(`despachos adiados: a vez das ${ids.length} pergunta(s) à 99 não foi gravada (${e?.message ?? e}) — a próxima volta repete`),
      );
  }

  /** O laço da rotina do despacho adiado: `podePerguntar(ext)` reserva a vez de uma pergunta à 99 (o teto da volta). */
  private async retomarAsEntradas(ig: IntegFood99, linhas: any[], corte: number, podePerguntar: (ext: string) => boolean): Promise<number> {
    let feitos = 0;
    for (const l of linhas) {
      const ext = String(l.ext);
      try {
        const vencida = !(Number(l.desde) > corte);
        if (!l.status) {
          await this.tirarDespachoAdiado(ig.id, ext);
          continue;
        }
        if (l.status === 'novo') {
          if (vencida) {
            await this.tirarDespachoAdiado(ig.id, ext);
            this.logger.error(`pedido ${ext.slice(-6)} da 99: o servidor da loja não o aceitou em 12 h — o despacho adiado saiu sem efeito; conferir no painel`);
          }
          continue;
        }
        if (['cancelado', 'concluido', 'entregue', 'despachado'].includes(String(l.status))) {
          await this.tirarDespachoAdiado(ig.id, ext);
          continue;
        }
        if (Number(l.logistica) !== 140) {
          await this.tirarDespachoAdiado(ig.id, ext);
          this.logger.log(`pedido ${ext.slice(-6)} da 99: a logística já diz ${l.logistica ?? 'nada'} — o despacho adiado saiu sem despachar`);
          continue;
        }
        if (!podePerguntar(ext)) continue; // o teto da volta: a vez fica para os não perguntados na próxima
        const d = await this.pedido(ig, ext);
        if (!d) continue; // sem o detalhe agora: a próxima volta pergunta de novo (depois dos que ainda não tiveram a vez)
        if (!saiuParaEntregaNa99((d?.order_info ?? d)?.status)) {
          // A 99 já encerrou o pedido (o fim vem pelo aviso próprio) ou a espera venceu: sai; senão, espera a 99 confirmar.
          if (situacaoFinal99(d) || vencida) await this.tirarDespachoAdiado(ig.id, ext);
          continue;
        }
        const feito = await this.delivery.refletirStatusExterno(ig.tenantId, CANAL, ext, 'despachado');
        if (feito === 'adiado') continue;
        await this.tirarDespachoAdiado(ig.id, ext);
        if (feito === 'aplicado') {
          feitos++;
          this.logger.log(`pedido ${ext.slice(-6)} da 99: o despacho adiado foi aplicado depois do aceite na loja → em rota no Regem`);
        }
      } catch (e: any) {
        // V147: a entrada fica — a próxima volta tenta de novo.
        this.logger.warn(`pedido ${ext.slice(-6)} da 99: o despacho adiado não foi aplicado agora (${e?.message ?? e}) — fica para a próxima volta`);
      }
    }
    return feitos;
  }

  // Reenvia os cancelamentos pendentes de uma loja (chamado pelo poller). Desiste após 20 tentativas, pra não reenviar
  // eternamente — e a desistência vira caso na central ANTES de o pendente sair (`desistirDoCancelamento`, V147). A recusa do dia
  // fechado que ainda está saindo pela entrada do pedido espera a vez dela (`semRecusaSaindo`, ERR-1939).
  async reconciliarCancels(ig: IntegFood99, relogio: number = Date.now()): Promise<number> {
    const pend = { ...(semRecusaSaindo(ig, relogio).config?.pendingCancels ?? {}) };
    const ids = Object.keys(pend);
    if (!ids.length) return 0;
    let feitos = 0;
    for (const orderId of ids) {
      // Cada pedido grava só a entrada dele (ERR-474).
      const p = pend[orderId] ?? {};
      let agora: Record<string, any> | null;
      if ((p.attempts ?? 0) >= 20) {
        // O caso não gravou: o pendente fica e a próxima volta tenta de novo (sem somar tentativa).
        if (!(await this.desistirDoCancelamento(ig, orderId, Number(p.attempts) || 20))) continue;
        agora = await tirarCancelPendente(this.db, ig.id, orderId);
      } else if ((await this.cancelarApi(ig, orderId, p.reasonId ?? CANCEL_REASON_PADRAO, p.reason)).ok) {
        agora = await tirarCancelPendente(this.db, ig.id, orderId);
        feitos++;
      } else {
        agora = await marcarCancelPendenteNoBanco(this.db, ig.id, orderId, {});
      }
      if (agora) ig.config = { ...(ig.config ?? {}), pendingCancels: agora };
    }
    return feitos;
  }

  /**
   * Vinte tentativas e a 99 não aceitou cancelar. Se ela já encerrou o pedido (o detalhe diz), não há mais o que pedir; senão, o caso na
   * central (`food99-cancelamento.ts`). `true` = o pendente pode sair; `false` = o caso não gravou (V147).
   */
  private async desistirDoCancelamento(ig: IntegFood99, orderId: string, tentativas: number): Promise<boolean> {
    try {
      const fim = situacaoFinal99(await this.pedido(ig, orderId));
      if (fim) {
        this.logger.log(`cancel ${orderId}: a 99 já mostra o pedido ${fim} — sai da fila sem caso`);
        return true;
      }
      const r = await abrirCasoDoCancelamentoNa99(this.db, (e, p) => this.events?.emit(e, p), ig, orderId, tentativas);
      const caso = !r.achou ? 'o pedido não está no Regem, sem caso' : r.aberto ? 'caso na central' : 'o caso já existia';
      this.logger.warn(`cancel ${orderId} DESISTIDO após ${tentativas} tentativas — ${caso}`);
      return true;
    } catch (e: any) {
      this.logger.warn(`cancel ${orderId}: o caso da desistência não gravou — ${e?.message ?? e} — fica pendente`);
      return false;
    }
  }

  // Verificação da assinatura do webhook: didi-header-sign = MD5(corpo_cru + app_secret).
  // true = íntegro. Sem sign/secret → false (não dá pra verificar).
  private assinaturaOk(raw: string, appSecret: string, sign?: string): boolean {
    if (!sign || !appSecret) return false;
    const esperado = createHash('md5').update(raw + appSecret).digest('hex');
    return esperado.toLowerCase() === String(sign).toLowerCase();
  }

  // ===== Webhook do 99food =====
  // Recebe o CORPO CRU (string) + a assinatura (didi-header-sign). order_id/apply_id
  // são 64-bit: extraídos por regex como STRING (nunca JSON.parse) pra não corromper.
  // Switch por TIPO EXATO (orderNew, orderCancelApply, …). Responde StandardResponse
  // errno:0 (senão o 99food reenvia).
  async processarWebhook(raw: string, sign?: string): Promise<{ errno: number; errmsg: string }> {
    const orderId = (raw.match(/"order_id"\s*:\s*"?(\d+)"?/) || [])[1];
    const applyId = (raw.match(/"apply_id"\s*:\s*"?(\d+)"?/) || [])[1];
    const appShopId = (raw.match(/"app_shop_id"\s*:\s*"?([^",}\s]+)"?/) || [])[1];
    const type = (raw.match(/"(?:type|event|event_type|msg_type)"\s*:\s*"?([a-zA-Z_]+)"?/) || [])[1] || '';
    const ev = type.toLowerCase();
    this.logger.log(`webhook type=${type || '?'} order=${orderId ?? '?'} shop=${appShopId ?? '?'} raw=${raw.slice(0, 300)}`);

    // Vínculo/desvínculo de loja (produção): não depende de loja ativa; o app_shop_id
    // vem em data.appShopIDList, não no topo. Assinatura conferida com o secret GLOBAL.
    if (ev === 'shopbindstatus') {
      const assinada = this.assinaturaOk(raw, this.appSecretEnv(), sign);
      if (!assinada) {
        this.logger.warn('shopBindStatus: assinatura inválida');
        if (process.env.FOOD99_REQUIRE_SIGN === 'true') return { errno: 0, errmsg: 'bad-sign' };
      }
      // Sucesso SÓ com o vínculo/desvínculo gravado (INT-R1-46, V20): antes a falha da gravação era engolida e a 99 recebia
      // errno 0 com a loja ainda ativa no Regem. Falhou → errno≠0: a 99 reenvia o aviso (a mesma resposta dos outros avisos).
      try {
        await this.tratarBind(raw, assinada);
      } catch (e: any) {
        this.logger.warn(`shopBindStatus: ${e?.message ?? e} — pedindo reenvio à 99`);
        return { errno: 1, errmsg: 'vínculo não gravado — reenviar' };
      }
      return { errno: 0, errmsg: 'ok' };
    }

    const ig = await this.porAppShopId(appShopId);
    if (!ig) {
      this.logger.warn('webhook: loja 99food não resolvida (app_shop_id?)');
      return { errno: 0, errmsg: 'no-store' };
    }

    // Segurança (CL-3, auditoria ago/2026): EXIGE assinatura válida por padrão —
    // só tolera se FOOD99_REQUIRE_SIGN='false' for setado explicitamente (ex.: um
    // ambiente de homologação). Sem assinatura válida NÃO processa: um POST forjado
    // poderia cancelar/concluir pedidos legítimos ou injetar pedido pelo corpo.
    const exigeSign = process.env.FOOD99_REQUIRE_SIGN !== 'false';
    if (!this.assinaturaOk(raw, ig.appSecret, sign)) {
      this.logger.warn(`webhook: assinatura inválida (loja=${ig.appShopId})`);
      if (exigeSign) return { errno: 0, errmsg: 'bad-sign' };
    }

    try {
      if (ev === 'ordercancelapply' || ev === 'orderrefundapply') {
        // O cliente pediu CANCELAMENTO ou REEMBOLSO (central de atendimento, Onda 1, PR 3): vira caso na fila, gravado
        // ANTES de responder errno 0 (falhou ao gravar → errno≠0: a 99 reenvia; o caso é único pelo `apply_id`). O
        // cancelamento com o ajuste DESLIGADO é aceito na hora, como antes (o caso nasce resolvido; se a 99 recusar a
        // resposta, o caso fica aberto para alguém ver). Antes daqui o Regem aceitava tudo sozinho (`agree_type` errado).
        await this.receberPedidoDoCliente(ig, raw, ev === 'ordercancelapply' ? 'cancelamento' : 'reembolso');
      } else if (ev === 'ordercancel') {
        // O cancelamento que chega ANTES do pedido (INT-R1-06): antes era respondido "ok" sem achar o pedido, e o orderNew
        // de depois gravava um pedido "novo" que a 99 já tinha cancelado. Agora a 99 reenvia até o pedido existir.
        if (orderId && !(await this.refletirFimDoPedido(ig, orderId, 'cancelado'))) {
          return { errno: 1, errmsg: 'pedido ainda não gravado — reenviar' };
        }
      } else if (ev === 'orderpartialcancel') {
        // PARTE do pedido saiu (achado O8 da auditoria do KDS, 11/11/2026): antes era tratado como o pedido inteiro —
        // estornava a venda e tirava o pedido da cozinha. Sem o detalhe agora, ou com o pedido ainda fora do Regem →
        // errno≠0: a 99 reenvia (ERR-061).
        if (orderId && !(await this.cancelamentoParcial(ig, orderId))) {
          return { errno: 1, errmsg: 'cancelamento parcial ainda não lido — reenviar' };
        }
      } else if (ev === 'orderfinish') {
        // A conclusão: o pedido precisa existir (senão a 99 reenvia — INT-R1-06) e ter venda (V20: o efeito antes da
        // confirmação — como o "concluído" do iFood, INT-R1-02); servidor da loja ainda por aceitar → a 99 reenvia.
        if (orderId && !(await this.refletirFimDoPedido(ig, orderId, 'concluido'))) {
          return { errno: 1, errmsg: 'conclusão ainda não aplicada — reenviar' };
        }
      } else if (ev === 'ordernew' || (!ev && orderId)) {
        // orderNew: ingere pelo GET detail autenticado. NÃO gravou → errno≠0: a 99 reenvia
        // o webhook ("keep sending it for several times" — doc oficial). Antes respondia 0 e
        // o pedido se perdia (o poller da 99 só reenvia cancelamentos) — ERR-061.
        if (orderId && !(await this.ingerirNovo(ig, orderId, raw))) {
          return { errno: 1, errmsg: 'pedido ainda não gravado — reenviar' };
        }
      } else if (ev === 'deliverystatus') {
        // Logística da 99: quem é o entregador e onde ele está (mig 294). Pedido que ainda não
        // chegou ao Regem → errno≠0: a 99 reenvia (ERR-061).
        if (orderId && !(await this.registrarLogistica(ig, orderId, raw))) {
          return { errno: 1, errmsg: 'pedido ainda não gravado — reenviar' };
        }
      } else if (ev === 'orderconfirm' || ev === 'orderready') {
        // Ecos do nosso próprio status — só reconhece.
        this.logger.log(`webhook: ${type} order=${orderId} (ack)`);
      } else if (ev === 'shopstatus') {
        // A loja abriu, fechou, pausou ou caiu na 99: o atendente virtual confere antes de dizer "estamos abertos"
        // (`cardapio/situacao-da-loja.ts`). O aviso já passou pela assinatura; o `data` não tem id de 64 bits.
        await this.guardarSituacaoDoAviso(ig, raw);
      } else {
        // shopBindStatus, imageAuditStatus, uploadMenuTaskStatus,
        // autoOnlineResult… — reconhece (nada a fazer no fluxo de pedido por ora).
        this.logger.log(`webhook: evento ${type} reconhecido (sem ação)`);
      }
    } catch (e: any) {
      // Falhou ao processar (banco, rede): errno≠0 faz a 99 reenviar o evento. Tudo que
      // este switch faz é idempotente (ingest por índice único, refletir status, responder
      // cancelamento), então o reenvio é seguro.
      this.logger.warn(`webhook ${type} ${orderId}: ${e?.message ?? e} — pedindo reenvio`);
      return { errno: 1, errmsg: 'falha ao processar — reenviar' };
    }
    return { errno: 0, errmsg: 'ok' };
  }

  /**
   * O cancelamento PARCIAL (`orderPartialCancel`, `food99-parcial.ts`): lê o detalhe autenticado — o aviso só traz o
   * `order_id`, e o corpo é forjável (CL-3). A 99 cancelou o pedido (situação 9xx) ou não sobrou item → o cancelamento de
   * sempre (`refletirStatusExterno`, V43); senão, o caso "Mudança no pedido" com o que saiu, urgente enquanto o pedido está
   * na loja. A venda não muda sozinha (decisão 4A do pedido alterado). false = a 99 reenvia o aviso.
   */
  private async cancelamentoParcial(ig: IntegFood99, orderId: string): Promise<boolean> {
    const detalhe = await this.pedido(ig, orderId);
    if (!detalhe) {
      this.logger.warn(`orderPartialCancel ${orderId}: sem o detalhe autenticado — pedindo reenvio à 99`);
      return false;
    }
    const c = lerCancelamentoParcial(detalhe);
    if (c.cancelado) {
      // O parcial que tira TUDO é um cancelamento: vai pelo MESMO encerramento do `orderCancel` (INT-R1-06, rodada 3) — o
      // pedido ainda fora do Regem pede o reenvio, e o "adiado" do servidor da loja também. Antes ia direto ao reflexo, que
      // devolve "ignorado" sem o pedido: a 99 recebia errno 0 e o cancelamento se perdia.
      this.logger.log(`orderPartialCancel ${orderId}: a 99 cancelou o pedido inteiro (ou não sobrou item) — cancelando`);
      return this.refletirFimDoPedido(ig, orderId, 'cancelado');
    }
    if (c.incompleto) this.logger.warn(`orderPartialCancel ${orderId}: o detalhe veio sem a quantidade de algum item — o pedido segue ativo, caso na central`);
    const r = await registrarCancelamentoParcial(this.db, (e: string, d: any) => this.events?.emit(e, d), ig, orderId, c);
    if (!r.achou) {
      this.logger.warn(`orderPartialCancel ${orderId}: o pedido ainda não chegou ao Regem — pedindo reenvio à 99`);
      return false;
    }
    if (r.aberto) this.logger.log(`loja ${ig.tenantId}: a 99 tirou ${c.tirados.length} item(ns) do pedido ${orderId} — caso na central`);
    return true;
  }

  // Ingestão de um pedido novo (orderNew) pelo detail. true = gravado (ou já existia).
  private async ingerirNovo(ig: IntegFood99, orderId: string, raw: string): Promise<boolean> {
    void raw;
    const unidadeId = await this.unidadeDestino(ig.tenantId, ig.unidadeId);
    // CL-3: ingere SOMENTE do GET detail autenticado — nunca do corpo do webhook
    // (forjável). Sem detail agora → false → a 99 reenvia o webhook.
    const order: any = await this.pedido(ig, orderId);
    if (!order) {
      this.logger.warn(`webhook: pedido ${orderId} sem detail autenticado — pedindo reenvio à 99`);
      return false;
    }
    // O DETALHE já diz o fim (INT-R1-06): a 99 cancelou (9xx) ou concluiu (600) antes de o pedido chegar ao Regem — o
    // cancelamento ou a conclusão chegou primeiro, ou o aviso do pedido novo veio atrasado. Antes o pedido entrava "novo"
    // e podia ser aceito (venda, cozinha, via) depois que a 99 já o tinha encerrado. Agora entra sem o aceite automático e
    // recebe o fim pelo caminho de sempre (o cancelado não vira venda; o concluído vira venda e conclui, como no iFood).
    // O detalhe ainda em andamento (200) com TODAS as unidades devolvidas e as quantidades completas também é o fim
    // (INT-R1-06, rodada 3): o parcial que tirou tudo chegou antes do pedido — sem isto, com o aceite manual, o pedido
    // ficava "novo". A régua é a do aviso parcial (`lerCancelamentoParcial`): o detalhe incompleto nunca encerra (INT-R1-23).
    const fim = situacaoFinal99(order) ?? (lerCancelamentoParcial(order).cancelado ? 'cancelado' : null);
    await this.delivery.ingest(
      ig.tenantId,
      unidadeId,
      CANAL,
      { ...order, order_id: orderId }, // externalId string (bigint-safe)
      {
        taxaEntrega: (Number(order?.price?.delivery_price) || 0) / 100,
        ...(fim ? { naoAutoAceitar: true } : {}),
        // Perguntado só no pedido que a loja recusaria pelo dia fechado (ERR-1939): só se recusa o que ainda espera o aceite na 99 — o
        // que alguém aceitou no app dela, ou já saiu para o cliente, entra como sempre (o que a 99 já encerrou é o `fim` acima).
        canalJaDecidiu: async () => !esperaOAceiteNa99(order),
      },
    );
    if (fim) {
      this.logger.warn(`orderNew ${orderId}: o detalhe da 99 já diz ${fim} — aplicando no Regem`);
      // Servidor da loja ainda por aceitar o concluído (INT-R1-68): antes a resposta era "ok" e o pedido ficava "novo" sem a
      // conclusão guardada — "a conclusão vem no reenvio do orderFinish", que podia nunca vir. Agora ela fica GUARDADA antes do
      // "ok" (`fimAdiadoGuardado`), pelo mesmo caminho do orderFinish; não guardou → a 99 reenvia.
      return this.fimAdiadoGuardado(ig, orderId, await this.aplicarFim(ig, orderId, fim), 'orderNew');
    }
    return true;
  }

  /**
   * O resultado do fim aplicado (orderNew com o detalhe já encerrado, orderFinish): 'ok' = feito; 'falhou' = a venda do
   * concluído não nasceu (a 99 reenvia); 'adiado' = o servidor da loja ainda vai aceitar o pedido (V53) — a CONCLUSÃO fica
   * guardada por pedido (`conclusoesAdiadas99`) e a rotina da nuvem a aplica depois do aceite; só com ela guardada a 99 recebe
   * "ok" (INT-R1-68). `true` = responder errno 0.
   */
  private async fimAdiadoGuardado(ig: IntegFood99, orderId: string, r: 'ok' | 'adiado' | 'falhou', aviso: string): Promise<boolean> {
    if (r === 'ok') return true;
    if (r === 'falhou') return false;
    if (!(await this.guardarConclusaoAdiada(ig, orderId))) return false;
    this.logger.log(`${aviso} ${orderId}: concluído na 99, o servidor da loja ainda vai aceitar o pedido — a conclusão ficou guardada para depois do aceite`);
    return true;
  }

  /**
   * Guarda a CONCLUSÃO adiada do pedido (INT-R1-68) em `config.conclusoesAdiadas99[<pedido>]` = { desdeMs, avisos }: só a
   * entrada dele (V82); o reaviso soma `avisos` e mantém o `desdeMs`; a vencida (mais de 12 h) sai na mesma gravação; o TETO
   * conferido na MESMA instrução (V98) — o pedido novo não entra no teto (a 99 reenvia; erro no log), o guardado sempre soma.
   * O mesmo desenho do despacho adiado (`guardarDespachoAdiado`, INT-R4-02).
   */
  private async guardarConclusaoAdiada(ig: IntegFood99, orderId: string, agora = Date.now()): Promise<boolean> {
    const corte = agora - VALIDADE_DO_DESPACHO_ADIADO_99_MS;
    const id = String(orderId);
    const mapa = sql`case when jsonb_typeof(config -> 'conclusoesAdiadas99') = 'object' then config -> 'conclusoesAdiadas99' else '{}'::jsonb end`;
    const r: any = await this.db.execute(sql`
      update integracao
         set config = jsonb_set(
               coalesce(config, '{}'::jsonb), '{conclusoesAdiadas99}',
               coalesce((select jsonb_object_agg(e.k, e.v) from jsonb_each(${mapa}) as e(k, v)
                          where jsonb_typeof(e.v -> 'desdeMs') = 'number' and (e.v ->> 'desdeMs')::numeric > ${corte}::numeric), '{}'::jsonb)
               || jsonb_build_object(${id}::text, jsonb_build_object(
                    'desdeMs', coalesce(case when jsonb_typeof(config -> 'conclusoesAdiadas99' -> ${id}::text -> 'desdeMs') = 'number'
                                             then config -> 'conclusoesAdiadas99' -> ${id}::text -> 'desdeMs' end,
                                        to_jsonb(${agora}::bigint)),
                    'avisos', coalesce((config -> 'conclusoesAdiadas99' -> ${id}::text ->> 'avisos')::int, 0) + 1)))
       where id = ${ig.id}::uuid
         and (jsonb_typeof(config -> 'conclusoesAdiadas99' -> ${id}::text) = 'object'
              or (select count(*) from jsonb_each(${mapa}) as e(k, v)
                   where jsonb_typeof(e.v -> 'desdeMs') = 'number' and (e.v ->> 'desdeMs')::numeric > ${corte}::numeric)
                 < ${TETO_DE_DESPACHOS_ADIADOS_99})
      returning id`);
    if ((r.rows ?? r).length) return true;
    this.logger.error(`pedido ${id}: a conclusão adiada NÃO foi guardada (teto de ${TETO_DE_DESPACHOS_ADIADOS_99} da loja ${ig.appShopId}) — pedindo reenvio à 99`);
    return false;
  }

  /** Tira a conclusão adiada do pedido (aplicada, ou sem mais o que aplicar). Sem a entrada, nada é gravado. */
  private async tirarConclusaoAdiada(integracaoId: string, orderId: string): Promise<void> {
    await this.db.execute(sql`
      update integracao set config = config #- array['conclusoesAdiadas99', ${String(orderId)}::text]
       where id = ${integracaoId}::uuid and jsonb_typeof(config -> 'conclusoesAdiadas99' -> ${String(orderId)}::text) = 'object'`);
  }

  /**
   * A ROTINA DA CONCLUSÃO ADIADA (INT-R1-68; chamada pelo poller, SÓ na nuvem): para cada pedido guardado,
   *  · ainda 'novo' (o servidor da loja não aceitou): espera; passou da validade (12 h), sai com erro no log;
   *  · já concluído ou cancelado, ou que sumiu: sai (nada a aplicar);
   *  · aceito (confirmado, pronto, despachado, entregue): a conclusão vai pelo MESMO `aplicarFim` do orderFinish (a venda e o
   *    reflexo só para a frente); a entrada só sai com o efeito aplicado — 'adiado' ou 'falhou' ficam para a próxima volta (V147).
   * Devolve quantos pedidos foram concluídos.
   */
  async retomarConclusoesAdiadas(ig: IntegFood99, agora = Date.now()): Promise<number> {
    if (ehServidorLocal()) return 0;
    const r: any = await this.db.execute(sql`
      select e.k as ext, (e.v ->> 'desdeMs')::numeric as desde, pe.status
        from integracao i
        cross join lateral jsonb_each(case when jsonb_typeof(i.config -> 'conclusoesAdiadas99') = 'object'
                                           then i.config -> 'conclusoesAdiadas99' else '{}'::jsonb end) as e(k, v)
        left join pedido_externo pe on pe.tenant_id = i.tenant_id and pe.canal = ${CANAL} and pe.external_id = e.k
       where i.id = ${ig.id}::uuid
       order by desde nulls first, e.k`);
    const corte = agora - VALIDADE_DO_DESPACHO_ADIADO_99_MS;
    let feitos = 0;
    for (const l of (r.rows ?? r) as any[]) {
      const ext = String(l.ext);
      try {
        if (!l.status || l.status === 'concluido' || l.status === 'cancelado') {
          await this.tirarConclusaoAdiada(ig.id, ext);
          continue;
        }
        if (l.status === 'novo') {
          if (!(Number(l.desde) > corte)) {
            await this.tirarConclusaoAdiada(ig.id, ext);
            this.logger.error(`pedido ${ext.slice(-6)} da 99: o servidor da loja não o aceitou em 12 h — a conclusão adiada saiu sem efeito; conferir no painel`);
          }
          continue;
        }
        if ((await this.aplicarFim(ig, ext, 'concluido')) !== 'ok') continue;
        await this.tirarConclusaoAdiada(ig.id, ext);
        feitos++;
        this.logger.log(`pedido ${ext.slice(-6)} da 99: a conclusão adiada foi aplicada depois do aceite na loja`);
      } catch (e: any) {
        // V147: a entrada fica — a próxima volta tenta de novo.
        this.logger.warn(`pedido ${ext.slice(-6)} da 99: a conclusão adiada não foi aplicada agora (${e?.message ?? e}) — fica para a próxima volta`);
      }
    }
    return feitos;
  }

  /** O pedido desta loja já está no Regem? */
  private async pedidoNoRegem(ig: IntegFood99, orderId: string): Promise<boolean> {
    const r: any = await this.db.execute(sql`
      select 1 from pedido_externo where tenant_id = ${ig.tenantId} and canal = ${CANAL} and external_id = ${orderId} limit 1`);
    return !!(r.rows ?? r)[0];
  }

  /**
   * O fim do pedido que a 99 avisou (orderCancel / orderFinish). false = a 99 reenvia: o pedido ainda não chegou ao Regem,
   * a venda do concluído não nasceu, ou o servidor da loja ainda vai aceitá-lo (V53).
   */
  private async refletirFimDoPedido(ig: IntegFood99, orderId: string, fim: 'cancelado' | 'concluido'): Promise<boolean> {
    if (!(await this.pedidoNoRegem(ig, orderId))) {
      this.logger.warn(`${fim === 'cancelado' ? 'orderCancel' : 'orderFinish'} ${orderId}: o pedido ainda não chegou ao Regem — pedindo reenvio à 99`);
      return false;
    }
    // O concluído que o servidor da loja ainda vai aceitar ('adiado') fica GUARDADO para depois do aceite — o mesmo do
    // orderNew com o detalhe já concluído (INT-R1-68); antes pedia reenvio à 99 até a loja aceitar, e a conclusão se perdia
    // quando a 99 parava de reenviar.
    return this.fimAdiadoGuardado(ig, orderId, await this.aplicarFim(ig, orderId, fim), fim === 'cancelado' ? 'orderCancel' : 'orderFinish');
  }

  private async aplicarFim(ig: IntegFood99, orderId: string, fim: 'cancelado' | 'concluido'): Promise<'ok' | 'adiado' | 'falhou'> {
    if (fim === 'concluido') {
      // Concluído fora do Regem (aceito no app da 99): a venda nasce antes de concluir — sem ela, a receita sumia.
      const m = await this.delivery.materializarSeNovoExterno(ig.tenantId, CANAL, orderId);
      if (m === 'falhou') return 'falhou';
    }
    const r = await this.delivery.refletirStatusExterno(ig.tenantId, CANAL, orderId, fim);
    return r === 'adiado' ? 'adiado' : 'ok';
  }

  // ===== Persistência das credenciais (tela do gestor) =====
  async salvarCredenciais(
    tenantId: string,
    unidadeId: string | null,
    appId: string,
    appSecret: string,
    appShopId: string,
  ): Promise<{ ok: boolean }> {
    await this.recusarLojaDeOutraEmpresa(tenantId, appShopId);
    const [existente] = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, CANAL)));
    // Troca de credencial invalida o cache de token (força re-auth).
    // Só o `tokenExp`, mesclado no banco: o resto da configuração fica como está (ERR-475).
    const config = { tokenExp: 0 };
    if (existente) {
      await mesclarNoConfigDaIntegracao(this.db, existente.id, config, {
        colunas: {
          clientId: appId || existente.clientId,
          clientSecret: appSecret || existente.clientSecret,
          merchantId: appShopId || existente.merchantId,
          ativo: true,
          ...(unidadeId ? { unidadeId } : {}),
          token: null,
        },
      });
    } else {
      await this.db.insert(integracao).values({
        tenantId,
        unidadeId,
        canal: CANAL,
        ativo: true,
        clientId: appId,
        clientSecret: appSecret,
        merchantId: appShopId,
        config,
      });
    }
    return { ok: true };
  }

  async status(tenantId: string) {
    const [row] = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, CANAL)));
    const ig = this.mapRow(row);
    const cfg = (row?.config as any) ?? {};
    const tokenExp = Number(cfg.tokenExp ?? 0);
    const autenticado = !!row?.token && tokenExp > Date.now(); // saúde REAL do auth 99food
    return {
      conectado: !!ig && !!row?.ativo,
      configurado: !!this.appIdEnv() || !!row?.clientId, // servidor tem app configurado
      autenticado, // token vigente e válido — NÃO só a flag ativo (evita falso positivo)
      ultimoErroAuth: cfg.lastAuthErrno ?? null, // errno do último get/refresh que falhou (ex.: 10101)
      tokenExpiraEm: tokenExp ? new Date(tokenExp).toISOString() : null,
      appShopId: ig?.appShopId ?? null,
      shopName: cfg.shopName ?? null,
      pendingBind: cfg.pendingBind ?? null, // loja recém-vinculada aguardando confirmação
      pendentesCancel: Object.keys(cfg.pendingCancels ?? {}).length,
    };
  }

  // Retorna um auth_token FRESCO da loja — para colar na Ferramenta de Sandbox do
  // portal (que pede o token da loja de teste e ele expira). Usa as credenciais
  // salvas; se der certo, também prova que app_id/app_secret/app_shop_id estão OK.
  async tokenAtual(tenantId: string): Promise<{ ok: boolean; token: string | null; expiraEm: string | null }> {
    const ig = await this.integracaoDoTenant(tenantId);
    if (!ig) return { ok: false, token: null, expiraEm: null };
    const tk = await this.authToken(ig);
    const exp = Number(ig.config?.tokenExp ?? 0);
    return { ok: !!tk, token: tk, expiraEm: exp ? new Date(exp).toISOString() : null };
  }

  // Sobe um cardápio MÍNIMO (1 categoria + 1 item) na loja de teste, via
  // POST /v1/item/item/upload. Necessário porque a Ferramenta de Sandbox exige um
  // app_item_id existente no menu pra montar o "Crie pedido". Retorna o app_item_id
  // pra colar no Sandbox. Preços em CENTAVOS (int).
  async subirCardapioTeste(tenantId: string): Promise<{ ok: boolean; appItemId: string; errno?: number; resposta?: any }> {
    const ig = await this.integracaoDoTenant(tenantId);
    const appItemId = 'regemitem01';
    if (!ig) return { ok: false, appItemId };
    const tk = await this.authToken(ig);
    if (!tk) return { ok: false, appItemId };
    const body = {
      auth_token: tk,
      menus: [{ app_menu_id: 'regemmenu1', menu_name: 'Cardápio de teste', app_category_ids: ['regemcat1'] }],
      categories: [{ app_category_id: 'regemcat1', category_name: 'Lanches', app_item_ids: [appItemId] }],
      items: [{ app_item_id: appItemId, item_name: 'X-Burger Teste', price: 2500, is_sold_separately: true }],
      modifier_groups: [],
    };
    // Menu é v3 (a v1 saiu junto com a migração de domínio) — mesma forma do export.
    const res = await fetchExterno(`${BASE}/v3/item/item/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => null);
    const j: any = res ? await res.json().catch(() => ({ errno: -1 })) : { errno: -1 };
    if (j?.errno === 0) this.logger.log(`cardápio de teste subido (item=${appItemId})`);
    else this.logger.warn(`upload cardápio errno=${j?.errno}: ${JSON.stringify(j).slice(0, 200)}`);
    return { ok: j?.errno === 0, appItemId, errno: Number(j?.errno ?? -1), resposta: j };
  }

  // Exporta o cardápio do Regem PRA o 99food (upload em bloco /v3/item/item/upload).
  // Mapeia categorias+produtos disponíveis → menus/categories/items. app_item_id =
  // codigo do produto (ou id) → o pedido de volta casa pelo mesmo código. Preços em
  // CENTAVOS: o preço na 99 do produto (mig 401) quando o direito `precos_na_99` está ligado e ele
  // está preenchido; senão, o preço de venda (como sempre foi). Sem complementos por ora (modifier_groups: []).
  async exportarCatalogo(tenantId: string): Promise<{
    categorias: number;
    produtos: number;
    // O que ficou de fora (INT-R1-16/17) e quantos dos de fora a 99 pôs indisponíveis (null = a chamada falhou).
    deFora: { semCodigo: number; foraDa99: number; indisponiveis: number };
    pausadosNa99: number | null;
    // Cada código pedido para ficar indisponível lá, conciliado com a resposta da 99 (INT-R2-06/10).
    pausa: PausaDaExportacao99;
  }> {
    const ig = await this.integracaoDoTenant(tenantId);
    if (!ig) throw new BadRequestException('Conecte o 99Food primeiro (salve as credenciais).');
    const tk = await this.authToken(ig);
    if (!tk) throw new BadRequestException('Sem auth_token do 99Food.');
    // INT-R4-05 (auditoria de Integrações R4 — resíduo do INT-R2-07): a exportação lia o cardápio (R$ 25), a fila mandava o
    // R$ 34 e ficava "aplicado", e o upload chegava depois com o R$ 25. Agora ela usa a MESMA posse por loja da fila
    // (`food99-posse.ts`): pega a loja ANTES de ler (esperando o lote em curso da fila), renova antes de cada chamada à 99 e
    // solta no fim — o que mudou no meio sai pela fila depois dela, com o valor de agora.
    const posse = await pegarPosseDaExportacao(this.db, ig.id);
    let mandou = false; // alguma chamada que escreve na 99 saiu
    let incerto = false; // o upload saiu sem resposta (pode chegar à 99 depois): a loja fica segura mais um pouco
    try {
      return await this.exportarComPosse(tenantId, ig, tk, posse, {
        mandou: () => {
          mandou = true;
        },
        incerto: () => {
          incerto = true;
        },
      });
    } finally {
      const aindaDela = await soltarPosseDaExportacao(this.db, ig.id, tenantId, posse.dono, incerto ? { segurarSegundos: POSSE_99_SEGURAR_INCERTO_SEGUNDOS } : {}).catch(
        (e: any) => {
          this.logger.warn(`exportarCatalogo tenant=${tenantId}: soltar a posse da loja falhou (${e?.message ?? e}) — ela vence sozinha`);
          return true;
        },
      );
      // RESULTADO INCERTO: a posse se perdeu no meio (a fila pode ter mandado à loja enquanto o upload ia) — o que a fila
      // marcou depois da leitura e já deu por feito sai de novo.
      if (mandou && !aindaDela) {
        const n = await reconciliarDepoisDaExportacao(this.db, ig.id, posse.desde).catch(() => 0);
        this.logger.warn(`exportarCatalogo tenant=${tenantId}: a posse da loja venceu no meio — ${n} envio(s) da fila voltam a sair`);
      }
    }
  }

  /** O corpo do "Exportar catálogo", já com a posse da loja (INT-R4-05) — renovada antes de cada chamada à 99. */
  private async exportarComPosse(
    tenantId: string,
    ig: IntegFood99,
    tk: string,
    posse: PosseDaExportacao,
    marcar: { mandou: () => void; incerto: () => void },
  ): Promise<Awaited<ReturnType<Food99Service['exportarCatalogo']>>> {
    // Antes de cada chamada que escreve na 99: a posse ainda é desta exportação (e com folga), senão não manda.
    const aindaMinha = () => renovarPosseDaExportacao(this.db, ig.id, posse.dono);
    const { categorias, produtos } = await this.delivery.lerCatalogoParaExport(tenantId, '99food', {
      comPausados: true,
      unidadeId: ig.unidadeId,
    });
    const com99 = await precosNa99Ligado(this.db, tenantId);
    const precoDe = (p: any) => (com99 && p.preco_99 != null ? p.preco_99 : p.preco_venda);
    const comCategoria = produtos.filter((p: any) => p.categoria_id && categorias.some((c: any) => c.id === p.categoria_id));
    // A mesma régua do envio item a item (INT-R1-16/17): só com código PDV, só o "Está na 99" (com o direito) e só o
    // disponível; o resto que tem código fica indisponível lá.
    const sel = selecaoDaExportacao99(comCategoria, { comDireito: com99 });
    const deFora = { semCodigo: sel.semCodigo, foraDa99: sel.foraDa99, indisponiveis: sel.indisponiveis };
    const prods: any[] = sel.enviar;
    // Nada a enviar E nada a pausar lá: o aviso de sempre. Com algo a pausar, segue (INT-R2-06, abaixo).
    if (!prods.length && !sel.pausarLa.length)
      throw new BadRequestException(
        sel.semCodigo
          ? `Nenhum produto disponível para exportar: ${sel.semCodigo} sem código PDV (a 99 liga pelo código — cadastre-o no produto).`
          : 'Nenhum produto (com categoria) disponível no cardápio pra exportar.',
      );
    // INT-R2-06 (auditoria de Integrações R2/R3): o ÚLTIMO produto disponível esgotou — zero a enviar e ≥ 1 código a pausar.
    // Antes a exportação saía aqui pelo "catálogo vazio", ANTES da pausa: zero chamadas, e a 99 seguia vendendo o item.
    // Agora só a pausa vai: sem produto, o upload NÃO sai (um cardápio vazio não é mandado — o Regem nunca apaga item da 99),
    // e a resposta traz a confirmação de cada código.
    if (!prods.length) {
      if (!(await aindaMinha())) throw perdeuAVezNa99();
      marcar.mandou();
      const pausa = await this.pausarForaDoEnvio(ig, tenantId, sel.pausarLa);
      this.logger.log(`exportarCatalogo tenant=${tenantId}: nenhum produto a enviar; de fora: ${JSON.stringify(deFora)}`);
      return { categorias: 0, produtos: 0, deFora, pausadosNa99: pausa.pausadosNa99, pausa: pausa.pausa };
    }
    const codItem = (p: any) => String(p.codigo).trim();
    const cats = categorias.filter((c: any) => prods.some((p: any) => p.categoria_id === c.id));
    const menus = [{ app_menu_id: 'regem-menu', menu_name: 'Cardápio', app_category_ids: cats.map((c: any) => `cat-${c.id}`) }];
    const categories = cats.map((c: any) => ({
      app_category_id: `cat-${c.id}`,
      category_name: String(c.nome).slice(0, 100),
      app_item_ids: prods.filter((p: any) => p.categoria_id === c.id).map(codItem),
    }));
    // Os limites da doc 1963 ("Upload Store Menu Details", conferida em 03/12/2026): nome 180 e descrição 1500 — os mesmos do
    // envio item a item. O Regem cortava em 50 e 300: o "Exportar catálogo" trocava na 99 o nome longo por um pedaço dele
    // (ERR-1226). A FAQ › Menus ainda diz "short_desc: 100", mas a página da API (1963 e 1967) diz 1500.
    const items = prods.map((p: any) => ({
      app_item_id: codItem(p),
      item_name: String(p.nome).slice(0, LIMITE_NOME_99),
      price: Math.round((Number(precoDe(p)) || 0) * 100),
      is_sold_separately: true,
      ...(p.descricao ? { short_desc: String(p.descricao).slice(0, LIMITE_DESCRICAO_99) } : {}),
    }));
    const body = JSON.stringify({ auth_token: tk, menus, categories, items, modifier_groups: [] });
    if (!(await aindaMinha())) throw perdeuAVezNa99();
    marcar.mandou();
    const res = await fetchExterno(`${BASE}/v3/item/item/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    }).catch(() => null);
    if (!res) marcar.incerto(); // sem resposta: o upload pode ter chegado à 99 (a fila espera mais um pouco)
    const j: any = res ? await res.json().catch(() => ({ errno: -1 })) : { errno: -1 };
    if (j?.errno !== 0) {
      this.logger.warn(`exportarCatalogo errno=${j?.errno}: ${JSON.stringify(j).slice(0, 200)}`);
      throw new BadRequestException(`99Food recusou o upload (errno ${j?.errno}: ${String(j?.errmsg ?? '').slice(0, 120)})`);
    }
    // O que não foi e a 99 já tenha fica indisponível lá (doc 1969) — como no envio item a item, nunca apagado. Falha
    // aqui não desfaz o upload: vai ao log e a resposta diz o que não deu (`pausa.pendentes`; `pausadosNa99: null`).
    // Sem a posse (INT-R4-05) a pausa não sai: todos pendentes, e a frase da tela pede para exportar de novo.
    const { pausadosNa99, pausa } = (await aindaMinha())
      ? await this.pausarForaDoEnvio(ig, tenantId, sel.pausarLa)
      : { pausadosNa99: sel.pausarLa.length ? null : 0, pausa: conciliarPausaDa99(sel.pausarLa, null) };
    this.logger.log(
      `exportarCatalogo tenant=${tenantId}: ${categories.length} cat, ${items.length} itens; de fora: ${JSON.stringify(deFora)}`,
    );
    return { categorias: categories.length, produtos: items.length, deFora, pausadosNa99, pausa };
  }

  /**
   * A pausa dos que ficaram de fora do "Exportar catálogo" (`updateItemStatus` status 2, doc 1969), conciliada código a
   * código com a resposta (`conciliarPausaDa99`). `pausadosNa99` = quantos a 99 confirmou (null = a chamada falhou inteira).
   */
  private async pausarForaDoEnvio(
    ig: IntegFood99,
    tenantId: string,
    codigos: string[],
  ): Promise<{ pausadosNa99: number | null; pausa: PausaDaExportacao99 }> {
    if (!codigos.length) return { pausadosNa99: 0, pausa: conciliarPausaDa99([], null) };
    const r = await this.situacaoDosItens(ig, codigos, 2).catch(() => null);
    const pausa = conciliarPausaDa99(codigos, r);
    if (!r || r.errno !== 0)
      this.logger.warn(`exportarCatalogo tenant=${tenantId}: pausar ${codigos.length} fora do envio falhou (errno ${r?.errno ?? -1})`);
    else if (pausa.confirmados.length < codigos.length)
      this.logger.warn(
        `exportarCatalogo tenant=${tenantId}: a 99 pausou ${pausa.confirmados.length} de ${codigos.length} (recusados ${pausa.recusados.length}, pendentes ${pausa.pendentes.length})`,
      );
    return { pausadosNa99: !r || r.errno !== 0 ? null : pausa.confirmados.length, pausa };
  }

  async desconectar(tenantId: string): Promise<{ ok: boolean; desvinculadaNa99: boolean | null; errno?: number }> {
    // Desvincula a loja na 99 também, depois desativa localmente. "Unbind Store" (doc 1939, conferida em 03/12/2026) é POST
    // com o `auth_token` no CORPO; o Regem mandava GET com o token no endereço e não olhava a resposta — a loja seguia ligada
    // ao app do Regem na 99, que continuava mandando os pedidos (ERR-1225). A falha não impede desligar aqui: a resposta diz.
    const ativo = await this.integracaoDoTenant(tenantId);
    let desvinculadaNa99: boolean | null = null;
    let errno: number | undefined;
    if (ativo) {
      const j = await this.comToken(ativo, (tk) => this.postJson('/v1/shop/shop/unbind', tk, []));
      errno = Number(j?.errno ?? -1);
      desvinculadaNa99 = errno === 0;
      if (!desvinculadaNa99)
        this.logger.warn(`unbind loja=${ativo.appShopId} errno=${errno}: ${String(j?.errmsg ?? '').slice(0, 120)}`);
    }
    const [row] = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, CANAL)));
    if (!row) return { ok: true, desvinculadaNa99: desvinculadaNa99, ...(errno !== undefined ? { errno } : {}) };
    await this.db
      .update(integracao)
      .set({ ativo: false, token: null, config: {}, updatedAt: new Date() })
      .where(eq(integracao.id, row.id));
    return { ok: true, desvinculadaNa99, ...(errno !== undefined ? { errno } : {}) };
  }

  // Puxa UM pedido pelo order_id (teste manual sem webhook). O 99food não tem
  // endpoint de "listar pedidos", então o teste é por id.
  async puxarPedido(tenantId: string, orderId: string): Promise<{ ok: boolean }> {
    const ig = await this.integracaoDoTenant(tenantId);
    if (!ig || !this.soDigitos(orderId)) return { ok: false };
    const unidadeId = await this.unidadeDestino(tenantId, ig.unidadeId);
    const detail = await this.pedido(ig, orderId);
    if (!detail) return { ok: false };
    await this.delivery.ingest(tenantId, unidadeId, CANAL, { ...detail, order_id: orderId }, {
      taxaEntrega: (Number(detail?.price?.delivery_price) || 0) / 100,
      canalJaDecidiu: async () => true, // alguém pediu ESTE pedido à mão: ele entra, mesmo no dia fechado (ERR-1939)
    });
    return { ok: true };
  }

  // Unidade destino do pedido: a da integração ou a matriz do tenant.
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
}
