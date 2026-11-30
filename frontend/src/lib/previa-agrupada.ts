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

/** As colunas da bobina de 80 mm (o papel padrão) — a prévia não sabe em qual impressora o perfil vai sair. */
export const COLUNAS_DA_PREVIA = 48;

/**
 * A direita da linha agrupada sai EMBAIXO, inteira? (conferência da rodada 2, ressalva do IMP-R2-15, 30/11/2026). Depois do
 * IMP-R2-12, o papel (`linhasDuasColunas`, edge/escpos.mjs) imprime a direita maior que meia linha nas linhas de baixo — o
 * endereço longo agrupado com o nome do cliente —, e a prévia continuava mostrando as duas lado a lado. A mesma regra aqui.
 */
export function direitaVaiEmbaixo(esquerda: string, direita: string, colunas = COLUNAS_DA_PREVIA): boolean {
  if (esquerda.length + direita.length < colunas) return false;
  return direita.length > Math.floor(colunas / 2) || colunas - direita.length - 1 < 4;
}
