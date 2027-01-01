import { diaDaSemana, somarDias } from '../perfil-cliente/calendario-regra';
import { familiaDaUnidade } from '../quanto-preparar/dias-parecidos';

// O QUE VAI PARA O LIXO, E O QUE SE REPETE — só conta, sem banco (protótipo `mockups/regem-quanto-preparar.html`, aba "O lixo").
//
//  • A ANÁLISE É DO ITEM, DO DIA E DO MOTIVO. Nenhuma linha daqui sabe quem anotou: a leitura nem traz (QP-10);
//  • SEM REGISTRO NÃO É SEM LIXO: o dia em que ninguém anotou nada se conta à parte, e nunca vale zero;
//  • REPETE: o mesmo item, na mesma loja, pelo mesmo motivo, em 3 dias diferentes dos últimos 30. Três anotações na mesma noite são uma vez só.

export const JANELA_DE_REPETIR = 30;
export const VEZES_PARA_REPETIR = 3;
/** Em quantas datas a mudança fica em teste, e quantas o "antes e depois" compara. */
export const DATAS_DO_TESTE = 3;
export const DATAS_DO_ANTES_E_DEPOIS = 4;
/** "Já sei o motivo": por quantos dias o Regem para de falar do item. */
export const DIAS_DE_SILENCIO = 30;

/** O que foi anotado, sem dizer por quem. */
export type Anotacao = {
  dia: string;
  loja: string | null;
  /** Nulo: anotado sem escolher o item, só com o texto da pessoa. */
  item: string | null;
  nome: string;
  unidade: string;
  /** Na unidade do item; nulo quando foi anotado em outra que não se converte. */
  quanto: number | null;
  motivo: string;
  /** A quantidade vezes o custo, ainda com a fração do centavo. Nulo: sem quantidade ou sem custo. */
  centavos: number | null;
};

// ─── O período ───────────────────────────────────────────────────────────────

export type Trecho = { de: string; ate: string };
export type PeriodoDoMes = Trecho & { antes: Trecho; /** No dia 1º ainda não há mês: vale o que fechou. */ fechado: boolean };

const ultimoDia = (mes: string): string => somarDias(`${mesMais(mes, 1)}-01`, -1);
function mesMais(mes: string, n: number): string {
  const total = Number(mes.slice(0, 4)) * 12 + Number(mes.slice(5, 7)) - 1 + n;
  return `${String(Math.floor(total / 12)).padStart(4, '0')}-${String((total % 12) + 1).padStart(2, '0')}`;
}
/** O mês até ontem, contra os mesmos dias do mês passado. No dia 1º, o mês que fechou contra o anterior a ele. */
export function periodoDoMes(hoje: string): PeriodoDoMes {
  const fechado = hoje.endsWith('-01');
  const mes = fechado ? mesMais(hoje.slice(0, 7), -1) : hoje.slice(0, 7);
  const anterior = mesMais(mes, -1);
  const mesmoDia = `${anterior}-${somarDias(hoje, -1).slice(8, 10)}`;
  const fim = ultimoDia(anterior);
  return {
    de: `${mes}-01`, ate: fechado ? ultimoDia(mes) : somarDias(hoje, -1), fechado,
    antes: { de: `${anterior}-01`, ate: fechado || mesmoDia > fim ? fim : mesmoDia },
  };
}

/** Os dias em que a loja abriu e ninguém anotou nada, nem "não sobrou nada". Sem saber em que dias ela abriu, contam todos. */
export function diasSemRegistro(t: Trecho, comRegistro: ReadonlySet<string>, abertos: ReadonlySet<string> | null): number {
  let n = 0;
  for (let d = t.de; d <= t.ate; d = somarDias(d, 1)) if (!comRegistro.has(d) && (!abertos || abertos.has(d))) n++;
  return n;
}

// ─── Os totais ───────────────────────────────────────────────────────────────

const soma = <T>(l: readonly T[], de: (x: T) => number): number => l.reduce((s, x) => s + de(x), 0);
/** Seis casas: tira o ruído do binário, também perto do zero. */
const limpa = (x: number): number => Math.round(x * 1e6) / 1e6;
/** O total se arredonda uma vez, no fim: linha por linha, a soma se afastaria da de Estoque › Desperdício. */
const emCentavos = (l: readonly Anotacao[]): number => Math.round(soma(l, (a) => a.centavos ?? 0));
export const compara = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const agrupar = <T>(l: readonly T[], chave: (x: T) => string): Map<string, T[]> => {
  const m = new Map<string, T[]>();
  for (const x of l) m.set(chave(x), [...(m.get(chave(x)) ?? []), x]);
  return m;
};

export type PorMotivo = { motivo: string; vezes: number; centavos: number };
export type TotalDoLixo = { vezes: number; centavos: number; semValor: number; motivos: PorMotivo[] };
/** `emValor`: a ordem dos motivos para quem vê os valores; sem eles, a de quantas vezes. */
export function totalDoLixo(anotadas: readonly Anotacao[], emValor: boolean): TotalDoLixo {
  const motivos = [...agrupar(anotadas, (a) => a.motivo)].map(([motivo, l]) => ({ motivo, vezes: l.length, centavos: emCentavos(l) }));
  return {
    vezes: anotadas.length, centavos: emCentavos(anotadas), semValor: anotadas.filter((a) => a.centavos === null).length,
    motivos: motivos.sort((a, b) => (emValor ? b.centavos - a.centavos : 0) || b.vezes - a.vezes || compara(a.motivo, b.motivo)),
  };
}

// ─── O que se repete ─────────────────────────────────────────────────────────

export type Repete = {
  motivo: string;
  /** Os dias diferentes, do mais antigo ao mais novo, com o que foi em cada um. */
  dias: { dia: string; quanto: number | null }[];
  /** O dia da semana (0 = domingo) quando foi em todas as últimas semanas seguidas; senão, nulo. */
  toda: number | null;
};

/** Pelo mesmo motivo, em 3 dias diferentes dos últimos 30. Com dois motivos que se repetem, o que mais se repetiu. */
export function oQueSeRepete(doItem: readonly Anotacao[], hoje: string): Repete | null {
  const desde = somarDias(hoje, -JANELA_DE_REPETIR);
  const naJanela = doItem.filter((a) => a.item !== null && a.dia >= desde && a.dia <= hoje);
  const candidatos = [...agrupar(naJanela, (a) => a.motivo)].map(([motivo, l]) => ({
    motivo, centavos: soma(l, (a) => a.centavos ?? 0),
    dias: [...agrupar(l, (a) => a.dia)].map(([dia, x]) => ({ dia, quanto: x.some((a) => a.quanto === null) ? null : limpa(soma(x, (a) => a.quanto!)) })).sort((a, b) => compara(a.dia, b.dia)),
  }));
  const [maior] = candidatos.sort((a, b) => b.dias.length - a.dias.length || b.centavos - a.centavos || compara(a.motivo, b.motivo));
  if (!maior || maior.dias.length < VEZES_PARA_REPETIR) return null;
  const seguidas = maior.dias.every((d, i) => i === 0 || d.dia === somarDias(maior.dias[i - 1].dia, 7));
  // "Toda terça" só vale se a última terça também foi: a de hoje ainda pode não ter acabado.
  const ultima = maior.dias[maior.dias.length - 1].dia;
  return { motivo: maior.motivo, dias: maior.dias, toda: seguidas && ultima >= somarDias(hoje, -7) ? diaDaSemana(ultima) : null };
}

// ─── A mudança em teste, e o "já sei o motivo" ───────────────────────────────

export type Mudanca = {
  id: string;
  loja: string;
  item: string;
  tipo: 'teste' | 'motivo';
  situacao: 'teste' | 'ficou' | 'voltou' | 'sabe';
  menos: number | null;
  fazia: number | null;
  diaSemana: number | null;
  desde: string;
  ate: string | null;
  versao: number;
};
export const emTeste = (m: Pick<Mudanca, 'tipo' | 'situacao'>): boolean => m.tipo === 'teste' && m.situacao === 'teste';
/** O silêncio pedido por uma pessoa: vale até o último dia dele. */
export const calada = (m: Pick<Mudanca, 'tipo' | 'situacao' | 'ate'>, hoje: string): boolean => m.tipo === 'motivo' && m.situacao === 'sabe' && m.ate !== null && m.ate >= hoje;

/** `testa`: mudança em teste; `repete`: se repete; `solto`: poucas vezes. Uma régua só, da tela, da conversa e dos avisos. */
export type SituacaoDoLixo = 'repete' | 'testa' | 'solto';
export const ORDEM_DO_LIXO: Record<SituacaoDoLixo, number> = { repete: 0, testa: 1, solto: 2 };
export function situacaoDoLixo(o: { emTeste: boolean; repete: Repete | null }): SituacaoDoLixo {
  if (o.emTeste) return 'testa';
  return o.repete ? 'repete' : 'solto';
}

/** De quanto em quanto se muda o preparo: meio quilo, meio litro, 100 gramas ou 1 unidade. */
const PASSO = { grande: 0.5, miuda: 100, inteira: 1 } as const;
/** Quanto fazer a menos: o menor dos dias que se repetiram, para não faltar. Nulo quando seria nada. */
export function quantoAMenos(r: Repete, unidade: string): number | null {
  if (r.dias.some((d) => d.quanto === null)) return null;
  const passo = PASSO[familiaDaUnidade(unidade)];
  const menor = Math.min(...r.dias.map((d) => d.quanto!));
  return limpa(Math.floor(menor / passo + 1e-9) * passo) || null;
}
/** As próximas `n` datas daquele dia da semana, a partir de amanhã. */
export function proximasDatas(diaSemana: number, n: number, hoje: string): string[] {
  const falta = (diaSemana - diaDaSemana(hoje) + 7) % 7 || 7;
  return Array.from({ length: n }, (_, i) => somarDias(hoje, falta + 7 * i));
}

// ─── A lista ─────────────────────────────────────────────────────────────────

export type LinhaDoLixo = {
  loja: string | null;
  item: string | null;
  nome: string;
  unidade: string;
  /** O que foi no período; nulo quando há anotação em outra unidade. */
  quanto: number | null;
  vezes: number;
  motivo: string;
  centavos: number;
  semValor: number;
  situacao: SituacaoDoLixo;
  repete: Repete | null;
  teste: Mudanca | null;
  /** O último dia do silêncio que alguém pediu. */
  sabeAte: string | null;
};

/**
 * Uma linha por item e loja: o que foi no período e o que se repete nos últimos 30 dias. O item que se repete aparece mesmo sem nenhuma
 * anotação no período (no começo do mês, é o caso de todos). O que foi anotado sem item fica junto, numa linha que nunca se repete.
 */
export function linhasDoLixo(anotadas: readonly Anotacao[], t: Trecho, hoje: string, mudancas: readonly Mudanca[], emValor: boolean): LinhaDoLixo[] {
  const linhas: LinhaDoLixo[] = [];
  for (const doItem of agrupar(anotadas, (a) => `${a.loja ?? ''}|${a.item ?? `sem:${a.nome}`}`).values()) {
    const [{ loja, item }] = doItem;
    const noPeriodo = doItem.filter((a) => a.dia >= t.de && a.dia <= t.ate);
    const minhas = item === null ? [] : mudancas.filter((m) => m.loja === loja && m.item === item);
    const repete = oQueSeRepete(doItem, hoje);
    const teste = minhas.find(emTeste) ?? null;
    const situacao = situacaoDoLixo({ emTeste: teste !== null, repete });
    if (!noPeriodo.length && situacao === 'solto') continue;
    const maisNova = doItem.reduce((m, a) => (a.dia > m.dia ? a : m));
    const porMotivo = [...agrupar(noPeriodo.length ? noPeriodo : doItem, (a) => a.motivo)].sort((a, b) => b[1].length - a[1].length || compara(a[0], b[0]));
    linhas.push({
      loja, item, nome: maisNova.nome, unidade: maisNova.unidade, quanto: noPeriodo.some((a) => a.quanto === null) ? null : limpa(soma(noPeriodo, (a) => a.quanto!)), vezes: noPeriodo.length,
      motivo: repete?.motivo ?? porMotivo[0][0], centavos: emCentavos(noPeriodo), semValor: noPeriodo.filter((a) => a.centavos === null).length,
      situacao, repete, teste, sabeAte: minhas.filter((m) => calada(m, hoje)).map((m) => m.ate!).sort(compara).pop() ?? null,
    });
  }
  return linhas.sort(ordemDasLinhas(emValor));
}
/** O que se repete na frente, e o que mais pesou primeiro: em reais, só para quem vê os valores. O nome e o id fecham a ordem (V168). */
export const ordemDasLinhas =
  (emValor: boolean) =>
  (a: LinhaDoLixo, b: LinhaDoLixo): number =>
    ORDEM_DO_LIXO[a.situacao] - ORDEM_DO_LIXO[b.situacao] || (emValor ? b.centavos - a.centavos : 0) || b.vezes - a.vezes || compara(a.nome, b.nome) ||
    compara(`${a.loja ?? ''}|${a.item ?? ''}`, `${b.loja ?? ''}|${b.item ?? ''}`);
/** O que vale a pena dizer: o que se repete e de que ninguém pediu silêncio. */
export const paraFalar = (l: Pick<LinhaDoLixo, 'situacao' | 'sabeAte'>): boolean => l.situacao === 'repete' && l.sabeAte === null;

// ─── Valeu a mudança? ────────────────────────────────────────────────────────

export type AntesEDepois = {
  /** Quantas datas de cada lado. Zero: a primeira ainda não passou. */
  datas: number;
  antes: { dia: string; quanto: number }[];
  depois: { dia: string; quanto: number; /** Ninguém anotou nada na loja nesse dia: não quer dizer que não sobrou. */ semRegistro: boolean; faltou: boolean }[];
  somaAntes: number;
  somaDepois: number;
};
/**
 * O que foi para o lixo nas últimas datas daquele dia da semana, antes e depois da mudança: o mesmo número de datas dos dois lados, no
 * máximo 4. `faltou`: os dias em que o item acabou antes de a loja fechar.
 */
export function antesEDepois(m: Pick<Mudanca, 'desde' | 'loja' | 'item'>, anotadas: readonly Anotacao[], hoje: string, comRegistro: ReadonlySet<string>, faltou: ReadonlySet<string>): AntesEDepois {
  const passaram: string[] = [];
  for (let d = m.desde; d < hoje && passaram.length < DATAS_DO_ANTES_E_DEPOIS; d = somarDias(d, 7)) passaram.push(d);
  const porDia = agrupar(anotadas.filter((a) => a.loja === m.loja && a.item === m.item && a.quanto !== null), (a) => a.dia);
  const noDia = (dia: string) => limpa(soma(porDia.get(dia) ?? [], (a) => a.quanto!));
  const antes = passaram.map((_, i) => somarDias(m.desde, -7 * (passaram.length - i))).map((dia) => ({ dia, quanto: noDia(dia) }));
  const depois = passaram.map((dia) => ({ dia, quanto: noDia(dia), semRegistro: !comRegistro.has(dia), faltou: faltou.has(dia) }));
  return { datas: passaram.length, antes, depois, somaAntes: limpa(soma(antes, (d) => d.quanto)), somaDepois: limpa(soma(depois, (d) => d.quanto)) };
}
/** Quanto deixou de ir para o lixo, em centavos. Negativo quando foi mais. */
export const valeuEmCentavos = (v: Pick<AntesEDepois, 'somaAntes' | 'somaDepois'>, custoCentavos: number): number => Math.round(limpa((v.somaAntes - v.somaDepois) * custoCentavos));

// ─── A mudança na lista do preparo ───────────────────────────────────────────

/** Vale nas datas do teste e, depois que alguém a deixou valendo, em toda data daquele dia da semana. */
export const valeHoje = (m: Mudanca, hoje: string): boolean =>
  m.tipo === 'teste' && m.diaSemana === diaDaSemana(hoje) && m.desde <= hoje && (m.situacao === 'ficou' || (m.situacao === 'teste' && m.ate !== null && m.ate >= hoje));
export type TetoDeHoje = { teto: number; menos: number; /** Alguém a deixou valendo; falso, ainda em teste. */ ficou: boolean };
/**
 * O máximo a fazer hoje: o que a loja fazia nesse dia, menos a mudança. É um teto, e não um desconto na conta: quando a conta já pede menos do
 * que isso, ela vence. Sem saber quanto a loja fazia, não há teto.
 */
export function tetoDeHoje(mudancas: readonly Mudanca[], item: string, hoje: string): TetoDeHoje | null {
  const [menor] = mudancas
    .filter((m) => m.item === item && valeHoje(m, hoje) && m.menos !== null && m.fazia !== null)
    .map((m) => ({ teto: limpa(Math.max(0, m.fazia! - m.menos!)), menos: m.menos!, ficou: m.situacao === 'ficou' }))
    .sort((a, b) => a.teto - b.teto);
  return menor ?? null;
}
