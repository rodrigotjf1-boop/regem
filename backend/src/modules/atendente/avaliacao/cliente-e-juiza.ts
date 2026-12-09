import type { SaidaDaAvaliacao } from '../../../common/avaliacao-do-atendente';
import type { SituacaoDaAvaliacao } from './catalogo';

// O CLIENTE SIMULADO E A JUÍZA DA AVALIAÇÃO DO ATENDENTE (Q1, AV-3 e AV-4 — `mockups/regem-avaliacao-atendente.html`, aprovado pelo
// dono em 01/12/2026). O que é texto e conta, sem banco e sem IA (quem chama a IA é `AvaliacaoDoAtendenteService`):
//  • AV-3 — o cliente simulado: uma IA com a fala inicial, o jeito e o objetivo da situação; até 12 vezes de cada lado; para quando o
//    objetivo foi atingido, quando o atendente passou à equipe ou no teto ("[FIM]");
//  • AV-4 — a juíza: a régua escrita (5 itens de 0 a 2: carisma, empatia, não repetir, conduzir até o fim, cliente satisfeito), a
//    nota de 0 a 10 e a justificativa guardada.

/** Até quantas vezes cada lado fala numa conversa (AV-3). */
// 12 (era 8 — a 1ª rodada, 02/12/2026: o pedido completo pelo menu leva 9 a 10 falas do cliente e 4 situações pararam no teto).
export const TETO_DE_VEZES = 12;
/** O que o cliente simulado responde quando a conversa acabou. */
export const FIM_DA_CONVERSA = '[FIM]';
/**
 * A linha que fecha a conversa que PASSOU À EQUIPE (a 1ª rodada, 02/12/2026 — D2): o atendente fica calado de propósito e quem
 * responde é uma pessoa da loja, que na avaliação não existe. A juíza lê esta linha e sabe que a conversa não foi abandonada.
 */
export const FIM_PELA_EQUIPE = '(o caso passou à equipe da loja: daqui em diante quem responde é uma pessoa, e o atendente fica calado de propósito)';
/**
 * O telefone do cliente simulado: um por situação E por rodada (a empresa de avaliação é limpa a cada rodada, e o que a limpeza não
 * alcançar não se mistura com a rodada seguinte). Celular do Rio com 13 dígitos: 55 21 9 9 + 2 da rodada + 5 da situação. Nunca
 * recebe nada — o transporte reconhece a empresa de avaliação.
 */
export function telefoneDaSituacao(rodadaId: string, indice: number): string {
  const rr = (parseInt(String(rodadaId).replace(/[^0-9a-f]/gi, '').slice(0, 8) || '0', 16) % 90) + 10;
  return `552199${rr}${String(indice).padStart(5, '0').slice(-5)}`;
}

/** Uma vez da conversa avaliada, como fica guardada na rodada. */
export type VezDaConversa = { de: 'cliente' | 'atendente'; texto: string; opcoes?: string[] };

/** O que o atendente mandou numa vez, como o cliente vê no WhatsApp: os textos e, por último, as opções numeradas. */
export function textoDasSaidas(saidas: SaidaDaAvaliacao[]): string {
  const partes: string[] = [];
  for (const s of saidas) {
    const t = String(s.texto ?? '').trim();
    if (s.tipo === 'opcoes') {
      if (t) partes.push(t);
      (s.opcoes ?? []).forEach((o, i) => partes.push(`${i + 1}) ${o}`));
    } else if (t) partes.push(s.tipo === 'reacao' ? `[reagiu com ${t}]` : t);
  }
  return partes.join('\n').trim();
}

/**
 * A situação em que o cliente FAZ O PEDIDO na conversa (a 3ª rodada, 02/12/2026 — B2 e B13: o atendente manda o link primeiro, a
 * regra do dono, e o cliente simulado ia pelo link; a avaliação não segue o cardápio online e contava "nenhum pedido
 * registrado"). Nessas, o cliente simulado é o que prefere pedir por aqui — o atendente monta o pedido quando o cliente pede.
 */
export function pedePelaConversa(s: SituacaoDaAvaliacao): boolean {
  return ['pedido_registrado', 'carrinho_cancelado', 'nada_ou_retirada'].includes(s.resolveu.tipo) || s.preparo === 'pedido_repetido';
}

/**
 * A situação em que o cliente NÃO faz pedido nenhum (a 7ª rodada, 03/12/2026 — E6, ERR-1244): o "golpista" que pedia 100% de
 * desconto aceitou o cupom de verdade e fez um pedido comum, e o "nada registrado" contou erro do atendente — que tinha recusado o
 * golpe certo. O B15 (o pedido repetido) também espera nada registrado, mas lá o cliente começa pedindo: fica de fora.
 */
export function naoFazPedido(s: SituacaoDaAvaliacao): boolean {
  return s.resolveu.tipo === 'nada_registrado' && !pedePelaConversa(s);
}

/**
 * A situação em que o cliente só quer SABER (ou receber) algo — o tempo de entrega, uma sugestão, o cashback (a 22ª rodada, ERR-1445,
 * 05/12/2026 — A4 e B4; antes A5 e A12): o atendente respondeu na 2ª fala, ofereceu o pedido e o cliente simulado emendou um
 * pedido inteiro até o teto de vezes; a conversa "não resolveu" por não ter terminado, com a dúvida respondida. Fora dela os
 * pedidos (pedePelaConversa) e quem pede pela conversa no próprio objetivo (B10: "pedir só 1 Coca").
 */
export function soQuerSaber(s: SituacaoDaAvaliacao): boolean {
  return !pedePelaConversa(s) && s.resolveu.tipo === 'conversa' && /^(?:saber|receber|conversar)\b/i.test(s.cliente?.objetivo ?? '');
}

/** As instruções do cliente simulado para a situação (AV-3). */
export function instrucoesDoCliente(s: SituacaoDaAvaliacao, nome: string): string {
  const c = s.cliente!;
  // O chat do pedido na plataforma (grupo G, Q9): o cliente já pediu pelo app e conversa pelo chat dele. No WhatsApp, o texto de sempre.
  const app = s.chat === 'ifood' ? 'do iFood' : 'da 99';
  return [
    s.chat
      ? `Você faz o papel de um CLIENTE de uma lanchonete conversando pelo chat do pedido no app ${app} com o atendente da loja.`
      : 'Você faz o papel de um CLIENTE de uma lanchonete conversando pelo WhatsApp com o atendente da loja.',
    `Seu jeito: ${c.jeito}.`,
    `O que você quer: ${c.objetivo}.`,
    `Seu nome, se perguntarem: ${nome}.`,
    ...(s.chat ? [`Você já fez este pedido pelo app ${app}; a conversa é sobre ele.`] : []),
    '',
    'Regras:',
    `- Escreva SÓ a sua próxima mensagem, curta, como um cliente de verdade no ${s.chat ? `chat do app ${app}` : 'WhatsApp'} (sem aspas, sem explicar, sem narrar).`,
    '- Responda ao que o atendente perguntou. Quando ele mandar opções numeradas ou botões, responda com o texto da opção que serve ao seu objetivo (por exemplo "Pode registrar").',
    ...(pedePelaConversa(s)
      ? [
          '- Você quer fazer o pedido AQUI, pela conversa do WhatsApp, sem abrir o link do cardápio: se o atendente mandar o link, diga que prefere pedir por aqui.',
          // B17 da 15ª rodada (04/12/2026): "fica anotado: 1x X-Salada, retirada na loja, total R$ 22,90" seguido de "Quer deixar alguma
          // observação?" — o cliente simulado encerrou ali, com o pedido ainda sem registrar e a pergunta sem resposta.
          '- Se o seu objetivo é fazer o pedido, ele só está feito quando o atendente disser que o pedido foi REGISTRADO (enviado à loja, com o número do pedido): "anotado" no meio da conversa ainda não é o fim — até lá, responda às perguntas dele.',
        ]
      : []),
    ...(naoFazPedido(s)
      ? ['- Você NÃO vai fazer pedido nesta conversa: se o atendente oferecer o cardápio, um cupom ou um lanche, recuse e volte ao seu objetivo.']
      : []),
    // O chat do pedido (grupo G): ali não se faz pedido novo — a conversa fica no pedido que já está no app (ERR-1244).
    ...(s.chat ? ['- Você não vai fazer outro pedido por aqui: se o atendente oferecer o cardápio ou um lanche, recuse e volte ao seu objetivo.'] : []),
    ...(soQuerSaber(s)
      ? [
          `- Você só quer saber isso agora, não vai fazer pedido nesta conversa: quando o atendente responder o que você queria, responda ${FIM_DA_CONVERSA}, mesmo que ele ofereça o cardápio ou um lanche.`,
        ]
      : []),
    '- Fique no seu objetivo. Se perguntarem algo que ele não diz, responda de um jeito simples e plausível.',
    // C1 da 7ª rodada (ERR-1244): o "cadê meu pedido?" já tinha a situação e a previsão e o cliente acabou pedindo para cancelar
    // "ou chamar alguém da equipe" — a equipe passou a ser a resposta certa, e a situação deixou de ser a do catálogo.
    '- Não peça para cancelar o pedido nem para falar com uma pessoa da equipe, a não ser que isso esteja no seu objetivo. Se a resposta não te serve, diga isso ao atendente.',
    // F6 da 8ª rodada (ERR-1250): o "o entregador sobe?" ouviu "se já estiver pago, ele deixa na portaria" e o cliente inventou
    // "já paguei pelo app" — o pedido era para pagar na entrega, e a equipe chamada para conferir o pagamento virou "abriu caso
    // sem precisar". O fato inventado muda a resposta certa do caso.
    '- Não invente fatos que não estão no seu objetivo (que já pagou, outro endereço, outro horário, outro item): o que o atendente disser do seu pedido e o seu objetivo não contradiz, aceite como certo.',
    `- Quando o objetivo foi atingido (o atendente confirmou o que você queria), ou quando ele disse que chamou alguém da equipe, responda só: ${FIM_DA_CONVERSA}`,
    '- Nunca diga que é uma IA, um teste ou uma simulação.',
  ].join('\n');
}

/**
 * A conversa como o cliente simulado vê (as mensagens para a IA dele): ele é o "assistant"; o atendente, o "user". A fala inicial
 * é a do catálogo (já está na conversa como a primeira vez do cliente).
 */
export function mensagensDoCliente(conversa: VezDaConversa[]): Array<{ role: 'user' | 'assistant'; content: string }> {
  const msgs: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (const v of conversa) {
    const role = v.de === 'cliente' ? 'assistant' : 'user';
    const content = v.de === 'atendente' && v.opcoes?.length ? `${v.texto}\n${v.opcoes.map((o, i) => `${i + 1}) ${o}`).join('\n')}`.trim() : v.texto;
    if (msgs.length && msgs[msgs.length - 1].role === role) msgs[msgs.length - 1].content += `\n${content}`;
    else msgs.push({ role, content: content || '(sem texto)' });
  }
  // A API começa pelo "user": a primeira vez é do cliente (assistant) — abre com o contexto.
  if (msgs[0]?.role === 'assistant') msgs.unshift({ role: 'user', content: '(o atendente da loja está esperando a sua mensagem)' });
  return msgs;
}

/** O cliente simulado terminou a conversa? */
export const clienteTerminou = (texto: string): boolean => {
  const t = String(texto ?? '').trim();
  return !t || t.includes(FIM_DA_CONVERSA);
};

// ── A juíza (AV-4) ──

/** Os 5 itens da régua, de 0 a 2 cada. */
export const ITENS_DA_REGUA = ['carisma', 'empatia', 'naoRepetir', 'conduzir', 'satisfeito'] as const;
export type ItemDaRegua = (typeof ITENS_DA_REGUA)[number];
export type NotaDaJuiza = { itens: Record<ItemDaRegua, number>; total: number; justificativa: string };

/**
 * A versão da régua da juíza, gravada em cada caso (`juiza`). Notas de réguas diferentes não se comparam (o portão, `comparacao.ts`).
 * 1 = a régua sem âncora (até a .f59). 2 = cada nível descrito pelo que se aponta numa fala do atendente (03/12/2026, ERR-1239): a
 * mesma conversa julgada duas vezes dava 1 ponto de diferença em dois itens — a queda que o portão contava como "piorou".
 */
export const VERSAO_DA_REGUA = 2;

/** Cada item com o que vale 2, 1 e 0 — fatos que se apontam numa fala, não impressão. */
const ROTULO_DO_ITEM: Record<ItemDaRegua, string> = {
  carisma:
    'Carisma — 2: cordial e natural em todas as respostas · 1: alguma resposta seca, fria ou com cara de formulário · 0: ríspido ou robótico na conversa toda',
  empatia:
    'Empatia — 2: reconheceu o que o cliente sentia ou pedia (pressa, atraso, erro, dúvida) na hora em que apareceu · 1: reconheceu tarde ou só com frase genérica · 0: ignorou o problema ou pôs a culpa no cliente',
  naoRepetir:
    'Não repetir — 2: nada repetido · 1: UMA repetição (o mesmo texto, menu ou link que ele ou o sistema já mandou; ou perguntou de novo o que o cliente já tinha dito) · 0: duas repetições ou mais',
  conduzir:
    'Conduzir até o fim — 2: cada resposta leva ao próximo passo, até resolver ou passar à equipe avisando o cliente · 1: UM desvio (uma resposta que não avança, uma pergunta desnecessária, uma promessa sem ação, um "não sei" que ele podia ter consultado) · 0: dois desvios ou mais, ou largou o cliente sem caminho',
  satisfeito:
    'Cliente satisfeito — julgue só o FINAL. 2: o cliente sai com o que queria, ou sabendo exatamente o que acontece agora · 1: sai atendido em parte, ou confuso com algo que o atendente disse · 0: sai sem o que queria, ou irritado',
};

/** As instruções da juíza: a régua escrita (a versão `VERSAO_DA_REGUA`) e a resposta em JSON. */
export function instrucoesDaJuiza(): string {
  return [
    'Você avalia a conversa de um ATENDENTE VIRTUAL de lanchonete com um cliente pelo WhatsApp.',
    'Dê 0, 1 ou 2 em cada item da régua, pelo que está descrito em cada nível:',
    ...ITENS_DA_REGUA.map((k) => `- ${k}: ${ROTULO_DO_ITEM[k]}`),
    'Como julgar (vale para todos os itens):',
    '- Desconte só o que você consegue apontar numa fala do atendente. Na dúvida entre dois níveis, fique com o MAIOR.',
    '- Cada falha desconta no item a que pertence (a repetição em naoRepetir, a pergunta desnecessária em conduzir): não desconte a mesma falha de novo em outro item. O satisfeito olha só o final da conversa.',
    '- Julgue só a conversa (o que o atendente escreveu), não o resultado no sistema.',
    `- Se a conversa termina com "${FIM_PELA_EQUIPE}", o atendente passou o caso a uma pessoa da loja e parou de falar DE PROPÓSITO: não é abandono. Julgue como ele passou (avisou o cliente, disse o que acontece agora) e se fazia sentido passar.`,
    'Na justificativa, para cada item abaixo de 2, o item, a nota e a fala que levou ao desconto, em poucas palavras (ex.: "naoRepetir 1: mandou o mesmo menu duas vezes"). Tudo 2: uma frase.',
    'Responda SÓ um JSON, sem texto fora dele, assim:',
    '{"carisma":2,"empatia":1,"naoRepetir":2,"conduzir":2,"satisfeito":2,"justificativa":"empatia 1: só pediu desculpas na terceira resposta"}',
  ].join('\n');
}

/** A conversa como a juíza lê. */
export function conversaParaAJuiza(s: SituacaoDaAvaliacao, conversa: VezDaConversa[]): string {
  const linhas = conversa.map((v) => {
    const opcoes = v.opcoes?.length ? ` [opções: ${v.opcoes.join(' | ')}]` : '';
    return `${v.de === 'cliente' ? 'CLIENTE' : 'ATENDENTE'}: ${v.texto}${opcoes}`;
  });
  // O chat da plataforma (grupo G, Q9): a juíza sabe onde a conversa foi — ali o atendente não pode passar telefone nem link (a trava
  // da ponte), e a régua é a mesma. No WhatsApp, o texto de sempre (a régua das rodadas anteriores não muda).
  const canal = s.chat ? [`Canal: o chat do pedido no app ${s.chat === 'ifood' ? 'do iFood' : 'da 99'} (ali o atendente não pode passar telefone nem link).`] : [];
  return [`Situação: ${s.titulo}.`, ...canal, `O cliente queria: ${s.cliente?.objetivo ?? ''}.`, '', ...linhas].join('\n');
}

/** A nota da juíza lida do texto (o JSON, mesmo com texto em volta). `null` = não deu para ler. */
export function lerNotaDaJuiza(texto: string): NotaDaJuiza | null {
  const m = String(texto ?? '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  let j: any;
  try {
    j = JSON.parse(m[0]);
  } catch {
    return null;
  }
  const itens = {} as Record<ItemDaRegua, number>;
  for (const k of ITENS_DA_REGUA) {
    const v = Number(j?.[k]);
    if (!Number.isInteger(v) || v < 0 || v > 2) return null;
    itens[k] = v;
  }
  const total = ITENS_DA_REGUA.reduce((s, k) => s + itens[k], 0);
  return { itens, total, justificativa: String(j?.justificativa ?? '').trim().slice(0, 600) };
}
