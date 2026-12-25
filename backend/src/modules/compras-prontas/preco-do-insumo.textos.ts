import { diaBr, emReais, porUnidade } from './quanto-pedir.textos';
import { pontosAcima, porCento, type Mercado, type Mudanca, type Publicado, type Situacao } from './preco-do-insumo';

// O que a pessoa lê sobre cada preço. As frases moram aqui, e a tela só as mostra.

/** "Subiu 12%", "Caiu 4%", "Igual", "Subiu menos de 1%"; com uma nota só, "Primeira nota". */
export function mudouPorExtenso(muda: number | null): string {
  if (muda === null) return 'Primeira nota';
  if (muda === 0) return 'Igual';
  const n = Math.abs(porCento(muda));
  return `${muda > 0 ? 'Subiu' : 'Caiu'} ${n ? `${n}%` : 'menos de 1%'}`;
}

/** O que cada situação quer dizer nesta linha. A primeira é a que aparece na lista. */
export function porQueDaSituacao(s: Situacao, p: { mudanca: Mudanca | null; mercado: Pick<Mercado, 'muda'> | null; peso: number }): string {
  const m = p.mudanca;
  if (s === 'um_so') return `É ${porCento(p.peso)}% do que a loja gasta com insumos`;
  if (!m) return 'O preço começa a ser comparado na segunda nota';
  if (s === 'subiu') return p.mercado ? `${pontosAcima(m.muda, p.mercado.muda)} pontos acima do mercado` : 'Sem mercado para comparar';
  if (s === 'aos_poucos') return `${m.seguidas} notas seguidas, ${porCento(m.total)}% no total`;
  if (s === 'barato') return Math.abs(porCento(m.muda) + 50) <= 5 ? 'Metade do que a loja pagava' : `${Math.abs(porCento(m.muda))}% abaixo da nota anterior`;
  return p.mercado && porCento(m.muda) > 0 ? 'Subiu para todo mundo' : 'Dentro do esperado';
}

/**
 * A coluna "No mercado": o quanto mudou e o dia do preço, sempre juntos. Sem o que comparar (a primeira nota) e com preço novo
 * publicado, o próprio preço. `unidade`: a da publicação; nula sem produto ligado.
 */
export function mercadoPorExtenso(m: Mercado | null, ultimo: (Publicado & { velho: boolean }) | null, unidade: string | null): { texto: string; de: string } {
  if (m) return { texto: mudouPorExtenso(m.muda), de: `preço de ${diaBr(m.agora.data)}` };
  if (unidade === null) return { texto: 'Sem preço público', de: 'só as suas notas' };
  if (ultimo && !ultimo.velho) return { texto: `${emReais(Math.round(ultimo.preco * 100))} ${porUnidade(unidade)}`, de: `preço de ${diaBr(ultimo.data)}` };
  return { texto: 'Sem dado novo', de: ultimo ? `o último é de ${diaBr(ultimo.data)}` : 'nenhum publicado para o estado da loja' };
}
