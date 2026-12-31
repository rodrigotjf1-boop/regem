import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { lojasNosAplicativosLigado } from '../../common/lojas-nos-aplicativos';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import type { DrizzleDB } from '../../db/drizzle.module';
import type { AuditEntry } from '../auditoria/auditoria.service';
import { conflito } from '../compras-prontas/compras-prontas.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As peças que os serviços desta frente dividem: a chave, a vez da loja e a linha da auditoria. Quem pede, a loja em uso, as recusas com o
// motivo em `code` e o erro sem os valores da consulta são as peças das compras (`compras-prontas.comum.ts`): as mesmas.
export {
  conflito, ehPresidente, exigirLojas, exigirPresidente, linhas, listaPg, lojaEmUso, lojasDaEmpresa, naoAchei, proibido, recusa, semOsDados, semTabela, sqlInstante, UUID,
} from '../compras-prontas/compras-prontas.comum';
export type { Executor, Loja } from '../compras-prontas/compras-prontas.comum';

/** Quem agiu, como os serviços do catálogo pedem. */
export const atorDe = (u: AuthUser): { id: string | null; perfil: string | null } => ({ id: u.colaboradorId ?? null, perfil: u.categoria ?? null });

/** Os ids num `in (…)`, um parâmetro para cada um. A lista vazia não acha ninguém. */
export const uuids = (ids: readonly string[]): SQL => (ids.length ? sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `) : sql`null::uuid`);

/** Toda porta confere antes de ler o pedido e o banco: desligada, nada é lido nem gravado, e a Gestão do catálogo segue como sempre. */
export function exigirLigado(): void {
  if (!lojasNosAplicativosLigado()) throw conflito('Esta conferência ainda não está ligada nesta empresa.', 'APLICATIVOS_DESLIGADO');
}

const naVez = <T>(db: DrizzleDB, chave: string, fn: (tx: any) => Promise<T>): Promise<T> =>
  repetirNoImpasse(() =>
    db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${chave}), 0)`);
      return fn(tx);
    }),
  );
/** O que está errado numa loja: a rotina e quem tocou no botão esperam um pelo outro. `fn` só mexe no banco, e só pelo `tx` (V136). */
export const naVezDaLoja = <T>(db: DrizzleDB, lojaId: string, fn: (tx: any) => Promise<T>): Promise<T> => naVez(db, `lojas-nos-aplicativos:${lojaId}`, fn);
/** O que a pessoa diz de um cancelamento: dois toques no mesmo pedido esperam um pelo outro. */
export const naVezDoPedido = <T>(db: DrizzleDB, pedidoId: string, fn: (tx: any) => Promise<T>): Promise<T> => naVez(db, `cancelamento-para-contestar:${pedidoId}`, fn);
/** Os ajustes da empresa. */
export const naVezDaEmpresa = <T>(db: DrizzleDB, tenantId: string, fn: (tx: any) => Promise<T>): Promise<T> => naVez(db, `lojas-nos-aplicativos:${tenantId}`, fn);

/** A linha da auditoria: gravada DEPOIS do commit. Valor em reais fica de fora, que o gerente lê a trilha. */
export const naAuditoria = (u: AuthUser, acao: string, detalhe: Record<string, unknown>, unidadeId: string | null = null, entidadeTipo: string | null = null, entidadeId: string | null = null): AuditEntry => ({
  tenantId: u.tenantId, unidadeId, atorId: u.colaboradorId ?? null, atorPerfil: u.categoria, tipo: 'delivery', acao, detalhe, origem: u.origem ?? 'web', entidadeTipo, entidadeId,
});
