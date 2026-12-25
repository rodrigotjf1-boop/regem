import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { dataNoFuso } from '../../common/data';
import { enviarEmail } from '../../common/mailer';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { linhasDe } from './conciliacao.fontes';
import { CANAIS, conciliacaoDisponivel } from './conciliacao.regras';
import { DIFERENCAS, emailDoResumo, ESPERAS_MIN, type ResumoDoMes } from './conciliacao.resumo';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Quantos resumos saem em cada volta. */
const POR_VOLTA = 5;

/**
 * O RESUMO DO MÊS FECHADO À CONTABILIDADE (CN-18): o único dado da conciliação que sai do Regem, por e-mail, só com os totais, e só ao
 * endereço que o presidente confirmou com o PIN. O fechamento deixa o pedido gravado; esta fila o manda depois, fora da transação dele
 * (V167). O que não saiu espera e tenta de novo; reabrir o mês ou desligar o resumo tira o pedido da fila.
 */
@Injectable()
export class ConciliacaoResumoService {
  private readonly logger = new Logger('ConciliacaoResumo');
  private rodando = false;

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // ONDE RODA: só na nuvem (as tabelas são só nuvem, mig 619; a guarda abaixo é a mesma da tela e das portas, e sai cedo no servidor da
  // loja e sem `CONCILIACAO=1`). A cada minuto; a espera entre as tentativas é a hora gravada na linha, e o deploy não a recomeça (V104).
  @Cron('25 * * * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (!conciliacaoDisponivel() || this.rodando) return;
    this.rodando = true;
    try {
      await this.volta();
    } catch (e: any) {
      const code = e?.code ?? e?.cause?.code;
      if (code === '42P01' || code === '42703') return; // o banco sem a 619 ainda
      this.logger.error(`a fila dos resumos à contabilidade falhou: ${code ? `[${code}] ` : ''}${String(e?.message ?? e).slice(0, 200)}`);
    } finally {
      this.rodando = false;
    }
  }

  /** Manda os que estão na hora. `soDaEmpresa` e `enviar` são do teste. */
  async volta(soDaEmpresa?: string, enviar?: typeof enviarEmail): Promise<{ sairam: number; ficaram: number }> {
    const r = { sairam: 0, ficaram: 0 };
    // Sem a chave do e-mail nada sai: o pedido fica na fila, e nenhuma tentativa se gasta.
    if (!enviar && !process.env.RESEND_API_KEY?.trim()) return r;
    for (const p of await this.pegar(soDaEmpresa)) {
      try {
        const e = emailDoResumo(await this.montar(p));
        if (await (enviar ?? enviarEmail)(p.para, e.assunto, e.html, e.texto)) {
          await this.db.execute(sql`update conciliacao_fechamento set resumo_em = clock_timestamp() where id = ${p.id}::uuid and tenant_id = ${p.tenantId}::uuid`);
          r.sairam++;
          continue;
        }
      } catch (e: any) {
        this.logger.warn(`o resumo do fechamento ${p.id} não saiu: ${String(e?.message ?? e).slice(0, 200)}`);
      }
      r.ficaram++;
    }
    return r;
  }

  /** Reserva a vez de cada um numa gravação condicional (V151), já com o endereço que vale agora: outro processo não manda o mesmo. */
  private async pegar(soDaEmpresa?: string): Promise<{ id: string; tenantId: string; para: string }[]> {
    const esperas = `{${ESPERAS_MIN.join(',')}}`;
    return linhasDe(
      await this.db.execute(sql`
        with vez as (
          select f.id, c.resumo_email
            from conciliacao_fechamento f
            join conciliacao_config c on c.tenant_id = f.tenant_id and c.resumo_contadora
            join empresa e on e.id = f.tenant_id and e.deleted_at is null
           where f.resumo_para is not null and f.resumo_em is null and f.reaberto_em is null
             and f.resumo_tentativas < ${ESPERAS_MIN.length}
             and (f.resumo_tentado_em is null or f.resumo_tentado_em <= now() - make_interval(mins => (${esperas}::int[])[f.resumo_tentativas + 1]))
             ${soDaEmpresa ? sql`and f.tenant_id = ${soDaEmpresa}::uuid` : sql``}
           order by f.fechado_em, f.id
           limit ${POR_VOLTA}
           for update of f skip locked)
        update conciliacao_fechamento f
           set resumo_para = vez.resumo_email, resumo_tentativas = f.resumo_tentativas + 1, resumo_tentado_em = clock_timestamp()
          from vez
         where f.id = vez.id
        returning f.id::text as id, f.tenant_id::text as "tenantId", f.resumo_para as para`),
    );
  }

  /** Os totais, da cópia guardada no fechamento. A diferença que a pessoa aceitou vai pelo tipo, sem o motivo que ela escreveu. */
  private async montar({ id, tenantId }: { id: string; tenantId: string }): Promise<ResumoDoMes> {
    const f = linhasDe(
      await this.db.execute(sql`
        select e.nome, to_char(f.mes, 'YYYY-MM') as mes, f.fechado_em, f.recebiveis, f.devia_centavos, f.caiu_centavos,
               (select max(a.resumo_em) from conciliacao_fechamento a where a.tenant_id = f.tenant_id and a.mes = f.mes and a.id <> f.id) as antes_em
          from conciliacao_fechamento f
          join empresa e on e.id = f.tenant_id
         where f.id = ${id}::uuid and f.tenant_id = ${tenantId}::uuid`),
    )[0];
    const canais = linhasDe(
      await this.db.execute(sql`
        select canal, sum(devia_centavos)::bigint as devia, sum(caiu_centavos)::bigint as caiu
          from conciliacao_fechamento_item
         where fechamento_id = ${id}::uuid and tenant_id = ${tenantId}::uuid and conta
         group by canal`),
    );
    const difs = linhasDe(
      await this.db.execute(sql`
        select coalesce(a.tipo, d.x->>'tipo') as tipo, count(*)::int as quantas, sum((d.x->>'centavos')::bigint)::bigint as centavos
          from conciliacao_fechamento_item i
         cross join lateral jsonb_array_elements(i.linha->'recebivel'->'debitos') as d(x)
          left join conciliacao_ajuste a on a.id = (d.x->>'ajusteId')::uuid and a.tenant_id = i.tenant_id
         where i.fechamento_id = ${id}::uuid and i.tenant_id = ${tenantId}::uuid and i.conta
         group by 1`),
    );
    const dia = (v: unknown) => dataNoFuso(new Date(v as string));
    return {
      empresa: String(f.nome ?? ''),
      mes: f.mes,
      fechadoEm: dia(f.fechado_em),
      recebiveis: Number(f.recebiveis),
      deviaCentavos: Number(f.devia_centavos),
      caiuCentavos: Number(f.caiu_centavos),
      canais: CANAIS.flatMap((canal) => canais.filter((c) => c.canal === canal).map((c) => ({ canal, deviaCentavos: Number(c.devia), caiuCentavos: Number(c.caiu) }))),
      diferencas: DIFERENCAS.flatMap((tipo) => difs.filter((d) => d.tipo === tipo).map((d) => ({ tipo, quantas: Number(d.quantas), centavos: Number(d.centavos) }))),
      noLugarDo: f.antes_em ? dia(f.antes_em) : null,
    };
  }
}
