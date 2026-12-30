import type { AuthUser } from '../../auth/auth-user';
import type { DrizzleDB } from '../../db/drizzle.module';
import { lerLojas } from '../prazos-pessoas/prazos-pessoas.leitura';
import { lerLojaDaSaude, type LojaLida } from './loja.leitura';
import { lojaNaTela, type LojaNaTela } from './loja-na-tela';
import { conflito, naoAchei, naVezDaEmpresa, oQueVe, podeGravar, podeMexer, recusa, UUID, type Executor } from './saude-trabalho.comum';

// UMA LOJA, para ler e para gravar: qual é, se quem pede a vê, e o caminho que toda gravação da parte "Loja" faz, na mesma ordem. A vez da
// empresa; a loja como está agora, no recorte de quem pede (404); o toque que a rede repetiu; a versão do que a tela mostrou (409, com a loja
// de agora); as recusas; a linha e a trilha. Só então, fora da transação, a loja como ficou.

export interface LojaAberta {
  l: LojaLida;
  lojas: Array<{ id: string; nome: string }>;
}
const naoAcheiALoja = () => naoAchei('Esta loja não está na sua lista.', 'LOJA_NAO_ENCONTRADA');

/**
 * A loja pedida ou, sem nenhuma, a do acesso de quem pede; o presidente que está em "Todas as lojas" começa pela primeira. De outra empresa,
 * fora do acesso ou inexistente: a mesma resposta.
 */
export async function abrirLoja(ex: Executor, u: AuthUser, unidade: string | null, loja: string | null, agora: Date): Promise<LojaAberta> {
  const v = oQueVe(u, unidade);
  const pedida = loja?.toLowerCase() ?? null;
  if (pedida && (!UUID.test(pedida) || (!v.presidente && pedida !== v.unidade))) throw naoAcheiALoja();
  const { todas } = await lerLojas(ex, v.tenantId, agora);
  if (!todas.length) throw conflito('A empresa ainda não tem loja cadastrada.', 'SEM_LOJA');
  const id = pedida ?? v.unidade ?? todas[0].id!;
  if (!todas.some((x) => x.id === id)) throw naoAcheiALoja();
  return { l: await lerLojaDaSaude(ex, v, id, agora), lojas: v.unidade || todas.length < 2 ? [] : todas.map((x) => ({ id: x.id!, nome: x.nome })) };
}

/** A loja como quem pede a vê, com o que ele pode fazer nela. */
export const lojaParaEla = (u: AuthUser, { l, lojas }: LojaAberta): LojaNaTela =>
  lojaNaTela(l, { presidente: oQueVe(u, l.loja.id).presidente, grava: podeGravar(u), mexeEm: (p) => podeMexer(u, p), lojas });

/** O que toda gravação da loja devolve. */
export interface AnotadoNaLoja {
  /** A frase do aviso na tela. */
  feito: string;
  /** Já estava assim: nada foi gravado de novo. */
  repetido: boolean;
  /** A linha que ficou, quando a tela precisa dela. */
  anotacao: string | null;
  loja: LojaNaTela;
}
export type FeitoNaLoja = Pick<AnotadoNaLoja, 'feito'> & Partial<Pick<AnotadoNaLoja, 'repetido' | 'anotacao'>>;

/** `fazer` só mexe no banco, e só pelo `tx`: num impasse, tudo se repete do começo. */
export async function naLoja(
  db: DrizzleDB, u: AuthUser, unidade: string | null, loja: string, agora: Date, fazer: (tx: Executor, l: LojaLida) => Promise<FeitoNaLoja>,
): Promise<AnotadoNaLoja> {
  const { feito, repetido = false, anotacao = null } = await naVezDaEmpresa(db, u.tenantId, async (tx) => fazer(tx, (await abrirLoja(tx, u, unidade, loja, agora)).l));
  return { feito, repetido, anotacao, loja: lojaParaEla(u, await abrirLoja(db, u, unidade, loja, agora)) };
}

/** Mudou depois que a pessoa abriu a loja: nada é gravado, e ela recebe como está agora. */
export function conferirVersaoDaLoja(u: AuthUser, l: LojaLida, versao: string): void {
  if (l.versao !== versao) throw conflito('Esta loja mudou depois que você abriu. Nada foi gravado: confira de novo.', 'LOJA_MUDOU', { loja: lojaParaEla(u, { l, lojas: [] }) });
}

/** A pessoa que o diálogo ofereceu, que tem de ser DESTA loja. */
export function pessoaDaLoja(l: LojaLida, id: string) {
  const x = l.pessoas.find((p) => p.p.id === id.toLowerCase());
  if (!x) throw recusa(`Esta pessoa não está na equipe de ${l.loja.nome}.`, 'PESSOA_FORA_DA_LOJA');
  return x;
}
