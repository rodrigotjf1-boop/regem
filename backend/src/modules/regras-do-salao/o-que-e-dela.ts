import { sql } from 'drizzle-orm';
import { diaInteiro } from '../cozinha/cozinha-textos';
import type { LinhaDela } from '../saude-trabalho/o-que-e-dela';
import { linhas, type Executor } from './salao.comum';

/**
 * O QUE O SALÃO TEM DE UMA PESSOA, dito a ela: o curso da ajuda à mulher em risco, que entra junto dos treinos na cópia dos dados que ela mesma
 * pede (`dados-da-loja/copia-da-equipe.ts`). O desfeito não valeu, e o nome de quem anotou é de outra pessoa: não vai.
 */
export async function lerCursosDoSalao(ex: Executor, tenantId: string, colaboradorId: string): Promise<LinhaDela[]> {
  const cursos = linhas(
    await ex.execute(sql`
      select to_char(dia, 'YYYY-MM-DD') as dia from salao_curso
       where tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid and desfeito_em is null order by dia, ordem`),
  );
  return cursos.map((x) => ({ forte: diaInteiro(x.dia), texto: 'Curso para ajudar a mulher em risco. Vale por 12 meses.' }));
}
