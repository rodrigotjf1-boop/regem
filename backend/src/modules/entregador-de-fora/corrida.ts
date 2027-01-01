import type { EventoDoIfood } from './eventos-do-ifood';

// A SITUAÇÃO DE UMA CORRIDA (a `sitR` do protótipo) e o que cada evento muda nela. Funções puras: quem grava é `passos.service.ts`, com a
// linha da corrida travada.
//
// A situação SAI DAS HORAS de cada passo, nunca de um campo à parte. Duas regras seguram os eventos fora de ordem e repetidos: cada hora é
// gravada uma vez só, e depois do fim nada muda.
//
// O protótipo tem seis situações. A porta de verdade pede mais três: "Procurando entregador" (o iFood recebeu e ninguém aceitou ainda),
// "Não sei se foi" (a resposta se perdeu) e "O iFood recusou" (nada foi chamado).

export type Carimbos = {
  pediu: Date;
  /** O iFood respondeu que recebeu (ou um evento mostrou que ele tem o pedido). */
  registrada: Date | null;
  /** A resposta se perdeu: não se sabe se o iFood recebeu. */
  semResposta: Date | null;
  /** O iFood respondeu que não. */
  recusou: Date | null;
  aceitou: Date | null;
  naLoja: Date | null;
  pegou: Date | null;
  noCliente: Date | null;
  entregou: Date | null;
  voltando: Date | null;
  voltou: Date | null;
  /** O Regem pediu para cancelar, e o iFood ainda não confirmou. */
  cancelando: Date | null;
  cancelou: Date | null;
  /** O cancelamento confirmado porque ninguém aceitou a tempo. */
  ninguem: Date | null;
};

export const SEM_CARIMBOS = (pediu: Date): Carimbos => ({
  pediu, registrada: null, semResposta: null, recusou: null, aceitou: null, naLoja: null, pegou: null, noCliente: null, entregou: null,
  voltando: null, voltou: null, cancelando: null, cancelou: null, ninguem: null,
});

export const SITUACOES_DA_CORRIDA = ['a_conferir', 'procurando', 'vindo', 'rua', 'voltou', 'ninguem', 'entregue', 'cancelada', 'recusada'] as const;
export type SituacaoDaCorrida = (typeof SITUACOES_DA_CORRIDA)[number];

export function situacaoDaCorrida(c: Carimbos): SituacaoDaCorrida {
  if (c.recusou) return 'recusada';
  if (c.ninguem) return 'ninguem';
  if (c.cancelou) return 'cancelada';
  if (c.voltou) return 'voltou';
  if (c.entregou) return 'entregue';
  if (c.pegou || c.noCliente || c.voltando) return 'rua';
  if (c.aceitou || c.naLoja) return 'vindo';
  return c.registrada ? 'procurando' : 'a_conferir';
}

const FINAIS: ReadonlySet<SituacaoDaCorrida> = new Set(['voltou', 'ninguem', 'entregue', 'cancelada', 'recusada']);
export const acabou = (s: SituacaoDaCorrida): boolean => FINAIS.has(s);

/** Até quando se espera alguém aceitar (EF-10). */
export const MINUTOS_PARA_ACEITAR = 5;
/** Uma corrida que passou disto sem fim: o aviso do iFood se perdeu. O Regem para de tentar, e a pessoa diz o que houve. */
export const HORAS_SEM_FIM = 3;

/**
 * O que esta corrida tira do dinheiro do dia:
 *  • `valor`: o preço da corrida (também enquanto não acabou, e quando não se sabe se foi: o teto do dia nunca é furado por uma dúvida);
 *  • `nada`: o iFood recusou, ninguém aceitou, ou foi cancelada antes de alguém aceitar;
 *  • `a_conferir`: cancelada depois do aceite. A documentação do iFood não diz se há taxa [confirmar]: conta no teto do dia, e a tela manda
 *    conferir no Portal.
 */
export type Cobranca = 'valor' | 'nada' | 'a_conferir';
export function cobrancaDa(c: Carimbos): Cobranca {
  const s = situacaoDaCorrida(c);
  if (s === 'recusada' || s === 'ninguem') return 'nada';
  if (s === 'cancelada') return c.aceitou || c.naLoja || c.pegou ? 'a_conferir' : 'nada';
  return 'valor';
}

/** O que o pedido da loja precisa fazer depois de um evento. */
export type Efeito = 'saiu' | 'entregue' | 'voltou' | 'acabou_sem_levar';

export type Mudanca = { carimbos: Carimbos; mudou: boolean; efeitos: Efeito[] };

/**
 * A corrida depois de um evento. A hora é a do evento, nunca depois de agora nem antes do pedido. `porFalta`: o cancelamento que o Regem
 * pediu porque ninguém aceitou.
 */
export function aplicar(antes: Carimbos, ev: Pick<EventoDoIfood, 'passo' | 'em' | 'nome'>, agora: Date, porFalta = false): Mudanca {
  const c: Carimbos = { ...antes };
  if (acabou(situacaoDaCorrida(antes)) || ev.passo === 'nada' || ev.passo === 'atencao') {
    // Mesmo o evento sem efeito prova que o iFood tem o pedido.
    const provou = !antes.registrada && !antes.recusou && !acabou(situacaoDaCorrida(antes));
    return { carimbos: provou ? { ...c, registrada: noTempo(ev.em, antes.pediu, agora) } : c, mudou: provou, efeitos: [] };
  }
  const em = noTempo(ev.em, antes.pediu, agora);
  c.registrada ??= em;
  const marca = (k: Exclude<keyof Carimbos, 'pediu'>): void => {
    c[k] ??= em;
  };
  const efeitos: Efeito[] = [];
  const saiu = (): void => {
    if (!antes.pegou) efeitos.push('saiu');
  };
  switch (ev.passo) {
    case 'registrada':
      break;
    case 'aceitou':
      marca('aceitou');
      break;
    case 'na_loja':
      marca('aceitou');
      marca('naLoja');
      break;
    case 'pegou':
      marca('aceitou');
      marca('pegou');
      saiu();
      break;
    case 'no_cliente':
      marca('aceitou');
      marca('pegou');
      marca('noCliente');
      saiu();
      break;
    case 'entregou':
      // "Pedido concluído" com a volta em andamento não é entrega: espera o fim da volta.
      if (c.voltando) break;
      marca('aceitou');
      marca('pegou');
      marca('entregou');
      saiu();
      efeitos.push('entregue');
      break;
    case 'voltando':
      marca('aceitou');
      marca('pegou');
      marca('voltando');
      saiu();
      break;
    case 'voltou':
      marca('aceitou');
      marca('pegou');
      marca('voltou');
      saiu();
      efeitos.push('voltou');
      break;
    case 'cancelando':
      marca('cancelando');
      break;
    case 'nao_cancelou':
      c.cancelando = null;
      break;
    case 'cancelou':
      if (porFalta && !c.aceitou) marca('ninguem');
      else marca('cancelou');
      if (!c.pegou) efeitos.push('acabou_sem_levar');
      break;
  }
  const mudou = (Object.keys(c) as (keyof Carimbos)[]).some((k) => c[k]?.getTime() !== antes[k]?.getTime());
  return { carimbos: c, mudou, efeitos };
}

const noTempo = (em: Date | null, pediu: Date, agora: Date): Date =>
  new Date(Math.max(pediu.getTime(), Math.min((em ?? agora).getTime(), agora.getTime())));
