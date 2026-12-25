import { somarDias } from '../../common/data';
import { ehDia } from '../../common/regras-escala';
import { feriadosNacionais } from '../perfil-cliente/calendario-regra';
import type { Categoria } from './contas.regras';

// O AVISO DE CORTE — desde quando o corte pode acontecer e até quando pagar com folga (fase C3 do protótipo
// `mockups/regem-contas-a-pagar.html`; decisão CB-10). Funções puras.
//
// O que o próprio aviso diz vem SEMPRE antes da conta. Sem a data impressa, o Regem só faz a conta da LUZ, porque só ela tem um prazo
// que vale no país inteiro: 15 dias de aviso (ANEEL, Resolução Normativa 1.000/2021, art. 360, § 1º, II). Na água, no gás e na
// internet o prazo muda com o serviço e a cidade: sem a data impressa, o Regem diz que não sabe em vez de inventar.
//
// O dia que o Regem calcula é o PRIMEIRO possível, nunca "o dia do corte": feriado da cidade ele não conhece, e isso só adiantaria a
// conta — errar para mais cedo é errar para o lado seguro.

/** Quantos dias antes a distribuidora de luz tem de avisar. */
export const DIAS_DO_AVISO_DA_LUZ = 15;
/** A folga do último dia seguro, em dias de banco [confirmar]. */
export const FOLGA_ANTES_DO_CORTE = 2;

const DE_QUE: Partial<Record<string, string>> = { luz: ' da luz', agua: ' da água', gas: ' do gás', internet: ' da internet' };
/** "aviso de corte" + " da luz". Vazio quando não se sabe de que serviço é. */
export const doServico = (categoria: string): string => DE_QUE[categoria] ?? '';

const diaDaSemana = (dia: string): number => new Date(`${dia}T12:00:00Z`).getUTCDay();
const ehFeriado =(dia: string): boolean => feriadosNacionais(Number(dia.slice(0, 4))).some((f) => f.dia === dia);

/**
 * O corte pode COMEÇAR neste dia? Nunca na sexta, no sábado, no domingo, em feriado nem na véspera de feriado (Lei 14.015/2020).
 */
export function podeComecarOCorte(dia: string): boolean {
  const s = diaDaSemana(dia);
  return s >= 1 && s <= 4 && !ehFeriado(dia) && !ehFeriado(somarDias(dia, 1));
}

/** Segunda a sexta, sem feriado nacional: o dia em que o banco funciona. */
export function ehDiaDeBanco(dia: string): boolean {
  const s = diaDaSemana(dia);
  return s >= 1 && s <= 5 && !ehFeriado(dia);
}

/** O último dia seguro para pagar: a folga em dias de banco antes do primeiro dia possível do corte. */
export function ultimoDiaSeguro(aPartirDe: string): string {
  let dia = aPartirDe;
  for (let faltam = FOLGA_ANTES_DO_CORTE; faltam > 0; ) {
    dia = somarDias(dia, -1);
    if (ehDiaDeBanco(dia)) faltam--;
  }
  return dia;
}

/** De onde saiu a data: impressa no aviso, a conta dos 15 dias da luz, ou não dá para saber. */
export type DeOndeVeioOCorte = 'impressa' | 'conta' | null;
export interface DatasDoCorte { aPartirDe: string | null; ultimoDia: string | null; de: DeOndeVeioOCorte }

/**
 * As datas do aviso. `avisoEm`: a data escrita no aviso; `impressa`: o dia do corte escrito nele. Data que não existe, ou o corte antes
 * do próprio aviso (leitura trocada), não vale: melhor dizer que não sabe do que mandar pagar na data errada.
 */
export function datasDoCorte(o: { categoria: Categoria; avisoEm: string | null; impressa: string | null }): DatasDoCorte {
  const avisoEm = ehDia(o.avisoEm) ? o.avisoEm : null;
  const impressa = ehDia(o.impressa) && (!avisoEm || o.impressa >= avisoEm) ? o.impressa : null;
  if (impressa) return { aPartirDe: impressa, ultimoDia: ultimoDiaSeguro(impressa), de: 'impressa' };
  if (o.categoria !== 'luz' || !avisoEm) return { aPartirDe: null, ultimoDia: null, de: null };
  let dia = somarDias(avisoEm, DIAS_DO_AVISO_DA_LUZ);
  while (!podeComecarOCorte(dia)) dia = somarDias(dia, 1);
  return { aPartirDe: dia, ultimoDia: ultimoDiaSeguro(dia), de: 'conta' };
}
