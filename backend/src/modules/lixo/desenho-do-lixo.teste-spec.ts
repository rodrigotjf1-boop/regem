import type { Anotacao, Mudanca } from './o-que-se-repete';

// A ABA "O LIXO" DO PROTÓTIPO (`mockups/regem-quanto-preparar.html`), com as mesmas anotações inventadas de lá: serve às specs da conta, da rota e
// do roteiro, para conferir que elas dão o que o dono aprovou no desenho. Nada aqui é de loja de verdade.

export const HOJE = '2027-06-11';
export const COISAS = {
  burger: { nome: 'Hambúrguer de 150 g', unidade: 'un', custo: 410 },
  batata: { nome: 'Batata cortada', unidade: 'kg', custo: 690 },
  molho: { nome: 'Molho da casa', unidade: 'kg', custo: 1480 },
  cebola: { nome: 'Cebola caramelizada', unidade: 'kg', custo: 1250 },
  frango: { nome: 'Filé de frango marinado', unidade: 'kg', custo: 2390 },
  brownie: { nome: 'Brownie', unidade: 'un', custo: 390 },
  alface: { nome: 'Alface americana', unidade: 'kg', custo: 890 },
  tomate: { nome: 'Tomate', unidade: 'kg', custo: 790 },
  pao: { nome: 'Pão de brioche', unidade: 'un', custo: 165 },
} as const;
export type Coisa = keyof typeof COISAS;
export type LojaDoDesenho = 'c' | 'n';
const [SO, VA, PR, QU] = ['Sobra do dia', 'Validade', 'Preparo', 'Queda'];

/** [dia, loja, item, quanto, motivo] */
export const ANOTADAS: [string, LojaDoDesenho, Coisa, number, string][] = [
  ['2027-05-19', 'c', 'alface', 2.2, VA], ['2027-05-20', 'c', 'brownie', 2, VA], ['2027-05-25', 'n', 'molho', 1.9, SO], ['2027-05-26', 'c', 'alface', 2.7, VA],
  ['2027-06-01', 'n', 'molho', 2.1, SO], ['2027-06-01', 'c', 'cebola', 0.8, SO], ['2027-06-02', 'c', 'alface', 2.4, VA], ['2027-06-03', 'n', 'batata', 3.5, SO],
  ['2027-06-03', 'c', 'brownie', 3, VA], ['2027-06-04', 'c', 'burger', 6, PR], ['2027-06-05', 'n', 'pao', 36, VA], ['2027-06-05', 'c', 'batata', 4.5, SO],
  ['2027-06-06', 'c', 'frango', 3.4, SO], ['2027-06-07', 'c', 'batata', 3.8, SO], ['2027-06-07', 'c', 'alface', 3.1, VA], ['2027-06-08', 'n', 'molho', 1.8, SO],
  ['2027-06-08', 'n', 'batata', 2.6, SO], ['2027-06-08', 'c', 'molho', 1.2, QU], ['2027-06-09', 'c', 'alface', 2.6, VA], ['2027-06-09', 'c', 'tomate', 3.4, VA],
  ['2027-06-10', 'c', 'burger', 4, PR],
];
export const doDesenho = (loja?: LojaDoDesenho): Anotacao[] =>
  ANOTADAS.filter((a) => !loja || a[1] === loja).map(([dia, lj, k, quanto, motivo]) => ({
    dia, loja: lj, item: k, nome: COISAS[k].nome, unidade: COISAS[k].unidade, quanto, motivo, centavos: Math.round(quanto * COISAS[k].custo),
  }));

/** A mudança em teste do brownie da Loja Centro. */
export const MUDANCA: Mudanca = {
  id: 'm1', loja: 'c', item: 'brownie', tipo: 'teste', situacao: 'teste', menos: 4, fazia: 20, diaSemana: 1, desde: '2027-05-17', ate: '2027-06-14', versao: 1,
};

/** O que a tela do protótipo mostra, lido dela aberta no navegador. */
export const NA_TELA = {
  total: 47715, totalDaNorte: 15921,
  motivos: [['Sobra do dia', 8, 24834], ['Validade', 6, 17005], ['Preparo', 2, 4100], ['Queda', 1, 1776]],
  semRegistroNaNorte: 6, semRegistroNaCentro: 0,
  lista: [
    ['alface', 'c', 8.1, 3, VA, 7209, 'repete'], ['molho', 'n', 3.9, 2, SO, 5772, 'repete'], ['brownie', 'c', 3, 1, VA, 1170, 'testa'],
    ['frango', 'c', 3.4, 1, SO, 8126, 'solto'], ['pao', 'n', 36, 1, VA, 5940, 'solto'], ['batata', 'c', 8.3, 2, SO, 5727, 'solto'], ['batata', 'n', 6.1, 2, SO, 4209, 'solto'],
    ['burger', 'c', 10, 2, PR, 4100, 'solto'], ['tomate', 'c', 3.4, 1, VA, 2686, 'solto'], ['molho', 'c', 1.2, 1, QU, 1776, 'solto'], ['cebola', 'c', 0.8, 1, SO, 1000, 'solto'],
  ],
} as const;
