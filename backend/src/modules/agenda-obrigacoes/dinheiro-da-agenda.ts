import { diaDaSemanaDe } from '../../common/horario-da-data';
import { somarDias } from '../../common/data';
import { periodosCobrem, temBuracoComVenda, type PeriodoDoExtrato } from '../mister/mister-caixa-banco';
import { dataDaObrigacao, mesDoDia, mesSeguinte } from './datas-das-obrigacoes';

// O DINHEIRO DA AGENDA — funções puras, em centavos inteiros: o valor esperado do que ainda não tem guia, quanto guardar para o 13º (AO-10)
// e o caixa dia a dia (AO-11). Quando falta o dado, devolvem nulo: quem lê diz o que falta, nunca estima calado.

// ─── O valor que se espera ────────────────────────────────────────────────────────────────

export type DoMes = { mes: string; centavos: number };
/** O valor daquele mês ou, sem ele, o último de antes (e aí é uma estimativa). */
export function emVigor(informados: readonly DoMes[], mes: string): (DoMes & { estimado: boolean }) | null {
  const [ultimo] = informados.filter((x) => x.mes <= mes).sort((a, b) => (a.mes < b.mes ? 1 : -1));
  return ultimo ? { ...ultimo, estimado: ultimo.mes !== mes } : null;
}

export const metade = (centavos: number): number => Math.round(centavos / 2);
/** Lei 8.036/1990, art. 15: 8% da folha bruta. */
export const fgtsDe = (centavos: number): number => Math.round((centavos * 8) / 100);
/** Em novembro e em dezembro, a guia leva também o FGTS da parcela do 13º. */
export const fgtsDoMes = (folhaBruta: number, mes: string): number => fgtsDe(folhaBruta + (/-1[12]$/.test(mes) ? metade(folhaBruta) : 0));

/** Com menos dias que isto, o começo do mês não diz como ele fecha. */
const DIAS_PARA_PROJETAR = 7;
/** A venda do mês: a do mês fechado, inteira; a do mês em curso, projetada pelos dias que já fecharam. Nulo: sem venda, ou cedo demais. */
export function vendaDoMes(porDia: ReadonlyMap<string, number>, mes: string, hoje: string): { centavos: number; projetada: boolean } | null {
  const emCurso = mes === mesDoDia(hoje);
  if (mes > mesDoDia(hoje)) return null;
  let soma = 0;
  for (const [dia, centavos] of porDia) if (mesDoDia(dia) === mes && dia < hoje) soma += centavos;
  if (soma <= 0) return null;
  if (!emCurso) return { centavos: soma, projetada: false };
  const fechados = Number(hoje.slice(8)) - 1;
  const dias = Number(somarDias(`${mesSeguinte(mes)}-01`, -1).slice(8));
  return fechados < DIAS_PARA_PROJETAR ? null : { centavos: Math.round((soma * dias) / fechados), projetada: true };
}
/** O DAS acompanha a venda: o mesmo peso que teve no último mês com guia. Nulo: sem a venda daquele mês, não há peso. */
export const dasPelaVenda = (venda: number, ultimoDas: number, vendaDoUltimo: number): number | null =>
  vendaDoUltimo > 0 ? Math.round((venda / vendaDoUltimo) * ultimoDas) : null;

// ─── Quanto guardar para o 13º (AO-10) ──────────────────────────────────────────────────────────

export type GuardarParaODecimo = {
  ano: number;
  /** As duas parcelas: a folha bruta de um mês. */
  folhaCentavos: number;
  fgtsCentavos: number;
  totalCentavos: number;
  porMesCentavos: number;
  /** De que mês a que mês separar (AAAA-MM). */
  de: string;
  ate: string;
  /** Em setembro, a conta é refeita com a folha de agosto. */
  refeita: boolean;
};

/** Em dezembro, com a 2ª parcela na porta, a conta já é a do ano que vem. */
export const anoDoDecimo = (hoje: string): number => Number(hoje.slice(0, 4)) + (hoje.slice(5, 7) === '12' ? 1 : 0);

/**
 * Divide o 13º do ano (com o FGTS dele) pelos meses até novembro, quando vence a 1ª parcela. A agenda que começou no meio do ano divide só
 * pelos meses que restam. Arredonda para cima: no fim, o dinheiro está lá.
 */
export function guardarParaODecimo(o: { ano: number; comecouEm: string; hoje: string; folhaNoComeco: number; folhaDeAgosto: number | null }): GuardarParaODecimo {
  const conta = (folha: number): Pick<GuardarParaODecimo, 'folhaCentavos' | 'fgtsCentavos' | 'totalCentavos'> =>
    ({ folhaCentavos: folha, fgtsCentavos: fgtsDe(folha), totalCentavos: folha + fgtsDe(folha) });
  const ate = `${o.ano}-11`;
  const janeiro = `${o.ano}-01`;
  const comeco = mesDoDia(o.comecouEm);
  const de = comeco <= janeiro ? janeiro : comeco > ate ? ate : comeco;
  const meses = (ultimo: string): number => Number(ultimo.slice(5)) - Number(de.slice(5)) + 1;
  const antes = conta(o.folhaNoComeco);
  const porMes = Math.ceil(antes.totalCentavos / meses(ate));
  const setembro = `${o.ano}-09`;
  if (o.folhaDeAgosto === null || mesDoDia(o.hoje) < setembro || de >= setembro)
    return { ano: o.ano, ...antes, porMesCentavos: porMes, de, ate, refeita: false };
  const agora = conta(o.folhaDeAgosto);
  const guardado = porMes * meses(`${o.ano}-08`);
  return { ano: o.ano, ...agora, porMesCentavos: Math.max(0, Math.ceil((agora.totalCentavos - guardado) / 3)), de: setembro, ate, refeita: true };
}

// ─── O caixa dia a dia (AO-11) ──────────────────────────────────────────────────────────────

/** Até o DAS do mês seguinte: o dia 20, ou o dia útil para onde ele passa. */
export const fimDoCaixa = (hoje: string): string => (dataDaObrigacao('das', mesDoDia(hoje)) as { vence: string }).vence;

const SEMANAS_DA_MEDIA = 8;
const MINIMO_DE_SEMANAS = 4;
/**
 * Quanto costuma entrar na conta em cada dia da semana (domingo primeiro), nas últimas 8 semanas que o extrato cobre até `ate`, ou nas que
 * ele cobrir. Menos de 4 semanas inteiras, ou com um buraco em que a loja vendeu: nulo, falta extrato.
 */
export function entradasPorDiaDaSemana(o: {
  ate: string; periodos: readonly PeriodoDoExtrato[]; dias: readonly { dia: string; entrouCentavos: number }[]; vendas: ReadonlySet<string>;
}): { porDia: number[]; semanas: number } | null {
  const comLancamento = new Set(o.dias.map((d) => d.dia));
  for (let semanas = SEMANAS_DA_MEDIA; semanas >= MINIMO_DE_SEMANAS; semanas--) {
    const de = somarDias(o.ate, 1 - semanas * 7);
    if (!periodosCobrem(o.periodos, de, o.ate) || temBuracoComVenda(comLancamento, o.vendas, de, o.ate)) continue;
    const soma = Array<number>(7).fill(0);
    for (const d of o.dias) if (d.dia >= de && d.dia <= o.ate) soma[diaDaSemanaDe(d.dia)] += d.entrouCentavos;
    return { porDia: soma.map((s) => s / semanas), semanas };
  }
  return null;
}

export type SaidaDoCaixa = {
  dia: string;
  nome: string;
  centavos: number;
  estimado: boolean;
  /** As obrigações da agenda que saem aqui. Vazia na conta a pagar comum e no que já foi pago. */
  ids: string[];
  folha: boolean;
  /** Já foi pago, depois do dia do extrato: o saldo do banco ainda não sabe. */
  paga: boolean;
};
export type DiaDoCaixa<S extends SaidaDoCaixa = SaidaDoCaixa> = { dia: string; entraCentavos: number; saiCentavos: number; saldoCentavos: number; saem: S[] };
export type CaixaDiaADia<S extends SaidaDoCaixa = SaidaDoCaixa> = {
  /** Hoje, cada dia em que sai dinheiro, e o último dia da conta; ou todos, quando se pede. */
  dias: DiaDoCaixa<S>[];
  menor: { dia: string; centavos: number };
  /** O primeiro dia em que o saldo não dá. */
  falta: { dia: string; centavos: number; folha: boolean } | null;
  /** As obrigações dos dias em que o saldo não dá. */
  naoCobre: string[];
};

/** Quanto entra numa conta: a média de cada dia da semana (domingo primeiro) ou, quando se sabe mais, o que se espera naquele dia. */
export type EntradasDaConta = readonly number[] | ((dia: string) => number);
export type SaldoComEntradas = { saldoCentavos: number; saldoEm: string; entradas: EntradasDaConta };

/**
 * O saldo do extrato, mais o que costuma entrar, menos o que sai, dia a dia. O dinheiro de um dia só conta no dia seguinte: o salário sai de
 * manhã. O que venceu e não foi pago sai hoje, e o que foi pago depois do extrato também (o saldo do banco ainda não sabia).
 *
 * É a mesma conta do caixa de 90 dias (`modules/caixa-90-dias`), que olha mais longe e conhece o dia em que cada venda cai na conta: por isso
 * ele pede todos os dias, e conta no próprio dia o que entra nele.
 */
export function caixaDiaADia<S extends SaidaDoCaixa>(o: {
  hoje: string; ate: string; contas: readonly SaldoComEntradas[]; saidas: readonly S[];
  /** O que entra num dia já paga o que sai nele. */
  entraNoDia?: boolean;
  todosOsDias?: boolean;
}): CaixaDiaADia<S> {
  const deUma = (e: EntradasDaConta, dia: string): number => (typeof e === 'function' ? e(dia) : e[diaDaSemanaDe(dia)]);
  const entrada = (dia: string): number => Math.round(o.contas.reduce((s, c) => s + (dia > c.saldoEm ? deUma(c.entradas, dia) : 0), 0));
  let saldo = o.contas.reduce((s, c) => s + c.saldoCentavos, 0);
  let entra = 0;
  for (let d = o.contas.map((c) => c.saldoEm).sort()[0]; d < o.hoje; d = somarDias(d, 1)) entra += entrada(d);
  const dias: DiaDoCaixa<S>[] = [];
  for (let d = o.hoje; d <= o.ate; d = somarDias(d, 1)) {
    if (o.entraNoDia) entra += entrada(d);
    const saem = o.saidas.filter((s) => s.dia === d || (d === o.hoje && s.dia < d));
    if (o.todosOsDias || saem.length || d === o.hoje || d === o.ate) {
      const sai = saem.reduce((s, x) => s + x.centavos, 0);
      saldo += entra - sai;
      dias.push({ dia: d, entraCentavos: entra, saiCentavos: sai, saldoCentavos: saldo, saem });
      entra = 0;
    }
    if (!o.entraNoDia) entra += entrada(d);
  }
  const menor = dias.reduce((m, d) => (d.saldoCentavos < m.saldoCentavos ? d : m));
  const negativos = dias.filter((d) => d.saldoCentavos < 0);
  const [primeiro] = negativos;
  return {
    dias,
    menor: { dia: menor.dia, centavos: menor.saldoCentavos },
    falta: primeiro ? { dia: primeiro.dia, centavos: -primeiro.saldoCentavos, folha: primeiro.saem.some((s) => s.folha) } : null,
    naoCobre: [...new Set(negativos.flatMap((d) => d.saem.flatMap((s) => s.ids)))],
  };
}
