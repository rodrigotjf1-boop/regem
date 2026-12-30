import { somarDias } from '../../common/data';
import { diaDaSemanaDe } from '../../common/horario-da-data';
import { diasEntre } from '../../common/regras-escala';
import { combinadaEm, taxaEmCentavos, type FormaCombinada, type TaxaCombinada, type Trecho } from '../conciliacao/conciliacao.regras';
import type { GrupoDaForma } from '../delivery/acerto-entregador';
import { fimDoMes, passarAoBanco } from '../perfil-cliente/calendario-regra';
import { MINIMO_DE_SEMANAS, SEMANAS_DA_MEDIA } from './caixa.regras';

// O QUE ENTRA (CX-3) — o que cai na hora (dinheiro e Pix) e o que cai depois, no dia de banco (cartão, vale e aplicativo). A venda que já foi
// feita entra pelo valor dela; a que ainda não foi, pela média do dia da semana, com o peso dos dias em que a loja vende menos. Funções puras,
// em centavos inteiros.

/** Uma forma de receber, numa loja. */
export type FormaQueEntra = {
  lojaId: string;
  nome: string;
  /** Venda no cartão. */
  cartao: boolean;
  /** O débito já cai no dia seguinte: a maquininha não tem o que antecipar. */
  debito?: boolean;
  /** Dias entre a venda e o dinheiro na conta. Zero: cai na hora, em qualquer dia. */
  prazo: number;
  /** O vale: a operadora junta as vendas de cada quinzena, e o prazo conta do fim dela. */
  quinzena?: boolean;
  /** A média de cada dia da semana (domingo primeiro), já sem a taxa. */
  porDia: readonly number[];
  /** O que já foi vendido em cada dia, já sem a taxa. */
  vendas: ReadonlyMap<string, number>;
};
/** O que um aplicativo deposita: o dia e o valor são os dele, e não os da venda. */
export type RepasseQueEntra = {
  lojaId: string;
  nome: string;
  /** Quanto costuma cair em cada dia da semana, pelo extrato. */
  porDia: readonly number[];
  /** O que o aplicativo já disse que vai cair, por dia. */
  sabidos: ReadonlyMap<string, number>;
};

/** Um pedaço do que cai num dia. `venda`: o dia em que foi (ou vai ser) vendido. */
export type ParteQueEntra = { lojaId: string; nome: string; cartao: boolean; debito?: boolean; naHora: boolean; venda: string; centavos: number };
/** Por dia em que o dinheiro cai na conta. */
export type OQueEntra = ReadonlyMap<string, readonly ParteQueEntra[]>;
/** Quanto a loja costuma vender naquele dia, perto do normal: 1 é o dia comum, 0 é a loja fechada. */
export type PesoDoDia = (lojaId: string, dia: string) => number;

/** O repasse já anunciado toma o lugar do costume da mesma semana, mesmo que o feriado o tenha mudado de dia. */
const PERTO_EM_DIAS = 3;
export const fimDaQuinzena = (dia: string): string => (dia.slice(8) <= '15' ? `${dia.slice(0, 7)}-15` : fimDoMes(dia));

/** `desde`: o dia do saldo. O aplicativo que costuma depositar entre ele e hoje já depositou, e o extrato ainda não mostrou. */
export function oQueEntra(o: { hoje: string; ate: string; formas: readonly FormaQueEntra[]; repasses?: readonly RepasseQueEntra[]; peso?: PesoDoDia; desde?: string }): OQueEntra {
  const porDia = new Map<string, ParteQueEntra[]>();
  const poe = (cai: string, p: ParteQueEntra): void => {
    if (p.centavos <= 0) return;
    const L = porDia.get(cai);
    if (L) L.push(p);
    else porDia.set(cai, [p]);
  };
  const futuros: string[] = [];
  for (let d = o.hoje; d <= o.ate; d = somarDias(d, 1)) futuros.push(d);
  const peso: PesoDoDia = o.peso ?? (() => 1);

  for (const f of o.formas) {
    const naHora = !f.prazo && !f.quinzena;
    const vende = (venda: string, centavos: number): void =>
      poe(naHora ? venda : passarAoBanco(somarDias(f.quinzena ? fimDaQuinzena(venda) : venda, f.prazo)), { lojaId: f.lojaId, nome: f.nome, cartao: f.cartao, debito: f.debito, naHora, venda, centavos });
    for (const [dia, centavos] of f.vendas) if (dia < o.hoje) vende(dia, centavos);
    for (const d of futuros) vende(d, Math.round(f.porDia[diaDaSemanaDe(d)] * peso(f.lojaId, d)));
  }
  for (const r of o.repasses ?? []) {
    const cai = (dia: string, centavos: number): void => poe(passarAoBanco(dia), { lojaId: r.lojaId, nome: r.nome, cartao: false, naHora: false, venda: dia, centavos });
    const sabidos = [...r.sabidos.keys()];
    for (const [dia, centavos] of r.sabidos) if (dia <= o.ate) cai(dia, centavos);
    for (let d = o.desde && o.desde < o.hoje ? somarDias(o.desde, 1) : o.hoje; d <= o.ate; d = somarDias(d, 1))
      if (!sabidos.some((s) => Math.abs(diasEntre(d, s)) <= PERTO_EM_DIAS)) cai(d, Math.round(r.porDia[diaDaSemanaDe(d)]));
  }
  return porDia;
}

/**
 * A média de cada dia da semana entre dois dias, contada pelos dias em que se sabe o que houve: o dia fechado por feriado ou por aviso, e o
 * que o extrato não cobre, não puxam a média para baixo.
 */
export function mediaPorDiaDaSemana(valores: ReadonlyMap<string, number>, o: { de: string; ate: string; fora?: (dia: string) => boolean }): number[] {
  const soma = Array<number>(7).fill(0);
  const dias = Array<number>(7).fill(0);
  for (let d = o.de; d <= o.ate; d = somarDias(d, 1)) {
    const centavos = valores.get(d) ?? 0;
    if (!centavos && o.fora?.(d)) continue;
    soma[diaDaSemanaDe(d)] += centavos;
    dias[diaDaSemanaDe(d)]++;
  }
  return soma.map((s, i) => (dias[i] ? s / dias[i] : 0));
}

const somarPorDia = (L: readonly { dia: string; centavos: number }[]): Map<string, number> => {
  const porDia = new Map<string, number>();
  for (const x of L) porDia.set(x.dia, (porDia.get(x.dia) ?? 0) + x.centavos);
  return porDia;
};
const osDias = (L: readonly { dia: string }[]): string[] => L.map((x) => x.dia).sort();
/** O começo das últimas 8 semanas. */
const comecoDaMedia = (hoje: string): string => somarDias(hoje, -7 * SEMANAS_DA_MEDIA);
type LojaDoCaixa = { id: string; nome: string };

// ─── A venda, por forma ──────────────────────────────────────────────────────────────────

/** A venda de um dia numa forma, como os relatórios a contam. O Pix do cardápio vem à parte: quem cobra dele não é a maquininha. */
export type VendaDaForma = { lojaId: string | null; dia: string; forma: GrupoDaForma | 'pix_cardapio'; centavos: number };
/** "outro" não entra: o que foi pago no aplicativo cai pelo repasse dele, e o Pix na conta do dono não é da loja. */
type FormaQueCai = Exclude<VendaDaForma['forma'], 'outro'>;
type ComoCai = { nome: string; combinadas: readonly FormaCombinada[]; cartao?: true; debito?: true; vale?: true };
const COMO_CAI: Record<FormaQueCai, ComoCai> = {
  dinheiro: { nome: 'Dinheiro', combinadas: [] },
  pix: { nome: 'Pix', combinadas: ['pix_maquininha'] },
  pix_cardapio: { nome: 'Pix do cardápio', combinadas: ['pix_cardapio'] },
  credito: { nome: 'Cartão de crédito', combinadas: ['credito'], cartao: true },
  debito: { nome: 'Cartão de débito', combinadas: ['debito'], cartao: true, debito: true },
  // Ninguém disse qual: vale o combinado do crédito, que demora mais.
  cartao: { nome: 'Cartão', combinadas: ['credito', 'debito'], cartao: true },
  vr: { nome: 'Vale-refeição', combinadas: ['vr'], vale: true },
  va: { nome: 'Vale-alimentação', combinadas: ['va'], vale: true },
};
/** Sem o combinado, o cartão conta cheio, no dia de banco seguinte. */
const PRAZO_SEM_COMBINADO = 1;
/** A loja que não vende há mais dias que isto está parada: não se prevê venda nela. O dia que ela avisou que fecha não conta. */
const PAROU_EM_DIAS = 14;

export type DasFormas = {
  formas: FormaQueEntra[];
  /** Nenhuma loja vende há 4 semanas: não há média que sirva, e a conta não começa. */
  semHistorico: boolean;
  /** As que vendem há menos de 4 semanas. */
  novas: LojaDoCaixa[];
  paradas: (LojaDoCaixa & { desde: string })[];
  /** Cartão contado cheio, por falta do combinado. */
  semTaxa: string[];
  /** Vale fora da conta: sem o combinado não se sabe o dia em que ele cai. */
  semPrazo: string[];
  /** Vendido sem loja, numa empresa com mais de uma. */
  semLojaCentavos: number;
};
export function formasDaVenda(o: {
  hoje: string; lojas: readonly LojaDoCaixa[]; vendas: readonly VendaDaForma[]; taxas: readonly TaxaCombinada[]; fechada: (lojaId: string, dia: string) => boolean;
}): DasFormas {
  const { hoje, lojas, taxas } = o;
  const unica = lojas.length === 1 ? lojas[0].id : null;
  const r: DasFormas = { formas: [], semHistorico: true, novas: [], paradas: [], semTaxa: [], semPrazo: [], semLojaCentavos: 0 };
  const semTaxa = new Set<string>();
  const semPrazo = new Set<string>();
  const contam = o.vendas.filter((v) => v.dia < hoje && v.centavos > 0 && v.forma !== 'outro');
  if (!unica) r.semLojaCentavos = contam.reduce((s, v) => s + (v.lojaId === null && v.dia >= comecoDaMedia(hoje) ? v.centavos : 0), 0);
  for (const { id, nome } of lojas) {
    const dela = contam.filter((v) => (v.lojaId ?? unica) === id);
    if (!dela.length) continue;
    const dias = osDias(dela);
    const ultimo = dias[dias.length - 1];
    let semVender = 0;
    for (let d = somarDias(ultimo, 1); d < hoje; d = somarDias(d, 1)) if (!o.fechada(id, d)) semVender++;
    const parada = semVender > PAROU_EM_DIAS;
    const de = dias[0] > comecoDaMedia(hoje) ? dias[0] : comecoDaMedia(hoje);
    if (parada) r.paradas.push({ id, nome, desde: ultimo });
    else if (diasEntre(de, hoje) < 7 * MINIMO_DE_SEMANAS) r.novas.push({ id, nome });
    else r.semHistorico = false;
    const abriu = new Set(dias);
    const fora = (dia: string): boolean => !abriu.has(dia) && o.fechada(id, dia);
    for (const [forma, como] of Object.entries(COMO_CAI)) {
      const bruto = somarPorDia(dela.filter((v) => v.forma === forma));
      if (!bruto.size) continue;
      const qual = como.combinadas.find((f) => combinadaEm(taxas, id, f, hoje));
      const combinada = qual ? combinadaEm(taxas, id, qual, hoje) : null;
      if (!combinada && como.vale) {
        semPrazo.add(como.nome);
        continue;
      }
      if (!combinada && como.cartao) semTaxa.add(como.nome);
      const taxaEm = (dia: string): number => (qual ? (combinadaEm(taxas, id, qual, dia) ?? combinada)!.centesimos : 0);
      r.formas.push({
        lojaId: id, nome: como.nome, cartao: !!como.cartao, ...(como.debito ? { debito: true } : {}), ...(como.vale ? { quinzena: true } : {}),
        prazo: combinada?.prazoDias ?? (como.cartao ? PRAZO_SEM_COMBINADO : 0),
        porDia: parada ? Array<number>(7).fill(0) : mediaPorDiaDaSemana(bruto, { de, ate: somarDias(hoje, -1), fora }).map((m) => m * (1 - (combinada?.centesimos ?? 0) / 10_000)),
        vendas: new Map([...bruto].map(([dia, centavos]) => [dia, centavos - taxaEmCentavos(centavos, taxaEm(dia))])),
      });
    }
  }
  return { ...r, semTaxa: [...semTaxa], semPrazo: [...semPrazo] };
}

// ─── O que os aplicativos depositam ─────────────────────────────────────────────────────────

export type App = 'ifood' | '99' | 'anota';
export const NOME_DO_APP: Record<App, string> = { ifood: 'iFood', '99': '99Food', anota: 'Anota AI' };
export type DepositoDoApp = { lojaId: string | null; app: App; dia: string; centavos: number };
/** O aplicativo que não deposita há mais tempo que isto parou de depositar. */
const SUMIU_EM_DIAS = 14;

/**
 * O que cada aplicativo deposita, pelo que o extrato mostrou nas últimas 8 semanas, e o que ele já disse que vai cair. Sem 4 semanas de
 * extrato, só o que ele disse: a venda sem o desconto dele não é o que cai na conta, e a taxa da tabela não é a cobrada.
 */
export function repassesDoExtrato(o: {
  hoje: string; lojas: readonly LojaDoCaixa[]; creditos: readonly DepositoDoApp[]; sabidos: readonly DepositoDoApp[]; trechos: ReadonlyMap<string, readonly Trecho[]>;
}): { repasses: RepasseQueEntra[]; comCostume: { lojaId: string; app: App }[] } {
  const repasses: RepasseQueEntra[] = [];
  const comCostume: { lojaId: string; app: App }[] = [];
  const unica = o.lojas.length === 1 ? o.lojas[0].id : null;
  const [de, ate] = [comecoDaMedia(o.hoje), somarDias(o.hoje, -1)];
  for (const { id } of o.lojas) {
    const cobre = (dia: string): boolean => (o.trechos.get(id) ?? []).some((t) => t.de <= dia && dia <= t.ate);
    const cobertos: string[] = [];
    for (let d = de; d <= ate; d = somarDias(d, 1)) if (cobre(d)) cobertos.push(d);
    for (const app of Object.keys(NOME_DO_APP) as App[]) {
      const dele = (L: readonly DepositoDoApp[]): Map<string, number> => somarPorDia(L.filter((c) => c.app === app && c.centavos > 0 && (c.lojaId ?? unica) === id));
      const [sabidos, creditos] = [dele(o.sabidos), dele(o.creditos)];
      const ultimo = [...creditos.keys()].sort().pop();
      const costuma = !!ultimo && cobertos.length >= 7 * MINIMO_DE_SEMANAS && diasEntre(ultimo, cobertos[cobertos.length - 1]) <= SUMIU_EM_DIAS;
      if (costuma) comCostume.push({ lojaId: id, app });
      if (costuma || sabidos.size)
        repasses.push({ lojaId: id, nome: NOME_DO_APP[app], sabidos, porDia: costuma ? mediaPorDiaDaSemana(creditos, { de, ate, fora: (dia) => !cobre(dia) }) : Array<number>(7).fill(0) });
    }
  }
  return { repasses, comCostume };
}

// ─── Os dias em que a loja vende menos ────────────────────────────────────────────────────────

/** Um dia em que se espera vender menos, com o nome dele. `peso`: 0,8 é 20% a menos; 0 é a loja fechada. */
export type DiaFraco = { lojaId: string; dia: string; nome: string; peso: number };
type EventoComEfeito = { dia: string; nome: string; efeito?: { variacao: number | null; forca: string } };

/**
 * Os dias que a loja já mostrou que vende menos, e os que ela avisou que fecha. Só para baixo: o dia que costuma vender mais fica no comum,
 * que o caixa não conta com o que pode não vir.
 */
export function pesoDosDias(o: { hoje: string; lojas: readonly LojaDoCaixa[]; fechados: ReadonlyMap<string, ReadonlySet<string>>; calendario: ReadonlyMap<string, readonly EventoComEfeito[]> }): { peso: PesoDoDia; fracos: DiaFraco[] } {
  const fracos = new Map<string, DiaFraco>();
  const poe = (f: DiaFraco): void => {
    const chave = `${f.lojaId}:${f.dia}`;
    if (f.dia >= o.hoje && f.peso < (fracos.get(chave)?.peso ?? 1)) fracos.set(chave, f);
  };
  for (const { id } of o.lojas) {
    for (const e of o.calendario.get(id) ?? [])
      if (e.efeito?.variacao && e.efeito.variacao < 0 && e.efeito.forca !== 'sem_efeito') poe({ lojaId: id, dia: e.dia, nome: e.nome, peso: Math.max(0, 1 + e.efeito.variacao) });
    for (const dia of o.fechados.get(id) ?? []) poe({ lojaId: id, dia, nome: 'Loja fechada', peso: 0 });
  }
  return { peso: (lojaId, dia) => fracos.get(`${lojaId}:${dia}`)?.peso ?? 1, fracos: [...fracos.values()].sort((a, b) => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : 0)) };
}
