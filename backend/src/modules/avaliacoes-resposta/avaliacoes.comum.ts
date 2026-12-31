import type { AuthUser } from '../../auth/auth-user';
import { NIL_UUID } from '../../auth/unidade-atual.decorator';
import { idDoAutor, nomeDoAutor } from '../../common/autor-da-acao';
import { avaliacoesComResposta } from '../../common/avaliacoes-com-resposta';
import { dataNoFusoDaLoja, FUSO_OPERACAO } from '../../common/data';
import type { AuditoriaService } from '../auditoria/auditoria.service';
import { conflito, lojasVisiveis, proibido, UUID, type Executor, type LojaDaCozinha } from '../cozinha/cozinha.comum';

// O que os serviços das avaliações com resposta dividem (fases RC1 e RC2; protótipo `mockups/regem-avaliacoes-e-clientes.html`; mig 647): a
// chave de ligar, quem está pedindo e que lojas vê, a hora da loja e a trilha. As lojas e as recusas são as da cozinha.

export { conflito, emMs, instante, linhas, listaPg, naoAchei, proibido, recusar, UUID, type Executor, type LojaDaCozinha as Loja } from '../cozinha/cozinha.comum';

/** Toda porta confere antes de ler o pedido e o banco: desligada, nada é lido, gravado, nem gasta PIN. */
export function exigirDisponivel(): void {
  if (!avaliacoesComResposta()) throw conflito('As avaliações com resposta ainda não estão disponíveis.', 'AVALIACOES_INDISPONIVEL');
}

export type Quem = { id: string | null; nome: string | null };
/** A sessão de suporte da DMS não é ninguém da loja: a linha fica sem o id e com o nome dela. */
export const quemFaz = (u: AuthUser): Quem => ({ id: idDoAutor(u), nome: nomeDoAutor(u) });

export const ehPresidente = (u: Pick<AuthUser, 'categoria'>): boolean => u.categoria === 'presidente';
/** A resposta sai com o nome da loja, à vista de todos: quem publica é o presidente ou o gerente da loja. */
export const podePublicar = (u: Pick<AuthUser, 'categoria'>): boolean => ehPresidente(u) || u.categoria === 'gerente';
export function exigirQuePublique(u: Pick<AuthUser, 'categoria'>): void {
  if (!podePublicar(u)) throw proibido('Quem responde às avaliações é o presidente ou o gerente.', 'SO_LEITURA');
}
/** Ligar o Google é entregar o perfil público da loja: só o presidente. */
export function exigirPresidente(u: Pick<AuthUser, 'categoria'>, porque = 'Só o presidente liga e desliga o Google.'): void {
  if (!ehPresidente(u)) throw proibido(porque, 'SO_PRESIDENTE');
}

/**
 * As lojas que quem pede vê: o presidente, a do seletor ou todas; os outros, a deles. Quem não tem loja no cadastro, numa empresa com mais
 * de uma, não vê nenhuma, e a recusa diz o porquê em vez de uma tela vazia (V37).
 */
export async function asLojasDe(ex: Executor, u: AuthUser, unidade: string | null): Promise<LojaDaCozinha[]> {
  const lojas = (unidade && !UUID.test(unidade)) || unidade === NIL_UUID ? [] : await lojasVisiveis(ex, u, unidade);
  if (!lojas.length) throw proibido('O seu acesso não está ligado a uma loja. Peça ao presidente para ligar.', 'SEM_LOJA');
  return lojas;
}
/** A avaliação que o lugar não disse de que loja é só aparece para o presidente, com todas as lojas na tela. */
export const veASemLoja = (u: Pick<AuthUser, 'categoria'>, unidade: string | null): boolean => ehPresidente(u) && !unidade;

/** O mesmo toque já serviu para outra coisa (V149). */
export const pedidoUsado = () => conflito('Este toque já foi usado para outra coisa. Atualize a tela e tente de novo.', 'PEDIDO_USADO');

// ─── a hora da loja ─────────────────────────────────────────────────────

export const diaDe = (ms: number, fuso: string | null): string => dataNoFusoDaLoja(new Date(ms), fuso);
export function horaDe(ms: number, fuso: string | null): string {
  const hora = (timeZone: string) => new Date(ms).toLocaleTimeString('en-GB', { timeZone, hour12: false }).slice(0, 5);
  try {
    return hora(fuso || FUSO_OPERACAO);
  } catch {
    return hora(FUSO_OPERACAO);
  }
}
/** "13/01". */
export const diaCurto = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

// ─── o log e a trilha ────────────────────────────────────────────────────

/** O erro que vai ao log: só o código e a primeira linha, nada do que a consulta levava. */
export function oErro(e: unknown): string {
  const erro = ((e as { cause?: unknown } | null)?.cause ?? e) as { code?: string; message?: string } | null;
  return `${erro?.code ? `[${erro.code}] ` : ''}${String(erro?.message ?? erro).split('\n')[0].slice(0, 200)}`;
}

/** A linha da trilha: que se respondeu, onde e com quantas letras. O texto fica na avaliação, e o que o cliente escreveu não entra aqui. */
export const naTrilha = (
  auditoria: Pick<AuditoriaService, 'registrar'>, u: AuthUser, acao: string, detalhe: Record<string, unknown>, de: { unidadeId: string | null; tipo: string; id: string },
): Promise<unknown> =>
  auditoria.registrar({
    tenantId: u.tenantId, atorId: idDoAutor(u), atorPerfil: u.categoria, tipo: 'avaliacoes', acao: `avaliacao_${acao}`, detalhe, origem: u.origem ?? 'web',
    unidadeId: de.unidadeId, entidadeTipo: de.tipo, entidadeId: de.id,
  });
