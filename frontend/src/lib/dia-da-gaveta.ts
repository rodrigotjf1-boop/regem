// A DATA DAS GAVETAS DO ESTOQUE (nota recebida e desperdício) — EST-R4-10, auditoria do Estoque, rodada 4. As gavetas mostravam
// e MANDAVAM o dia de São Paulo: às 23h30 de 31/12 em Manaus (o Rio já em 01/01) a entrada e a perda iam para janeiro. Agora:
//  - o campo mostra o dia DA LOJA que o servidor devolve (`GET /recebimentos/hoje`, `GET /desperdicios/hoje`, pelo fuso gravado
//    da loja); até a resposta chegar, o dia do navegador (o fuso da operação). A resposta não passa por cima do que a pessoa
//    já escolheu;
//  - a gaveta só MANDA a data que a pessoa escolheu: sem escolha, o servidor grava o dia da loja na hora de gravar (o mesmo
//    `diaDaLojaDoEstoque` da rota `hoje`).
// Fora dos componentes para o `npm run check:estoque-telas` conferir sem navegador.

/** O dia (AAAA-MM-DD) da resposta de `…/hoje`; qualquer outra coisa (servidor antigo, erro) é `null`. */
export function diaDoServidor(resposta: unknown): string | null {
  const d = (resposta as { hoje?: unknown } | null)?.hoje;
  return typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
}

/** A data que a gaveta manda: só a ESCOLHIDA pela pessoa; sem escolha, nada — o servidor grava o dia da loja. */
export function dataParaEnviar(data: string, escolhida: boolean): string | undefined {
  return escolhida && /^\d{4}-\d{2}-\d{2}$/.test(data) ? data : undefined;
}
