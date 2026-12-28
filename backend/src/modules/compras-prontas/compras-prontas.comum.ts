import { ConflictException, ForbiddenException, HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { pode } from '../../auth/permissoes';
import { comprasProntasLigada } from '../../common/compras-prontas';
import { dataNoFusoDaLoja } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import { instanteDoRelogio } from '../../common/relogio-no-fuso';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import type { DrizzleDB } from '../../db/drizzle.module';
import type { AuditEntry } from '../auditoria/auditoria.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As peças que os serviços das compras dividem: a chave, quem está pedindo, qual loja ele vê, o relógio dela e as recusas com o motivo
// em `code`. Nenhuma conta mora aqui (`quanto-pedir.ts`, `preco-do-insumo.ts`).

/** O banco, ou a transação aberta: dentro dela, tudo passa por ela (V136). */
export type Executor = Pick<DrizzleDB, 'execute'>;

export const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A lista para `any(…::uuid[])` ou `any(…::date[])`, num parâmetro só (V31). Só entra id e data: nada do que a pessoa escreve. */
export const listaPg = (valores: readonly string[]): string => `{${valores.join(',')}}`;

export const recusa = (message: string, code: string, details?: unknown) =>
  new HttpException({ message, code, ...(details ? { details } : {}) }, HttpStatus.BAD_REQUEST);
export const conflito = (message: string, code: string, details?: unknown) =>
  new ConflictException({ message, code, ...(details ? { details } : {}) });
export const proibido = (message: string, code: string, details?: unknown) =>
  new ForbiddenException({ message, code, ...(details ? { details } : {}) });
export const naoAchei = (message: string, code: string) => new NotFoundException({ message, code });

/** O instante em ISO, no UTC: o banco devolve o `timestamptz` como texto, no fuso da sessão. */
export const sqlInstante = (expr: SQL): SQL => sql`to_char(${expr} at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

// ─── Uma gravação por vez ────────────────────────────────────────────────────
// No impasse a transação se repete do começo: `fn` só mexe no banco, e só pelo `tx` (V136).

const naVez = <T>(db: DrizzleDB, chave: string, fn: (tx: any) => Promise<T>): Promise<T> =>
  repetirNoImpasse(() =>
    db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${chave}), 0)`);
      return fn(tx);
    }),
  );
/** Os ajustes e os dias de entrega. */
export const naVezDaEmpresa = <T>(db: DrizzleDB, tenantId: string, fn: (tx: any) => Promise<T>): Promise<T> => naVez(db, `compras-prontas:${tenantId}`, fn);
/** Os rascunhos de uma loja: a conta que se refaz, a pessoa que muda e quem abre o pedido esperam uns pelos outros. */
export const naVezDaLoja = <T>(db: DrizzleDB, lojaId: string, fn: (tx: any) => Promise<T>): Promise<T> => naVez(db, `pedido-pronto:${lojaId}`, fn);

/** A linha da auditoria: gravada DEPOIS do commit, e nunca derruba o que a pessoa fez. */
export const naAuditoria = (u: AuthUser, acao: string, detalhe: Record<string, unknown>, entidadeTipo: string | null = null, entidadeId: string | null = null, unidadeId: string | null = null): AuditEntry => ({
  tenantId: u.tenantId, unidadeId, atorId: u.colaboradorId ?? null, atorPerfil: u.categoria, tipo: 'estoque', acao, detalhe, origem: u.origem ?? 'web', entidadeTipo, entidadeId,
});

/** A tabela (ou a coluna) ainda não existe neste banco: a migration não entrou. */
export const semTabela = (e: any): boolean => ['42P01', '42703'].includes(String(e?.code ?? e?.cause?.code ?? ''));

/** O motivo da falha para o log, sem os valores da consulta: o Drizzle põe os parâmetros no texto do erro. */
export function semOsDados(e: any): string {
  const erro = e?.cause ?? e;
  const texto = String(erro?.message ?? erro).split('\n')[0].replace(/params:.*/s, '');
  return `${erro?.code ? `[${erro.code}] ` : ''}${texto.slice(0, 160)}`;
}

/** Toda porta confere antes de ler o pedido e o banco: desligada, nada é lido nem gravado, e Estoque › Pedidos segue como sempre. */
export function exigirLigada(): void {
  if (!comprasProntasLigada()) throw conflito('O pedido pronto ainda não está ligado nesta empresa.', 'COMPRAS_DESLIGADAS');
}

// ─── Quem pede, e de qual loja ───────────────────────────────────────────────

export const ehPresidente = (u: Pick<AuthUser, 'categoria'>): boolean => u.categoria === 'presidente';
export function exigirPresidente(u: Pick<AuthUser, 'categoria'>): void {
  if (!ehPresidente(u)) throw proibido('Só o presidente faz isto.', 'SO_PRESIDENTE');
}
/** Os valores só para quem vê valores ("Ver valores em R$" do perfil); o presidente sempre vê. */
export const veValores = (u: Pick<AuthUser, 'categoria' | 'permissoes'>): boolean => ehPresidente(u) || !!u.permissoes?.ver_financeiro;
export function exigirValores(u: Pick<AuthUser, 'categoria' | 'permissoes'>): void {
  if (!veValores(u)) throw proibido('Os preços aparecem só para quem vê os valores em R$.', 'SEM_VALORES');
}

/** Quem manda mensagem a fornecedor: a régua da rota dos envios, para a porta que não passa por ela (o Mister). */
export const podeMandar = (u: Pick<AuthUser, 'categoria' | 'permissoes'>): boolean =>
  ehPresidente(u) || (u.categoria === 'gerente' && pode(u.permissoes, 'estoque', 'criar'));

export type Loja = {
  id: string;
  nome: string;
  fuso: string | null;
  /** A única loja da empresa: o movimento e o insumo antigos, sem loja, são dela. */
  sozinha: boolean;
};

/** As lojas que a pessoa vê: o presidente, a do seletor ou todas; os outros, a deles (ou a única da empresa). */
export async function lojasVisiveis(ex: Executor, u: Pick<AuthUser, 'tenantId' | 'categoria'>, unidade: string | null): Promise<Loja[]> {
  if (unidade && !UUID.test(unidade)) return [];
  const todas = await lojasDaEmpresa(ex, u.tenantId);
  if (unidade) return todas.filter((l) => l.id === unidade);
  return ehPresidente(u) || todas.length === 1 ? todas : [];
}

export async function lojasDaEmpresa(ex: Executor, tenantId: string): Promise<Loja[]> {
  const lidas = linhas(
    await ex.execute(sql`
      select id::text as id, nome, timezone as fuso from unidade
       where tenant_id = ${tenantId}::uuid and deleted_at is null order by nome, id`),
  );
  return lidas.map((l) => ({ id: String(l.id), nome: String(l.nome ?? ''), fuso: l.fuso ?? null, sozinha: lidas.length === 1 }));
}

/** As lojas de quem olha. Sem nenhuma à vista, a recusa diz o motivo. */
export async function exigirLojas(ex: Executor, u: Pick<AuthUser, 'tenantId' | 'categoria'>, unidade: string | null): Promise<Loja[]> {
  const lojas = await lojasVisiveis(ex, u, unidade);
  if (lojas.length) return lojas;
  if (ehPresidente(u)) throw naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA');
  throw proibido('O seu acesso não está ligado a uma loja. Peça ao presidente para ligar.', 'SEM_LOJA');
}

/** A loja de quem age: com várias e nenhuma escolhida, a pessoa escolhe. */
export async function lojaEmUso(ex: Executor, u: Pick<AuthUser, 'tenantId' | 'categoria'>, unidade: string | null): Promise<Loja> {
  const lojas = await exigirLojas(ex, u, unidade);
  if (lojas.length > 1) throw recusa('Escolha a loja.', 'ESCOLHA_A_LOJA');
  return lojas[0];
}

// ─── O relógio da loja ───────────────────────────────────────────────────────

export type Agora = { dia: string; hora: string };

/** O dia e a hora de agora no relógio da loja: a hora de pedir é a de lá. Fuso que não existe: o da operação. */
export const agoraNaLoja = (fuso: string | null, instante: Date): Agora => ({
  dia: dataNoFusoDaLoja(instante, fuso),
  hora: instante.toLocaleTimeString('en-GB', { timeZone: fusoValido(fuso), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
});

/** O instante de um dia e hora do relógio da loja. */
export const instanteNaLoja = (dia: string, hora: string, fuso: string | null): Date =>
  instanteDoRelogio(`${dia}T${hora}`, fusoValido(fuso)) as Date;
