import { bebidaParaOAtendente, pedeBebidaAlcoolica, type BebidaNoCardapio } from '../../common/bebida-pela-internet';
import { acharProduto } from './robo-pedido';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A BEBIDA ALCOÓLICA E O ATENDENTE (AP4): na loja que tirou a bebida da internet, ela some do cardápio digital, que é por onde o atendente
// procura. Sem o motivo, ele diria que acabou ou inventaria outro (V131, ERR-1537). Aqui sai o motivo, para a resposta de cada ferramenta.

interface NoMenu {
  como: BebidaNoCardapio;
  fora: { id: string; nome: string }[];
}
const doMenu = (menu: any): NoMenu => ({ como: menu?.robo?.bebida?.como ?? 'vende', fora: Array.isArray(menu?.robo?.bebida?.fora) ? menu.robo.bebida.fora : [] });

const SEM_OUTRO = 'Diga isso ao cliente com as suas palavras, sem acrescentar outro motivo, e siga com o resto do pedido.';
export const BEBIDA_SO_NA_LOJA_AO_ATENDENTE = `Bebida alcoólica, nesta loja, é vendida só na loja, para maiores de 18 anos: por aqui e pelo cardápio digital, não. ${SEM_OUTRO}`;
export const BEBIDA_SO_PARA_RETIRAR_AO_ATENDENTE = `Bebida alcoólica, por aqui, só para RETIRAR na loja, por maior de 18 anos, com documento com foto. No pedido de entrega ela não entra. ${SEM_OUTRO}`;

/** O produto que não está no cardápio é uma bebida que saiu dele? Pelo nome da que saiu, ou por ser nome de bebida ("uma cerveja"). */
export function motivoDaBebida(menu: any, pedido: unknown): string | null {
  const { como, fora } = doMenu(menu);
  if (como !== 'fora') return null;
  const achado = acharProduto({ produtos: fora }, pedido);
  return achado.ok || achado.motivo !== 'nenhum' || pedeBebidaAlcoolica(pedido) ? BEBIDA_SO_NA_LOJA_AO_ATENDENTE : null;
}

/** A bebida que saiu do cardápio digital, pelo id: a que ficou no pedido em montagem, ou a do pedido já feito. */
export const bebidaQueSaiu = (menu: any, produtoId: string | null | undefined): { id: string; nome: string } | null =>
  (produtoId && doMenu(menu).fora.find((b) => b.id === produtoId)) || null;

/** Este produto do menu é bebida que, agora, só sai para quem retira na loja? */
export const soParaRetirar = (produto: any): boolean => produto?.bebidaAlcoolica?.soRetirada === true;

/** A linha para o contexto da conversa e para a busca, na loja que escolheu e só depois da data; vazia no resto. */
export const linhaDaBebida = (menu: any): string => bebidaParaOAtendente(doMenu(menu).como);

/** Na busca do cardápio: a linha vai junto quando o cliente perguntou de bebida. */
export const bebidaNaBusca = (menu: any, busca: string): string => (motivoDaBebida(menu, busca) || pedeBebidaAlcoolica(busca) ? linhaDaBebida(menu) : '');
