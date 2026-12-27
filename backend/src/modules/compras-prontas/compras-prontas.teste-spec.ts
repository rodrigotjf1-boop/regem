import { somarDias } from '../perfil-cliente/calendario-regra';
import type { Consumo, Entrega } from './quanto-pedir';

// OS DADOS DO PROTÓTIPO (`mockups/regem-compras-e-fornecedores.html`): os mesmos números na spec das contas, na spec com Postgres e nas
// respostas que o roteiro de tela usa. Loja, fornecedor, pessoa e telefone são inventados.

/** Terça-feira, 07:00 no relógio da loja. */
export const HOJE = '2027-01-12';
export const RELOGIO = { dia: HOJE, hora: '07:00' };
export const AGORA = new Date('2027-01-12T10:00:00.000Z');
/** O jogo de domingo, e os dois que já passaram com a loja aberta. */
export const JOGO = '2027-01-17';
export const JOGOS_PASSADOS = ['2026-12-27', '2027-01-10'];
/** Desde quando há venda gravada: 78 dias. */
export const DESDE = '2026-10-26';

export type ChaveFornecedor = 'horti' | 'mesa' | 'litoral' | 'serra' | 'claro' | 'queijos' | 'irmaos' | 'adega';
export const FORNECEDORES: Readonly<Record<ChaveFornecedor, { nome: string; contato: string; entrega: Entrega | null }>> = {
  horti: { nome: 'Hortifrúti Vale Verde', contato: 'Marcos', entrega: { dias: [1, 3, 5], entregaAs: '08:00', pedeAte: '16:00' } },
  mesa: { nome: 'Distribuidora Boa Mesa', contato: 'Sônia', entrega: { dias: [4], entregaAs: '10:00', pedeAte: '12:00' } },
  litoral: { nome: 'Bebidas Litoral', contato: 'Caio', entrega: { dias: [3], entregaAs: '09:00', pedeAte: '15:00' } },
  serra: { nome: 'Frigorífico Serra Azul', contato: 'Denise', entrega: { dias: [2, 5], entregaAs: '07:30', pedeAte: '14:00' } },
  claro: { nome: 'Embalagens Rio Claro', contato: 'Jonas', entrega: { dias: [1], entregaAs: '13:00', pedeAte: '18:00' } },
  queijos: { nome: 'Queijos da Serra', contato: 'Élcio', entrega: { dias: [3], entregaAs: '11:00', pedeAte: '18:00' } },
  irmaos: { nome: 'Laticínios Dois Irmãos', contato: 'Rute', entrega: { dias: [2, 5], entregaAs: '14:00', pedeAte: '12:00' } },
  // Só aparece na aba Preços: ninguém disse o dia em que ela entrega.
  adega: { nome: 'Adega Porto Novo', contato: 'Nara', entrega: null },
};

export type InsumoDoPrototipo = {
  chave: string;
  nome: string;
  de: ChaveFornecedor;
  /** A unidade do estoque, a embalagem em que se compra e o quanto ela traz. */
  un: string;
  emb: string;
  por: number;
  tem: number;
  usa: number;
  min: number;
  /** De uma embalagem, em centavos, na última nota. */
  preco: number;
  /** O que saiu a mais em cada dia de jogo. */
  jogo?: number;
};
export type Esperado = { falta: number; embalagens: number; total: number; dura: number };

/** Os doze da aba "O que pedir", com o que a conta tem de dar. */
export const DO_PEDIDO: readonly (InsumoDoPrototipo & { esperado: Esperado })[] = [
  { chave: 'refri', nome: 'Refrigerante em lata', de: 'litoral', un: 'lata', emb: 'fardo', por: 12, tem: 96, usa: 38, min: 48, preco: 3780, jogo: 40, esperado: { falta: 296, embalagens: 25, total: 94500, dura: 2 } },
  { chave: 'cerveja', nome: 'Cerveja long neck', de: 'litoral', un: 'garrafa', emb: 'caixa', por: 24, tem: 120, usa: 22, min: 48, preco: 12720, jogo: 60, esperado: { falta: 164, embalagens: 7, total: 89040, dura: 5 } },
  { chave: 'agua', nome: 'Água sem gás', de: 'litoral', un: 'garrafa', emb: 'fardo', por: 12, tem: 140, usa: 12, min: 24, preco: 1680, esperado: { falta: -20, embalagens: 0, total: 0, dura: 11 } },
  { chave: 'tomate', nome: 'Tomate', de: 'horti', un: 'kg', emb: 'caixa', por: 6, tem: 30, usa: 14, min: 14, preco: 4800, esperado: { falta: 26, embalagens: 5, total: 24000, dura: 2 } },
  { chave: 'alface', nome: 'Alface', de: 'horti', un: 'unidade', emb: 'caixa', por: 12, tem: 18, usa: 16, min: 10, preco: 3000, esperado: { falta: 40, embalagens: 4, total: 12000, dura: 1 } },
  { chave: 'cebola', nome: 'Cebola', de: 'horti', un: 'kg', emb: 'saco', por: 10, tem: 11, usa: 5, min: 6, preco: 4200, esperado: { falta: 10, embalagens: 1, total: 4200, dura: 2 } },
  { chave: 'limao', nome: 'Limão', de: 'horti', un: 'kg', emb: 'saco', por: 5, tem: 9, usa: 1.2, min: 2, preco: 2500, esperado: { falta: -3.4, embalagens: 0, total: 0, dura: 7 } },
  { chave: 'mucarela', nome: 'Muçarela', de: 'mesa', un: 'kg', emb: 'caixa', por: 4, tem: 9, usa: 4.2, min: 8, preco: 15960, esperado: { falta: 36.8, embalagens: 10, total: 159600, dura: 2 } },
  { chave: 'cheddar', nome: 'Cheddar fatiado', de: 'mesa', un: 'kg', emb: 'caixa', por: 4, tem: 6, usa: 2.1, min: 4, preco: 14800, esperado: { falta: 16.9, embalagens: 5, total: 74000, dura: 2 } },
  { chave: 'bacon', nome: 'Bacon', de: 'mesa', un: 'kg', emb: 'caixa', por: 3, tem: 14, usa: 1.6, min: 5, preco: 9600, esperado: { falta: 5.4, embalagens: 2, total: 19200, dura: 8 } },
  { chave: 'oleo', nome: 'Óleo de fritura', de: 'mesa', un: 'litro', emb: 'balde', por: 18, tem: 22, usa: 6, min: 18, preco: 13250, esperado: { falta: 50, embalagens: 3, total: 39750, dura: 3 } },
  { chave: 'maionese', nome: 'Maionese', de: 'mesa', un: 'kg', emb: 'balde', por: 3, tem: 30, usa: 1.1, min: 6, preco: 5400, esperado: { falta: -14.1, embalagens: 0, total: 0, dura: 27 } },
];

/** Os três que só aparecem na aba Preços: ninguém os pede nesta semana. */
export const SO_NOS_PRECOS: readonly InsumoDoPrototipo[] = [
  { chave: 'gin', nome: 'Gin nacional', de: 'adega', un: 'garrafa', emb: 'caixa', por: 6, tem: 30, usa: 0.4, min: 2, preco: 18600 },
  { chave: 'blend', nome: 'Blend de carne', de: 'serra', un: 'kg', emb: 'caixa', por: 20, tem: 400, usa: 12, min: 24, preco: 67400 },
  { chave: 'frango', nome: 'Peito de frango', de: 'serra', un: 'kg', emb: 'caixa', por: 10, tem: 200, usa: 6, min: 12, preco: 21500 },
];
export const INSUMOS: readonly InsumoDoPrototipo[] = [...DO_PEDIDO, ...SO_NOS_PRECOS];
export const insumo = (chave: string): InsumoDoPrototipo => INSUMOS.find((i) => i.chave === chave) as InsumoDoPrototipo;

/** O mesmo tanto todo dia, por 14 semanas; nos dias de `mais`, a loja vendeu `quanto` a mais. */
export function consumo(porDia: number, mais: { dias: readonly string[]; quanto: number } = { dias: [], quanto: 0 }): Consumo {
  const m = new Map<string, number>();
  for (let i = 1; i <= 98; i++) {
    const d = somarDias(HOJE, -i);
    m.set(d, porDia + (mais.dias.includes(d) ? mais.quanto : 0));
  }
  return { porDia: m, hoje: 0 };
}

/** As notas da aba Preços: o dia, o preço da medida em que a nota é lida (centavos) e o tanto que veio, na unidade do estoque. */
export type NotasDoInsumo = {
  chave: string;
  /** Quantas unidades do estoque tem a medida do preço: o quilo da muçarela é 1; o balde do óleo, 18. */
  por: number;
  veio: number;
  notas: readonly (readonly [dia: string, centavos: number])[];
};
export const NOTAS: readonly NotasDoInsumo[] = [
  { chave: 'mucarela', por: 1, veio: 36, notas: [['2026-12-03', 3520], ['2026-12-10', 3560], ['2026-12-17', 3560], ['2026-12-24', 3560], ['2026-12-31', 3560], ['2027-01-07', 3990]] },
  { chave: 'oleo', por: 18, veio: 54, notas: [['2026-12-03', 12000], ['2026-12-10', 12240], ['2026-12-17', 12485], ['2026-12-24', 12735], ['2026-12-31', 12990], ['2027-01-07', 13250]] },
  { chave: 'gin', por: 1, veio: 6, notas: [['2026-11-18', 6200], ['2027-01-12', 3100]] },
  { chave: 'tomate', por: 1, veio: 60, notas: [['2026-12-28', 890], ['2026-12-30', 860], ['2027-01-04', 860], ['2027-01-06', 860], ['2027-01-08', 830], ['2027-01-11', 800]] },
  { chave: 'alface', por: 12, veio: 48, notas: [['2026-12-28', 2600], ['2026-12-30', 2600], ['2027-01-04', 2700], ['2027-01-06', 2700], ['2027-01-08', 2700], ['2027-01-11', 3000]] },
  { chave: 'blend', por: 1, veio: 80, notas: [['2026-12-22', 3240], ['2026-12-29', 3240], ['2027-01-05', 3240], ['2027-01-08', 3370]] },
  { chave: 'frango', por: 1, veio: 40, notas: [['2026-12-29', 2190], ['2027-01-05', 2190], ['2027-01-08', 2150]] },
  { chave: 'cheddar', por: 1, veio: 20, notas: [['2026-12-24', 3700], ['2026-12-31', 3700], ['2027-01-07', 3700]] },
  { chave: 'cerveja', por: 24, veio: 168, notas: [['2026-12-23', 12480], ['2026-12-30', 12480], ['2027-01-06', 12720]] },
  { chave: 'refri', por: 12, veio: 300, notas: [['2026-12-23', 3780], ['2026-12-30', 3780], ['2027-01-06', 3780]] },
  // Uma compra só: entram no gasto do mês, e não há com o que comparar.
  { chave: 'agua', por: 12, veio: 84, notas: [['2027-01-06', 1680]] },
  { chave: 'cebola', por: 10, veio: 20, notas: [['2027-01-08', 4200]] },
  { chave: 'limao', por: 5, veio: 10, notas: [['2027-01-08', 2500]] },
  { chave: 'bacon', por: 3, veio: 12, notas: [['2027-01-07', 9600]] },
  { chave: 'maionese', por: 3, veio: 12, notas: [['2027-01-07', 5400]] },
];

/** O preço público de cada um: a publicação de antes da nota anterior e a da semana da última, em centavos da mesma medida. */
export type MercadoDoInsumo = { chave: string; fonte: 'semanal' | 'ceasa'; produto: string; antes: readonly [data: string, centavos: number]; agora: readonly [data: string, centavos: number] };
export const MERCADO: readonly MercadoDoInsumo[] = [
  { chave: 'mucarela', fonte: 'semanal', produto: 'QUEIJO MUSSARELA', antes: ['2026-12-25', 3110], agora: ['2027-01-08', 3200] },
  // Publicado por litro: 1/18 do balde.
  { chave: 'oleo', fonte: 'semanal', produto: 'OLEO DE SOJA', antes: ['2026-12-25', 534], agora: ['2027-01-08', 539] },
  { chave: 'blend', fonte: 'semanal', produto: 'CARNE BOVINA DIANTEIRO', antes: ['2027-01-01', 2890], agora: ['2027-01-08', 3010] },
  { chave: 'frango', fonte: 'semanal', produto: 'FRANGO CONGELADO', antes: ['2027-01-01', 1480], agora: ['2027-01-08', 1450] },
  { chave: 'tomate', fonte: 'ceasa', produto: 'TOMATE', antes: ['2027-01-08', 720], agora: ['2027-01-11', 680] },
  { chave: 'alface', fonte: 'ceasa', produto: 'ALFACE', antes: ['2027-01-08', 1900], agora: ['2027-01-11', 2160] },
];

/** Os pratos que levam muçarela: os gramas, o preço de venda e o custo dos outros ingredientes, em centavos. */
export const PRATOS: readonly { nome: string; mucarela: number; venda: number; resto: number }[] = [
  { nome: 'Batata com queijo', mucarela: 120, venda: 3200, resto: 683 },
  { nome: 'X-bacon especial', mucarela: 60, venda: 3690, resto: 1128 },
  { nome: 'X-salada', mucarela: 30, venda: 2890, resto: 877 },
];
