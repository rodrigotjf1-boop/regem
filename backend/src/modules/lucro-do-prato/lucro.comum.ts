import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { lucroDoPratoLigado } from '../../common/lucro-do-prato';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import type { DrizzleDB } from '../../db/drizzle.module';
import type { AuditEntry } from '../auditoria/auditoria.service';
import { conflito } from '../compras-prontas/compras-prontas.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As peças que os serviços do lucro de cada prato dividem: a chave, a vez da empresa e a linha da auditoria. Quem pede, a loja em uso, as
// recusas com o motivo em `code` e o erro sem os valores da consulta são as peças das compras (`compras-prontas.comum.ts`): as mesmas.
export {
  conflito, ehPresidente, exigirLojas, exigirPresidente, linhas, listaPg, lojasDaEmpresa, naoAchei, proibido, recusa, semOsDados, semTabela, sqlInstante,
  UUID, veValores,
} from '../compras-prontas/compras-prontas.comum';
export type { Executor, Loja } from '../compras-prontas/compras-prontas.comum';

/** Os ids num `in (…)`, um parâmetro para cada um. */
export const uuids = (ids: readonly string[]): SQL => sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);

/** Toda porta confere antes de ler o pedido e o banco: desligada, nada é lido nem gravado, e a Gestão do catálogo segue como sempre. */
export function exigirLigado(): void {
  if (!lucroDoPratoLigado()) throw conflito('O lucro de cada prato ainda não está ligado nesta empresa.', 'LUCRO_DESLIGADO');
}

/**
 * Uma mudança de preço por vez na empresa: duas pessoas mudando, a volta e a repetição do mesmo toque esperam umas pelas outras. No impasse,
 * a transação se repete do começo: `fn` só mexe no banco, e só pelo `tx` (V136).
 */
export const naVezDaEmpresa = <T>(db: DrizzleDB, tenantId: string, fn: (tx: any) => Promise<T>): Promise<T> =>
  repetirNoImpasse(() =>
    db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`lucro-do-prato:${tenantId}`}), 0)`);
      return fn(tx);
    }),
  );

/** A linha da auditoria: gravada DEPOIS do commit, e nunca com custo nem sobra, que o gerente lê a trilha. */
export const naAuditoria = (u: AuthUser, acao: string, detalhe: Record<string, unknown>, entidadeTipo: string | null = null, entidadeId: string | null = null): AuditEntry => ({
  tenantId: u.tenantId, unidadeId: null, atorId: u.colaboradorId ?? null, atorPerfil: u.categoria, tipo: 'cadastro', acao, detalhe, origem: u.origem ?? 'web', entidadeTipo, entidadeId,
});
