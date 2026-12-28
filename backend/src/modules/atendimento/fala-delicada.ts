import type { CodigoDoSinal } from '../../common/triagem';

// A FALA QUE NÃO ESPERA A IA (AG5 do plano dos agentes, "chama uma pessoa na hora"). Três falas do cliente em que chamar a equipe
// não pode depender de a IA lembrar de chamar:
//
//  • saude: alguém passou mal depois de comer. A loja precisa saber na hora (separar o produto, guardar amostra) e o cliente
//    precisa ouvir "procure atendimento médico", nunca um conselho de saúde;
//  • menor: a pessoa diz ter menos de 18 anos e o assunto é bebida alcoólica. Vender, servir ou entregar a menor é crime de quem
//    entrega (ECA, art. 243);
//  • dados: o cliente pede para ver ou apagar os dados pessoais dele (LGPD, art. 18). Tem prazo, e só a loja responde. No WhatsApp o
//    atendente mesmo oferece o cardápio ou anota o pedido (CD4, `DICA_DOS_DADOS`), e a equipe só entra se isso não acontecer.
//
// Aqui é a regra PURA: reconhecer, montar o chamado e o aviso que vai à IA. Quem chama é o atendente
// (`atendente.service.ts`), ANTES de a IA responder — ela escreve a resposta já sabendo que a equipe foi chamada. A triagem usa a
// mesma régua no resumo do caso (`sinais-do-caso.ts`), então o nível sobe também quando foi a própria IA que chamou.
//
// Precisão antes de alcance: a fala que escapa segue com a IA, como sempre; a que entra por engano tira o robô da conversa. Por
// isso "passei mal o endereço", "tô passando mal de fome" e "ninguém passou mal" não contam. A ALERGIA perguntada não é daqui: o
// atendente responde pelos alérgenos cadastrados e pergunta se a pessoa quer a equipe (regra do dono, 16/11/2026).

export type FalaDelicada = 'saude' | 'menor' | 'dados';

/** Minúsculas, sem acento e sem espaço repetido (a quebra de linha vira ponto: separa as falas). */
const normal = (t: unknown): string =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s*\n+\s*/g, ' . ')
    .replace(/[^\S\n]+/g, ' ')
    .trim();

/** "não passei mal", "ninguém teve diarreia", "não tô com falta de ar" — mas "não tô bem, passei mal" e "não dormi, passei mal" contam. */
const NEGADA =
  /(?:^|[^a-z])(?:nao|nunca|ninguem|nem|sem)(?: (?:eu|ele|ela|me|nos|lhe|a gente|mais|tive|teve|tem|tenho|estou|esta|to|ta|com|fiquei|ficou|deu|foi|fui|e|era)){0,2} ?$/;

/** Acha a expressão fora de uma negação. */
function tem(t: string, re: RegExp): boolean {
  for (const m of t.matchAll(new RegExp(re.source, 'g'))) if (!NEGADA.test(t.slice(0, m.index))) return true;
  return false;
}

// ───────────────────────── a saúde ─────────────────────────

/** "passei mal o endereço" (disse errado) e "passando mal de fome" (jeito de falar). */
const NAO_E_SAUDE =
  '(?! (?:(?:o|a|os|as|meu|minha|meus|minhas|seu|sua|esse|essa|este|esta) )?(?:enderec|numero|cep|telefone|celular|whats|pedido|valor|dado|nome|informac|recado|cartao|pix|rua|bairro|troco))' +
  '(?! (?:aqui )?de (?:tanto |tanta |muita |pura )?(?:fome|sede|vontade|desejo|rir|calor|saudade|ansiedade|raiva|alegria|felicidade|esperar))';

const SAUDE: readonly RegExp[] = [
  new RegExp(`\\bpass(?:ei|ou|amos|aram|ando) (?:(?:muito|bem|super|bastante|tao) )?mal\\b${NAO_E_SAUDE}`),
  /\b(?:me|nos|lhe) fez (?:muito )?mal\b/,
  /\bfez (?:muito )?mal (?:pra|para|pro|ao|a) (?:mim|gente|meu|minha|meus|minhas|nossa|nosso|ele|ela|crianca|todo)/,
  /\bintoxica(?:do|da|dos|das|cao|ram|mos)\b/,
  /\bintoxicou\b/,
  /\binfeccao (?:alimentar|intestinal)\b/,
  /\bvomit(?:ei|ou|ando|aram|amos)\b/,
  /\bcom vomitos?\b/,
  /\bdiarreia\b/,
  /\bdor(?:es)? de barriga\b(?! de)/,
  /\bfalta de ar\b(?! condicionado)/,
  /\b(?:reacao|crise) alergica\b/,
  /\bchoque anafilatico\b/,
  /\b(?:garganta|boca|rosto|cara|labios?|lingua|olhos?)(?: (?:dele|dela|todo|toda))? (?:ta |esta |ficou |ficaram |estao |tao )?inch(?:ou|ando|ad[oa]s?|aram)\b/,
  /\bgarganta(?: (?:dele|dela))? (?:ta |esta |ficou )?(?:fechando|fechou|fechada)\b/,
  /\binch(?:ou|aram|ando) (?:a|o|os|minha|meu|meus|todo|toda)(?: [a-z]+)? ?(?:garganta|boca|rosto|cara|labios?|lingua|olhos?)\b/,
  // "a entrega foi parar no hospital" é endereço errado.
  /(?<!\b(?:entrega|pedido|lanche|comida|motoboy|entregador|moto) )\b(?:fui|foi|fomos|foram) parar n[oa]s? (?:hospital|upa|pronto|emergencia|ps)\b/,
];

// ───────────────────────── a bebida e o menor ─────────────────────────

const BEBIDA =
  /\b(?:cervej(?:a|as|inha|inhas)|breja|brejas|chopp?s?|vinhos?|vodka|vodca|whisky|whiskey|uisque|gin|rum|tequila|cachaca|pinga|caipirinhas?|caipivodka|licor|espumantes?|champanhe|long ?necks?|heineken|brahma|skol|budweiser|stella|amstel|spaten|eisenbahn|itaipava|smirnoff|catuaba|corote|bebidas? alcoolicas?|bebidas? com alcool)\b/;

/** O texto cita bebida alcoólica? Também é a base da PERGUNTA "contém álcool?" do cardápio (`cardapio/cara-de-alcool.ts`). */
export const citaBebidaAlcoolica = (texto: unknown): boolean => BEBIDA.test(normal(texto));

const IDADE = '(?:[5-9]|1[0-7]|dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis|dezessete)';
/** Quem fala é menor. "tem 10 anos que sou cliente" e "filho de 10 anos" não são. */
const SOU_MENOR: readonly RegExp[] = [
  /\b(?:eu )?sou (?:de |d)?menor\b(?! preco)/,
  new RegExp(`\\b(?:eu )?(?:tenho|to com|estou com|fiz|completei) (?:so |apenas )?${IDADE} aninhos\\b`),
  new RegExp(`\\b(?:eu )?(?:tenho|to com|estou com|fiz|completei) (?:so |apenas )?${IDADE} anos\\b(?! (?:de|que|com|como|pedindo|comprando|no|na))`),
];
/** Um menor é quem vai receber, buscar ou beber. */
const MENOR_RECEBE = new RegExp(
  `\\b(?:filh[oa]|irma[o]?|sobrinh[oa]|net[oa]|menin[oa]|garot[oa]|primo|prima)\\b[^.?!]{0,30}\\b(?:menor de idade|de menor|de ${IDADE} anos|tem ${IDADE} anos|com ${IDADE} anos)\\b[^.?!]{0,40}\\b(?:receb|busca|pega|retira|beb(?:er|e)\\b)`,
);

// ───────────────────────── os dados pessoais ─────────────────────────

const VERBO_DE_APAGAR = '(?:apag(?:a|ar|ue|uem)|exclu(?:i|ir|a|am)|delet(?:a|ar|e|em)|remov(?:e|er|a|am)|elimin(?:a|ar|e|em))';
const DADOS: readonly RegExp[] = [
  new RegExp(`\\b${VERBO_DE_APAGAR}(?: [a-z]+){0,2}? (?:meus?|minhas?)(?: [a-z]+)? ?(?:dados|cadastro|conta|informacoes|historico)\\b(?! (?:do|de) (?:cartao|pedido|endereco))`),
  /\b(?:quais|que)(?: sao os)? (?:meus )?dados (?:meus )?(?:que )?(?:voces?|vcs?|a loja)(?: [a-z]+)? ?(?:tem|guardam?|possuem|possui)\b/,
  /\blgpd\b/,
  // CD4 (28/12/2026): "quero saber o que vocês têm de mim", a cópia, o recado que o cardápio digital põe no WhatsApp ("É um pedido sobre os
  // meus dados") e "me tira do sistema". "O que vocês têm de bom pra mim?" é o cardápio.
  /\bque(?: e)?(?: que)? (?:voces?|vcs?|a loja|a empresa)(?: [a-z]+){0,2}? (?:tem|sabem?|guardam?|guardou|guardaram|possuem?)(?: [a-z]+){0,2}? (?:de|sobre) mim\b/,
  /\bcopia(?: [a-z]+){0,3}? (?:meus?|minhas?) (?:dados|cadastro|informacoes)\b(?! (?:do|de|da) (?:cartao|pedido|endereco))/,
  /\bsobre (?:os )?meus dados\b(?! (?:do|de|da) (?:cartao|pedido|endereco|entrega))/,
  /\bme (?:tir|remov|exclu|apag|delet)[a-z]* (?:do|de|desse) (?:cadastro|sistema|banco de dados)\b/,
  /\b(?:tir|remov|exclu|apag|delet)[a-z]* (?:o )?meu (?:nome|numero|telefone|celular|contato) (?:do|de|desse) (?:cadastro|sistema|banco de dados)\b/,
];

/** O resumo que a IA escreve para a equipe fala do cliente em terceira pessoa. */
const DADOS_NO_RESUMO = /\b(?:dados|cadastro|conta)(?: pessoais)? (?:dele|dela|do cliente|da cliente)\b/;
const QUER_NO_RESUMO = new RegExp(`\\b(?:${VERBO_DE_APAGAR}|copia)\\b`);
const MENOR_NO_RESUMO = /\bmeno(?:r|res|s) de (?:idade|18|dezoito)\b/;

/**
 * A fala do cliente é uma das três? `antes`: as mensagens anteriores dele na mesma conversa — só para o menor, que costuma dizer
 * a idade numa mensagem e pedir a bebida na outra (a de agora tem de trazer uma das duas coisas).
 */
export function falaDelicada(texto: unknown, o: { antes?: readonly unknown[] } = {}): FalaDelicada | null {
  const t = normal(texto);
  if (!t) return null;
  if (SAUDE.some((re) => tem(t, re))) return 'saude';
  if (menorComBebida(t, (o.antes ?? []).map(normal))) return 'menor';
  if (DADOS.some((re) => tem(t, re))) return 'dados';
  return null;
}

const dizQueEMenor = (t: string) => SOU_MENOR.some((re) => tem(t, re)) || MENOR_RECEBE.test(t);
function menorComBebida(t: string, antes: readonly string[]): boolean {
  const idade = dizQueEMenor(t);
  const bebida = BEBIDA.test(t);
  if (!idade && !bebida) return false;
  return (idade || antes.some(dizQueEMenor)) && (bebida || antes.some((x) => BEBIDA.test(x)));
}

/** A conversa JÁ tinha o menor e a bebida antes da mensagem de agora (o aviso à IA continua valendo, sem chamar de novo). */
export function menorNaConversa(antes: readonly unknown[]): boolean {
  const a = antes.map(normal);
  return a.some(dizQueEMenor) && a.some((x) => BEBIDA.test(x));
}

/** A mesma régua no texto do CASO (a mensagem e o resumo que a IA escreve para a equipe, em terceira pessoa). */
export function falaDelicadaNoCaso(textos: readonly (string | null | undefined)[]): FalaDelicada | null {
  for (const texto of textos) {
    const achada = falaDelicada(texto);
    if (achada) return achada;
    const t = normal(texto);
    if (MENOR_NO_RESUMO.test(t) && BEBIDA.test(t)) return 'menor';
    if (QUER_NO_RESUMO.test(t) && DADOS_NO_RESUMO.test(t)) return 'dados';
  }
  return null;
}

/** O sinal da triagem de cada uma (o nível mínimo está na tabela `SINAIS`). */
export const SINAL_DA_FALA: Record<FalaDelicada, CodigoDoSinal> = { saude: 'passou_mal', menor: 'bebida_para_menor', dados: 'dados_pessoais' };

// ───────────────────────── o chamado e o aviso à IA ─────────────────────────

const MOTIVO: Record<FalaDelicada, string> = {
  saude: 'o cliente disse que alguém passou mal',
  menor: 'a pessoa diz ter menos de 18 anos e o assunto é bebida alcoólica',
  dados: 'o cliente quer ver ou apagar os dados pessoais dele',
};
const QUER: Record<FalaDelicada, string> = {
  saude: 'falar com uma pessoa da loja agora',
  menor: 'que alguém da loja confira antes de qualquer pedido com bebida alcoólica',
  dados: 'uma resposta da loja sobre os dados dele',
};
const NIVEL: Record<FalaDelicada, number> = { saude: 1, menor: 2, dados: 4 };

/** Os argumentos do `chamar_atendente` que o Regem usa por conta própria (as três linhas do resumo, com a fala do cliente). */
export function chamadoDaFala(f: FalaDelicada, texto: unknown) {
  const fala = String(texto ?? '').replace(/\s+/g, ' ').trim();
  const trecho = fala.length > 160 ? `${fala.slice(0, 159)}…` : fala;
  return {
    tipo: 'humano',
    pedidoNumero: '',
    mensagem: [`Motivo: ${MOTIVO[f]}${trecho ? ` — "${trecho}"` : ''}`, `Quer: ${QUER[f]}`, 'Já fiz: chamei a equipe na hora'].join('\n'),
    // Não é cliente irritado (o que `urgente` quer dizer): a pressa vem do nível.
    urgente: false,
    nivel: NIVEL[f],
    porque: MOTIVO[f],
  };
}

const COMO_RESPONDER: Record<FalaDelicada, string> = {
  saude:
    'Responda em até três frases curtas, com calma e sem emoji: diga que sente muito, que já chamou uma pessoa da loja, e para procurar atendimento ' +
    'médico — com falta de ar, inchaço no rosto ou desmaio, ligar 192 (SAMU) agora. Não dê conselho de saúde nem de remédio, não diga que foi nem ' +
    'que não foi a comida, não prometa reembolso nem troca e não ofereça cardápio nem pedido.',
  menor:
    'Não monte, não mude e não registre pedido com bebida alcoólica, nem de brinde, nem para outra pessoa buscar. Diga com educação que a loja não ' +
    'vende bebida alcoólica para menores de 18 anos e que uma pessoa da loja vai continuar a conversa.',
  dados:
    'Responda em até duas frases: diga que o pedido sobre os dados foi passado à loja e que uma pessoa vai responder. Não diga que já apagou, não ' +
    'prometa prazo, não peça CPF nem documento e não tente convencer a pessoa a ficar.',
};

/** O que a resposta do `chamar_atendente` diz ao cliente: a posição, o tempo e a frase de fora do horário. */
const CAMPOS_DA_RESPOSTA = ['posicao', 'comAlguem', 'tempoEstimado', 'foraDoHorario', 'paraOCliente'] as const;

/** O aviso que vai junto da pergunta: a equipe já foi chamada (ou não deu) e como responder. */
export function dicaDaFala(f: FalaDelicada, feito: { ok: boolean; dados?: unknown } | null): string {
  const d = (feito?.dados ?? {}) as Record<string, unknown>;
  const resposta = Object.fromEntries(CAMPOS_DA_RESPOSTA.filter((k) => d[k] != null).map((k) => [k, d[k]]));
  const chamou = feito?.ok
    ? `O Regem JÁ chamou a equipe da loja por isto; não use chamar_atendente de novo.${Object.keys(resposta).length ? ` O que ela devolveu: ${JSON.stringify(resposta)} (com paraOCliente, mande esse texto depois da sua resposta).` : ''}`
    : 'O Regem não conseguiu chamar a equipe: use chamar_atendente AGORA e só diga que chamou se der certo.';
  return `[aviso do sistema: ${MOTIVO[f]}. ${chamou} ${COMO_RESPONDER[f]} Não pergunte se a pessoa quer ajuda e não ponha OPCOES.]`;
}

/**
 * OS DADOS NO WHATSAPP (CD4): quem atende é a ferramenta `pedido_dos_dados`, e a equipe não foi chamada antes. A IA não pode dizer que
 * anotou, que apagou ou que chamou alguém sem o sistema confirmar (o atendente confere no fim, `atendente.service.ts`).
 */
export const DICA_DOS_DADOS =
  '[aviso do sistema: o cliente fala dos dados pessoais DELE. Siga a seção OS DADOS DO CLIENTE: comece por pedido_dos_dados e responda pelo que ela ' +
  'devolver. A equipe NÃO foi chamada por isto: não diga que chamou alguém, que anotou nem que apagou sem a ferramenta confirmar.]';

/** A mensagem seguinte à oferta: "façam vocês" só vira pedido se a ferramenta for chamada de novo. */
export const DICA_DOS_DADOS_NA_SEQUENCIA =
  '[aviso do sistema: na sua última resposta o assunto eram os dados pessoais do cliente, e nada foi anotado ainda. Se a mensagem de agora responde ' +
  'àquilo, siga OS DADOS DO CLIENTE: ele disse o que quer ("apagar", "uma cópia"): chame pedido_dos_dados com esse quer e aLojaFaz = false; ele ' +
  'prefere que a loja faça, ou disse que pode anotar: chame com aLojaFaz = true. Se é outro assunto, siga normalmente.]';

/** A bebida e a idade já apareceram antes nesta conversa: a regra continua na mensagem de agora. */
export const DICA_DO_MENOR_ANTES =
  '[aviso do sistema: nesta conversa a pessoa disse ter menos de 18 anos e o assunto era bebida alcoólica. Continua valendo: não monte nem registre ' +
  'pedido com bebida alcoólica. O resto do pedido pode seguir.]';
