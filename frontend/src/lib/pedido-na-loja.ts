// O PEDIDO QUE JÁ ESTÁ COM O SERVIDOR DA LOJA (ERR-1921, 24/12/2026: o sinal da loja caiu entre o aceite dela e a subida, a nuvem
// aceitou de novo e o mesmo pedido virou duas vendas). Quem recebeu o pedido é quem aceita: na nuvem, o "Aceitar" recusa com 409
// `PEDIDO_NA_LOJA` (`backend/src/modules/delivery/pedido-na-loja.ts`) e a tela pergunta — "Esperar a loja" ou "Aceitar assim mesmo".
// Aqui fica o que a tela faz com a recusa quando várias vêm juntas (o "Avançar" dos marcados). No servidor da loja ela nunca acontece.
//
// Sem importação de propósito: o `check:pedido-na-loja` carrega este arquivo sozinho.

/** O código da recusa: o MESMO texto do servidor (`CODIGO_PEDIDO_NA_LOJA`). */
export const CODIGO_PEDIDO_NA_LOJA = 'PEDIDO_NA_LOJA';

/** O aceite recusou porque o servidor da loja está com o pedido? (o `ApiError` leva o código do servidor) */
export const recusouPorEstarNaLoja = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && (e as { code?: unknown }).code === CODIGO_PEDIDO_NA_LOJA;

/** O pedido do diálogo e o que o servidor respondeu (desde quando a loja está com ele, e se ela está sem sinal). */
export type PedidoNaLoja<P> = { pedido: P; mensagem: string };

const textoDoErro = (e: unknown): string => (e instanceof Error ? e.message : '');

/**
 * O que a tela mostra das recusas do "Avançar" de vários: UM pedido com a loja abre o diálogo dele; mais de um vira um aviso (cada
 * diálogo pede uma decisão, e um por cima do outro ninguém lê). As recusas por outro motivo seguem no aviso de sempre.
 */
export function recusasDoAvancar<P>(recusas: readonly { pedido: P; erro: unknown }[]): { dialogo: PedidoNaLoja<P> | null; avisos: string[] } {
  const comALoja = recusas.filter((r) => recusouPorEstarNaLoja(r.erro));
  const outras = recusas.filter((r) => !recusouPorEstarNaLoja(r.erro));
  const avisos: string[] = [];
  if (outras.length) avisos.push(`${outras.length} pedido(s) não avançaram: ${textoDoErro(outras[0].erro) || 'erro'}`);
  if (comALoja.length > 1)
    avisos.push(`${comALoja.length} pedidos já estão com o servidor da loja, e quem aceita é ele. Para aceitar um deles por aqui, avance um de cada vez.`);
  return { dialogo: comALoja.length === 1 ? { pedido: comALoja[0].pedido, mensagem: textoDoErro(comALoja[0].erro) } : null, avisos };
}
