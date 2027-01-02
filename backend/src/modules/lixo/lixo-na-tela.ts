import type { AuthUser } from '../../auth/auth-user';
import { diaDaSemana } from '../perfil-cliente/calendario-regra';
import { ehPresidente, type Loja } from '../quanto-preparar/preparo.comum';
import { mudancaDita, oQueAcho, repeteDito, SE_RESOLVE_FAZENDO_MENOS, semRegistroDito } from './lixo-textos';
import type { MudancaLida } from './lixo.leitura';
import {
  antesEDepois, DATAS_DO_TESTE, diasSemRegistro, linhasDoLixo, ordemDasLinhas, proximasDatas, quantoAMenos, totalDoLixo, valeuEmCentavos, type Anotacao, type LinhaDoLixo, type PeriodoDoMes, type TotalDoLixo,
} from './o-que-se-repete';

// O QUE A TELA, A CONVERSA E OS AVISOS RECEBEM DE UMA LEITURA DO LIXO — sem banco: quem lê é `lixo.service.ts`. Sem `valores`, nenhum real sai daqui.

const DATAS_DO_MES = 4;

export type LojaLida = { loja: Loja; hoje: string; periodo: PeriodoDoMes; registrados: ReadonlySet<string>; /** Nulo: sem nenhum pedido no período, não se sabe em que dias abriu. */ abertos: ReadonlySet<string> | null };
/** Tudo o que se leu, antes de esconder o que a pessoa não pode ver. */
export type LixoLido = { lojas: LojaLida[]; anotadas: Anotacao[]; mudancas: MudancaLida[] };
export type Proposta = { menos: number; fazia: number | null; diaSemana: number; datas: string[]; dita: string; evitaCentavos: number | null };
export type MudancaNaTela = ReturnType<typeof valeuNaTela>;
export type LixoNaTela = ReturnType<typeof telaDoLixo>;

/** O que ficou sem loja é da única loja da empresa; com várias, só o presidente que olha todas o vê. */
export const semLojaTambem = (u: Pick<AuthUser, 'categoria'>, unidade: string | null, lojas: readonly Loja[]): boolean => lojas[0]?.sozinha === true || (ehPresidente(u) && !unidade);

/** O que ficou sem loja, com várias na empresa, conta pelo calendário da primeira. */
const daLojaLida = (lido: LixoLido, l: LojaLida) => (a: Anotacao): boolean => a.loja === l.loja.id || (a.loja === null && l === lido.lojas[0]);
export const doPeriodo = (lido: LixoLido, qual: 'agora' | 'antes'): Anotacao[] =>
  lido.lojas.flatMap((l) => {
    const t = qual === 'agora' ? l.periodo : l.periodo.antes;
    return lido.anotadas.filter((a) => daLojaLida(lido, l)(a) && a.dia >= t.de && a.dia <= t.ate);
  });
/** As linhas de todas as lojas, numa ordem só. */
export const linhasDe = (lido: LixoLido, emValor: boolean): LinhaDoLixo[] =>
  lido.lojas
    .flatMap((l) => linhasDoLixo(lido.anotadas.filter(daLojaLida(lido, l)), l.periodo, l.hoje, lido.mudancas.filter((m) => m.loja === l.loja.id), emValor))
    .sort(ordemDasLinhas(emValor));
/** Os dias em que a loja abriu e ninguém anotou nada, loja por loja, com a frase. */
export const semRegistro = (lido: LixoLido): { loja: string; dias: number; dito: string }[] =>
  lido.lojas.flatMap((l) => {
    const dias = diasSemRegistro(l.periodo, l.registrados, l.abertos);
    return dias ? [{ loja: l.loja.id, dias, dito: semRegistroDito(dias, lido.lojas.length > 1 ? l.loja.nome : null) }] : [];
  });
/** Quanto custa 1 unidade, em centavos, pelo que se anotou dele: o mesmo custo de Estoque › Desperdício. */
function custoMedido(anotadas: readonly Anotacao[], item: string): number | null {
  const com = anotadas.filter((a) => a.item === item && a.quanto && a.centavos !== null);
  const quanto = com.reduce((s, a) => s + a.quanto!, 0);
  return quanto > 0 ? com.reduce((s, a) => s + a.centavos!, 0) / quanto : null;
}
/** Um dos dois dias da semana em que menos sai, pela média das últimas 8 semanas; só se olham os dias da semana com 3 vezes ou mais. */
export function diaFraco(saiu: ReadonlyMap<string, number>, semana: number): boolean {
  const medias = [0, 1, 2, 3, 4, 5, 6].flatMap((s) => {
    const l = [...saiu].filter(([dia]) => diaDaSemana(dia) === s);
    return l.length >= 3 ? [{ s, media: l.reduce((t, [, q]) => t + q, 0) / l.length }] : [];
  });
  return medias.length >= 5 && medias.sort((a, b) => a.media - b.media || a.s - b.s).slice(0, 2).some((m) => m.s === semana);
}

/** O mês de uma leitura. `mudancas`: as que `valeuNaTela` já mediu. */
export function telaDoLixo(lido: LixoLido, mudancas: readonly MudancaNaTela[], valores: boolean) {
  const [primeira] = lido.lojas;
  const total = (qual: 'agora' | 'antes'): TotalDoLixo => totalDoLixo(doPeriodo(lido, qual), valores);
  const [no, antes] = [total('agora'), total('antes')];
  return {
    valores, lojas: lido.lojas.map((l) => ({ id: l.loja.id, nome: l.loja.nome })), periodo: primeira.periodo, hoje: primeira.hoje,
    total: { vezes: no.vezes, centavos: valores ? no.centavos : null, semValor: no.semValor, motivos: no.motivos.map((m) => ({ ...m, centavos: valores ? m.centavos : null })) },
    antes: { vezes: antes.vezes, centavos: valores ? antes.centavos : null },
    semRegistro: semRegistro(lido),
    linhas: linhasDe(lido, valores).map((l) => ({
      loja: l.loja, item: l.item, nome: l.nome, unidade: l.unidade, quanto: l.quanto, vezes: l.vezes, motivo: l.motivo, centavos: valores ? l.centavos : null, situacao: l.situacao,
      repete: l.repete && repeteDito(l.repete), sabeAte: l.sabeAte,
    })),
    emTeste: mudancas.filter((m) => !m.ficou), ficaram: mudancas.filter((m) => m.ficou),
  };
}

/** "Valeu a mudança?": as mesmas datas da semana, antes e depois. `faltou`: os dias em que o item acabou antes de a loja fechar. */
export function valeuNaTela(lido: LixoLido, m: MudancaLida, faltou: ReadonlySet<string>, valores: boolean) {
  const { hoje, registrados } = lido.lojas.find((l) => l.loja.id === m.loja)!;
  const ficou = m.situacao === 'ficou';
  const base = { id: m.id, versao: m.versao, loja: m.loja, item: m.item, nome: m.nome, unidade: m.unidade, menos: m.menos, diaSemana: m.diaSemana, desde: m.desde, ate: m.ate, ficou, terminou: m.ate !== null && m.ate < hoje };
  if (ficou) return { ...base, datas: 0, antes: [], depois: [], somaAntes: 0, somaDepois: 0, centavos: null, faltou: 0, semRegistro: 0 };
  const v = antesEDepois(m, lido.anotadas, hoje, registrados, faltou);
  const custo = custoMedido(lido.anotadas, m.item);
  return {
    ...base, datas: v.datas, antes: v.antes, depois: v.depois, somaAntes: v.somaAntes, somaDepois: v.somaDepois, centavos: valores && v.datas && custo !== null ? valeuEmCentavos(v, custo) : null,
    faltou: v.depois.filter((d) => d.faltou).length, semRegistro: v.depois.filter((d) => d.semRegistro).length,
  };
}

/**
 * O que eu acho de um item, e a mudança que se pode testar. `fazia`: quanto a loja fez, em média, nos dias que se repetiram; `saiu`: o que saiu
 * nas últimas 8 semanas. Nulos quando não se sabe.
 */
export function oItemAberto(lido: LixoLido, linha: LinhaDoLixo, medido: { preparado: boolean; fazia: number | null; saiu: ReadonlyMap<string, number> | null }): { acho: string[]; proposta: Proposta | null } {
  const { preparado, fazia, saiu } = medido;
  const r = linha.repete;
  const toda = r?.toda ?? null;
  const acho = oQueAcho({ repete: r, unidade: linha.unidade, preparado, fazia, diaFraco: saiu !== null && toda !== null && diaFraco(saiu, toda) });
  const menos = r && toda !== null && preparado && linha.situacao === 'repete' && SE_RESOLVE_FAZENDO_MENOS.has(r.motivo) ? quantoAMenos(r, linha.unidade) : null;
  if (menos === null) return { acho, proposta: null };
  const datas = proximasDatas(toda!, DATAS_DO_TESTE, lido.lojas.find((l) => l.loja.id === linha.loja)?.hoje ?? lido.lojas[0].hoje);
  const custo = custoMedido(lido.anotadas.filter((a) => a.loja === null || a.loja === linha.loja), linha.item!);
  return { acho, proposta: { menos, fazia, diaSemana: toda!, datas, dita: mudancaDita(menos, linha.unidade, toda!, datas), evitaCentavos: custo === null ? null : Math.round(menos * custo * DATAS_DO_MES) } };
}
