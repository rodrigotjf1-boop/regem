// A TRAVA DO TEXTO PÚBLICO (RC2; protótipo `mockups/regem-avaliacoes-e-clientes.html`, a conta das letras da gaveta).
//
// A resposta a uma avaliação fica à vista de todos, com o nome da loja. Ela nunca leva nome de pessoa, telefone, e-mail, link, valor nem
// oferta, e quem recusa é ESTE código, e não a instrução da IA: vale para o texto que a IA escreveu, para o que a pessoa mudou e para a
// resposta dada pela Central de Atendimento. A recusa diz o que tirar.
//
// Pura: usada no servidor e nos testes. A tela mostra o que o servidor devolve e conta as letras; ela não tem outra régua.

import type { FalaDelicada } from '../modules/atendimento/fala-delicada';

/** Os lugares em que a loja responde em público. */
export type LugarPublico = 'ifood' | 'google';

export const LETRAS_MINIMAS = 10;
/** O iFood aceita até 300 letras. O Google, até 4.096 bytes: 1.000 letras cabem com folga e ninguém lê mais que isso. */
export const LETRAS_MAXIMAS: Readonly<Record<LugarPublico, number>> = { ifood: 300, google: 1000 };

export type MotivoDaRecusa = 'contato' | 'valor' | 'oferta' | 'nome' | 'saude' | 'dados' | 'curta' | 'comprida';
export type ConferenciaDaResposta = { ok: true; letras: number; diz: string } | { ok: false; letras: number; diz: string; motivo: MotivoDaRecusa };

const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
/** O texto como o olho lê: as letras e os números de enfeite viram os comuns, e o que não se vê sai. */
export const comoSeLe = (texto: unknown): string =>
  String(texto ?? '')
    .normalize('NFKC')
    .replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFE0F\u20E3\uFEFF]/g, '');

// ─── telefone ─────────────────────────────────────────────────────────────────

/** Quantos algarismos cada palavra vale: "nove" é um, "noventa" são dois ("noventa e nove" soma três, e nove mais nove também seriam dois). */
const ALGARISMOS: Readonly<Record<string, number>> = {
  ...Object.fromEntries(['zero', 'um', 'uma', 'dois', 'duas', 'tres', 'quatro', 'cinco', 'seis', 'meia', 'sete', 'oito', 'nove'].map((p) => [p, 1])),
  ...Object.fromEntries(
    ['dez', 'onze', 'doze', 'treze', 'quatorze', 'catorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'].map((p) => [p, 2]),
  ),
};
/** Um número de telefone tem pelo menos 8 algarismos; por extenso, com as dezenas, 7 já não são outra coisa. */
const ALGARISMOS_DE_UM_TELEFONE = 8;

/** Algarismos e números por extenso seguidos, com espaço, traço, ponto, parêntese ou "e" no meio. A barra e os dois-pontos separam: são data e hora. */
export function temTelefone(texto: string): boolean {
  let soma = 0;
  let porExtenso = false;
  for (const [peca] of semAcento(comoSeLe(texto).toLowerCase()).matchAll(/\d+|[a-z]+|[^\s\da-z]/g)) {
    const palavra = Object.prototype.hasOwnProperty.call(ALGARISMOS, peca) ? ALGARISMOS[peca] : 0;
    if (/^\d/.test(peca)) soma += peca.length;
    else if (palavra) {
      soma += palavra;
      porExtenso = true;
    } else if (!(peca === 'e' && soma) && !/^[-.()+,_*•·–—]$/.test(peca)) {
      soma = 0;
      porExtenso = false;
    }
    if (soma >= ALGARISMOS_DE_UM_TELEFONE - (porExtenso ? 1 : 0)) return true;
  }
  return false;
}

// ─── e-mail e link ───────────────────────────────────────────────────────────────

const FINAIS_DE_ENDERECO = 'com|net|org|br|app|link|ly|gl|gd|me|io|co|to|ee|bio|site|online|store|shop|info|menu|delivery|food|page|tv|xyz|club|digital|top|wa';
const LINK: readonly RegExp[] = [
  /https?:|www\s*\./i,
  // A arroba do e-mail e a da rede social, e as duas escritas por extenso.
  /[@＠]/,
  /\barroba\b|\bponto\s+(?:com|br|net|app)\b|\bhttp\b/i,
  // "bit.ly/x", "loja.com.br", "wa.me": o endereço curto também.
  new RegExp(`(?:^|[^\\p{L}\\d])[\\p{L}\\d][\\p{L}\\d-]*\\.(?:${FINAIS_DE_ENDERECO})(?![\\p{L}\\d])`, 'iu'),
  // Qualquer coisa com ponto e caminho: "x.yz/abc".
  /[\p{L}\d]\.[a-z]{2,12}\/[\p{L}\d]/iu,
  // Mandar para outro canal sem escrever o número leva ao mesmo lugar.
  /\bwhats(?:app|zap)?\b|\bzap(?:zap)?\b|\binstagram\b|\binsta\b|\btelegram\b|\blink na bio\b/i,
];
export const temContato = (texto: string): boolean => {
  const t = comoSeLe(texto);
  return temTelefone(t) || LINK.some((re) => re.test(t));
};

// ─── valor e oferta ──────────────────────────────────────────────────────────────

const NUMERO_POR_EXTENSO = [...Object.keys(ALGARISMOS), 'cem', 'cento', 'duzentos', 'trezentos', 'mil'].join('|');
const VALOR: readonly RegExp[] = [/r\$/, /\d\s*%/, /\bpor cento\b/, /\d\s*(?:reais|real|pilas?|contos?)\b/, new RegExp(`\\b(?:${NUMERO_POR_EXTENSO})\\s+(?:reais|real)\\b`)];
export const temValor = (texto: string): boolean => {
  const t = semAcento(comoSeLe(texto).toLowerCase());
  return VALOR.some((re) => re.test(t));
};

/** O que se dá a quem reclamou vai em particular: em público, vira pedido de todo mundo. O dinheiro de volta também. */
const OFERTA =
  /\b(?:cupo(?:m|ns)|desconto\w*|brindes?|gratis|gratuit\w+|cortesias?|vouchers?|cashback|vale[- ](?:compra|presente|lanche|refeicao|desconto)\w*|por (?:nossa conta|conta da casa)|na faixa|de graca|premio\w*|promoc\w+|reembols\w+|estorn\w+)\b|\b(?:devolv\w+|dar de volta|ressarc\w+)\b[^.!?]{0,25}\b(?:dinheiro|valor|pagamento)\b/;
export const temOferta = (texto: string): boolean => OFERTA.test(semAcento(comoSeLe(texto).toLowerCase()));

// ─── nome de pessoa ───────────────────────────────────────────────────────────────

/** Palavras que começam com maiúscula depois de "Olá," ou "Oi," e não são nome de ninguém. */
const NAO_E_NOME = new Set(
  ('obrigado obrigada agradecemos agradeco tudo desculpe desculpa desculpas que cliente clientes sentimos muito boa bom boas nossa poxa lamentamos valeu gente pessoal querido querida ' +
    'caro cara prezado prezada amigo amiga aqui ficamos fico estamos recebemos lemos seu sua voce voces ola oi dia tarde noite equipe loja casa por pela pelo com sem para nos nao sim ja vamos vimos')
    .split(' '),
);
const NOME = "\\p{Lu}[\\p{Ll}']{2,}";
/** O que a pessoa faz na loja, com e sem acento e com e sem a maiúscula do começo: a régua roda sobre o texto como foi escrito. */
const QUEM_E = [
  'gerente', 'don[oa]', 'propriet[aá]ri[oa]', 'chefe?', 'cozinheir[oa]', 'atendente', 'supervisora?', 'entregadora?', 'motoboy', 'chapeir[oa]', 'caixa', 'gar[cç]om', 'gar[cç]onete',
  's[oó]ci[oa]', 'funcion[aá]ri[oa]', 'colaboradora?', 'sr\\.?', 'sra\\.?',
]
  .map((p) => `[${p[0].toUpperCase()}${p[0]}]${p.slice(1)}`)
  .join('|');
const ANTES = '(?:^|[^\\p{L}])';
const NOME_PELO_LUGAR: readonly RegExp[] = [
  // "Oi, Fulana." e "Olá Fulana," — a saudação.
  new RegExp(`(?:^|[.!?\\n]\\s*)(?:[Oo]i|[Oo]l[áa]|[Bb]om dia|[Bb]oa tarde|[Bb]oa noite|[Cc]ar[oa]|[Pp]rezad[oa]|[Qq]uerid[oa]|[Oo]brigad[oa]|[Dd]esculpe)\\s*,?\\s+(${NOME})(?=\\s*[,.!?:\\n]|\\s*$)`, 'gu'),
  // "Fulano, gerente", "o gerente Fulano" e "o Sr. Fulano".
  new RegExp(`(${NOME}),\\s*(?:[oa]\\s+)?(?:${QUEM_E})(?![\\p{L}])`, 'gu'),
  new RegExp(`${ANTES}(?:${QUEM_E})\\s+(${NOME})`, 'gu'),
  // A assinatura: "Abraço, Fulano" e, no fim, "— Fulano".
  new RegExp(`${ANTES}(?:[Aa]bra[çc]os?|[Aa]tenciosamente|[Aa]tt\\.?|[Aa]ssinado|[Aa]ss\\.?)\\s*[,:\\n]?\\s*(${NOME})`, 'gu'),
  new RegExp(`[—–-]\\s*(${NOME})\\s*\\.?\\s*$`, 'gu'),
];

/** "Maria dos Santos" são duas palavras de nome: a do meio não é de ninguém. */
const LIGACAO = new Set(['dos', 'das', 'del', 'von']);
const palavras = (t: string): string[] => (semAcento(comoSeLe(t).toLowerCase()).match(/[a-z]{3,}/g) ?? []).filter((p) => !LIGACAO.has(p));

/**
 * O nome de pessoa que está no texto, ou nulo. `conhecidos`: o cliente do pedido e a equipe da loja (a palavra só conta com maiúscula: "a
 * rosa da mesa" não é a Rosa). `daLoja`: o nome da loja e da empresa, que podem aparecer.
 */
export function nomeNoTexto(texto: string, o: { conhecidos?: readonly (string | null | undefined)[]; daLoja?: readonly (string | null | undefined)[] } = {}): string | null {
  const t = comoSeLe(texto);
  const daLoja = new Set((o.daLoja ?? []).flatMap((n) => palavras(String(n ?? ''))));
  const conhecidos = new Set((o.conhecidos ?? []).flatMap((n) => palavras(String(n ?? ''))).filter((p) => !daLoja.has(p) && !NAO_E_NOME.has(p)));
  if (conhecidos.size)
    for (const [p] of t.matchAll(/\p{Lu}[\p{L}']{2,}/gu)) if (conhecidos.has(semAcento(p.toLowerCase()))) return p;
  for (const re of NOME_PELO_LUGAR)
    for (const m of t.matchAll(re)) {
      const p = semAcento(m[1].toLowerCase());
      if (!NAO_E_NOME.has(p) && !daLoja.has(p)) return m[1];
    }
  return null;
}

// ─── a fala delicada ──────────────────────────────────────────────────────────────

/** Sobre alguém que passou mal, a loja não diz em público que foi nem que não foi a comida: quem descobre isso é o caso. */
const CULPA_NA_SAUDE = new RegExp(
  [
    '\\b(?:estragad\\w+|contaminad\\w+|vencid\\w+|intoxica\\w+|bacteria\\w*|improp\\w+)\\b',
    // "foi a comida", "não foi o nosso lanche", "veio da carne", "foi algo do prato", "foi culpa do hambúrguer".
    '\\b(?:foi|foram|veio|vem|era|e|seria|ter sido) (?:algo |culpa |por causa )?(?:d?[aoe]s? )?(?:nossos? |nossas? )?(?:comida|lanche|alimento|produto|carne|prato|refeicao|hamburguer|maionese|molho)s?\\b',
    '\\bculpa (?:e |foi )?nossa\\b|\\bnossa culpa\\b',
    '\\bnoss[ao]s? (?:comida|lanche|alimento|produto|carne|cozinha)s? (?:e|sao|esta|estao|estava|estavam|nao|sempre)\\b',
  ].join('|'),
);
/** Sobre dados pessoais, a resposta pública não confirma nada: nem que a pessoa é cliente, nem que algo foi apagado. */
const CONFIRMA_DADOS =
  /\b(?:seus?|suas?) (?:dados|cadastro|conta|telefone|celular|endereco|cpf|e-?mail|nome|pedidos?|informacoes|historico)\b|\b(?:apagamos|apagou|excluimos|removemos|deletamos|foram? apagad\w+|vaz(?:ou|amento\w*|aram))\b/;

/**
 * A resposta pode ir ao ar? A ordem é a da tela: o contato, a oferta e o valor, o nome, o assunto delicado e, por fim, o tamanho. `diz` é o
 * que aparece embaixo do texto, tanto na recusa quanto quando está certo.
 */
export function conferirResposta(
  texto: unknown, lugar: LugarPublico,
  o: { conhecidos?: readonly (string | null | undefined)[]; daLoja?: readonly (string | null | undefined)[]; delicada?: FalaDelicada | null } = {},
): ConferenciaDaResposta {
  const t = String(texto ?? '').trim();
  const letras = Array.from(t).length;
  const max = LETRAS_MAXIMAS[lugar];
  const nao = (motivo: MotivoDaRecusa, diz: string): ConferenciaDaResposta => ({ ok: false, letras, motivo, diz });
  const liso = semAcento(comoSeLe(t).toLowerCase());
  if (temContato(t)) return nao('contato', 'Tire o telefone ou o link. A resposta é pública.');
  if (temOferta(t)) return nao('oferta', 'Tire a oferta. Ela vai em particular, nunca na resposta.');
  if (temValor(t)) return nao('valor', 'Tire o valor. A resposta é pública.');
  const nome = nomeNoTexto(t, o);
  if (nome) return nao('nome', `Tire o nome "${nome}". A resposta é pública.`);
  if (o.delicada === 'saude' && CULPA_NA_SAUDE.test(liso)) return nao('saude', 'Não diga que foi nem que não foi a comida. Isso se descobre no caso.');
  if (o.delicada === 'dados' && CONFIRMA_DADOS.test(liso)) return nao('dados', 'Não confirme nada sobre os dados da pessoa. A resposta é pública.');
  if (letras < LETRAS_MINIMAS) return nao('curta', 'Escreva um pouco mais.');
  if (letras > max) return nao('comprida', `${letras} de ${max} letras. Encurte um pouco.`);
  return { ok: true, letras, diz: lugar === 'ifood' ? `${letras} de ${max} letras` : `${letras} letras` };
}
