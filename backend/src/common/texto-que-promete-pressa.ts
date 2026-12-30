// O TEXTO QUE PROMETE PRESSA (SST-13 da saúde e segurança do trabalho). A Lei 12.436/2011, art. 1º, proíbe à empresa que tem serviço com
// moto: (I) prêmio por meta de número de entregas; (II) prometer ao consumidor produto ou dispensa de pagamento, se a entrega passar do
// prazo; (III) competição entre motociclistas para aumentar o número de entregas. A multa vai de R$ 300 a R$ 3.000 (art. 2º).
//
// É a ÚNICA regra: a campanha, o cupom, o banner e a frase do cardápio perguntam aqui antes de publicar. Função pura, sem banco e sem IA:
// ela devolve o trecho, e quem decide é o presidente. Dizer quanto tempo leva ("pronto em 40 minutos") pode: o que não pode é prometer algo
// em troca do atraso, nem pôr quem entrega para correr. Os exemplos dos dois lados estão em `texto-que-promete-pressa.spec.ts`.

export const LEI_DA_PRESSA = {
  nome: 'Lei 12.436/2011, art. 1º',
  url: 'https://www.planalto.gov.br/ccivil_03/_ato2011-2014/2011/lei/l12436.htm',
  /** O dia em que o texto foi aberto e lido. */
  lidaEm: '2026-12-29',
} as const;

/** `atraso`: promete algo em troca da entrega fora do prazo. `disputa`: prêmio por número de entregas ou competição entre quem entrega. */
export type MotivoDaPressa = 'atraso' | 'disputa';
export interface PrometePressa {
  motivo: MotivoDaPressa;
  /** O pedaço do texto, como foi escrito. */
  trecho: string;
}

export const PORQUE_NAO_PODE: Record<MotivoDaPressa, string> = {
  atraso: 'Prometer desconto ou produto grátis por atraso na entrega é proibido, porque faz o entregador correr.',
  disputa: 'Prêmio por número de entregas e disputa entre entregadores são proibidos, porque fazem o entregador correr.',
};
/** Uma ideia sem prazo nem prêmio. Quem escreve o que vai é a pessoa. */
export const IDEIA_SEM_PRESSA = 'Saiu da cozinha, a gente avisa. Acompanhe o seu pedido pelo link.';

/** Letra por letra, sem mudar o tamanho: a posição do que foi achado é a mesma no texto de verdade. */
export function semAcento(texto: string): string {
  let r = '';
  for (const c of texto) {
    const base = c.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    r += base.length === c.length ? base : c;
  }
  return r;
}

const MINUTOS = String.raw`\d{1,3}\s*(?:min\b|mins\b|minutos?\b|')`;
/** Até três horas: "depois das 18h" é a hora do dia, não a demora. */
const HORAS = String.raw`(?:[1-3]\s*(?:h\b|hs\b|horas?\b)|meia\s+hora|uma\s+hora|duas\s+horas)`;
const TEMPO = String.raw`(?:${MINUTOS}|${HORAS})`;
/** O que se promete em troca. */
const GANHA = String.raw`(?:gratis|gratuit[oa]s?|de\s+graca|nao\s+(?:paga|pague|precisa\s+pagar|cobramos)|sem\s+pagar|free|por\s+(?:nossa|minha)\s+conta|(?:e|fica|sai)\s+nosso\b|por\s+conta\s+da\s+casa|(?:o\s+)?(?:seu\s+)?dinheiro\s+de\s+volta|devolve(?:mos|r)?\b|reembols\w+|desconto|\d{1,3}\s*%|cupom|cashback|brinde|cortesia|ganh[ae]\w*\s+(?:um|uma|o|a|os|as|outr[oa]|seu|sua|\d)\b|leva\s+outr[oa])`;
/** O que liga uma coisa à outra, sem atravessar um parágrafo. */
const PERTO = String.raw`[^\n]{0,60}?`;

const ATRASO: readonly RegExp[] = [
  // "Atrasou, é grátis", "se atrasar, você não paga", "entrega atrasada = desconto". O "presente atrasado" não é a entrega.
  new RegExp(String.raw`(?:(?<!\bsem\s)\batras(?:o|ou|ar|a|e|os)|\b(?:entrega|pedido|lanche|pizza|motoboy|entregador)\s+atrasad[oa])\b${PERTO}\b${GANHA}`),
  // "Passou de 40 minutos, o lanche é grátis", "mais de 1 hora? Desconto", "demorou mais de 30 min, não paga".
  new RegExp(String.raw`\b(?:pass(?:ou|ar|e)|demor(?:ou|ar|e)|estour(?:ou|ar)|mais|acima|depois)\s+(?:dos?\s+|de\s+|que\s+|mais\s+de\s+)*${TEMPO}(?!\s*(?:antes|de\s+antecedencia))${PERTO}\b${GANHA}`),
  // "Se demorar, é por nossa conta". "Demorou, mas chegou" não é promessa.
  new RegExp(String.raw`\b(?:(?:se|caso|quando)\s+(?:\w+\s+){0,3}?demor(?:ar|e|ou)|demorou\s*[,?!:=]+(?!\s*(?:mas|e|ja|chegou)\b))${PERTO}\b${GANHA}`),
  // "Não chegou em 30 minutos? É grátis", "se não chegar no prazo, o dinheiro de volta".
  new RegExp(String.raw`\bnao\s+(?:cheg|entreg)\w*\s+(?:\w+\s+){0,4}?(?:${TEMPO}|no\s+prazo|na\s+hora|a\s+tempo)${PERTO}\b${GANHA}`),
  // "Em 30 minutos ou é grátis", "chega em até 40 min ou o seu dinheiro de volta". "40 minutos ou menos, com frete grátis" pode.
  new RegExp(String.raw`${TEMPO}\s*[,.!]?\s*(?:ou|senao|se\s+nao)\b(?!\s+(?:menos|mais)\b)${PERTO}\b(?<!\b(?:entrega|frete|taxa)\s+(?:e\s+)?)${GANHA}`),
  // "O lanche é grátis se atrasar", "não paga se passar de 40 minutos".
  new RegExp(String.raw`\b${GANHA}${PERTO}\b(?:se|caso|quando)\s+(?:\w+\s+){0,3}?(?:atras\w+|demor(?:ar|ou|e)|(?:pass|estour)(?:ar|ou|e)\s+(?:d[eao]s?\s+)?(?:${TEMPO}|prazo|tempo|hora))`),
];

const QUEM_ENTREGA = String.raw`(?:entregador(?:es|as|a)?|motoboys?|motogirls?|motoqueir[oa]s?|motociclistas?)`;
const PREMIO = String.raw`(?:premi\w+|bonus|bonificac\w+|gratificac\w+|ganh[ae]\w*|vence\w*|sorteio)`;
const DISPUTA: readonly RegExp[] = [
  // "O entregador mais rápido ganha", "ranking dos entregadores", "meta de entregas para os motoboys".
  new RegExp(String.raw`\b${QUEM_ENTREGA}\b${PERTO}\bmais\s+(?:rapid[oa]s?|velo[zc]\w*)${PERTO}\b${PREMIO}`),
  new RegExp(String.raw`\b${PREMIO}${PERTO}\b${QUEM_ENTREGA}\s+(?:que\s+(?:\w+\s+){0,3}?)?mais\s+(?:rapid[oa]s?|velo[zc]\w*)`),
  new RegExp(String.raw`\b(?:ranking|disputa|corrida|competicao|campeonato|desafio|placar)\s+(?:d[eoa]s?|entre)\s+(?:os\s+|as\s+)?${QUEM_ENTREGA}\b`),
  // "Quem entregar mais ganha", "bônus por número de entregas".
  new RegExp(String.raw`\bquem\s+(?:entregar\s+mais|fizer\s+mais\s+entregas)\b${PERTO}\b${PREMIO}`),
  new RegExp(String.raw`\b${PREMIO}${PERTO}\b(?:quem\s+(?:entregar\s+mais|fizer\s+mais\s+entregas)|por\s+(?:numero|quantidade|meta)\s+de\s+entregas)`),
  new RegExp(String.raw`\b(?:meta|numero|quantidade)\s+de\s+entregas\b${PERTO}\b${PREMIO}`),
];
/** "100 entregas na semana = prêmio": só quando o texto fala com quem entrega. "5.000 entregas, e o prêmio é seu" fala com o cliente. */
const DISPUTA_DE_QUEM_ENTREGA: readonly RegExp[] = [
  new RegExp(String.raw`\b\d{1,4}\s+entregas\b${PERTO}\b${PREMIO}`),
  new RegExp(String.raw`\b${PREMIO}${PERTO}\b\d{1,4}\s+entregas\b`),
];
const FALA_COM_QUEM_ENTREGA = new RegExp(String.raw`\b${QUEM_ENTREGA}\b`);

const FIM_DE_FRASE = /[.!?\n]/;
/** A frase inteira em volta do que foi achado, como a pessoa a escreveu. */
export function fraseEmVolta(texto: string, de: number, ate: number): string {
  let a = de;
  while (a > 0 && !FIM_DE_FRASE.test(texto[a - 1])) a--;
  let b = ate;
  while (b < texto.length && !FIM_DE_FRASE.test(texto[b - 1] ?? '')) b++;
  return texto.slice(a, b).trim();
}

/** O primeiro trecho que promete pressa, ou nulo. Recebe quantos textos quiser (o título, o corpo, a frase do botão), cada um olhado por si. */
export function prometePressa(...textos: ReadonlyArray<string | null | undefined>): PrometePressa | null {
  for (const cru of textos) {
    if (!cru) continue;
    const texto = cru.normalize('NFC');
    const t = semAcento(texto);
    const disputa = FALA_COM_QUEM_ENTREGA.test(t) ? [...DISPUTA, ...DISPUTA_DE_QUEM_ENTREGA] : DISPUTA;
    const achados = [...ATRASO.map((r) => ({ r, motivo: 'atraso' as const })), ...disputa.map((r) => ({ r, motivo: 'disputa' as const }))].flatMap(({ r, motivo }) => {
      const m = r.exec(t);
      return m ? [{ motivo, de: m.index, ate: m.index + m[0].length }] : [];
    });
    if (!achados.length) continue;
    const primeiro = achados.sort((a, b) => a.de - b.de || b.ate - a.ate)[0];
    return { motivo: primeiro.motivo, trecho: fraseEmVolta(texto, primeiro.de, primeiro.ate) };
  }
  return null;
}

/** Todas as frases de um texto que prometem pressa, cada uma uma vez: a pessoa arruma tudo de uma vez só. */
export function promessasDePressa(texto: string | null | undefined): PrometePressa[] {
  const achadas = new Map<string, PrometePressa>();
  let resto = texto?.normalize('NFC') ?? '';
  for (let p = prometePressa(resto); p?.trecho; p = prometePressa(resto)) {
    if (!achadas.has(p.trecho)) achadas.set(p.trecho, p);
    // A frase achada sai, e o que sobrou não se junta por cima dela.
    const em = resto.indexOf(p.trecho);
    resto = `${resto.slice(0, em)}\n${resto.slice(em + p.trecho.length)}`;
  }
  return [...achadas.values()];
}
