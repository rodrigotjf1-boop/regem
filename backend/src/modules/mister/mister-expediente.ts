import { dataNoFuso, horaNoFuso, somarDias } from '../../common/data';
import { esperaDoRelatorio, estaQuieto, type Quieto } from './mister-silencio';
import { diaDeTrabalho, posicaoDaHora, VIRADA_DO_DIA } from './mister-analises';

// O DIA DE QUEM FECHA DE MADRUGADA (pedido do dono, 01/01/2027: "o resumo deve abranger o período de funcionamento do dia, mesmo que tenham
// mais de um turno aberto no período, somar e passar os detalhes"). O resumo contava da meia-noite à meia-noite: a noite saía partida em dois,
// e o de uma quinta em que a loja não abriu trouxe as 191 vendas da madrugada de quarta.
//
// Aqui o dia da loja que ATRAVESSA a meia-noite é o EXPEDIENTE: das 6h às 6h do dia seguinte, a mesma virada das análises e das regras do
// Mister (`mister-analises.ts`). A loja que não atravessa segue no dia do calendário, igual ao Painel: para ela nada muda. Funções puras; quem
// lê o banco é `mister-expediente.leitura.ts`.

/** Quantos dias para trás se olha, e quantas noites com o caixa virando a meia-noite provam que a loja trabalha de madrugada. */
export const DIAS_OLHADOS = 35;
export const NOITES_QUE_PROVAM = 2;

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const dois = (n: number): string => String(n).padStart(2, '0');
const VIRADA = `${dois(VIRADA_DO_DIA)}:00:00`;
const ANTES_DA_VIRADA = `${dois(VIRADA_DO_DIA - 1)}:59:59`;
const MIN = 60_000;

/** Como contar os dias de quem perguntou: a loja atravessa a meia-noite? e que dia é "hoje" para ela. */
export interface DiasDaLoja {
  madrugada: boolean;
  hoje: string;
}

/** As aberturas da semana que valem (`cardapio_config.horarios` e `horarios_retirada`). */
const aberturas = (horarios: unknown): { abre: string; fecha: string }[] =>
  Array.isArray(horarios) ? horarios.filter((h: any) => h?.ativo !== false && HORA.test(h?.abre ?? '') && HORA.test(h?.fecha ?? '')) : [];

/** O horário da semana passa da meia-noite em algum dia? Fechar 00:00 em ponto é o fim do mesmo dia. */
export const horarioAtravessa = (horarios: unknown): boolean =>
  aberturas(horarios).some((h) => (h.fecha !== '00:00' && h.fecha <= h.abre) || (h.abre < '04:00' && h.fecha > h.abre && h.fecha <= VIRADA.slice(0, 5)));

/** Abre de manhã antes da virada (a padaria das 5h)? Contar das 6h às 6h poria a primeira fornada no dia anterior: ela fica no calendário. */
export const horarioAmanhece = (horarios: unknown): boolean => aberturas(horarios).some((h) => h.abre >= '04:00' && h.abre < VIRADA.slice(0, 5));

/** A loja atravessa a meia-noite? Pelo horário dela ou, sem ele, pelas noites em que o caixa abriu num dia e fechou na madrugada do outro. */
export const trabalhaDeMadrugada = (o: { horarios: readonly unknown[]; noites: number }): boolean =>
  !o.horarios.some(horarioAmanhece) && (o.horarios.some(horarioAtravessa) || o.noites >= NOITES_QUE_PROVAM);

/** Que dia é "hoje": na loja que atravessa a meia-noite, antes das 6h ainda é a noite de ontem. */
export function hojeDaLoja(agora: Date, madrugada: boolean): string {
  const dia = dataNoFuso(agora);
  return madrugada ? diaDeTrabalho(dia, Number(horaNoFuso(agora).slice(0, 2))) : dia;
}

/** As pontas de um período de dias, no relógio da loja, como as consultas dos Relatórios as leem. */
export interface RecorteDosDias {
  de: string;
  ate: string;
  /** O mesmo fim, exclusivo: para quem corta com `noPeriodoAte`. */
  fimExclusivo: string;
  /** Quantas horas depois da meia-noite o dia vira (0 = o dia do calendário). */
  viradaH: number;
}

export function recorteDosDias(p: { de: string; ate: string }, madrugada: boolean): RecorteDosDias {
  const seguinte = somarDias(p.ate, 1);
  return madrugada
    ? { de: `${p.de} ${VIRADA}`, ate: `${seguinte} ${ANTES_DA_VIRADA}`, fimExclusivo: `${seguinte} ${VIRADA}`, viradaH: VIRADA_DO_DIA }
    : { de: p.de, ate: p.ate, fimExclusivo: `${seguinte} 00:00:00`, viradaH: 0 };
}

/** As horas na ordem da noite: 19h, 23h, 00h, 02h. No dia do calendário, a ordem de sempre. */
export const naOrdemDaNoite = <T extends { hora: unknown }>(porHora: readonly T[], madrugada: boolean): T[] =>
  madrugada ? [...porHora].sort((a, b) => posicaoDaHora(Number.parseInt(String(a.hora), 10)) - posicaoDaHora(Number.parseInt(String(b.hora), 10))) : [...porHora];

const diaMes = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
/** O que a IA precisa saber para não dizer que um dos dois números está errado. */
export const comoContaODia = (p: { de: string; ate: string }): string =>
  `Cada dia é o expediente: das ${VIRADA_DO_DIA}h às ${VIRADA_DO_DIA}h do dia seguinte (aqui, das ${VIRADA_DO_DIA}h de ${diaMes(p.de)} às ${VIRADA_DO_DIA}h de ${diaMes(somarDias(p.ate, 1))}). A venda depois da meia-noite conta no dia em que a noite começou. O Painel e os Relatórios do Regem contam da meia-noite à meia-noite: por isso o número deles pode ser outro.`;

// ───────────────────────────── quando o resumo do dia sai ─────────────────────────────

/** Os caixas abertos num expediente. */
export interface CaixasDoExpediente {
  turnos: number;
  abertos: number;
  ultimoFechamento: Date | null;
}

/** O caixa que ninguém fechou não segura o resumo depois desta hora da manhã. */
export const ESPERA_O_CAIXA_ATE_H = 9;
/** Na troca de turno a loja fica uns minutos sem caixa aberto: só depois disto o expediente acabou. */
export const FOLGA_DO_CAIXA_MIN = 20;
/** O resumo marcado até o meio-dia é o da noite que passou; depois disso, o do próprio dia. */
const MEIO_DIA_MIN = 12 * 60;

const minutos = (h: string): number => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));

/** O instante em que o resumo do expediente `dia` está marcado. */
export function marcadoPara(dia: string, hora: string, instante: (relogio: string) => Date): Date {
  return instante(`${minutos(hora) < MEIO_DIA_MIN ? somarDias(dia, 1) : dia}T${hora}`);
}

/** Os expedientes cujo resumo pode vencer agora: o que está correndo e o que acabou. */
export function expedientesPossiveis(agora: Date, hora: string, instante: (relogio: string) => Date): string[] {
  const hoje = hojeDaLoja(agora, true);
  return [hoje, somarDias(hoje, -1)].filter((d) => marcadoPara(d, hora, instante).getTime() <= agora.getTime());
}

/**
 * O resumo do expediente `dia` sai agora? Ele espera o que vier por último: a hora escolhida ou o último caixa fechar (sem caixa nenhum no
 * dia, a virada das 6h). A partir daí vale por `atrasoMaximoMin`, como todo relatório. O horário de ficar quieto da pessoa empurra a entrega,
 * nunca o período.
 */
export function resumoDoExpedienteSaiAgora(o: {
  dia: string;
  hora: string;
  agora: Date;
  caixas: CaixasDoExpediente;
  quieto: Quieto | null;
  atrasoMaximoMin: number;
  instante: (relogio: string) => Date;
}): boolean {
  if (estaQuieto(o.quieto, horaNoFuso(o.agora))) return false;
  const marcado = marcadoPara(o.dia, o.hora, o.instante).getTime();
  const naManhaSeguinte = (h: number) => o.instante(`${somarDias(o.dia, 1)}T${dois(h)}:00`).getTime();
  const ultimo = o.caixas.ultimoFechamento?.getTime();
  const fechou = o.caixas.abertos > 0 ? naManhaSeguinte(ESPERA_O_CAIXA_ATE_H) : ultimo ? ultimo + FOLGA_DO_CAIXA_MIN * MIN : naManhaSeguinte(VIRADA_DO_DIA);
  const pronto = Math.max(marcado, fechou);
  const sai = pronto + esperaDoRelatorio(o.quieto, horaNoFuso(new Date(pronto))) * MIN;
  return o.agora.getTime() >= sai && o.agora.getTime() <= sai + o.atrasoMaximoMin * MIN;
}
