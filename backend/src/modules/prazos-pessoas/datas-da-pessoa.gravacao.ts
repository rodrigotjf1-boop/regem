import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { quemFaz, type Executor } from './prazos-pessoas.comum';

// AS DATAS QUE SE ANOTAM DE UMA PESSOA, sem nenhum porquê: a licença do pai (a prevista e a certa) e até quando ela tem proteção. São só dias:
// o motivo não tem coluna, e ninguém o pergunta (DP-8). Quem chama grava o histórico e a trilha na mesma transação.

/** A data prevista ou a certa. `anotadaEm`: o dia da loja em que ela soube, que a primeira anotação guarda. */
export async function anotarLicenca(tx: Executor, u: AuthUser, pessoa: string, q: { prevista: string; anotadaEm: string } | { certa: string }): Promise<void> {
  const quem = quemFaz(u);
  const agora = sql`atualizado_em = clock_timestamp(), atualizado_por = ${quem.id}::uuid, atualizado_por_nome = ${quem.nome}`;
  if ('certa' in q) {
    await tx.execute(sql`update prazo_pessoa_dados set licenca_certa = ${q.certa}::date, ${agora} where colaborador_id = ${pessoa}::uuid and tenant_id = ${u.tenantId}::uuid`);
    return;
  }
  // Uma data prevista nova é outra licença: a certa de antes não vale para ela.
  await tx.execute(sql`
    insert into prazo_pessoa_dados (tenant_id, colaborador_id, licenca_prevista, licenca_anotada_em, atualizado_por, atualizado_por_nome)
    values (${u.tenantId}::uuid, ${pessoa}::uuid, ${q.prevista}::date, ${q.anotadaEm}::date, ${quem.id}::uuid, ${quem.nome})
    on conflict (colaborador_id) do update set licenca_prevista = excluded.licenca_prevista, licenca_certa = null, licenca_anotada_em = excluded.licenca_anotada_em, ${agora}`);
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
