import { ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { chaveSegredosDisponivel } from '../../common/cifra-segredo';
import { ehServidorLocal } from '../../common/modo';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import type { DrizzleDB } from '../../db/drizzle.module';
import type { AuditoriaService } from '../auditoria/auditoria.service';
import { conflito, instante, linhas, naoAchei, type Executor, type QuemFaz } from '../governo/governo.comum';

// AS PEÇAS QUE OS SERVIÇOS DO PACOTE DIVIDEM: a chave de ligar, a trilha, a vez de quem grava e o que se confere antes de tudo. As recusas com o
// motivo em `code` e quem está pedindo são as das certidões (`governo.comum.ts`): a mesma regra, num lugar só.

// ─── A chave ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Nasce desligado: quem liga é o dono, com `PACOTE_DO_CONTADOR=1` no serviço da nuvem. No servidor da loja não existe. */
export function pacoteDisponivel(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = String(env.PACOTE_DO_CONTADOR ?? '').trim().toLowerCase();
  return !ehServidorLocal(env) && (v === '1' || v === 'true' || v === 'sim');
}

/** Toda porta confere antes de ler o pedido e o banco: desligado, nada é lido, gravado, nem gasta PIN. */
export function exigirDisponivel(): void {
  if (!pacoteDisponivel()) throw conflito('O pacote do contador ainda não está disponível.', 'PACOTE_INDISPONIVEL');
}

export const SEM_CHAVE = 'Este servidor ainda não tem como guardar o pacote. Fale com o suporte do Regem.';
/** O conteúdo do pacote se guarda cifrado e os endereços saem da mesma chave: sem ela, nada começa. */
export function exigirChave(): void {
  if (!chaveSegredosDisponivel()) throw new ServiceUnavailableException({ message: SEM_CHAVE, code: 'SEM_CHAVE' });
}

/** A mesma resposta para o link que não existe, o que venceu, o que parou e o já usado: quem tenta endereços não aprende nada (V79). */
export const linkVencido = () => naoAchei('Este link não vale mais. Peça outro à loja.', 'LINK_VENCIDO');

// ─── Quem faz ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A pessoa do escritório não é da empresa: na trilha, vai só o nome dela e de onde veio. */
export const doEscritorio = (nome: string): QuemFaz => ({ id: null, nome, perfil: 'escritorio' });
/** O que o Regem faz sozinho: montar o mês, comparar, cobrar, apagar. */
export const O_REGEM: QuemFaz = { id: null, nome: null, perfil: 'regem' };

// ─── A trilha ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type Acontecimento = { acao: string; mesId?: string | null; pessoaId?: string | null; detalhe?: Record<string, unknown> };

/** "O que aconteceu", na mesma transação da mudança: sem ela, a mudança não entra. Nunca leva PIN, código, endereço nem contato. */
export async function anotar(tx: Executor, tenantId: string, por: QuemFaz, a: Acontecimento): Promise<void> {
  await tx.execute(sql`
    insert into pacote_evento (tenant_id, mes_id, pessoa_id, acao, detalhe, por_id, por_nome, perfil)
    values (${tenantId}::uuid, ${a.mesId ?? null}::uuid, ${a.pessoaId ?? null}::uuid, ${a.acao}, ${JSON.stringify(a.detalhe ?? {})}::jsonb, ${por.id}::uuid, ${por.nome}, ${por.perfil})`);
}

export type LinhaDaTrilha = { acao: string; detalhe: Record<string, unknown>; quem: string | null; em: string };
/** Os últimos acontecimentos de um mês, do mais novo para o mais antigo. */
export async function trilhaDoMes(ex: Executor, tenantId: string, mesId: string): Promise<LinhaDaTrilha[]> {
  const r = linhas(await ex.execute(sql`
    select acao, detalhe, por_nome, criado_em from pacote_evento where tenant_id = ${tenantId}::uuid and mes_id = ${mesId}::uuid order by ordem desc limit 100`));
  return r.map((l) => ({ acao: String(l.acao), detalhe: l.detalhe ?? {}, quem: l.por_nome ?? null, em: instante(l.criado_em)! }));
}

/**
 * A linha da auditoria da empresa, sempre DEPOIS do commit (V167). Aquela lista também é lida pelo gerente com a permissão "Auditoria": vai só o que
 * foi mexido e o id. Quem recebeu, o contato e os valores ficam em `pacote_evento`, que só o presidente lê.
 */
export async function auditar(
  auditoria: Pick<AuditoriaService, 'registrar'>, tenantId: string, por: QuemFaz, oQue: 'pessoa' | 'contato' | 'ajustes' | 'envio' | 'correcao' | 'link' | 'cobranca' | 'recibo' | 'pergunta' | 'pedido',
  id: string | null = null, detalhe: Record<string, unknown> = {}, origem = 'web',
): Promise<void> {
  await auditoria.registrar({
    tenantId, atorId: por.id, atorPerfil: por.perfil, tipo: 'pacote_contador', acao: `pacote_contador_${oQue}`, detalhe, origem, entidadeTipo: `pacote_${oQue}`, entidadeId: id,
  });
}
export const origemDe = (u: Pick<AuthUser, 'origem'>): string => u.origem ?? 'web';

// ─── A vez de quem grava ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Uma gravação por vez em cada empresa, até o fim da transação: quem chega depois lê o que a primeira gravou (a mesma chave repetida, a versão que
 * já mudou). Sempre a PRIMEIRA instrução da transação. No impasse ela se repete do começo: `fn` só mexe no banco, e só pelo `tx`; a rede, a
 * auditoria e os recados ficam para depois do commit (V167).
 */
export const naVezDaEmpresa = <T>(db: DrizzleDB, tenantId: string, fn: (tx: Executor) => Promise<T>): Promise<T> =>
  repetirNoImpasse(() =>
    db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pacote:${tenantId}`}), 0)`);
      return fn(tx);
    }),
  );
