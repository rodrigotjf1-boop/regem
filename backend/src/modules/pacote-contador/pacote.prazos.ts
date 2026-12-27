// OS DIAS DO PACOTE: quando o mês é montado, até quando se compara, quando o link vence e quando sai a cobrança. Funções puras sobre o
// dia de calendário ('AAAA-MM-DD') e o mês ('AAAA-MM'); o "hoje" vem de quem chama (V46).
import { diaDaSemanaDe } from '../../common/horario-da-data';
import { dataDaObrigacao, mesDoDia, mesSeguinte } from '../agenda-obrigacoes/datas-das-obrigacoes';
import { somarExpedientes } from '../governo/governo.dias';
import { diasEntre, somarDias } from '../perfil-cliente/calendario-regra';

export { mesDoDia, mesSeguinte } from '../agenda-obrigacoes/datas-das-obrigacoes';
export { diasEntre, somarDias } from '../perfil-cliente/calendario-regra';

const MES = /^20\d{2}-(0[1-9]|1[0-2])$/;
export const ehMes = (v: unknown): v is string => typeof v === 'string' && MES.test(v);

export const primeiroDiaDoMes = (mes: string): string => `${mes}-01`;
export const ultimoDiaDoMes = (mes: string): string => somarDias(primeiroDiaDoMes(mesSeguinte(mes)), -1);
export const diaNoMes = (dia: string, mes: string): boolean => mesDoDia(dia) === mes;
/** O último mês inteiro: o pacote é sempre de um mês que já acabou. */
export const mesFechado = (hoje: string): string => mesSeguinte(mesDoDia(hoje), -1);

// ─── A montagem ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export const DIAS_DE_MONTAR = [1, 2, 3] as const;
export type DiaDeMontar = (typeof DIAS_DE_MONTAR)[number];
export const HORA_DE_MONTAR = '07:00';

/**
 * O mês que já passou da hora de montar, ou nulo quando ainda não chegou. Passado o dia e a hora, o mês continua devido até o mês
 * virar: a volta que não rodou às 7 não perde o pacote. Quem diz se ele já foi montado é o banco.
 */
export function mesAMontar(agora: { dia: string; hora: string }, escolhido: number): string | null {
  const doMes = Number(agora.dia.slice(8, 10));
  if (doMes < escolhido || (doMes === escolhido && agora.hora < HORA_DE_MONTAR)) return null;
  return mesFechado(agora.dia);
}
/** O aviso ao presidente sai no próprio dia da montagem ou, sem expediente nele, no primeiro dia que tiver. */
export const diaDoAviso = (diaMontado: string): string => somarExpedientes(somarDias(diaMontado, -1), 1);

// ─── As datas que o pacote lembra ────────────────────────────────────────────────────────────────────────────────────────

/** A folha fecha no governo (eSocial) e o DAS vence: as datas são da agenda de impostos, nunca contadas aqui. */
export const folhaFecha = (mes: string): string => dataDaObrigacao('esocial', mes)!.vence;
export const dasVence = (mes: string): string => dataDaObrigacao('das', mes)!.vence;
/** Até quando a jornada nova é informada ao governo: 15/01/2027. */
export const JORNADA_ATE = '2027-01-15';

// ─── A comparação depois do envio (PC-9) ─────────────────────────────────────────────────────────────────────────────────

const COMPARA_ATE_O_DIA = 20;
export const comparaAte = (mes: string): string => `${mesSeguinte(mes)}-${COMPARA_ATE_O_DIA}`;
export const aindaCompara = (mes: string, hoje: string): boolean => hoje <= comparaAte(mes);
/** O mês mais novo que já não se compara. */
export function jaNaoCompara(hoje: string): string {
  const ultimo = mesFechado(hoje);
  return aindaCompara(ultimo, hoje) ? mesSeguinte(ultimo, -1) : ultimo;
}

// ─── O link ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const VALIDADES = [3, 7, 15] as const;
export type Validade = (typeof VALIDADES)[number];
/** O último dia em que o link abre, contando do dia do envio. Ele vale até o fim desse dia. */
export const valeAte = (diaDoEnvio: string, validade: number): string => somarDias(diaDoEnvio, validade);

// ─── A cobrança do recibo (PC-10) ────────────────────────────────────────────────────────────────────────────────────────

export const COBRANCAS = ['3_e_7', '5', 'nunca'] as const;
export type Cobranca = (typeof COBRANCAS)[number];
export const DIAS_DE_COBRAR: Readonly<Record<Cobranca, readonly number[]>> = { '3_e_7': [3, 7], '5': [5], nunca: [] };

/**
 * A cobrança que é de hoje, em dias depois do envio, ou nulo. A que ficou para trás (a rotina parada no 3º dia) não se junta à de
 * hoje: sai uma só, a mais nova que já venceu.
 */
export function cobrancaDevida(o: { mandadoEm: string; hoje: string; cobranca: Cobranca; feitas: readonly number[] }): number | null {
  const passaram = diasEntre(o.mandadoEm, o.hoje);
  const vencidas = DIAS_DE_COBRAR[o.cobranca].filter((d) => d <= passaram);
  const ultima = vencidas[vencidas.length - 1];
  return ultima === undefined || o.feitas.some((f) => f >= ultima) ? null : ultima;
}
/** Sábado e domingo não se cobra ninguém: espera a segunda. */
export const diaDeCobrar = (hoje: string): boolean => ![0, 6].includes(diaDaSemanaDe(hoje));

// ─── A contagem de 31/12 (PC-12) ─────────────────────────────────────────────────────────────────────────────────────────

const CONTAGEM_VALE_ATE_O_DIA = 5;
/** Os dias em que a contagem ainda vale para a virada: do próprio 31/12 até 05/01. */
export const janelaDaContagem = (mes: string): { de: string; ate: string } => ({
  de: ultimoDiaDoMes(mes),
  ate: `${mesSeguinte(mes)}-0${CONTAGEM_VALE_ATE_O_DIA}`,
});
