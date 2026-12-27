import { somarDias } from '../../common/data';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import { mesEscrito } from './textos';

// OS MESES DE MENOS MOVIMENTO, para escolher quando a pessoa sai: um número por mês, em que 100 é o mês médio da loja. É um índice, e não
// dinheiro: a gerência também vê. Sem banco e sem relógio.

/** Os 12 meses inteiros antes deste: o mês que corre ainda não tem a venda dele. */
export interface Janela {
  de: string;
  ate: string;
}
export function janelaDoMovimento(hoje: string): Janela {
  const este = `${hoje.slice(0, 7)}-01`;
  return { de: somarMeses(este, -12), ate: somarDias(este, -1) };
}

export interface MesDeMovimento {
  /** "2027-02". */
  mes: string;
  nome: string;
  indice: number;
  /** O tamanho da barra, de 0 a 100. */
  largura: number;
  nota: string | null;
}
export interface MesesDeMovimento {
  /** Falso: a loja desligou nos ajustes, ou não há data para escolher. */
  mostrar: boolean;
  sobre: string;
  meses: MesDeMovimento[];
  /** Por que não dá para dizer ainda. Nulo: dá. */
  semDado: string | null;
}
export const SEM_MESES: MesesDeMovimento = { mostrar: false, sobre: '', meses: [], semDado: null };

/** A venda de cada mês da janela, e o primeiro dia dela em que se vendeu. */
export interface VendaDosMeses {
  porMes: ReadonlyMap<string, number>;
  primeiroDia: string | null;
}
/** Sem venda na primeira semana, o primeiro mês está pela metade: a média sairia errada. */
const PRIMEIRA_SEMANA = 6;

/** Os meses em que as férias ainda podem começar, com o movimento de cada um pela venda do ano que passou. */
export function mesesDeMovimento(v: VendaDosMeses, janela: Janela, cabem: { de: string; ate: string }): MesesDeMovimento {
  const daJanela = Array.from({ length: 12 }, (_, n) => somarMeses(janela.de, n).slice(0, 7));
  const inteiros = daJanela.every((m) => (v.porMes.get(m) ?? 0) > 0) && v.primeiroDia !== null && v.primeiroDia <= somarDias(janela.de, PRIMEIRA_SEMANA);
  if (!inteiros)
    return { ...SEM_MESES, mostrar: true, semDado: 'O Regem ainda não tem os últimos 12 meses de venda desta loja. Com eles, mostra aqui em que mês o movimento é menor.' };

  const media = daJanela.reduce((s, m) => s + v.porMes.get(m)!, 0) / 12;
  const indices = new Map(daJanela.map((m) => [m.slice(5), Math.round((100 * v.porMes.get(m)!) / media)]));
  const doPeriodo: string[] = [];
  for (let m = cabem.de.slice(0, 7); m <= cabem.ate.slice(0, 7); m = somarMeses(`${m}-01`, 1).slice(0, 7)) doPeriodo.push(m);
  const doMes = (m: string): number => indices.get(m.slice(5))!;
  const menor = Math.min(...doPeriodo.map(doMes));
  const maior = Math.max(...indices.values());
  const doisAnos = doPeriodo[0].slice(0, 4) !== doPeriodo[doPeriodo.length - 1].slice(0, 4);
  return {
    mostrar: true, sobre: '100 é o mês médio da loja, pela venda dos últimos 12 meses.', semDado: null,
    meses: doPeriodo.map((mes) => ({
      mes, nome: `${mesEscrito(`${mes}-01`)}${doisAnos ? ` de ${mes.slice(0, 4)}` : ''}`, indice: doMes(mes), largura: Math.round((100 * doMes(mes)) / maior),
      nota: doPeriodo.length > 1 && doMes(mes) === menor ? 'O de menos movimento' : null,
    })),
  };
}
