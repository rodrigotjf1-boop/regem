import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { quemFaz, type Executor } from './prazos-pessoas.comum';

// AS DATAS QUE SE ANOTAM DE UMA PESSOA, sem nenhum porquê: a licença do pai (a prevista e a certa) e até quando ela tem proteção. São só dias:
// o motivo não tem coluna, e ninguém o pergunta (DP-8). Quem chama grava o histórico e a trilha na mesma transação.

/** Entre a data prevista e o nascimento cabem até tantos dias. Mais que isso, é outra licença. */
const MESMA_LICENCA = 120;

/** A data prevista ou o dia certo. `anotadaEm`: o dia da loja em que ela soube. Nulo: tira a data. */
export async function anotarLicenca(tx: Executor, u: AuthUser, pessoa: string, q: { dia: string; certa: boolean; anotadaEm: string } | null): Promise<void> {
  const quem = quemFaz(u);
  const [prevista, certa] = !q ? [null, null] : q.certa ? [null, q.dia] : [q.dia, null];
  // O dia certo da licença que já estava anotada guarda a data prevista e o dia em que a loja soube. A prevista nova começa outra.
  const aMesma = sql`abs(excluded.licenca_certa - coalesce(d.licenca_certa, d.licenca_prevista)) <= ${MESMA_LICENCA}::int`;
  await tx.execute(sql`
    insert into prazo_pessoa_dados as d (tenant_id, colaborador_id, licenca_prevista, licenca_certa, licenca_anotada_em, atualizado_por, atualizado_por_nome)
    values (${u.tenantId}::uuid, ${pessoa}::uuid, ${prevista}::date, ${certa}::date, ${q?.anotadaEm ?? null}::date, ${quem.id}::uuid, ${quem.nome})
    on conflict (colaborador_id) do update
       set licenca_prevista = case when ${aMesma} then d.licenca_prevista else excluded.licenca_prevista end, licenca_certa = excluded.licenca_certa,
           licenca_anotada_em = case when ${aMesma} then d.licenca_anotada_em else excluded.licenca_anotada_em end,
           atualizado_em = clock_timestamp(), atualizado_por = excluded.atualizado_por, atualizado_por_nome = excluded.atualizado_por_nome`);
}

/** Até quando ela tem proteção. Nulo: tira a data. */
export async function anotarProtecao(tx: Executor, u: AuthUser, pessoa: string, ate: string | null): Promise<void> {
  const quem = quemFaz(u);
  await tx.execute(sql`
    insert into prazo_pessoa_dados (tenant_id, colaborador_id, protegida_ate, atualizado_por, atualizado_por_nome)
    values (${u.tenantId}::uuid, ${pessoa}::uuid, ${ate}::date, ${quem.id}::uuid, ${quem.nome})
    on conflict (colaborador_id) do update
       set protegida_ate = excluded.protegida_ate, atualizado_em = clock_timestamp(), atualizado_por = excluded.atualizado_por, atualizado_por_nome = excluded.atualizado_por_nome`);
}
