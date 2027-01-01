import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { hojeISO, somarDias } from '../../common/data';
import { noPeriodoDeDias } from '../../common/fuso-sql';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { dolarGuardado } from './dolar-do-banco-central';
import { IaEmpresaService } from './ia-empresa.service';
import { periodoDoUso } from './ia.regras';
import { type ContasProntas, DIAS_DAS_PERGUNTAS, type LinhaDoMedidor, RESULTADOS, mesAteHoje, moedaDoUso, porDia, porResultado, resultadoDoRecurso, total } from './uso-por-resultado';

/* eslint-disable @typescript-eslint/no-explicit-any */

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
/** O banco sem a migration daquela tabela: a tela segue com o que há. */
const seHouver = async (p: Promise<any>): Promise<any[]> => {
  try {
    return linhas(await p);
  } catch (e: any) {
    const codigo = e?.code ?? e?.cause?.code;
    if (codigo === '42P01' || codigo === '42703') return [];
    throw e;
  }
};
const SOMAS = sql`
  sum(chamadas)::int as chamadas, sum(falhas)::int as falhas, sum(tokens_entrada)::float8 as entrada, sum(tokens_cache_escrita)::float8 as "cacheEscrita",
  sum(tokens_cache_escrita_1h)::float8 as "cacheEscrita1h", sum(tokens_cache_leitura)::float8 as "cacheLeitura", sum(tokens_saida)::float8 as saida`;

// O QUE O PRESIDENTE LÊ EM MISTER › IA E USO (D-AG-79): o que foi feito, quantas vezes e quanto custou, em reais. O modelo e o detalhe do consumo não saem
// por aqui: são do console da DMS (`uso-da-ia-no-console.service.ts`). O medidor e a tabela de preços são os de sempre.
@Injectable()
export class UsoDaIaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ia: IaEmpresaService,
  ) {}

  async porResultado(tenantId: string, de?: unknown, ate?: unknown) {
    const hoje = hojeISO();
    const periodo = periodoDoUso(de, ate, hoje);
    if ('erro' in periodo) throw new BadRequestException(periodo.erro);
    const { mes, passado } = mesAteHoje(hoje);
    const [dolar, situacao, doPeriodo, dosMeses] = await Promise.all([
      dolarGuardado(this.db),
      this.ia.situacao(tenantId),
      seHouver(
        this.db.execute(sql`
          select dia::text as dia, recurso, modelo, origem, ${SOMAS}
            from ia_uso_dia
           where tenant_id = ${tenantId}::uuid and dia between ${periodo.de}::date and ${periodo.ate}::date
           group by 1, 2, 3, 4 order by 1, 2, 3, 4`),
      ) as Promise<LinhaDoMedidor[]>,
      seHouver(
        this.db.execute(sql`
          select (dia >= ${mes.de}::date) as "esteMes", modelo, origem, ${SOMAS}
            from ia_uso_dia
           where tenant_id = ${tenantId}::uuid
             and (dia between ${mes.de}::date and ${mes.ate}::date or dia between ${passado.de}::date and ${passado.ate}::date)
           group by 1, 2, 3 order by 1, 2, 3`),
      ) as Promise<LinhaDoMedidor[]>,
    ]);
    const { moeda, porDolar } = moedaDoUso(dolar);
    const contas = await this.contas(tenantId, periodo, hoje, new Set(doPeriodo.map((l) => resultadoDoRecurso(String(l.recurso)))));
    const { itens, total: doTotal } = porResultado(doPeriodo, porDolar, contas);
    return {
      de: periodo.de,
      ate: periodo.ate,
      origem: situacao.origem,
      moeda,
      dolar,
      itens,
      total: doTotal,
      dias: porDia(doPeriodo, periodo.de, periodo.ate, porDolar),
      mes: {
        ...mes,
        ...total(dosMeses.filter((l) => l.esteMes), porDolar),
        passado: { ...passado, ...total(dosMeses.filter((l) => !l.esteMes), porDolar) },
      },
    };
  }

  /** O "quantas vezes" que não sai do medidor: uma pergunta e um resumo usam a IA várias vezes. */
  private async contas(tenantId: string, p: { de: string; ate: string }, hoje: string, ha: Set<string>): Promise<ContasProntas> {
    const resumos = [...ha].filter((id) => RESULTADOS[id].conta === 'resumo');
    const cabe = p.de > somarDias(hoje, -DIAS_DAS_PERGUNTAS);
    const [perguntas, feitos] = await Promise.all([
      ha.has('perguntas') && cabe
        ? seHouver(
            this.db.execute(sql`
              select count(*)::int as n from mister_pergunta
               where tenant_id = ${tenantId}::uuid and situacao = 'respondida' and chamadas > 0 and ${noPeriodoDeDias(sql`criado_em`, p.de, p.ate)}`),
          )
        : [],
      resumos.length
        ? seHouver(
            this.db.execute(sql`
              select tipo, count(*)::int as n from mister_relatorio
               where tenant_id = ${tenantId}::uuid and situacao = 'enviado' and tipo in (${sql.join(resumos.map((r) => sql`${r}`), sql`, `)})
                 and ${noPeriodoDeDias(sql`criado_em`, p.de, p.ate)}
               group by tipo`),
          )
        : [],
    ]);
    return {
      perguntas: ha.has('perguntas') && cabe ? Number(perguntas[0]?.n ?? 0) : null,
      resumos: Object.fromEntries(feitos.map((l) => [String(l.tipo), Number(l.n)])),
    };
  }
}
