import { somarDias } from '../../common/data';
import { ehDiaUtil } from '../../common/dia-util';
import { diaDaSemanaDe } from '../../common/horario-da-data';
import { feriadosNacionais } from '../perfil-cliente/calendario-regra';

// OS DIAS DO GOVERNO. A certidão, a citação e o prazo do órgão andam nos dias em que ele abre: de segunda a sexta, menos o feriado
// nacional. Quem sabe dos feriados e do domingo é o de sempre (`common/dia-util.ts`); lá o sábado conta (é a regra da convocação) e
// aqui não. O feriado da cidade e o do estado não entram: a conta pode dar um dia a mais de prazo só onde eles existirem.
//
// Funções puras sobre o dia de calendário ("2026-12-23"). O "hoje" vem de quem chama.

const doAno = new Map<number, readonly string[]>();
function feriadosDoAno(ano: number): readonly string[] {
  let lista = doAno.get(ano);
  if (!lista) {
    lista = feriadosNacionais(ano).map((f) => f.dia);
    doAno.set(ano, lista);
  }
  return lista;
}

/** O órgão abre neste dia? */
export const temExpediente = (dia: string): boolean =>
  diaDaSemanaDe(dia) !== 6 && ehDiaUtil(dia, feriadosDoAno(Number(dia.slice(0, 4))));

// Nunca passa de uma semana (feriado colado no fim de semana); o teto só não deixa um dia estragado girar para sempre.
function andarAteExpediente(dia: string, passo: 1 | -1): string {
  let d = dia;
  for (let i = 0; i < 30 && !temExpediente(d); i++) d = somarDias(d, passo);
  return d;
}

/** O próprio dia, se há expediente; senão, o último dia com expediente antes dele. */
export const expedienteAte = (dia: string): string => andarAteExpediente(dia, -1);
/** O último dia com expediente ANTES do dia. */
export const expedienteAntes = (dia: string): string => andarAteExpediente(somarDias(dia, -1), -1);

/** `n` dias com expediente depois do dia (o próprio não conta). */
export function somarExpedientes(dia: string, n: number): string {
  let d = dia;
  for (let i = 0; i < n; i++) d = andarAteExpediente(somarDias(d, 1), 1);
  return d;
}

/** A próxima segunda-feira depois do dia. */
export const proximaSegunda = (dia: string): string => somarDias(dia, ((8 - diaDaSemanaDe(dia)) % 7) || 7);
