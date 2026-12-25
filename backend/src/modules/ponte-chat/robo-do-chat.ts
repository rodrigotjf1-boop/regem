/* eslint-disable @typescript-eslint/no-explicit-any */
import { ehSoAgradecimento } from './casos-do-chat';
import { TEXTO_MAX, primeiroNome, temContatoProibido } from './texto-do-chat';
import type { ResumoDoRobo } from '../atendimento/resumo-do-robo';
import type { ModoEntrega } from '../entregador/modo-entrega';
import { calcularCobranca } from '../entregador/cobranca';
import { agendamentoIfood } from '../delivery/adapters';
import { reaisDeCentavos } from '../delivery/valor-na-porta';
import { acompanharPedido } from '../whatsapp/acompanhar-pedido';
import type { PrazoDoPedido } from '../../common/prazo-do-pedido';
import { quandoDoAgendado } from '../../common/pedido-agendado';
import { type SituacaoDaEquipe, fraseForaDoHorario, textoDaVolta } from '../atendimento/horario-da-equipe';

// O ROBÔ NO CHAT DO iFOOD E DA 99 (ponte do chat, Etapa 3 — protótipo `mockups/regem-central-atendimento.html` v3: "o robô
// responde no chat com o dado do pedido (cozinha, saída, entregador, previsão). O que ele não resolve vira caso com o
// resumo, e ele diz ao cliente que a equipe já foi chamada"). Robô PRÓPRIO do Regem, por REGRAS — sem IA: ele só fala do
// que o Regem sabe do pedido (a situação e a previsão), com frases fixas que já passam na trava da plataforma; o resto
// é da equipe. O agente de IA do WhatsApp (n8n) pode assumir depois — fica como evolução.
//
// Ligado em Delivery › Configurações › Atendimento › "iFood e 99 · chat pela ponte" › "Robô responde no chat"
// (`robo_config.chat_robo_responde`, nasce desligado). Por conversa (= o pedido), na entrada das mensagens:
//   • caso aberto (com alguém ou na fila) → o robô fica QUIETO (a equipe já está nela) — o RECADO que espera a abertura
//     (mig 379, fora do horário da equipe) não conta: quem chama passa `casoAberto` falso e o robô segue respondendo;
//   • agradecimento curto → nada (nem resposta, nem caso);
//   • "cadê meu pedido?" / previsão, com o pedido ligado e situação que ele sabe dizer → RESPONDE (sem caso), no máximo
//     2 vezes por pedido por hora — a 3ª pergunta é de quem precisa de uma pessoa;
//   • o resto (reclamação, troca, pedido entregue que "não chegou", cancelado…) → CHAMA A EQUIPE: o caso abre com o
//     resumo do robô e o cliente recebe, uma vez, "já chamei a equipe".

export type Intencao = 'onde_esta' | 'agradecimento' | 'outra';

/** O texto em minúsculas, sem acento e sem pontuação, com um espaço entre as palavras. */
export function normalizar(texto: string | null | undefined): string {
  return String(texto ?? '')
    .toLocaleLowerCase('pt-BR')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Onde está / quando chega / vai demorar. */
const ONDE_ESTA =
  /\b(cade|onde (esta|ta|anda|fica) (o |meu )?(meu )?pedido|onde (esta|ta)\b|ja saiu|saiu ja|vai demorar|demora|demorando|atrasad\w*|quanto tempo|previsao|que horas|a que horas|chega quando|quando chega|ta chegando|esta chegando|falta muito|ainda nao chegou|nao chegou|ta vindo|esta vindo|vem quando)\b/;
/** Reclamação, troca, cancelamento, reembolso, endereço, raiva: é da equipe, mesmo junto de um "cadê". */
const DA_EQUIPE =
  /\b(errad\w*|faltou|veio sem|veio faltando|frio|fria|estragad\w*|cru|crua|cancel\w*|reembols\w*|devolv\w*|estorn\w*|troco|endereco|trocar|troca|mudar|alterar|reclam\w*|pessimo|horrivel|absurdo|vergonha|ridiculo|nunca mais|procon)\b/;
/** Cliente chateado: o caso nasce urgente. */
const CHATEADO = /\b(absurdo|vergonha|ridiculo|pessimo|horrivel|nunca mais|procon|palhacada|descaso|raiva)\b/;

export function intencaoDoCliente(texto: string | null | undefined): Intencao {
  if (ehSoAgradecimento(texto)) return 'agradecimento';
  const t = normalizar(texto);
  if (!t || t.length > 160) return 'outra'; // texto longo costuma explicar um problema: é da equipe
  if (DA_EQUIPE.test(t)) return 'outra';
  return ONDE_ESTA.test(t) ? 'onde_esta' : 'outra';
}

export const ehChateado = (texto: string | null | undefined) => CHATEADO.test(normalizar(texto));

export type PedidoDoRobo = {
  status: string;
  despachadoEm: string | Date | null;
  /** Quem entrega (`modoEntrega`, a regra única): a loja, o entregador da plataforma, ou é retirada. */
  modo: ModoEntrega;
  cliente: string | null;
  canal: 'ifood' | '99food';
  /**
   * O pedido AGENDADO (CH-6 do `mockups/regem-chat-ponte-como-whatsapp.html`): o horário marcado (`agendadoDoPedido` — a
   * coluna `agendamento` ou, no iFood, o `SCHEDULED` do pedido). Até a hora, a situação é "agendado para…", não "em preparo".
   */
  agendadoPara?: string | Date | null;
};

const dataOuNull = (v: unknown): Date | null => {
  if (v == null || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
};

/**
 * O horário do pedido AGENDADO (CH-6): a coluna `agendamento` (o cardápio, a encomenda e o iFood pelo polling); sem ela, o
 * iFood marcado como `SCHEDULED` (a mesma leitura do `agendamentoIfood` — o webhook não preenche a coluna). Sem nada, null.
 */
export function agendadoDoPedido(l: { agendamento?: unknown; raw?: unknown; canal?: unknown }): Date | null {
  const coluna = dataOuNull(l.agendamento);
  if (coluna) return coluna;
  if (String(l.canal ?? '') !== 'ifood') return null;
  let raw: any = l.raw;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return agendamentoIfood(raw);
}

/** O agendado AINDA por começar (status novo ou confirmado e a hora marcada no futuro): "hoje às 19:30". Senão, null. */
export function agendadoAindaPorVir(p: Pick<PedidoDoRobo, 'status' | 'agendadoPara'>, agora: Date = new Date()): string | null {
  const d = dataOuNull(p.agendadoPara);
  if (!d || !['novo', 'confirmado'].includes(p.status) || d.getTime() <= agora.getTime()) return null;
  return quandoDoAgendado(d, agora).texto.replace(', ', ' às ');
}

const horaDe = (iso: string | Date | null): string | null => {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }).replace(':', 'h');
};

/**
 * A resposta do robô ao "cadê meu pedido?", pelo que o Regem sabe do pedido. `null` = ele não sabe dizer (entregue,
 * concluído, cancelado, situação desconhecida) — aí chama a equipe. `horaPrevista` no formato do aviso "saiu" ("20h15").
 */
export function respostaDoRobo(p: PedidoDoRobo, horaPrevista: string | null, agora: Date = new Date()): string | null {
  const nome = primeiroNome(p.cliente);
  const oi = nome ? `Oi, ${nome}!` : 'Oi!';
  const doApp = p.canal === 'ifood' ? 'do iFood' : 'da 99';
  const chega = horaPrevista ? ` Chega por volta das ${horaPrevista}.` : '';
  const retirada = p.modo === 'retirada';
  const daPlataforma = p.modo === 'logistica_canal';
  const agendado = agendadoAindaPorVir(p, agora);
  let t: string | null = null;
  switch (p.status) {
    case 'novo':
    case 'confirmado':
      // CH-6: o agendado ainda não está em preparo. A hora marcada é a da entrega (ou da retirada): é ela que responde "que horas
      // chega?" (G6 da rodada de 25/12, ERR-1985).
      if (agendado) {
        t = `${oi} Seu pedido está agendado: a ${retirada ? 'retirada' : 'entrega'} está marcada para ${agendado}. A loja começa a preparar mais perto da hora.`;
        break;
      }
      t = retirada
        ? `${oi} Seu pedido está sendo preparado e logo fica pronto para retirar.`
        : `${oi} Seu pedido está sendo preparado e sai em breve.${daPlataforma ? '' : chega}`;
      break;
    case 'pronto':
      t = retirada
        ? `${oi} Seu pedido está pronto: já pode retirar na loja.`
        : daPlataforma
          ? `${oi} Seu pedido está pronto, esperando o entregador ${doApp}.`
          : `${oi} Seu pedido está pronto e sai em instantes.${chega}`;
      break;
    case 'despachado': {
      if (retirada) break;
      if (daPlataforma) {
        t = `${oi} Seu pedido já saiu com o entregador ${doApp}. Dá para acompanhar pelo app ${doApp}.`;
        break;
      }
      const saiu = horaDe(p.despachadoEm);
      t = `${oi} Seu pedido saiu${saiu ? ` às ${saiu}` : ''}${horaPrevista ? ` e chega por volta das ${horaPrevista}` : ' e já está a caminho'}.`;
      break;
    }
    default:
      t = null;
  }
  // As frases são fixas, mas a regra da plataforma vale para tudo o que sai (e o nome vem do pedido).
  if (!t || t.length > TEXTO_MAX || temContatoProibido(t)) return null;
  return t;
}

/** O que o robô diz uma vez, quando chama a equipe. */
export const CHAMEI_A_EQUIPE = 'Já chamei a equipe da loja. Em instantes alguém responde por aqui.';

/** Fora do horário, quando a frase da loja e a padrão não passam na trava da plataforma (não acontece com a padrão). */
export const FORA_DO_HORARIO_FIXA = 'Nossa equipe não está agora. Já deixei o seu recado aqui e respondemos assim que começarmos.';

/**
 * HORÁRIO DA EQUIPE (mig 379): o que o robô diz no lugar do "Já chamei a equipe" quando o caso nasceu RECADO (fora do
 * horário): a frase da loja com o dia e a hora em que a equipe volta (pelo `ate` do recado). Tudo o que sai no chat da
 * plataforma passa pela trava dela (nada de telefone, WhatsApp, Instagram ou link) e cabe em 300 letras; se a frase da
 * loja não passa, vai a padrão; se nem ela, uma frase fixa sem hora.
 */
export function fraseForaDoHorarioNoChat(equipe: SituacaoDaEquipe | null | undefined, recado: { ate?: unknown } | null | undefined): string {
  const ate = typeof recado?.ate === 'string' ? new Date(recado.ate) : null;
  const volta = textoDaVolta(ate && !Number.isNaN(ate.getTime()) ? ate : (equipe?.voltaEm ?? null));
  const candidatas = [fraseForaDoHorario(equipe?.textoFora ?? null, volta), fraseForaDoHorario(null, volta)];
  return candidatas.find((t) => t.length <= TEXTO_MAX && !temContatoProibido(t)) ?? FORA_DO_HORARIO_FIXA;
}

/**
 * Por que nada do Regem sai pelo canal agora: nenhum PC da ponte responde por ele, ou as mensagens pararam de sair com a ponte
 * ligada e logada (`canal-mudo.ts` — em 09/12/2026 o iFood trocou a tela do Gestor e o robô "respondeu" por 15 noites ao nada).
 */
export type SemEnvio = 'sem_ponte' | 'mudo';

/** O chat de cada plataforma, como a equipe lê: "pelo chat do iFood", "pelo chat da 99". */
export const doChat = (canal: string): string => (canal === 'ifood' ? 'do iFood' : 'da 99');
/** Por onde a equipe responde quando o Regem não consegue: a tela da própria plataforma. */
export const TELA_DA_PLATAFORMA: Record<'ifood' | '99food', string> = { ifood: 'Gestor de Pedidos do iFood', '99food': 'portal da 99' };

/** O "já fiz" do caso quando o robô não pôde responder: o que não aconteceu e, com o canal mudo, por onde a equipe responde. */
export function naoRespondeu(canal: 'ifood' | '99food', porque: SemEnvio): string {
  return porque === 'mudo'
    ? `Não respondeu: as mensagens do Regem não estão saindo pelo chat ${doChat(canal)} agora. Responda pelo ${TELA_DA_PLATAFORMA[canal]}.`
    : `Não respondeu: nenhum PC da ponte envia pelo chat ${doChat(canal)} agora`;
}

/** No máximo tantas respostas do robô por pedido na última hora — depois, a pergunta repetida vai para uma pessoa. */
export const RESPOSTAS_POR_HORA = 2;

export type Decisao =
  | { acao: 'responder'; texto: string }
  | { acao: 'chamar_equipe'; resumo: ResumoDoRobo; urgente: boolean }
  | { acao: 'quieto' }
  | { acao: 'nada' };

export function decidir(c: {
  intencao: Intencao;
  casoAberto: boolean;
  respostasNaHora: number;
  pedido: PedidoDoRobo | null;
  horaPrevista: string | null;
  fala: string;
  canal: 'ifood' | '99food';
  /**
   * Algum PC da ponte ENVIA pelo canal agora (a regra do `pegar`)? Sem ele (pausada, sem login, ou a 99 só lendo — 4a),
   * o robô não fala: o que ele dissesse ficaria na fila e cairia em 30 min, e o cliente ficaria sem resposta e sem caso.
   */
  envia?: boolean;
  /** Com `envia: false`, o motivo (padrão: nenhum PC da ponte responde). */
  semEnvio?: SemEnvio | null;
}): Decisao {
  if (c.casoAberto) return { acao: 'quieto' };
  if (c.intencao === 'agradecimento') return { acao: 'nada' };
  const envia = c.envia !== false;
  const resposta = envia && c.intencao === 'onde_esta' && c.pedido && c.respostasNaHora < RESPOSTAS_POR_HORA ? respostaDoRobo(c.pedido, c.horaPrevista) : null;
  if (resposta) return { acao: 'responder', texto: resposta };
  const chateado = ehChateado(c.fala);
  const plataforma = c.canal === 'ifood' ? 'do iFood' : 'da 99';
  const motivo =
    c.intencao === 'onde_esta'
      ? c.respostasNaHora >= RESPOSTAS_POR_HORA
        ? 'Perguntou de novo pelo pedido (o robô já respondeu)'
        : envia
          ? 'Perguntou pelo pedido (o robô não tem como dizer)'
          : 'Perguntou pelo pedido'
      : `Mensagem no chat ${plataforma}`;
  return {
    acao: 'chamar_equipe',
    urgente: chateado,
    resumo: {
      // "cliente chateado" vem do humor (a tela junta ao motivo — não repetir aqui).
      motivo,
      quer: String(c.fala ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) || null,
      jaFez: envia ? 'Avisou o cliente no chat que chamou a equipe da loja' : naoRespondeu(c.canal, c.semEnvio ?? 'sem_ponte'),
      humor: chateado ? 'chateado' : null,
    },
  };
}

// ───────────────────────── o ATENDENTE VIRTUAL no chat (F5 do atendente virtual, mig 383) ─────────────────────────
// `robo_config.chat_robo_modo` (nasce 'regras' = nada muda): com 'atendente', a conversa vai ao robô com IA do n8n (o mesmo
// do WhatsApp e do Direct — chave `chat:`) no lugar das frases fixas; o que ele escreve passa pela trava da plataforma
// (`texto-do-chat.ts`). As regras de ANTES de responder são as mesmas do robô por regras (caso aberto = quieto, agradecimento
// = nada) e o atendente nunca deixa a conversa sem nada: sem quem envie pelo canal, sem o robô pronto nesta instalação (o
// endereço e a senha do robô) ou sem cardápio ativo para ele consultar, vale o robô por regras; a entrega ao n8n que falha
// também cai nas regras (quem chama refaz a decisão em modo 'regras'). Limite de segurança: 8 falas do atendente por pedido
// por hora — passou disso, a equipe (como a 3ª pergunta do robô por regras).

export const MODOS_DO_ROBO_NO_CHAT = ['regras', 'atendente'] as const;
export type ModoDoRoboNoChat = (typeof MODOS_DO_ROBO_NO_CHAT)[number];
/** O modo como veio do banco: só 'atendente' liga o atendente virtual; o resto (sem coluna, nulo, lixo) é 'regras'. */
export const modoDaLinha = (v: unknown): ModoDoRoboNoChat => (v === 'atendente' ? 'atendente' : 'regras');

/** No máximo tantas falas (mensagens) do atendente virtual por pedido na última hora — depois, a equipe. */
export const FALAS_DO_ATENDENTE_POR_HORA = 8;

export type DecisaoNoChat = Decisao | { acao: 'atendente' };

/**
 * A decisão de uma conversa do lote, nos dois modos. 'regras' = `decidir`, sem tirar nem pôr (nada muda para quem não
 * escolheu o atendente). 'atendente': quieto e nada como as regras; sem quem envie ou sem o atendente pronto → `decidir`;
 * 8 falas do atendente na hora → chama a equipe; senão → `atendente` (a fala vai ao robô com IA, sem caso).
 */
export function decidirNoChat(
  c: Parameters<typeof decidir>[0] & { modo: ModoDoRoboNoChat; atendentePronto: boolean; falasDoAtendenteNaHora: number },
): DecisaoNoChat {
  if (c.modo !== 'atendente') return decidir(c);
  if (c.casoAberto) return { acao: 'quieto' };
  if (c.intencao === 'agradecimento') return { acao: 'nada' };
  if (c.envia === false || !c.atendentePronto) return decidir(c);
  if (c.falasDoAtendenteNaHora >= FALAS_DO_ATENDENTE_POR_HORA) return chamarPeloLimite(c.fala);
  return { acao: 'atendente' };
}

/** O caso que o limite de falas do atendente abre (a regra é uma só: a entrada e a resposta do robô usam esta). */
export function chamarPeloLimite(fala: string | null | undefined): Extract<Decisao, { acao: 'chamar_equipe' }> {
  const chateado = ehChateado(fala);
  return {
    acao: 'chamar_equipe',
    urgente: chateado,
    resumo: {
      motivo: `O atendente virtual já respondeu ${FALAS_DO_ATENDENTE_POR_HORA} vezes a este pedido na última hora`,
      quer: String(fala ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) || null,
      jaFez: 'Avisou o cliente no chat que chamou a equipe da loja',
      humor: chateado ? 'chateado' : null,
    },
  };
}

// ───────────────────────── o pedido INTEIRO para o atendente no chat (F2a da Q9 — CH-1 a CH-8) ─────────────────────────
// Protótipo `mockups/regem-chat-ponte-como-whatsapp.html` (aprovado pelo dono em 09/12/2026 com as recomendadas): no chat
// do iFood e da 99 o atendente só sabia a situação e a previsão, e passava à equipe o que o WhatsApp resolve sozinho (o
// recado à entrega, "o que eu pedi?", o troco, o agendado, "vai atrasar?"). Agora o pedido da conversa leva os itens, a
// observação, o pagamento, o agendado, a hora que o app prometeu e o destino do recado — nunca telefone (a plataforma
// proíbe contato no chat). CH-4 (o dono, 09/12): hoje a loja despacha o iFood e a 99 pela Eclética, sem o entregador marcado
// no Regem — o recado vai à tela da loja; com o despacho pelo Regem (F2c), ao app do entregador marcado.

/**
 * As situações em que o pedido ainda está andando (o recado ainda serve). A MESMA lista no SQL dos dois pedidos da CH-8
 * (`recado-da-entrega.ts`) — V74.
 */
export const STATUS_EM_ANDAMENTO = ['novo', 'confirmado', 'pronto', 'despachado'] as const;
const EM_ANDAMENTO = new Set<string>(STATUS_EM_ANDAMENTO);

/** Para onde vai o recado do cliente à entrega: o app do entregador da loja marcado, a tela da loja, ou não dá (null). */
export type DestinoDoRecado = 'entregador' | 'loja' | null;

/** Por que o recado não dá — o motivo que a ferramenta devolve e que as instruções explicam (V131). */
export type RecadoNaoDa = 'dois_pedidos' | 'pedido_encerrado' | 'retirada' | 'entregador_da_plataforma';

/**
 * A REGRA ÚNICA do recado à entrega (V74): o campo `recadoVaiPara` do pedido e a ferramenta `recado_para_a_entrega` decidem
 * por aqui. CH-8: com dois pedidos do cliente em andamento (a 99 liga a conversa pelo cliente, não pelo pedido), não dá —
 * o atendente pergunta qual é. Só a entrega da LOJA em andamento recebe recado: na retirada não há entrega, e o entregador da
 * plataforma o Regem não alcança. Saiu com o entregador da loja marcado → o app dele; senão → a tela da loja. `entregadorId` só
 * vem com o app dele LIGADO agora (`entregadorDoRecadoSql`, ERR-1943).
 */
export function destinoDoRecado(p: { status: string; modo: ModoEntrega; entregadorId?: unknown; doisPedidos?: boolean }): {
  vaiPara: DestinoDoRecado;
  naoDa: RecadoNaoDa | null;
} {
  if (p.doisPedidos === true) return { vaiPara: null, naoDa: 'dois_pedidos' };
  if (!EM_ANDAMENTO.has(p.status)) return { vaiPara: null, naoDa: 'pedido_encerrado' };
  if (p.modo === 'retirada') return { vaiPara: null, naoDa: 'retirada' };
  if (p.modo === 'logistica_canal') return { vaiPara: null, naoDa: 'entregador_da_plataforma' };
  const marcado = /^[0-9a-f-]{36}$/i.test(String(p.entregadorId ?? '').trim());
  return { vaiPara: p.status === 'despachado' && marcado ? 'entregador' : 'loja', naoDa: null };
}

/** Para onde vai o que o cliente pede a quem prepara: o cartão e a via da cozinha, a tela da loja, ou não dá (null). */
export type DestinoDaCozinha = 'cozinha' | 'loja' | null;

/** Por que o recado à cozinha não dá — o motivo que a ferramenta devolve (V131). */
export type CozinhaNaoDa = 'dois_pedidos' | 'pedido_encerrado' | 'ja_saiu' | 'com_a_equipe';

/**
 * A REGRA ÚNICA do recado à cozinha (CH-9 e CH-10, V74): o campo `recadoParaACozinha`, a ferramenta `recado_para_a_cozinha` e a
 * observação pedida pelo app do iFood decidem por aqui. Quem entrega não importa — a comida ainda está na loja. Sendo feito → a
 * cozinha; pronto, ou esperando no balcão → a tela da loja, que vê se ainda dá. A loja que desligou "O robô faz mudanças simples"
 * recebe o pedido pela equipe.
 */
export function destinoDaCozinha(p: { status: string; modo: ModoEntrega; mudaPedido?: unknown; doisPedidos?: boolean }): {
  vaiPara: DestinoDaCozinha;
  naoDa: CozinhaNaoDa | null;
} {
  if (p.doisPedidos === true) return { vaiPara: null, naoDa: 'dois_pedidos' };
  if (!EM_ANDAMENTO.has(p.status)) return { vaiPara: null, naoDa: 'pedido_encerrado' };
  if (p.status === 'despachado' && p.modo !== 'retirada') return { vaiPara: null, naoDa: 'ja_saiu' };
  if (p.mudaPedido === false) return { vaiPara: null, naoDa: 'com_a_equipe' };
  return { vaiPara: p.status === 'novo' || p.status === 'confirmado' ? 'cozinha' : 'loja', naoDa: null };
}

const limpo = (v: unknown, max: number): string => {
  const s = typeof v === 'string' || typeof v === 'number' ? String(v) : '';
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

/** No máximo tantos itens no texto (o resto vira "e mais N itens"). */
export const ITENS_NO_TEXTO = 20;

/**
 * Os itens do pedido em uma linha (CH-1): "1× X-Salada (Batata frita) — obs.: sem cebola; 2× Coca-Cola lata". Os campos do
 * item da plataforma (`adapters.ts`): `descricao`, `quantidade`, `complementos` (o texto dos escolhidos) e `observacao`.
 * Sem itens legíveis, null.
 */
export function itensParaOAtendente(itens: unknown): string | null {
  let lista: any[] = [];
  if (Array.isArray(itens)) lista = itens;
  else if (typeof itens === 'string') {
    try {
      const j = JSON.parse(itens);
      if (Array.isArray(j)) lista = j;
    } catch {
      /* texto que não é lista: sem itens */
    }
  }
  const partes: string[] = [];
  for (const it of lista.slice(0, ITENS_NO_TEXTO)) {
    const nome = limpo(it?.descricao ?? it?.nome, 80);
    if (!nome) continue;
    const q = Number(it?.quantidade);
    const qtd = Number.isFinite(q) && q > 0 ? (Number.isInteger(q) ? String(q) : q.toLocaleString('pt-BR')) : '1';
    const compl = limpo(it?.complementos, 120);
    const obs = limpo(it?.observacao, 120);
    partes.push(`${qtd}× ${nome}${compl ? ` (${compl})` : ''}${obs ? ` — obs.: ${obs}` : ''}`);
  }
  if (!partes.length) return null;
  const resto = lista.length - ITENS_NO_TEXTO;
  return `${partes.join('; ')}${resto > 0 ? `; e mais ${resto} ${resto === 1 ? 'item' : 'itens'}` : ''}`;
}

const reais = (v: number) => reaisDeCentavos(Math.round(v * 100)).replace(/\s/g, ' ');

/**
 * O pagamento em uma frase (CH-1), pela MESMA conta do que o entregador cobra na porta (`calcularCobranca`, V74): pago pelo
 * app, ou o que falta pagar na entrega (na retirada) por forma, com o troco ("Dinheiro R$ 52,90 — troco para R$ 100,00").
 * Sem o detalhe dos pagamentos e sem o pedido quitado, só a forma que veio — nunca um valor a cobrar que o Regem não sabe.
 */
export function pagamentoParaOAtendente(
  l: { pagamentos?: unknown; pago?: unknown; total?: unknown; valorPagoCliente?: unknown; trocoPara?: unknown; formaPagamento?: unknown },
  o: { canal: 'ifood' | '99food'; retirada: boolean },
): string | null {
  let pagamentos: unknown = l.pagamentos;
  if (typeof pagamentos === 'string') {
    try {
      pagamentos = JSON.parse(pagamentos);
    } catch {
      pagamentos = null;
    }
  }
  const pago = l.pago === true || l.pago === 't' || l.pago === 'true';
  const c = calcularCobranca({ pagamentos, pago, total: l.total, valorPagoCliente: l.valorPagoCliente, trocoPara: l.trocoPara });
  const doApp = o.canal === 'ifood' ? 'do iFood' : 'da 99';
  const onde = o.retirada ? 'na retirada' : 'na entrega';
  if (!c.cobrancaDetalhada && !pago) {
    const forma = limpo(l.formaPagamento, 60);
    return forma ? `Forma de pagamento: ${forma}` : null;
  }
  if (c.prepago) return `Pago pelo app ${doApp} (nada a pagar ${onde})`;
  const formas = c.formasNaEntrega.filter((f) => f.valor > 0).map((f) => `${limpo(f.rotulo, 40) || 'Pagamento'} ${reais(f.valor)}`);
  const quanto = formas.length ? formas.join(' + ') : reais(c.aReceber);
  const troco = c.trocoPara != null && c.troco != null ? ` — troco para ${reais(c.trocoPara)} (${reais(c.troco)} de troco)` : '';
  return `A pagar ${onde}: ${quanto}${troco}`;
}

/** O que vem do pedido além do que o robô por regras usa (CH-1, CH-5, CH-6 e CH-8) — lido pela ponte numa consulta só. */
export type DetalheDoPedidoNoChat = {
  itens?: unknown;
  observacao?: unknown;
  pagamentos?: unknown;
  pago?: unknown;
  total?: unknown;
  valorPagoCliente?: unknown;
  trocoPara?: unknown;
  formaPagamento?: unknown;
  motivoCancelamento?: unknown;
  entregadorId?: unknown;
  /** A 99: outro pedido do MESMO cliente em andamento nos últimos 2 dias (a conversa é do cliente, não do pedido — CH-8). */
  doisPedidos?: boolean;
  /** O ajuste "O robô faz mudanças simples" da loja (`robo_config.muda_pedido`): só `false` desliga. */
  mudaPedido?: unknown;
  /** O que o cliente pediu pelo app do iFood, em texto (`mudanca-pelo-app.ts`). */
  mudancaPedidaNoApp?: string | null;
  /** Para a hora prometida (`acompanharPedido`, a mesma conta do WhatsApp): a entrada, o tipo, o `raw` e o prazo lido. */
  criadoEm?: unknown;
  tipo?: unknown;
  raw?: unknown;
  retiradaTipo?: unknown;
  agendamento?: unknown;
  prazo?: PrazoDoPedido | null;
};

/** A linha de `pedido_externo` lida com os apelidos da ponte (`roboNoLote`) → o detalhe do pedido no chat. */
export function detalheDoPedidoNoChat(l: any): DetalheDoPedidoNoChat {
  return {
    itens: l?.itens,
    observacao: l?.observacao,
    pagamentos: l?.pagamentos,
    pago: l?.pago,
    total: l?.total,
    valorPagoCliente: l?.valorPagoCliente,
    trocoPara: l?.trocoPara,
    formaPagamento: l?.formaPagamento,
    motivoCancelamento: l?.motivoCancelamento,
    entregadorId: l?.entregadorId,
    doisPedidos: l?.doisPedidos === true,
    mudaPedido: l?.mudaPedido,
    criadoEm: l?.criadoEm,
    tipo: l?.tipo,
    raw: l?.raw,
    retiradaTipo: l?.retiradaTipo,
    agendamento: l?.agendamento,
  };
}

/** O pedido no campo `pedido` da mensagem ao atendente: o que ele precisa para responder sem ferramenta. */
export type PedidoParaOAtendente = {
  /** O número que o cliente vê no app da plataforma. */
  numero: string | null;
  status: string;
  /** A situação em palavras. */
  situacao: string;
  /** Quem entrega (`modoEntrega`): a loja, o entregador da plataforma, ou é retirada. */
  quemEntrega: 'loja' | 'plataforma' | 'retirada';
  /** A hora em que saiu ("20h05"), quando saiu. */
  saiuAs: string | null;
  /** A previsão de chegada ("20h32" — a mesma conta do aviso "saiu"), só na entrega da loja. */
  previsao: string | null;
  /** O que o robô por regras responderia ao "cadê meu pedido?" (null = ele não sabe dizer: entregue, cancelado…). */
  respostaPronta: string | null;
  /** CH-1: os itens com o que veio junto e a observação de cada um. */
  itens: string | null;
  /** CH-1: a observação do pedido inteiro (no iFood e na 99 quase sempre vazia — a do item vem nos itens). */
  observacao: string | null;
  /** CH-1: pago pelo app ou o que falta pagar na entrega, com o troco. */
  pagamento: string | null;
  /** CH-6: o pedido agendado que ainda vai começar ("hoje às 19:30"). */
  agendadoPara: string | null;
  /**
   * CH-5: até quando o app prometeu o pedido ("20h10" — `prazo-do-pedido.ts`, a mesma conta do WhatsApp), na entrega da loja
   * e na retirada ainda por ficar pronta; sem a hora do app, null (não inventar).
   */
  prometidoAte: string | null;
  /** CH-5: quantos minutos já passou do prometido (null = não passou, ou não há prazo). */
  atrasadoMin: number | null;
  /** CH-5: o motivo do atraso decidido pelo Regem (nunca pela IA) — cozinhaCheia ou chuva; null = sem motivo conhecido. */
  motivoDoAtraso: 'cozinhaCheia' | 'chuva' | null;
  /** O motivo do cancelamento, no pedido cancelado. */
  motivoCancelamento: string | null;
  /** CH-2 e CH-3: para onde vai o recado do cliente à entrega (`destinoDoRecado`) — null = não dá. */
  recadoVaiPara: DestinoDoRecado;
  /** CH-9 e CH-10: para onde vai o que o cliente pede a quem prepara (`destinoDaCozinha`) — null = não dá. */
  recadoParaACozinha: DestinoDaCozinha;
  /** CH-12: o que o cliente já pediu pela tela do pedido no app do iFood, o que foi feito e quem responde. */
  mudancaPedidaNoApp: string | null;
  /** CH-8: o cliente tem outro pedido em andamento na 99 — perguntar qual é antes de passar recado. */
  doisPedidos: boolean;
};

export function pedidoParaOAtendente(
  p: PedidoDoRobo,
  numero: string | null | undefined,
  horaPrevista: string | null,
  detalhe: DetalheDoPedidoNoChat = {},
  agora: Date = new Date(),
): PedidoParaOAtendente {
  const quemEntrega = p.modo === 'retirada' ? 'retirada' : p.modo === 'logistica_canal' ? 'plataforma' : 'loja';
  const doApp = p.canal === 'ifood' ? 'do iFood' : 'da 99';
  const agendado = agendadoAindaPorVir(p, agora);
  const marcado = agendado
    ? `agendado: a ${quemEntrega === 'retirada' ? 'retirada' : 'entrega'} está marcada para ${agendado} (a loja começa a preparar mais perto da hora)`
    : null;
  const situacoes: Record<string, string> = {
    novo: marcado ?? 'recebido pela loja, entrando em preparo',
    confirmado: marcado ?? 'em preparo na loja',
    pronto:
      quemEntrega === 'retirada'
        ? 'pronto para retirar na loja'
        : quemEntrega === 'plataforma'
          ? `pronto, esperando o entregador ${doApp}`
          : 'pronto, sai para entrega em instantes',
    despachado:
      quemEntrega === 'retirada'
        ? 'pronto para retirar na loja'
        : quemEntrega === 'plataforma'
          ? `saiu com o entregador ${doApp} (o cliente acompanha pelo app ${doApp})`
          : 'saiu para entrega com o entregador da loja',
    entregue: 'entregue',
    concluido: 'concluído',
    cancelado: 'cancelado',
  };
  const encerrado = ['entregue', 'concluido', 'cancelado'].includes(p.status);
  const previsao = quemEntrega === 'loja' && !encerrado ? horaPrevista : null;
  // CH-5: a hora prometida e o atraso pela MESMA conta do WhatsApp (`acompanharPedido` com o prazo de `prazo-do-pedido.ts`):
  // nada na entrega da plataforma (o app dela mostra ao vivo), no agendado e no encerrado.
  const acomp = acompanharPedido(
    {
      status: p.status,
      tipo: detalhe.tipo,
      canal: p.canal,
      raw: detalhe.raw,
      criadoEm: detalhe.criadoEm,
      despachadoEm: p.despachadoEm,
      agendamento: detalhe.agendamento ?? p.agendadoPara ?? null,
      retiradaTipo: detalhe.retiradaTipo,
    },
    { basePublica: '', prazo: detalhe.prazo ?? null, agora },
  );
  const recado = destinoDoRecado({ status: p.status, modo: p.modo, entregadorId: detalhe.entregadorId, doisPedidos: detalhe.doisPedidos });
  return {
    numero: numero ? String(numero) : null,
    status: p.status,
    situacao: situacoes[p.status] ?? 'em andamento',
    quemEntrega,
    saiuAs: p.status === 'despachado' && quemEntrega !== 'retirada' ? horaDe(p.despachadoEm) : null,
    previsao,
    respostaPronta: respostaDoRobo(p, previsao, agora),
    itens: itensParaOAtendente(detalhe.itens),
    observacao: limpo(detalhe.observacao, 200) || null,
    pagamento: encerrado && p.status === 'cancelado' ? null : pagamentoParaOAtendente(detalhe, { canal: p.canal, retirada: quemEntrega === 'retirada' }),
    agendadoPara: agendado,
    prometidoAte: acomp?.previstoAte ?? null,
    atrasadoMin: acomp?.atrasadoMin ?? null,
    motivoDoAtraso: acomp?.motivoDoAtraso ?? null,
    motivoCancelamento: p.status === 'cancelado' ? limpo(detalhe.motivoCancelamento, 200) || null : null,
    recadoVaiPara: recado.vaiPara,
    recadoParaACozinha: destinoDaCozinha({ status: p.status, modo: p.modo, mudaPedido: detalhe.mudaPedido, doisPedidos: detalhe.doisPedidos }).vaiPara,
    mudancaPedidaNoApp: detalhe.mudancaPedidaNoApp || null,
    doisPedidos: detalhe.doisPedidos === true,
  };
}

/**
 * A situação do pedido da conversa em uma frase, para as ferramentas de pedido do robô com `chat:` (`publico/bot/pedidos`
 * e `pedido-status`) — sem Pix nem estorno do cardápio próprio: no iFood e na 99 o pagamento é da plataforma.
 */
export function textoDoPedidoNoChat(p: PedidoDoRobo): string {
  const a = pedidoParaOAtendente(p, null, null);
  return `Situação do pedido: ${a.situacao}${a.saiuAs ? ` (saiu às ${a.saiuAs})` : ''}.`;
}
