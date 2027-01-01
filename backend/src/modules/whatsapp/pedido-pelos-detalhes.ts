import { chaveTelefone } from '../../common/telefone-chave';
import { paraCentavos } from '../../util/dinheiro';
import { normalizar } from '../cardapio/robo-consultas';
import { NAO_PROMETA_AVISO, nomeConfere } from './pedido-pelo-numero-do-cliente';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO QUE O CLIENTE NÃO ACHA PELO NÚMERO (pedido do dono, 31/12/2026): ele não sabe o número, e o telefone da conversa não tem
// pedido — "provavelmente ele fez o pedido e colocou outro número de contato ou digitou número incorreto". O atendente pede um produto e
// o valor total e procura pelos detalhes, nos pedidos das últimas 12 horas; sem os detalhes, ou sem achar, passa à equipe.
//
// Medido na loja-piloto (7 dias, 735 pedidos): um produto + o valor total apontam para um pedido só em 93% deles; só o valor, em 76%.
//
// O pedido é de OUTRO telefone, então vale a mesma régua do número: só a situação, e só com dois sinais que batem —
//  • o telefone que o cliente disse ter posto no pedido + um detalhe dele (um produto ou o valor). O telefone e o nome sozinhos não
//    abrem nada: qualquer conhecido da pessoa sabe os dois;
//  • um produto + o valor, quando sobra UM pedido (o nome que o cliente disser tem de conferir).
// "Não existe", "não confere" e "mais de um" nunca dizem ao cliente que há um pedido com aqueles dados.

/** O que chega da conversa: cada campo como a IA escreveu, vazio quando o cliente não disse. */
export type ProcuraDoCliente = { numero?: unknown; nome?: unknown; nomeDoPerfil?: unknown; telefoneDoPedido?: unknown; produto?: unknown; valorTotal?: unknown };

/** O que o cliente disse do pedido, já lido. `null` = não disse (ou não deu para ler). */
export type PistasDoCliente = {
  /** A chave do telefone que ele disse ter posto no pedido — nunca o da própria conversa. */
  telefone: string | null;
  nome: string;
  nomeDoPerfil: string;
  /** Cada produto dito, em palavras: "x-tudo e uma coca" → [["x","tudo"],["coca"]]. */
  produtos: string[][];
  valor: { centavos: number; comCentavos: boolean } | null;
};

export type PedidoCandidato = {
  id: string;
  clienteNome: unknown;
  clienteTelefone: unknown;
  clienteTelefone2: unknown;
  itens: unknown;
  total: unknown;
  taxaEntrega: unknown;
  status: unknown;
  criadoEm: unknown;
};

/** "R$ 54,90", "54.90", "deu 54 reais", "1.234,50" → os centavos, e se ele disse os centavos. */
export function valorDito(v: unknown): PistasDoCliente['valor'] {
  const m = String(v ?? '').match(/\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?(?!\d)/);
  if (!m) return null;
  const milhar = /^\d{1,3}(?:\.\d{3})+/.test(m[0]);
  const [inteiro, decimal = ''] = (milhar ? m[0].replace(/\./g, '') : m[0].replace('.', ',')).split(',');
  const centavos = Number(inteiro) * 100 + Number(decimal.padEnd(2, '0'));
  return Number.isSafeInteger(centavos) && centavos > 0 && centavos < 10_000_000 ? { centavos, comCentavos: decimal !== '' } : null;
}

// As palavras que não dizem qual é o produto.
const NAO_E_PRODUTO = new Set(
  'um uma uns umas dois duas tres o a os as de do da dos das no na meu minha pedi pedido pedidos era foi foram so com sem lanche lanches comida produto produtos item itens coisa unidade unidades nao sei lembro'.split(' '),
);

/** Os produtos que o cliente disse, cada um nas palavras que o identificam. */
export function produtosDitos(v: unknown): string[][] {
  return String(v ?? '')
    .slice(0, 200)
    .split(/[,;+/\n]|\s+(?:e|mais|com)\s+/i)
    .map((parte) => normalizar(parte).split(' ').filter((p) => p && !NAO_E_PRODUTO.has(p) && !/^\d+x?$/.test(p)))
    .filter((palavras) => palavras.join('').length >= 3)
    .slice(0, 6);
}

/** O telefone que o cliente disse ter posto no pedido. Sem o DDD, o da conversa. O próprio telefone da conversa não é novidade. */
export function telefoneDito(v: unknown, daConversa: string | null): string | null {
  const digitos = String(v ?? '').replace(/\D/g, '');
  const semDdd = digitos.length === 8 || digitos.length === 9;
  const chave = chaveTelefone(semDdd && daConversa ? `${daConversa.slice(0, 2)}${digitos}` : digitos);
  return chave && (chave.length === 10 || chave.length === 11) && chave !== daConversa ? chave : null;
}

export function lerPistas(dito: ProcuraDoCliente, daConversa: string | null): PistasDoCliente {
  return {
    telefone: telefoneDito(dito.telefoneDoPedido, daConversa),
    nome: String(dito.nome ?? '').trim().slice(0, 80),
    nomeDoPerfil: String(dito.nomeDoPerfil ?? '').trim().slice(0, 80),
    produtos: produtosDitos(dito.produto),
    valor: valorDito(dito.valorTotal),
  };
}

/** Os nomes dos itens e das escolhas do pedido, em qualquer formato de canal. A observação fica de fora: é texto do cliente. */
function nomesDosItens(itens: unknown, fundo = 0): string[] {
  if (fundo > 4 || itens == null) return [];
  if (typeof itens === 'string') return [itens];
  if (Array.isArray(itens)) return itens.flatMap((i) => nomesDosItens(i, fundo + 1));
  if (typeof itens !== 'object') return [];
  const i = itens as Record<string, unknown>;
  return [i.descricao, i.nome, i.complementos, i.complementosItens, i.opcoes].flatMap((v) => nomesDosItens(v, fundo + 1));
}

const mesmaPalavra = (dita: string, doItem: string): boolean =>
  dita === doItem || (dita.length >= 4 && doItem.length >= 4 && (doItem.startsWith(dita) || dita.startsWith(doItem)));

/** Algum produto que o cliente disse está no pedido? "xtudo", "X-Tudo" e "x tudo" são o mesmo; "refri" acha "Refrigerante". */
export function produtoConfere(ditos: string[][], itens: unknown): boolean {
  if (!ditos.length) return false;
  return nomesDosItens(itens).some((nome) => {
    const palavras = normalizar(nome).split(' ').filter(Boolean);
    const junto = palavras.join('');
    return ditos.some((d) => d.every((p) => palavras.some((q) => mesmaPalavra(p, q))) || (d.join('').length >= 4 && junto.includes(d.join(''))));
  });
}

/** Quanto o valor dito pode ficar longe do gravado: quem diz "54 reais" arredondou; quem diz os centavos leu em algum lugar. */
export const folgaDoValor = (v: NonNullable<PistasDoCliente['valor']>): number => (v.comCentavos ? 10 : 99);

/** O valor dito é o do pedido — o total, ou o total sem a taxa de entrega (há quem diga só o dos itens)? */
export function valorConfere(valor: PistasDoCliente['valor'], p: { total: unknown; taxaEntrega: unknown }): 'exato' | 'perto' | null {
  if (!valor) return null;
  const total = paraCentavos(p.total as any);
  const longe = Math.min(...[total, total - paraCentavos((p.taxaEntrega ?? 0) as any)].map((c) => Math.abs(c - valor.centavos)));
  return longe === 0 ? 'exato' : longe <= folgaDoValor(valor) ? 'perto' : null;
}

/** Um detalhe do pedido que só quem pediu sabe: um produto ou o valor. */
export const algumDetalheConfere = (pistas: PistasDoCliente, p: { itens: unknown; total: unknown; taxaEntrega: unknown }): boolean =>
  produtoConfere(pistas.produtos, p.itens) || valorConfere(pistas.valor, p) !== null;

/** Tudo o que o cliente contou do pedido bate com este? É a régua dos pedidos do PRÓPRIO telefone, que vêm antes dos outros. */
export const detalhesConferem = (pistas: PistasDoCliente, p: { itens: unknown; total: unknown; taxaEntrega: unknown }): boolean =>
  (pistas.produtos.length > 0 || !!pistas.valor) && (!pistas.produtos.length || produtoConfere(pistas.produtos, p.itens)) && (!pistas.valor || valorConfere(pistas.valor, p) !== null);

const ACABOU = ['entregue', 'concluido', 'cancelado'];

/** O pedido que o cliente descreveu, entre os das últimas horas; ou por que não dá para dizer qual é. */
export function escolherPelosDetalhes<P extends PedidoCandidato>(candidatos: P[], pistas: PistasDoCliente): { pedido: P } | { motivo: 'nenhum' | 'mais_de_um' } {
  const lidos = candidatos.map((p) => ({
    p,
    telefone: !!pistas.telefone && [p.clienteTelefone, p.clienteTelefone2].some((t) => chaveTelefone(t) === pistas.telefone),
    produto: produtoConfere(pistas.produtos, p.itens),
    valor: valorConfere(pistas.valor, p),
  }));
  // O telefone dito e um detalhe: é dele, seja qual for o nome no pedido. O mais novo, se ele pediu duas vezes.
  const doTelefone = lidos.filter((l) => l.telefone && (l.produto || l.valor));
  // Um produto e o valor: primeiro o valor exato; o arredondado só vale sem nenhum exato.
  const doDetalhe = lidos.filter((l) => l.produto && l.valor && (!pistas.nome || nomeConfere(pistas.nome, l.p.clienteNome)));
  const exatos = doDetalhe.filter((l) => l.valor === 'exato');
  let restam = (doTelefone.length ? doTelefone : exatos.length ? exatos : doDetalhe).map((l) => l.p);
  if (!restam.length) return { motivo: 'nenhum' };
  // Mais de um: o nome do perfil, e depois o que ainda está em andamento — ele pergunta do pedido que espera.
  for (const serve of [(p: P) => nomeConfere(pistas.nomeDoPerfil, p.clienteNome), (p: P) => !ACABOU.includes(String(p.status)), (p: P) => p.status !== 'cancelado']) {
    if (restam.length === 1) break;
    const menos = restam.filter(serve);
    if (menos.length) restam = menos;
  }
  if (restam.length > 1 && !doTelefone.length) return { motivo: 'mais_de_um' };
  return { pedido: restam.reduce((a, b) => (new Date(b.criadoEm as any) > new Date(a.criadoEm as any) ? b : a)) };
}

const NAO_CONTE = 'Não diga se existe ou não um pedido com esses dados, nem fale de outro pedido deste telefone como se fosse esse.';

/** O pedido achado pelos detalhes: a hora dele deixa o cliente conferir se é o seu, sem mostrar nada do pedido. */
export const comoResponderPelosDetalhes = (ref: string, criadoEm: string): string =>
  `Um pedido feito por outro telefone bate com o que o cliente disse: o ${ref}${criadoEm ? `, de ${criadoEm}` : ''}. Diga o número, a hora em que foi feito e a situação, pelo statusTexto, e pergunte se é esse, sem acrescentar outra coisa. ` +
  `Não mande link, itens, endereço, valores, nome, telefone nem o entregador desse pedido. ${NAO_PROMETA_AVISO} ` +
  'Se ele disser que não é, ou quiser mudar ou cancelar, chame a equipe com o número do pedido e o que ele contou.';

/**
 * Nada achado: o que perguntar agora, numa mensagem só, e nunca o que ele já disse. Com o produto e o valor na mão (ou sem ele saber),
 * é com a equipe. `procurado` = "o pedido Nº 98", ou "um pedido".
 */
export function comoSeguirSemAchar(procurado: string, pistas: PistasDoCliente, motivo: 'nenhum' | 'mais_de_um' = 'nenhum'): string {
  const temOsDois = pistas.produtos.length > 0 && !!pistas.valor;
  const falta = [
    // Mais de um pedido serve: o nome é o que separa. Sem o nome dito, ele também ajuda a achar pelo número.
    !pistas.nome && (motivo === 'mais_de_um' || !temOsDois) ? 'em nome de quem o pedido foi feito' : '',
    !pistas.produtos.length ? 'um produto que ele pediu' : '',
    !pistas.valor ? 'o valor total do pedido' : '',
  ].filter(Boolean);
  if (temOsDois && !(motivo === 'mais_de_um' && falta.length))
    return (
      `Não achei ${procurado} com o que o cliente disse. Não peça mais nada: chame a equipe agora (chamar_atendente, tipo humano), com tudo o que ele contou no resumo (o número, o telefone, o nome, o produto e o valor), ` +
      `e diga a ele que alguém da loja vai procurar o pedido. ${NAO_CONTE}`
    );
  // C26 da rodada da .f107 e a conversa real de 27/12/2026: só com o nome, nada foi procurado em outro telefone, e o atendente disse
  // "procurei pelo seu nome e não apareceu nenhum pedido". Depende só do que ele contou, nunca do que há no banco.
  const contou = !!pistas.nome || !!pistas.telefone || pistas.produtos.length > 0 || !!pistas.valor;
  const procurou = temOsDois || (!!pistas.telefone && (pistas.produtos.length > 0 || !!pistas.valor));
  const naoProcurou =
    contou && !procurou
      ? ' O que ele contou ainda não basta para procurar em outro telefone: não diga que procurou pelo nome, pelo telefone ou pelo que ele contou, nem que não há pedido nesse nome; diga que, para localizar, falta o que você vai perguntar.'
      : '';
  const lista = falta.length > 1 ? `${falta.slice(0, -1).join(', ')} e ${falta[falta.length - 1]}` : falta[0];
  return (
    `Não achei ${procurado} neste telefone: pode ter sido feito com outro telefone de contato, ou com um número digitado errado.${naoProcurou} Pergunte, numa mensagem só, ${lista}, e consulte pedidos_do_cliente de novo com tudo o que ele já disse ` +
    `(numero, telefoneDoPedido, nome, produto, valorTotal). Se ele não souber, ou já tiver dito que não sabe, chame a equipe (chamar_atendente, tipo humano) com o que ele contou. ${NAO_CONTE}`
  );
}
