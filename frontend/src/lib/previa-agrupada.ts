// A LINHA AGRUPADA NA PRÉVIA DO CUPOM = a do papel (IMP-R2-15, auditoria de Impressão, 29/11/2026).
//
// No papel, "Junto do de cima" vira o marcador `@LR<esquerda>|<direita>` (backend: producao-pedido.service.ts, `renderPerfil`)
// e o escpos.mjs imprime essa linha na fonte NORMAL, sem negrito nem ampliação (uma linha de duas colunas não leva dois
// estilos, e o programa das lojas que já está instalado só entende `@LR` puro). A prévia mostrava a linha em negrito e
// ampliada — e, com três campos agrupados em sequência, trocava o segundo pelo terceiro, enquanto no papel o terceiro sai na
// linha dele. Esta é a mesma regra do servidor, em um lugar só da tela:
//  - junta só se o campo de cima ocupou UMA linha (não QR) e ainda não está agrupado;
//  - a linha agrupada sai Normal e sem negrito, nas duas saídas.

export type LinhaDaPrevia = { txt: string; dir?: string; bold: boolean; lvl: number; align?: string };

/** O índice de "Normal" na régua de tamanhos da prévia (NIVEIS_FONTE em perfis-cupom.tsx). */
export const NIVEL_NORMAL = 1;

/**
 * Tenta juntar `texto` à linha de cima, como o papel faz. `anteriorSimples` = o campo de cima ocupou uma linha só (e não é
 * QR). Devolve true se juntou; false = o campo sai na linha dele (como no papel).
 */
export function juntarNaLinhaDeCima(out: LinhaDaPrevia[], texto: string, anteriorSimples: boolean): boolean {
  const anterior = out[out.length - 1];
  if (!anteriorSimples || !anterior || anterior.dir !== undefined) return false;
  anterior.dir = texto;
  anterior.bold = false;
  anterior.lvl = NIVEL_NORMAL;
  return true;
}
