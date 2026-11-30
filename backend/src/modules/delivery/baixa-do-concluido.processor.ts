import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import { EsperaPorFalha } from '../../common/espera-por-falha';
import { DeliveryService } from './delivery.service';
import { guardarBaixaPendente, resolverBaixaPendente } from './baixa-pendente';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * A BAIXA DO ESTOQUE QUE FALHOU NA CONCLUSÃO MANUAL (DP-01 da conferência da R2 do Estoque, 30/11/2026).
 *
 * O pedido concluído pelo painel, pelo app do entregador, pelo KDS do despacho, pelo totem ou pelo "Receber" no balcão não
 * segura a entrega por causa do estoque (regra do dono): a baixa roda depois e, quando caía, ficava só no log — nenhuma rotina a
 * refazia, e o pedido do canal próprio (cardápio, WhatsApp, totem) nunca recebe outro aviso. O saldo parava de bater.
 *
 * Aqui, a cada 2 minutos, os pedidos CONCLUÍDOS das últimas 48 horas (com 5 minutos de folga para a baixa da própria conclusão
 * e o sync terminarem) que têm produto com controle de estoque e NENHUMA saída da venda ganham a baixa de novo
 * (`refazerBaixaDoConcluido`, idempotente pelo índice da saída). Sem migration: "falta a baixa" = não há saída da venda.
 *
 * Quem conserta cada loja (V53, V37): o servidor da loja, os pedidos da PRÓPRIA loja (a baixa e o ledger são dele); a nuvem, só
 * as lojas que nunca tiveram servidor (`edge_status`) — a da loja com servidor é a de lá, e a nuvem ainda pode não ter a
 * saída que já subiu.
 *
 * V84: o que não tem o que baixar (produto controlado sem ficha nem item) e o que falha seguidas vezes saem da consulta (pelo
 * `where`), para não tomar a vez dos outros.
 *
 * EST-R2-06 (rodada 4; mig 531): a falha guarda uma PENDÊNCIA durável (`estoque_baixa_pendente`, `baixa-pendente.ts`) — a da
 * conclusão pelo painel e pelo "Receber", e a de cada volta desta rotina. As pendências abertas entram na volta SEM a janela de
 * 48 h e com a espera gravada no banco: a baixa que cai por mais de 48 h, ou o servidor religado depois disso, não some mais.
 * Fecham no desfecho: a saída feita, o cupom cancelado (EST-R4-02) ou nada a baixar.
 */
@Injectable()
export class BaixaDoConcluidoProcessor {
  private readonly logger = new Logger('BaixaDoConcluido');
  private rodando = false;
  /** Pedidos por volta (o teste diminui). */
  lote = 50;
  /** O pedido que não tem o que baixar: fora da consulta até esta hora (as 48 h da janela). */
  private readonly semSaidaAte = new Map<string, number>();
  private readonly falhou = new EsperaPorFalha();

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly delivery: DeliveryService,
  ) {}

  /** `soEmpresas`: só para o teste (no CI as specs dividem o banco). O `@Interval` não passa nada. */
  // ONDE RODA: nos dois lados — o servidor da loja conserta a PRÓPRIA loja (`EDGE_UNIDADE_ID`); a nuvem, só as lojas que nunca
  // tiveram servidor (`edge_status`) — o filtro `deQuem` da consulta.
  @Interval(120_000)
  async processar(soEmpresas?: string[]): Promise<number> {
    if (this.rodando) return 0;
    this.rodando = true;
    try {
      return await this.refazerAsQueFaltam(soEmpresas);
    } catch (e: any) {
      this.logger.warn(`baixa dos concluídos: a volta falhou — ${e?.message ?? e}`);
      return 0;
    } finally {
      this.rodando = false;
    }
  }

  private async refazerAsQueFaltam(soEmpresas?: string[]): Promise<number> {
    const agora = Date.now();
    for (const [id, ate] of this.semSaidaAte) if (ate <= agora) this.semSaidaAte.delete(id);
    const fora = [...this.semSaidaAte.keys(), ...this.falhou.emEspera(agora)];
    const soEstas =
      Array.isArray(soEmpresas) && soEmpresas.length
        ? sql`and p.tenant_id in (${sql.join(soEmpresas.map((t) => sql`${t}::uuid`), sql`, `)})`
        : sql``;
    const semOsDeFora = fora.length ? sql`and p.id not in (${sql.join(fora.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``;
    const lojaDoEdge = process.env.EDGE_UNIDADE_ID || null;
    const deQuem = ehServidorLocal()
      ? lojaDoEdge
        ? sql`and (p.unidade_id = ${lojaDoEdge}::uuid or p.unidade_id is null)`
        : sql``
      : sql`and not exists (select 1 from edge_status es
                             where es.tenant_id = p.tenant_id and (es.unidade_id = p.unidade_id or es.unidade_id is null))`;
    const r: any = await this.db.execute(sql`
      select p.id::text as id, p.tenant_id::text as tenant_id, p.comanda_id::text as comanda_id
        from pedido_externo p
       where p.status = 'concluido'
         and p.comanda_id is not null
         and p.concluido_em > now() - interval '48 hours'
         and p.concluido_em < now() - interval '5 minutes'
         and exists (select 1 from comanda_item ci join produto pr on pr.id = ci.produto_id
                      where ci.tenant_id = p.tenant_id and ci.comanda_id = p.comanda_id and pr.controla_estoque)
         -- O cupom cancelado (devolução depois da entrega) não tem mais o que baixar (EST-R4-02); a baixa confere de novo,
         -- com a trava do cancelamento.
         and exists (select 1 from comanda c
                      where c.tenant_id = p.tenant_id and c.id = p.comanda_id and c.status <> 'cancelada')
         and not exists (select 1 from movimento_estoque m
                          where m.tenant_id = p.tenant_id and m.ref_tipo = 'venda' and m.ref_id = p.comanda_id)
         ${deQuem} ${soEstas} ${semOsDeFora}
       order by p.concluido_em
       limit ${this.lote}`);
    // AS PENDÊNCIAS GUARDADAS (EST-R2-06, rodada 4; mig 531), sem a janela de 48 h: a baixa que falhou na conclusão ou numa volta
    // desta rotina fica até o desfecho — depois de 48 h e depois de o servidor religar. A espera de cada uma está no banco
    // (`proxima_tentativa_em`, no `where` com índice — V84). A mesma regra de quem conserta cada loja (`deQuem`).
    const pend: any = await this.db
      .execute(sql`
        select p.pedido_id::text as id, p.tenant_id::text as tenant_id, p.comanda_id::text as comanda_id
          from estoque_baixa_pendente p
         where p.status = 'pendente' and p.proxima_tentativa_em <= clock_timestamp()
           ${deQuem} ${soEstas}
         order by p.proxima_tentativa_em
         limit ${this.lote}`)
      .catch((e: any) => {
        // Sem a tabela (a migration ainda não chegou a esta máquina): a janela de 48 h segue cobrindo.
        this.logger.warn(`baixa dos concluídos: as pendências não foram lidas — ${e?.message ?? e}`);
        return [];
      });
    const vez = new Map<string, { id: string | null; tenant_id: string; comanda_id: string }>();
    for (const p of [...((r?.rows ?? r ?? []) as any[]), ...((pend?.rows ?? pend ?? []) as any[])])
      if (!vez.has(p.comanda_id)) vez.set(p.comanda_id, p);
    let baixados = 0;
    for (const p of vez.values()) {
      const quem = p.id ?? `da venda ${p.comanda_id}`;
      try {
        const feito = await this.delivery.refazerBaixaDoConcluido(p.tenant_id, p.comanda_id);
        if (p.id) this.falhou.deuCerto(p.id);
        await resolverBaixaPendente(
          this.db,
          p.tenant_id,
          p.comanda_id,
          feito === 'venda_desfeita' ? 'desfeita' : feito === 'sem_saida' ? 'sem_saida' : 'feita',
        );
        if (feito === 'baixou') {
          baixados++;
          this.logger.warn(`pedido ${quem}: a baixa do estoque que tinha falhado na conclusão foi feita agora`);
        } else if (feito === 'sem_saida' && p.id) this.semSaidaAte.set(p.id, agora + 48 * 3_600_000);
        else if (feito === 'venda_desfeita') this.logger.warn(`pedido ${quem}: o cupom foi cancelado antes de a baixa ser refeita — nada sai`);
      } catch (e: any) {
        const espera = p.id ? this.falhou.falhou(p.id, agora) : 0;
        // A falha vira (ou continua) pendência durável: passa das 48 h e do reinício.
        const [ped] = p.id
          ? ((await this.db
              .execute(sql`select unidade_id::text as unidade_id from pedido_externo where id = ${p.id}::uuid`)
              .then((x: any) => x?.rows ?? x)
              .catch(() => [])) as any[])
          : [];
        await guardarBaixaPendente(this.db, {
          tenantId: p.tenant_id,
          unidadeId: ped?.unidade_id ?? null,
          comandaId: p.comanda_id,
          pedidoId: p.id,
          erro: e,
        });
        this.logger.error(
          `pedido ${quem}: a baixa do estoque falhou de novo — ${e?.message ?? e}${espera ? ` (nova tentativa em ${Math.round(espera / 60_000)} min)` : ''}`,
        );
      }
    }
    return baixados;
  }
}
