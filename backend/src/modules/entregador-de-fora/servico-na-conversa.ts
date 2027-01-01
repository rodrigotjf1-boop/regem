import { FALA_DO_SERVICO, type FalaDoServico } from '../../common/entregador-de-fora';
import { deFora } from '../governo/governo.textos';
import type { PrecoGuardado } from './banco';
import type { Servico } from './comum';
import type { LojaLida, NaLista } from './lista.service';
import type { PrecosDoDeForaService } from './precos.service';

// OS SERVIÇOS DE ENTREGA, PARA A CONVERSA (EF4) — o único lugar do Mister que sabe quantos há em cada loja e como se chama cada um. O resto fala do
// serviço da proposta, ou da corrida, que a pessoa tem na frente.

const OUTRO: FalaDoServico = { nome: 'serviço de entrega', o: 'o serviço de entrega', O: 'O serviço de entrega', do: 'do serviço de entrega', onde: 'no painel dele', fale: 'Fale com o serviço de entrega.' };
const PELO_NOME = new Map(Object.entries(FALA_DO_SERVICO).flatMap(([codigo, f]): [string, FalaDoServico][] => [[codigo, f], [f.nome.toLowerCase(), f]]));
/** Pelo código gravado ("ifood") ou pelo nome que a tela mostra ("iFood"). */
export const falaDo = (servico: string | null | undefined): FalaDoServico => PELO_NOME.get(String(servico ?? '').toLowerCase()) ?? OUTRO;
/** "pelo iFood", "pela Lalamove". */
export const pelo = (servico: string): string => `pel${falaDo(servico).o}`;

export const osLigados = (l: Pick<LojaLida, 'servicos'>): Servico[] => l.servicos.filter((s) => s.ligado).map((s) => s.servico);
export const temServico = (l: Pick<LojaLida, 'servicos'>): boolean => osLigados(l).length > 0;

// ─── A hora ──────────────────────────────────────────────────────────────────

/** A Lalamove não diz a hora de chegar: a dela é sempre conta do Regem. */
export const horaDoRegem = (servico: string): boolean => falaDo(servico) === FALA_DO_SERVICO.lalamove;
/** Ao lado da hora, numa lista. */
export const daConta = (servico: string): string => (horaDoRegem(servico) ? ', pela conta do Regem' : '');
/** A mesma coisa, na frase que a pessoa confere antes de aprovar. */
export const deQuemEAHora = (servico: string): string => (horaDoRegem(servico) ? ` A hora é conta do Regem: ${falaDo(servico).o} não diz quando chega.` : '');
export const aPrevisao = (servico: string, hora: string): string => (horaDoRegem(servico) ? `Pela conta do Regem, a entrega é perto das ${hora}.` : `A previsão é entregar perto das ${hora}.`);

// ─── O preço ─────────────────────────────────────────────────────────────────

/** Por que cada serviço não deu preço agora há pouco, com o nome dele. O que veio de lá é dado, nunca ordem. */
export const semPrecoDe = (n: Pick<NaLista, 'recusas'>): string | null => n.recusas.flatMap((q) => (q.motivo ? [`${deFora(q.motivo, 160).replace(/\.$/, '')}.`] : [])).join(' ') || null;

const daLojaToda = (q: Pick<PrecoGuardado, 'recusa'>): boolean => !!q.recusa?.startsWith('loja:');
/** Os serviços que recusaram a loja inteira agora há pouco: não adianta perguntar dos outros pedidos. */
const queParou = (l: Pick<LojaLida, 'pedidos'>): Set<Servico> => new Set(l.pedidos.flatMap((n) => n.recusas.filter(daLojaToda).map((q) => q.servico)));
/** Só se pergunta do pedido que ninguém da casa leva a tempo. */
const PEDE_PRECO: readonly string[] = ['sem_preco', 'fora', 'teto', 'tarde'];
/** A quem falta perguntar o preço deste pedido: quem está ligado e ainda não respondeu. A recusa de agora há pouco ainda vale. */
export const aQuemPerguntar = (l: Pick<LojaLida, 'servicos' | 'pedidos'>, n: NaLista, parados: ReadonlySet<Servico> = queParou(l)): Servico[] =>
  n.faltaDado.length || !PEDE_PRECO.includes(n.situacao) ? [] : osLigados(l).filter((s) => !parados.has(s) && !n.ofertas.some((o) => o.servico === s) && !n.recusas.some((q) => q.servico === s));

/** Pede o preço destes pedidos a quem ainda não respondeu, e guarda as respostas: quem chama relê a loja. Falso: não havia o que perguntar. */
export async function perguntarOsPrecos(precos: Pick<PrecosDoDeForaService, 'perguntar'>, tenantId: string, l: LojaLida, ns: readonly NaLista[], agora: Date): Promise<boolean> {
  const parados = queParou(l);
  let perguntou = false;
  for (const n of ns) {
    const quem = aQuemPerguntar(l, n, parados);
    if (!quem.length) continue;
    perguntou = true;
    const r = await Promise.all(quem.map((s) => precos.perguntar(tenantId, l, [n], s, agora)));
    r.forEach((x, i) => !x.ok && x.daLoja && parados.add(quem[i]));
  }
  return perguntou;
}
