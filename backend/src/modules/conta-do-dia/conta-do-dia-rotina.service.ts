import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { hojeISO, somarDias } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import { ehServidorLocal } from '../../common/modo';
import { PONTO_OFICIAL_LEITURA, PONTO_SEM_RELOGIO, type PontoOficialLeitura } from '../../common/ponto-oficial-leitura';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { emPartes } from '../convocacao/oferta.service';
import { refazerConta } from './calculo-da-conta';
import { linhas } from './conta-lida';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A ROTINA DA CONTA DO DIA (frente 3 da contratação, fase 8; mig 591). A cada 5 minutos: (1) nasce a conta de cada convocação
// aceita cujo turno acabou há 30 minutos ou mais; (2) as contas na vez (`proxima_leitura_em`) relêem o ponto — a que espera, a que
// tem marcação faltando, a que ainda não foi paga e, por 35 dias, a paga (só para dizer que as marcações mudaram depois).
//
// Cada conta numa transação curta e sua: a falha de uma não para as outras, e a próxima leitura é SEMPRE regravada (V84) — a que
// não dá para calcular agora sai da frente da fila. Várias réplicas: `skip locked`. O "agora" é o do banco (V144).

/** Quanto depois do fim do turno a conta nasce: a tolerância do art. 58 e uma volta do leitor da Secullum [proposta]. */
export const ESPERA_DEPOIS_DO_TURNO_MIN = 30;
/** Até quantos dias para trás a rotina procura convocação aceita sem conta. */
const DIAS_PARA_TRAS = 40;
const LOTE = 200;
/** Lotes numa volta (o resto fica para a volta seguinte). */
const LOTES_POR_VOLTA = 10;
const CONTAS_AO_MESMO_TEMPO = 4;

export interface VoltaDasContas {
  nascidas: number;
  lidas: number;
  gravadas: number;
  falhas: number;
}

@Injectable()
export class ContaDoDiaRotinaService {
  private readonly log = new Logger('ContaDoDiaRotina');
  private readonly ponto: PontoOficialLeitura;
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() @Inject(PONTO_OFICIAL_LEITURA) ponto?: PontoOficialLeitura,
  ) {
    this.ponto = ponto ?? PONTO_SEM_RELOGIO;
  }

  // ONDE RODA: só na nuvem (as contas são @cloud-only, mig 591).
  @Cron('0 */5 * * * *', { timeZone: 'America/Sao_Paulo' })
  async rodar(): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      const r = await this.umaVolta();
      if (r.nascidas || r.gravadas || r.falhas)
        this.log.log(`Contas do dia: ${r.nascidas} novas, ${r.gravadas} refeitas de ${r.lidas} lidas${r.falhas ? `, ${r.falhas} com falha` : ''}.`);
    } catch (e: any) {
      // Banco sem a 591 (a migration ainda não entrou): nada a fazer, sem barulho.
      const code = e?.code ?? e?.cause?.code;
      if (code === '42P01' || code === '42703') return;
      this.log.error(`A rotina das contas do dia falhou: ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}`, e?.stack);
    } finally {
      this.rodando = false;
    }
  }

  /** Uma volta inteira (exposta para o teste). `soDaEmpresa` é só do teste (V32). */
  async umaVolta(soDaEmpresa?: string): Promise<VoltaDasContas> {
    const volta: VoltaDasContas = { nascidas: 0, lidas: 0, gravadas: 0, falhas: 0 };
    if (ehServidorLocal()) return volta;
    volta.nascidas = await this.nascer(soDaEmpresa);
    for (let i = 0; i < LOTES_POR_VOLTA; i++) {
      const vez = linhas(
        await this.db.execute(sql`
          select convocacao_id::text as id, tenant_id::text as tenant_id from conta_do_dia
           where proxima_leitura_em <= now() ${soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``}
           order by proxima_leitura_em, id
           limit ${LOTE}`),
      );
      const r = await emPartes(vez, CONTAS_AO_MESMO_TEMPO, (c) => this.umaConta(String(c.tenant_id), String(c.id)));
      volta.lidas += r.length;
      volta.gravadas += r.filter((x) => x === 'gravou').length;
      volta.falhas += r.filter((x) => x === 'falhou').length;
      if (vez.length < LOTE) break;
    }
    return volta;
  }

  /**
   * A conta de cada convocação aceita cujo turno acabou, numa instrução só. O fim do turno é na parede da LOJA: o fuso gravado é
   * texto livre, então só entra no SQL o conferido (o inválido vale o da operação). A 2ª vez não duplica (`on conflict`).
   */
  private async nascer(soDaEmpresa?: string): Promise<number> {
    const desde = somarDias(hojeISO(), -DIAS_PARA_TRAS);
    const daEmpresa = soDaEmpresa ? sql`and c.tenant_id = ${soDaEmpresa}::uuid` : sql``;
    const semConta = sql`
      c.situacao = 'aceita' and c.data >= ${desde}::date ${daEmpresa}
      and not exists (select 1 from conta_do_dia cd where cd.convocacao_id = c.id)`;
    const fusos = linhas(
      await this.db.execute(sql`
        select distinct coalesce(u.timezone, '') as fuso
          from convocacao c join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
         where ${semConta}`),
    ).map((x) => String(x.fuso));
    if (!fusos.length) return 0;
    const crus = sql.join(fusos.map((f) => sql`${f}`), sql`, `);
    const validos = sql.join(fusos.map((f) => sql`${fusoValido(f)}`), sql`, `);
    const r = linhas(
      await this.db.execute(sql`
        insert into conta_do_dia (tenant_id, unidade_id, convocacao_id, colaborador_id, tipo, data, situacao, proxima_leitura_em)
        select c.tenant_id, c.unidade_id, c.id, c.colaborador_id, 'turno', c.data, 'esperando_ponto', now()
          from convocacao c
          join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
          join unnest(array[${crus}]::text[], array[${validos}]::text[]) as z(cru, fuso) on z.cru = coalesce(u.timezone, '')
         where ${semConta}
           and ((c.data + c.hora_fim + case when c.hora_fim <= c.hora_inicio then interval '1 day' else interval '0' end)
                at time zone z.fuso) <= now() - make_interval(mins => ${ESPERA_DEPOIS_DO_TURNO_MIN}::int)
        on conflict (convocacao_id) do nothing
        returning id`),
    );
    return r.length;
  }

  /** Uma conta da vez. A falha vira log e a próxima tentativa em 15 minutos: não para a volta nem volta para a frente da fila. */
  private async umaConta(tenantId: string, convocacaoId: string): Promise<'gravou' | 'igual' | 'em_uso' | 'sem_conta' | 'falhou'> {
    try {
      return await refazerConta(this.db, this.ponto, tenantId, convocacaoId, { daRotina: true });
    } catch (e: any) {
      this.log.warn(`a conta da convocação ${convocacaoId} não se refez: ${String(e?.code ?? '')} ${String(e?.message ?? e).slice(0, 200)}`);
      await this.db
        .execute(sql`
          update conta_do_dia set proxima_leitura_em = now() + interval '15 minutes'
           where convocacao_id = ${convocacaoId}::uuid and tenant_id = ${tenantId}::uuid`)
        .catch((x: any) => this.log.warn(`a próxima leitura da conta ${convocacaoId} não foi marcada: ${String(x?.code ?? x?.message ?? x).slice(0, 200)}`));
      return 'falhou';
    }
  }
}
