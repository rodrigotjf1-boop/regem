// O PRODUTO TIRADO DE VENDA (mig 637), nas telas que vendem e nas que cuidam do cardápio. O servidor marca `foraDeVenda` só no produto
// tirado por um caso de atendimento ou por um aviso da Anvisa, e só o PIN o devolve; os outros vêm sem o campo.

/** Onde se volta a vender: a faixa dos fora de venda mora ali. */
export const ONDE_VOLTA_A_VENDER = 'Cadastros › Cardápio';

type Marcado = { foraDeVenda?: unknown; lojasForaDeVenda?: unknown };

export const foraDeVenda = (p: Marcado | null | undefined): boolean => p?.foraDeVenda === true;

/** O selo da lista: em "todas as lojas", diz em quais. */
export function seloForaDeVenda(p: Marcado): string {
  const lojas = Array.isArray(p.lojasForaDeVenda) ? p.lojasForaDeVenda.filter((l): l is string => typeof l === 'string') : [];
  return lojas.length ? `fora de venda em ${lojas.join(', ')}` : 'fora de venda';
}

/** O recado de quem toca nele no balcão, na mesa ou no pedido lançado à mão. */
export const recadoForaDeVenda = (nome: string): string => `${nome} está fora de venda agora. Só volta com o PIN, em ${ONDE_VOLTA_A_VENDER}.`;

/** A venda que já estava paga quando o produto saiu de venda fica registrada: o caixa precisa saber na hora. */
export function recadoDaVendaPaga(nomes: readonly string[]): string {
  const quais = nomes.length > 1 ? `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}` : (nomes[0] ?? '');
  return `${quais} ${nomes.length > 1 ? 'saíram' : 'saiu'} de venda enquanto o pagamento passava. A venda ficou registrada porque já estava paga. Fale com o cliente e avise a cozinha.`;
}
