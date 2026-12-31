import { sql } from 'drizzle-orm';
import { limiteDoVale, TIPO_DO_VALE } from '../../vencimento-regras/regra-do-vale';
import { linhas, semTabela, type Executor } from '../lucro.comum';
import type { RegraDoVale } from '../vale-da-lei';

// A NORMA DO VALE COMO A LOJA A LÊ (LP3): o limite, o prazo, de onde vieram e em que dia alguém da DMS leu. Quem lê é uma pessoa, no Console
// (`vencimento-regras`); aqui só se mostra. A comparação na tela usa a última leitura, com a data dela ao lado; a mensagem à operadora pede a
// leitura DO DIA.

/**
 * `hoje`: lida hoje, e a mensagem pode sair. `outro_dia`: compara, e a mensagem espera. `sem_leitura`: ninguém leu ainda, e nada se compara.
 * `desligada`: a DMS desligou a regra (a decisão caiu), e nada se compara nem se pergunta.
 */
export type SituacaoDaNorma = 'hoje' | 'outro_dia' | 'sem_leitura' | 'desligada';

export interface NormaDoVale {
  situacao: SituacaoDaNorma;
  /** Nulo: não há com o que comparar. */
  limite: RegraDoVale | null;
  /** "Decreto 12.712/2025 (altera o Decreto 10.854/2021)" */
  norma: string | null;
  url: string | null;
  observacao: string | null;
  lidaEm: string | null;
}
export const SEM_A_NORMA: NormaDoVale = { situacao: 'desligada', limite: null, norma: null, url: null, observacao: null, lidaEm: null };

/** "Decreto 12.712/2025": como a mensagem a chama, sem a data nem o que ele altera. */
export const nomeCurto = (norma: string | null): string => (norma ?? '').replace(/\s*[(,].*$/, '').trim();

export async function lerNormaDoVale(ex: Executor, hoje: string): Promise<NormaDoVale> {
  let r: any;
  try {
    // Uma linha só: a regra do vale vale para o país (`uq_vencimento_regra_lugar`).
    [r] = linhas(
      await ex.execute(sql`
        select prazo_texto, norma, norma_url, observacao, ativa, to_char(conferida_em, 'YYYY-MM-DD') as lida from vencimento_regra
         where tipo = ${TIPO_DO_VALE} and abrangencia = 'brasil'`),
    );
  } catch (e) {
    if (!semTabela(e)) throw e;
  }
  const limite = limiteDoVale(r?.prazo_texto);
  if (!r?.ativa || !limite) return SEM_A_NORMA;
  const lidaEm: string | null = r.lida ?? null;
  return {
    situacao: !lidaEm ? 'sem_leitura' : lidaEm === hoje ? 'hoje' : 'outro_dia',
    limite: lidaEm ? limite : null,
    norma: r.norma ?? null,
    url: r.norma_url ?? null,
    observacao: r.observacao ?? null,
    lidaEm,
  };
}
