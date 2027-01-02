// A BEBIDA EM NEGRITO na via do delivery (pedido do dono, 02/01/2027: "nas vias delivery que vão com o entregador colocar as bebidas em
// negrito"): é o que se esquece no balcão, porque não sai da cozinha junto com o lanche. Quem diz que é bebida é o NOME impresso, e não o
// cadastro: a maior parte chega como escolha do combo ("+ SPRITE - LATA 350ML"), com o nome que o aplicativo usa, sem categoria nem NCM.
// É só destaque no papel: errar aqui não muda preço, estoque nem regra. A bebida com álcool usa a lista de `bebida-pela-internet.ts`.

import { COMIDA, oQueONomeDiz, semAcentoMinusculo } from './bebida-pela-internet';

const SEM_ALCOOL =
  /\b(?:bebidas?|refri(?:s|g|gerantes?)?|cocas?|pepsi|guarana(?:s|zinho)?|guaravita|guaraviton|sprite|fanta|kuat|sukita|soda|schweppes|citrus|dolly|tubaina|h2oh?|agua(?:s)?(?! d)|tonicas?|sucos?|refrescos?|nectar|del valle|kapo|ades|limonadas?|laranjadas?|maracujada|caldo de cana|cha(?:s)?|mate|matte|ice tea|iced tea|cafes?|cafezinhos?|cappuccinos?|capuccinos?|capuchinos?|espressos?|expressos?|achocolatados?|toddynhos?|energeticos?|energy|monster|red ?bull|isotonicos?|gatorade|powerade|milk ?shakes?|shakes?|vitaminas?|smoothies?|frapes?|frappes?)\b/;
const AGUA_DE_COCO = /\bagua de coco\b/;
/** Entre a comida e a bebida: "com", "e", "+" — o lanche que leva a bebida junto no nome. */
const JUNTO = /[+&,]|\b(?:com|e|mais)\b/;
/** O molho, o recheio e a carne feitos com a bebida: ela é ingrediente. */
const INGREDIENTE = /\b(?:molhos?|reducao|caldas?|recheios?|geleias?|marinad[ao]s?|flambad[ao]s?|sabor)\b[a-z ]*$/;

function onde(t: string): number {
  const coco = AGUA_DE_COCO.exec(t);
  const m = SEM_ALCOOL.exec(t);
  const lugares = [coco?.index, m?.index].filter((i): i is number => i != null);
  return lugares.length ? Math.min(...lugares) : -1;
}

/** O nome é de uma bebida: "SPRITE - LATA 350ML", "2x Coca zero", "Milk shake 500ml morango", "Cerveja". "Frango na cerveja" não é. */
export function ehBebidaNaVia(nome: unknown): boolean {
  const t = semAcentoMinusculo(nome);
  if (oQueONomeDiz(t) === 'bebida') return true;
  const lugar = onde(t);
  if (lugar < 0) return false;
  const comida = COMIDA.exec(t);
  return (!comida || lugar < comida.index) && !INGREDIENTE.test(t.slice(0, lugar));
}

/** O nome é de um lanche que leva a bebida junto, e ela só está escrita ali: "Dois Mr 02 + Batata + 2 Refri Lata". */
export function levaBebidaNoNome(nome: unknown): boolean {
  const t = semAcentoMinusculo(nome);
  if (oQueONomeDiz(t) === 'as_duas') return true;
  const lugar = onde(t);
  if (lugar < 0) return false;
  const antes = t.slice(0, lugar);
  return JUNTO.test(antes) && !INGREDIENTE.test(antes);
}

/** A escolha que TIRA alguma coisa ("sem gelo", "- cebola") não leva bebida nenhuma. */
const TIRA = /^\s*(?:-|sem\b)/i;

/**
 * O que sai em negrito em UM item da via: o nome dele, e cada linha embaixo (o que o combo traz e as escolhas). A escolha do item que já é
 * bebida vai junto (o sabor do suco); o nome do combo só quando a bebida não está em nenhuma linha.
 */
export function bebidasDoItem(nome: unknown, doCombo: readonly string[], escolhas: readonly string[]): { nome: boolean; combo: boolean[]; escolhas: boolean[] } {
  const oItem = ehBebidaNaVia(nome);
  const combo = doCombo.map((c) => ehBebidaNaVia(c));
  const dasEscolhas = escolhas.map((e) => !TIRA.test(e) && (oItem || ehBebidaNaVia(e)));
  const emLinha = combo.some(Boolean) || dasEscolhas.some(Boolean);
  return { nome: oItem || (!emLinha && levaBebidaNoNome(nome)), combo, escolhas: dasEscolhas };
}
