import { somarDias } from '../../common/data';
import { diaDeBanco } from '../conciliacao/conciliacao.montagem';
import { mesDe, semAcento, taxaEmCentavos } from '../conciliacao/conciliacao.regras';
import { diasEntre } from '../vencimento-regras/vencimento-regras';
import { somarDiasUteis } from '../vencimentos/leitor/contas';

// O VALE CONTRA O LIMITE DA NORMA (LP3). O que a operadora cobrou e quando pagou vem do relatório dela, que a conciliação guarda (mig 619); o
// limite e o prazo vêm da norma, com o dia em que alguém da DMS a leu. Aqui só há contas, em centavos, e nenhuma diz que a operadora errou: a
// tela mostra o número dela ao lado do que a norma diz, e a mensagem pergunta.

/** O limite e o prazo que a norma traz. Sem a norma, não há com o que comparar. */
export interface RegraDoVale {
  tetoCentesimos: number;
  prazoDias: number;
}

/** Um lote do relatório: as vendas de um período que a operadora paga de uma vez. */
export interface LoteDoVale {
  id: string;
  unidadeId: string;
  quemCobra: string;
  /** O primeiro e o último dia de venda do lote. */
  de: string | null;
  ate: string | null;
  /** O dia em que a operadora disse que paga, e o dia do crédito que a pessoa ligou a ele no extrato, quando ligou. */
  previsto: string | null;
  caiu: string | null;
  vendas: number | null;
  brutoCentavos: number;
  /** O que ela descontou como taxa, já sem as outras cobranças, os cancelamentos e os ajustes. */
  taxaCentavos: number;
  /** A taxa escrita no relatório, em centésimos de 1%. */
  taxaInformada: number | null;
  /** As outras cobranças do lote: anuidade, aluguel, tarifa. */
  outras: readonly OutraCobranca[];
  /** A venda mais antiga do lote, quando o relatório traz uma a uma. */
  vendaMaisAntiga?: string | null;
}
export interface OutraCobranca {
  rotulo: string;
  centavos: number;
}

export type SituacaoDoVale = 'taxa' | 'prazo' | 'certo';
export interface Demora {
  dias: number;
  vendaEm: string;
  pagoEm: string;
  /** Ela marcou o dia, e ele ainda não chegou. */
  marcado: boolean;
}
export interface ValeDoMes {
  unidadeId: string;
  operadora: string;
  vendas: number | null;
  vendeuCentavos: number;
  /** A taxa do mês, em centésimos de 1%: a do relatório ou, sem ela, a que o desconto dá. */
  taxaCentesimos: number | null;
  cobrouCentavos: number;
  podiaCentavos: number;
  /** Quanto a taxa passou do limite, e as outras cobranças. A soma dos dois é o "a mais". */
  naTaxaCentavos: number;
  outras: OutraCobranca[];
  aMaisCentavos: number;
  /** O repasse mais demorado. Nulo: o relatório não disse o dia. */
  demora: Demora | null;
  passouDoPrazo: boolean;
  situacao: SituacaoDoVale;
  lotes: string[];
  /** O último dia em que ainda cai dinheiro deste mês. */
  ultimoRepasse: string | null;
}

const somar = <T>(xs: readonly T[], f: (x: T) => number): number => xs.reduce((s, x) => s + f(x), 0);
const maior = (xs: readonly (string | null)[]): string | null => xs.reduce<string | null>((m, x) => (x && (!m || x > m) ? x : m), null);

/** O nome sem acento, caixa nem espaço repetido: "VALE SOL" e "Vale Sol" são a mesma operadora. */
export const nomeIgual = (s: string): string => semAcento(s).replace(/\s+/g, ' ').trim();

/** O mês das vendas do lote. O que elas passaram para o mês seguinte conta onde a venda aconteceu. */
export const mesDoLote = (l: Pick<LoteDoVale, 'ate' | 'de' | 'previsto'>): string | null => {
  const dia = l.ate ?? l.de ?? l.previsto;
  return dia ? mesDe(dia) : null;
};

/**
 * Quanto a taxa passou do limite. A operadora arredonda cada venda: a sobra que cabe no arredondamento não é cobrança a mais. Com a taxa escrita
 * no relatório, é ela que diz se passou.
 */
export function taxaAcimaDoLimite(x: { brutoCentavos: number; taxaCentavos: number; taxaInformada: number | null; vendas: number | null }, teto: number): number {
  const aMais = x.taxaCentavos - taxaEmCentavos(x.brutoCentavos, teto);
  if (aMais <= 0) return 0;
  if (x.taxaInformada !== null) return x.taxaInformada > teto ? aMais : 0;
  return aMais > Math.max(x.vendas ?? 0, Math.ceil(x.brutoCentavos / 10_000)) ? aMais : 0;
}

/**
 * Quantos dias corridos o dinheiro levou. Com as vendas uma a uma, conta da mais antiga; sem elas, da última do lote: é o menor atraso possível,
 * e vale para todas.
 */
export function demoraDoLote(l: LoteDoVale, hoje: string): Demora | null {
  const vendaEm = l.vendaMaisAntiga ?? l.ate;
  const pagoEm = l.caiu ?? l.previsto;
  return vendaEm && pagoEm && pagoEm >= vendaEm ? { dias: diasEntre(vendaEm, pagoEm), vendaEm, pagoEm, marcado: !l.caiu && pagoEm > hoje } : null;
}
/** O prazo que acaba no sábado ou no feriado vai até o dia de banco seguinte: isso não é atraso. */
export const passouDoPrazo = (d: Demora | null, prazoDias: number): boolean => !!d && d.dias > prazoDias && d.pagoEm > diaDeBanco(somarDias(d.vendaEm, prazoDias));

function daOperadora(lotes: readonly LoteDoVale[], regra: RegraDoVale, hoje: string): ValeDoMes {
  const vendeuCentavos = somar(lotes, (l) => l.brutoCentavos);
  const cobrouCentavos = somar(lotes, (l) => l.taxaCentavos);
  const naTaxaCentavos = somar(lotes, (l) => taxaAcimaDoLimite(l, regra.tetoCentesimos));
  const outras = new Map<string, number>();
  for (const o of lotes.flatMap((l) => l.outras)) if (o.centavos > 0) outras.set(o.rotulo, (outras.get(o.rotulo) ?? 0) + o.centavos);
  const aMaisCentavos = naTaxaCentavos + somar([...outras.values()], (c) => c);
  const demoras = lotes.map((l) => demoraDoLote(l, hoje)).filter((d): d is Demora => !!d);
  const demora = demoras.sort((a, b) => Number(passouDoPrazo(b, regra.prazoDias)) - Number(passouDoPrazo(a, regra.prazoDias)) || b.dias - a.dias)[0] ?? null;
  const atrasou = passouDoPrazo(demora, regra.prazoDias);
  const informada = lotes.every((l) => l.taxaInformada !== null);
  return {
    unidadeId: lotes[0].unidadeId,
    operadora: lotes[0].quemCobra,
    vendas: lotes.every((l) => l.vendas !== null) ? somar(lotes, (l) => l.vendas!) : null,
    vendeuCentavos,
    taxaCentesimos: vendeuCentavos <= 0 ? null : informada ? Math.round(somar(lotes, (l) => l.taxaInformada! * l.brutoCentavos) / vendeuCentavos) : Math.round((cobrouCentavos * 10_000) / vendeuCentavos),
    cobrouCentavos,
    podiaCentavos: taxaEmCentavos(vendeuCentavos, regra.tetoCentesimos),
    naTaxaCentavos,
    outras: [...outras].map(([rotulo, centavos]) => ({ rotulo, centavos })),
    aMaisCentavos,
    demora,
    passouDoPrazo: atrasou,
    situacao: aMaisCentavos > 0 ? 'taxa' : atrasou ? 'prazo' : 'certo',
    lotes: lotes.map((l) => l.id).sort(),
    ultimoRepasse: maior(lotes.map((l) => l.caiu ?? l.previsto)),
  };
}

/** Os vales de um mês, por loja e operadora: primeiro o que cobrou mais, depois o que demorou mais. */
export function valesDoMes(lotes: readonly LoteDoVale[], mes: string, regra: RegraDoVale, hoje: string): ValeDoMes[] {
  const grupos = new Map<string, LoteDoVale[]>();
  for (const l of lotes) {
    if (mesDoLote(l) !== mes) continue;
    const k = `${l.unidadeId}|${nomeIgual(l.quemCobra)}`;
    grupos.set(k, [...(grupos.get(k) ?? []), l]);
  }
  return [...grupos.values()]
    .map((g) => daOperadora([...g].sort((a, b) => (a.id < b.id ? -1 : 1)), regra, hoje))
    .sort((a, b) => b.aMaisCentavos - a.aMaisCentavos || (b.demora?.dias ?? 0) - (a.demora?.dias ?? 0) || a.operadora.localeCompare(b.operadora, 'pt-BR') || (a.unidadeId < b.unidadeId ? -1 : 1));
}

/** O mês acabou de cair: já passou o dia do último repasse de todas as operadoras dele. */
export const mesJaCaiu = (vales: readonly Pick<ValeDoMes, 'ultimoRepasse'>[], hoje: string): boolean =>
  vales.length > 0 && vales.every((v) => !!v.ultimoRepasse && v.ultimoRepasse <= hoje);

/** Vale a mensagem? O atraso não tem valor: o mínimo em reais é só do que cobrou a mais. */
export type NaoPede = 'certo' | 'pouco';
export const pedeAMensagem = (v: Pick<ValeDoMes, 'situacao' | 'aMaisCentavos' | 'passouDoPrazo'>, desdeCentavos: number): NaoPede | null =>
  v.situacao === 'certo' ? 'certo' : v.situacao === 'taxa' && v.aMaisCentavos < desdeCentavos && !v.passouDoPrazo ? 'pouco' : null;

/** O dia até quando esperar a resposta: 5 dias úteis depois de mandar. */
export const DIAS_PARA_RESPONDER = 5;
export const responderAte = (mandadaEm: string, feriadosDaLoja: readonly string[] = []): string => somarDiasUteis(mandadaEm, DIAS_PARA_RESPONDER, feriadosDaLoja);
