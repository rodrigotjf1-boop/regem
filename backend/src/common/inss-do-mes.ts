import { arred } from './conta-do-turno';
import { reais } from '../modules/vaga-clt/conferencia-da-vaga';

// O INSS PELO ACUMULADO DO MÊS (frente 3 da contratação, fase 8, decisão CI-3; protótipo, aba "Conta do dia", C:129–138 e
// C:250–258). Função PURA, tudo em centavos INTEIROS. A tabela do INSS é progressiva e fecha no mês (CLT, art. 452-A §8º): cada
// conta retém o INSS do bruto do mês até ela, menos o que as contas anteriores do mês já retiveram — o último Pix do mês já sai
// certo. As faixas se somam em centavos × pontos-base e se arredondam UMA vez, no fim (V157): faixa a faixa, 4 convocações dariam
// 176,36 no lugar de 176,35.
//
// A tabela nova de cada ano entra em `TABELAS_DO_INSS` quando a portaria sai. Até lá, a conta usa a mais nova que existe e diz
// isso na tela ("a de 2027 fica a confirmar"), sem travar o pagamento (a lei manda pagar ao fim de cada período, §6º).

export interface FaixaDoInss {
  ateCentavos: number;
  /** A alíquota em pontos-base: 750 = 7,5%. */
  aliquotaBp: number;
}
export interface TabelaDoInss {
  ano: number;
  desde: string;
  faixas: readonly FaixaDoInss[];
  fonte: string;
}

export const TABELAS_DO_INSS: readonly TabelaDoInss[] = [
  {
    ano: 2026,
    desde: '2026-01-01',
    fonte: 'relatório da contratação, seção 03; a portaria [confirmar]',
    faixas: [
      { ateCentavos: 162_100, aliquotaBp: 750 },
      { ateCentavos: 290_284, aliquotaBp: 900 },
      { ateCentavos: 435_427, aliquotaBp: 1200 },
      { ateCentavos: 847_555, aliquotaBp: 1400 },
    ],
  },
  // 2027: [confirmar] — entra aqui quando a portaria sair (C:138, C:297).
];

/** A multa do desmarcar não entra no INSS nem no imposto de renda [confirmar com a contabilidade]. */
export const MULTA_TEM_INSS = false;

/**
 * A tabela da competência ("AAAA-MM-01", o mês do pagamento): a mais nova que já vale nela. `daCompetencia` falso = a tabela
 * do ano do pagamento ainda não está no Regem.
 */
export function tabelaDoInss(competencia: string): { tabela: TabelaDoInss; daCompetencia: boolean } {
  const dia = String(competencia).slice(0, 10);
  const emOrdem = [...TABELAS_DO_INSS].sort((a, b) => (a.desde < b.desde ? -1 : 1));
  const valem = emOrdem.filter((t) => t.desde <= dia);
  const tabela = valem[valem.length - 1] ?? emOrdem[0];
  return { tabela, daCompetencia: tabela.ano === Number(dia.slice(0, 4)) };
}

/** O INSS de um mês pela tabela progressiva, em centavos. Acima do teto, o do teto. */
export function inssDoMes(brutoDoMes: number, t: TabelaDoInss): number {
  const b = Math.max(0, Math.trunc(brutoDoMes));
  let soma = 0;
  let anterior = 0;
  for (const f of t.faixas) {
    if (b > anterior) soma += (Math.min(b, f.ateCentavos) - anterior) * f.aliquotaBp;
    anterior = f.ateCentavos;
  }
  return arred(soma, 10_000);
}

/** O INSS desta conta: o do mês até ela, menos o que já foi retido (nunca negativo). */
export function inssDaConta(p: { brutoAntes: number; retidoAntes: number; bruto: number; tabela: TabelaDoInss }): {
  brutoDoMes: number;
  inssDoMes: number;
  inss: number;
} {
  const brutoDoMes = p.brutoAntes + p.bruto;
  const doMes = inssDoMes(brutoDoMes, p.tabela);
  return { brutoDoMes, inssDoMes: doMes, inss: Math.max(0, doMes - p.retidoAntes) };
}

/** O FGTS do bruto, em % (a loja paga na guia do mês; nunca sai do líquido). */
export const FGTS_PCT = 8;
export function fgts(bruto: number): number {
  return arred(Math.max(0, Math.trunc(bruto)) * FGTS_PCT, 100);
}

/** O imposto de renda na fonte é zero até este valor no mês [confirmar com a contabilidade: a pergunta 37]. */
export const IR_ZERO_ATE_CENTAVOS = 500_000;
/** Pela leitura mais larga (a soma dos brutos do mês, com o 13º, as férias e o 1/3): passou do zero, a contabilidade confirma. */
export function irAConfirmar(brutoDoMesLargo: number): boolean {
  return brutoDoMesLargo > IR_ZERO_ATE_CENTAVOS;
}

/** 750 → "7,5%"; 1200 → "12%". */
export function aliquotaPorExtenso(bp: number): string {
  return `${(bp / 100).toString().replace('.', ',')}%`;
}

const umaFaixa = (f: FaixaDoInss) => `${aliquotaPorExtenso(f.aliquotaBp)} até ${reais(f.ateCentavos)}`;

/** As faixas que o bruto do mês alcança: "7,5% até R$ 1.621,00 e 9% até R$ 2.902,84". */
export function faixasUsadas(brutoDoMes: number, t: TabelaDoInss): string {
  const usadas = t.faixas.filter((_f, i) => i === 0 || brutoDoMes > t.faixas[i - 1].ateCentavos).map(umaFaixa);
  return usadas.length <= 1 ? usadas.join('') : `${usadas.slice(0, -1).join(', ')} e ${usadas[usadas.length - 1]}`;
}

/** A tabela inteira na frase (C:251): "7,5% até R$ 1.621,00; 9% até R$ 2.902,84; 12% até …; 14% até …". */
export function tabelaPorExtenso(t: TabelaDoInss): string {
  return t.faixas.map(umaFaixa).join('; ');
}

/**
 * "O INSS do mês pela tabela contra a soma de 7,5% de cada dia" (C:252–256), com o bruto desta conta: `acerto` positivo =
 * desconta a mais; negativo = devolve.
 */
export function tabelaDoAcumulado(
  bruto: number,
  t: TabelaDoInss,
  ns: readonly number[] = [2, 3, 4],
): Array<{ n: number; brutoDoMes: number; inssDoMes: number; somaDosDias: number; acerto: number }> {
  const umDia = arred(bruto * t.faixas[0].aliquotaBp, 10_000);
  return ns.map((n) => {
    const brutoDoMes = bruto * n;
    const doMes = inssDoMes(brutoDoMes, t);
    return { n, brutoDoMes, inssDoMes: doMes, somaDosDias: umDia * n, acerto: doMes - umDia * n };
  });
}
