import { SQL, sql } from 'drizzle-orm';
import type { Pessoa } from './a-pessoa';
import { linhas } from './a-pessoa';
import type { Executor } from './dados.comum';
import { reais } from './dados.frases';
import { Contagem, ContagemDaEquipe, daPessoa, linhaDo } from './o-que-tem';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS PEÇAS DA CÓPIA (CD1): o que a pessoa leva é uma lista de partes, cada uma com blocos. Quem lê (`copia.ts`, `copia-da-equipe.ts`) monta os
// blocos em texto pronto; quem desenha (`copia-pdf.ts`) não sabe de quem é nem de onde veio.

/** A linha da lista "O que vai na cópia" que o bloco mostra. A prova confere: contou, está no papel. */
export type ChaveDaCopia =
  | keyof Contagem | 'contratos' | 'marcacoes' | 'recibos' | 'fotos' | 'escalas' | 'ferias' | 'comprovantes' | 'exames' | 'treinos' | 'entregas' | 'nomeacoes' | 'acidentes';
export interface Linha { forte?: string; texto: string }
export interface Bloco {
  chave?: ChaveDaCopia;
  titulo?: string;
  /** O rótulo e o valor: "Nome", "Bruna Teles". */
  campos?: [string, string][];
  linhas?: Linha[];
  nota?: string;
  /** Só na cópia de quem trabalhou na loja: o endereço de cada foto, que se busca depois, com rede. */
  fotos?: { quando: string; endereco: string }[];
}
export interface Secao { titulo: string; blocos: Bloco[] }
export type Resultado = { contagem: Contagem } | { equipe: ContagemDaEquipe; contador: string | null };
export interface CopiaLida { secoes: Secao[]; resultado: Resultado }

export const limpo = (v: unknown): string => String(v ?? '').replace(/\s+/g, ' ').trim();
export const dinheiro = (v: unknown): string => reais(Math.round(Number(v ?? 0) * 100));
/** Junta as partes em frases curtas; a vazia não entra. */
export const emFrases = (...partes: unknown[]): string =>
  partes.map(limpo).filter(Boolean).map((x) => (/[.!?…]$/.test(x) ? x : `${x}.`)).join(' ');
export const comVirgula = (...partes: unknown[]): string => partes.map(limpo).filter(Boolean).join(', ');
export const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
/** Só os campos com valor. */
export const campos = (...l: [string, unknown][]): [string, string][] => l.map(([r, v]) => [r, limpo(v)] as [string, string]).filter(([, v]) => v !== '');
export const simOuNao = (v: unknown): string => (v == null ? '' : v ? 'Sim' : 'Não');
/** O valor guardado em qualquer forma (texto, sim ou não, lista, partes), em texto. */
export const emTexto = (v: unknown): string =>
  typeof v === 'boolean' ? simOuNao(v) : v && typeof v === 'object' ? comVirgula(...Object.values(v).map(emTexto)) : limpo(v);
export const cepComTraco = (v: unknown): string => {
  const d = limpo(v).replace(/\D/g, '');
  return d.length === 8 ? `CEP ${d.slice(0, 5)}-${d.slice(5)}` : '';
};

/** A parte sem nenhum bloco com o que mostrar não existe. */
const temAlgo = (b: Bloco): boolean => !!(b.campos?.length || b.linhas?.length || b.fotos?.length);
export const secao = (titulo: string, ...blocos: (Bloco | null | undefined | false)[]): Secao[] => {
  const com = blocos.filter((b): b is Bloco => !!b && temAlgo(b));
  return com.length ? [{ titulo, blocos: com }] : [];
};

/** O dia e a hora no relógio da loja, já escritos pelo banco. `coluna`: escrita aqui, nunca de fora. */
export const noDia = (coluna: string, fuso: string): SQL => sql`to_char(${sql.raw(coluna)} at time zone ${fuso}, 'DD/MM/YYYY')`;
export const naHora = (coluna: string, fuso: string): SQL => sql`to_char(${sql.raw(coluna)} at time zone ${fuso}, 'DD/MM/YYYY "às" HH24:MI')`;
export const soODia = (coluna: string): SQL => sql`to_char(${sql.raw(coluna)}, 'DD/MM/YYYY')`;

export interface Leitor { ex: Executor; p: Pessoa; z: string }
/** As linhas dela numa tabela do mapa, pela mesma condição da contagem. */
export async function ler(l: Leitor, tabela: string, colunas: SQL, resto: SQL, mais?: SQL): Promise<any[]> {
  const de = daPessoa(linhaDo(tabela), l.p, mais);
  return de ? linhas(await l.ex.execute(sql`select ${colunas} ${de} ${resto}`)) : [];
}
