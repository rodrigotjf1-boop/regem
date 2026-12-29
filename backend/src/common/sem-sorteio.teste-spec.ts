/**
 * O texto de um teste SEM o que é sorteado a cada rodada: os uuids, as datas-horas e os resumos em hexadecimal.
 *
 * "O código do cliente não aparece na resposta" se confere procurando os dígitos dele no texto. Só que um uuid também tem dígitos: "4321"
 * cai dentro de um deles uma vez a cada 4 mil, "999" uma a cada 200, e o teste certo fica vermelho por sorte (ERR-408, 414, 442, 492, 545,
 * 590). O que sai daqui é só o que tem a forma inteira de um id, de uma hora ou de um resumo: um valor que vazou continua à vista.
 *
 * Procurar uma HORA no texto é com o texto cru: aqui ela já saiu.
 */
export const semSorteio = (valor: unknown): string =>
  (typeof valor === 'string' ? valor : (JSON.stringify(valor) ?? ''))
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>')
    .replace(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}(?::?\d{2})?)?/g, '<hora>')
    // De 16 em diante: a versão que a tela devolve é um resumo cortado em 16 ou 24, e "45000" caiu dentro de um deles (o CI do #1955). Pelo
    // menos uma letra: um código de barras tem 44 algarismos, e esse tem de aparecer.
    .replace(/\b(?=\d*[a-f])[0-9a-f]{16,}\b/gi, '<resumo>');

/** Só a guarda usa: o número curto que mora no arquivo vizinho. */
export const PIN_DA_GUARDA = '4321';
