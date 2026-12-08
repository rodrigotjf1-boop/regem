// O PERÍODO DAS TELAS DE RELATÓRIOS — os carimbos que vão ao servidor e o texto da barra (REL-R1-06 e a decisão D2 da auditoria
// de Relatórios, 07/12/2026). Sem React, para o `check:relatorios-periodo` conferir; quem usa é `components/relatorios/periodo.tsx`.
//
// A regra do corte é do SERVIDOR (`backend/src/common/periodo.ts` `periodoDaTela`): a data pura vai da meia-noite à meia-noite do
// dia seguinte (fim EXCLUSIVO); com a faixa de horário, a hora vale nas PONTAS — começa no 1º dia na hora inicial e acaba no último
// dia na hora final, com o minuto final inteiro. Aqui só se monta o pedido e se escreve o que ele pede.

/** A faixa de horário da barra (`HH:MM`); vazio = o dia inteiro naquela ponta. */
export type FaixaDeHorario = { horaDe: string; horaAte: string };

const HORA = /^\d{2}:\d{2}$/;
const horaDe = (f: FaixaDeHorario) => (HORA.test(f.horaDe) ? f.horaDe : '00:00');
const horaAte = (f: FaixaDeHorario) => (HORA.test(f.horaAte) ? f.horaAte : '23:59');

/**
 * Os carimbos do período que a tela manda:
 *  - sem a faixa, as DATAS puras (`2026-12-05`): o servidor corta do início do 1º dia até a meia-noite do dia seguinte ao último —
 *    e o servidor da loja de versão anterior completa a data pura até o último microssegundo do dia, então nenhum dos dois perde a
 *    venda das 23:59:59,5 (antes a tela mandava `23:59:59` e o corte com `between` a deixava de fora);
 *  - com a faixa, `2026-12-05 18:00:00` e `2026-12-06 02:00:59`: o servidor novo lê o fim como o minuto 02:00 inteiro; o `:59` é
 *    o que o servidor antigo, de `between`, precisa para não perder o minuto final.
 */
export function carimbosDoPeriodo(de: string, ate: string, faixa: FaixaDeHorario | null): { inicioTs: string; fimTs: string } {
  if (!faixa) return { inicioTs: de, fimTs: ate };
  return { inicioTs: de ? `${de} ${horaDe(faixa)}:00` : '', fimTs: ate ? `${ate} ${horaAte(faixa)}:59` : '' };
}

/**
 * O que a barra escreve (D2): "05/12" ou "05/12 a 07/12"; com a faixa num dia só, "05/12, das 18:00 às 23:59"; com a faixa em mais
 * de um dia, as PONTAS — "de 05/12 às 18:00 a 06/12 às 02:00" (antes "05/12 a 06/12, das 18:00 às 02:00", que parecia a faixa de
 * cada dia, e a soma é da noite inteira). `dataBr` escreve a data (o `dataBr` da lista, que põe o ano só quando não é o de hoje).
 */
export function textoDoPeriodo(de: string, ate: string, faixa: FaixaDeHorario | null, dataBr: (iso: string) => string): string {
  if (!de || !ate) return '';
  if (!faixa) return de === ate ? dataBr(de) : `${dataBr(de)} a ${dataBr(ate)}`;
  if (de === ate) return `${dataBr(de)}, das ${horaDe(faixa)} às ${horaAte(faixa)}`;
  return `de ${dataBr(de)} às ${horaDe(faixa)} a ${dataBr(ate)} às ${horaAte(faixa)}`;
}
