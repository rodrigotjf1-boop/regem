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

/** As instruções do cliente simulado para a situação (AV-3). */
export function instrucoesDoCliente(s: SituacaoDaAvaliacao, nome: string): string {
  const c = s.cliente!;
  return [
    'Você faz o papel de um CLIENTE de uma lanchonete conversando pelo WhatsApp com o atendente da loja.',
    `Seu jeito: ${c.jeito}.`,
    `O que você quer: ${c.objetivo}.`,
    `Seu nome, se perguntarem: ${nome}.`,
    '',
    'Regras:',
    '- Escreva SÓ a sua próxima mensagem, curta, como um cliente de verdade no WhatsApp (sem aspas, sem explicar, sem narrar).',
    '- Responda ao que o atendente perguntou. Quando ele mandar opções numeradas ou botões, responda com o texto da opção que serve ao seu objetivo (por exemplo "Pode registrar").',
    ...(pedePelaConversa(s)
      ? ['- Você quer fazer o pedido AQUI, pela conversa do WhatsApp, sem abrir o link do cardápio: se o atendente mandar o link, diga que prefere pedir por aqui.']
      : []),
    '- Fique no seu objetivo. Se perguntarem algo que ele não diz, responda de um jeito simples e plausível.',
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

const ROTULO_DO_ITEM: Record<ItemDaRegua, string> = {
  carisma: 'Carisma (simpático, natural, sem robô)',
  empatia: 'Empatia (acolhe o cliente e o problema dele)',
  naoRepetir: 'Não repetir (não repete o que o sistema já mandou nem pergunta de novo o que o cliente disse)',
  conduzir: 'Conduzir até o fim (leva o cliente ao próximo passo até resolver ou passar à equipe)',
  satisfeito: 'Cliente satisfeito (o cliente sai da conversa atendido)',
};

/** As instruções da juíza: a régua escrita e a resposta em JSON. */
export function instrucoesDaJuiza(): string {
  return [
    'Você avalia a conversa de um ATENDENTE VIRTUAL de lanchonete com um cliente pelo WhatsApp.',
    'Dê de 0 a 2 em cada item da régua (0 = não fez, 1 = em parte, 2 = fez bem):',
    ...ITENS_DA_REGUA.map((k) => `- ${k}: ${ROTULO_DO_ITEM[k]}`),
    'Julgue só a conversa (o que o atendente escreveu), não o resultado no sistema.',
    `Se a conversa termina com "${FIM_PELA_EQUIPE}", o atendente passou o caso a uma pessoa da loja e parou de falar DE PROPÓSITO: não é abandono. Julgue como ele passou (avisou o cliente, disse o que acontece agora) e se fazia sentido passar.`,
    'Responda SÓ um JSON, sem texto fora dele, assim:',
    '{"carisma":2,"empatia":1,"naoRepetir":2,"conduzir":2,"satisfeito":1,"justificativa":"uma ou duas frases"}',
  ].join('\n');
}

/** A conversa como a juíza lê. */
export function conversaParaAJuiza(s: SituacaoDaAvaliacao, conversa: VezDaConversa[]): string {
  const linhas = conversa.map((v) => {
    const opcoes = v.opcoes?.length ? ` [opções: ${v.opcoes.join(' | ')}]` : '';
    return `${v.de === 'cliente' ? 'CLIENTE' : 'ATENDENTE'}: ${v.texto}${opcoes}`;
  });
  return [`Situação: ${s.titulo}.`, `O cliente queria: ${s.cliente?.objetivo ?? ''}.`, '', ...linhas].join('\n');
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
