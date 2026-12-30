import { junta, mil } from '../dados-da-loja/dados.frases';
import { quanto } from '../compras-prontas/quanto-pedir.textos';
import { type BebidaDaConta, type NotaDaPasta, temNota } from './pasta.fatos';

// A CONTA QUE O FISCAL FAZ (QF3): o que tinha, mais o que entrou com nota, menos o que vendeu, contra o que foi contado. Ela mostra a diferença e a compra
// sem nota do jeito que estão: nenhuma linha sai da conta, e nada aqui explica nem desculpa a diferença.

/** A conta em ponto flutuante não inventa casa: 0,05 × 691 volta 34,55 (V157). */
export const limpo = (n: number): number => Number(n.toPrecision(12));

export interface ContaDaBebida {
  itemId: string;
  nome: string;
  /** Em doses, quando toda venda leva a mesma quantidade; senão, na unidade do estoque. */
  emDoses: boolean;
  unidade: string;
  tinha: number;
  comNota: number;
  semNota: number;
  /** Até o dia em que a loja contou: é o que a conta compara. */
  vendeu: number;
  /** No período inteiro: é o que a pasta diz que vendeu. */
  vendeuTudo: number;
  perdas: number;
  producao: number;
  deveria: number;
  contou: number | null;
  contouEm: string | null;
  /** O que foi contado menos o que deveria ter. Negativo = falta. */
  sobra: number | null;
}

export function contaDaBebida(b: BebidaDaConta): ContaDaBebida {
  const emDoses = !!b.dose && b.dose > 0;
  // A divisão volta quebrada na última casa (253,9999999): a dose se conta até o milésimo de milésimo, muito abaixo do que alguém mede.
  const em = (n: number): number => (emDoses ? Math.round((n / (b.dose as number)) * 1e6) / 1e6 : limpo(n));
  const p = b.ateAContagem ?? b;
  const deveria = limpo(em(b.tinha) + em(p.comNota) - em(p.vendeu));
  const contou = b.contou ? em(b.contou.quantidade) : null;
  return {
    itemId: b.itemId, nome: b.nome, emDoses, unidade: emDoses ? 'dose' : b.unidade, tinha: em(b.tinha), comNota: em(p.comNota), semNota: em(p.semNota), vendeu: em(p.vendeu),
    vendeuTudo: em(b.vendeu), perdas: em(p.perdas), producao: em(p.producao ?? 0), deveria, contou, contouEm: b.contou?.dia ?? null, sobra: contou === null ? null : limpo(contou - deveria),
  };
}

/** "1.266 doses", "12,5 litros": o número como a tela o escreve. */
export const quantoDaConta = (n: number, c: Pick<ContaDaBebida, 'emDoses' | 'unidade'>): string =>
  c.emDoses ? `${mil(Math.round(n * 100) / 100)} ${Math.abs(n) === 1 ? 'dose' : 'doses'}` : quanto(n, c.unidade);

const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);
/** A diferença que vale uma frase: a que passa de 5% do que se vendeu, ou a da bebida que entrou sem nota. A tabela mostra todas. */
const PARTE_QUE_SE_DIZ = 0.05;
const chamaAtencao = (c: ContaDaBebida): boolean => c.sobra !== null && c.sobra !== 0 && (c.semNota > 0 || Math.abs(c.sobra) > c.vendeu * PARTE_QUE_SE_DIZ);

/** "Gin: sobram 29 doses. É quase o que veio sem nota: 30." Só o número: quem explica é a pessoa, com quem responde. */
export function fraseDaDiferenca(c: ContaDaBebida): string | null {
  if (!chamaAtencao(c)) return null;
  const sobra = c.sobra as number;
  const n = Math.abs(sobra);
  const verbo = sobra > 0 ? (n === 1 ? 'sobra' : 'sobram') : n === 1 ? 'falta' : 'faltam';
  const frase = `${c.nome}: ${verbo} ${quantoDaConta(n, c)}.`;
  if (sobra > 0 && c.semNota > 0) {
    const perto = Math.abs(c.semNota - sobra) / c.semNota;
    const compara = perto === 0 ? 'É o que veio' : perto <= 0.1 ? 'É quase o que veio' : 'Veio outro tanto';
    return `${frase} ${compara} sem nota: ${quantoDaConta(c.semNota, c)}.`;
  }
  if (sobra > 0) return frase;
  return [frase, ...(c.perdas > 0 ? [`A loja anotou ${quantoDaConta(c.perdas, c)} de perda.`] : []), ...(c.producao > 0 ? [`Para a produção da casa: ${quantoDaConta(c.producao, c)}.`] : [])].join(' ');
}
export const frasesDaConta = (l: readonly ContaDaBebida[]): string[] => l.map(fraseDaDiferenca).filter((f): f is string => !!f);

/** A soma em doses de todas, quando todas saem em doses. */
export const dosesDeTodas = (l: readonly ContaDaBebida[]): number | null => (l.length && l.every((c) => c.emDoses) ? limpo(l.reduce((s, c) => s + c.vendeuTudo, 0)) : null);

const SOLTA = /^(un|und|unid|unidade|unidades|garrafa|garrafas|gf|gfa|pc|pç|peca|peça)$/i;
/** A garrafa conta uma a uma; o que se controla em litro ou em caixa, na unidade dele. */
export const emGarrafas = (unidade: string): boolean => SOLTA.test(unidade.trim());
const quantoVeio = (q: number, unidade: string): string => (emGarrafas(unidade) ? `${mil(q)} ${q === 1 ? 'garrafa' : 'garrafas'}` : quanto(q, unidade));

/** "68 garrafas", "12 litros e 6 garrafas": o que entrou, somando só o que tem a mesma medida. */
export function quantoEntrou(notas: readonly NotaDaPasta[]): string {
  const por = new Map<string, number>();
  for (const i of notas.flatMap((n) => n.itens)) {
    const u = emGarrafas(i.unidade) ? 'garrafa' : i.unidade.trim();
    por.set(u, limpo((por.get(u) ?? 0) + i.quantidade));
  }
  return junta([...por].map(([u, q]) => quantoVeio(q, u)));
}
/** "12 de cachaça e 6 de vodca" quando tudo é garrafa; senão, cada uma com a medida dela. */
export const oQueVeioNela = (n: Pick<NotaDaPasta, 'itens'>): string =>
  junta(n.itens.map((i) => (emGarrafas(i.unidade) ? `${mil(i.quantidade)} de ${minuscula(i.nome)}` : `${quanto(i.quantidade, i.unidade)} de ${minuscula(i.nome)}`)));
/** "2 garrafas de gin". */
export const oQueFaltaNela = (n: Pick<NotaDaPasta, 'itens'>): string => junta(n.itens.map((i) => `${quantoVeio(i.quantidade, i.unidade)} de ${minuscula(i.nome)}`));

export const semNota = (l: readonly NotaDaPasta[]): NotaDaPasta[] => l.filter((n) => !temNota(n));
export const comNota = (l: readonly NotaDaPasta[]): NotaDaPasta[] => l.filter(temNota);
