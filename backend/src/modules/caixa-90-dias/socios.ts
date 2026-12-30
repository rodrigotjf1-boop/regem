import { somarDias } from '../../common/data';
import { mesSeguinte } from '../agenda-obrigacoes/datas-das-obrigacoes';
import { anoDoDecimo } from '../agenda-obrigacoes/dinheiro-da-agenda';

// AS RETIRADAS DOS SÓCIOS (CX-9) e a reserva de dezembro — funções puras, em centavos inteiros. O Regem pergunta o que é cada saída e soma por
// pessoa e por mês; quanto dá para tirar é com o contador.

// ─── As retiradas ──────────────────────────────────────────────────────────────────────

export const O_QUE_E_A_RETIRADA = ['pro_labore', 'lucro', 'adiantamento', 'conta_da_empresa'] as const;
export type OQueEARetirada = (typeof O_QUE_E_A_RETIRADA)[number];
export const NOME_DA_RETIRADA: Record<OQueEARetirada, string> = {
  pro_labore: 'Salário de sócio', lucro: 'Lucro', adiantamento: 'Adiantamento', conta_da_empresa: 'Conta da empresa paga por ele',
};
export const EXPLICA_A_RETIRADA: Record<OQueEARetirada, string> = {
  pro_labore: 'Paga INSS e imposto, como todo salário', lucro: 'Sai do que a empresa ganhou', adiantamento: 'Volta, ou é descontado depois', conta_da_empresa: 'Falta juntar a nota',
};
/** Uma saída do extrato para um sócio. Sem o que é, ainda falta perguntar. */
export type Retirada = { id: string; dia: string; centavos: number; quemId: string | null; quem: string | null; oQueE: OQueEARetirada | null };

/** O lucro acima disto no mês, para a mesma pessoa, paga imposto na hora (Lei 15.270/2025). É pergunta ao contador, e não conta do Regem. */
export const LUCRO_SEM_IMPOSTO_NO_MES = 5_000_000;
export type DoSocioNoMes = { quemId: string | null; quem: string; totalCentavos: number; lucroCentavos: number; passou: boolean };
/** Quanto cada um tirou no mês (AAAA-MM), do maior para o menor. A que não tem de quem é não entra: ela ainda é uma pergunta. */
export function retiradasDoMes(retiradas: readonly Retirada[], mes: string): DoSocioNoMes[] {
  const porPessoa = new Map<string, DoSocioNoMes>();
  for (const r of retiradas) {
    if (r.dia.slice(0, 7) !== mes || !r.quem) continue;
    const chave = r.quemId ?? r.quem;
    const p = porPessoa.get(chave) ?? { quemId: r.quemId, quem: r.quem, totalCentavos: 0, lucroCentavos: 0, passou: false };
    p.totalCentavos += r.centavos;
    if (r.oQueE === 'lucro') p.lucroCentavos += r.centavos;
    p.passou = p.lucroCentavos > LUCRO_SEM_IMPOSTO_NO_MES;
    porPessoa.set(chave, p);
  }
  return [...porPessoa.values()].sort((a, b) => b.totalCentavos - a.totalCentavos || (a.quem < b.quem ? -1 : 1));
}

// ─── A reserva de dezembro ───────────────────────────────────────────────────────────────

/** Com menos meses que isto além do mês comparado, não há "mês comum" com que comparar. */
const MINIMO_DE_MESES = 6;
/** De dez em dez reais, para cima. */
const DEZ_REAIS = 1000;

export type LinhaDaReserva = { oQue: 'decimo' | 'estoque' | 'janeiro'; centavos: number | null };
export type Reserva = {
  /** O ano dos números, e o ano do dezembro que vem. */
  deQueAno: number;
  paraOAno: number;
  linhas: LinhaDaReserva[];
  /** Nulo: nenhuma das partes se sabe. */
  totalCentavos: number | null;
  porMesCentavos: number | null;
  /** De que mês a que mês guardar (AAAA-MM). */
  de: string;
  ate: string;
};
const media = (L: readonly number[]): number => L.reduce((s, x) => s + x, 0) / L.length;

/**
 * O 13º, o estoque maior de dezembro e o que janeiro deixa a menos, com os números do ano que passou, divididos pelos meses que faltam até
 * novembro. A parte que o Regem não tem como saber fica nula, e nunca entra como zero.
 */
export function reservaDeDezembro(o: { hoje: string; decimoCentavos: number | null; vendas: ReadonlyMap<string, number>; compras: ReadonlyMap<string, number> }): Reserva {
  const paraOAno = anoDoDecimo(o.hoje);
  const deQueAno = paraOAno - 1;
  const [janeiro, dezembro] = [`${deQueAno}-01`, `${deQueAno}-12`];
  const fechou = dezembro < o.hoje.slice(0, 7);
  /** Quanto o mês passou da média dos outros. Nulo: falta o mês, ou faltam os outros. */
  const alemDosOutros = (L: ReadonlyMap<string, number>, mes: string): number | null => {
    const outros = [...L].filter(([m, centavos]) => m.startsWith(`${deQueAno}-`) && m !== janeiro && m !== dezembro && centavos > 0).map(([, centavos]) => centavos);
    const dele = L.get(mes) ?? 0;
    return dele > 0 && outros.length >= MINIMO_DE_MESES ? dele - media(outros) : null;
  };
  const estoque = fechou ? alemDosOutros(o.compras, dezembro) : null;
  const vendaDeJaneiro = alemDosOutros(o.vendas, janeiro);
  const compraDeJaneiro = alemDosOutros(o.compras, janeiro);
  // Janeiro vende menos e compra menos: o que falta no caixa é a diferença entre os dois.
  const janeiroMenos = vendaDeJaneiro === null || compraDeJaneiro === null ? null : compraDeJaneiro - vendaDeJaneiro;
  const linhas: LinhaDaReserva[] = [
    { oQue: 'decimo', centavos: o.decimoCentavos },
    { oQue: 'estoque', centavos: estoque === null ? null : Math.max(0, Math.round(estoque)) },
    { oQue: 'janeiro', centavos: janeiroMenos === null ? null : Math.max(0, Math.round(janeiroMenos)) },
  ];
  const sabidas = linhas.flatMap((l) => (l.centavos === null ? [] : [l.centavos]));
  const totalCentavos = sabidas.length ? sabidas.reduce((s, x) => s + x, 0) : null;

  // O primeiro mês que começa daqui a um mês ou mais: o que começa depois de amanhã já tem as contas dele.
  const ate = `${paraOAno}-11`;
  let de = mesSeguinte(o.hoje.slice(0, 7));
  if (`${de}-01` < somarDias(o.hoje, 30)) de = mesSeguinte(de);
  if (de < `${paraOAno}-01`) de = `${paraOAno}-01`;
  if (de > ate) de = ate;
  const meses = Number(ate.slice(5)) - Number(de.slice(5)) + 1;
  return { deQueAno, paraOAno, linhas, totalCentavos, porMesCentavos: totalCentavos === null ? null : Math.ceil(totalCentavos / meses / DEZ_REAIS) * DEZ_REAIS, de, ate };
}
