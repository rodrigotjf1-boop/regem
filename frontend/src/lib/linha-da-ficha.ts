// Os números de uma linha da ficha técnica, conferidos na tela antes de salvar (EST-R1-53, V109). A regra é a do servidor
// (`fichas.service › conferirNumerosDasLinhas` e `CreateIngredienteDto`): quantidade e custo zero ou mais, fator de correção maior
// que zero. Vazio vale o padrão do salvar (quantidade 0, fator 1, custo 0) — a tela manda `Number(x) || padrão`, então o fator 0
// também vira 1. O que sobra para recusar é o negativo: ele baixava o custo previsto e a produção ignorava a linha.

export type CampoNumericoDaLinha = 'quantidade' | 'fatorCorrecao' | 'custoUnitario';

export type LinhaDigitada = {
  insumoNome?: string | null;
  itemId?: string | null;
  subFichaId?: string | null;
  quantidade?: string | number | null;
  fatorCorrecao?: string | number | null;
  custoUnitario?: string | number | null;
};

/** O `id` do campo na linha `idx` — a tela foca nele quando a conferência recusa. */
export function idDoCampoDaLinha(campo: CampoNumericoDaLinha, idx: number): string {
  return `ing-${campo}-${idx}`;
}

const vazio = (v: unknown) => v == null || String(v).trim() === '';

/**
 * O primeiro número da linha que o servidor recusaria, com a mesma frase dele; `null` se a linha pode ir. `posicao` (1, 2, …) dá
 * nome à linha sem insumo escrito.
 */
export function problemaDaLinha(linha: LinhaDigitada, posicao: number): { campo: CampoNumericoDaLinha; mensagem: string } | null {
  const nome = String(linha.insumoNome ?? '').trim().slice(0, 40) || `ingrediente ${posicao}`;
  // `Number`, como o salvar: o campo é `type="number"` (o navegador entrega "" ou o número com ponto).
  const n = (v: unknown) => Number(v);
  if (!vazio(linha.quantidade) && !(n(linha.quantidade) >= 0))
    return { campo: 'quantidade', mensagem: `Quantidade de "${nome}": informe um número igual ou maior que zero.` };
  if (!vazio(linha.fatorCorrecao) && !(n(linha.fatorCorrecao) >= 0))
    return { campo: 'fatorCorrecao', mensagem: `Fator de correção de "${nome}": informe um número maior que zero (1 = sem perda no preparo).` };
  // O custo só se digita no insumo escrito à mão: na linha ligada (estoque ou sub-receita) o campo fica travado e o custo vem do
  // cadastro — o negativo gravado antes nela não pode prender a pessoa; o salvar o manda como zero (`custoParaSalvar`).
  if (!linha.itemId && !linha.subFichaId && !vazio(linha.custoUnitario) && !(n(linha.custoUnitario) >= 0))
    return { campo: 'custoUnitario', mensagem: `Custo de "${nome}": informe um valor igual ou maior que zero.` };
  return null;
}

/** O custo da linha como vai ao servidor: vazio e negativo viram zero ("sem custo", a régua de `custoDaLinhaDaFicha`). */
export function custoParaSalvar(custo: unknown): number {
  const n = Number(custo);
  return n > 0 ? n : 0;
}
