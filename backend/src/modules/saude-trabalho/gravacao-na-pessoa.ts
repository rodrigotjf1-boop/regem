import { NotFoundException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import type { DrizzleDB } from '../../db/drizzle.module';
import { diaBr } from './frases-da-saude';
import type { GavetaDaPessoa } from './pessoa-na-tela';
import type { ComoConfirma } from './regras-da-saude';
import { conflito, exigirQueMexa, idDaPessoa, linhas, naVezDaEmpresa, quemFaz, recusa, type Executor } from './saude-trabalho.comum';
import type { PessoaLida } from './saude-trabalho.leitura';
import { abrirPessoa, gavetaDe, type Aberta } from './saude-trabalho.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ANOTAR ALGO DE UMA PESSOA: o caminho que todas as gravações fazem, na mesma ordem. A vez da empresa; a pessoa como está agora, no recorte
// de quem pede (404); se ele pode anotar dela (403); o toque que a rede repetiu; a mesma coisa já anotada; a versão do que a tela mostrou
// (409, com a gaveta de agora); as recusas; a linha e a trilha. Só então, fora da transação, a gaveta como ficou.

/** O que toda gravação devolve. */
export interface Anotado {
  /** A frase do aviso na tela. */
  feito: string;
  /** Já estava assim: nada foi gravado de novo. */
  repetido: boolean;
  /** A linha que ficou, como os botões da gaveta a chamam ("treino/<id>"): a foto escolhida no mesmo diálogo vai para ela. */
  anotacao: string | null;
  /** Como ficou. Nula se a pessoa saiu da equipe neste meio tempo. */
  gaveta: GavetaDaPessoa | null;
}
export type Feito = Pick<Anotado, 'feito'> & Partial<Pick<Anotado, 'repetido' | 'anotacao'>>;

/** O registro igual já existe: outro aparelho anotou primeiro. */
export const jaEstava = (anotacao: string): Feito => ({ feito: 'Já estava anotado.', repetido: true, anotacao });

/** `fazer` só mexe no banco, e só pelo `tx`: num impasse, tudo se repete do começo. */
export async function naPessoa(
  db: DrizzleDB, u: AuthUser, unidade: string | null, pessoa: string, agora: Date, fazer: (tx: Executor, a: Aberta, id: string) => Promise<Feito>,
): Promise<Anotado> {
  const id = idDaPessoa(pessoa);
  const { feito, repetido = false, anotacao = null } = await naVezDaEmpresa(db, u.tenantId, async (tx) => {
    const a = await abrirPessoa(tx, u, unidade, id, agora);
    exigirQueMexa(u, { id, nivel: (a.x ?? a.s).nivel });
    return fazer(tx, a, id);
  });
  return { feito, repetido, anotacao, gaveta: await gavetaOuNada(db, u, unidade, id, agora) };
}

export async function gavetaOuNada(db: Executor, u: AuthUser, unidade: string | null, id: string, agora: Date): Promise<GavetaDaPessoa | null> {
  try {
    return await gavetaDe(db, u, await abrirPessoa(db, u, unidade, id, agora));
  } catch (e) {
    if (e instanceof NotFoundException) return null;
    throw e;
  }
}

/** Quase tudo é de quem trabalha hoje: de quem já saiu, só o exame de saída. */
export function quemTrabalha(a: Aberta): PessoaLida {
  if (a.x) return a.x;
  throw conflito(`${a.s.nome} já saiu. Aqui só se anota o exame de saída.`, 'JA_SAIU');
}

/** Mudou depois que a pessoa abriu a gaveta: nada é gravado, e ela recebe como está agora. */
export async function conferirVersao(tx: Executor, u: AuthUser, a: Aberta, versao: string): Promise<void> {
  const nome = a.x ? a.x.p.nome : a.s.nome;
  if ((a.x ?? a.s).versao !== versao)
    throw conflito(`Os dados de ${nome} mudaram depois que você abriu. Nada foi gravado: confira de novo.`, 'PESSOA_MUDOU', { gaveta: await gavetaDe(tx, u, a) });
}

export function conferirDia(dia: string, { de, ate }: { de: string; ate: string }): void {
  if (dia < de || dia > ate) throw recusa(de === ate ? `Só vale ${diaBr(ate)}.` : `Escolha um dia de ${diaBr(de)} a ${diaBr(ate)}.`, 'DIA_FORA');
}

/** Quem confirma um treino ou uma entrega é a pessoa: no celular dela ou, no ajuste "no papel", com a foto do que ela assinou. */
export const faltaConfirmar = (confirma: ComoConfirma, nome: string): string => (confirma === 'celular' ? `Falta ${nome} confirmar.` : 'Falta a foto do papel assinado.');

export type TabelaDaPessoa = 'sst_exame' | 'sst_mudanca' | 'sst_treino' | 'sst_entrega';

/**
 * A linha que o mesmo toque já gravou, ou nula: a rede que repete recebe a resposta da primeira, mesmo que alguém já tenha desfeito. O toque
 * de outra pessoa, ou com outro conteúdo, é recusado. `dito`: o que a tela editou, como o banco o guarda.
 */
export async function mesmoToque(
  tx: Executor, u: AuthUser, tabela: TabelaDaPessoa, id: string, pedido: string, dito: Record<string, string | number | boolean | null>,
): Promise<string | null> {
  const colunas = sql.join(Object.keys(dito).map((c): SQL => (c === 'dia' ? sql`to_char(dia, 'YYYY-MM-DD') as dia` : sql`${sql.identifier(c)}`)), sql`, `);
  const [l] = linhas(
    await tx.execute(sql`
      select id::text as linha, colaborador_id::text as pessoa, anotado_por::text as por, ${colunas} from ${sql.identifier(tabela)}
       where tenant_id = ${u.tenantId}::uuid and pedido = ${pedido}::uuid limit 1`),
  );
  if (!l) return null;
  const igual = l.pessoa === id && l.por === quemFaz(u).id && Object.entries(dito).every(([c, v]) => (l as any)[c] === v);
  if (!igual) throw pedidoUsado();
  return l.linha;
}
export const pedidoUsado = () => conflito('Este toque já foi usado para outra coisa. Atualize a tela e tente de novo.', 'PEDIDO_USADO');
