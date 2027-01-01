import { rotuloDoCanal } from '../../common/via-do-pedido';

// QUEM CONTA PONTO NA FIDELIDADE (24/12/2026, ERR-1914) — a régua do plano e o motivo de um pedido ter ficado de fora, num lugar só (V74): o
// fechamento do cardápio e a rotina da nuvem pontuam por ela, e o atendente do WhatsApp explica por ela.
//
// De onde veio: na noite de 23/12/2026, dois clientes perguntaram no WhatsApp onde estavam os pontos. O atendente só recebia o
// número ("1 de 10"), nunca o motivo: repetiu o número três vezes a um e disse ao outro que "pode ser uma diferença no cadastro".
// Os pedidos deles eram do Anota Aí (que nunca pontuou), um cancelado e um sem item do plano.

/** O canal que pontua: o pedido feito no cardápio do Regem ou pelo atendente do WhatsApp (os dois passam pelo mesmo fechamento). */
export const CANAL_QUE_PONTUA = 'cardapio';

export type ReguaDoPlano = {
  qualificadorTipo: string;
  /** Várias categorias ou produtos (mig 233). */
  qualificadorIds?: unknown;
  /** O campo antigo, de um só. */
  qualificadorId?: string | null;
};

/** Os produtos de um pedido e as categorias deles. */
export type ProdutosDoPedido = { produtos: Set<string>; categorias: Set<string> };

/** O que o plano pede: as categorias ou os produtos marcados (os vários da mig 233, com o campo antigo como reserva). */
export function alvosDoPlano(p: ReguaDoPlano): string[] {
  if (Array.isArray(p.qualificadorIds) && p.qualificadorIds.length) return p.qualificadorIds as string[];
  return p.qualificadorId ? [p.qualificadorId] : [];
}

/** O pedido com estes produtos conta ponto neste plano? */
export function contaNoPlano(p: ReguaDoPlano, d: ProdutosDoPedido): boolean {
  if (p.qualificadorTipo === 'qualquer') return true;
  const doPedido = p.qualificadorTipo === 'categoria' ? d.categorias : d.produtos;
  return alvosDoPlano(p).some((id) => doPedido.has(id));
}

/** Um id de produto que o banco aceita (o que veio torto não vai à consulta). */
export const ehUuid = (id: string): boolean => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);

/** Os ids dos produtos gravados nos itens do pedido (`pedido_externo.itens`), sem repetir. */
export function produtosDosItens(itens: unknown): string[] {
  const ids = (Array.isArray(itens) ? itens : []).map((i: any) => String(i?.produtoId ?? ''));
  return [...new Set(ids)].filter(ehUuid);
}

export type MotivoDeFora = 'outro_canal' | 'cancelado' | 'antes_do_plano' | 'sem_item' | 'intervalo' | 'sem_motivo';

/**
 * Por que este pedido, que não tem ponto de pé, ficou de fora — na ordem em que o fechamento decide. `pontoPerto`: há ponto de
 * outro pedido deste telefone a menos do intervalo da loja. "Sem motivo" é o que a régua não explica: vai para a equipe.
 */
export function motivoDeFora(
  p: { canal: string | null; status: string | null; criadoEm: Date; pontoPerto: boolean },
  planos: (ReguaDoPlano & { criadoEm: Date })[],
  d: ProdutosDoPedido,
): MotivoDeFora {
  if (p.canal !== CANAL_QUE_PONTUA) return 'outro_canal';
  if (p.status === 'cancelado') return 'cancelado';
  const daEpoca = planos.filter((pl) => pl.criadoEm.getTime() <= p.criadoEm.getTime());
  if (!daEpoca.length) return 'antes_do_plano';
  if (!daEpoca.some((pl) => contaNoPlano(pl, d))) return 'sem_item';
  return p.pontoPerto ? 'intervalo' : 'sem_motivo';
}

/** O motivo em palavras — o que o atendente lê. O do outro canal e o do intervalo levam o canal e as horas (`contasDeFora`). */
const NOME_DO_MOTIVO: Record<Exclude<MotivoDeFora, 'outro_canal' | 'intervalo'>, string> = {
  cancelado: 'cancelados',
  antes_do_plano: 'feitos antes de o plano começar',
  sem_item: 'sem item do plano',
  sem_motivo: 'sem motivo que o sistema conheça (passe à equipe)',
};

/** Como o pedido de outro canal aparece para o atendente. */
function nomeDoOutroCanal(canal: string | null): string {
  const c = String(canal ?? '').trim().toLowerCase();
  if (c === 'manual') return 'lançados pela loja (telefone ou balcão)';
  if (c === 'totem' || c === 'gogem') return 'feitos no totem da loja';
  return `feitos pelo ${rotuloDoCanal(canal) || 'outro canal'} (outro app)`;
}

/** Os pedidos de fora, contados pelo motivo, em palavras: `{ "feitos pelo Anota Aí (outro app)": 11, "cancelados": 1 }`. */
export function contasDeFora(lista: { motivo: MotivoDeFora; canal: string | null }[], horas: number): Record<string, number> {
  const contas: Record<string, number> = {};
  for (const { motivo, canal } of lista) {
    let nome: string;
    if (motivo === 'outro_canal') nome = nomeDoOutroCanal(canal);
    else if (motivo === 'intervalo') nome = `a menos de ${horas} h de outro que contou`;
    else nome = NOME_DO_MOTIVO[motivo];
    contas[nome] = (contas[nome] ?? 0) + 1;
  }
  return contas;
}

/**
 * "E OS QUE EU FIZ AQUI MESMO?" (A16 da rodada das 21h49 de 31/12/2026, ERR-1914): com só pedidos de outro app na lista de fora, o atendente
 * não sabia dizer se havia pedido daqui sem ponto ("não consigo ver o motivo") e abria um caso para a equipe conferir o que o Regem já
 * sabia. `null` = há pedido daqui fora da conta (o motivo dele já vai na lista), ou a lista veio cortada.
 */
export function osDaquiJaContaram(lista: { canal: string | null }[], cortada = false): string | null {
  if (cortada || lista.some((p) => p.canal === CANAL_QUE_PONTUA)) return null;
  return 'Neste telefone não há pedido feito aqui (no nosso cardápio ou pelo WhatsApp) que tenha ficado fora dos pontos. Se o cliente lembra de outro, ele foi feito por outro telefone ou por outro aplicativo, ou ficou sem pagar no Pix e não chegou à loja.';
}

/** A regra em uma frase. `itens`: os nomes das categorias ou produtos que o plano pede (`null` = qualquer item). */
export function regraDoPonto(itens: string[] | null, horas: number): string {
  return [
    'Conta o pedido feito neste cardápio ou aqui pelo WhatsApp',
    itens?.length ? `com item de ${itens.join(' ou ')}` : '',
    'que não foi cancelado',
    horas > 0 ? `com pelo menos ${horas} h entre um que conta e o outro` : '',
  ]
    .filter(Boolean)
    .join(', ')
    .concat('.');
}
