import { FRASES_DA_NOTA, type NotaNoMister } from '../../common/nota-por-foto';
import { emLista } from '../compras-prontas/quanto-pedir.textos';
import { lancaEstoque, recebePedido } from './mister-nota-pedido';
import type { Resposta } from './mister.regras';

// A BEBIDA DESTILADA NA NOTA POR FOTO (CF-12 de "Compras e fornecedores", mig 635). O produto que alguém marcou em Estoque › Produtos só entra com a
// chave da nota, as duas fotos, o lote e as duas pessoas que abriram a caixa, e a tela pede cada coisa. O Mister diz isso assim que a nota chega
// ao passo do estoque, antes de perguntar o resto dos itens: depois do "Lançar", a trava do estoque recusaria igual, com o trabalho já feito.
// Sem produto marcado, nada daqui aparece.

const PREFIXO = 'doc:sd:';
const botaoDeixarFora = (documentoId: string) => ({ id: `${PREFIXO}${documentoId}`, titulo: 'Deixar fora' });

/** O toque em "Deixar fora": o documento, ou nulo se o botão é outro. */
export function lerDeixarFora(botaoId: unknown): string | null {
  const m = /^doc:sd:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.exec(String(botaoId ?? ''));
  return m ? m[1].toLowerCase() : null;
}

/**
 * Os produtos que esta nota poria no estoque: as linhas dela e, com o pedido, o que a pessoa disse que veio de outro lugar. Só a despesa, ou a
 * linha deixada fora, não mexe nele.
 */
export function oQueEntraria(n: Pick<NotaNoMister, 'comoLancar' | 'especie' | 'itens' | 'pedido'>): string[] {
  if (!lancaEstoque(n)) return [];
  const daNota = n.itens.flatMap((it) => (it.insumoId && (it.estado === 'ligado' || it.estado === 'fator') ? [it.insumoId] : []));
  const faltas = recebePedido(n) ? Object.entries(n.pedido?.decisoes?.faltas ?? {}) : [];
  return [...daNota, ...faltas.flatMap(([itemId, x]) => (x.decisao === 'outro_lugar' ? [itemId] : []))];
}

/** O passo já é o da entrada no estoque? Antes dele, a pessoa ainda pode dizer que quer só a despesa. */
export const passoDaEntrada = (motivo: string): boolean => /^(itens_ligados|diferencas|loja|(item|fator):\d+)$/.test(motivo);

/** Até quantas bebidas a mensagem diz pelo nome, e até onde vai cada um: a que tem botões é curta no WhatsApp. */
const [ATE_NOMES, ATE_LETRAS] = [3, 60];
function pelosNomes(nomes: readonly string[], escrever: (nome: string) => string): string {
  const ditos = nomes.slice(0, ATE_NOMES).map((x) => escrever(x.length > ATE_LETRAS ? `${x.slice(0, ATE_LETRAS).trimEnd()}…` : x));
  return nomes.length > ATE_NOMES ? `${ditos.join(', ')} e mais ${nomes.length - ATE_NOMES}` : emLista(ditos);
}

/** O que o Mister diz no lugar da próxima pergunta e do "Lançar". Com o pedido, quem recebe é a tela dele: a falta da bebida viraria outro pedido. */
export function respostaDoDestilado(id: string, n: NotaNoMister, nomes: readonly string[]): Resposta {
  const [um, cupom] = [nomes.length === 1, n.especie === 'cupom'];
  const porque =
    `${pelosNomes(nomes, (x) => `*${x}*`)} ${um ? 'é bebida destilada, e só entra' : 'são bebidas destiladas, e só entram'} no estoque com a chave da nota, a foto do lacre, ` +
    'a do rótulo com o lote e as duas pessoas que abriram a caixa. É a regra contra o metanol, e a tela do Regem pede cada coisa.';
  const saida = recebePedido(n)
    ? 'Receba este pedido em *Estoque › Pedidos*. Por aqui, eu não lancei nada.'
    : `Dê a entrada ${cupom ? 'deste cupom inteiro' : 'desta nota inteira'} em *Estoque › Recebimento*. Se ${um ? 'ela não vai' : 'elas não vão'} para o estoque da loja, ` +
      'toque em *Deixar fora*, e eu lanço o resto por aqui.';
  return {
    texto: `${cupom ? FRASES_DA_NOTA.cabecalhoDoCupom(n) : FRASES_DA_NOTA.cabecalho(n)}\n\n${porque}\n\n${saida}`,
    botoes: [...(recebePedido(n) ? [] : [botaoDeixarFora(id)]), { id: `doc:outra:${id}`, titulo: 'Cancelar' }],
  };
}

/** O mesmo, para a IA que lê o documento em andamento: por que esta nota não tem o "Lançar", e a saída. */
export const destiladoParaAIa = (n: Pick<NotaNoMister, 'pedido'>, nomes: readonly string[]): string =>
  `Tem bebida destilada (${pelosNomes(nomes, (x) => x)}), que não entra no estoque por foto: precisa da chave da nota, das fotos do lacre e do rótulo, do lote e das duas pessoas que ` +
  'abriram a caixa. ' +
  (recebePedido(n)
    ? 'O pedido se recebe na tela Estoque › Pedidos.'
    : 'A nota inteira se lança na tela Estoque › Recebimento. Só se a pessoa disser que a bebida não vai para o estoque, use documento_em_andamento, acao alterar, com a linha dela como fora: o resto segue por aqui.');
