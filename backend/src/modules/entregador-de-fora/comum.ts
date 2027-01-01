import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { entregadorDeForaLigado, FALA_DO_SERVICO, type ServicoDeFora } from '../../common/entregador-de-fora';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import type { DrizzleDB } from '../../db/drizzle.module';
import type { AuditEntry } from '../auditoria/auditoria.service';
import { agoraNaLoja, naoAchei, proibido, type Loja } from '../compras-prontas/compras-prontas.comum';
import { diaDeTrabalho } from '../mister/mister-analises';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As peças que os serviços do entregador de fora dividem. Quem pede, a loja que ele vê, as recusas com o motivo em `code` e o erro sem os
// valores da consulta são as peças das compras (`compras-prontas.comum.ts`): as mesmas.
export {
  conflito, ehPresidente, exigirLojas, exigirPresidente, linhas, lojaEmUso, lojasDaEmpresa, naoAchei, proibido, recusa, semOsDados, semTabela, UUID, veValores,
} from '../compras-prontas/compras-prontas.comum';
export type { Executor, Loja } from '../compras-prontas/compras-prontas.comum';

/** Toda porta confere antes de ler o pedido e o banco. Desligada, a rota responde que não existe, e o despacho segue como sempre. */
export function exigirLigado(): void {
  if (!entregadorDeForaLigado()) throw naoAchei('Página não encontrada.', 'NAO_EXISTE');
}

/** Quem pede, espera e cancela: o presidente e o gerente (EF-1). Chamar é só do presidente, com o PIN. */
export function exigirGestao(u: Pick<AuthUser, 'categoria'>): void {
  if (u.categoria !== 'presidente' && u.categoria !== 'gerente') throw proibido('Só o presidente e o gerente fazem isto.', 'SO_A_GESTAO');
}

/** O dia de trabalho no relógio da loja: até as 6h da manhã, o gasto ainda é o da noite de ontem. */
export function diaDaLoja(loja: Pick<Loja, 'fuso'>, agora: Date): string {
  const { dia, hora } = agoraNaLoja(loja.fuso, agora);
  return diaDeTrabalho(dia, Number(hora.slice(0, 2)));
}

/** Os ids num `in (…)`, um parâmetro para cada um. A lista vazia não acha ninguém. */
export const uuids = (ids: readonly string[]): SQL => (ids.length ? sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `) : sql`null::uuid`);

/**
 * O que mexe no dinheiro do dia de uma loja vai um de cada vez: duas aprovações juntas esperam uma pela outra, e a segunda já conta a primeira.
 * `fn` só mexe no banco, e só pelo `tx` (V136): a rede fica para depois do commit (V167).
 */
export const naVezDaLoja = <T>(db: DrizzleDB, lojaId: string, fn: (tx: any) => Promise<T>): Promise<T> =>
  repetirNoImpasse(() =>
    db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`entregador-de-fora:${lojaId}`}), 0)`);
      return fn(tx);
    }),
  );

/** A linha da auditoria: gravada DEPOIS do commit, e nunca derruba o que a pessoa fez. */
export const naAuditoria = (u: AuthUser, acao: string, detalhe: Record<string, unknown>, unidadeId: string | null = null, pedidoId: string | null = null): AuditEntry => ({
  tenantId: u.tenantId, unidadeId, atorId: u.colaboradorId ?? null, atorPerfil: u.categoria, tipo: 'delivery', acao, detalhe, origem: u.origem ?? 'web',
  entidadeTipo: pedidoId ? 'pedido_externo' : null, entidadeId: pedidoId,
});
/** O que o Regem fez sozinho: a rotina e os avisos do serviço. */
export const naAuditoriaDoSistema = (tenantId: string, acao: string, detalhe: Record<string, unknown>, unidadeId: string | null, pedidoId: string | null): AuditEntry => ({
  tenantId, unidadeId, atorId: null, atorPerfil: 'sistema', tipo: 'delivery', acao, detalhe, origem: 'regem', entidadeTipo: pedidoId ? 'pedido_externo' : null, entidadeId: pedidoId,
});

/** O instante de uma coluna do banco, como a tela lê. Nulo fica nulo. */
export const iso = (v: unknown): string | null => {
  if (v == null || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
export const dataDe = (v: unknown): Date | null => {
  const t = iso(v);
  return t ? new Date(t) : null;
};

/** Os serviços de entrega, na ordem da tela. */
export type Servico = ServicoDeFora;
export const SERVICOS: readonly Servico[] = ['ifood', 'lalamove'];
export const NOME_DO_SERVICO: Readonly<Record<Servico, string>> = { ifood: FALA_DO_SERVICO.ifood.nome, lalamove: FALA_DO_SERVICO.lalamove.nome };
export const fala = (s: Servico) => FALA_DO_SERVICO[s];
/** Quem leva dois pedidos da loja numa corrida só, com um preço só. O do iFood é uma entrega por chamado. */
export const LEVA_DOIS: Servico = 'lalamove';
