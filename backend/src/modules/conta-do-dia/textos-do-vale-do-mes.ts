import { PERCENTUAL_DO_VALE_DA_LEI, type ValeDoMes } from '../../common/vale-transporte';
import { reais } from '../vaga-clt/conferencia-da-vaga';
import { nomeDoMes } from './textos-da-conta';

// OS TEXTOS DO VALE DO MÊS (Pessoas › Contratação › Vale-transporte; mig 600). A conta é a de `common/vale-transporte.ts`
// (`valeDoMes`); aqui só as frases, puras, para a tela e o teste.

/** "fevereiro de 2027" do mês "2027-02". */
export function mesPorExtenso(mes: string): string {
  return `${nomeDoMes(`${mes}-01`)} de ${mes.slice(0, 4)}`;
}

/** O mês de antes: "2027-01" de "2027-02"; "2026-12" de "2027-01". */
export function mesAnterior(mes: string): string {
  const [a, m] = mes.split('-').map(Number);
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`;
}

/** O mês seguinte: "2027-01" de "2026-12". */
export function mesSeguinte(mes: string): string {
  const [a, m] = mes.split('-').map(Number);
  return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`;
}

/** O último dia do mês, AAAA-MM-DD. */
export function fimDoMes(mes: string): string {
  const [a, m] = mes.split('-').map(Number);
  return `${mes}-${String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, '0')}`;
}

const dias = (n: number) => (n === 1 ? '1 dia' : `${n} dias`);
const faltas = (n: number) => (n === 1 ? '1 falta' : `${n} faltas`);

/** De onde veio o valor do dia: o que a loja informou, o que a pessoa disse na ficha, ou nenhum. */
export type OrigemDoValorDoDia = 'loja' | 'ficha' | null;

/** A conta do crédito: "15 dias na Escala de fevereiro, menos 1 falta de janeiro: 14 dias × R$ 11,00 = R$ 154,00". */
export function contaDoCredito(v: ValeDoMes, mes: string): string {
  const naEscala = `${dias(v.diasEscalados)} na Escala de ${nomeDoMes(`${mes}-01`)}`;
  if (!v.diasEscalados) return `nenhum dia na Escala de ${nomeDoMes(`${mes}-01`)} ainda`;
  const menos = v.faltasAntes ? `, menos ${faltas(v.faltasAntes)} de ${nomeDoMes(`${mesAnterior(mes)}-01`)}` : '';
  if (v.valorDiaCentavos === null) return `${naEscala}${menos}; falta o valor do dia`;
  return `${naEscala}${menos}: ${dias(v.diasACreditar)} × ${reais(v.valorDiaCentavos)} = ${reais(v.creditoCentavos ?? 0)}`;
}

/** A conta do desconto: "6% de R$ 1.900,00 (o salário)", "6% de R$ 1.013,33 (16 dias do salário de R$ 1.900,00)". */
export function contaDoDescontoDoMes(v: ValeDoMes, p: { salarioMesCentavos: number; diasDeContrato: number }): string {
  if (v.descontoCentavos === null) return 'sai com o crédito';
  if (!v.percentual) return 'a loja não desconta o vale (0% nos ajustes da contratação)';
  const base =
    p.diasDeContrato >= 30 ? `${reais(v.baseCentavos)} (o salário)` : `${reais(v.baseCentavos)} (${dias(p.diasDeContrato)} do salário de ${reais(p.salarioMesCentavos)})`;
  const doPct = Math.floor((v.baseCentavos * v.percentual) / 100);
  const teto = v.creditoCentavos !== null && doPct > v.creditoCentavos ? `, até o crédito de ${reais(v.creditoCentavos)}` : '';
  return `${v.percentual}% de ${base}${teto}`;
}

/** De onde veio o valor do dia, numa frase curta. */
export function textoDaOrigem(origem: OrigemDoValorDoDia): string {
  return origem === 'loja' ? 'informado pela loja' : origem === 'ficha' ? 'pelo que a pessoa disse na ficha' : 'sem o valor do dia';
}

/** A nota da parte "Vale-transporte" (com a fonte de cada regra). */
export function notaDoValeDoMes(percentuais: number[]): string {
  const outro = percentuais.find((p) => p !== PERCENTUAL_DO_VALE_DA_LEI);
  return (
    'O crédito vai no cartão de transporte antes do mês e só para o caminho de casa ao trabalho (Lei 7.418/1985, art. 1º), nunca em ' +
    'dinheiro (Decreto 10.854/2021, art. 110). As faltas do mês anterior saem do crédito: o vale daqueles dias ficou no cartão. O ' +
    'desconto vai na folha do mês, que a contabilidade fecha: até 6% do salário básico, sem os adicionais, e nunca mais que o vale ' +
    '(arts. 114, 116 e 117); quem começou no mês desconta pelo salário dos dias dele (CLT, art. 64).' +
    (outro !== undefined ? ` Nesta loja o desconto é de ${outro}%, pela convenção (Pessoas › Contratação › Ajustes).` : '')
  );
}
