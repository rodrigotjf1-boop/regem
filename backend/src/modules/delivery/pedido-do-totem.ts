import { grupoDoCanal } from '../../common/grupo-do-canal';
import { serieDaSenha } from './serie-da-senha';

// O PEDIDO DO TOTEM QUE NASCE ANTES DO PAGAMENTO — o dinheiro, cobrado no caixa, e o cartão/PIX à espera da maquininha.
//
// A venda só nasce depois, às vezes em outra máquina (a nuvem cria o pedido e o servidor da loja o cobra). O que o cliente
// escolheu no totem viaja no próprio pedido: sem isto, a cozinha recebia o lanche sem saber se era para comer na mesa ou
// levar, e a tela da loja mostrava a senha sem a letra que está no papel do cliente.

export type ConsumoNoTotem = 'local' | 'viagem';

/** "Comer aqui" ou "Viagem", como o cliente escolheu. Qualquer outra coisa é nulo: a via da cozinha sai sem a linha. */
export function consumoNoTotem(v: unknown): ConsumoNoTotem | null {
  return v === 'local' || v === 'viagem' ? v : null;
}

/** A escolha guardada no pedido (`raw.consumo`). Só no do totem: nos outros canais o `raw` é o conteúdo deles. */
export function consumoDoPedido(ped: { canal?: string | null; raw?: unknown }): ConsumoNoTotem | null {
  if (grupoDoCanal(ped.canal) !== 'totem') return null;
  return consumoNoTotem((ped.raw as { consumo?: unknown } | null | undefined)?.consumo);
}

/**
 * A senha impressa no papel do cliente ("T-12") enquanto a venda não existe. É a que a venda vai usar (`serieDaSenha`):
 * quem procura o pedido na tela lê o mesmo que está na mão dele. Nulo quando o pedido não é do totem ou não tem número.
 */
export function senhaImpressaNoTotem(ped: {
  canal?: string | null;
  displayId?: string | null;
}): { senha: number; senhaPrefixo: string } | null {
  const { senhaPrefixo, senhaReservada } = serieDaSenha(ped.canal, ped.displayId);
  return senhaPrefixo && senhaReservada ? { senha: senhaReservada, senhaPrefixo } : null;
}
