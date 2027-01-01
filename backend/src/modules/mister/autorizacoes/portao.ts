import { sql } from 'drizzle-orm';
import { DIAS_DE_PROVA } from './catalogo';
import { hojeNa, linhas, listaPg, lojasDaEmpresa, type Executor } from './comum';
import { provaSemErro } from './contas';

// O PORTÃO DAS QUE MEXEM COM DINHEIRO (SQ-10 e EF-3). Só entram depois de 60 dias sem nenhum erro nas primeiras. Não há data escrita à mão: o começo é o
// dia da primeira autorização da empresa, e o erro é o uso que falhou ou que alguém disse "não era para fazer". Os dois estão no registro.

/** As que não mexem com dinheiro: são elas que fazem a prova. */
export const PRIMEIRAS = ['religar', 'plano', 'impressao', 'teste', 'nota'] as const;

export interface Portao {
  aberto: boolean;
  /** Os dias sem erro que já passaram, até 60. Nulo: nenhuma autorização foi dada ainda, e a conta nem começou. */
  dias: number | null;
  /** O dia em que abre, se nada der errado até lá. */
  quando: string | null;
  ultimoErro: string | null;
  hoje: string;
}

export function oPortao(primeira: string | null, ultimoErro: string | null, hoje: string): Portao {
  const p = primeira ? provaSemErro(ultimoErro, primeira, hoje, DIAS_DE_PROVA) : null;
  return { aberto: !!p && p.dias >= DIAS_DE_PROVA, dias: p ? Math.min(p.dias, DIAS_DE_PROVA) : null, quando: p?.quando ?? null, ultimoErro: p ? ultimoErro : null, hoje };
}

/** "Já foram 12.": quantos dias sem erro, ou que a conta nem começou. */
export const diasDaProva = (p: Pick<Portao, 'dias'>): string => (p.dias === null ? 'A conta começa na primeira autorização que você der.' : `${['Nenhum dia ainda', 'Já foi 1'][p.dias] ?? `Já foram ${p.dias}`}.`);
/** Por que ainda não dá para assinar. */
export const portaoFechado = (p: Pick<Portao, 'dias'>): string => `Isto mexe com dinheiro: só entra depois de ${DIAS_DE_PROVA} dias sem nenhum erro nas primeiras autorizações. ${diasDaProva(p)}`;

export async function lerPortao(ex: Executor, tenantId: string, agora: Date): Promise<Portao> {
  const [loja] = await lojasDaEmpresa(ex, tenantId);
  const [l] = linhas(
    await ex.execute(sql`
      select (select to_char(min(a.de), 'YYYY-MM-DD') from mister_autorizacao a where a.tenant_id = ${tenantId}::uuid and a.tipo = any(${listaPg(PRIMEIRAS)}::text[])) as primeira,
             (select to_char(max(u.dia), 'YYYY-MM-DD') from mister_autorizacao_uso u
               where u.tenant_id = ${tenantId}::uuid and u.tipo = any(${listaPg(PRIMEIRAS)}::text[]) and (u.situacao = 'falhou' or u.nao_era is not null)) as erro`),
  );
  return oPortao(l?.primeira ?? null, l?.erro ?? null, hojeNa(loja ?? { fuso: null }, agora));
}
