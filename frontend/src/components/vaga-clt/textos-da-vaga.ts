// Os pedaços de frase da vaga CLT na tela (a faixa da Escala, a gaveta e a faixa de Candidatos). As contas e as regras
// são do servidor: aqui só se escreve o que ele devolveu.
import { DIAS_DA_SEMANA, dataCurta, reais, type DiaDaSemana, type VagaClt } from '@/lib/api-contratacao';
import { hojeNaLoja } from '@/lib/hoje-na-loja';

const CURTO: Record<DiaDaSemana, string> = { seg: 'seg.', ter: 'ter.', qua: 'qua.', qui: 'qui.', sex: 'sex.', sab: 'sáb.', dom: 'dom.' };

export const nomeDoDia = (d: DiaDaSemana) => CURTO[d];

/** "de ter. a sáb." para os dias seguidos; "em seg., qua. e sex." para os soltos (o texto dos dias vem do servidor). */
export function deDias(diasTexto: string): string {
  return / a /.test(diasTexto) ? `de ${diasTexto}` : `em ${diasTexto}`;
}

/** As folgas da 5x2: os dias de fora, na ordem da semana a partir do dia seguinte ao último de trabalho ("dom. e seg."). */
export function folgasDosDias(dias: DiaDaSemana[]): DiaDaSemana[] {
  const fora = DIAS_DA_SEMANA.filter((d) => !dias.includes(d));
  if (!dias.length || !fora.length) return fora;
  // o primeiro dia de folga depois de um dia de trabalho começa a lista
  const i = DIAS_DA_SEMANA.findIndex((d, k) => !dias.includes(d) && dias.includes(DIAS_DA_SEMANA[(k + 6) % 7]));
  const inicio = i < 0 ? 0 : i;
  return [...DIAS_DA_SEMANA.slice(inicio), ...DIAS_DA_SEMANA.slice(0, inicio)].filter((d) => !dias.includes(d));
}

/** "dom. e seg." / "sáb., dom. e seg." */
export function listaDeDias(dias: DiaDaSemana[]): string {
  const n = dias.map(nomeDoDia);
  if (n.length <= 1) return n.join('');
  return `${n.slice(0, -1).join(', ')} e ${n[n.length - 1]}`;
}

/** A frase da vaga publicada na Escala (os textos do protótipo, aba "Vaga CLT"). */
export function fraseDaPublicada(v: VagaClt): string {
  if (v.escala === '12x36') {
    return `${v.funcaoNome}, dia sim, dia não, ${v.horarioTexto}, por ${reais(v.salarioMes)} por mês, com o acordo coletivo cadastrado. Ela está em Pessoas › Candidatos, e quem escrever no WhatsApp faz a pré-entrevista.`;
  }
  return `${v.funcaoNome}, ${deDias(v.diasTexto)}, ${v.horarioTexto}, por ${reais(v.salarioMes)} por mês. Ela está em Pessoas › Candidatos, e quem escrever no WhatsApp faz a pré-entrevista. Na Escala, os turnos seguem "Vaga aberta" até a contratação.`;
}

/** A segunda linha da faixa de Candidatos: "ter. a sáb., das 10h às 19h · R$ 2.100,00 por mês · nasceu da Escala hoje". */
export function linhaDaVagaAberta(v: VagaClt): string {
  const quando = v.escala === '12x36' ? 'dia sim, dia não' : v.diasTexto;
  // O dia da publicação no fuso da loja (o instante vem em UTC — V46, ERR-551).
  const dia = v.publicadaEm ? hojeNaLoja(new Date(v.publicadaEm)) : null;
  const origem = v.origem === 'escala' ? (v.publicadaHoje ? ' · nasceu da Escala hoje' : ` · nasceu da Escala em ${dataCurta(dia)}`) : '';
  return `${quando}, ${v.horarioTexto} · ${reais(v.salarioMes)} por mês${origem}`;
}
