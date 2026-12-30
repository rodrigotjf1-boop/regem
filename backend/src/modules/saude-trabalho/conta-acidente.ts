// CONTA QUE ALGUÉM SE MACHUCOU? (fase SS4) O que se escreve ao Mister nessa hora é dado de saúde: fica na conversa de quem escreveu e, com o toque
// dela, na ficha do caso. Não vira anotação da memória, exemplo do que ele aprendeu nem lembrança de conversa antiga: quem guarda texto pergunta
// aqui antes.
//
// Na dúvida conta: uma anotação a menos não faz falta. Mas o que é de todo dia numa loja não é acidente: "o cupom caiu", "cortar o pão", "a mão de
// obra", "bati o olho na nota", "queimou a resistência da fritadeira", "o tomate veio machucado".

const simples = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\S\n]+/g, ' ');

const r = String.raw;
const CORPO =
  r`(?:maos?|dedos?|dedao|(?:ante)?bracos?|pes?|pernas?|joelhos?|tornozelos?|canelas?|coxas?|cabeca|rosto|cara|testa|olhos?|nariz|boca|queixo|dentes?|orelhas?|pescoco|ombros?|cotovelos?|pulsos?|punhos?|costas|coluna|barriga|quadril|unhas?|costelas?)`;
/** "Mão de obra", "pé da mesa", "barriga de porco": a palavra é do corpo, e quem fala dela não está falando de gente. */
const DE_GENTE =
  r`\b(?! de obra)(?! d[aeo]s? (?:porco|boi|vaca|frangos?|galinha|peru|pato|cordeiro|carneiro|cabrito|leitao|peixe|camarao|polvo|mesas?|cadeiras?|bancos?|bancada|balcao|estante|prateleira|geladeira|freezer|fogao|forno|fritadeira|maquina|armario|suporte|alho|cebola|alface|couve|moleque|sogra|pagina|fila|loja|semana|mes)\b)`;
const PARTE = `${CORPO}${DE_GENTE}`;
/** Até uma palavra no meio: "as duas mãos", "a ponta do dedo". */
const A_PARTE = r`(?:com )?(?:n?[ao]s?|umas?|um|uns|meus?|minhas?|seus?|suas?|dois|duas) (?:(?:ponta d[ao]|palma da|parte d[ao]|\w+) )?${PARTE}`;

/** O que machuca, já acontecido. "Se cortar o pão antes, ele seca" é outra coisa. */
const AR = r`(?:queim|machuc|machuqu|cort|espet|escald|ral|arranc|arranqu|esmag|amass|quebr|arranh|esfol|fur|enrosc|enrosqu|lesion|pren[ds]|bat|torc|fer)`;
const PASSADO = r`(?:ou|ei|aram|amos|eu|i|eram|emos|iu|iram|imos)`;
const FEITO = r`(?:ad|id)[oa]s?`;

const COISA_QUE_CAI = r`(?:lanches?|pedidos?|bag|caixas?|bolsa|mochila|encomenda|marmitas?|comida|refrigerantes?|bebidas?|garrafas?|copos?|placa|peca|celular|sacola|pizzas?|pacotes?|produtos?|mercadoria|vendas?|movimento|faturamento|lucro|precos?|ticket|dolar)`;
const COMIDA = r`(?:tomates?|frutas?|bananas?|mangas?|mamao|mamoes|alfaces?|abacates?|abacaxis?|morangos?|macas?|peras?|uvas?|limoes|limao|legumes?|verduras?|folhas|hortifruti|batatas?|cebolas?|caixas?|mercadorias?|produtos?|embalagens|embalagem|latas?)`;
const semAntes = (coisas: string): string => r`(?<!\b${coisas} (?:[\w,]+ ){0,4})`;

const CONTA: readonly RegExp[] = [
  // "Queimou a mão", "cortei o dedo", "bateu com a cabeça", "quebrou um dente". Bater o olho na nota é ler depressa.
  new RegExp(r`\b(?!bat(?:eu|i|eram|emos) os? olhos?\b)${AR}${PASSADO} ${A_PARTE}`),
  // "Está com a mão queimada". A mesa também tem pé quebrado.
  new RegExp(r`${semAntes(r`(?:mesas?|cadeiras?|bancos?|banquetas?|bancada|estante|suporte|fogao|geladeira|freezer)`)}\b${PARTE} (?:(?:esta|ta|ficou|todo|toda|muito|bem) ){0,2}${AR}${FEITO}\b`),
  // "Se queimou na chapa", "me cortei". Em "se cortaram a luz", quem fala não sabe se cortaram.
  /\b(?:se|me|nos) (?:queim(?:ou|ei|aram|amos)|cort(?:ou|ei|aram|amos)|machuc(?:ou|aram|amos)|machuquei|escald(?:ou|ei|aram)|acident(?:ou|ei|aram)|lesion(?:ou|ei|aram)|fer(?:iu|i|iram|imos)|furou|furei|espetou|espetei)\b(?! [ao]s? )/,
  /\b(?:queimou|cortou|machucou|escaldou|acidentou|feriu)-se\b/,
  new RegExp(r`${semAntes(COMIDA)}\b(?:machucad[oa]s?|ferid[oa]s?|ferimentos?)\b`),
  // O acidente que se quer evitar ainda não aconteceu, e "por acidente" é sem querer.
  /(?<!\b(?:por|sem|sem nenhum|evitar|evita|evitando|contra|risco de|riscos de|causar|causa|prevenir|prevencao de|prevencao a) )\bacident(?:es?|ad[oa]s?)\b/,
  /\b(?:atropel(?:ou|ad[oa]s?|aram|amento)|eletrocut\w+|desmai(?:ou|ei|aram|ad[oa]))\b|\bpass(?:ou|ei|aram|ando) mal\b/,
  // As quedas. Venda também leva tombo, e lanche também cai da moto.
  new RegExp(r`${semAntes(COISA_QUE_CAI)}\b(?:lev|tom)(?:ou|ei|aram) (?:(?:um|uma|o|aquele|aquela|maior) ){0,2}(?:tombo|queda|escorregao|pancada|choque(?! termico))\b`),
  new RegExp(r`${semAntes(COISA_QUE_CAI)}\b(?:caiu|cai|cairam|caimos) (?:d[ae] (?:escada|motos?|bicicleta|bike|laje|costas|cara)|do (?:telhado|banco|mezanino|degrau)|com a (?:moto|bike|bicicleta))\b`),
  /\b(?:escorreg|tropec)(?:ou|uei|ei|aram)\b/,
  /\bbat(?:eu|i|eram) (?:a|de|com a|na|minha) moto\b/,
  // O que caiu em cima de alguém. "Pegou no pé" e "caiu nas minhas costas" são outra coisa.
  new RegExp(r`\b(?:espirr|resping|ping)(?:ou|aram) (?:[\w,]+ ){0,4}(?:n[ao]s?|em cima d[ao]s?) (?:\w+ )?${PARTE}`),
  new RegExp(r`\b(?:caiu|cairam|virou|derramou|entornou) (?:[\w,]+ ){0,4}(?:n[ao]s?|em cima d[ao]s?) (?:\w+ )?(?:dedos?|pes?|bracos?|pernas?|cabeca|rosto|olhos?|joelhos?)${DE_GENTE}`),
  /\bpegou (?:n?[ao]s?) (?:dedos?|bracos?|cabelos?|rosto|olhos?) (?:d[aeo]|del[ae])\b/,
  // Quem foi atendido: a loja também entrega no hospital, e aí não é de ninguém dela que se fala.
  /\b(?:foi|fui|fomos|foram|lev(?:ei|ou|amos|aram|ando)|corr(?:eu|i|emos|eram)|esta|ta|ficou|internad[oa]|atendid[oa]|socorrid[oa]) (?:[\w,]+ ){0,4}(?:n[ao]|pr[ao]|para [ao]|ao|a|pel[ao]) (?:upa|hospital|ps|pronto[- ](?:socorro|atendimento))\b(?! (?:entregar|levar|buscar|deixar|receber|pegar))/,
  /\bcham(?:ei|ou|amos|aram|a|e|ar) (?:[ao] )?(?:samu|ambulancia|resgate|bombeiros)\b/,
];

/** O texto conta que alguém se machucou, passou mal ou foi atendido? */
export function contaUmAcidente(texto: string | null | undefined): boolean {
  const t = simples(String(texto ?? ''));
  return CONTA.some((x) => x.test(t));
}

// ─── Com quem foi ────────────────────────────────────────────────────────────

const CLIENTE = r`\b(?:clientes?|fregues(?:es|as?)?|consumidor(?:es|as?)?)\b`;
/** O que se diz de um cliente de passagem. Outro nome depois de "a" ou "o" já é outra pessoa: "o cliente disse que a bia caiu". */
const DELE =
  r`(?:lanches?|hamburguer(?:es)?|x-\w+|molhos?|maionese|queijo|carne|frango|peixe|batatas?|pao|pizzas?|comida|pratos?|marmitas?|saladas?|sobremesas?|doces?|acai|sorvetes?|sucos?|refrigerantes?|bebidas?|cervejas?|pedidos?|combos?|porcao|porcoes|conta|banheiro|salao|loja|mesa|porta|balcao|cadeira|piso|chao|escada|rampa|fila)`;
const ANTES_DO_CLIENTE = new RegExp(r`${CLIENTE},? (?:(?!viu |viram |vendo )(?:[ao]s? ${DELE},? |(?!(?:[ao]s?|uma?s?|uns|meus?|minhas?|noss[ao]s?) )[\w-]+[,:]? )){0,10}$`);
const DEPOIS_DO_CLIENTE = new RegExp(r`^ (?:(?:aqui|agora|hoje|ontem) )?(?:d[ao]s?|n[ao]s?|uma?s?|uns|[ao]s?|dois|duas) ${CLIENTE}`);
const TEM_CLIENTE = new RegExp(CLIENTE);
/** "Atendendo um cliente, cortei o dedo": quem fala é da loja. Quem "passei mal" pode ser o cliente, com as palavras dele. */
const EU_OU_NOS = /^(?:me|nos|\w+(?:ei|amos|emos|imos)|cai|bati|feri|torci|prendi)\b(?! mal\b)/;

/** Quem se machucou ou passou mal foi só o cliente. Dele não há ficha de acidente, e o que ele comeu é com a segurança dos alimentos. */
export function foiSoComCliente(texto: string | null | undefined): boolean {
  const t = simples(String(texto ?? ''));
  const foram = CONTA.flatMap((x) => [...t.matchAll(new RegExp(x.source, 'g'))]);
  return (
    foram.length > 0 &&
    foram.every(({ 0: dito, index = 0 }) => TEM_CLIENTE.test(dito) || (!EU_OU_NOS.test(dito) && (ANTES_DO_CLIENTE.test(t.slice(0, index)) || DEPOIS_DO_CLIENTE.test(t.slice(index + dito.length)))))
  );
}
