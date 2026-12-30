import { somarDias } from '../../common/data';
import { diasEntre } from '../../common/regras-escala';
import { menorSaldo, type MenorSaldo } from './caixa.regras';

// O QUE O CAIXA PREVIU × O QUE O EXTRATO MOSTROU — a prova de que a conta serve: um mês de previsão contra o extrato, com o dia do menor saldo.
// Funções puras, em centavos inteiros. O dia que o extrato não cobre não se compara: não é acerto nem erro.

/** O saldo de um dia, no fim dele. */
export type SaldoNoDia = { dia: string; saldoCentavos: number };
/** A previsão de um dia, guardada como foi feita. */
export type Foto = { feitaEm: string; dias: readonly SaldoNoDia[] };

/** O extrato de uma conta: o último saldo que o banco disse e quanto entrou e saiu em cada dia. */
export type ExtratoDaConta = { saldoCentavos: number; saldoEm: string; porDia: ReadonlyMap<string, number>; cobre: (dia: string) => boolean };

/**
 * O saldo de cada dia, de trás para a frente a partir do último que o banco disse. Para no primeiro dia que falta no extrato: daí para trás
 * não se sabe mais. Com mais de uma conta, só os dias que todas cobrem.
 */
export function saldosDeVerdade(contas: readonly ExtratoDaConta[], de: string): Map<string, number> {
  const somados = new Map<string, number>();
  if (!contas.length) return somados;
  const deCada = contas.map((c) => {
    const L = new Map<string, number>();
    let saldo = c.saldoCentavos;
    for (let d = c.saldoEm; d >= de; d = somarDias(d, -1)) {
      L.set(d, saldo);
      if (!c.cobre(d)) break;
      saldo -= c.porDia.get(d) ?? 0;
    }
    return L;
  });
  for (const [dia, centavos] of deCada[0]) if (deCada.every((L) => L.has(dia))) somados.set(dia, deCada.slice(1).reduce((s, L) => s + L.get(dia)!, centavos));
  return somados;
}

/** Quantos dias depois da previsão ela se prova. */
export const DIAS_DA_PROVA = 30;
export type Comparacao = {
  feitaEm: string;
  ate: string;
  /** Só os dias que o extrato já mostrou. */
  dias: { dia: string; previstoCentavos: number; realCentavos: number }[];
  previsto: MenorSaldo;
  real: MenorSaldo;
  /** Quantos dias a previsão errou o dia do menor saldo. Zero: acertou. */
  errouEmDias: number;
  /** O erro médio de cada dia, para mais ou para menos. */
  erroMedioCentavos: number;
  /** O mês inteiro já passou, e o extrato o mostrou inteiro. */
  completa: boolean;
};
/** Nulo: nenhum dia daquela previsão apareceu no extrato ainda. */
export function compararComOExtrato(foto: Foto, reais: ReadonlyMap<string, number>): Comparacao | null {
  const ate = somarDias(foto.feitaEm, DIAS_DA_PROVA - 1);
  const doMes = foto.dias.filter((d) => d.dia >= foto.feitaEm && d.dia <= ate);
  const dias = doMes.flatMap((d) => (reais.has(d.dia) ? [{ dia: d.dia, previstoCentavos: d.saldoCentavos, realCentavos: reais.get(d.dia)! }] : []));
  if (!dias.length) return null;
  const previsto = menorSaldo(dias.map((d) => ({ dia: d.dia, saldoCentavos: d.previstoCentavos })));
  const real = menorSaldo(dias.map((d) => ({ dia: d.dia, saldoCentavos: d.realCentavos })));
  return {
    feitaEm: foto.feitaEm, ate, dias, previsto, real, errouEmDias: Math.abs(diasEntre(previsto.dia, real.dia)),
    erroMedioCentavos: Math.round(dias.reduce((s, d) => s + Math.abs(d.realCentavos - d.previstoCentavos), 0) / dias.length), completa: dias.length === DIAS_DA_PROVA,
  };
}

/** De todas as previsões guardadas: a que se mostra, quantas já completaram o mês e, dessas, quantas acertaram o dia do menor saldo. */
export type Prova = {
  /** A mais nova que completou o mês; sem nenhuma, a que o extrato já mostrou por mais dias. */
  ultima: Comparacao | null;
  completas: number;
  acertaramODia: number;
};
export function aProva(fotos: readonly Foto[], reais: ReadonlyMap<string, number>): Prova {
  const feitas = fotos.flatMap((f) => compararComOExtrato(f, reais) ?? []);
  const completas = feitas.filter((c) => c.completa);
  const [ultima] = [...(completas.length ? completas : feitas)].sort((a, b) => b.dias.length - a.dias.length || (a.feitaEm < b.feitaEm ? 1 : -1));
  return { ultima: ultima ?? null, completas: completas.length, acertaramODia: completas.filter((c) => c.errouEmDias === 0).length };
}
