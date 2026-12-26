// O NOME DO DESCONTO DO PLANO DE FIDELIDADE (pedido do dono, 25/12/2026): "o desconto entra com o desconto 'Plano fidelidade
// desconto'". Antes, cada lugar chamava de um jeito: "Desconto da loja" na via, "Desconto" no painel e no resumo do WhatsApp,
// "Prêmio" no fechamento e "Resgate" no detalhe gravado. Agora é um nome só, "Desconto plano fidelidade", separado do cupom e do
// cashback, e quem mostra o desconto pede as linhas prontas aqui.
//
// O nome sai do que está GRAVADO no pedido (`descontos[].origem`), não do rótulo: o pedido antigo também ganha o nome novo.

import { paraCentavos } from '../util/dinheiro';
import { grupoDoCanal } from './grupo-do-canal';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const DESCONTO_DA_FIDELIDADE = 'Desconto plano fidelidade';

/**
 * Esta parte do desconto é o prêmio do plano de fidelidade da LOJA? O nosso cardápio, a Anota AI e o Cardápio Web gravam
 * `origem: 'fidelidade'` bancado pela loja. O iFood e a 99 usam a mesma origem para o clube DELES ("Clube 99food"), e nesses o nome
 * do plano da loja estaria errado — ficam com o rótulo do canal, também quando a loja banca uma parte.
 */
export function ehDescontoDaFidelidade(parte: any, canal: unknown): boolean {
  return parte?.origem === 'fidelidade' && parte?.quemBanca === 'loja' && grupoDoCanal(canal) !== 'marketplace';
}

export interface LinhaDeDesconto {
  rotulo: string;
  /** Em reais, positivo. */
  valor: number;
}

/** As partes do desconto como o banco as devolve (lista) ou como texto JSON (a linha que passou por outro caminho). */
function partes(descontos: unknown): any[] {
  if (Array.isArray(descontos)) return descontos;
  if (typeof descontos !== 'string') return [];
  try {
    const v = JSON.parse(descontos);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/**
 * O desconto do pedido em linhas para MOSTRAR: a do plano de fidelidade com o nome dela e o resto (cupom, cashback, desconto lançado
 * à mão) em "Desconto", como sempre saiu. A soma nunca passa da coluna `desconto`, que é o que entrou na conta do total; com a coluna
 * zerada (a Anota AI só grava o detalhe), vale o prêmio do detalhe — sem ele a conta pulava de "Subtotal" para "Total R$ 0,00".
 */
export function linhasDeDesconto(
  p: { canal?: unknown; desconto?: unknown; descontos?: unknown } | null | undefined,
): LinhaDeDesconto[] {
  const coluna = Math.max(0, paraCentavos(Number(p?.desconto) || 0));
  const doDetalhe = partes(p?.descontos)
    .filter((d) => ehDescontoDaFidelidade(d, p?.canal))
    .reduce((s, d) => s + Math.max(0, paraCentavos(Number(d?.valor) || 0)), 0);
  const premio = coluna > 0 ? Math.min(doDetalhe, coluna) : doDetalhe;
  const resto = Math.max(0, coluna - premio);
  const linhas: LinhaDeDesconto[] = [];
  if (premio > 0) linhas.push({ rotulo: DESCONTO_DA_FIDELIDADE, valor: premio / 100 });
  if (resto > 0) linhas.push({ rotulo: 'Desconto', valor: resto / 100 });
  return linhas;
}
