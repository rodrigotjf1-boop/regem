// O DIA DE CADA PESSOA NO PONTO, como o pacote o conta: quanto ele vale, o atraso e a batida que falta. Funções puras, sobre as batidas que
// valem e a escala do dia; servem ao ponto do Regem e ao da Secullum. O porquê de um dia abonado não chega aqui.
import { previaDoDia } from '../ponto-oficial/regras';
import type { Batida } from './pacote.correcao';
import type { DiaIncompleto, DiaNoPonto } from './pacote.fatos';

export type DiaLido = {
  dia: string;
  /** Só as que valem, na ordem da jornada: a saída da madrugada vem no dia em que a pessoa entrou. */
  batidas: Batida[];
  escala: { inicio: string; fim: string } | null;
  /** O que a gestão já disse do dia, no ponto ou na Escala: abonado (sem o porquê), presente ou falta. */
  dito: 'abonado' | 'presente' | 'falta' | null;
  extraMin: number;
  noiteMin: number;
};

const COMO_FOI: Readonly<Record<string, string>> = {
  entrada: 'Entrou', intervalo_inicio: 'Saiu para o intervalo', intervalo_fim: 'Voltou do intervalo', saida: 'Saiu',
};
const escrita = ([tipo, hora]: Batida): string => `${COMO_FOI[tipo] ?? 'Marcou'} às ${hora}`;

/**
 * A batida que falta num dia com número ímpar de marcações, a mesma régua da tela do ponto. Anda na ordem do dia: a primeira marcação que
 * não combina com a anterior diz o que ficou sem bater.
 */
export function oQueFaltaBater(batidas: readonly Batida[]): Pick<DiaIncompleto, 'falta' | 'detalhe'> | null {
  if (batidas.length % 2 === 0) return null;
  let onde: 'fora' | 'dentro' | 'intervalo' = 'fora';
  let antes: Batida = batidas[0];
  for (const b of batidas) {
    const chegou = b[0] === 'entrada' || b[0] === 'intervalo_fim';
    if (chegou && onde === 'dentro')
      return b[0] === 'intervalo_fim' ? { falta: 'intervalo', detalhe: escrita(b) } : { falta: 'saida', detalhe: escrita(antes) };
    if (!chegou && onde !== 'dentro')
      return onde === 'intervalo' ? { falta: 'intervalo', detalhe: escrita(antes) } : { falta: 'entrada', detalhe: escrita(b) };
    onde = chegou ? 'dentro' : b[0] === 'intervalo_inicio' ? 'intervalo' : 'fora';
    antes = b;
  }
  return { falta: 'saida', detalhe: escrita(antes) };
}

/** Um dia, pronto para a conta do mês. Nulo quando não há batida, escala nem palavra da gestão: não é dia dela. */
export function lerDia(d: DiaLido): { dia: DiaNoPonto; falta: DiaIncompleto | null } | null {
  const bateu = d.batidas.length > 0;
  if (!bateu && !d.escala && !d.dito) return null;
  const falta = bateu
    ? oQueFaltaBater(d.batidas)
    : d.dito === 'presente' ? { falta: 'todas' as const, detalhe: 'A Escala diz que a pessoa trabalhou' } : null;
  // O atraso se mede pela entrada, com a tolerância da lei. Sem a entrada, a primeira marcação do dia não diz a que horas a pessoa chegou.
  const previa = d.batidas[0]?.[0] === 'entrada' ? previaDoDia(d.batidas.map(([, hora]) => hora), d.escala) : null;
  return {
    dia: {
      dia: d.dia, batidas: d.batidas, extraMin: d.extraMin, noiteMin: d.noiteMin,
      vale: bateu || d.dito === 'presente' ? 'trabalhado' : d.dito === 'abonado' ? 'abonado' : 'falta',
      atraso: (previa?.atrasoMin ?? 0) > 0,
    },
    falta: falta && { dia: d.dia, ...falta },
  };
}

export type MesDaPessoa = { dias: DiaNoPonto[]; incompletos: DiaIncompleto[]; bateu: boolean; semBatida: boolean };

/**
 * O mês de uma pessoa. Quem estava na escala e não tem batida nenhuma não bate o ponto no Regem: isso se diz uma vez só, e os dias em que
 * ninguém disse nada não viram faltas.
 */
export function mesDaPessoa(lidos: readonly DiaLido[]): MesDaPessoa {
  const bateu = lidos.some((d) => d.batidas.length > 0);
  const semBatida = !bateu && lidos.some((d) => d.dito === 'presente' || (d.escala !== null && d.dito === null));
  const contam = semBatida ? lidos.filter((d) => d.dito === 'abonado' || d.dito === 'falta') : lidos;
  const prontos = contam.map(lerDia).filter((x): x is NonNullable<typeof x> => x !== null);
  return { bateu, semBatida, dias: prontos.map((x) => x.dia), incompletos: prontos.flatMap((x) => (x.falta ? [x.falta] : [])) };
}
