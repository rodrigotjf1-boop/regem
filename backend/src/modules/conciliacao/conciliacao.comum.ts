import { ConflictException, ForbiddenException, HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import type { DrizzleDB } from '../../db/drizzle.module';
import type { Executor } from './conciliacao.fontes';
import type { Loja } from './conciliacao.montagem';
import { conciliacaoDisponivel } from './conciliacao.regras';

// As peças que os serviços da conciliação dividem: a chave de ligar, quem pede, de quais lojas ele vê, o retrato de leitura e as
// recusas com o motivo em `code`. Nenhuma conta mora aqui.

export const recusa = (message: string, code: string, details?: unknown) =>
  new HttpException({ message, code, ...(details ? { details } : {}) }, HttpStatus.BAD_REQUEST);
export const conflito = (message: string, code: string, details?: unknown) =>
  new ConflictException({ message, code, ...(details ? { details } : {}) });
export const proibido = (message: string, code: string, details?: unknown) =>
  new ForbiddenException({ message, code, ...(details ? { details } : {}) });
export const naoAchei = (message: string, code: string) => new NotFoundException({ message, code });

/** Toda porta confere antes de ler o pedido e o banco: desligada, nada é lido nem gravado, e nenhuma tentativa de PIN se gasta. */
export function exigirDisponivel(): void {
  if (!conciliacaoDisponivel()) throw conflito('A conciliação ainda não está disponível.', 'CONCILIACAO_INDISPONIVEL');
}

// ── quem pede ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Quem age, como fica no histórico. */
export interface QuemFaz {
  id: string;
  nome: string | null;
}
export const quemFaz = (u: AuthUser): QuemFaz => ({ id: u.colaboradorId, nome: u.nome?.trim() || null });

export const ehPresidente = (u: Pick<AuthUser, 'categoria'>): boolean => u.categoria === 'presidente';

/** CN-13: a conciliação e as decisões dela são só do presidente. O papel da rota já recusa; aqui, de novo. */
export function exigirPresidente(u: Pick<AuthUser, 'categoria'>): void {
  if (!ehPresidente(u)) throw proibido('Só o presidente vê e decide a conciliação.', 'SO_PRESIDENTE');
}

/** Taxa e reais: o presidente sempre; os outros, só com "Ver valores em R$" (CN-13). */
export const veValores = (u: Pick<AuthUser, 'categoria' | 'permissoes'>): boolean => ehPresidente(u) || !!u.permissoes?.ver_financeiro;

/** O que a pessoa enxerga: as lojas dela, a escolhida (nula = todas) e se uma linha entra na conta dela. */
export interface Escopo {
  lojas: Loja[];
  escolhida: string | null;
  serve: (unidadeId: string | null) => boolean;
}

/**
 * A loja do pedido, conferida na empresa (V130). A do seletor do alto (`@UnidadeAtual`) vence a do filtro da tela, que só o presidente
 * tem. Sem nenhuma, "todas" é só dele; ao gerente a loja sempre vem no pedido, e só não vem quando a empresa tem uma loja só.
 */
export function escopoDe(u: Pick<AuthUser, 'categoria'>, lojas: readonly Loja[], unidade: string | null, loja: string | null = null): Escopo {
  const ativas = lojas.filter((l) => l.ativa);
  const escolhida = (unidade ?? (ehPresidente(u) ? loja : null))?.toLowerCase() ?? null;
  if (escolhida !== null) {
    // A loja apagada continua podendo ser vista por quem a escolhe: os meses dela existem.
    const l = lojas.find((x) => x.id === escolhida);
    if (l) return { lojas: [l], escolhida: l.id, serve: (x) => x === l.id };
    throw ehPresidente(u) ? naoAchei('Loja não encontrada.', 'LOJA_NAO_ENCONTRADA') : semLoja();
  }
  if (!ehPresidente(u) && ativas.length !== 1) throw semLoja();
  return ehPresidente(u) ? { lojas: ativas, escolhida: null, serve: () => true } : { lojas: ativas, escolhida: ativas[0].id, serve: (x) => x === ativas[0].id };
}
const semLoja = () => proibido('O seu acesso não está ligado a uma loja. Peça ao presidente para ligar.', 'SEM_LOJA');

// ── a leitura num instante só ───────────────────────────────────────────────────────────────────────────────────────────────────

/** Várias consultas, um retrato: a conta do mês nunca mistura o extrato de antes com o de depois de uma importação. */
export const RETRATO = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;
export const noRetrato = <T>(db: DrizzleDB, ler: (ex: Executor) => Promise<T>): Promise<T> => db.transaction((tx) => ler(tx), RETRATO);
