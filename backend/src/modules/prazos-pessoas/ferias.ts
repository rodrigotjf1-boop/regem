import { somarDias } from '../../common/data';
import { diasEntre, ehDia, gerarDiasTrabalho, precisaPerguntarFolga } from '../../common/regras-escala';
import { diaDaSemana } from '../perfil-cliente/calendario-regra';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import { anteciparAoBanco } from './dia-de-banco';
import { anosDeCasa } from './contas-dos-prazos';
import { FERIAS } from './regras-dos-prazos';

// AS FÉRIAS, sem banco e sem relógio: o período, o limite, o último dia para começar, o último dia para entregar o papel, os dias que
// servem e o porquê do que não serve, os dias em dobro e o valor estimado em centavos. É a conta do script do protótipo, com três coisas
// a mais que ele não precisava: a folga que anda (12x36 e 5x1), as férias em partes e quem entrou em 29/02.

// ─── A folga de cada um ──────────────────────────────────────────────────────

export interface Folgas {
  ehFolga(dia: string): boolean;
  /** Os dias da semana em que a pessoa folga (0 = domingo), para a frase. Vazio quando a folga anda. */
  diasDaSemana: readonly number[];
  /**
   * Na 12x36 a folga vem depois de cada plantão: "nem nos 2 dias antes" proibiria todos os dias. Só o próprio dia de folga conta, e quem
   * diz se a loja segue outra leitura é a contabilidade.
   */
  soNoDia: boolean;
}

/** A regra da escala de uma pessoa (`escala_regra`). */
export interface RegraDaEscala {
  jornadaTipo: string;
  folgasSemana: readonly number[];
  dataInicio: string;
}

/** Múltiplo de todas as voltas da escala (2, 6 e 7 dias): o começo pode andar assim sem mudar o dia de ninguém. */
const VOLTA = 84;

/**
 * As folgas pela regra da escala, com a mesma conta que gera a escala. Nula quando ela não diz quando a pessoa folga (sem regra, ou
 * horista sem dia marcado): a data não é inventada.
 */
export function folgasPelaEscala(r: RegraDaEscala | null | undefined): Folgas | null {
  if (!r || !ehDia(r.dataInicio)) return null;
  const folgas = [...new Set(r.folgasSemana)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort((a, b) => a - b);
  if (precisaPerguntarFolga(r.jornadaTipo)) {
    if (!folgas.length || folgas.length === 7) return null;
    return { ehFolga: (dia) => folgas.includes(diaDaSemana(dia)), diasDaSemana: folgas, soNoDia: false };
  }
  return {
    ehFolga: (dia) => {
      const inicio = somarDias(r.dataInicio, Math.floor(diasEntre(r.dataInicio, dia) / VOLTA) * VOLTA);
      return !gerarDiasTrabalho({ jornadaTipo: r.jornadaTipo, dataInicio: inicio, dataFim: dia }).includes(dia);
    },
    diasDaSemana: [],
    soNoDia: r.jornadaTipo === '12x36',
  };
}

/** O que impede as férias de começarem num dia: as folgas da pessoa e os feriados da loja, com o nome de cada um. */
export interface Impedimentos {
  folgas: Folgas;
  /** Dia → nome do feriado ("São Sebastião"): nacional, do estado e da cidade. */
  feriados: ReadonlyMap<string, string>;
  /** O primeiro nome da pessoa, para a frase. */
  nome: string;
}

const QUANDO = ['', ' no dia seguinte', ' dois dias depois'];

/** Por que as férias não podem começar neste dia, em palavras ("há o feriado de São Sebastião no dia seguinte"). Vazio: pode. */
export function porqueNao(dia: string, i: Impedimentos): string {
  for (let n = 0; n <= FERIAS.longeDaFolga; n++) {
    const d = somarDias(dia, n);
    const feriado = i.feriados.get(d);
    if (feriado) return n ? `há o feriado de ${feriado}${QUANDO[n]}` : `é o feriado de ${feriado}`;
    if ((n === 0 || !i.folgas.soNoDia) && i.folgas.ehFolga(d)) return n ? `há folga de ${i.nome}${QUANDO[n]}` : `é folga de ${i.nome}`;
  }
  return '';
}

/** Quantos dias se anda atrás de um que sirva. Uma volta inteira da escala com feriado no meio cabe com folga. */
const ALCANCE = 60;
function andar(dia: string, passo: 1 | -1, i: Impedimentos): string | null {
  let d = dia;
  for (let n = 0; n < ALCANCE; n++, d = somarDias(d, passo)) if (!porqueNao(d, i)) return d;
  return null;
}
/** O primeiro dia que serve a partir deste (ele mesmo, se servir). */
export const proximoDiaQueServe = (dia: string, i: Impedimentos): string | null => andar(dia, 1, i);

// ─── O período e o limite ────────────────────────────────────────────────────

export interface PeriodoDeFerias {
  /** Os 12 meses trabalhados que dão estas férias. */
  inicio: string;
  fim: string;
  /** O último dia para elas TERMINAREM: depois dele, cada dia é em dobro. */
  limite: string;
}

/**
 * O período de férias de quem já tirou `tiradas`. Conta sempre da admissão, e não do período anterior: quem entrou em 29/02 não perde nem
 * ganha dia no ano bissexto.
 */
export function periodoDeFerias(admissao: string, tiradas: number): PeriodoDeFerias {
  const { mesesParaGanhar: ganhar, mesesParaDar: dar } = FERIAS;
  return {
    inicio: somarMeses(admissao, ganhar * tiradas),
    fim: somarDias(somarMeses(admissao, ganhar * (tiradas + 1)), -1),
    limite: somarDias(somarMeses(admissao, ganhar * (tiradas + 1) + dar), -1),
  };
}

/**
 * Quantos períodos já foram tirados, pelo dia em que as últimas férias começaram: valem para os 12 meses completados logo antes delas.
 * Férias de antes do primeiro aniversário de casa não fecham período nenhum.
 */
export const periodosJaTirados = (admissao: string, ultimasFerias: string | null): number =>
  ultimasFerias ? anosDeCasa(admissao, ultimasFerias) : 0;

export interface UltimosDias {
  /** O último dia em que os dias que faltam ainda cabem no limite. */
  cabe: string;
  /** O último dia em que elas podem começar: o de cima, andando para trás até um que sirva. */
  comecar: string;
  /** O último dia seguro: o do papel, 30 dias antes. */
  papel: string;
}
export function ultimosDias(limite: string, dias: number, i: Impedimentos): UltimosDias | null {
  const cabe = somarDias(limite, -(dias - 1));
  const comecar = andar(cabe, -1, i);
  return comecar ? { cabe, comecar, papel: somarDias(comecar, -FERIAS.papelAntes) } : null;
}

/** O papel sai 30 dias antes: entregue hoje, as férias não começam antes deste dia. */
export const cedoParaComecar = (hoje: string): string => somarDias(hoje, FERIAS.papelAntes);

/** Os primeiros dias que servem, de hoje mais 30 até o último dia para começar. */
export function diasQueServem(hoje: string, ate: string, i: Impedimentos, maximo = 6): string[] {
  const r: string[] = [];
  for (let d = cedoParaComecar(hoje); d <= ate && r.length < maximo; d = somarDias(d, 1)) if (!porqueNao(d, i)) r.push(d);
  return r;
}

// ─── Uma data escolhida ──────────────────────────────────────────────────────

/** Quantos dias passam do limite: só eles são em dobro (TST, Súmula 81). */
export function diasEmDobro(limite: string, comeca: string, dias: number): number {
  const ultimo = somarDias(comeca, dias - 1);
  const dentroAte = limite > somarDias(comeca, -1) ? limite : somarDias(comeca, -1);
  return Math.max(0, diasEntre(dentroAte, ultimo));
}

/** O valor estimado de tantos dias de férias, com o terço, em centavos: salário ÷ 30 × dias × 4/3. */
export const valorDasFerias = (salario: number, dias: number): number => Math.round((salario * dias * 4) / 90);

export interface DatasDasFerias {
  papel: string;
  /** Até 2 dias antes, em dia de banco. */
  pagar: string;
  comeca: string;
  termina: string;
  volta: string;
}
export const datasDasFerias = (comeca: string, dias: number, feriadosDaCidade: readonly string[] = []): DatasDasFerias => ({
  papel: somarDias(comeca, -FERIAS.papelAntes),
  pagar: anteciparAoBanco(somarDias(comeca, -FERIAS.pagarAntes), feriadosDaCidade),
  comeca,
  termina: somarDias(comeca, dias - 1),
  volta: somarDias(comeca, dias),
});

export type MotivoDaParte = 'quantidade' | 'menor' | 'passa' | 'partes' | 'sobra';
/**
 * A parte nova cabe, com as que já foram combinadas? CLT, art. 134, § 1º: até 3 partes, uma de 14 dias ou mais, nenhuma menor que 5. O que
 * sobra tem de dar para fechar os 30 dentro da mesma regra. Nulo: cabe.
 */
export function porqueAParteNaoCabe(combinadas: readonly number[], nova: number): MotivoDaParte | null {
  if (!Number.isInteger(nova) || nova < 1 || nova > FERIAS.dias) return 'quantidade';
  const falta = FERIAS.dias - combinadas.reduce((s, d) => s + d, 0);
  if (nova > falta) return 'passa';
  if (nova < FERIAS.menorParte) return 'menor';
  if (combinadas.length >= FERIAS.partes) return 'partes';
  const sobra = falta - nova;
  const partes = [...combinadas, nova];
  const temAMaior = partes.some((d) => d >= FERIAS.umaDasPartes);
  if (!sobra) return temAMaior ? null : 'sobra';
  if (partes.length >= FERIAS.partes) return 'partes';
  return sobra >= (temAMaior ? FERIAS.menorParte : FERIAS.umaDasPartes) ? null : 'sobra';
}
