import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import { decifrar } from '../../common/cifra-segredo';
import { fetchExterno } from '../../common/fetch-externo';
import { STATUS_DE_RECUSA } from '../agentes/agentes.contexto';
import { AGENTE_MISTER } from '../agentes/agentes.regras';
import { AgentesService } from '../agentes/agentes.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ResponderPedidoDePlano } from './dto/marketing-pedido-plano.dto';
import { aceitaIntegracoes } from './hub.regras';
import type { IntegracaoCtxData } from './integracao-token.guard';
import { RECUSA_PROPRIA_DO_ESCOPO } from './ligacao.regras';
import { bytesDoCorpo } from './marketing-resumo.regras';
import { errosDoFormato } from './marketing-resumo-integracao.service';
import {
  corpoDoAvisoDoPedido,
  ESCOPO_DO_PEDIDO_DE_PLANO,
  EVENTO_PEDIDO_CRIADO,
  EVENTO_PEDIDO_RESPONDIDO,
  hashDaResposta,
  instanteDoDiaDeDecidir,
  MESES_GUARDADOS_DO_PEDIDO,
  MINUTOS_PARA_RESPONDER,
  pedidoParaOLiame,
  type PedidoDePlanoNaPorta,
  problemasDaResposta,
  respostaGuardada,
} from './marketing-pedido-plano.regras';
import { ProblemaException } from './problema';
import { sqlIso } from './venda-integracao';
import { basesDoWebhook, cabecalhosDoAviso, chaveDoSegredo, enderecoPermitido, recuoSeg } from './webhook-integracao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO DE PLANO pelo Mister, do lado da PORTA (P55 do plano de conteúdo do Liame; mig 603, só nuvem). O Mister guarda o
// pedido (`marketing_pedido_plano`, o serviço `mister-pedido-plano.service.ts`); daqui:
//   • o aviso assinado ao Liame, "há um pedido para buscar" (Standard Webhooks, o endereço que o Liame registrou para o MESMO
//     acesso — `integracao_webhook` —, conferido nas bases do Liame; `redirect: 'manual'`). O aviso é só um atalho: o Liame
//     também lê a lista. Falhou → de novo pelo recuo (1, 2, 5, 15, 30 e 60 min); sem endereço registrado → de novo em 5 min;
//   • `GET /integracao/marketing/pedidos-de-plano`: os pedidos abertos da loja do acesso (lê, não marca);
//   • `GET /integracao/marketing/pedidos-de-plano/:id`: busca UM pelo número — o primeiro a buscar marca "buscado" e dá mais
//     1 hora para responder (D-PC-100). Vencido → 410 `pedido-vencido` (o plano não deve ser feito);
//   • `POST /integracao/marketing/pedidos-de-plano/:id/resposta`: pronto, não deu (motivo da lista fechada) ou já havia.
//     Idempotente pelo número: a mesma resposta devolve o que a primeira fez (`Idempotent-Replayed: true`); outra → 409.
// Toda rota exige a permissão `marketing.plano.atender` (o guard e de novo aqui) e um acesso de LOJA; o pedido só se lê pela
// empresa, a loja e o aplicativo do acesso (nunca o de outra loja — 404, sem dizer que existe).

/** O tamanho da resposta (com folga): o corpo é pequeno. */
export const TAMANHO_MAXIMO_DA_RESPOSTA = 8 * 1024;
/** Sem endereço de aviso registrado (ou o segredo não abre): tenta de novo depois deste tempo. */
const SEM_ENDERECO_SEG = 300;
/** Reserva da vez do aviso: quem pegou tem este tempo antes de outro processo pegar de novo (V129). */
const RESERVA_DO_AVISO_SEG = 120;
/** Prazo de cada envio do aviso. */
const PRAZO_DO_AVISO_MS = 10_000;
/** Avisos por volta da rotina (V84: a condição no `where`, com índice). */
const AVISOS_POR_VOLTA = 20;
/** Linhas apagadas por lote na guarda. */
const LOTE_DA_GUARDA = 500;

export interface PedidoRespondido {
  id: string;
  situacao: string;
  respondido_em: string;
}

/** O formato da resposta, campo a campo (o desconhecido RECUSADO, V100). Devolve os problemas em pt-BR. */
export async function conferirFormatoDaResposta(corpo: unknown): Promise<string[]> {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return ['o corpo precisa ser um objeto JSON'];
  const instancia = plainToInstance(ResponderPedidoDePlano, corpo);
  const erros = await validate(instancia as object, {
    whitelist: true,
    forbidNonWhitelisted: true,
    forbidUnknownValues: true,
    validationError: { target: false, value: false },
  });
  const fora = errosDoFormato(erros);
  if (fora.length) return fora;
  return problemasDaResposta(corpo as any);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class MarketingPedidoPlanoIntegracaoService {
  private readonly log = new Logger('IntegracaoPedidoPlano');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    // Opcional: o evento só adianta (o Mister conta pela rotina dele, V147); as specs que sobem a porta sem o EventEmitterModule seguem.
    @Optional() private readonly eventos?: EventEmitter2,
    // As contas dos agentes (fase 3): o pedido nasce do Mister, e a recusa da porta do Liame conta para ele.
    @Optional() private readonly agentes?: AgentesService,
  ) {}

  private rows(r: any): any[] {
    return r?.rows ?? r ?? [];
  }

  /** A permissão (o guard já confere; aqui de novo, para nenhum caminho novo pular a régua) e o acesso de LOJA. */
  private conferirPorta(ctx: IntegracaoCtxData): string {
    const recusa = RECUSA_PROPRIA_DO_ESCOPO[ESCOPO_DO_PEDIDO_DE_PLANO]!;
    if (!ctx.escopos.includes(ESCOPO_DO_PEDIDO_DE_PLANO)) throw new ProblemaException(403, recusa.codigo, recusa.frase);
    if (!ctx.unidadeId) {
      throw new ProblemaException(403, recusa.codigo, 'O pedido de plano é por loja: esta credencial não é de uma loja.');
    }
    return ctx.unidadeId;
  }

  private naoEncontrado(): ProblemaException {
    return new ProblemaException(404, 'pedido-nao-encontrado', 'Não há pedido de plano com este número nesta loja.');
  }

  private colunas() {
    return sql`p.id::text as id, p.unidade_id::text as unidade_id, p.situacao, ${sqlIso(sql`p.criado_em`)} as criado_em,
               ${sqlIso(sql`p.vence_em`)} as vence_em, ${sqlIso(sql`p.buscado_em`)} as buscado_em, p.nome_de_quem_pediu,
               p.periodo_de::text as periodo_de, p.periodo_ate::text as periodo_ate, p.formatos, p.objetivo, p.produto_destaque`;
  }

  private daPorta(ctx: IntegracaoCtxData, unidadeId: string) {
    return sql`p.tenant_id = ${ctx.tenantId}::uuid and p.unidade_id = ${unidadeId}::uuid and p.cliente = ${ctx.cliente}`;
  }

  // ───────────────────────────── GET /integracao/marketing/pedidos-de-plano ─────────────────────────────

  /** Os pedidos abertos e no prazo da loja do acesso (o mais antigo primeiro). Não marca nada. */
  async abertos(ctx: IntegracaoCtxData): Promise<{ pedidos: PedidoDePlanoNaPorta[] }> {
    const unidadeId = this.conferirPorta(ctx);
    const linhas = this.rows(
      await this.db.execute(sql`
        select ${this.colunas()}
          from marketing_pedido_plano p
         where ${this.daPorta(ctx, unidadeId)}
           and p.situacao in ('aguardando', 'buscado') and p.vence_em > now()
         order by p.criado_em, p.id
         limit 20`),
    );
    return { pedidos: linhas.map(pedidoParaOLiame) };
  }

  // ───────────────────────────── GET /integracao/marketing/pedidos-de-plano/:id ─────────────────────────────

  /**
   * Busca um pedido pelo número. O aberto e no prazo passa a "buscado" (a primeira busca marca a hora e dá mais 1 hora para
   * responder — numa gravação condicional; a segunda busca não estende de novo). O vencido → 410 `pedido-vencido`; o já
   * respondido volta como está (o Liame vê o que ficou).
   */
  async buscar(ctx: IntegracaoCtxData, id: string): Promise<PedidoDePlanoNaPorta> {
    const unidadeId = this.conferirPorta(ctx);
    if (!UUID.test(String(id ?? ''))) throw this.naoEncontrado();
    const [marcado] = this.rows(
      await this.db.execute(sql`
        update marketing_pedido_plano p
           set buscado_em = coalesce(p.buscado_em, now()),
               vence_em = case when p.situacao = 'aguardando'
                               then greatest(p.vence_em, now() + make_interval(mins => ${MINUTOS_PARA_RESPONDER}))
                               else p.vence_em end,
               situacao = 'buscado'
         where p.id = ${id}::uuid and ${this.daPorta(ctx, unidadeId)}
           and p.situacao in ('aguardando', 'buscado') and p.vence_em > now()
        returning ${this.colunas()}`),
    );
    if (marcado) return pedidoParaOLiame(marcado);
    const [l] = this.rows(
      await this.db.execute(sql`
        select ${this.colunas()}, (p.situacao in ('aguardando', 'buscado') and p.vence_em <= now()) as passou
          from marketing_pedido_plano p
         where p.id = ${id}::uuid and ${this.daPorta(ctx, unidadeId)}`),
    );
    if (!l) throw this.naoEncontrado();
    if (l.passou === true || l.situacao === 'vencido') {
      if (l.passou === true) await this.vencerUm(id);
      throw new ProblemaException(
        410,
        'pedido-vencido',
        'O pedido de plano passou do prazo (1 hora para buscar; buscado, mais 1 hora para responder): não monte este plano. O Mister já pergunta de novo ao presidente.',
      );
    }
    return pedidoParaOLiame(l);
  }

  // ───────────────────────────── POST /integracao/marketing/pedidos-de-plano/:id/resposta ─────────────────────────────

  /** Grava a resposta do Liame (uma por pedido). Devolve a resposta e se ela é a repetição de uma igual. */
  async responder(
    ctx: IntegracaoCtxData,
    id: string,
    corpo: unknown,
    cru?: unknown,
  ): Promise<{ corpo: PedidoRespondido; repetido: boolean }> {
    const unidadeId = this.conferirPorta(ctx);
    if (!UUID.test(String(id ?? ''))) throw this.naoEncontrado();
    if (bytesDoCorpo(cru, corpo) > TAMANHO_MAXIMO_DA_RESPOSTA) {
      throw new ProblemaException(413, 'corpo-grande', `A resposta passa de ${TAMANHO_MAXIMO_DA_RESPOSTA / 1024} KB.`);
    }
    const erros = await conferirFormatoDaResposta(corpo);
    if (erros.length) {
      const vistos = erros.slice(0, 10);
      const resto = erros.length - vistos.length;
      throw new ProblemaException(
        422,
        'formato-invalido',
        `A resposta não segue o formato — ${vistos.join('; ')}${resto > 0 ? ` (e mais ${resto})` : ''}. Nada foi gravado.`,
      );
    }
    const c = corpo as Record<string, any>;
    const hash = hashDaResposta(corpo);
    const guardada = respostaGuardada(c);
    // D-PC-101: o plano pronto com o dia de decidir grava o instante do lembrete (o dia, às 9h da LOJA), para a rotina do Mister
    // achar só o que já chegou, pelo índice (V84).
    let decidirEm: Date | null = null;
    if (guardada.situacao === 'pronto' && guardada.plano?.decidir_ate) {
      const [u] = this.rows(
        await this.db.execute(sql`select u.timezone from unidade u where u.id = ${unidadeId}::uuid and u.tenant_id = ${ctx.tenantId}::uuid`),
      );
      decidirEm = instanteDoDiaDeDecidir(guardada.plano.decidir_ate, u?.timezone);
    }
    const [g] = this.rows(
      await this.db.execute(sql`
        update marketing_pedido_plano p
           set situacao = ${guardada.situacao}, motivo = ${guardada.motivo}, resposta = ${JSON.stringify(guardada)}::jsonb,
               resposta_hash = ${hash}, respondido_em = now(), fechado_em = now(),
               decidir_em = ${decidirEm ? decidirEm.toISOString() : null}::timestamptz,
               aviso_proximo_em = null
         where p.id = ${id}::uuid and ${this.daPorta(ctx, unidadeId)}
           and p.situacao in ('aguardando', 'buscado') and p.vence_em > now()
        returning p.id::text as id, p.situacao, ${sqlIso(sql`p.respondido_em`)} as respondido_em`),
    );
    if (g) {
      await this.auditoria.registrar({
        tenantId: ctx.tenantId,
        unidadeId,
        atorTipo: 'integracao',
        tipo: 'integracao',
        acao: 'integracao.pedido_plano_respondido',
        origem: 'integracao',
        entidadeTipo: 'marketing_pedido_plano',
        entidadeId: g.id,
        detalhe: {
          cliente: ctx.cliente,
          prefixo: ctx.prefixo,
          tokenId: ctx.tokenId,
          situacao: guardada.situacao,
          ...(guardada.motivo ? { motivo: guardada.motivo } : {}),
        },
      });
      this.avisarOMister(ctx.tenantId, g.id);
      return { corpo: { id: g.id, situacao: g.situacao, respondido_em: g.respondido_em }, repetido: false };
    }
    // Não gravou: decide pela linha lida agora (a instrução acima esperou quem a gravava).
    const [x] = this.rows(
      await this.db.execute(sql`
        select p.id::text as id, p.situacao, p.resposta_hash, ${sqlIso(sql`p.respondido_em`)} as respondido_em,
               (p.situacao in ('aguardando', 'buscado') and p.vence_em <= now()) as passou
          from marketing_pedido_plano p
         where p.id = ${id}::uuid and ${this.daPorta(ctx, unidadeId)}`),
    );
    if (!x) throw this.naoEncontrado();
    if (x.passou === true || x.situacao === 'vencido') {
      if (x.passou === true) await this.vencerUm(id);
      throw new ProblemaException(
        409,
        'pedido-vencido',
        'O pedido de plano passou do prazo e foi cancelado: a resposta não foi gravada. Se o plano já foi montado, deixe-o sem publicar — o presidente decide no Liame.',
      );
    }
    if (x.resposta_hash === hash) {
      return { corpo: { id: x.id, situacao: x.situacao, respondido_em: x.respondido_em }, repetido: true };
    }
    throw new ProblemaException(
      409,
      'resposta-em-conflito',
      `Este pedido já foi respondido (${x.situacao}) com outro conteúdo: a primeira resposta vale.`,
    );
  }

  /** O aberto que passou do prazo vira "vencido" (gravação condicional: só o que ainda está aberto e passou). */
  private async vencerUm(id: string): Promise<void> {
    const r: any = await this.db.execute(sql`
      update marketing_pedido_plano p set situacao = 'vencido', fechado_em = now(), aviso_proximo_em = null
       where p.id = ${id}::uuid and p.situacao in ('aguardando', 'buscado') and p.vence_em <= now()`);
    if ((r?.rowCount ?? 0) > 0) this.avisarOMister(null, id);
  }

  /** Acorda o Mister (a rotina dele é o caminho durável; o evento só adianta). Nunca rejeita (V3). */
  private avisarOMister(tenantId: string | null, id: string): void {
    try {
      this.eventos?.emit(EVENTO_PEDIDO_RESPONDIDO, { tenantId, id });
    } catch (e: any) {
      this.log.warn(`aviso ao Mister do pedido ${id} não saiu agora (a rotina dele conta): ${e?.message ?? e}`);
    }
  }

  // ───────────────────────────── o aviso ao Liame e a rotina ─────────────────────────────

  /** O pedido novo: o aviso sai na hora (a rotina de minuto é a reserva, V147). Nunca rejeita (V3). */
  @OnEvent(EVENTO_PEDIDO_CRIADO)
  async aoCriar(e: { tenantId?: string } | undefined): Promise<void> {
    try {
      await this.avisarDevidos(typeof e?.tenantId === 'string' ? e.tenantId : undefined);
    } catch (err: any) {
      this.log.warn(`aviso do pedido de plano não saiu agora (a rotina tenta de novo): ${err?.message ?? err}`);
    }
  }

  /** A cada minuto, só na nuvem: vence o que passou do prazo e manda os avisos devidos. Nunca rejeita (V3). */
  @Cron('0 * * * * *')
  async rodar(soDaEmpresa?: string): Promise<{ vencidos: number; avisados: number }> {
    const vazio = { vencidos: 0, avisados: 0 };
    if (ehServidorLocal() || this.rodando) return vazio;
    this.rodando = true;
    try {
      const vencidos = await this.vencer(soDaEmpresa);
      const avisados = aceitaIntegracoes() ? await this.avisarDevidos(soDaEmpresa) : 0;
      return { vencidos, avisados };
    } catch (e: any) {
      if (e?.code === '42P01') return vazio; // a 603 ainda não foi aplicada nesta nuvem
      this.log.error(`rotina dos pedidos de plano falhou: ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}`);
      return vazio;
    } finally {
      this.rodando = false;
    }
  }

  /** Vence os abertos que passaram do prazo (com índice, V84). `soDaEmpresa` é só do teste (V32). */
  async vencer(soDaEmpresa?: string): Promise<number> {
    const daEmpresa = soDaEmpresa ? sql`and p.tenant_id = ${soDaEmpresa}::uuid` : sql``;
    const linhas = this.rows(
      await this.db.execute(sql`
        update marketing_pedido_plano p set situacao = 'vencido', fechado_em = now(), aviso_proximo_em = null
         where p.situacao in ('aguardando', 'buscado') and p.vence_em <= now() ${daEmpresa}
        returning p.id::text as id, p.tenant_id::text as tenant_id`),
    );
    for (const l of linhas) this.avisarOMister(l.tenant_id, l.id);
    return linhas.length;
  }

  /**
   * Manda os avisos devidos. A vez se reserva na MESMA instrução que escolhe (`for update skip locked` + a hora da próxima
   * tentativa empurrada para a frente — V129): dois processos não mandam o mesmo aviso ao mesmo tempo. `soDaEmpresa` é só
   * do teste (V32). Devolve quantos foram entregues.
   */
  async avisarDevidos(soDaEmpresa?: string): Promise<number> {
    if (ehServidorLocal() || !aceitaIntegracoes()) return 0;
    const daEmpresa = soDaEmpresa ? sql`and q.tenant_id = ${soDaEmpresa}::uuid` : sql``;
    const pegos = this.rows(
      await this.db.execute(sql`
        update marketing_pedido_plano p
           set aviso_proximo_em = now() + make_interval(secs => ${RESERVA_DO_AVISO_SEG}),
               aviso_tentativas = least(p.aviso_tentativas + 1, 1000)
         where p.id in (
               select q.id from marketing_pedido_plano q
                where q.aviso_proximo_em <= now() and q.situacao in ('aguardando', 'buscado') and q.vence_em > now() ${daEmpresa}
                order by q.aviso_proximo_em, q.id
                limit ${AVISOS_POR_VOLTA}
                for update skip locked)
        returning p.id::text as id, p.tenant_id::text as tenant_id, p.unidade_id::text as unidade_id, p.cliente,
                  p.aviso_tentativas`),
    );
    let entregues = 0;
    for (const p of pegos) {
      try {
        if (await this.avisarUm(p)) entregues++;
      } catch (e: any) {
        // A reserva (2 min) devolve o pedido à fila sozinha.
        this.log.warn(`aviso do pedido de plano ${p.id}: ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}`);
      }
    }
    return entregues;
  }

  /** O endereço de aviso do acesso VIVO da loja com a permissão (a régua da porta, V75), ou nada. */
  private async enderecoDoAviso(p: { tenant_id: string; unidade_id: string; cliente: string }) {
    const [w] = this.rows(
      await this.db.execute(sql`
        select w.url, w.segredo_cifrado, w.token_id::text as token_id
          from integracao_webhook w
          join integracao_token_loja t on t.id = w.token_id and t.tenant_id = w.tenant_id
          join integracao_ligacao l on l.id = t.id and l.tenant_id = t.tenant_id and l.revogado_em is null
          join unidade u on u.id = t.unidade_id and u.tenant_id = t.tenant_id and u.deleted_at is null
          join empresa e on e.id = t.tenant_id and e.deleted_at is null
         where t.tenant_id = ${p.tenant_id}::uuid and t.unidade_id = ${p.unidade_id}::uuid and t.cliente = ${p.cliente}
           and t.revogado_em is null and (t.expira_em is null or t.expira_em > now())
           and ${ESCOPO_DO_PEDIDO_DE_PLANO} = any(t.escopos)
           and w.pausado_em is null
         order by w.registrado_em desc, w.token_id
         limit 1`),
    );
    return w ?? null;
  }

  private async avisarUm(p: { id: string; tenant_id: string; unidade_id: string; cliente: string; aviso_tentativas: number }): Promise<boolean> {
    const w = await this.enderecoDoAviso(p);
    const url = w ? enderecoPermitido(w.url, basesDoWebhook(p.cliente)) : null;
    let chave: Buffer | null = null;
    if (w && url) {
      try {
        chave = chaveDoSegredo(decifrar(w.segredo_cifrado));
      } catch {
        chave = null;
      }
    }
    if (!url || !chave) {
      // Sem endereço (ou fora das bases, ou o segredo não abre): o Liame acha o pedido pela lista; o aviso tenta mais tarde.
      await this.db.execute(sql`
        update marketing_pedido_plano p set aviso_proximo_em = now() + make_interval(secs => ${SEM_ENDERECO_SEG}),
               aviso_ultimo_http = null
         where p.id = ${p.id}::uuid and p.situacao in ('aguardando', 'buscado')`);
      return false;
    }
    const corpo = JSON.stringify(corpoDoAvisoDoPedido(p.id, p.unidade_id));
    // O `webhook-id` é o mesmo em toda tentativa do mesmo pedido: quem recebe reconhece a repetição.
    const idDoAviso = `pedido-plano-${p.id}`;
    let status: number | null = null;
    try {
      // `redirect: 'manual'`: o endereço foi conferido nas bases do Liame; um redirecionamento não leva o aviso para outro lugar.
      const r = await fetchExterno(
        url,
        { method: 'POST', headers: cabecalhosDoAviso(chave, idDoAviso, corpo), body: corpo, redirect: 'manual' },
        PRAZO_DO_AVISO_MS,
      );
      status = r.status;
      await r.body?.cancel().catch(() => undefined);
    } catch (e: any) {
      status = null;
      this.log.warn(`aviso do pedido de plano ${p.id} ao ${p.cliente}: ${String(e?.message ?? e).slice(0, 200)}`);
    }
    if (status !== null && STATUS_DE_RECUSA.has(status)) await this.agentes?.recusa(AGENTE_MISTER, { tenantId: p.tenant_id, unidadeId: p.unidade_id });
    if (status !== null && status >= 200 && status < 300) {
      await this.db.execute(sql`
        update marketing_pedido_plano p
           set aviso_enviado_em = coalesce(p.aviso_enviado_em, now()), aviso_proximo_em = null, aviso_ultimo_http = ${status}
         where p.id = ${p.id}::uuid`);
      return true;
    }
    await this.db.execute(sql`
      update marketing_pedido_plano p
         set aviso_proximo_em = case when p.situacao in ('aguardando', 'buscado')
                                     then now() + make_interval(secs => ${recuoSeg(Number(p.aviso_tentativas) || 1)})
                                     else null end,
             aviso_ultimo_http = ${status}
       where p.id = ${p.id}::uuid`);
    return false;
  }

  // ───────────────────────────── a guarda (13 meses) ─────────────────────────────

  /** Uma vez por dia, só na nuvem: apaga, em lotes, os pedidos com mais de 13 meses. Nunca rejeita (V3). */
  @Cron('0 55 4 * * *', { timeZone: 'America/Sao_Paulo' })
  async limpar(soDaEmpresa?: string): Promise<number> {
    if (ehServidorLocal()) return 0;
    const daEmpresa = soDaEmpresa ? sql`and q.tenant_id = ${soDaEmpresa}::uuid` : sql``;
    let apagados = 0;
    try {
      for (let volta = 0; volta < 40; volta++) {
        const r: any = await this.db.execute(sql`
          delete from marketing_pedido_plano p
           where p.id in (
                 select q.id from marketing_pedido_plano q
                  where q.criado_em < now() - make_interval(months => ${MESES_GUARDADOS_DO_PEDIDO}) ${daEmpresa}
                  limit ${LOTE_DA_GUARDA})`);
        const n = Number(r?.rowCount ?? 0);
        apagados += n;
        if (n < LOTE_DA_GUARDA) break;
      }
    } catch (e: any) {
      if (e?.code !== '42P01') this.log.error(`guarda dos pedidos de plano falhou: ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}`);
    }
    return apagados;
  }
}
