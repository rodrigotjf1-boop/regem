import { sql } from 'drizzle-orm';
import { noFuso } from '../../common/fuso-sql';
import { diaInteiro } from '../cozinha/cozinha-textos';
import { linhas, type Executor } from '../regras-do-salao/salao.comum';
import type { LinhaDela } from '../saude-trabalho/o-que-e-dela';

/**
 * O QUE OS TREINOS TÊM DE UMA PESSOA, dito a ela: as aulas de 2 minutos que ela fez, que entram junto dos treinos na cópia dos dados que ela mesma
 * pede (`dados-da-loja/copia-da-equipe.ts`). O que ela errou não está guardado, nem aqui nem em outro lugar.
 */
export async function lerAulasDela(ex: Executor, tenantId: string, colaboradorId: string): Promise<LinhaDela[]> {
  const feitas = linhas(
    await ex.execute(sql`
      select to_char(${noFuso('q.feito_em')}, 'YYYY-MM-DD') as dia, coalesce(a.nome, a.procedimento) as nome from treino_quem q join treino_aula a on a.id = q.aula_id and a.tenant_id = q.tenant_id
       where q.tenant_id = ${tenantId}::uuid and q.colaborador_id = ${colaboradorId}::uuid and q.feito_em is not null order by q.feito_em, a.ordem`),
  );
  return feitas.map((x) => ({ forte: diaInteiro(x.dia), texto: `Aula de 2 minutos: ${x.nome}.` }));
}
