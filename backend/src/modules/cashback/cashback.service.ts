import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, Interval } from '@nestjs/schedule';
import { and, asc, desc, eq, gt, inArray, ne, sql, type SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import { noPeriodoAte } from '../../common/fuso-sql';
import { periodoDaTela } from '../../common/periodo';
import { paraCentavos, paraReais, percentualCentavos } from '../../util/dinheiro';
import {
  cashbackMovimento,
  cashbackPlano,
  cashbackProdutoValor,
  cashbackSaldo,
  cashbackVale,
  produto,
} from '../../db/schema';
import { uuidDeChave } from '../../common/id-deterministico';
import { exigirBooleano } from '../../common/exigir';
import { precoBaseDoCanal } from '../../common/preco-do-canal';
import { telefoneCadastro } from '../../common/telefone-chave';
import { cashbackDoPedido, type CashbackDoPedido } from './vales-do-pedido';
import { sqlCanalGanhaCashback } from './canais-sem-cashback';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Um lançamento do extrato como a conta da parte vencida o lê (`parteVencidaDoCredito`), na ordem de `criado_em` e `id`. */
export type LancamentoDoExtrato = { delta: unknown; origem: string; pedidoId: string | null };

@Injectable()
export class CashbackService {
  private readonly logger = new Logger(CashbackService.name);
  private expirando = false;
  private zerando = false;
  private tirandoDosCanais = false;

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // ===== O saldo vencido sai do extrato (decisão do dono, 03/11/2026 — "2B") =====

  /** De hora em hora, só na NUVEM (o "venceu" desce para a loja pelo extrato, como o crédito sobe). */
  @Interval(60 * 60_000)
  async rotinaDeVencimento(): Promise<void> {
    if (ehServidorLocal() || this.expirando) return;
    this.expirando = true;
    try {
      const n = await this.expirarVencidos();
      if (n) this.logger.log(`cashback: ${n} saldo(s) vencido(s) saíram do extrato`);
    } catch (e: any) {
      this.logger.warn(`cashback: a rotina de vencimento não rodou agora: ${e?.message ?? e}`);
    } finally {
      this.expirando = false;
    }
  }

  /**
   * Lança o "venceu" (`expiracao`: o saldo inteiro, para baixo) de todo saldo com a data passada — uma gravação só, e o
   * gatilho do extrato zera o saldo. Antes, só a LEITURA do saldo (`saldoTipo`) expirava: quem não voltava ficava com o
   * saldo vencido para sempre no banco. O id vem do ÚLTIMO lançamento positivo do extrato, que é o mesmo nos dois lados
   * do sync (o saldo e a data são calculados em cada lado; podem diferir): esta rotina e a leitura dão o MESMO id, e o
   * "venceu" nunca entra duas vezes — um a mais deixaria a soma negativa e comeria o próximo crédito.
   * `tenantId`: só para os testes (a rotina roda para todas as empresas).
   */
  async expirarVencidos(tenantId?: string): Promise<number> {
    const r: any = await this.db.execute(CashbackService.lancarVencidos(tenantId ? sql`and s.tenant_id = ${tenantId}::uuid` : sql``));
    return (r.rows ?? r).length;
  }

  /** O "venceu" de cada saldo com a data passada (`filtro` recorta) — a MESMA gravação da rotina e do crédito (abaixo). */
  private static lancarVencidos(filtro: SQL): SQL {
    return sql`
      insert into cashback_movimento (id, tenant_id, telefone, cliente_id, tipo, delta, origem)
      select md5('cashback-expiracao' || s.tenant_id::text || s.telefone || s.tipo || u.id::text)::uuid,
             s.tenant_id, s.telefone, s.cliente_id, s.tipo, -s.saldo, 'expiracao'
        from cashback_saldo s
        cross join lateral (select m.id from cashback_movimento m
                             where m.tenant_id = s.tenant_id and m.telefone = s.telefone and m.tipo = s.tipo and m.delta > 0
                             order by m.criado_em desc, m.id desc limit 1) u
       where s.expira_em < now() and s.saldo > 0
         ${filtro}
      on conflict (id) do nothing
      returning id`;
  }

  // ===== O saldo nunca fica negativo (regra do dono, 07/12/2026) =====
  //
  // "Os pontos ou cashback nunca ficam negativos, ficam somente zerados. Cliente não pode dever cashback nem ponto de
  // fidelidade." O saldo é a soma do extrato, nunca abaixo de zero (mig 274) — mas a SOMA podia ficar negativa: o saldo
  // mostrava R$ 0 e a dívida escondida comia os próximos créditos (ERR-1546). Cada saída já tira no máximo o que o saldo tem
  // (o consumo e o resgate conferem o saldo; o estorno e a alteração tiram só o que resta do crédito do pedido — #1682); a
  // soma negativa que sobra (a de antes dessas regras, ou duas saídas ao mesmo tempo, uma na loja e outra na nuvem, antes de o
  // sincronismo juntar as duas) é ZERADA por um lançamento `zerado` que devolve exatamente a falta.
  //
  // Só a NUVEM zera (V42): se a loja também zerasse, cada lado lançaria o seu, com o id da própria visão do extrato, e o
  // cliente ganharia a falta duas vezes no sincronismo. O "zerado" desce à loja pelo extrato. O id vem do telefone, do tipo e
  // do ÚLTIMO lançamento do extrato: rodar de novo sem nada novo dá o mesmo id e não entra duas vezes. A migration 567 faz a
  // MESMA gravação para a dívida que já existia (V74).

  /** O "zerado" de cada telefone e tipo cuja soma do extrato está abaixo de zero (`filtro` recorta, sobre `m`). */
  static lancarZerados(filtro: SQL): SQL {
    return sql`
      insert into cashback_movimento (id, tenant_id, telefone, cliente_id, tipo, delta, origem)
      select md5('cashback-zerado' || d.tenant_id::text || d.telefone || d.tipo || d.ultimo::text)::uuid,
             d.tenant_id, d.telefone, d.cliente_id, d.tipo, -d.soma, 'zerado'
        from (select m.tenant_id, m.telefone, m.tipo, sum(m.delta) as soma,
                     (array_agg(m.id order by m.criado_em desc, m.id desc))[1] as ultimo,
                     (array_agg(m.cliente_id order by m.criado_em desc, m.id desc) filter (where m.cliente_id is not null))[1] as cliente_id
                from cashback_movimento m
               where m.tenant_id is not null ${filtro}
               group by m.tenant_id, m.telefone, m.tipo
              having sum(m.delta) < 0) d
      on conflict (id) do nothing
      returning id`;
  }

  /**
   * De hora em hora (no relógio, V104), a rede de segurança da regra acima: zera a soma negativa dos saldos que mexeram nos
   * últimos 2 dias e estão em zero (é onde uma dívida pode ter nascido — inclusive pela linha que chegou do sincronismo, que
   * também refaz o saldo). O crédito feito na nuvem já zera antes de entrar (`expirarAntesDoCredito`).
   * ONDE RODA: só na nuvem — o "zerado" desce à loja pelo extrato (dois lados zerando = a falta devolvida duas vezes).
   */
  @Cron('0 35 * * * *')
  async rotinaDeZerarDividas(): Promise<void> {
    if (ehServidorLocal() || this.zerando) return;
    this.zerando = true;
    try {
      const n = await this.zerarDividas();
      if (n) this.logger.log(`cashback: ${n} saldo(s) com a soma negativa zerado(s)`);
    } catch (e: any) {
      this.logger.warn(`cashback: a rotina de zerar a soma negativa não rodou agora: ${e?.message ?? e}`);
    } finally {
      this.zerando = false;
    }
  }

  /**
   * Zera a soma negativa dos saldos em zero que mexeram nos últimos 2 dias, numa transação: trava o saldo de quem deve (a
   * mesma trava do crédito e do consumo) e só então relê o extrato e grava (V114). `tenantId`: só para os testes (V32).
   */
  async zerarDividas(tenantId?: string): Promise<number> {
    if (ehServidorLocal()) return 0;
    return this.db.transaction(async (tx: any) => {
      const travados: any = await tx.execute(sql`
        select s.id from cashback_saldo s
         where s.saldo = 0 and s.atualizado_em > now() - interval '2 days'
           ${tenantId ? sql`and s.tenant_id = ${tenantId}::uuid` : sql``}
           and (select coalesce(sum(m.delta), 0) from cashback_movimento m
                 where m.tenant_id = s.tenant_id and m.telefone = s.telefone and m.tipo = s.tipo) < 0
         order by s.id
           for update of s`);
      const ids: string[] = (travados.rows ?? travados).map((l: any) => String(l.id));
      if (!ids.length) return 0;
      // Relido DEPOIS da trava (outra instrução): o crédito que terminou no meio já zerou com o mesmo id, e nada entra duas vezes.
      const r: any = await tx.execute(
        CashbackService.lancarZerados(sql`
          and (m.tenant_id, m.telefone, m.tipo) in (
            select s.tenant_id, s.telefone, s.tipo from cashback_saldo s
             where s.id = any(string_to_array(${ids.join(',')}, ',')::uuid[]))`),
      );
      return (r.rows ?? r).length;
    });
  }

  // ===== Só os pedidos do Regem ganham o cashback (`canais-sem-cashback.ts`; regra do dono de 22/12/2026) =====
  //
  // O crédito sai no aceite do pedido, e na loja com servidor quem aceita é o servidor da loja: até ele receber a versão nova, ele
  // ainda credita o pedido de outra plataforma (a 99 e o Keeta na versão de 21/12; o Anota AI e o iFood nas de antes), e o crédito
  // sobe pelo sincronismo. A nuvem tira esse crédito pelo MESMO estorno do cancelamento (`estornarPedido`: só o que resta dele no
  // saldo; o id vem do pedido, então o cancelamento depois não tira duas vezes) e o estorno desce à loja pelo extrato. Só a nuvem
  // (V42: os dois lados tirando = duas leituras do extrato).

  /**
   * A cada 10 minutos (no relógio, V104), só na nuvem: tira o crédito dos pedidos de outra plataforma que chegou do servidor da
   * loja de versão antiga.
   * ONDE RODA: só na nuvem — o estorno desce à loja pelo extrato.
   */
  @Cron('0 */10 * * * *')
  async rotinaDosCanaisSemCashback(): Promise<void> {
    if (ehServidorLocal() || this.tirandoDosCanais) return;
    this.tirandoDosCanais = true;
    try {
      const n = await this.tirarCreditosDosCanaisSemCashback();
      if (n) this.logger.log(`cashback: ${n} crédito(s) de pedido de outra plataforma tirado(s) do saldo`);
    } catch (e: any) {
      this.logger.warn(`cashback: a rotina dos canais sem cashback não rodou agora: ${e?.message ?? e}`);
    } finally {
      this.tirandoDosCanais = false;
    }
  }

  /**
   * Os créditos dos últimos 3 dias de pedido de canal que NÃO é do Regem (`sqlCanalGanhaCashback`, a mesma lista do aceite) que
   * ainda não têm o estorno, os mais novos primeiro (até 500 por vez), cada um pelo `estornarPedido`. Ficam de fora: o crédito que
   * já tem estorno (o pedido cancelado ou a volta anterior) e o de antes do "zerado pela loja" do mesmo telefone (a migration 608
   * zerou o saldo inteiro — nada dele resta para tirar, e sem essa condição a rotina releria os mesmos pedidos por 3 dias). O crédito
   * de venda sem pedido de canal (o `pedido_id` que não é de `pedido_externo`) não entra: a junção com o pedido o deixa de fora.
   * Devolve quantos pedidos tiveram o crédito tirado. Um pedido que falha não para os outros (fica para a próxima volta).
   * `tenantId`: só para os testes (V32).
   */
  async tirarCreditosDosCanaisSemCashback(tenantId?: string): Promise<number> {
    if (ehServidorLocal()) return 0;
    const r: any = await this.db.execute(sql`
      select m.tenant_id, m.pedido_id, min(m.telefone) as telefone, max(m.criado_em) as quando
        from (select distinct c.tenant_id from cashback_plano c
               ${tenantId ? sql`where c.tenant_id = ${tenantId}::uuid` : sql``}) e
        -- Por empresa (só quem tem plano de cashback: sem plano não há crédito), pelo índice (tenant_id, criado_em, id).
        join cashback_movimento m on m.tenant_id = e.tenant_id and m.criado_em > now() - interval '3 days'
        join pedido_externo p on p.id = m.pedido_id and p.tenant_id = m.tenant_id
       where m.origem = 'credito'
         and not ${sqlCanalGanhaCashback(sql`p.canal`)}
         and not exists (select 1 from cashback_movimento e
                          where e.tenant_id = m.tenant_id and e.pedido_id = m.pedido_id and e.tipo = m.tipo and e.origem = 'estorno')
         and not exists (select 1 from cashback_movimento z
                          where z.tenant_id = m.tenant_id and z.telefone = m.telefone and z.tipo = m.tipo
                            and z.origem = 'zerado_pela_loja' and z.criado_em >= m.criado_em)
       group by m.tenant_id, m.pedido_id
       order by max(m.criado_em) desc, m.pedido_id
       limit 500`);
    let tirados = 0;
    for (const l of (r.rows ?? r) as any[]) {
      try {
        const antes = await this.creditoQueResta(String(l.tenant_id), String(l.pedido_id));
        await this.estornarPedido(String(l.tenant_id), String(l.pedido_id), String(l.telefone), false);
        if (antes > (await this.creditoQueResta(String(l.tenant_id), String(l.pedido_id)))) tirados++;
      } catch (e: any) {
        this.logger.warn(`cashback: o crédito do pedido ${l.pedido_id} (canal sem cashback) não saiu agora: ${e?.message ?? e}`);
      }
    }
    return tirados;
  }

  /** O crédito do pedido somado aos estornos dele (a soma do 'credito' e do 'estorno'), em centésimos — só para contar a rotina. */
  private async creditoQueResta(tenantId: string, pedidoId: string): Promise<number> {
    const r: any = await this.db.execute(sql`
      select coalesce(sum(delta), 0) as s from cashback_movimento
       where tenant_id = ${tenantId}::uuid and pedido_id = ${pedidoId}::uuid and origem in ('credito', 'estorno')`);
    return paraCentavos(Number((r.rows ?? r)[0]?.s ?? 0));
  }

  /**
   * ANTES DE UM CRÉDITO, na transação dele (PROMO-R1-07): trava o saldo do telefone (a mesma trava do consumo) e, se a data
   * dele já passou, lança o "venceu" — o mesmo da rotina, com o mesmo id. Antes o crédito entrava em cima do saldo vencido e,
   * como o crédito RENOVA a data (mig 355), os R$ 20 que tinham vencido voltavam a valer: R$ 30 disponíveis se o crédito
   * chegava antes da rotina, R$ 10 se depois. A renovação continua para o saldo AINDA válido (decisão 2B: cada crédito renova).
   * O estorno do cancelamento (PROMO-R1-27) e o resgate de pontos por vale (PROMO-R1-29) também começam por aqui: a mesma trava e
   * o vencimento que já devia ter entrado, antes de ler o extrato ou o saldo.
   */
  private async expirarAntesDoCredito(q: any, tenantId: string, tel: string, tipo: string): Promise<void> {
    await q.execute(sql`
      select id from cashback_saldo where tenant_id = ${tenantId} and telefone = ${tel} and tipo = ${tipo} for update`);
    await q.execute(
      CashbackService.lancarVencidos(sql`and s.tenant_id = ${tenantId}::uuid and s.telefone = ${tel} and s.tipo = ${tipo}`),
    );
    // A soma negativa (dívida escondida) sai ANTES do crédito, sob a mesma trava — senão o crédito pagaria a dívida e o cliente
    // não o veria (regra do dono, 07/12/2026). Só na nuvem (ver `lancarZerados`); na loja, a nuvem zera e o "zerado" desce.
    if (!ehServidorLocal())
      await q.execute(
        CashbackService.lancarZerados(sql`and m.tenant_id = ${tenantId}::uuid and m.telefone = ${tel} and m.tipo = ${tipo}`),
      );
  }

  /** O id do "venceu" deste ciclo: a chave do último lançamento positivo (a mesma conta da rotina, em SQL). */
  private async idDaExpiracao(tenantId: string, tel: string, tipo: string): Promise<string | undefined> {
    const [u] = await this.db
      .select({ id: cashbackMovimento.id })
      .from(cashbackMovimento)
      .where(
        and(
          eq(cashbackMovimento.tenantId, tenantId),
          eq(cashbackMovimento.telefone, tel),
          eq(cashbackMovimento.tipo, tipo),
          gt(cashbackMovimento.delta, '0'),
        ),
      )
      .orderBy(desc(cashbackMovimento.criadoEm), desc(cashbackMovimento.id))
      .limit(1);
    return u ? uuidDeChave('cashback-expiracao', tenantId, tel, tipo, u.id) : undefined;
  }

  /**
   * Quanto do CRÉDITO de um pedido já saiu do saldo pelo VENCIMENTO (PROMO-R1-27), em centésimos (centavos no "valor", centésimos
   * de ponto nos "pontos"). Lê o extrato inteiro do telefone e tipo, em ordem, e segue o saldo como o gatilho o soma (mig 274: a
   * soma do extrato, nunca abaixo de zero), repartindo cada saída pelo que entrou, o MAIS ANTIGO primeiro: o resgate e o "venceu"
   * levam o mais antigo; o estorno de um pedido leva primeiro o crédito daquele pedido; a saída maior que o saldo vira dívida, que a
   * entrada seguinte paga antes de virar saldo (é o que a soma faz). O "venceu" leva o saldo inteiro — o que dele era do pedido é a
   * parte vencida, que o estorno do cancelamento não tira de novo.
   */
  static parteVencidaDoCredito(extrato: LancamentoDoExtrato[], pedidoId: string): number {
    return CashbackService.contasDoCreditoDoPedido(extrato, pedidoId).vencida;
  }

  /**
   * A mesma conta dos lotes (acima), com as duas respostas: `vencida` — o que do crédito do pedido saiu pelo "venceu" — e `resta`
   * — o que dele AINDA está no saldo (nem gasto, nem vencido, nem estornado). Regra do dono (07/12/2026): o cashback de um pedido
   * cancelado que o cliente JÁ GASTOU se perde — o estorno tira só o que resta, e o saldo nunca fica devendo. Antes o estorno
   * tirava o crédito inteiro: R$ 10 ganhos e gastos, o pedido cancelado dava −10, a soma do extrato ficava em −10 (o saldo
   * mostra zero, mas é dívida) e os próximos R$ 10 ganhos em outros pedidos sumiam pagando essa dívida. O resgate leva o lote
   * mais antigo (a mesma régua do vencimento): o crédito que um resgate posterior consumiu conta como gasto.
   * Em centésimos (centavos no "valor", centésimos de ponto nos "pontos"). A migration 565 faz esta MESMA conta em SQL para os
   * pedidos cancelados antigos (V74).
   */
  static contasDoCreditoDoPedido(extrato: LancamentoDoExtrato[], pedidoId: string): { vencida: number; resta: number } {
    const lotes: { pedido: string | null; resto: number }[] = [];
    let divida = 0;
    let vencida = 0;
    for (const m of extrato) {
      const d = paraCentavos(Number(m.delta) || 0);
      if (d > 0) {
        const paga = Math.min(d, divida);
        divida -= paga;
        // Só o 'credito' é "do pedido": a devolução do gasto (estorno_devolucao) é saldo comum.
        if (d > paga) lotes.push({ pedido: m.origem === 'credito' ? m.pedidoId ?? null : null, resto: d - paga });
        continue;
      }
      if (d === 0) continue;
      let falta = -d;
      const tirar = (lote: { pedido: string | null; resto: number }) => {
        const t = Math.min(lote.resto, falta);
        lote.resto -= t;
        falta -= t;
        if (m.origem === 'expiracao' && lote.pedido === pedidoId) vencida += t;
      };
      if (m.origem === 'estorno' && m.pedidoId)
        for (const l of lotes) if (falta > 0 && l.resto > 0 && l.pedido === m.pedidoId) tirar(l);
      for (const l of lotes) if (falta > 0 && l.resto > 0) tirar(l);
      divida += falta;
    }
    let resta = 0;
    for (const l of lotes) if (l.pedido === pedidoId) resta += l.resto;
    return { vencida, resta };
  }

  /**
   * As contas do crédito do pedido (`contasDoCreditoDoPedido`) sobre o extrato do telefone e tipo, lido na transação `q` — sempre
   * depois da trava do saldo e do "venceu" (`expirarAntesDoCredito`), a mesma ordem do crédito e do consumo.
   */
  private async contasNoExtrato(q: any, tenantId: string, tel: string, tipo: string, pedidoId: string) {
    const extrato: LancamentoDoExtrato[] = await q
      .select({ delta: cashbackMovimento.delta, origem: cashbackMovimento.origem, pedidoId: cashbackMovimento.pedidoId })
      .from(cashbackMovimento)
      .where(and(eq(cashbackMovimento.tenantId, tenantId), eq(cashbackMovimento.telefone, tel), eq(cashbackMovimento.tipo, tipo)))
      // No empate de horário, o "zerado" primeiro: ele entra na MESMA transação do crédito que o segue (`expirarAntesDoCredito`,
      // o mesmo `now()`) e paga a dívida que já existia — lido depois do crédito, o crédito pagaria a dívida e o estorno do pedido
      // tiraria só o que sobrou dele (ERR-1546; o desempate pelo id sortearia a ordem — ERR-379).
      .orderBy(asc(cashbackMovimento.criadoEm), sql`(${cashbackMovimento.origem} = 'zerado') desc`, asc(cashbackMovimento.id));
    return CashbackService.contasDoCreditoDoPedido(extrato, pedidoId);
  }

  // Pontos por gasto: aplica a faixa que dá MAIS pontos (pacotes completos).
  static pontosPorGasto(regras: any[], total: number): number {
    return CashbackService.pontosPorGastoCentavos(regras, paraCentavos(total));
  }

  /**
   * A mesma conta, com o gasto em CENTAVOS: a faixa também vira centavos e a divisão é de inteiros (PROMO-R1-08, V157). Em
   * float, R$ 23,70 ÷ R$ 7,90 = 2,9999999999999996 e o `Math.floor` dava 2 pontos — 23,70 são três faixas completas.
   */
  private static pontosPorGastoCentavos(regras: any[], totalCent: number): number {
    let best = 0;
    for (const r of regras ?? []) {
      const faixaCent = paraCentavos(Number(r.reais) || 0);
      const pontos = Number(r.pontos) || 0;
      if (faixaCent <= 0) continue;
      const p = Math.floor(Math.max(0, totalCent) / faixaCent) * pontos;
      if (p > best) best = p;
    }
    return best;
  }

  // ===== Gestão (autenticado) =====
  async listarPlanos(tenantId: string) {
    const planos = await this.db
      .select()
      .from(cashbackPlano)
      .where(eq(cashbackPlano.tenantId, tenantId))
      .orderBy(desc(cashbackPlano.criadoEm));
    const ids = planos.map((p) => p.id);
    const valores = ids.length
      ? await this.db
          .select()
          .from(cashbackProdutoValor)
          .where(inArray(cashbackProdutoValor.planoId, ids))
      : [];
    return planos.map((p) => ({
      ...p,
      produtos: valores
        .filter((v) => v.planoId === p.id)
        .map((v) => ({ produtoId: v.produtoId, pontos: v.pontos })),
    }));
  }

  async salvarPlano(tenantId: string, unidadeId: string | null, dto: any) {
    const tipo = dto.tipo === 'pontos' ? 'pontos' : 'valor';
    const vals = {
      tipo,
      ativo: dto.ativo != null ? exigirBooleano(dto.ativo, 'ativo') : true, // V15: "false" em texto não liga o plano
      percentual: tipo === 'valor' ? String(Number(dto.percentual) || 0) : null,
      base: dto.base === 'sem_frete' ? 'sem_frete' : 'total',
      regras: tipo === 'pontos' && Array.isArray(dto.regras)
        ? dto.regras
            .map((r: any) => ({ reais: Number(r.reais) || 0, pontos: Number(r.pontos) || 0 }))
            .filter((r: any) => r.reais > 0 && r.pontos > 0)
        : [],
      prazoResgateDias: dto.prazoResgateDias ? Number(dto.prazoResgateDias) || null : null,
    };
    // Plano NOVO vazio (sem percentual / sem regras) criava um plano ATIVO de 0% (lixo no cadastro).
    // (Plano de pontos vale com regras "R$ → pontos" OU com pontos por produto.)
    const temPontosPorProduto = (dto.produtos ?? []).some((p: any) => p?.produtoId && Number(p.pontos) > 0);
    if (!dto.id && (tipo === 'valor' ? !(Number(vals.percentual) > 0) : !(vals.regras as any[]).length && !temPontosPorProduto))
      throw new BadRequestException(
        tipo === 'valor' ? 'Informe o percentual do cashback.' : 'Informe as regras de pontos ou os pontos por produto.',
      );
    // UM plano valendo por tipo (PROMO-R1-10; decisão do dono, 04/12/2026): ligar um segundo plano do mesmo tipo é recusado com
    // o motivo — a tela avisa antes (`cashback-panel.tsx`). "Valendo" = ativo e na situação 'ativo', a mesma régua do crédito.
    // A trava da empresa serializa dois salvamentos juntos; o que já estiver duplicado (sync, cadastro antigo) não quebra nada:
    // o crédito e a previsão escolhem um só pelo `planosQueValem`.
    return this.db.transaction(async (tx: any) => {
      await tx.execute(sql`select 1 from empresa where id = ${tenantId} for update`);
      let planoId = dto.id;
      let status = 'ativo';
      if (planoId) {
        const [atual] = await tx
          .select({ status: cashbackPlano.status })
          .from(cashbackPlano)
          .where(and(eq(cashbackPlano.id, planoId), eq(cashbackPlano.tenantId, tenantId)));
        if (!atual) throw new NotFoundException('Plano não encontrado.');
        status = atual.status;
      }
      if (vals.ativo && status === 'ativo') {
        const [outro] = await tx
          .select({ id: cashbackPlano.id })
          .from(cashbackPlano)
          .where(
            and(
              eq(cashbackPlano.tenantId, tenantId),
              eq(cashbackPlano.tipo, tipo),
              eq(cashbackPlano.ativo, true),
              eq(cashbackPlano.status, 'ativo'),
              ...(planoId ? [ne(cashbackPlano.id, planoId)] : []),
            ),
          )
          .limit(1);
        if (outro) throw new ConflictException(CashbackService.mensagemDoSegundoPlano(tipo));
      }
      if (planoId) {
        await tx
          .update(cashbackPlano)
          .set(vals)
          .where(and(eq(cashbackPlano.id, planoId), eq(cashbackPlano.tenantId, tenantId)));
      } else {
        const [row] = await tx
          .insert(cashbackPlano)
          .values({ tenantId, unidadeId, status: 'ativo', ...vals })
          .returning();
        planoId = row.id;
      }
      // Valores em pontos por produto (tipo pontos).
      if (tipo === 'pontos') {
        await tx.delete(cashbackProdutoValor).where(eq(cashbackProdutoValor.planoId, planoId));
        const produtos = (dto.produtos ?? []).filter((p: any) => p.produtoId && Number(p.pontos) > 0);
        if (produtos.length) {
          await tx.insert(cashbackProdutoValor).values(
            produtos.map((p: any) => ({
              tenantId,
              planoId,
              produtoId: p.produtoId,
              pontos: Number(p.pontos),
            })),
          );
        }
      }
      return { ok: true, id: planoId };
    });
  }

  /** O motivo da recusa do segundo plano valendo do mesmo tipo (a tela mostra o mesmo texto antes de salvar). */
  static mensagemDoSegundoPlano(tipo: string): string {
    return `Já existe um plano de cashback ${tipo === 'pontos' ? 'em pontos' : 'em valor (R$)'} ativo. Vale um plano de cada tipo por vez: desative ou finalize o outro antes de ativar este.`;
  }

  async removerPlano(tenantId: string, id: string) {
    const [p] = await this.db
      .select({ id: cashbackPlano.id })
      .from(cashbackPlano)
      .where(and(eq(cashbackPlano.id, id), eq(cashbackPlano.tenantId, tenantId)));
    if (!p) throw new NotFoundException('Plano não encontrado.');
    await this.db.delete(cashbackPlano).where(eq(cashbackPlano.id, id));
    return { ok: true };
  }

  async finalizarPlano(tenantId: string, id: string) {
    const [row] = await this.db
      .update(cashbackPlano)
      .set({ status: 'finalizando', ativo: false })
      .where(and(eq(cashbackPlano.id, id), eq(cashbackPlano.tenantId, tenantId)))
      .returning();
    if (!row) throw new NotFoundException('Plano não encontrado.');
    return row;
  }

  // Relatório de resgates (uso de saldo/pontos/vale) por período + cliente.
  async relatorioResgates(tenantId: string, inicio?: string, fim?: string, telefone?: string) {
    const tel = telefoneCadastro(telefone);
    // O período no fuso da operação (PROMO-R1-12, V46): da meia-noite de Brasília do início à do dia seguinte ao fim. Com a
    // faixa de horário da tela, as pontas levam a hora como nas outras abas de Relatórios (D2, REL-R1-06): a hora final entra
    // inteira — o fim é o início do minuto seguinte.
    const periodo = periodoDaTela(inicio, fim);
    const cond = [
      eq(cashbackMovimento.tenantId, tenantId),
      eq(cashbackMovimento.origem, 'resgate'),
      noPeriodoAte(cashbackMovimento.criadoEm, periodo.inicio, periodo.fimExclusivo),
    ];
    if (tel) cond.push(sql`${cashbackMovimento.telefone} like ${'%' + tel + '%'}`);
    const movs = await this.db
      .select()
      .from(cashbackMovimento)
      .where(and(...cond))
      .orderBy(desc(cashbackMovimento.criadoEm))
      .limit(500);
    return movs.map((m) => ({
      id: m.id,
      telefone: m.telefone,
      tipo: m.tipo,
      valor: Math.abs(Number(m.delta)),
      pedidoId: m.pedidoId,
      criadoEm: m.criadoEm,
    }));
  }

  // ===== Motor: crédito na confirmação, estorno no cancelamento =====

  /**
   * A BASE do cashback de um pedido, em centavos — a mesma na previsão, no crédito e no recálculo do pedido alterado: o total
   * SEM a gorjeta (PROMO-R1-09: a gorjeta é repasse ao funcionário, não venda — `common/faturamento.ts`) e, no plano "sem a
   * taxa de entrega", também sem o frete. Antes a gorjeta entrava: R$ 100 de produtos, R$ 10 de frete e R$ 20 de gorjeta
   * davam R$ 13 (e R$ 12 sem frete) num plano de 10%, em vez de R$ 11 (e R$ 10).
   */
  static baseDoCashbackCentavos(plano: any, total: unknown, taxaEntrega?: unknown, gorjeta?: unknown): number {
    const semGorjeta = Math.max(0, paraCentavos(Number(total) || 0) - Math.max(0, paraCentavos(Number(gorjeta) || 0)));
    if (plano.base !== 'sem_frete') return semGorjeta;
    return Math.max(0, semGorjeta - Math.max(0, paraCentavos(Number(taxaEntrega) || 0)));
  }

  /** Quanto um plano credita por um pedido (valor em reais ou pontos) — a MESMA conta do crédito e da previsão. */
  static creditoDoPlano(plano: any, total: unknown, taxaEntrega?: unknown, gorjeta?: unknown): number {
    const baseCent = CashbackService.baseDoCashbackCentavos(plano, total, taxaEntrega, gorjeta);
    if (plano.tipo === 'valor') return paraReais(percentualCentavos(baseCent, Number(plano.percentual) || 0));
    return CashbackService.pontosPorGastoCentavos(plano.regras as any[], baseCent);
  }

  /**
   * Os planos que VALEM num pedido: UM por tipo (PROMO-R1-10; decisão do dono de 04/12/2026, a recomendada) — no "em valor",
   * o de MAIOR percentual; no "em pontos", o que dá mais pontos a este pedido; empate, o mais antigo (e depois o id). A
   * previsão, o crédito e o recálculo do pedido alterado escolhem por aqui. Antes a previsão SOMAVA os planos (5% + 10% =
   * R$ 15 num pedido de R$ 100) e o crédito lançava o primeiro que o banco devolvesse (R$ 5): o cliente via um número e
   * recebia outro. A idempotência continua por tipo e pedido (um crédito de cada tipo por pedido).
   */
  static planosQueValem(planos: any[], total: unknown, taxaEntrega?: unknown, gorjeta?: unknown): any[] {
    const antes = (a: any, b: any) => {
      const ta = new Date(a.criadoEm ?? 0).getTime() || 0;
      const tb = new Date(b.criadoEm ?? 0).getTime() || 0;
      return ta !== tb ? ta < tb : String(a.id) < String(b.id);
    };
    const melhor = new Map<string, { plano: any; peso: number }>();
    for (const plano of planos ?? []) {
      const tipo = plano.tipo === 'pontos' ? 'pontos' : 'valor';
      const peso =
        tipo === 'valor' ? Number(plano.percentual) || 0 : CashbackService.creditoDoPlano(plano, total, taxaEntrega, gorjeta);
      const atual = melhor.get(tipo);
      if (!atual || peso > atual.peso || (peso === atual.peso && antes(plano, atual.plano))) melhor.set(tipo, { plano, peso });
    }
    return [...melhor.values()].map((x) => x.plano);
  }

  /** Os planos valendo da empresa (ativos e na situação 'ativo') — a lista que o `planosQueValem` escolhe. */
  private planosAtivos(tenantId: string, q: any = this.db): Promise<any[]> {
    return q
      .select()
      .from(cashbackPlano)
      .where(and(eq(cashbackPlano.tenantId, tenantId), eq(cashbackPlano.ativo, true), eq(cashbackPlano.status, 'ativo')));
  }

  /**
   * O que o pedido VAI creditar na confirmação (sem gravar nada): o resumo do robô diz "você ganha R$ X de cashback"
   * (Bloco 1b do plano de 31/10/2026) pela mesma conta do `creditarPedido` — a mesma base e o mesmo plano de cada tipo.
   */
  async previsaoDoCredito(tenantId: string, total: number, taxaEntrega = 0, gorjeta = 0): Promise<{ valor: number; pontos: number }> {
    const r = { valor: 0, pontos: 0 };
    for (const plano of CashbackService.planosQueValem(await this.planosAtivos(tenantId), total, taxaEntrega, gorjeta)) {
      const delta = CashbackService.creditoDoPlano(plano, total, taxaEntrega, gorjeta);
      if (delta > 0) r[plano.tipo === 'valor' ? 'valor' : 'pontos'] += delta;
    }
    return { valor: Number(r.valor.toFixed(2)), pontos: r.pontos };
  }

  async creditarPedido(
    tenantId: string,
    dados: {
      telefone?: string;
      clienteId?: string;
      pedidoId: string;
      total: number;
      taxaEntrega?: number;
      /** A gorjeta do pedido (fora da base — PROMO-R1-09): `gorjetaDoDetalhe(pedido.taxasExtrasDetalhe)`. */
      gorjeta?: number;
      desconto?: number;
    },
  ) {
    // O telefone como o CADASTRO guarda (sem o 55), como em todo este serviço: o cliente que digitava "+55 21 9…" no cardápio ganhava
    // o cashback noutra conta, que nem o atendente nem o "Minha conta" leem (24/12/2026, ERR-1916).
    const tel = telefoneCadastro(dados.telefone);
    if (!tel) return;
    const planos = CashbackService.planosQueValem(await this.planosAtivos(tenantId), dados.total, dados.taxaEntrega, dados.gorjeta);
    for (const plano of planos) {
      const delta = CashbackService.creditoDoPlano(plano, dados.total, dados.taxaEntrega, dados.gorjeta);
      if (delta <= 0) continue;
      // Um crédito por tipo, numa transação: a trava do saldo, o "venceu" do saldo que já passou da data (PROMO-R1-07) e o
      // crédito entram juntos — nenhum consumo vê o saldo vencido somado ao crédito novo.
      await this.db.transaction(async (tx: any) => {
        await this.expirarAntesDoCredito(tx, tenantId, tel, plano.tipo);
        // Idempotência: não credita 2x o mesmo pedido no mesmo tipo (conferida já com a trava do saldo).
        const [ja] = await tx
          .select({ id: cashbackMovimento.id })
          .from(cashbackMovimento)
          .where(
            and(
              eq(cashbackMovimento.tenantId, tenantId),
              eq(cashbackMovimento.pedidoId, dados.pedidoId),
              eq(cashbackMovimento.tipo, plano.tipo),
              eq(cashbackMovimento.origem, 'credito'),
            ),
          );
        if (ja) return;
        // A validade renovada sai do GATILHO do extrato (mig 355), o único dono dela (PROMO-R1-46): data do lançamento + prazo do
        // plano, nunca antes da que o saldo já tinha.
        await this.ajustarSaldo(tenantId, tel, dados.clienteId, plano.tipo, delta, 'credito', {
          planoId: plano.id,
          pedidoId: dados.pedidoId,
        }, tx);
      });
    }
  }

  // Resumo do que o cancelamento faz com o cashback — usado para AVISAR o cliente
  // ANTES de cancelar (quando a loja NÃO devolve o gasto, ele perde o saldo usado).
  async resumoEstorno(tenantId: string, pedidoId: string, devolverGasto: boolean) {
    const movs = await this.db
      .select()
      .from(cashbackMovimento)
      .where(and(eq(cashbackMovimento.tenantId, tenantId), eq(cashbackMovimento.pedidoId, pedidoId)));
    // Gasto = soma dos 'resgate' (saldo em R$ usado no pedido); negativo → abs.
    let gastoCent = 0;
    for (const m of movs) {
      if (m.origem === 'resgate' && m.tipo === 'valor') gastoCent += Math.round(-Number(m.delta) * 100);
    }
    const valesUsados = await this.db
      .select({ id: cashbackVale.id, valor: cashbackVale.valor })
      .from(cashbackVale)
      .where(and(eq(cashbackVale.tenantId, tenantId), eq(cashbackVale.pedidoId, pedidoId), eq(cashbackVale.status, 'usado')));
    const gasto = Number((gastoCent / 100).toFixed(2));
    const temPerda = !devolverGasto && (gasto > 0 || valesUsados.length > 0);
    return {
      cashbackGasto: gasto,
      valesUsados: valesUsados.length,
      devolve: devolverGasto,
      // Se a loja não devolve, o cliente perde o que gastou — mensagem para avisar.
      aviso: temPerda
        ? `Ao cancelar este pedido você NÃO recebe de volta o cashback usado` +
          `${gasto > 0 ? ` (R$ ${gasto.toFixed(2)})` : ''}` +
          `${valesUsados.length ? ` e perde ${valesUsados.length} vale(s) resgatado(s)` : ''}.`
        : null,
    };
  }

  // Estorna o cashback de um pedido cancelado.
  //  - GANHO (origem 'credito'): SEMPRE removido (pedido cancelado não gera cashback) — só a parte dele que AINDA está no
  //    saldo: a que JÁ VENCEU o "venceu" tirou (PROMO-R1-27), e a que o cliente JÁ GASTOU se perde (regra do dono, 07/12/2026).
  //  - GASTO (origem 'resgate' + vales): devolvido SÓ se `devolverGasto` (config da loja).
  // Idempotente: reverte o líquido de crédito uma vez; a devolução do gasto é marcada
  // por 'estorno_devolucao' (não repete) e os vales só voltam se ainda estão 'usado'.
  async estornarPedido(
    tenantId: string,
    pedidoId: string,
    telefone?: string,
    devolverGasto = false,
  ) {
    const movs = await this.db
      .select()
      .from(cashbackMovimento)
      .where(
        and(eq(cashbackMovimento.tenantId, tenantId), eq(cashbackMovimento.pedidoId, pedidoId)),
      );
    // Em centésimos (centavos no "valor", centésimos de ponto nos "pontos" — V157): a soma em float não entra na conta.
    const porTipo = new Map<
      string,
      { tel: string; cli: string | null; credito: number; gasto: number; jaDevolvido: boolean }
    >();
    for (const m of movs) {
      const cur =
        porTipo.get(m.tipo) ??
        { tel: m.telefone, cli: m.clienteId ?? null, credito: 0, gasto: 0, jaDevolvido: false };
      if (m.origem === 'credito') cur.credito += paraCentavos(m.delta); // ganho (positivo)
      if (m.origem === 'estorno') cur.credito += paraCentavos(m.delta); // já revertido (negativo)
      if (m.origem === 'resgate') cur.gasto += paraCentavos(m.delta); // gasto (negativo)
      if (m.origem === 'estorno_devolucao') cur.jaDevolvido = true; // já devolvemos antes
      porTipo.set(m.tipo, cur);
    }
    let saldoDevolvido = 0;
    for (const [tipo, info] of porTipo) {
      // Um tipo por transação, sob a trava do saldo (a mesma do crédito e do consumo) e com o "venceu" que já devia ter entrado
      // lançado antes (o mesmo id da rotina — PROMO-R1-07): a parte vencida abaixo vê o vencimento, e nenhum crédito ou
      // consumo entra no meio da conta. Tudo pelo `tx` (V136).
      await this.db.transaction(async (tx: any) => {
        await this.expirarAntesDoCredito(tx, tenantId, info.tel, tipo);
        // O lançamento do estorno tem id TIRADO DO PEDIDO (V42): o servidor da loja e a nuvem podem estornar o mesmo
        // pedido (a loja cancela enquanto a nuvem recebe o "cancelado" do canal), e duas chamadas juntas no mesmo
        // servidor leem o extrato antes de qualquer uma gravar. Com id aleatório, cada uma gravava o seu e, no sincronismo,
        // o cliente perdia o cashback DUAS vezes; com o mesmo id, o segundo lançamento não entra.
        // 1. Remove o que RESTA do crédito ganho no saldo — nem o que dele já venceu (PROMO-R1-27), nem o que o cliente já
        //    gastou (regra do dono, 07/12/2026: o cashback gasto se perde; o saldo nunca fica devendo). Antes o estorno tirava
        //    o crédito inteiro: R$ 10 ganhos e gastos (ou vencidos) e o pedido cancelado davam −10, a soma do extrato ficava em
        //    −10 e os próximos R$ 10 ganhos sumiam pagando a dívida (o saldo mostrava R$ 0).
        if (info.credito > 0) {
          const { vencida, resta } = await this.contasNoExtrato(tx, tenantId, info.tel, tipo, pedidoId);
          const tirar = Math.min(info.credito - vencida, resta);
          if (tirar > 0)
            await this.ajustarSaldo(tenantId, info.tel, info.cli ?? undefined, tipo, -paraReais(tirar), 'estorno', {
              pedidoId,
              id: uuidDeChave('cashback-estorno', tenantId, pedidoId, tipo),
            }, tx);
        }
        // 2. Devolve o gasto (opcional, idempotente): info.gasto é negativo → re-credita.
        if (devolverGasto && info.gasto < 0 && !info.jaDevolvido) {
          const entrou = await this.ajustarSaldo(tenantId, info.tel, info.cli ?? undefined, tipo, paraReais(-info.gasto), 'estorno_devolucao', {
            pedidoId,
            id: uuidDeChave('cashback-estorno-devolucao', tenantId, pedidoId, tipo),
          }, tx);
          if (entrou && tipo === 'valor') saldoDevolvido += paraReais(-info.gasto);
        }
      });
    }
    // 3. Vales usados no pedido voltam a ficar disponíveis (só se devolver o gasto).
    let valesDevolvidos = 0;
    if (devolverGasto) {
      const back = await this.db
        .update(cashbackVale)
        .set({ status: 'disponivel', pedidoId: null })
        .where(
          and(
            eq(cashbackVale.tenantId, tenantId),
            eq(cashbackVale.pedidoId, pedidoId),
            eq(cashbackVale.status, 'usado'),
          ),
        )
        .returning({ id: cashbackVale.id });
      valesDevolvidos = back.length;
    }
    return { saldoDevolvido: Number(saldoDevolvido.toFixed(2)), valesDevolvidos };
  }

  /**
   * PEDIDO ALTERADO (mig 362, decisão 7): o cashback ganho no pedido acompanha o valor novo. O crédito do pedido passa a
   * ser o que o plano daria para o total de agora; a diferença entra como um lançamento com o id tirado da alteração (a
   * mesma alteração não lança duas vezes — V42) — 'credito' quando sobe, 'estorno' quando desce, que é o que o
   * cancelamento soma para devolver. Pedido sem telefone (sem cashback) não lança. Roda na transação da alteração.
   * Devolve o cashback em R$ do pedido antes e depois (o painel mostra "R$ 2,25 → R$ 2,95").
   */
  async ajustarPedidoAlterado(
    q: any,
    tenantId: string,
    d: {
      pedidoId: string;
      alteracaoId: string;
      total: number;
      taxaEntrega: number;
      /** A gorjeta do pedido (fora da base, como no crédito — PROMO-R1-09). */
      gorjeta?: number;
      telefone?: string | null;
      clienteId?: string | null;
    },
  ): Promise<{ antes: number; depois: number }> {
    const movs: any[] = await q
      .select()
      .from(cashbackMovimento)
      .where(and(eq(cashbackMovimento.tenantId, tenantId), eq(cashbackMovimento.pedidoId, d.pedidoId)));
    // O que o pedido creditou até aqui, por tipo (o crédito e os estornos dele — a mesma conta do cancelamento).
    const atual = new Map<string, number>();
    for (const m of movs) if (m.origem === 'credito' || m.origem === 'estorno') atual.set(m.tipo, (atual.get(m.tipo) ?? 0) + Number(m.delta));
    const antes = Number((atual.get('valor') ?? 0).toFixed(2));
    const tel = movs.find((m) => m.origem === 'credito')?.telefone ?? telefoneCadastro(d.telefone);
    if (!tel) return { antes, depois: antes };
    // Um plano por tipo, o MESMO critério do crédito e da previsão (`planosQueValem`), sobre a mesma base (sem gorjeta).
    const planos = CashbackService.planosQueValem(await this.planosAtivos(tenantId, q), d.total, d.taxaEntrega, d.gorjeta);
    let depois = antes;
    for (const plano of planos) {
      const alvo = CashbackService.creditoDoPlano(plano, d.total, d.taxaEntrega, d.gorjeta);
      let delta = plano.tipo === 'valor' ? Number((alvo - (atual.get('valor') ?? 0)).toFixed(2)) : Math.round(alvo - (atual.get(plano.tipo) ?? 0));
      if (delta === 0) continue;
      // O crédito a mais também não ressuscita o saldo vencido (PROMO-R1-07): o "venceu" primeiro, sob a trava, na transação.
      // A trava e o "venceu" valem também para o estorno: ele tira só o que RESTA do crédito do pedido no saldo — o que o cliente
      // já gastou (ou venceu) se perde, e o saldo nunca fica devendo (regra do dono, 07/12/2026; a mesma do cancelamento).
      await this.expirarAntesDoCredito(q, tenantId, tel, plano.tipo);
      if (delta < 0) {
        const { resta } = await this.contasNoExtrato(q, tenantId, tel, plano.tipo, d.pedidoId);
        const cabe = Math.min(paraCentavos(-delta), resta);
        if (cabe <= 0) continue;
        delta = -paraReais(cabe);
      }
      // A validade do crédito a mais sai do gatilho do extrato, como no crédito (PROMO-R1-46).
      const entrou = await this.ajustarSaldo(tenantId, tel, d.clienteId ?? undefined, plano.tipo, delta, delta > 0 ? 'credito' : 'estorno', {
        planoId: plano.id,
        pedidoId: d.pedidoId,
        id: uuidDeChave('cashback-alteracao', tenantId, d.pedidoId, d.alteracaoId, plano.tipo),
      }, q);
      if (entrou && plano.tipo === 'valor') depois = Number((antes + delta).toFixed(2));
    }
    return { antes, depois };
  }

  private async ajustarSaldo(
    tenantId: string,
    tel: string,
    clienteId: string | undefined,
    tipo: string,
    delta: number,
    origem: string,
    extra: { planoId?: string; pedidoId?: string; id?: string } = {},
    q: any = this.db, // a transação de quem chama (a alteração do pedido), ou o banco
  ): Promise<boolean> {
    // O EXTRATO é a verdade. Desde a mig 274 um gatilho recalcula `cashback_saldo` como a
    // soma dos movimentos a cada linha inserida — inclusive a que chega pelo sincronismo,
    // que é como o crédito feito na loja passa a existir para o cliente.
    //
    // ⚠️ Por isso este método NÃO soma mais o delta no saldo: quando ele lesse a linha, o
    // gatilho JÁ teria somado, e o crédito entraria duas vezes. E também NÃO grava mais a
    // validade (PROMO-R1-46): o mesmo gatilho a renova no crédito de plano com prazo (mig 355:
    // data do lançamento + prazo, nunca antes da que o saldo já tinha). Antes este método
    // gravava por cima "hoje + o prazo de AGORA" depois do gatilho: o plano reduzido de 30 para
    // 3 dias encurtava em 27 dias a validade dos R$ 10 já ganhos, e a mesma linha chegando pelo
    // sincronismo dava outra data. Um dono só, a mesma data nos dois lados.
    // Com `id` (o do estorno, tirado do pedido): o mesmo lançamento não entra duas vezes. Devolve se entrou.
    const gravou = await q
      .insert(cashbackMovimento)
      .values({
        ...(extra.id ? { id: extra.id } : {}),
        tenantId,
        telefone: tel,
        clienteId: clienteId ?? null,
        tipo,
        delta: String(delta),
        origem,
        planoId: extra.planoId ?? null,
        pedidoId: extra.pedidoId ?? null,
      })
      .onConflictDoNothing({ target: cashbackMovimento.id })
      .returning({ id: cashbackMovimento.id });
    return gravou.length > 0;
  }

  // Expira saldo vencido (lazy) e devolve o saldo atual por tipo.
  private async saldoTipo(tenantId: string, tel: string, tipo: string): Promise<number> {
    const [row] = await this.db
      .select()
      .from(cashbackSaldo)
      .where(
        and(
          eq(cashbackSaldo.tenantId, tenantId),
          eq(cashbackSaldo.telefone, tel),
          eq(cashbackSaldo.tipo, tipo),
        ),
      );
    if (!row) return 0;
    if (row.expiraEm && new Date(row.expiraEm) < new Date() && Number(row.saldo) > 0) {
      // O mesmo id da rotina de vencimento: se ela (ou outra leitura) já lançou, este não entra.
      const id = await this.idDaExpiracao(tenantId, tel, tipo);
      await this.ajustarSaldo(tenantId, tel, row.clienteId ?? undefined, tipo, -Number(row.saldo), 'expiracao', id ? { id } : {});
      return 0;
    }
    return Number(row.saldo);
  }

  // ===== Público (cardápio) =====
  async saldoCliente(tenantId: string, telefone: string) {
    const tel = telefoneCadastro(telefone);
    if (!tel) return { valor: 0, pontos: 0, vales: [], planos: [] };
    const [valor, pontos] = await Promise.all([
      this.saldoTipo(tenantId, tel, 'valor'),
      this.saldoTipo(tenantId, tel, 'pontos'),
    ]);
    const vales = await this.db
      .select()
      .from(cashbackVale)
      .where(
        and(
          eq(cashbackVale.tenantId, tenantId),
          eq(cashbackVale.telefone, tel),
          eq(cashbackVale.status, 'disponivel'),
        ),
      );
    const planos = await this.planosPublicos(tenantId);
    // Quando o saldo em R$ vence (Sua conta › Benefícios: "Vence em 06/11"; Onda 3). Só com saldo e data no futuro — a
    // data vencida já zerou o saldo na leitura de cima.
    let valorVenceEm: string | null = null;
    if (valor > 0) {
      const [s] = await this.db
        .select({ expiraEm: cashbackSaldo.expiraEm })
        .from(cashbackSaldo)
        .where(and(eq(cashbackSaldo.tenantId, tenantId), eq(cashbackSaldo.telefone, tel), eq(cashbackSaldo.tipo, 'valor')));
      if (s?.expiraEm && new Date(s.expiraEm) > new Date()) valorVenceEm = new Date(s.expiraEm).toISOString();
    }
    return {
      valor,
      valorVenceEm,
      pontos,
      vales: vales.map((v) => ({ id: v.id, descricao: v.descricao, valor: Number(v.valor) })),
      planos,
    };
  }

  async planosPublicos(tenantId: string) {
    const planos = await this.db
      .select()
      .from(cashbackPlano)
      .where(and(eq(cashbackPlano.tenantId, tenantId), eq(cashbackPlano.ativo, true)));
    const ids = planos.map((p) => p.id);
    const valores = ids.length
      ? await this.db
          .select({
            planoId: cashbackProdutoValor.planoId,
            produtoId: cashbackProdutoValor.produtoId,
            pontos: cashbackProdutoValor.pontos,
            nome: produto.nome,
            precoVenda: produto.precoVenda,
            precoCardapio: produto.precoCardapio,
          })
          .from(cashbackProdutoValor)
          .leftJoin(produto, eq(produto.id, cashbackProdutoValor.produtoId))
          .where(inArray(cashbackProdutoValor.planoId, ids))
      : [];
    return planos.map((p) => ({
      id: p.id,
      tipo: p.tipo,
      percentual: p.percentual != null ? Number(p.percentual) : null,
      produtos:
        p.tipo === 'pontos'
          ? valores
              .filter((v) => v.planoId === p.id)
              .map((v) => ({
                produtoId: v.produtoId,
                pontos: v.pontos,
                nome: v.nome,
                // O preço do vale = o do cardápio digital, onde ele é usado (mig 609, P-9; vazio = o do balcão).
                precoVenda: v.precoVenda != null ? precoBaseDoCanal('cardapio', v.precoVenda, v.precoCardapio) : 0,
              }))
          : [],
    }));
  }

  /**
   * A chave da intenção do resgate (V149): opcional — sem ela, cada toque é um resgate. Com ela, o mesmo toque reenviado (a
   * resposta que se perdeu) devolve o vale da 1ª vez. Formato fora da regra → 400 antes de gravar (V158), nunca "sem chave" calado.
   */
  static chaveDoResgate(chave: unknown): string | null {
    if (chave === undefined || chave === null || chave === '') return null;
    if (typeof chave !== 'string' || !/^[A-Za-z0-9_:-]{8,100}$/.test(chave))
      throw new BadRequestException('A chave do resgate é inválida: recarregue a página e tente de novo.');
    return chave;
  }

  /**
   * Cliente troca pontos por um produto → gera um vale (abate no próximo pedido). UMA transação (PROMO-R1-29): a trava do saldo
   * de pontos (a mesma do crédito e do consumo) e o vencimento que já devia ter entrado, a conferência do saldo, o débito dos
   * pontos e o vale entram juntos — antes o débito e o vale eram gravações soltas: a falha ao gravar o vale deixava o cliente sem
   * os 10 pontos e sem o prêmio. O débito tem o id tirado do vale (um só por vale). Com a `chave` (V149), a repetição do mesmo
   * produto devolve o vale da 1ª, sem gastar de novo; com outro produto, 409 com o gravado.
   *
   * A ordem dentro da transação (PROMO-R2-01): a trava do saldo → a intenção JÁ concluída (a mesma chave, deste cliente nesta
   * empresa) → só então a elegibilidade de agora (o plano ativo, o produto no resgate, o preço). Antes o plano ativo era
   * conferido primeiro, fora da transação: o plano desligado depois do 1º resgate respondia 404 "Produto não disponível" ao
   * reenvio da mesma chave, com o vale de R$ 12 já gravado e usável — a resposta perdida não se recuperava (religar o plano
   * devolvia o mesmo vale). A chave inédita com o plano desligado continua recusada (404); a repetição que chega enquanto a 1ª
   * ainda grava espera a trava e acha o vale dela.
   */
  async resgatarProduto(tenantId: string, telefone: string, produtoId: string, chave?: unknown) {
    const tel = telefoneCadastro(telefone);
    if (!tel) throw new BadRequestException('Telefone obrigatório.');
    const chaveOk = CashbackService.chaveDoResgate(chave);
    // O id do vale: da chave da intenção (o mesmo nos dois lados do sincronismo — V42) ou novo.
    const valeId = chaveOk ? uuidDeChave('cashback-vale-resgate', tenantId, tel, chaveOk) : randomUUID();
    return this.db.transaction(async (tx: any) => {
      await this.expirarAntesDoCredito(tx, tenantId, tel, 'pontos');
      if (chaveOk) {
        const [ja] = await tx
          .select()
          .from(cashbackVale)
          .where(and(eq(cashbackVale.id, valeId), eq(cashbackVale.tenantId, tenantId), eq(cashbackVale.telefone, tel)));
        if (ja) {
          if (ja.produtoId !== produtoId)
            throw new ConflictException({
              statusCode: 409,
              code: 'RESGATE_JA_FEITO',
              message: `Este resgate já foi feito com outro produto (${ja.descricao ?? 'Produto'}). Confira os seus vales e resgate de novo se quiser outro.`,
              details: { valeId: ja.id, produtoId: ja.produtoId, descricao: ja.descricao, valor: Number(ja.valor) },
            });
          return { ok: true, valeId: ja.id };
        }
      }
      // A elegibilidade de agora — só para o resgate NOVO (a intenção concluída já voltou acima).
      const [pv] = await tx
        .select({
          pontos: cashbackProdutoValor.pontos,
          precoVenda: produto.precoVenda,
          precoCardapio: produto.precoCardapio,
          nome: produto.nome,
        })
        .from(cashbackProdutoValor)
        .leftJoin(produto, eq(produto.id, cashbackProdutoValor.produtoId))
        .innerJoin(cashbackPlano, eq(cashbackPlano.id, cashbackProdutoValor.planoId))
        .where(
          and(
            eq(cashbackProdutoValor.tenantId, tenantId),
            eq(cashbackProdutoValor.produtoId, produtoId),
            eq(cashbackPlano.ativo, true),
          ),
        );
      if (!pv) throw new NotFoundException('Produto não disponível para resgate.');
      const r: any = await tx.execute(sql`
        select coalesce(sum(saldo), 0) as s from cashback_saldo where tenant_id = ${tenantId} and telefone = ${tel} and tipo = 'pontos'`);
      const saldo = Number((r.rows ?? r)[0]?.s ?? 0);
      if (saldo < pv.pontos) throw new BadRequestException('Pontos insuficientes.');
      const debitou = await this.ajustarSaldo(tenantId, tel, undefined, 'pontos', -pv.pontos, 'resgate', {
        id: uuidDeChave('cashback-resgate-vale', tenantId, valeId),
      }, tx);
      // O débito deste vale já estava no extrato (chegou pelo sincronismo antes do vale): não gasta de novo nem cria outro.
      if (!debitou) throw new ConflictException('Este resgate já foi registrado. Confira os seus vales em instantes.');
      const [vale] = await tx
        .insert(cashbackVale)
        .values({
          id: valeId,
          tenantId,
          telefone: tel,
          produtoId,
          descricao: pv.nome ?? 'Produto',
          // O valor do vale = o preço do produto no cardápio digital, onde o vale é usado (mig 609, P-9; vazio = o do balcão) — o
          // mesmo que `planosPublicos` mostra.
          valor: String(pv.precoVenda != null ? precoBaseDoCanal('cardapio', pv.precoVenda, pv.precoCardapio) : 0),
        })
        .returning();
      return { ok: true, valeId: vale.id };
    });
  }

  // ===== Checkout: aplica saldo (valor) + vales (produto) automaticamente =====
  /**
   * O cashback que entra num pedido de base `subtotal` (o que sobra depois do cupom e do prêmio): SÓ os vales necessários,
   * com quanto cada um abateu, e o saldo em R$ — a conta e a ordem estão em `cashbackDoPedido` (PROMO-R1-28). Os ids de
   * `vales` são exatamente os que o `consumir` marca como usados; vale que não abateu nada fica com o cliente.
   */
  async avaliarDescontos(tenantId: string, telefone: string, subtotal: number): Promise<CashbackDoPedido> {
    const tel = telefoneCadastro(telefone);
    if (!tel) return { saldoUsado: 0, vales: [], desconto: 0 };
    const vales = await this.db
      .select({ id: cashbackVale.id, descricao: cashbackVale.descricao, valor: cashbackVale.valor, criadoEm: cashbackVale.criadoEm })
      .from(cashbackVale)
      .where(
        and(
          eq(cashbackVale.tenantId, tenantId),
          eq(cashbackVale.telefone, tel),
          eq(cashbackVale.status, 'disponivel'),
        ),
      );
    const saldo = await this.saldoTipo(tenantId, tel, 'valor');
    return cashbackDoPedido(paraCentavos(Number(subtotal) || 0), vales, paraCentavos(saldo));
  }

  // Consome saldo/vales após o pedido criado.
  /**
   * Consome o cashback do pedido e diz se conseguiu TUDO (CAR-B-05 da revisão de 25/11/2026). Antes o desconto entrava no pedido
   * e o consumo vinha depois, sem conferir: dois carrinhos juntos usavam o mesmo saldo (ou o mesmo vale) e os dois saíam com o
   * desconto. Agora, na transação de quem chama (`tx`): o saldo do telefone é TRAVADO e conferido antes do débito, o débito tem id
   * fixo por pedido (não entra duas vezes) e os vales só contam se TODOS mudaram de 'disponivel' para 'usado'. `false` = faltou
   * alguma coisa — quem chama desfaz a transação inteira.
   */
  async consumir(
    tenantId: string,
    telefone: string,
    pedidoId: string,
    saldoUsado: number,
    valeIds: string[],
    tx: any = this.db,
  ): Promise<boolean> {
    const tel = telefoneCadastro(telefone);
    const pedeSaldo = saldoUsado > 0;
    const pedeVales = !!valeIds?.length;
    if (!pedeSaldo && !pedeVales) return true;
    if (!tel) return false;
    if (pedeSaldo) {
      await tx.execute(sql`
        select id from cashback_saldo where tenant_id = ${tenantId} and telefone = ${tel} and tipo = 'valor' for update`);
      const r: any = await tx.execute(sql`
        select coalesce(sum(saldo), 0) as s from cashback_saldo where tenant_id = ${tenantId} and telefone = ${tel} and tipo = 'valor'`);
      const disponivel = Number((r.rows ?? r)[0]?.s ?? 0);
      if (disponivel + 1e-9 < saldoUsado) return false;
      const gravou = await this.ajustarSaldo(
        tenantId, tel, undefined, 'valor', -saldoUsado, 'resgate',
        { pedidoId, id: uuidDeChave('cashback-resgate', pedidoId) }, tx,
      );
      if (!gravou) return false;
    }
    if (pedeVales) {
      const usados = await tx
        .update(cashbackVale)
        .set({ status: 'usado', pedidoId })
        .where(
          and(
            eq(cashbackVale.tenantId, tenantId),
            eq(cashbackVale.telefone, tel),
            inArray(cashbackVale.id, valeIds),
            eq(cashbackVale.status, 'disponivel'),
          ),
        )
        .returning({ id: cashbackVale.id });
      if (usados.length !== new Set(valeIds).size) return false;
    }
    return true;
  }
}
