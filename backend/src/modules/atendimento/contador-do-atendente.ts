import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { sql, type SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import { FUSO_SQL, instanteDe } from '../../common/fuso-sql';
import { dataNoFuso } from '../../common/data';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CONTADOR DIÁRIO DO ATENDENTE (Q1b, fase D2 — DS-4 do `mockups/regem-desempenho-atendente.html`; mig 544, só nuvem). As
// respostas do motor do Regem ficam 30 dias (`atendente_resposta`) e sem loja; o contador guarda, por DIA (no fuso da operação),
// empresa, LOJA e CANAL, o que os Números do atendente precisam para qualquer período: as conversas (clientes distintos no dia —
// DS-2), as respostas, as falhas, os áudios recebidos e o tempo de cada resposta (a lista, para a mediana e os 90% exatos). Sem
// texto e sem telefone de cliente.
//  • Quem grava é ESTA rotina, na nuvem, a cada 5 minutos (V104: volta curta, não depende do deploy): RECALCULA hoje e ontem de
//    todas as empresas num comando só (set-based) e regrava a linha (a chave única) — idempotente, duas rotinas ao mesmo tempo dão
//    o mesmo resultado. O dia de ontem cobre a resposta que terminou depois da meia-noite. A primeira volta de cada processo
//    reconta os 30 dias que as respostas guardam (`DIAS_DA_PRIMEIRA_VOLTA`).
//  • A loja sai pelo cardápio da conversa (o token que a mensagem leva → `cardapio_config.unidade_id`); sem ele, sem loja.
//  • 13 meses: a mesma volta apaga o que passou.

/** Quantos dias para trás cada volta recalcula (hoje e ontem). */
export const DIAS_RECALCULADOS = 2;
/**
 * A PRIMEIRA volta de cada processo recalcula tudo o que as respostas ainda guardam (30 dias). O contador nasceu em 02/12/2026 e
 * só recalculava hoje e ontem: os dias de antes ficaram sem linha, e o uso por empresa no Console somava as conversas de 2 dias
 * contra os casos da semana inteira ("resolveu sozinho 0%" — ERR-1211). Recontar na subida também cobre o dia que um processo
 * parado perdeu.
 */
export const DIAS_DA_PRIMEIRA_VOLTA = 30;
/** O que se guarda (DS-4). */
export const MESES_GUARDADOS = 13;
const SEM_LOJA = '00000000-0000-0000-0000-000000000000';

/** O canal da resposta pela mensagem que o atendente recebeu (o chat do iFood e da 99 pela ponte, o Direct, o WhatsApp). */
export const canalDaRespostaSql: SQL = sql.raw(`case
  when r.msg ->> 'plataforma' in ('ifood', '99') then r.msg ->> 'plataforma'
  when r.msg ->> 'provedor' in ('instagram', 'messenger') then r.msg ->> 'provedor'
  else 'whatsapp' end`);

/** O primeiro dia recalculado (no fuso da operação), `dias` para trás contando hoje. */
export function primeiroDiaRecalculado(agora: Date, dias = DIAS_RECALCULADOS): string {
  return dataNoFuso(new Date(agora.getTime() - (Math.max(1, dias) - 1) * 86_400_000));
}

/**
 * Recalcula o contador a partir de `desde` (o dia, no fuso da operação) — de todas as empresas, ou só de uma (o teste: V32, a
 * rotina de todas as empresas nasce com `soDaEmpresa`). Devolve quantas linhas gravou.
 */
export async function recalcularContador(db: DrizzleDB, desde: string, o: { soDaEmpresa?: string } = {}): Promise<number> {
  const empresa = o.soDaEmpresa ? sql` and r.tenant_id = ${o.soDaEmpresa}::uuid` : sql``;
  const r: any = await db.execute(sql`
    with r as (
      select r.tenant_id,
             cc.unidade_id,
             ${canalDaRespostaSql} as canal,
             (r.criado_em at time zone ${FUSO_SQL})::date as dia,
             r.conversa,
             r.situacao,
             r.msg ->> 'tipo' as tipo,
             case when r.situacao = 'respondida' and r.respondida_em is not null
                  then greatest(0, round(extract(epoch from (r.respondida_em - r.criado_em))))::int end as seg
        from atendente_resposta r
        left join cardapio_config cc on cc.tenant_id = r.tenant_id and cc.token = r.msg ->> 'cardapioToken'
       where r.criado_em >= ${instanteDe(desde)}${empresa}
    )
    insert into atendente_dia (tenant_id, unidade_id, canal, dia, conversas, respondidas, falhas, audios_recebidos, segundos, atualizado_em)
    select tenant_id, unidade_id, canal, dia,
           count(distinct conversa)::int,
           (count(*) filter (where situacao = 'respondida'))::int,
           (count(*) filter (where situacao = 'falhou'))::int,
           (count(*) filter (where tipo = 'audio'))::int,
           coalesce(array_agg(seg order by seg) filter (where seg is not null), '{}'::int[]),
           now()
      from r
     group by tenant_id, unidade_id, canal, dia
    on conflict (tenant_id, (coalesce(unidade_id, ${SEM_LOJA}::uuid)), canal, dia)
    do update set conversas = excluded.conversas, respondidas = excluded.respondidas, falhas = excluded.falhas,
                  audios_recebidos = excluded.audios_recebidos, segundos = excluded.segundos, atualizado_em = now()
    returning 1`);
  return (r?.rows ?? r ?? []).length;
}

/** Apaga o que passou de 13 meses (V46: o dia pelo fuso da operação, nunca `current_date`). */
export async function apagarContadorVelho(db: DrizzleDB, hoje: string): Promise<void> {
  await db.execute(sql`delete from atendente_dia where dia < (${hoje}::date - make_interval(months => ${MESES_GUARDADOS}))::date`);
}

@Injectable()
export class ContadorDoAtendenteService {
  private readonly logger = new Logger('ContadorDoAtendente');
  private rodando = false;
  /** Já houve uma volta completa neste processo (a primeira reconta 30 dias; as outras, hoje e ontem). */
  private recontou = false;

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** A volta de 5 minutos (só na nuvem; uma por vez neste processo). Nunca lança. `o.soDaEmpresa` só no teste (V32). */
  @Interval(5 * 60_000)
  async volta(agora: Date = new Date(), o: { soDaEmpresa?: string } = {}): Promise<number> {
    if (ehServidorLocal() || this.rodando) return 0;
    this.rodando = true;
    try {
      const dias = this.recontou ? DIAS_RECALCULADOS : DIAS_DA_PRIMEIRA_VOLTA;
      const n = await recalcularContador(this.db, primeiroDiaRecalculado(agora, dias), o);
      this.recontou = true;
      await apagarContadorVelho(this.db, dataNoFuso(agora));
      return n;
    } catch (e: any) {
      const code = e?.code ?? e?.cause?.code;
      // Sem a 544 (ou a 522) neste banco: nada a contar — o resto do Regem segue.
      if (code !== '42P01') this.logger.warn(`o contador do atendente não recalculou: ${e?.message ?? e}`);
      return 0;
    } finally {
      this.rodando = false;
    }
  }
}
