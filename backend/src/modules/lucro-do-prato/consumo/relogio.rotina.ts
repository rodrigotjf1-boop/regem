import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { dataNoFuso } from '../../../common/data';
import { lucroDoPratoLigado } from '../../../common/lucro-do-prato';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { somarMeses } from '../../vencimento-regras/vencimento-regras';
import { linhas, semOsDados, semTabela } from '../lucro.comum';
import { lerContas } from './contas.leitura';
import { mudouPorDia, passou } from './tela-do-consumo';

/** Só a conta que acabou de ser lida pede as fotos; e a de um mês antigo, guardada agora, não diz nada da água de hoje. */
const DIAS_DA_LEITURA = 35;
const MESES_DA_CONTA = 3;
/** "Pedir toda semana, mesmo sem a conta subir". */
const DIAS_DA_SEMANA = 7;

export interface VoltaDoRelogio {
  pelaConta: number;
  daSemana: number;
  falharam: number;
}

/**
 * QUANDO PEDIR AS DUAS FOTOS DO RELÓGIO DA ÁGUA (LP-13): quando a conta de água que chegou subiu mais que o ajuste, por dia, contra a de comparar; e
 * toda semana, na empresa que ligou o ajuste. Um pedido por conta de cada loja, e um aberto por vez: os índices únicos seguram a volta repetida e a
 * réplica a mais. A loja que já mediu uma noite depois de a conta chegar não é chamada de novo.
 */
@Injectable()
export class RelogioRotina {
  private readonly log = new Logger('RelogioDaAgua');
  private rodando = false;
  /** A conta de cada loja que já foi conferida, com o ajuste daquele momento: a que não subiu não se refaz a cada volta. */
  private readonly conferidas = new Map<string, string>();

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // ONDE RODA: só na nuvem — as contas lidas e os pedidos (migs 617 e 659) são só dela, e a chave é sempre "não" no servidor da loja.
  @Interval(5 * 60_000)
  async rodar(): Promise<void> {
    if (!lucroDoPratoLigado() || this.rodando) return;
    this.rodando = true;
    try {
      const v = await this.volta();
      if (v.pelaConta || v.daSemana || v.falharam) this.log.log(`Relógio da água: ${v.pelaConta} pedido(s) pela conta, ${v.daSemana} da semana, ${v.falharam} loja(s) que falhou(falharam).`);
    } catch (e) {
      if (semTabela(e)) return; // o banco sem a 659 ainda
      this.log.error(`A volta do relógio da água falhou: ${semOsDados(e)}`);
    } finally {
      this.rodando = false;
    }
  }

  /** Uma volta. `soDaEmpresa`: só no teste (V32). */
  async volta(agora = new Date(), soDaEmpresa?: string): Promise<VoltaDoRelogio> {
    const conta: VoltaDoRelogio = { pelaConta: 0, daSemana: 0, falharam: 0 };
    const hoje = dataNoFuso(agora);
    const da = soDaEmpresa ? sql`and l.tenant_id = ${soDaEmpresa}::uuid` : sql``;
    const novas = linhas(
      await this.db.execute(sql`
        select distinct on (c.unidade_id) c.tenant_id::text as tenant, c.unidade_id::text as loja, coalesce(a.consumo_acima, 20) as acima,
               c.mes::text || ' ' || extract(epoch from c.atualizado_em)::text || ' ' || coalesce(a.consumo_acima, 20)::text as marca
          from vencimento_consumo c
          join unidade l on l.id = c.unidade_id and l.tenant_id = c.tenant_id and l.deleted_at is null
          join empresa t on t.id = c.tenant_id and t.deleted_at is null
          left join lucro_ajuste a on a.tenant_id = c.tenant_id
         where c.tipo = 'agua' and c.mes >= ${somarMeses(`${hoje.slice(0, 7)}-01`, -MESES_DA_CONTA)}::date
           and c.atualizado_em >= ${new Date(agora.getTime() - DIAS_DA_LEITURA * 86_400_000).toISOString()}::timestamptz ${da}
           and not exists (select 1 from lucro_relogio r where r.unidade_id = c.unidade_id
                              and ((r.motivo = 'conta' and r.mes = c.mes) or r.situacao = 'aberto' or (r.situacao = 'feito' and r.abriu_em >= c.criado_em)))
         order by c.unidade_id, c.mes desc`),
    );
    for (const l of novas) {
      if (this.conferidas.get(l.loja) === l.marca) continue;
      try {
        conta.pelaConta += await this.pelaConta(l.tenant, l.loja, Number(l.acima), agora, hoje);
        this.conferidas.set(l.loja, l.marca);
      } catch (e) {
        if (semTabela(e)) throw e;
        conta.falharam++;
        this.log.warn(`${l.loja}: ${semOsDados(e)}`);
      }
    }
    conta.daSemana = linhas(
      await this.db.execute(sql`
        insert into lucro_relogio (tenant_id, unidade_id, motivo, dia, pedido_em)
        select l.tenant_id, l.id, 'semana', ${hoje}::date, ${agora.toISOString()}::timestamptz
          from lucro_ajuste a
          join unidade l on l.tenant_id = a.tenant_id and l.deleted_at is null
          join empresa t on t.id = a.tenant_id and t.deleted_at is null
         where a.agua_semanal ${da}
           and not exists (select 1 from lucro_relogio r
                            where r.unidade_id = l.id and (r.situacao = 'aberto' or r.pedido_em > ${new Date(agora.getTime() - DIAS_DA_SEMANA * 86_400_000).toISOString()}::timestamptz))
        on conflict do nothing returning id`),
    ).length;
    return conta;
  }

  private async pelaConta(tenantId: string, unidadeId: string, acima: number, agora: Date, hoje: string): Promise<number> {
    const m = mudouPorDia(await lerContas(this.db, tenantId, [unidadeId], hoje, sql``, 'agua'));
    if (!m || !passou(m.mudouDecimos, acima)) return 0;
    return linhas(
      await this.db.execute(sql`
        insert into lucro_relogio (tenant_id, unidade_id, motivo, mes, dia, pedido_em)
        values (${tenantId}::uuid, ${unidadeId}::uuid, 'conta', ${m.agora.mes}::date, ${hoje}::date, ${agora.toISOString()}::timestamptz)
        on conflict do nothing returning id`),
    ).length;
  }
}
