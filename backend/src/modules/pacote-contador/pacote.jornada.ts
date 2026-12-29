// A JORNADA DE CADA PESSOA, para o contador informar ao governo: as horas por semana, o horário e as folgas. Funções puras.
//
// Sai da regra da Escala dela, que diz os dias. Sem regra, do tipo de jornada do cadastro (5x2, 4x3, 12x36), que diz quantos dias por semana, e
// do horário dos turnos dela na Escala. Turnos de tamanhos diferentes não dão uma conta certa: aí não se escreve número nenhum.
import { minutosDoTurno } from '../../common/conta-do-turno';
import { folgasSemanais, gerarDiasTrabalho } from '../../common/regras-escala';
import { DIAS_DA_SEMANA, nomes } from './pacote.textos';
import { somarDias } from './pacote.prazos';

export type TurnoDaPessoa = { inicio: string; fim: string; pausaInicio: string | null; pausaFim: string | null };
export type RegraDaEscala = TurnoDaPessoa & { tipo: string; folgas: number[] };
export type Jornada = { horasPorSemana: number; horario: string; folgas: string };
/** O que falta para saber: o tipo de jornada no cadastro ou o horário na Escala. */
export type SemJornada = { falta: 'jornada' | 'horario' };

/** As jornadas em que a folga anda pela semana. */
const REVEZA: Readonly<Record<string, string>> = { '12x36': 'dia sim, dia não', '5x1': '1 folga a cada 6 dias' };

/** Os minutos de um turno, sem o intervalo. */
function liquido(t: TurnoDaPessoa): number {
  const { dia, noite } = minutosDoTurno({ horaInicio: t.inicio, horaFim: t.fim, pausaInicio: t.pausaInicio, pausaFim: t.pausaFim });
  return dia + noite;
}
const emHoras = (minutos: number): number => Math.round((minutos / 60) * 100) / 100;
const horarios = (L: readonly TurnoDaPessoa[]): string => nomes([...new Set(L.map((t) => `${t.inicio} às ${t.fim}`))].sort(), 4);

// Seis semanas a partir de uma segunda-feira: todo revezamento fecha inteiro nelas.
const [SEGUNDA, SEMANAS] = ['2027-01-04', 6];
/** Quantos dias por semana a regra dá, pela mesma conta que gera a escala: 5 na 5x2, 3,5 na 12x36. */
const diasPorSemana = (tipo: string, folgas: number[]): number =>
  gerarDiasTrabalho({ jornadaTipo: tipo, dataInicio: SEGUNDA, dataFim: somarDias(SEGUNDA, SEMANAS * 7 - 1), folgasSemana: folgas }).length / SEMANAS;

/** Os dias da semana, de segunda a domingo. */
const DE_SEGUNDA = [1, 2, 3, 4, 5, 6, 0];

/** Pelas regras da Escala que valem no dia. Quem tem dois turnos fixos soma os dois; a folga é o dia livre nos dois. */
export function pelasRegras(regras: readonly RegraDaEscala[]): Jornada | null {
  const reveza = regras.find((r) => REVEZA[r.tipo]);
  if (!regras.length || (reveza ? regras.length > 1 : regras.some((r) => !r.folgas.length))) return null;
  const minutos = regras.reduce((s, r) => s + liquido(r) * diasPorSemana(r.tipo, r.folgas), 0);
  if (!minutos) return null;
  const livres = DE_SEGUNDA.filter((d) => regras.every((r) => r.folgas.includes(d))).map((d) => DIAS_DA_SEMANA[d]);
  return { horasPorSemana: emHoras(minutos), horario: horarios(regras), folgas: reveza ? REVEZA[reveza.tipo] : livres.length ? nomes(livres, 7) : 'sem dia fixo' };
}

/** Pelo tipo de jornada do cadastro e pelos turnos que a pessoa tem na Escala, quando todos têm o mesmo tamanho. */
export function peloTipo(tipo: string, turnos: readonly TurnoDaPessoa[]): Jornada | SemJornada {
  const folgas = folgasSemanais(tipo);
  if (folgas === null && !REVEZA[tipo]) return { falta: 'jornada' };
  const tamanhos = new Set(turnos.map(liquido));
  const [minutos] = tamanhos;
  if (tamanhos.size !== 1 || !minutos) return { falta: 'horario' };
  return {
    horasPorSemana: emHoras(minutos * (folgas === null ? diasPorSemana(tipo, []) : 7 - folgas)), horario: horarios(turnos),
    folgas: folgas === null ? REVEZA[tipo] : `${folgas} por semana, sem dia fixo`,
  };
}

export const jornadaDaPessoa = (tipo: string, regras: readonly RegraDaEscala[], turnos: readonly TurnoDaPessoa[]): Jornada | SemJornada =>
  pelasRegras(regras) ?? peloTipo(tipo, turnos);
