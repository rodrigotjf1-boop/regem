import { sql } from 'drizzle-orm';
import { somarDias } from '../../common/data';
import { FUSO_SQL, noPeriodoAte } from '../../common/fuso-sql';
import { vendasQueContam } from '../../common/vendas-que-contam';
import { folgasPelaEscala, type Folgas } from '../prazos-pessoas/ferias';
import { movimentoDaLoja, SEMANAS_DE_VENDA, type Movimento } from './dia-calmo';
import { linhas, listaPg, type Executor } from './saude-trabalho.comum';

// O que a mensagem à clínica lê além da equipe: a venda da loja, para achar a manhã mais calma, e os dias em que cada pessoa trabalha.

/** Quando começa o dia da loja: a venda da madrugada é da noite de antes. As seis primeiras horas dele são a manhã. */
const COMECO_DO_DIA = '06:00:00';
const HORAS_DA_MANHA = 6;

/** A venda de cada dia da semana nas últimas semanas inteiras, pela régua dos relatórios, no relógio da operação. */
export async function lerMovimento(ex: Executor, tenantId: string, loja: string, hoje: string): Promise<Movimento | null> {
  const de = `${somarDias(hoje, -7 * SEMANAS_DE_VENDA)} ${COMECO_DO_DIA}`;
  const vendas = vendasQueContam({ tenantId, unidade: loja, periodo: (coluna) => noPeriodoAte(coluna, de, `${hoje} ${COMECO_DO_DIA}`) });
  const lidas = linhas(
    await ex.execute(sql`
      select extract(dow from d.hora)::int as dia, count(distinct d.hora::date)::int as dias,
             coalesce(sum(d.fat) filter (where extract(hour from d.hora) < ${HORAS_DA_MANHA}::int), 0)::float8 as manha, coalesce(sum(d.fat), 0)::float8 as total
        from (select v.fat, (v.quando at time zone ${FUSO_SQL}) - ${COMECO_DO_DIA}::interval as hora from (${vendas}) v) d
       group by 1`),
  );
  return movimentoDaLoja(lidas.map((l) => ({ dia: Number(l.dia), dias: Number(l.dias), manha: Number(l.manha), total: Number(l.total) })));
}

/**
 * Se a pessoa folga ou está de férias num dia, de hoje em diante: pela regra da Escala que vale nele e pelo que foi marcado para ela em
 * Escalas. Sem escala, ninguém sabe, e o dia serve.
 */
export async function lerFolgas(ex: Executor, tenantId: string, pessoas: readonly string[], hoje: string): Promise<(pessoa: string, dia: string) => boolean> {
  const t = sql`${tenantId}::uuid`;
  const ids = sql`any(${listaPg(pessoas)}::uuid[])`;
  const regras = linhas(
    await ex.execute(sql`
      select r.colaborador_id::text as pessoa, r.jornada_tipo, r.folgas_semana, to_char(r.data_inicio, 'YYYY-MM-DD') as de, to_char(r.data_fim, 'YYYY-MM-DD') as ate
        from escala_regra r
       where r.tenant_id = ${t} and r.colaborador_id = ${ids} and r.deleted_at is null and r.ativo and coalesce(r.data_fim, ${hoje}::date) >= ${hoje}::date
       order by r.data_inicio desc, r.id`),
  ).map((l) => ({
    pessoa: String(l.pessoa), de: String(l.de), ate: (l.ate as string | null) ?? null,
    folgas: folgasPelaEscala({ jornadaTipo: String(l.jornada_tipo), folgasSemana: Array.isArray(l.folgas_semana) ? l.folgas_semana.map(Number) : [], dataInicio: l.de }) as Folgas | null,
  }));
  const marcadas = linhas(
    await ex.execute(sql`
      select x.colaborador_id::text as pessoa, to_char(x.data, 'YYYY-MM-DD') as de, to_char(coalesce(x.data_fim, x.data), 'YYYY-MM-DD') as ate
        from dia_especial x
       where x.tenant_id = ${t} and x.colaborador_id = ${ids} and x.tipo in ('ferias', 'folga') and x.deleted_at is null and coalesce(x.data_fim, x.data) >= ${hoje}::date`),
  );
  return (pessoa, dia) =>
    marcadas.some((m) => m.pessoa === pessoa && m.de <= dia && dia <= m.ate) ||
    (regras.find((r) => r.pessoa === pessoa && r.de <= dia && (r.ate === null || dia <= r.ate))?.folgas?.ehFolga(dia) ?? false);
}
