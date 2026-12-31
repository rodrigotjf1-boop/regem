import { fraseEmVolta, IDEIA_SEM_PRESSA, LEI_DA_PRESSA, promessasDePressa, semAcento } from '../../common/texto-que-promete-pressa';
import { diaCurto } from '../avaliacoes-resposta/avaliacoes.comum';

// O QUE A LEI NÃO DEIXA NUMA CAMPANHA (CV-8; protótipo `mockups/regem-campanhas-e-vagas.html`). Regra fixa, sem banco e sem IA: a IA pode
// escrever o texto, e quem segura é esta lista. Cada regra traz a norma, o endereço e o dia em que foi lida, o trecho, o motivo e um texto
// que dá para mandar. Dois níveis:
//
//  • `segura`  a mensagem não sai assim;
//  • `avisa`   pode estar certa e a regra não tem como saber ("o sorteio da igreja vizinha", "só hoje"): passa, e a tela diz o que conferir.
//
// Na dúvida, avisa. A frase que promete pressa tem uma regra só no Regem, a de `common/texto-que-promete-pressa.ts`, e aqui ela só é lida.

export type RegraDaLei = 'sorteio' | 'pressa' | 'avaliacao' | 'bebida' | 'ultima_chance';
export type NormaLida = { nome: string; url: string; lidaEm: string };
export type AchadoDaLei = { regra: RegraDaLei; nivel: 'segura' | 'avisa'; trecho: string; motivo: string; troca: string; como: string; lei: NormaLida };

const LIDA_EM = '2026-12-30';
export const NORMAS: Readonly<Record<RegraDaLei, NormaLida>> = {
  sorteio: { nome: 'Lei 5.768/1971, art. 1º', url: 'https://www.planalto.gov.br/ccivil_03/leis/l5768.htm', lidaEm: LIDA_EM },
  pressa: LEI_DA_PRESSA,
  avaliacao: { nome: 'Google, regras das avaliações', url: 'https://support.google.com/contributionpolicy/answer/7400114', lidaEm: LIDA_EM },
  bebida: { nome: 'WhatsApp, regras para empresas', url: 'https://whatsappbusiness.com/pt-br/policy/', lidaEm: LIDA_EM },
  ultima_chance: { nome: 'Código de Defesa do Consumidor, art. 37', url: 'https://www.planalto.gov.br/ccivil_03/leis/l8078compilado.htm', lidaEm: LIDA_EM },
};

/** O que se sabe da campanha além do texto. Nada aqui é obrigatório: o que falta não vira acusação. */
export type FatosDaCampanha = {
  /** O dia em que a mensagem sai. */
  saiEm?: string | null;
  /** Até quando vale a oferta: o fim da promoção ou do cupom. Nulo: não se sabe, ou não tem fim. */
  ofertaAte?: string | null;
  /** O produto da campanha tem álcool, mesmo que o texto não diga. */
  produtoComAlcool?: boolean;
};

/** Um padrão feito de pedaços: cada um é uma expressão de verdade, e não um texto. */
const junta = (...partes: RegExp[]): RegExp => new RegExp(partes.map((p) => p.source).join(''));
/** Uma delas. */
const umaDe = (...opcoes: RegExp[]): RegExp => new RegExp('(?:' + opcoes.map((o) => o.source).join('|') + ')');
const emTodas = (r: RegExp): RegExp => new RegExp(r.source, 'g');
/** O que liga uma coisa à outra dentro da mesma frase. */
const NA_FRASE = /[^\n.!?]{0,60}?/;
type Trecho = { de: number; ate: number };
const achar = (t: string, regras: readonly RegExp[]): Trecho | null =>
  regras
    .flatMap((r) => {
      const m = r.exec(t);
      return m ? [{ de: m.index, ate: m.index + m[0].length }] : [];
    })
    .sort((a, b) => a.de - b.de || b.ate - a.ate)[0] ?? null;
/** Apaga o que não conta sem mudar o lugar do resto: a posição achada é a do texto da pessoa. */
const apagar = (t: string, regras: readonly RegExp[]): string => regras.reduce((r, re) => r.replace(emTodas(re), (m) => ' '.repeat(m.length)), t);

// ─── sorteio, rifa e vale-brinde ─────────────────────────────────────────

const SORTEIO = /(?:sorteios?|rifas?|vales?[- ]brindes?)\b/;
/** "Não é sorteio, todo mundo ganha" e "ganha sem sorteio". */
const NAO_E_SORTEIO = [junta(/\b(?:nao\s+(?:e|tem|precisa\s+de)|nada\s+de|sem)\s+(?:\w+\s+)?/, SORTEIO)];
/** Com o certificado da autorização escrito, a promoção é a autorizada. */
const COM_AUTORIZACAO = /\bcertificad\w*\s+(?:de\s+autorizacao\s+)?(?:n[o.º°]*\s*)?(?:(?:secap|spa|scpc|srm|caixa|mf|me)\b[^\n]{0,20})?\d{2}\.?\d{3,}/;
const OFERECE_SORTEIO: readonly RegExp[] = [
  // "Concorra a um ano de lanche", "e já está concorrendo a uma TV". "Nada para concorrer com o nosso lanche" não é sorteio.
  /\bconcorr(?:am?|e|em|er|endo|eras?)\b(?=\s+(?:a|ao|aos|as)\b)/,
  /\bconcorram?\b(?!\s+com\b)/,
  /\b(?:vou|vamos|vai|iremos|estamos)\s+(?:sortear|sorteando|rifar|rifando)\b/,
  /\b(?:sorteamos|sortearemos|rifamos)\b/,
  /\b(?:sera|serao)\s+sortead[oa]s?\b/,
  junta(/\b(?:particip\w+|entr(?:e|a|ar|ando)\s+n[oa]s?|cadastr\w+|inscrev\w+|cupo(?:m|ns)|numeros?\s+da\s+sorte|ganh\w+)\b/, NA_FRASE, /\b/, SORTEIO),
  junta(/\b(?:noss[oa]s?|grande|super|mega)\s+(?:\w+\s+)?/, SORTEIO),
  junta(/\b/, SORTEIO, /\s+(?:de\s+)?(?:um|uma|uns|umas|\d+)\b/),
  junta(/\b/, SORTEIO, NA_FRASE, /\b(?:quem\s+(?:ped|compr|gast)\w+|entre\s+(?:os|as|noss|quem)|para\s+(?:os\s+)?clientes|a\s+cada\s+(?:pedido|compra))/),
  junta(/\b(?:pedi\w*|peca|compr\w+)\b/, NA_FRASE, /\b/, SORTEIO),
  /\bvales?[- ]brindes?\b/,
];
const FALA_EM_SORTEIO: readonly RegExp[] = [junta(/\b/, SORTEIO), /\bsorte(?:ar|ado|ada|ados|adas)\b/];

// ─── brinde em troca de avaliação ────────────────────────────────────────

/** Onde a loja recebe nota. "Dê a nota ao caixa" é a do pedido, e não a da loja. */
const ONDE_SE_AVALIA = /(?:n[oa]s?\s+)?(?:google|ifood|maps|99|app|apps|aplicativos?|loja)\b/;
/** "Dê" sem o acento fica igual ao "de" de "na compra de 5 esfihas": o verbo entra aqui marcado, e o "de" solto só conta com as estrelas depois. */
const marcarOVerbo = (texto: string): string => texto.replace(/(?<![\p{L}\d])d[êá](?![\p{L}\d])/giu, 'd_');
const NOTA_CHEIA = /nota\s+(?:5|cinco|10|dez|maxima)\b/;
const AVALIAR = umaDe(
  /avali(?:e|em|a|ar|ando)\b/, /quem\s+avali(?:ar|a|e)\b/,
  // "Deixe a sua avaliação", "deixe 5 estrelas", "deixe a sua nota no Google".
  junta(/(?:deix|escrev|faz|faca|fac|mand)\w*\s+(?:\w+\s+){0,3}?/, umaDe(/avaliac(?:ao|oes)\b/, /estrelas\b/, /reviews?\b/, NOTA_CHEIA, junta(/(?:nota|comentario)\s+/, ONDE_SE_AVALIA))),
  // "Dê 5 estrelas", "quem der nota 5", "dê uma nota no iFood".
  junta(
    /(?:d_|der|derem|dar|dando)\s+(?:(?:5|cinco|as?|umas?|suas?|nossas?)\s+){0,3}?/,
    umaDe(/estrelas\b/, NOTA_CHEIA, /nota\s+(?:para|pra)\s+(?:a\s+)?(?:gente|loja|nos)\b/, junta(/nota\s+/, ONDE_SE_AVALIA)),
  ),
  // Escrito sem o acento, no começo da frase: "De 5 estrelas no Google e ganhe".
  /(?<=(?:^|[.!?\n])\s*)de\s+(?:5|cinco)\s+estrelas\s+n[oa]s?\b/,
);
const RECOMPENSA = /\b(?:ganh\w+|receb(?:a|am|e|em|er)|lev[ae]\w*|brindes?|descontos?|gratis|de\s+graca|cupo(?:m|ns)|cashback|mimos?|presentes?|premios?)\b/;
const TROCA_AVALIACAO: readonly RegExp[] = [
  junta(/\b/, AVALIAR, NA_FRASE, RECOMPENSA),
  junta(RECOMPENSA, NA_FRASE, /\b(?:ao|para\s+quem|pra\s+quem|se\s+(?:voce\s+)?|quando|em\s+troca\s+d[eao]|por)\s*(?:\w+\s+){0,2}?/, AVALIAR),
  junta(RECOMPENSA, NA_FRASE, /\b(?:em\s+troca\s+d[eao]|por|pel[ao])\s+(?:\w+\s+){0,2}?avaliac(?:ao|oes)\b/),
];
/** Em duas frases ("Avalie no Google! Ganhe 10% hoje"), pode ser uma coisa e outra, e não uma troca. */
const AVALIACAO_PERTO_DE_PREMIO: readonly RegExp[] = [junta(/\b/, AVALIAR, /[^\n]{0,60}?\b(?:ganh[ae]\w*|receba\w*|leve)\b/)];

// ─── bebida, só para maior de 18 ─────────────────────────────────────────

const BEBIDA = umaDe(
  /\b(?:chopp?s?|chopes?|cervejas?|cervejinhas?|caipir(?:inha|oska|issima|iroska)s?|vinhos?|espumantes?|proseccos?|champ(?:anhe|agne)s?|drinks?|drinques?|gin|gim|vodkas?)\b/,
  /\b(?:whisk(?:y|ey|ies)|uisques?|cachacas?|cachacinhas?|tequilas?|rum|licor(?:es)?|aperol|spritz|mojitos?|sangrias?|quentao|destilad[oa]s?|long\s*necks?|litrao)\b/,
  /\b(?:bebidas?\s+alcoolicas?|open\s+bar)\b/,
);
const NAO_E_BEBIDA: readonly RegExp[] = [
  // "Chope sem álcool", "cerveja zero", "cerveja 0,0%".
  junta(BEBIDA, /\s+(?:\w+\s+){0,2}?(?:sem\s+alcool|zero(?:\s+alcool)?\b|0[,.]0\s*%?)/),
  // O tamanho da garrafa também é o do refrigerante: "guaraná litrão", "Coca long neck".
  junta(/\b(?:refri|refrigerantes?|coca(?:\s*-?\s*cola)?|guarana|pepsi|fanta|sprite|soda|tubaina|agua|suco|cha|mate|energetico)\s+(?:\w+\s+){0,2}?/, /(?:long\s*necks?|litrao)\b/),
  // A comida feita com ela: "costela na cerveja", "molho de vinho", "vinagre de vinho".
  junta(
    /\b(?:molho|tempero|costel\w+|frango|linguica|carne|pao|massa|empanad\w+|marinad\w+|cozid\w+|assad\w+|reducao|risoto|vinagre|joelho|camarao|mexilh\w+|lula|bife|file|cebola|flambad\w+)\s+/,
    /(?:\w+\s+){0,2}?(?:de|do|da|na|no|ao|com|em)\s+/, BEBIDA,
  ),
];
export const SO_PARA_MAIORES = 'Só para maiores de 18 anos.';
const DIZ_A_IDADE = /\b(?:maior(?:es)?\s+de\s+(?:18|dezoito)|18\s*\+|\+\s*18|(?:18|dezoito)\s+anos\s+ou\s+mais)/;

/** "Saquê" se acha com o acento: sem ele, é o saque do banco. */
function acharBebida(texto: string): Trecho | null {
  const saque = /saquês?/i.exec(texto);
  return achar(apagar(semAcento(texto), NAO_E_BEBIDA), [BEBIDA]) ?? (saque && { de: saque.index, ate: saque.index + saque[0].length });
}
/** A campanha fala de bebida alcoólica? Vale também quando o produto dela tem álcool e o texto não diz. */
export const falaDeBebida = (texto: string, produtoComAlcool = false): boolean => produtoComAlcool || acharBebida(texto.normalize('NFC')) !== null;

// ─── "última chance" que não é a última ──────────────────────────────────

const SO_HOJE: readonly RegExp[] = [
  /\b(?:so|somente|apenas)\s+(?:por\s+)?hoje\b/, /\b(?:e|vale)\s+so\s+hoje\b/, /\b(?:acaba|termina|encerra)\s+hoje\b/, /\bultim[ao]\s+(?:chance|dia|oportunidade)\b/, /\bultimas\s+horas\b/,
];

/** Tudo o que a lei não deixa neste texto, o que segura primeiro. A mesma regra vale para o texto da pessoa, o do Regem e o da IA. */
export function oQueALeiNaoDeixa(cru: string | null | undefined, fatos: FatosDaCampanha = {}): AchadoDaLei[] {
  const texto = (cru ?? '').normalize('NFC');
  const t = semAcento(texto);
  const achados: AchadoDaLei[] = [];
  const anotar = (regra: RegraDaLei, nivel: 'segura' | 'avisa', trecho: string, motivo: string, troca: string, como: string) =>
    achados.push({ regra, nivel, trecho: trecho.trim(), motivo, troca, como, lei: NORMAS[regra] });
  const pedaco = (x: Trecho) => texto.slice(x.de, x.ate);

  const semNegar = apagar(t, NAO_E_SORTEIO);
  const oferece = COM_AUTORIZACAO.test(t) ? null : achar(semNegar, OFERECE_SORTEIO);
  const fala = achar(semNegar, FALA_EM_SORTEIO);
  if (oferece) {
    anotar('sorteio', 'segura', pedaco(oferece), 'Sorteio pede autorização do governo antes de divulgar, em qualquer meio.',
      'Peça hoje e raspe o seu prêmio. Todo pedido ganha.', 'Use a raspadinha do Clube, em que todo mundo ganha.');
  } else if (fala) {
    anotar('sorteio', 'avisa', pedaco(fala), 'Se o sorteio é da loja, ele pede autorização do governo antes de divulgar.', texto, 'Confira se a autorização já saiu, e escreva o número dela na mensagem.');
  }

  for (const p of promessasDePressa(texto))
    anotar('pressa', 'segura', p.trecho,
      p.motivo === 'atraso' ? 'A lei proíbe estimular a pressa de quem entrega de moto.' : 'Disputa e prêmio por número de entregas são proibidos: fazem o entregador correr.',
      p.motivo === 'atraso' ? 'Acompanhe a entrega pelo mapa e saiba a hora que chega.' : IDEIA_SEM_PRESSA, 'Prometa informação, e não velocidade.');

  const comOVerbo = semAcento(marcarOVerbo(texto));
  const troca = achar(comOVerbo, TROCA_AVALIACAO);
  if (troca) {
    anotar('avaliacao', 'segura', fraseEmVolta(texto, troca.de, troca.ate), 'O Google proíbe dar qualquer coisa em troca de avaliação, e pode tirar as notas da loja.',
      'Gostou? Conte como foi no Google.', 'Peça a nota sem oferecer nada em troca.');
  } else {
    const perto = achar(comOVerbo, AVALIACAO_PERTO_DE_PREMIO);
    if (perto) anotar('avaliacao', 'avisa', pedaco(perto), 'O Google proíbe dar qualquer coisa em troca de avaliação.', texto, 'Confira se o prêmio não depende da nota.');
  }

  const bebida = falaDeBebida(texto, fatos.produtoComAlcool) && !DIZ_A_IDADE.test(t);
  if (bebida) {
    const x = acharBebida(texto);
    anotar('bebida', 'segura', x ? pedaco(x) : '', 'No WhatsApp, propaganda de bebida é só para maior de 18 anos.',
      `${texto.trim()}${/[.!?]$/.test(texto.trim()) ? '' : '.'} ${SO_PARA_MAIORES}`, 'Mandar só a quem disse que tem 18 anos ou mais.');
  }

  const hoje = achar(t, SO_HOJE);
  if (hoje) {
    // Só se segura o que o próprio cadastro desmente: a promoção que continua depois do dia em que a mensagem sai.
    const segue = !!fatos.ofertaAte && !!fatos.saiEm && fatos.ofertaAte > fatos.saiEm;
    anotar('ultima_chance', segue ? 'segura' : 'avisa', pedaco(hoje),
      segue ? `A oferta continua até ${diaCurto(fatos.ofertaAte!)}, então não acaba nesse dia. Pressa que não existe é propaganda enganosa.` : 'Só vale escrever se for verdade: pressa que não existe é propaganda enganosa.',
      segue ? `${texto.slice(0, hoje.de)}Até ${diaCurto(fatos.ofertaAte!)}${texto.slice(hoje.ate)}` : texto, 'Diga até quando a oferta vale de verdade.');
  }
  return achados.sort((a, b) => Number(a.nivel === 'avisa') - Number(b.nivel === 'avisa'));
}

/** O que segura a mensagem: o primeiro motivo é o que a tela mostra. */
export const oQueSegura = (texto: string | null | undefined, fatos: FatosDaCampanha = {}): AchadoDaLei[] => oQueALeiNaoDeixa(texto, fatos).filter((a) => a.nivel === 'segura');
