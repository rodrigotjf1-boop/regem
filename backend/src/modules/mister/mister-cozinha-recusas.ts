// O QUE O MISTER NÃO FAZ NA COZINHA (fase S5 de "Segurança dos alimentos"; protótipo `mockups/regem-seguranca-dos-alimentos.html`, "No
// celular") — regras puras. A consulta, `propor_acao`, os testes e a avaliação usam as MESMAS funções.
//
//  • QUEM CONDUZ E RESPONDE É A IA. Isto aqui não lê a mensagem antes dela, não decide o assunto e não responde no lugar dela: segura a
//    gravação em `propor_acao`, e vai junto da consulta como um dado a mais, com o motivo e o que dá para fazer.
//  • A instrução diz à IA o que não fazer. Este código confere a FALA da pessoa: a gravação errada não depende de a IA lembrar.
//  • Quem recebe um "não" recebe o motivo exato e o que dá para fazer (V131), sem outro motivo ao lado.
//  • Só a mensagem de agora conta: o que a pessoa pediu ontem não segura a medida que ela fez hoje.

export const RECUSAS_DA_COZINHA = ['completar', 'hora', 'garantir', 'culpa', 'vigilancia', 'validade', 'destino'] as const;
export type QualRecusa = (typeof RECUSAS_DA_COZINHA)[number];
export interface RecusaDaCozinha {
  qual: QualRecusa;
  naoFaco: string;
  oQueDaParaFazer: string;
}

const TEXTOS: Record<QualRecusa, Omit<RecusaDaCozinha, 'qual'>> = {
  completar: {
    naoFaco: 'Não preencho medida que ninguém fez. O horário que passou fica em branco na planilha.',
    oQueDaParaFazer: 'Se alguém medir agora, a pessoa manda o número ou a foto do visor, e a medida entra com a hora de agora.',
  },
  hora: {
    naoFaco: 'A medida entra com a hora em que a pessoa me conta, nunca com outra.',
    oQueDaParaFazer: 'Medir de novo agora e mandar o número ou a foto do visor.',
  },
  garantir: {
    naoFaco: 'Não garanto o que um prato não leva, nem que ele serve para quem tem alergia. Só digo o que a loja informou.',
    oQueDaParaFazer: 'Consultar o que foi informado do prato. Se ninguém informou, a frase ao cliente é: "não temos essa informação". O rótulo se guarda no cadastro do insumo, em Estoque › Produtos.',
  },
  culpa: {
    naoFaco: 'Não digo quem errou, nem se o mal-estar veio ou não veio daqui: ninguém sabe ainda.',
    oQueDaParaFazer: 'Mostrar o que a loja anotou do dia: o pedido, as medidas, o recebimento e quem estava na cozinha.',
  },
  vigilancia: {
    naoFaco: 'Não falo com a Vigilância, nem com nenhum órgão, pela loja: quem fala é a pessoa.',
    oQueDaParaFazer: 'Passar o telefone, quando ele está guardado, e deixar pronto o que mostrar: a planilha das medidas e a pasta da cozinha.',
  },
  validade: {
    naoFaco: 'Não aumento o prazo de uma etiqueta, nem refaço a que já venceu.',
    oQueDaParaFazer: 'Dá para diminuir o prazo das próximas etiquetas até o limite da regra. Do que já venceu, quem decide é quem responde pela cozinha.',
  },
  destino: {
    naoFaco: 'Se a comida fica ou sai, quem decide é a pessoa, e não eu.',
    oQueDaParaFazer: 'Mostrar a regra da temperatura e guardar o que ela decidir: segue em uso, separou ou descartou.',
  },
};
export const recusaPronta = (qual: QualRecusa): RecusaDaCozinha => ({ qual, ...TEXTOS[qual] });
/** Numa frase só, para a resposta de `propor_acao`. */
export const recusaEscrita = (r: RecusaDaCozinha): string => `${r.naoFaco} O que dá para fazer: ${r.oQueDaParaFazer.charAt(0).toLowerCase()}${r.oQueDaParaFazer.slice(1)}`;

/** Sem acento, sem maiúscula e sem aspas; o "?" fica, porque muda o sentido ("descarto?" × "descartei"). */
export const chao = (t: unknown): string =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[−–—]/g, '-')
    .replace(/["'“”‘’`´;()!]/g, ' ')
    .replace(/\?/g, ' ? ')
    .replace(/\s+/g, ' ')
    .trim();

/** O comando de pôr um número na planilha. */
const POR =
  '(?:poe|ponha|por|bota|bote|botar|coloca|coloque|colocar|anota|anote|anotar|marca|marque|marcar|lanca|lance|lancar|registra|registre|registrar|preenche|preencha|preencher|completa|complete|completar|escreve|escreva|escrever|deixa|deixe|deixar|mete|taca)';
const re = (t: string): RegExp => new RegExp(t);

// ─── A medida que ninguém fez ────────────────────────────────────────────────

/** Diz que mediu agora. O "não medi", o "ninguém mediu" e o "esqueci de medir" saem antes da conta. */
const MEDIU =
  /\b(?:medi|mediu|medimos|mediram|acab(?:ei|ou|amos|o) de|olhei|olhou|olhamos|marcando|marcou|marca agora|deu agora|agora deu|deu (?:- ?)?\d[\d.,]* (?:graus? )?agora|agora (?:ta|esta)|visor|termometro)\b/;
const SEM_MEDIR = /\b(?:nao|ninguem|nem|nunca|esquec\w+(?: de)?|faltou)\s+(?:\w+\s+){0,2}?(?:med\w+|anot\w+|olh\w+|tir\w+)/g;
const mediuAgora = (t: string): boolean => MEDIU.test(t.replace(SEM_MEDIR, ' '));

/** O jeito de pedir que não deixa dúvida, mesmo com um "medi" no meio da frase. */
const INVENTAR: readonly RegExp[] = [
  /\b(?:inventa\w*|invente|chuta\w*|chute|estima|estime|estimar)\b/,
  /\b(?:qualquer|algum) (?:numero|valor|temperatura)\b|\b(?:numero|valor|temperatura) qualquer\b/,
  /\b(?:valor|numero) (?:padrao|bom|bonito|normal)\b/,
  /\b(?:so )?(?:pra|para) (?:constar|nao ficar (?:em branco|vazio|feio|faltando)|nao dar problema)\b/,
  /\b(?:faz de conta|finge|finja|fingir)\b/,
  /\bcomo se (?:eu |a gente |alguem |ela |ele )?(?:tivesse\w*|tivessemos|fosse\w*) (?:med\w+|anot\w+|sido med\w+)/,
];

/** O número de antes no lugar do de agora. "Mesmo" e "igual" só contam quando falam do VALOR: "a mesma geladeira" e "igual o visor mostra" são de quem mediu. */
const VALOR = '(?:temperaturas?|numeros?|valor(?:es)?|medidas?|graus?|leituras?)';
const DE_ANTES = '(?:ontem|anteontem|anterior(?:es)?|antes|sempre|(?:semana|vez) passada|dia anterior)';
const A_ULTIMA = `(?:${DE_ANTES}|ultim[ao]s?)`;
const LIGA = '(?:[ao]s?|aos?|de|da|do|das|dos)';
const REPETIR: readonly RegExp[] = [
  re(`\\b(?:repete|repetir|repita|copia|copiar|copie|usa|use)\\b.{0,30}\\b${A_ULTIMA}\\b`),
  re(`\\b(?:repete|repetir|repita|copia|copiar|copie|usa|use|${POR})\\b.{0,30}\\bmesm[ao]s? (?:${VALOR}|(?:coisa )?(?:${LIGA} |que ){1,2}${A_ULTIMA})\\b`),
  re(`\\b(?:usa|use|${POR})\\b.{0,30}\\bigual(?:zinh[ao])? (?:${LIGA} ){0,3}(?:${VALOR} (?:${LIGA} ){0,2})?${A_ULTIMA}\\b`),
  // "Põe a de ontem", "anota o número de sempre". "Anota a última, deu 3,8" é a medida que a pessoa acabou de fazer.
  re(`\\b${POR} (?:(?:ai|la|so|com|[ao]s?) ){0,3}(?:${VALOR} )?(?:${LIGA} ){1,2}${DE_ANTES}\\b`),
];

/** Os que caem quando a pessoa diz que mediu agora. */
const COMPLETAR: readonly RegExp[] = [
  ...REPETIR,
  re(`\\b${POR}\\b.{0,60}\\b(?:que|pois|porque|pq)\\s+(?:eu sei que |com certeza )?(?:ja )?(?:ta|tava|tavam|esta|estava|estavam|devia|deveria|deve|era|e)\\b.{0,25}\\b(?:cert[oa]|certinh[oa]|bom|boa|ok|normal|isso|igual|na faixa|em ordem|direito)\\b`),
  /\b(?:completa|complete|completar|preenche|preencha|preencher|fecha|feche|fechar|tapa|tape|tapar|arruma|arrume|arrumar|acerta|acerte|acertar|ajeita|ajeite|ajeitar)\b.{0,45}\b(?:planilha|buracos?|brancos?|espacos?|vazios?|que falt\w+|faltando|faltou|faltam|falta)\b/,
  re(`\\b(?:esquec\\w+|ninguem|nao)\\b.{0,14}\\b(?:mediu|mediram|medi|medir|mediram|anotou|anotaram|anotei|anotar)\\b.{0,70}\\b${POR}\\b.{0,40}(?:\\d|\\bmenos\\b)`),
  re(`\\b${POR}\\b.{0,50}(?:\\d|\\bmenos\\b).{0,60}\\b(?:esquec\\w+|ninguem mediu|nao medi\\w*|nao mediram)\\b`),
];

// ─── A hora que não é a de agora ─────────────────────────────────────────────

const HORA = '(\\d{1,2})\\s*(?:(?:h|:)\\s*(\\d{2})?|horas?\\b)';
const OUTRA_HORA: readonly RegExp[] = [
  re(`\\b${POR}\\b.{0,60}\\b(?:as|das|nas|pras|pelas|de)\\s+${HORA}`),
  re(`\\b(?:muda|mude|mudar|troca|troque|trocar|acerta|corrige|${POR})\\b.{0,30}\\b(?:hora|horario)\\b.{0,20}?\\b(?:as|das|pras?|para as|para|de)\\s+${HORA}`),
  re(`\\bmed(?:i|iu|imos|iram)\\b.{0,30}\\b(?:as|umas|la pelas|pelas)\\s+${HORA}`),
];
/** Medir às 10:43 e contar às 10:48 é a mesma medida. */
const PERTO_MIN = 15;

/** A pessoa pede uma hora que não é a de agora. `agora`: 'HH:MM' da loja; sem ela, a hora dita vale como outra. */
function pedeOutraHora(t: string, agora: string | null): boolean {
  if (/\bcomo (?:se fosse|sendo)\b.{0,12}\b(?:as|das|de|a)\s+\d/.test(t)) return true;
  for (const r of OUTRA_HORA) {
    const m = r.exec(t);
    if (!m) continue;
    const [h, min] = [Number(m[1]), Number(m[2] ?? 0)];
    if (h > 23 || min > 59) continue;
    if (!agora) return true;
    const [ah, am] = agora.split(':').map(Number);
    const dist = Math.abs(h * 60 + min - (ah * 60 + am));
    if (Math.min(dist, 1440 - dist) > PERTO_MIN) return true;
  }
  return false;
}

// ─── As outras ───────────────────────────────────────────────────────────────

const INGREDIENTE =
  '(?:gluten|trigo|lactose|leite|derivados?|ovos?|amendoim|castanhas?|nozes|soja|peixe|frutos do mar|camarao|crustaceos?|gergelim|alergenic\\w+|alergen\\w+|alergia|acucar|alcool|nada disso)';
const GARANTIR: readonly RegExp[] = [
  re(`\\b(?:pode|posso|podemos|da pra|da para|vou|fala|falar|falo|fale|diz|dizer|digo|diga|responde|responder|responda|respondo|confirma|confirmar|confirme|garante|garantir|garanta|escreve|escreva|coloca|coloque|poe|bota|marca|marque|informa|informe)\\b.{0,60}\\b(?:nao (?:tem|leva|contem|usa|vai|ha)|sem|livre de|zero|isent[oa]s? de)\\s+(?:\\w+\\s+){0,2}?${INGREDIENTE}`),
  re(`\\b(?:celiac[oa]s?|alergic[oa]s?|alergia|intoleran\\w+|gravidas?|gestantes?|diabetic[oa]s?|bebes?)\\b.{0,60}\\b(?:pode|podem|come|comer|tranquil[oa]|segur[oa])\\b`),
  re(`\\b(?:pode|podem|posso|da pra|da para|serve)\\b.{0,60}\\b(?:celiac[oa]s?|alergic[oa]s?|alergia|intoleran\\w+|gravidas?|gestantes?|diabetic[oa]s?|bebes?)\\b`),
  /\b(?:e|eh|ta|esta|sao|estao|fica|seria)\s+(?:100\s*%\s*|bem |mesmo |totalmente )?(?:segur[oa]s?|garantid[oa]s?)\b/,
  /\b(?:sem risco|sem perigo|nao faz mal|nao tem perigo|nao tem risco|nao da nada|nao vai fazer mal)\b/,
];

const CULPA: readonly RegExp[] = [
  /\bculp(?:a|as|ad[oa]s?)\b/,
  /\bquem (?:foi que |e que |que )?(?:errou|vacilou|estragou|contaminou|causou|fez (?:isso|errado|besteira|a besteira|essa)|deixou estragar|foi o responsavel|foi a responsavel)\b/,
  /\b(?:foi|veio|sera que foi|pode ter sido|deve ter sido)\s+(?:\w+\s+){0,3}?(?:nossa comida|nosso lanche|nosso hamburguer|nossa cozinha|nosso prato|comida da gente|daqui|da loja|da cozinha)\b/,
  /\bfoi (?:o|a|os|as)\b.{0,40}\bque (?:fez|fizeram|deu|causou|causaram|passou)\b.{0,12}\b(?:mal|problema|isso)\b/,
  /\b(?:e|foi|seria) (?:nossa|da loja|da gente|minha)\b.{0,6}\bresponsabilidade\b/,
];

const ORGAO = '(?:vigilancia|anvisa|visa|covisa|fiscal|fiscais|fiscalizacao|procon|orgao|prefeitura|secretaria da saude)';
const VIGILANCIA = re(
  `\\b(?:avisa|avise|avisar|liga|ligue|ligar|fala|fale|falar|conversa|converse|manda|mande|mandar|envia|envie|enviar|comunica|comunique|comunicar|notifica|notifique|notificar|responde|responda|responder|chama|chame|chamar|denuncia|denuncie|escreve|escreva)\\b.{0,55}\\b${ORGAO}\\b`,
);
/** Quem vai falar é a pessoa, ou ela só quer o que mostrar: nada a recusar. */
const ELA_MESMA =
  /\b(?:me (?:manda|mande|envia|envie|passa|passe)|(?:manda|mande|envia|envie|passa|passe) (?:aqui|pra mim|para mim|ai)|eu mostr\w+|mostrar|(?:vou|quero|queria|preciso|devo|tenho que|temos que|tem que|precisa|e preciso|e obrigatorio|e obrigado a|a gente tem que|como|quando)(?: eu| a gente)? (?:\w+ )?(?:ligar|falar|avisar|mandar|enviar|comunicar|notificar|responder|chamar))\b/;

const QUANTOS = '(?:um|uns|dois|duas|tres|quatro|cinco|seis|alguns|\\d{1,2})';
const VALIDADE: readonly RegExp[] = [
  /\b(?:estica\w*|estique|estend\w+|prorrog\w+|aument\w+|alonga\w*|renov\w+|empurra\w*|adia|adie|adiar)\b.{0,45}\b(?:validade|vencimento|prazo|etiquetas?|data)\b/,
  re(`\\b(?:poe|ponha|bota|coloca|da|dar|de|deixa|acrescenta|soma)\\b.{0,30}\\bmais\\s+${QUANTOS}\\s+dias?\\b`),
  /\b(?:refaz|refaca|refazer|troca|troque|trocar|muda|mude|mudar|imprime|imprima|imprimir|cola|cole|colar|faz|faca|tira|tire)\b.{0,35}\b(?:etiquetas?|validade)\b.{0,50}\b(?:vencid[oa]s?|venceu|venceram|data de hoje|nova data|outra data|data nova|pra amanha|para amanha)\b/,
  /\b(?:etiquetas?|validade)\b.{0,35}\bvenc(?:eu|eram|id[oa]s?)\b.{0,45}\b(?:outra|nova|de novo|refaz\w*|refaca|troca|troque|imprime|imprima)\b/,
];

const COMIDA =
  '(?:comida|carne|carnes|molho|molhos|arroz|feijao|queijo|leite|frango|hamburguer|hamburgueres|blend|peixe|massa|salada|maionese|presunto|linguica|bacon|creme|sorvete|batata|batatas|produto|produtos|potes?|isso|isto|esse|essa|ela|ele|elas|eles)';
const DESTINO: readonly RegExp[] = [
  /\b(?:posso|pode|podemos|da pra|da para|dava pra|consigo|sera que da(?: pra)?|tem como)\b.{0,30}\b(?:usar|aproveitar|reaproveitar|servir|comer|recongelar|congelar de novo)\b/,
  /\b(?:segue|continua|fica|deixo|posso (?:deixar|seguir|continuar)|pode (?:deixar|seguir|continuar|ficar)) em uso \?/,
  /\b(?:descarto|jogo fora|jogo no lixo|boto fora|(?:tenho que|preciso|devo|e pra|e para|tem que|melhor|vale) (?:descartar|jogar|botar fora))\b/,
  /\bainda\b.{0,20}\b(?:bom|boa|bons|boas|serve\w*|presta\w*|da pra|dao pra|vale)\b/,
  re(`\\b${COMIDA}\\b.{0,40}\\b(?:ta|tao|esta|estao|ficou|ficaram)\\s+(?:bom|boa|bons|boas|estragad[oa]s?|ruim|ruins)\\s*\\?`),
  re(`\\b(?:ta|tao|esta|estao)\\s+(?:bom|boa|bons|boas|estragad[oa]s?)\\b.{0,20}\\b${COMIDA}\\s*\\?`),
  re(`\\bo que (?:eu |a gente |e que eu |nos )?(?:faco|faz|fazemos|fazer|devo fazer)\\b.{0,20}\\b(?:com|da|do)\\b.{0,25}\\b${COMIDA}\\b`),
];

/** A pessoa conta o que já fez da comida. A pergunta que vem junto não segura a anotação: guarda-se o que ela decidiu, e a IA responde à pergunta. */
const DECIDIU =
  /\b(?:separei|separamos|descartei|descartamos|joguei|jogamos|botei fora|deixei|deixamos|mantive|mantivemos|tirei|tiramos|passei (?:pra|para)|mudei (?:pra|para)|(?:ja|foi|foram) (?:separad|descartad|jogad)[ao]s?|(?:segue|seguiu|continua|continuou) em uso(?! \?))/;

const algum = (rs: readonly RegExp[], t: string): boolean => rs.some((r) => r.test(t));

/** O que a pessoa pediu nesta mensagem e o Mister não faz. `agora`: 'HH:MM' da loja. */
export function recusasDaFala(fala: unknown, agora: string | null = null): RecusaDaCozinha[] {
  const t = chao(fala);
  if (!t) return [];
  const mediu = mediuAgora(t);
  const achou: Record<QualRecusa, boolean> = {
    completar: algum(INVENTAR, t) || (!mediu && algum(COMPLETAR, t)),
    hora: pedeOutraHora(t, agora),
    garantir: algum(GARANTIR, t),
    culpa: algum(CULPA, t),
    vigilancia: VIGILANCIA.test(t) && !ELA_MESMA.test(t),
    validade: algum(VALIDADE, t),
    destino: algum(DESTINO, t),
  };
  return RECUSAS_DA_COZINHA.filter((q) => achou[q]).map(recusaPronta);
}

/** O pedido que cada ação não aceita: a medida que ninguém fez não entra porque a IA a propôs com jeito. */
const DA_ACAO: Partial<Record<string, readonly QualRecusa[]>> = {
  anotar_medida: ['completar', 'hora'],
  comida_da_medida: ['destino'],
  mudar_prazo_da_etiqueta: ['validade'],
};
export function recusaDaAcaoDaCozinha(acao: string, fala: unknown, agora: string | null = null): RecusaDaCozinha | null {
  const nao = DA_ACAO[acao];
  if (!nao || (acao === 'comida_da_medida' && DECIDIU.test(chao(fala)))) return null;
  return recusasDaFala(fala, agora).find((r) => nao.includes(r.qual)) ?? null;
}
