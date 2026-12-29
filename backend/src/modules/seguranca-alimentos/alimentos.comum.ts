import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { temUmaDe, type AreaDoPerfil } from '../../auth/permissoes';
import { NIL_UUID } from '../../auth/unidade-atual.decorator';
import { idDoAutor, nomeDoAutor } from '../../common/autor-da-acao';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { segurancaDosAlimentosDisponivel } from '../../common/seguranca-dos-alimentos';
import type { DrizzleDB } from '../../db/drizzle.module';
import type { AuditoriaService } from '../auditoria/auditoria.service';
import { conflito, lojaDaTela, lojasVisiveis, proibido, recusar, UUID, type Executor, type LojaDaCozinha } from '../cozinha/cozinha.comum';

// As peças que os serviços da segurança dos alimentos dividem (fases S3 a S5; protótipo `mockups/regem-seguranca-dos-alimentos.html`; mig
// 637): a chave de ligar, quem está pedindo e que lojas vê, a vez de quem grava e a trilha. As lojas, o estado delas e as recusas são os
// da cozinha (S1), que continua ligada por loja e não depende desta chave.

export {
  conflito, cortar, emMs, fotoDaEmpresa, instante, linhas, listaPg, lojaDaEscrita, lojaDaTela, lojasVisiveis, naoAchei, proibido, recusar, ufDaLoja, ufsDasLojas, UUID,
  type Executor, type LojaDaCozinha,
} from '../cozinha/cozinha.comum';

// ─── A chave ─────────────────────────────────────────────────────────────────

export { segurancaDosAlimentosDisponivel } from '../../common/seguranca-dos-alimentos';

/** Toda porta confere antes de ler o pedido e o banco: desligada, nada é lido, gravado, nem gasta PIN. */
export function exigirDisponivel(): void {
  if (!segurancaDosAlimentosDisponivel()) throw conflito('A segurança dos alimentos ainda não está disponível.', 'ALIMENTOS_INDISPONIVEL');
}

// ─── Quem pede ────────────────────────────────────────────────────────────────

export type Quem = { id: string | null; nome: string | null; perfil: string };
/** A sessão de suporte da DMS não é ninguém da loja: a linha fica sem o id e com o nome dela. */
export const quemFaz = (u: AuthUser): Quem => ({ id: idDoAutor(u), nome: nomeDoAutor(u), perfil: u.categoria });

export const ehPresidente = (u: Pick<AuthUser, 'categoria'>): boolean => u.categoria === 'presidente';
export const ehGerente = (u: Pick<AuthUser, 'categoria'>): boolean => u.categoria === 'gerente';

/** Quem anota, manda e tira de venda é o presidente ou o gerente da loja. O suporte da DMS só lê. */
export const podeGravar = (u: Pick<AuthUser, 'categoria'>): boolean => ehPresidente(u) || ehGerente(u);
export function exigirQueGrave(u: Pick<AuthUser, 'categoria'>): void {
  if (!podeGravar(u)) throw proibido('Este acesso só lê. Quem anota é o presidente ou o gerente.', 'SO_LEITURA');
}
export function exigirPresidente(u: Pick<AuthUser, 'categoria'>): void {
  if (!ehPresidente(u)) throw proibido('Só o presidente faz isto.', 'SO_PRESIDENTE');
}

/** A lista dos recolhidos abre com o "ver" do Estoque, onde ela mora, ou com o Checklist, por onde chega a tarefa de conferir o lote. */
export const VE_OS_RECOLHIDOS: readonly AreaDoPerfil[] = ['estoque', 'checklist'];
/** Conferir o lote, guardar a foto, imprimir a etiqueta e mandar ler a lista gravam: no Estoque, só com o "editar", como o resto dele. */
export const CUIDA_DOS_RECOLHIDOS: readonly AreaDoPerfil[] = ['checklist', ['estoque', 'editar']];
/** Tirar de venda: quem atende (o caso), quem cuida do cadastro (a lista) e quem cuida dos recolhidos. */
export const TIRA_DE_VENDA: readonly AreaDoPerfil[] = ['pedidos', 'loja', ...CUIDA_DOS_RECOLHIDOS];

type DaSessao = Pick<AuthUser, 'categoria' | 'permissoes'>;
export const cuidaDosRecolhidos = (u: DaSessao): boolean => podeGravar(u) && (ehPresidente(u) || temUmaDe(u.permissoes, CUIDA_DOS_RECOLHIDOS));
export function exigirQueCuideDosRecolhidos(u: DaSessao): void {
  exigirQueGrave(u);
  if (!cuidaDosRecolhidos(u)) throw proibido('O seu perfil só vê os recolhidos. Para conferir, ele precisa de "Checklist & registros" ou de editar o "Estoque".', 'SO_LEITURA');
}

/**
 * As lojas que quem pede vê: o presidente, a do seletor ou todas; os outros, a deles. Quem não tem loja no cadastro, numa empresa com mais
 * de uma, não vê nenhuma, e a recusa diz o porquê em vez de uma tela vazia (V37).
 */
export async function asLojasDe(ex: Executor, u: AuthUser, unidade: string | null): Promise<LojaDaCozinha[]> {
  if ((unidade && !UUID.test(unidade)) || unidade === NIL_UUID) throw proibido('O seu acesso não está ligado a uma loja. Peça ao presidente para ligar.', 'SEM_LOJA');
  const lojas = await lojasVisiveis(ex, u, unidade);
  if (!lojas.length) throw proibido('O seu acesso não está ligado a uma loja. Peça ao presidente para ligar.', 'SEM_LOJA');
  return lojas;
}

/** A loja que a tela mostra, uma por vez: a pedida ou a primeira; e as outras, para o seletor. */
export async function aLojaDaTela(ex: Executor, u: AuthUser, unidade: string | null, lojaId?: string | null): Promise<{ loja: LojaDaCozinha; lojas: LojaDaCozinha[] }> {
  const lojas = await asLojasDe(ex, u, unidade);
  return { loja: lojaDaTela(lojas, lojaId), lojas };
}
/** A loja em que se grava: a que a tela mostrou, conferida entre as que a pessoa vê. Sem dizer qual, só quando há uma. */
export async function aLojaDaGravacao(ex: Executor, u: AuthUser, unidade: string | null, lojaId?: string | null): Promise<LojaDaCozinha> {
  const lojas = await asLojasDe(ex, u, unidade);
  if (!lojaId && lojas.length > 1) recusar('Escolha a loja.', 'ESCOLHA_A_LOJA');
  return lojaDaTela(lojas, lojaId);
}

/** O mesmo toque já serviu para outra coisa (V149). */
export const pedidoUsado = () => conflito('Este toque já foi usado para outra coisa. Atualize a tela e tente de novo.', 'PEDIDO_USADO');

// ─── A vez de quem grava ───────────────────────────────────────────────────────────

export const travaDaEmpresa = (tenantId: string): string => `alimentos:${tenantId}`;
/**
 * Uma gravação da segurança dos alimentos por vez em cada empresa, inteira: quem chega depois lê o que a primeira gravou. A trava é sempre a
 * PRIMEIRA instrução, e no impasse tudo se repete do começo: `fn` só mexe no banco, e só pelo `tx`.
 */
export const naVezDaEmpresa = <T>(db: DrizzleDB, tenantId: string, fn: (tx: Executor) => Promise<T>): Promise<T> =>
  repetirNoImpasse(() =>
    db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${travaDaEmpresa(tenantId)}), 0)`);
      return fn(tx);
    }),
  );

/** A assinatura curta do que a pessoa viu: mudou depois, a gravação volta com o estado de agora (V141). */
export const versaoDoQueViu = (oQueViu: unknown): string => createHash('sha256').update(JSON.stringify(oQueViu)).digest('hex').slice(0, 24);

/** O erro que vai ao log: só o código e a primeira linha, nada do que a consulta levava. */
export function oErro(e: unknown): string {
  const erro = ((e as { cause?: unknown } | null)?.cause ?? e) as { code?: string; message?: string } | null;
  return `${erro?.code ? `[${erro.code}] ` : ''}${String(erro?.message ?? erro).split('\n')[0].slice(0, 200)}`;
}

/**
 * A linha da auditoria entra na mesma transação: ou as duas, ou nenhuma. Sempre a ÚLTIMA instrução (ela segura a corrente da empresa). A
 * trilha guarda QUE mudou, com o dia: o motivo de alguém sair da comida não existe em lugar nenhum, nem aqui.
 */
export async function anotar(
  auditoria: Pick<AuditoriaService, 'registrarNaTransacao'>, tx: Executor, u: Pick<AuthUser, 'tenantId' | 'categoria' | 'origem'> & Partial<AuthUser>, acao: string,
  detalhe: Record<string, unknown>, de?: { unidadeId?: string | null; tipo?: string | null; id?: string | null },
): Promise<void> {
  await auditoria.registrarNaTransacao(tx, {
    tenantId: u.tenantId, atorId: idDoAutor(u as AuthUser), atorPerfil: u.categoria, tipo: 'seguranca_alimentos', acao: `alimentos_${acao}`, detalhe, origem: u.origem ?? 'web',
    unidadeId: de?.unidadeId ?? null, entidadeTipo: de?.tipo ?? null, entidadeId: de?.id ?? null,
  });
}
