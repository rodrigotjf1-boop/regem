import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { quantoPrepararLigado } from '../../common/quanto-preparar';
import type { DrizzleDB } from '../../db/drizzle.module';
import type { AuditEntry } from '../auditoria/auditoria.service';
import { agoraNaLoja, naoAchei, proibido, type Loja } from '../compras-prontas/compras-prontas.comum';
import { diaDeTrabalho } from '../mister/mister-analises';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As peças que os serviços do quanto preparar dividem: a chave, o dia da loja, a vez dela e a linha da auditoria. Quem pede, a loja que ele
// vê, as recusas com o motivo em `code` e o erro sem os valores da consulta são as peças das compras: as mesmas.
export {
  conflito, ehPresidente, exigirLojas, exigirPresidente, linhas, listaPg, naoAchei, proibido, recusa, semOsDados, semTabela, sqlInstante,
} from '../compras-prontas/compras-prontas.comum';
export type { Executor, Loja } from '../compras-prontas/compras-prontas.comum';

/** Toda porta confere antes de ler o pedido e o banco. Desligada, a rota responde que não existe, e Pedidos de produção segue como sempre. */
export function exigirLigado(): void {
  if (!quantoPrepararLigado()) throw naoAchei('Página não encontrada.', 'NAO_EXISTE');
}

/** Quem muda o que é da loja: até que horas um item fica pronto e o dia que sai da conta. */
export function exigirGestao(u: Pick<AuthUser, 'categoria'>): void {
  if (u.categoria !== 'presidente' && u.categoria !== 'gerente') throw proibido('Só o presidente e o gerente fazem isto.', 'SO_A_GESTAO');
}

export type HojeNaLoja = { dia: string; hora: string };
/** O dia de trabalho e a hora, no relógio da loja: até as 6h da manhã, o dia ainda é o de ontem. */
export function hojeNaLoja(loja: Pick<Loja, 'fuso'>, agora: Date): HojeNaLoja {
  const { dia, hora } = agoraNaLoja(loja.fuso, agora);
  return { dia: diaDeTrabalho(dia, Number(hora.slice(0, 2))), hora };
}

/** O que uma pessoa disse de um item ou de um dia da loja se grava um de cada vez. */
export const naVezDoPreparo = <T>(db: DrizzleDB, lojaId: string, fn: (tx: any) => Promise<T>): Promise<T> =>
  repetirNoImpasse(() =>
    db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`quanto-preparar:${lojaId}`}), 0)`);
      return fn(tx);
    }),
  );

/** A linha da auditoria: gravada DEPOIS do commit, e nunca derruba o que a pessoa fez. */
export const naAuditoria = (u: AuthUser, acao: string, detalhe: Record<string, unknown>, unidadeId: string | null = null, itemId: string | null = null): AuditEntry => ({
  tenantId: u.tenantId, unidadeId, atorId: u.colaboradorId ?? null, atorPerfil: u.categoria, tipo: 'ordem_producao', acao, detalhe, origem: u.origem ?? 'web',
  entidadeTipo: itemId ? 'item_estoque' : null, entidadeId: itemId,
});
