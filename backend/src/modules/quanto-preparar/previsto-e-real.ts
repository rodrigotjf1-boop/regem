import { somarDias } from '../perfil-cliente/calendario-regra';
import type { ContaDaLoja, ContaDoItem, DiaMedido } from './conta-do-preparo';
import { ACERTO, arredondar, erroDoDia, ganha, MINIMO_DA_PROVA, type SituacaoDaConta } from './dias-parecidos';

// O PREVISTO E O REAL (QP-5 e QP-10) — só conta, sem banco. O erro é da conta: aqui não entra quem estava na loja, em nenhum lugar.

/** Um dia de um item, com os números como se leem. `lado`: positivo, a loja precisou de mais do que o previsto. */
export type DiaNaTela = { dia: string; previsto: number; precisou: number; acabouAs: string | null; gravada: boolean; parte: number | null; lado: number | null };
export function diaNaTela(d: DiaMedido, unidade: string): DiaNaTela {
  const e = erroDoDia(d);
  return {
    dia: d.dia, previsto: arredondar(d.previsto, unidade), precisou: arredondar(d.precisou, unidade), acabouAs: d.acabouAs, gravada: d.gravada, parte: e && e.parte, lado: e && e.lado,
  };
}

export type ProvaNaTela = { dias: number; conta: number; semana: number; porDia: number };
/** Nula com menos de 14 dias medidos: ainda não é prova. */
export const provaNaTela = (i: Pick<ContaDoItem, 'prova' | 'unidade'>): ProvaNaTela | null =>
  i.prova.n < MINIMO_DA_PROVA ? null : { dias: i.prova.n, conta: i.prova.conta, semana: i.prova.semana, porDia: arredondar(i.prova.porDia, i.unidade) };

export type LinhaDoAcerto = { loja: string; item: string; nome: string; unidade: string; situacao: SituacaoDaConta; emTesteAte: string | null; desdeQuando: string; prova: ProvaNaTela | null };
const ORDEM: Record<SituacaoDaConta, number> = { mostra: 0, vivo: 1, cedo: 2, oferece: 3 };
const compara = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export type Contada = { loja: { id: string; nome: string }; conta: ContaDaLoja };
/** Primeiro o que a conta não resolve; dentro disso, onde ela mais erra. O nome, o item e a loja fecham a ordem (V168). */
export function linhasDoAcerto(contas: readonly Contada[]): LinhaDoAcerto[] {
  return contas
    .flatMap(({ loja, conta }) =>
      conta.itens.map((i): LinhaDoAcerto => ({ loja: loja.id, item: i.id, nome: i.nome, unidade: i.unidade, situacao: i.conta, emTesteAte: i.emTesteAte, desdeQuando: i.desdeQuando, prova: provaNaTela(i) })),
    )
    .sort((a, b) => ORDEM[a.situacao] - ORDEM[b.situacao] || (b.prova?.conta ?? 0) - (a.prova?.conta ?? 0) || compara(a.nome, b.nome) || compara(a.item, b.item) || compara(a.loja, b.loja));
}

/** O erro médio dos itens já medidos, o de repetir a semana passada, e em quantos a conta ganha. */
export function erroMedio(contas: readonly Contada[]): { itens: number; conta: number; semana: number; ganhaEm: number } | null {
  const provas = contas.flatMap((c) => c.conta.itens.map((i) => i.prova)).filter((p) => p.n >= MINIMO_DA_PROVA);
  if (!provas.length) return null;
  const media = (de: 'conta' | 'semana') => provas.reduce((s, p) => s + p[de], 0) / provas.length;
  return { itens: provas.length, conta: media('conta'), semana: media('semana'), ganhaEm: provas.filter(ganha).length };
}

export type FugiuDaConta = DiaNaTela & { loja: string; item: string; nome: string; unidade: string };
/** Ontem: em quantos itens a conta acertou até 10%, e os que fugiram, primeiro os que acabaram cedo. */
export function ontemNaTela(contas: readonly Contada[], quantos = 4): { itens: number; acertos: number; fugiram: FugiuDaConta[] } {
  const doDia = contas.flatMap(({ loja, conta }) =>
    conta.itens.flatMap((i): FugiuDaConta[] => {
      const d = i.ultimos.find((u) => u.dia === somarDias(conta.hoje, -1));
      return d ? [{ ...diaNaTela(d, i.unidade), loja: loja.id, item: i.id, nome: i.nome, unidade: i.unidade }] : [];
    }),
  );
  // Precisou de nada e previu alguma coisa: não há porcentagem, e mesmo assim errou.
  const errou = (d: FugiuDaConta) => (d.parte === null ? d.previsto !== d.precisou : d.parte > ACERTO);
  const fugiram = doDia.filter(errou);
  return {
    itens: doDia.length, acertos: doDia.length - fugiram.length,
    fugiram: fugiram
      .sort((a, b) => Number(b.acabouAs !== null) - Number(a.acabouAs !== null) || (b.parte ?? 1) - (a.parte ?? 1) || compara(a.nome, b.nome) || compara(a.loja, b.loja))
      .slice(0, quantos),
  };
}

export const piorDiaDeCadaLoja = (contas: readonly Contada[], quantos = 3) =>
  contas
    .flatMap(({ loja, conta }) => conta.piores.map((p) => ({ loja: loja.id, ...p })))
    .sort((a, b) => b.erro - a.erro || compara(b.dia, a.dia) || compara(a.loja, b.loja))
    .slice(0, quantos);
