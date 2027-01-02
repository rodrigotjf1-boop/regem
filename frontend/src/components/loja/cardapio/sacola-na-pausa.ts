// QUEM JÁ ESTAVA MONTANDO O PEDIDO quando a loja pausou termina em até 10 minutos (o dono, 02/01/2027). Quem decide é o servidor
// (`terminaDepoisDaPausa`, em `backend/src/common/pausa-do-canal.ts`); a página só diz há quantos segundos cada item entrou na sacola —
// segundos, e não a hora, porque o relógio do celular pode estar errado. Regra pura, sem React.

/** O servidor lê até 100; passar disso é guardar o começo, que é o que prova que o pedido veio antes da pausa. */
export const MAXIMO_DE_ENTRADAS = 100;

/** As entradas depois de a sacola mudar: mais itens = entrou um agora; vazia = começa de novo; tirar item não mexe. */
export function entradasDepois(entradas: readonly number[], qtdAntes: number, qtdAgora: number, agora: number): number[] {
  if (qtdAgora <= 0) return [];
  return qtdAgora > qtdAntes && entradas.length < MAXIMO_DE_ENTRADAS ? [...entradas, agora] : [...entradas];
}

export const haSegundos = (entradas: readonly number[], agora: number): number[] => entradas.map((t) => Math.max(0, Math.round((agora - t) / 1000)));
