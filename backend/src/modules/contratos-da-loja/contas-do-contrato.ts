import { somarDias } from '../../common/data';
import { somarMeses } from '../vencimento-regras/vencimento-regras';

// OS CONTRATOS DA LOJA — AS CONTAS: o aluguel reajustado contra o cobrado, o seguro contra o que a loja tem, a exclusividade (o que ganha contra
// o que perde), as quedas da internet e os meses em que o contrato pesa no caixa. Funções puras, em centavos inteiros; a porcentagem anda em
// centésimos (6,26% = 626), para a conta nunca passar por um número quebrado (V157).

const CEM_POR_CENTO = 10_000;
/** Uma porcentagem de um valor, no centavo mais perto. */
const parteDe = (centavos: number, centesimos: number): number => Math.round((centavos * centesimos) / CEM_POR_CENTO);

// ─── O reajuste do aluguel ─────────────────────────────────────────────────────────────

export type ContaDoReajuste = {
  /** O valor de antes com o índice do contrato. */
  certoCentavos: number;
  /** O que veio a mais (negativo: veio a menos). */
  aMaisCentavos: number;
};
/** O aluguel de antes com o índice dos 12 meses, contra o que veio cobrado. O índice pode ser negativo. */
export function contaDoReajuste(o: { baseCentavos: number; indiceCentesimos: number; veioCentavos: number }): ContaDoReajuste {
  const certoCentavos = o.baseCentavos + parteDe(o.baseCentavos, o.indiceCentesimos);
  return { certoCentavos, aMaisCentavos: o.veioCentavos - certoCentavos };
}

/** O mês do índice que se oferece para um reajuste: o de janeiro usa o de 12 meses até novembro, que já saiu quando o boleto chega. */
export const mesSugeridoDoIndice = (mes: string): string => somarMeses(`${mes.slice(0, 7)}-01`, -2).slice(0, 7);

// ─── O seguro contra o que a loja tem ──────────────────────────────────────────────────

export type SeguroContraALoja = {
  /** O estoque mais os equipamentos. Nulo: falta um dos dois, e a conta não se faz pela metade. */
  somadosCentavos: number | null;
  /** O que passa do que o seguro cobre no incêndio. Negativo: o seguro cobre tudo e sobra. Nulo: falta algum número. */
  acimaCentavos: number | null;
  falta: ('estoque' | 'equipamentos' | 'cobertura')[];
};
export function seguroContraALoja(o: { estoqueCentavos: number | null; equipamentosCentavos: number | null; cobreCentavos: number | null }): SeguroContraALoja {
  const falta: SeguroContraALoja['falta'] = [];
  if (o.estoqueCentavos === null) falta.push('estoque');
  if (o.equipamentosCentavos === null) falta.push('equipamentos');
  if (o.cobreCentavos === null) falta.push('cobertura');
  const somadosCentavos = o.estoqueCentavos === null || o.equipamentosCentavos === null ? null : o.estoqueCentavos + o.equipamentosCentavos;
  return { somadosCentavos, acimaCentavos: somadosCentavos === null || o.cobreCentavos === null ? null : somadosCentavos - o.cobreCentavos, falta };
}

// ─── A exclusividade ───────────────────────────────────────────────────────────────────

export type ContaDaExclusividade = { economizaCentavos: number; perdeCentavos: number; diferencaCentavos: number };
/** Um mês: a comissão que deixa de pagar onde fica, contra o que sobrava das vendas de onde sai. */
export function contaDaExclusividade(o: { vendeOndeFicaCentavos: number; menosComissaoCentesimos: number; vendeOndeSaiCentavos: number; sobraCentesimos: number }): ContaDaExclusividade {
  const economizaCentavos = parteDe(o.vendeOndeFicaCentavos, o.menosComissaoCentesimos);
  const perdeCentavos = parteDe(o.vendeOndeSaiCentavos, o.sobraCentesimos);
  return { economizaCentavos, perdeCentavos, diferencaCentavos: economizaCentavos - perdeCentavos };
}

// ─── As quedas da internet ─────────────────────────────────────────────────────────────

export type Queda = { dia: string; das: string; ate: string };
const minutosDoDia = (hora: string): number => Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5));
/** Quantos minutos ela ficou sem internet. A queda que passa da meia-noite termina no dia seguinte. */
export function minutosDaQueda(q: Queda): number {
  const n = minutosDoDia(q.ate) - minutosDoDia(q.das);
  return n > 0 ? n : n + 24 * 60;
}
export const minutosParados = (L: readonly Queda[]): number => L.reduce((s, q) => s + minutosDaQueda(q), 0);

// ─── O que pesa no caixa ───────────────────────────────────────────────────────────────

export type ContratoQuePaga = {
  id: string;
  valorCentavos: number | null;
  diaDoMes: number | null;
  comecaEm: string | null;
  acabaEm: string | null;
};
/**
 * Os dias em que o contrato cobra, entre os dois dias (os dois contam). O dia 31 cai no último do mês curto. Sem valor ou sem o dia do mês não há
 * o que prever, e quem chama diz que falta. O contrato vencido continua cobrando: o aluguel sem prazo novo segue valendo, e só o encerrado
 * sai da conta (quem chama nem o traz).
 */
export function diasDeCobranca(c: Pick<ContratoQuePaga, 'valorCentavos' | 'diaDoMes' | 'comecaEm'>, de: string, ate: string): string[] {
  if (!c.valorCentavos || !c.diaDoMes) return [];
  const dias: string[] = [];
  for (let mes = `${de.slice(0, 7)}-01`; mes <= ate; mes = somarMeses(mes, 1)) {
    const ultimo = Number(somarDias(somarMeses(mes, 1), -1).slice(8, 10));
    const dia = `${mes.slice(0, 8)}${String(Math.min(c.diaDoMes, ultimo)).padStart(2, '0')}`;
    if (dia >= de && dia <= ate && (!c.comecaEm || dia >= c.comecaEm)) dias.push(dia);
  }
  return dias;
}
