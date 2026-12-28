// A CONTAGEM DE 31/12 feita depois da virada (PC-12): parte do que foi contado, devolve o que saiu e tira o que entrou no meio do caminho.
// Funções puras. Só entra e sai o que passou pelo estoque de verdade (entrada e saída); o ajuste é a própria contagem acertando o saldo.
import { centavosDaLinha } from '../../common/total-da-venda';

/** Uma leitura da contagem: quanto a pessoa contou, em que dia da loja e em que instante. */
export type Leitura = { itemId: string; contado: number; dia: string; em: Date };
/** O que mexeu no item: a quantidade é sempre positiva, e o tipo diz o lado. `dia` é o dia da loja em que aconteceu; `em`, a hora em que foi lançado. */
export type Movimento = { itemId: string; tipo: 'entrada' | 'saida'; quantidade: number; dia: string; em: Date };

/** Tira a sobra do ponto flutuante: 0,1 + 0,2 é 0,3. */
const redondo = (n: number): number => Number(n.toPrecision(12));

/**
 * Das leituras de um item dentro da janela (de 31/12 a 05/01), a que está mais perto da virada. Empate: a mais nova. `virada` é a meia-noite
 * de 31/12 para 01/01 no relógio da loja.
 */
export function leituraQueVale(leituras: readonly Leitura[], janela: { de: string; ate: string }, virada: Date): Leitura | null {
  const longe = (l: Leitura): number => Math.abs(l.em.getTime() - virada.getTime());
  return leituras
    .filter((l) => l.dia >= janela.de && l.dia <= janela.ate)
    .reduce<Leitura | null>((melhor, l) => (!melhor || longe(l) < longe(melhor) || (longe(l) === longe(melhor) && l.em > melhor.em) ? l : melhor), null);
}

export type NaVirada = {
  /** Quanto havia na virada do ano. Pode dar menos que zero, quando falta lançar uma entrada ou uma saída. */
  quantidade: number;
  entrou: number;
  saiu: number;
};

/**
 * Quanto havia do item na virada de `ultimoDia` (31/12), a partir do que foi contado.
 *
 * Contado depois da virada: tudo o que aconteceu de 01/01 até a hora da contagem se desfaz (o que saiu volta, o que entrou sai). O que
 * foi lançado depois da hora da contagem não conta, a não ser que tenha acontecido num dia anterior a ela: a nota de 01/01 digitada no
 * dia 3 já estava na prateleira contada no dia 2.
 *
 * Contado ainda em 31/12: o que entrou e saiu dali até a virada se soma.
 */
export function naVirada(l: Leitura, movimentos: readonly Movimento[], ultimoDia: string): NaVirada {
  const antesDaVirada = l.dia <= ultimoDia;
  const noMeio = movimentos.filter((m) => {
    if (m.itemId !== l.itemId) return false;
    if (antesDaVirada) return m.dia === l.dia && m.em > l.em;
    return m.dia > ultimoDia && (m.dia < l.dia || (m.dia === l.dia && m.em <= l.em));
  });
  const doTipo = (tipo: Movimento['tipo']): number => redondo(noMeio.filter((m) => m.tipo === tipo).reduce((s, m) => s + m.quantidade, 0));
  const entrou = doTipo('entrada');
  const saiu = doTipo('saida');
  return { quantidade: redondo(antesDaVirada ? l.contado + entrou - saiu : l.contado - entrou + saiu), entrou, saiu };
}

export type ItemDaContagem = NaVirada & {
  itemId: string;
  nome: string;
  unidade: string;
  contado: number;
  dia: string;
  /** O custo médio do dia 31/12; `deHoje`, quando a foto daquele dia não existe e vale o custo de agora. */
  custo: number;
  deHoje: boolean;
  /** O valor na virada, em centavos. O que deu menos que zero não tem valor: vai dito, fora do total. */
  centavos: number | null;
};

export const comValor = (i: Omit<ItemDaContagem, 'centavos'>): ItemDaContagem => ({
  ...i,
  centavos: i.quantidade < 0 ? null : centavosDaLinha(i.custo, i.quantidade),
});
export const totalDaContagem = (itens: readonly ItemDaContagem[]): number => itens.reduce((s, i) => s + (i.centavos ?? 0), 0);
export const abaixoDeZero = (itens: readonly ItemDaContagem[]): number => itens.filter((i) => i.centavos === null).length;
