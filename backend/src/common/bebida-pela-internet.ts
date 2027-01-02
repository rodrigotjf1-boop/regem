import { dataNoFusoDaLoja, somarDias } from './data';

// A BEBIDA ALCOÓLICA PELA INTERNET (fase AP4 de "A loja certa em todos os aplicativos"; protótipo `mockups/regem-lojas-nos-aplicativos.html`, AP-12 e
// AP-13): a partir de 18/03/2027, vender pela internet pede conferir a idade de verdade. O presidente escolhe antes, com o PIN, o que a loja faz.
//
// A DATA MORA AQUI, e em nenhum outro lugar. O dia é o do relógio da LOJA: a de Manaus vira uma hora depois da de São Paulo.
//
// Só o CARDÁPIO DIGITAL (com o atendente, que vende por ele) muda. O salão, o balcão, a mesa, o totem, o iFood e a 99 seguem como sempre. Sem
// escolha, nada sai sozinho; e a bebida de que ninguém disse se tem álcool nunca é tratada como "não tem": ela aparece em "Falta marcar".

/** O último dia em que o cardápio digital vende bebida alcoólica como hoje. */
export const ULTIMO_DIA_DA_BEBIDA = '2027-03-17';
/** O primeiro dia da regra. */
export const DIA_DA_REGRA_DA_BEBIDA = somarDias(ULTIMO_DIA_DA_BEBIDA, 1);
/** O último dia como se escreve: "17/03/2027". */
export const ULTIMO_DIA_ESCRITO = ULTIMO_DIA_DA_BEBIDA.split('-').reverse().join('/');

/** A regra já vale nesta loja? Pelo relógio dela: 17/03 às 23:59 ainda não, 18/03 às 00:00 já. */
export const aRegraDaBebidaVale = (agora: Date, fuso: string | null): boolean => dataNoFusoDaLoja(agora, fuso) >= DIA_DA_REGRA_DA_BEBIDA;

/** Quantos dias faltam até o último dia, pelo relógio da loja. Zero no próprio dia; negativo depois. */
export function diasAteOUltimoDia(agora: Date, fuso: string | null): number {
  const meioDia = (d: string) => Date.parse(`${d}T12:00:00Z`);
  return Math.round((meioDia(ULTIMO_DIA_DA_BEBIDA) - meioDia(dataNoFusoDaLoja(agora, fuso))) / 86_400_000);
}

/** O que o presidente pode escolher: tirar do cardápio digital, deixar só para retirar na loja, ou seguir vendendo com o risco escrito. */
export const ESCOLHAS_DA_BEBIDA = ['tirar', 'retirada', 'seguir'] as const;
export type EscolhaDaBebida = (typeof ESCOLHAS_DA_BEBIDA)[number];
export const lerEscolha = (v: unknown): EscolhaDaBebida | null => ESCOLHAS_DA_BEBIDA.find((e) => e === v) ?? null;

/** Como o cardápio digital trata a bebida agora: vende como sempre, só para retirar na loja, ou não vende. */
export type BebidaNoCardapio = 'vende' | 'so_retirada' | 'fora';
export function bebidaNoCardapio(escolha: EscolhaDaBebida | null, agora: Date, fuso: string | null): BebidaNoCardapio {
  if (!escolha || escolha === 'seguir' || !aRegraDaBebidaVale(agora, fuso)) return 'vende';
  return escolha === 'tirar' ? 'fora' : 'so_retirada';
}

// ─── Que produto é bebida alcoólica ─────────────────────────────────────────

/**
 * 'sim': é bebida alcoólica. 'nao': não é (não tem álcool, ou é comida com álcool: o molho bourbon não tira o hambúrguer do ar).
 * 'falta': parece, e ninguém disse. Nada decide por ela.
 */
export type EhBebidaAlcoolica = 'sim' | 'nao' | 'falta';

export const semAcentoMinusculo = (t: unknown): string =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
const normal = semAcentoMinusculo;

/** O nome, a categoria ou o código fiscal da bebida. É a PERGUNTA, e nunca a marca. */
const BEBIDA =
  /\b(?:cervej(?:as?|inhas?)|brejas?|chopp?s?|chopes?|vinhos?|vodkas?|vodcas?|whisk(?:y|ey|ies)|uisques?|gins?|rum|tequilas?|cachacas?|pingas?|caipi(?:rinhas?|vodkas?|vodcas?|roskas?|roscas?|frutas?|sake|saque)|licor(?:es)?|espumantes?|champ(?:anhe|agne)|prosecco|lambrusco|sidras?|heineken|brahma|skol|budweiser|stella|amstel|spaten|eisenbahn|itaipava|corona|smirnoff|catuaba|corote|jurupinga|malzbier|ipa|pale ale|pilsen|lager|weiss|puro malte|sake|saque|vermute|conhaque|bourbon|campari|aperol|spritz|mojito|negroni|margaritas?|sangria|clericot|quentao|daiquiri|moscow mule|cuba libre|amarula|baileys|jagermeister|drinks?|drinques?|coquetel|coqueteis|batidas? de|bebidas? alcoolicas?)\b/g;
/** O grupo do cardápio que só tem bebida com álcool. "Bebidas" sozinho não diz: lá moram o suco e o refrigerante. */
const GRUPO_DE_BEBIDA = /\b(?:cervejas?|chopp?s?|chopes?|vinhos?|drinks?|drinques?|coquetel|coqueteis|destilados?|alcoolic[ao]s?|caipirinhas?|espumantes?|whisk(?:y|ey)|gins?|licores|batidas?)\b/;
/** Diz que não tem, no próprio nome. */
const DIZ_QUE_NAO_TEM = /\b(?:sem|zero|livre de|0) alcool\b|\balcool zero\b|\b0[,.]0+(?!\d)|\bnao alcoolic[oa]s?\b|\bsem alcoolicas?\b/;
/** O que é de comer. A primeira palavra é a que manda: "frango na cerveja" é frango, "balde de cerveja com batata" é cerveja. */
export const COMIDA =
  /\b(?:hambur(?:guer|gueres|gers?)|burg(?:er|ers|uer|uers)|smash|lanches?|sanduiches?|x[- ]?(?:tudo|bacon|burger|burguer|salada|egg|frango)|hot ?dogs?|frangos?|carnes?|costel(?:a|as|inha|inhas)|picanhas?|files?|bifes?|steaks?|asinhas?|wings|nuggets|pernil|lombo|cordeiro|porcos?|linguicas?|salsichas?|peixes?|camar(?:ao|oes)|salmao|polvo|moquecas?|ensopados?|cozidos?|estrogonofes?|strogonoffs?|risotos?|massas?|macarrao|espaguete|penne|nhoque|lasanhas?|pizzas?|calzones?|esfih?as?|pasteis|pastel|coxinhas?|espetinhos?|porcao|porcoes|batatas?(?: fritas?)?|paes|pao|queijos?|fondues?|saladas?|sopas?|caldos?|molhos?|caldas?|recheios?|geleias?|vinagres?|temperos?|marinadas?|bolos?|tortas?|pudins?|pudim|mousses?|brownies?|brigadeiros?|bombo(?:m|ns)|trufas?|chocolates?|sorvetes?|sundaes?|picoles?|gelatos?|petit gateau|sobremesas?|pratos?|marmitas?|copos?|tacas? de vidro|abridor(?:es)?)\b/;
/** Entre a comida e a bebida: "com", "e", "+" e o nome que começa por "combo" podem dizer as duas coisas, e aí alguém responde. O resto é ingrediente. */
const PODE_VIR_JUNTO = /[+&,]|\b(?:com|e|mais|combo|kit|promo(?:cao)?)\b/;
/** Depois do molho, do recheio e do copo, a bebida é sempre ingrediente ou enfeite do nome. */
const DEPOIS_DE_MOLHO = /\b(?:molhos?|reducao|caldas?|recheios?|vinagres?|copos?|marinad[ao]s?|flambad[ao]s?)\b[a-z ]*$/;

/** O que o nome diz sozinho: é bebida, é comida, pode ser as duas coisas, ou não diz nada. */
export function oQueONomeDiz(nome: unknown): 'bebida' | 'comida' | 'as_duas' | null {
  const t = normal(nome);
  const comida = COMIDA.exec(t);
  const bebidas = [...t.matchAll(BEBIDA)];
  if (!bebidas.length) return comida ? 'comida' : null;
  if (!comida || bebidas[0].index < comida.index) return 'bebida';
  // A comida vem antes. Se TODA bebida do nome entra como ingrediente dela, é comida; senão, o nome pode estar dizendo as duas.
  return bebidas.every((b) => !PODE_VIR_JUNTO.test(t.slice(0, b.index)) || DEPOIS_DE_MOLHO.test(t.slice(0, b.index))) ? 'comida' : 'as_duas';
}

/** Os dados do cadastro que dizem o que o produto é. `alcool` é a resposta do prato inteiro (`lerAlergenosDoCardapio`), com os insumos. */
export interface DadosDaBebida {
  nome: unknown;
  /** O nome da categoria no cardápio. */
  grupo?: unknown;
  ncm?: string | null;
  alcool: 'sim' | 'nao' | null;
  /** `produto.bebida_alcoolica` (mig 666): o que a pessoa respondeu. Nula = ninguém disse. */
  resposta: boolean | null;
}

const doCodigo = (ncm: string | null | undefined): boolean => /^220[3-8]/.test(String(ncm ?? '').replace(/\D/g, ''));

/**
 * É bebida alcoólica? A resposta da pessoa vence. Sem ela, a marca "contém álcool" (mig 628) junto com o que o cadastro diz do produto. E sem a marca,
 * o nome só faz PERGUNTAR ('falta').
 */
export function ehBebidaAlcoolica(d: DadosDaBebida): EhBebidaAlcoolica {
  if (d.resposta !== null) return d.resposta ? 'sim' : 'nao';
  if (d.alcool === 'nao') return 'nao';
  const nome = oQueONomeDiz(d.nome);
  const grupo = GRUPO_DE_BEBIDA.test(normal(d.grupo));
  if (d.alcool === 'sim') {
    if (nome === 'comida') return 'nao';
    if (nome === 'as_duas') return 'falta';
    if (nome === 'bebida' || grupo || doCodigo(d.ncm)) return 'sim';
    return COMIDA.test(normal(d.grupo)) ? 'nao' : 'falta';
  }
  if (DIZ_QUE_NAO_TEM.test(normal(d.nome)) || nome === 'comida') return 'nao';
  return nome !== null || grupo || doCodigo(d.ncm) ? 'falta' : 'nao';
}

/** O que a pessoa respondeu do produto, em Cadastros › Cardápio › "Bebida alcoólica": é bebida com álcool, é comida que leva álcool, ou não tem. */
export const RESPOSTAS_DA_BEBIDA = ['tem', 'comida', 'nao'] as const;
export type RespostaDaBebida = (typeof RESPOSTAS_DA_BEBIDA)[number];
/** A resposta gravada (`produto.bebida_alcoolica`) lida junto com a marca "contém álcool" do prato inteiro. Nulo = ninguém respondeu aqui. */
export const respostaGravada = (resposta: boolean | null, alcool: 'sim' | 'nao' | null): RespostaDaBebida | null =>
  resposta === null ? null : resposta ? 'tem' : alcool === 'sim' ? 'comida' : 'nao';

/** O que a pessoa pediu é uma bebida com álcool? "Uma cerveja" é; "cerveja sem álcool" e "frango na cerveja" não. "Batida" sozinha pode ser de leite. */
export const pedeBebidaAlcoolica = (texto: unknown): boolean => oQueONomeDiz(normal(texto).replace(/\bbatidas?\b/g, ' ')) === 'bebida' && !DIZ_QUE_NAO_TEM.test(normal(texto));

/** Fala de bebida com álcool, mesmo a que não tem: "Cerveja sem álcool" entra na lista da tela como "Sem álcool" quando alguém respondeu. */
export const lembraBebidaAlcoolica = (d: Pick<DadosDaBebida, 'nome' | 'grupo' | 'ncm'>): boolean => {
  const nome = oQueONomeDiz(d.nome);
  return nome === 'bebida' || nome === 'as_duas' || (nome === null && (GRUPO_DE_BEBIDA.test(normal(d.grupo)) || doCodigo(d.ncm)));
};

// ─── O que se escreve ───────────────────────────────────────────────────────

/** O que sai na via do entregador, só no pedido que leva bebida alcoólica. */
export const PEDIR_DOCUMENTO = ['PEDIR DOCUMENTO COM FOTO.', 'Se for menor, não entregue a bebida.'] as const;
/** O que o cliente lê na bebida, no cardápio digital. */
export const AVISO_DA_BEBIDA = 'Só para maiores de 18 anos. Pedimos documento com foto na entrega.';
export const AVISO_DA_BEBIDA_NA_RETIRADA = 'Só para maiores de 18 anos, e só para retirar na loja, com documento com foto.';
/** O que ele lê quando a bebida saiu do cardápio digital. */
export const BEBIDA_SO_NA_LOJA = 'Só na loja, para maiores de 18 anos.';

const juntar = (l: readonly string[]) => (l.length <= 1 ? l.join('') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`);
/** A recusa do fechamento, para quem estava com a bebida na sacola quando a regra virou. Também é o que o atendente recebe. */
export function recusaDaBebida(como: Exclude<BebidaNoCardapio, 'vende'>, nomes: readonly string[]): string {
  const quais = juntar([...new Set(nomes)]);
  return como === 'fora'
    ? `${quais}: bebida alcoólica é só na loja, para maiores de 18 anos. Tire do pedido para continuar.`
    : `${quais}: bebida alcoólica é só para retirar na loja, com documento com foto. Tire do pedido ou escolha retirar.`;
}

/**
 * O que o atendente precisa saber, na loja que escolheu e só depois da data. Vai no contexto da conversa: as instruções fixas não mudam. Diz o que
 * falar e o que nunca escrever, porque a bebida existe na loja e não acabou.
 */
export function bebidaParaOAtendente(como: BebidaNoCardapio): string {
  if (como === 'vende') return '';
  const comeco = 'BEBIDA ALCOÓLICA (cerveja, chope, vinho, drinque, destilado), regra desta loja: ';
  const nunca =
    'Nunca escreva que ela acabou, que está em falta, que a loja não tem, que volta mais tarde, nem mande o link do cardápio para comprar a bebida. ' +
    'Não ponha a bebida como observação nem como brinde.';
  return como === 'fora'
    ? `${comeco}ela é vendida só na loja, para maiores de 18 anos; por aqui e pelo cardápio digital, não. Se o cliente pedir, diga com as suas palavras que ` +
        `a bebida é só na loja e que você monta o resto do pedido, e siga com o resto. Não a ofereça. ${nunca}`
    : `${comeco}por aqui e pelo cardápio digital, só para RETIRAR na loja, por maior de 18 anos, com documento com foto. No pedido de entrega ela não ` +
        `entra: diga isso, e ofereça retirar ou montar o resto para entregar. ${nunca}`;
}
