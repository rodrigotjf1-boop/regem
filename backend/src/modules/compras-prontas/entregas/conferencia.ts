import { conflito, recusa } from '../compras-prontas.comum';
import { exato } from './diferenca';
import { oQueChegou, type SoAPessoaDiz } from './diferenca.textos';
import { FALTOU, refazerAConta, type Conta, type Retrato } from './diferencas.plano';
import { naUnidade, oQuePergunta, type Vista } from './diferencas.telas';
import type { DiferencaLida } from './diferencas.banco';

// O QUE UMA PESSOA RESPONDE sobre a diferença: quanto a nota cobrou, quantas não servem, o preço e de quem veio. Confere se a pergunta cabe e
// refaz a conta com a resposta. Sem banco: `diferencas.service.ts` lê com a linha travada, e grava.

/** Uma quantidade como a pessoa a diz: em caixas, ou na unidade do estoque. */
export type Quantidade = { n: number; em: 'embalagem' | 'unidade' };
export type OQueElaDisse = {
  /** A nota cobrou tudo o que foi pedido, ou só o que chegou. */
  notaIgual?: 'pedido' | 'chegou';
  nota?: Quantidade;
  naoServe?: Quantidade;
  preco?: { centavos: number; em: 'embalagem' | 'unidade' };
  fornecedorId?: string;
};

const SOBRE = { notaIgual: 'nota', nota: 'nota', naoServe: 'quantas', preco: 'preco', fornecedorId: 'fornecedor' } as const satisfies Record<keyof OQueElaDisse, SoAPessoaDiz>;
/** Sobre o que ela respondeu. Uma pergunta por vez: a resposta de uma pode mudar a seguinte. */
export function sobreOQue(d: OQueElaDisse): SoAPessoaDiz {
  const ditas = (Object.keys(SOBRE) as (keyof OQueElaDisse)[]).filter((c) => d[c] !== undefined);
  if (ditas.length !== 1) throw recusa('Responda uma pergunta por vez.', 'UMA_POR_VEZ');
  return SOBRE[ditas[0]];
}

/** A parte da diferença que esta resposta muda, na unidade do estoque. */
function aResposta(v: DiferencaLida, d: OQueElaDisse): Partial<Retrato> {
  const cadastro = v.medida.embalagem.origem === 'cadastro';
  if ([d.nota, d.naoServe, d.preco].some((q) => q?.em === 'embalagem') && !cadastro)
    throw conflito('A embalagem deste produto mudou no cadastro. Abra de novo e responda.', 'EMBALAGEM_MUDOU');
  if (d.notaIgual === 'pedido') {
    if (v.pedido === null) throw recusa('Esta entrega não veio de um pedido. Diga quanto a nota cobrou.', 'SEM_PEDIDO');
    return { nota: v.pedido, notaDe: 'pessoa' };
  }
  if (d.notaIgual === 'chegou') return { nota: v.chegou, notaDe: 'pessoa' };
  if (d.nota) return { nota: naUnidade(d.nota, v.medida), notaDe: 'pessoa' };
  if (d.naoServe) return { naoServe: naUnidade(d.naoServe, v.medida) };
  if (d.preco) return { custo: exato(d.preco.centavos / 100 / (d.preco.em === 'embalagem' ? v.medida.embalagem.fator : 1)), precoDito: true };
  return { fornecedorId: d.fornecedorId ?? null, fornecedorDito: true };
}

/** O mesmo toque de novo: o que ela responde já está anotado. */
export const jaDisse = (v: DiferencaLida, d: OQueElaDisse): boolean =>
  Object.entries(aResposta(v, d)).every(([campo, valor]) => v[campo as keyof Retrato] === valor);

const retratoDe = (v: DiferencaLida): Retrato => ({
  itemId: v.itemId, fornecedorId: v.fornecedorId, dia: v.dia, notaRef: v.notaRef, motivo: v.motivo, pedido: v.pedido, nota: v.nota, notaDe: v.notaDe,
  chegou: v.chegou, naoServe: v.naoServe, custo: v.custo, validade: v.validade, fotoRef: v.fotoRef, precoDito: v.precoDito, fornecedorDito: v.fornecedorDito,
  fotoDita: v.fotoDita,
});

/** A nota cobrou menos do que chegou: não faltou nada, e não há o que pedir. */
const notaMenor = (v: DiferencaLida, nota: number | null): boolean => nota !== null && nota < v.chegou && (nota === 0 || FALTOU.includes(v.motivo));

/** A diferença com a resposta dela, e a conta refeita. Recusa o que o recebimento já diz, e o que não pode ser. */
export function comOQueElaDisse(v: Vista, d: OQueElaDisse): Retrato & Conta & { id: string } {
  if (!oQuePergunta(v).some((p) => p.falta === sobreOQue(d)))
    throw conflito('Isto o recebimento já diz. Para mudar, corrija em Estoque › Produtos, em Movimentações.', 'JA_SE_SABE');
  const muda = aResposta(v, d);
  if (muda.nota !== undefined && notaMenor(v, muda.nota))
    throw recusa(`${oQueChegou(v)}. Se a nota cobrou menos do que isso, não há crédito a pedir: responda "Só o que chegou".`, 'NOTA_MENOR');
  if (muda.naoServe !== undefined && (muda.naoServe ?? 0) > v.chegou) throw recusa(`${oQueChegou(v)}. Quantas destas não servem?`, 'MAIS_DO_QUE_CHEGOU');
  return { id: v.id, ...refazerAConta({ ...retratoDe(v), ...muda }) };
}

/** As outras desta entrega que esperam a mesma resposta: o mesmo documento, do mesmo fornecedor. */
export const asOutrasDaEntrega = (v: Vista, todas: readonly Vista[]): Vista[] =>
  todas.filter((o) => o.id !== v.id && o.documentoId === v.documentoId && o.fornecedorId === v.fornecedorId && o.falta === 'nota' && !!oQuePergunta(o).length);

/** "Vale para todas": em quais das outras a resposta cabe. A que não cabe continua perguntando. */
export const cabeNaOutra = (o: Vista, igual: 'pedido' | 'chegou'): boolean => igual === 'chegou' || (o.pedido !== null && !notaMenor(o, o.pedido));
