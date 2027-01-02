import { ehChaveDeTeste, ehChaveDoChat, ehChaveDoComentario, ehChaveDoDirect, ehChaveDoMessenger } from '../../common/conversa-do-robo';
import { PRECOS_POR_MILHAO } from '../ia/ia.regras';
import { esconderDocumentosNoTexto } from '../../common/documento-no-texto';
import { semMarcas } from '../../common/texto-de-fora';
import { confirmaDepoisDeEntender, ehConfirmacaoDoResumo } from '../cardapio/robo-resumo';
import { partirAReacao, separarCardapio, separarLocal, separarPrint } from '../whatsapp/formato-da-resposta';
import { PAGINA_DE_VAGAS } from '../whatsapp/links-do-robo';
import type { MarcaDoAssunto } from './fora-do-assunto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ATENDENTE VIRTUAL DENTRO DO REGEM (A1 do `docs/plano-atendente-no-regem.md`, pedido do dono de 29/11/2026: "vamos fazer
// a troca e embutir no Regem"). As regras sem banco: quem atende no Regem, a conversa que vai à IA e o que sai dela.
// Cada função daqui é a TRADUÇÃO de um nó do fluxo 2.9.2 do n8n (o que estava no ar em 29/11) — os testes comparam com
// ele. Mudar o jeito do atendente continua sendo `robo-instrucoes.ts`; aqui é só o motor.

/** O recurso no medidor de IA da empresa ("IA e uso"): o gasto do atendente aparece separado do Mister. */
export const RECURSO_DO_ATENDENTE = 'atendente';

/**
 * A versão do fluxo que as instruções atendem (`fluxoComFerramentas26`): o motor tem as ferramentas do fluxo 2.9.2 do n8n
 * (taxa por endereço e promoções), então pede o MESMO texto que o n8n pede hoje (`versaoDoFluxo=2.9`).
 */
export const VERSAO_DO_FLUXO = '2.9';

/** O modelo e o esforço do 2.9.2 (Claude Haiku 5.5, raciocínio adaptativo, esforço baixo). */
export const MODELO_PADRAO = 'claude-haiku-5-5';
export type Esforco = 'low' | 'medium' | 'high';

export const TETOS = {
  /** Voltas ao modelo numa resposta (o `maxIterations` do agente do n8n). */
  voltas: 10,
  /** Ferramentas numa resposta; o que passa disso volta ao modelo como "limite" e ele responde com o que tem. */
  ferramentas: 16,
  /** Consultas que rodam juntas quando o modelo pede várias na mesma volta (só as que não mudam nada). */
  consultasJuntas: 3,
  /** O prazo TOTAL da resposta (a "resposta em andamento" do Regem espera 90 s antes de soltar o que segurou). */
  prazoMs: 75_000,
  /** O prazo de uma chamada ao modelo (dentro do que sobrou do total). */
  prazoDaChamadaMs: 30_000,
  /** Menos que isto não chama o modelo: a resposta não chegaria. */
  prazoMinimoDaChamadaMs: 4_000,
  /** O teto de saída de cada chamada (o do nó do Claude no 2.9.2). */
  maxTokens: 8192,
  /** A memória: as últimas N vezes da conversa (o n8n guardava 20 mensagens = 10 vezes) nas últimas H horas (TTL do Redis). */
  memoriaVezes: 10,
  memoriaHoras: 6,
  /** O texto das conversas sai do banco depois disto (LGPD); a linha some junto. */
  retencaoDias: 30,
  /** Respostas sendo preparadas ao mesmo tempo neste processo (as outras esperam a vez). */
  simultaneas: 30,
  /** A transcrição do áudio (o DMS Graph). */
  prazoDoAudioMs: 25_000,
} as const;

/** O modelo: o do ajuste da distribuição (`ATENDENTE_MODELO`) se ele tem preço na tabela; senão o do 2.9.2. */
export function modeloDoAtendente(env: NodeJS.ProcessEnv = process.env): string {
  const pedido = String(env.ATENDENTE_MODELO ?? '').trim();
  return pedido && PRECOS_POR_MILHAO[pedido] ? pedido : MODELO_PADRAO;
}

/**
 * O esforço do raciocínio POR MOMENTO da conversa (A5). Com um pedido sendo montado (`emCurso`), `medium`: a doc da Anthropic
 * avisa que, em prompt longo de agente, o `low` tende a pular consulta e parar cedo — é o ERR-663 (a resposta "Anotado" sem
 * gravar), que a trava pegava ao custo de uma rodada inteira a mais. No resto (dúvida, horário, cardápio), `low`, mais rápido
 * (o do 2.9.2). `ATENDENTE_ESFORCO` (low|medium|high) força um valor só, em todos os momentos.
 */
export function esforcoDoAtendente(env: NodeJS.ProcessEnv = process.env, emCurso = false): Esforco {
  const v = String(env.ATENDENTE_ESFORCO ?? '').trim().toLowerCase();
  if (v === 'low' || v === 'medium' || v === 'high') return v;
  return emCurso ? 'medium' : 'low';
}

/** Quantas respostas ao mesmo tempo (`ATENDENTE_SIMULTANEOS`, 1 a 200). */
export function simultaneasDoAtendente(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.ATENDENTE_SIMULTANEOS);
  return Number.isInteger(n) && n >= 1 && n <= 200 ? n : TETOS.simultaneas;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Quem o atendente do Regem atende (`ATENDENTE_NO_REGEM`, AT-1): vazia = ninguém (fica tudo no n8n, como hoje); `1` ou
 * `todas` = todas as empresas; uma lista de uuids (vírgula, espaço ou ponto e vírgula) = só elas. Valor que não é uuid
 * é ignorado — nunca liga "todas" por engano.
 */
export function empresasDoAtendente(env: NodeJS.ProcessEnv = process.env): 'todas' | Set<string> {
  const bruto = String(env.ATENDENTE_NO_REGEM ?? '').trim();
  if (bruto === '1' || bruto.toLowerCase() === 'todas') return 'todas';
  return new Set(
    bruto
      .split(/[\s,;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => UUID.test(s)),
  );
}

/** Os canais do atendente (a chave da loja na `instancia` diz qual é — `conversa-do-robo.ts`). */
export const CANAIS_DO_ATENDENTE = ['whatsapp', 'direct', 'messenger', 'chat', 'comentarios', 'teste'] as const;
export type CanalDoAtendente = (typeof CANAIS_DO_ATENDENTE)[number];

/** O canal da mensagem que vai ao robô, ou null quando não é de nenhum (provedor desconhecido). */
export function canalDaMensagem(msg: any): CanalDoAtendente | null {
  const instancia = msg?.instancia;
  if (ehChaveDeTeste(instancia)) return 'teste';
  if (ehChaveDoChat(instancia)) return 'chat';
  if (ehChaveDoComentario(instancia)) return 'comentarios';
  if (ehChaveDoMessenger(instancia)) return 'messenger';
  if (ehChaveDoDirect(instancia)) return 'direct';
  if (msg?.provedor === 'cloud' || msg?.provedor === 'evolution') return 'whatsapp';
  return null;
}

/**
 * Os canais ligados no motor do Regem (`ATENDENTE_CANAIS`, A6): vazia = só o WhatsApp de telefone (AT-2); `todos` = os seis;
 * uma lista (vírgula ou espaço) dos nomes de `CANAIS_DO_ATENDENTE`. Nome desconhecido é ignorado.
 */
export function canaisDoAtendente(env: NodeJS.ProcessEnv = process.env): Set<CanalDoAtendente> {
  const bruto = String(env.ATENDENTE_CANAIS ?? '').trim().toLowerCase();
  if (!bruto) return new Set(['whatsapp']);
  if (bruto === 'todos' || bruto === 'todas') return new Set(CANAIS_DO_ATENDENTE);
  return new Set(bruto.split(/[\s,;]+/).filter((c): c is CanalDoAtendente => (CANAIS_DO_ATENDENTE as readonly string[]).includes(c)));
}

/**
 * Esta mensagem é atendida pelo motor do Regem? A empresa ligada em `ATENDENTE_NO_REGEM` E o canal ligado em
 * `ATENDENTE_CANAIS` (padrão: só o WhatsApp de telefone — API oficial e Evolution). Os outros canais (Direct, Messenger, chat
 * do iFood e da 99, comentários e o "Testar atendente") chegam no mesmo formato e o Regem acha as instruções e a porta de
 * resposta pela chave do canal — o motor é o mesmo; só a porta de entrada muda (A6).
 */
export function atendeNoRegem(msg: any, env: NodeJS.ProcessEnv = process.env): boolean {
  const canal = canalDaMensagem(msg);
  if (!canal || !canaisDoAtendente(env).has(canal)) return false;
  const tenantId = String(msg?.tenantId ?? '').toLowerCase();
  if (!UUID.test(tenantId)) return false;
  const de = String(msg?.de ?? '').trim();
  // No WhatsApp o cliente é o telefone; nos outros canais, a chave do canal (`ig:<igsid>`, `chat:<id>`…).
  if (canal === 'whatsapp' ? !/^\+?\d{8,15}$/.test(de) : !de || de.length > 200) return false;
  const ligadas = empresasDoAtendente(env);
  return ligadas === 'todas' || ligadas.has(tenantId);
}

// ───────────────────────────── a pergunta ─────────────────────────────

/** O nó "Pergunta (texto)": o texto do cliente, ou o aviso do que veio sem texto. */
export function perguntaDoTexto(msg: any): string {
  const texto = String(msg?.texto ?? '');
  if (!texto && String(msg?.tipo ?? '') === 'unsupported') return MENSAGEM_NAO_SUPORTADA;
  return texto || `[o cliente mandou ${String(msg?.tipo ?? 'mensagem')} sem texto]`;
}

/**
 * A mensagem que o WhatsApp não entrega ao atendente (22/12/2026, ERR-1873): na primeira noite em produção, 28 chegaram
 * assim — quase sempre logo depois de o atendente pedir a localização (a "localização em tempo real" não passa pela API).
 */
export const MENSAGEM_NAO_SUPORTADA =
  '[o cliente mandou uma mensagem que o WhatsApp não entrega para nós (não dá para ver o conteúdo). Se você tinha pedido a localização, quase sempre é a "localização em tempo real": diga que ela não chega e peça para tocar no botão e escolher "Enviar localização atual" (a linha LOCAL: pedir), ou para dizer o bairro. Se não tinha pedido nada, diga que não conseguiu ver a mensagem e peça para escrever.]';

export const AUDIO_SEM_ENTENDER = '[o cliente mandou um áudio que não deu para entender]';
const TONS = ['animado', 'brincando', 'neutro', 'apressado', 'irritado', 'preocupado'] as const;

/** O nó "Pergunta (áudio)": a transcrição (ou o aviso de que não deu para entender) e o tom de quem falou. */
export function perguntaDoAudio(ouvido: { transcricao?: unknown; tom?: unknown; inaudivel?: unknown } | null): { pergunta: string; tom: string } {
  const transcricao = String(ouvido?.transcricao ?? '').trim();
  const tom = String(ouvido?.tom ?? '').trim().toLowerCase();
  return {
    pergunta: !ouvido || ouvido.inaudivel === true || !transcricao ? AUDIO_SEM_ENTENDER : transcricao,
    tom: (TONS as readonly string[]).includes(tom) ? tom : 'neutro',
  };
}

// ───────────────────────────── o contexto do cliente ─────────────────────────────

/**
 * O nó "Resumo do cliente" (fluxo 2.3): lido do Regem pela MESMA consulta do ver_pedido (só leitura), no começo de cada
 * mensagem — o atendente cumprimenta pelo nome, oferece o de sempre e responde "cadê meu pedido" sem uma volta a mais.
 */
export function resumoDoCliente(c: any): string {
  if (!c || typeof c !== 'object') return '';
  const linhas: string[] = [];
  // O nome é o que a pessoa pôs no perfil dela: uma palavra, curta e sem sinais que não se veem.
  const nome = semMarcas(String(c.cliente?.nome || '').trim().split(/\s+/)[0], 30);
  if (c.cliente && c.cliente.conhecido) linhas.push(`- Cliente conhecido${nome ? `: ${nome}` : ''}.`);
  else if (c.cliente) linhas.push('- Cliente novo (ainda sem cadastro na loja).');
  if (c.pedidoFeito && c.pedidoFeito.numero) {
    linhas.push(`- Pedido em andamento: nº ${c.pedidoFeito.numero} — ${c.pedidoFeito.situacao || 'veja a situação em pedidos_do_cliente'}.`);
  }
  if (c.emCurso) linhas.push('- Há um pedido sendo montado nesta conversa: continue por ver_pedido, sem mandar o link.');
  // 25/12/2026: às 00:31, com o pedido pronto para registrar, a "situação da loja" dizia fechada e o atendente se despediu do cliente.
  const ateQuando = typeof c.pedido?.terminaDepoisDoFechamento === 'string' ? c.pedido.terminaDepoisDoFechamento.trim() : '';
  if (c.emCurso && ateQuando) linhas.push(`- ${ateQuando}`);
  const ult = c.ultimoPedido;
  if (ult && Array.isArray(ult.itens) && ult.itens.length) {
    linhas.push(`- Último pedido${ult.quando ? ` (${ult.quando})` : ''}: ${ult.itens.slice(0, 6).join(', ')}.`);
  }
  return linhas.length
    ? [
        'CONTEXTO DESTE CLIENTE (do sistema, lido agora; use para personalizar a conversa — preço, taxa e situação continuam vindo das ferramentas):',
        ...linhas,
      ].join('\n')
    : '';
}

/** O que ficou gravado da conversa depois da última resposta do atendente (`AtendenteMemoriaService.oQueAconteceuDepois`). */
export type DepoisDaUltimaResposta = {
  mensagens: { daLoja: boolean; texto: string | null; tipo: string; em: Date }[];
  resolvidoEm: Date | null;
  /** O caso desta conversa que segue aberto (ERR-2057): desde quando, e se alguém da equipe o pegou. */
  casoAberto?: { desde: Date; assumido: boolean } | null;
};
const MENSAGENS_DO_DEPOIS = 8;

/**
 * O bloco que conta à IA o que a loja fez enquanto ela não falava: até as 8 últimas mensagens, terminando na última DA LOJA (o que o
 * cliente escreveu depois dela é a pergunta de agora), e o caso que a equipe encerrou. Sem nada da loja, vazio.
 */
export function blocoDoQueAconteceuDepois(d: DepoisDaUltimaResposta): string {
  return [oQueALojaFez(d), d?.casoAberto ? blocoDoCasoAberto(d.casoAberto) : ''].filter(Boolean).join('\n\n');
}

/** O caso aberto: o atendente ajuda no que pode, sem abrir outro nem prometer hora (a equipe ainda não apareceu). */
function blocoDoCasoAberto(c: { desde: Date; assumido: boolean }): string {
  return (
    `CASO ABERTO COM A EQUIPE (do sistema): a equipe foi chamada às ${horaEmBrasilia(c.desde)} nesta conversa e o caso continua na fila dela; ` +
    `${c.assumido ? 'alguém já pegou o caso' : 'ninguém da equipe respondeu ainda'}. ` +
    'Ajude agora em tudo o que você resolve sozinho (a situação do pedido, o cardápio, o horário, a taxa, um pedido novo). No que depende da equipe, diga com sinceridade que ' +
    `${c.assumido ? 'o caso está com uma pessoa da equipe' : 'ela ainda não respondeu e que o caso dele segue na fila'}, peça desculpas pela espera uma vez só e nunca diga em quanto tempo ela responde. ` +
    'Não chame a equipe de novo pelo mesmo assunto: só se o cliente trouxer algo novo ou mais grave.'
  );
}

function oQueALojaFez(d: DepoisDaUltimaResposta): string {
  const mensagens = Array.isArray(d?.mensagens) ? d.mensagens : [];
  const ultimaDaLoja = mensagens.map((m) => m.daLoja).lastIndexOf(true);
  if (ultimaDaLoja < 0 && !d?.resolvidoEm) return '';
  const linhas = mensagens.slice(0, ultimaDaLoja + 1).slice(-MENSAGENS_DO_DEPOIS).map((m) => {
    const texto = String(m.texto ?? '').replace(/\s+/g, ' ').trim();
    return `- ${horaEmBrasilia(m.em)}, ${m.daLoja ? 'a loja' : 'o cliente'}: ${texto ? `"${texto.length > 220 ? `${texto.slice(0, 220)}…` : texto}"` : `[${m.tipo}]`}`;
  });
  // C1 da rodada de 01/01/2027: "Código de entrega: 6983. Informe ao entregador quando ele chegar", lido como fala da loja, virou "a loja
  // já tem o código para informar ao entregador".
  const temCodigo = mensagens.some((m) => m.daLoja && /c[oó]digo\s+de\s+entrega/iu.test(String(m.texto ?? '')));
  return [
    'DEPOIS DA SUA ÚLTIMA RESPOSTA (do sistema; o cliente já viu o que a loja mandou — a equipe pela tela ou um aviso automático):',
    ...linhas,
    ...(temCodigo ? ['- Sobre o código de entrega: quem o diz ao entregador é o CLIENTE, na porta, quando o pedido chega. A loja não o informa a ninguém.'] : []),
    ...(d.resolvidoEm ? [`- ${horaEmBrasilia(d.resolvidoEm)}: a equipe encerrou o caso desta conversa.`] : []),
    'Continue daqui: não repita o que a loja já disse e não desdiga a equipe.' +
      (d.resolvidoEm ? ' Nunca diga que a equipe "já foi avisada" nem que ela "vai responder" pelo caso encerrado: se o cliente ainda precisar dela, chame de novo.' : ''),
  ].join('\n');
}

/** Os campos do pedido do chat que a IA lê (os mesmos que as instruções do chat citam — `robo-instrucoes.ts` › oPedidoNoChat). */
// F2a da Q9 (09/12/2026, CH-1 a CH-8 do `mockups/regem-chat-ponte-como-whatsapp.html`): o pedido INTEIRO — os itens, a
// observação, o pagamento, o agendado, a hora que o app prometeu e o atraso, o motivo do cancelamento, para onde vai o recado
// e os dois pedidos da 99. Os MESMOS nomes de `PedidoParaOAtendente` (`ponte-chat/robo-do-chat.ts`) — o spec confere as duas
// listas (a lição do ERR-1707: campo que a ponte monta e a IA não lê é campo perdido).
export const CAMPOS_DO_PEDIDO_DO_CHAT = [
  'numero',
  'situacao',
  'quemEntrega',
  'saiuAs',
  'previsao',
  'respostaPronta',
  'itens',
  'observacao',
  'pagamento',
  'agendadoPara',
  'prometidoAte',
  'atrasadoMin',
  'motivoDoAtraso',
  'motivoCancelamento',
  'recadoVaiPara',
  'recadoParaACozinha',
  'mudancaPedidaNoApp',
  'doisPedidos',
] as const;

/** Os campos que podem trazer o nome, o endereço ou o telefone do cliente. */
const COM_TEXTO_DO_CLIENTE = new Set<string>(['respostaPronta', 'itens', 'observacao', 'motivoDoAtraso', 'motivoCancelamento', 'mudancaPedidaNoApp']);

/** O tamanho de cada campo de texto (o resto, 200 letras). */
const LIMITE_DO_CAMPO_DO_CHAT: Partial<Record<(typeof CAMPOS_DO_PEDIDO_DO_CHAT)[number], number>> = { respostaPronta: 500, itens: 1200, mudancaPedidaNoApp: 1000 };

/**
 * O PEDIDO DA CONVERSA NO CHAT DO iFOOD E DA 99 (ERR-1707, 09/12/2026). A ponte monta o que sabe do pedido da conversa no
 * campo `pedido` da mensagem (`ponte-chat/atendente-no-chat.ts` › mensagemDoChatParaORobo, `pedidoParaOAtendente`) e as
 * instruções do chat mandam a IA responder por ele — "se vier vazio, chame a equipe". Só que o motor lia SÓ o texto da fala
 * (o fluxo 2.9.2 do n8n também não lia o campo — A6), e as ferramentas de pedido recusam no chat (`chat_da_plataforma`): a IA
 * via o campo sempre vazio e passava à equipe o "já saiu?" (de 17 casos do chat em 12 dias, 2 foram "não consegui ver a
 * situação do pedido"). Aqui o campo vai à IA no bloco da conversa (depois da marca de cache — muda a cada pedido), só os
 * campos conhecidos, cada um curto. Fora do chat = nada; no chat sem pedido = o aviso de que veio vazio (as instruções dizem
 * o que fazer).
 */
export function pedidoDoChatParaAIa(msg: any, cobrir: (texto: string) => string = (t) => t): string {
  if (canalDaMensagem(msg) !== 'chat') return '';
  const p = msg?.pedido;
  const situacao = p && typeof p === 'object' ? String(p.situacao ?? '').trim() : '';
  if (!situacao) return 'O PEDIDO DESTA CONVERSA (o campo pedido): vazio — o Regem não achou o pedido desta conversa.';
  const campos: Record<string, string | number | boolean | null> = {};
  for (const k of CAMPOS_DO_PEDIDO_DO_CHAT) {
    const v = p[k];
    // O número e o sim/não vão como são (atrasadoMin, doisPedidos); o texto, numa linha e cortado.
    if (typeof v === 'boolean') campos[k] = v;
    else if (typeof v === 'number') campos[k] = Number.isFinite(v) ? v : null;
    else {
      const texto = v == null ? '' : String(v).replace(/\s+/g, ' ').trim().slice(0, LIMITE_DO_CAMPO_DO_CHAT[k] ?? 200);
      // O véu (D-AG-33) só onde cabe o que o cliente escreveu ou o nome dele: o número do pedido e as horas vão como são.
      campos[k] = !texto ? null : COM_TEXTO_DO_CLIENTE.has(k) ? cobrir(texto) : texto;
    }
  }
  return `O PEDIDO DESTA CONVERSA (o campo pedido, lido pelo Regem quando a mensagem chegou):\n${JSON.stringify(campos)}`;
}

/** "sábado, 29/11/2026 às 03:40" no horário de Brasília (o `toFormat("cccc, dd/LL/yyyy 'às' HH:mm")` do n8n). */
export function agoraEmBrasilia(agora: Date = new Date()): string {
  const partes = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(agora);
  const p = (t: string) => partes.find((x) => x.type === t)?.value ?? '';
  return `${p('weekday')}, ${p('day')}/${p('month')}/${p('year')} às ${p('hour')}:${p('minute')}`;
}

/**
 * O fim da "mensagem do sistema" do agente do n8n: quem é o cliente, como ele falou, a hora e o resumo. Fica DEPOIS da
 * marca de cache (muda a cada minuto e a cada cliente) — as instruções, que vêm antes, são as mesmas para todos.
 */
export function sistemaDaConversa(d: {
  nome?: unknown;
  veioDeAudio: boolean;
  agora?: Date;
  resumo?: string;
  /** Q7: as mensagens seguidas sem resposta (a régua da TR-12) — o cliente impaciente. */
  impaciente?: { seguidas?: unknown } | null;
  /** ERR-1707: o pedido da conversa no chat do iFood e da 99 (`pedidoDoChatParaAIa`); fora do chat, vazio. */
  pedidoDoChat?: string;
}): string {
  const seguidas = Number(d.impaciente?.seguidas);
  return [
    `O cliente se chama ${String(d.nome ?? '').trim() || '(sem nome)'}.`,
    d.veioDeAudio ? 'Nesta mensagem o cliente falou por ÁUDIO: escreva como quem fala.' : 'Nesta mensagem o cliente escreveu.',
    // Q7 (o dono, 29/11/2026: "impaciente: resposta curta"): o que o Regem CONTOU, nunca uma leitura do tom pela IA.
    Number.isInteger(seguidas) && seguidas > 0
      ? `O cliente está IMPACIENTE: mandou ${seguidas} mensagens seguidas sem resposta. Responda CURTO — no máximo duas frases, primeiro exatamente o que ele quer saber —, sem cumprimentar de novo e sem rodeio. Se precisar de mais de uma coisa dele, peça uma só.`
      : '',
    `Agora: ${agoraEmBrasilia(d.agora)} (horário de Brasília). Use só para cumprimentar certo (bom dia, boa tarde, boa noite) e entender "hoje", "amanhã" e "mais tarde"; se a loja está aberta continua sendo o consultar_loja.`,
    d.resumo ?? '',
    d.pedidoDoChat ?? '',
  ]
    .filter((l, i) => l !== '' || i === 4)
    .join('\n');
}

/** O começo do bloco "situação da loja agora" (`cardapio/situacao-agora.ts`), o último das instruções. */
export const INICIO_DA_SITUACAO_DE_AGORA = 'SITUAÇÃO DA LOJA AGORA';

/**
 * As instruções em duas partes, para o cache (A2, medido em 29/11: cada mensagem regravava ~29 mil tokens). O bloco
 * "SITUAÇÃO DA LOJA AGORA" vem no FIM das instruções e traz a hora com os minutos ("lida do sistema nesta mensagem: domingo,
 * 16:52") — muda a cada minuto e, dentro do trecho guardado em cache, invalidava o cache de uma mensagem para a outra. Aqui
 * ele sai para depois da marca (vai antes do bloco da conversa): o modelo lê o mesmo texto na mesma ordem.
 */
export function separarAgoraDasInstrucoes(texto: string): { fixas: string; agora: string } {
  const t = String(texto ?? '');
  const i = t.lastIndexOf(INICIO_DA_SITUACAO_DE_AGORA);
  if (i <= 0) return { fixas: t, agora: '' };
  return { fixas: t.slice(0, i).trimEnd(), agora: t.slice(i).trim() };
}

/** O texto das instruções quando a leitura falha (o mesmo "senão" do nó do agente no n8n). */
export const INSTRUCOES_DE_RESERVA =
  'Você atende os clientes da loja no WhatsApp. Responda curto, simpático e objetivo. Use as ferramentas e nunca invente preço, horário ou taxa. Quem quer pedir, mande o link do cardápio. Se não souber resolver, chame o atendente.';

// ───────────────────────────── a memória ─────────────────────────────

/** Uma vez da conversa guardada (`atendente_turno`). */
export interface VezDaConversa {
  pergunta: string;
  resposta: string;
  /** Os nomes das ferramentas usadas naquela vez, na ordem (sem o que elas trouxeram). */
  consultas: string[];
  /** HH:MM em Brasília. */
  hora: string;
  /** Quando foi respondida (a dica do número do menu só vale para a resposta recente). */
  em?: Date;
  /** O papo fora do assunto (`fora-do-assunto.ts`): a vez marcada fora do assunto ou a da despedida. A calada não volta na leitura. */
  assunto?: MarcaDoAssunto;
  /** O que o pedido consultado naquela vez avisa por aqui (`avisosDaConversa`). */
  avisos?: AvisosDoPedido;
}

/** Quanto tempo depois da resposta com menu o número sozinho ainda é a escolha dele (o aviso automático vem depois). */
export const MENU_VALE_MIN = 30;

/**
 * O NÚMERO SOZINHO depois de um menu (a avaliação do atendente, 02/12/2026 — B10: à pergunta "1) Batata 2) Não, só isso" o
 * cliente mandou "2" e o atendente pôs uma segunda Coca). Na Evolution as opções saem numeradas e o cliente responde o
 * número: a dica vai junto da pergunta à IA com a opção que o número escolhe, tirada da linha OPCOES da última resposta do
 * atendente. Só quando aquela resposta TINHA o menu, o número cabe nele e ela é recente — senão nada (o "2" pode ser a
 * resposta a "quantas?").
 */
export function dicaDoNumeroDoMenu(texto: unknown, ultima: VezDaConversa | undefined, agora: Date = new Date()): string {
  const e = escolhaDoMenu(texto, ultima, agora);
  if (!e) return '';
  if (e.so) return `[o cliente respondeu só "${e.n}": é a opção ${e.n} do menu da sua última resposta — "${e.titulo}" —, não uma quantidade]`;
  return `[o cliente escreveu "${e.trecho}": o ${e.n} é a opção ${e.n} do menu da sua última resposta — "${e.titulo}" —, não uma quantidade]`;
}

/**
 * A OPÇÃO que o número do cliente escolhe no menu da última resposta (o título como saiu), ou null — a mesma regra da
 * `dicaDoNumeroDoMenu`. Serve ao que o Regem confere sozinho depois da IA (a 10ª rodada da avaliação, 03/12/2026): o "1" que
 * escolhe "Ver cardápio" pede o link (A11), o horário escolhido vai como o Regem o ofereceu (B11) e a sobra do menu (A8).
 */
export function opcaoEscolhidaDoMenu(texto: unknown, ultima: VezDaConversa | undefined, agora: Date = new Date()): string | null {
  return escolhaDoMenu(texto, ultima, agora)?.titulo ?? null;
}

/**
 * O NÚMERO SOZINHO VAI À IA COMO A OPÇÃO (B3 da 21ª rodada da avaliação, 04/12/2026 — ERR-1406): ao menu "1) Ver no cardápio 2) Quero
 * pedir por aqui" (depois de "quero o trio do x-bacon") o cliente mandou "2" e, mesmo com a dica "é a opção 2, não uma quantidade", a
 * IA anotou "dois Trios X-Bacon" — ela lê o "2" antes da dica. Quando a mensagem é SÓ o número de uma opção do menu da última
 * resposta (a mesma regra da `dicaDoNumeroDoMenu`), a pergunta à IA leva o título da opção no lugar do número; a dica vai junto, e a
 * memória guarda o que o cliente mandou. Número com texto ("vou de 2") ou que não cabe no menu: null (fica como veio).
 */
export function perguntaDoNumeroDoMenu(texto: unknown, ultima: VezDaConversa | undefined, agora: Date = new Date()): string | null {
  const e = escolhaDoMenu(texto, ultima, agora);
  return e?.so ? e.titulo : null;
}

function escolhaDoMenu(
  texto: unknown,
  ultima: VezDaConversa | undefined,
  agora: Date,
): { n: number; titulo: string; so: boolean; trecho: string } | null {
  const bruto = String(texto ?? '');
  const so = /^\s*(\d{1,2})\s*[).:-]?\s*$/.exec(bruto);
  const noFim = so ? null : escolhaNoFim(bruto);
  if ((!so && !noFim) || !ultima?.em) return null;
  if (agora.getTime() - ultima.em.getTime() > MENU_VALE_MIN * 60_000) return null;
  const n = Number(so ? so[1] : noFim!.n);
  const opcoes = opcoesDaLinhaOpcoes(ultima.resposta);
  const titulo = n >= 1 ? opcoes[n - 1] : undefined;
  if (!titulo) return null;
  return { n, titulo, so: !!so, trecho: noFim?.trecho ?? '' };
}

/**
 * A ESCOLHA DO MENU NO FIM DA MENSAGEM (B4 da 6ª rodada da avaliação, 03/12/2026: "…quero algo que não seja tão pesado. Vou de 2"
 * depois do menu "1) Ver o cardápio 2) Quero algo mais leve" virou "Dois ficam R$ 45,80"). Só as formas de escolher ("vou de 2",
 * "quero a 1", "pode ser a opção 2", "fico com o 1", "a 2") como ÚLTIMA coisa da mensagem; "quero 2" e "2 cocas" ficam de fora
 * (podem ser a quantidade). `trecho` = a última frase, como o cliente escreveu.
 */
function escolhaNoFim(texto: string): { n: string; trecho: string } | null {
  const t = texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+$/, '');
  const quem = '(?:vou de|vou na|vou no|vou com [ao]|quero [ao]|fico com [ao]|escolho [ao]|pode ser [ao]|prefiro [ao]|[ao])';
  // + o número SOZINHO depois do fim de uma frase ("Vou ver o cardápio então. 1" — A8 da 10ª rodada, 03/12/2026); depois de
  // vírgula não ("um x-bacon, 2" pode ser a quantidade).
  // A forma de escolher pode vir com a cortesia DEPOIS do número ("Número 4 então", "a 2 por favor", "opção 1, meu filho" — F3 da 13ª
  // rodada, 03/12/2026: o "Número 4 então" virou a busca de um lanche "Número 4"). Só nas formas de escolher, não no número solto.
  const cortesiaDepois =
    '(?:[\\s,]+(?:entao|mesmo|ai|ne|viu|ta|por favor|por gentileza|pfv|pf|obrigad[oa]|obg|valeu|meu filho|minha filha|moc[oa]|amig[oa]|querid[oa]|senhora?))*';
  const m =
    new RegExp(`(?:^|[^a-z0-9])(?:(?:${quem}\\s+)?(?:opcao|numero)|${quem})\\s*(\\d{1,2})${cortesiaDepois}$`).exec(t) ??
    /[.!?\n]\s*(\d{1,2})$/.exec(t);
  if (!m) return null;
  const frases = texto.trim().split(/[.!?\n]+/).map((s) => s.trim()).filter(Boolean);
  return { n: m[1], trecho: (frases[frases.length - 1] ?? texto.trim()).slice(0, 60) };
}

/**
 * A RESPOSTA NA MEMÓRIA, COM OS BOTÕES DO PASSO (B1 da rodada das 19h37 de 31/12/2026 — ERR-2158): o cliente escolheu o troco para
 * R$ 100, o Regem mandou o resumo com "1) Pode registrar 2) Pôr observação 3) Quero mudar algo", e o "1" dele virou troco para R$ 50. A
 * memória guardava só "👆" no lugar do resumo, sem os botões: a última lista que a IA conhecia era a do troco ("R$ 50 | R$ 100 | …").
 * Os botões que o cliente VIU por último vão junto, na linha OPCOES — o número seguinte acha a opção certa (`dicaDoNumeroDoMenu`). Com
 * opções da própria IA depois do passo (a conversa por áudio), valem as dela.
 */
const MENU_DO_PASSO = /(?:^|\n)👆\n[ \t]*OP[CÇ][OÕ]ES[ \t]*:/i;
export function respostaNaMemoria(resposta: string, soOPasso: boolean, opcoesDoPasso: readonly string[]): string {
  const texto = soOPasso ? '' : String(resposta ?? '').trim();
  if (!opcoesDoPasso.length || opcoesDaLinhaOpcoes(texto).length) return soOPasso ? '👆' : resposta;
  return [texto, `👆\nOPCOES: ${opcoesDoPasso.join(' | ')}`].filter(Boolean).join('\n\n');
}

/**
 * O NÚMERO QUE RESPONDE A OUTRO MENU (ERR-2158, o vizinho): o Regem anota o "1" que chega depois do resumo como o "Pode registrar" dele. Se
 * entre os dois o atendente perguntou outra coisa ("O que quer mudar? 1) Os itens 2) O endereço"), o "1" é a escolha DESSE menu. True =
 * a confirmação anotada por esta mensagem não vale. Quem escreve que é para registrar confirma, com qualquer número junto.
 */
export function numeroDeOutroMenu(texto: unknown, escolhida: string | null): boolean {
  if (!escolhida || ehConfirmacaoDoResumo(escolhida)) return false;
  const t = String(texto ?? '');
  if (/registr|confirm/i.test(t)) return false;
  return t.split('\n').some((l) => ehConfirmacaoDoResumo(l));
}

/** Os títulos da linha `OPCOES: a | b | c` da resposta do atendente (a última linha OPCOES vale), como saíram no menu. */
function opcoesDaLinhaOpcoes(resposta: unknown): string[] {
  const linhas = String(resposta ?? '').split('\n').filter((l) => /^[ \t]*OP[CÇ][OÕ]ES[ \t]*:/i.test(l));
  const ultima = linhas[linhas.length - 1];
  if (!ultima) return [];
  return ultima
    .replace(/^[ \t]*OP[CÇ][OÕ]ES[ \t]*:/i, '')
    .split('|')
    .map((s) => s.replace(/[*_~]/g, '').trim())
    .filter(Boolean)
    .slice(0, 10);
}

/**
 * O MENU REPETIDO (a 6ª rodada da avaliação, 03/12/2026 — A1, A2, A5, C2: "1) Ver o cardápio 2) Não, obrigada" em três respostas
 * seguidas; a juíza descontou "repetiu o mesmo menu" em quase todas as dúvidas). Quando a resposta traz EXATAMENTE as opções da
 * resposta anterior do atendente (o mesmo conjunto, sem acento e sem caixa) e ela é recente, a linha OPCOES sai — o menu já está na
 * conversa, logo acima; o texto fica. Menu diferente, ou só parte dele, passa como veio.
 */
export function tirarMenuRepetido(texto: string, ultima: VezDaConversa | undefined, agora: Date = new Date()): string {
  if (!ultima?.em || agora.getTime() - ultima.em.getTime() > MENU_VALE_MIN * 60_000) return texto;
  // O menu do passo foi na mensagem do Regem (`respostaNaMemoria`): quem perguntou outra coisa recebe os botões de novo junto da resposta.
  if (MENU_DO_PASSO.test(String(ultima.resposta ?? ''))) return texto;
  const chave = (ops: string[]) =>
    [...new Set(ops.map((o) => o.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()))].sort().join('|');
  const antes = opcoesDaLinhaOpcoes(ultima.resposta);
  const agoraOps = opcoesDaLinhaOpcoes(texto);
  if (!antes.length || !agoraOps.length || chave(antes) !== chave(agoraOps)) return texto;
  const semMenu = String(texto)
    .split('\n')
    .filter((l) => !/^[ \t]*OP[CÇ][OÕ]ES[ \t]*:/i.test(l))
    .join('\n')
    .trim();
  // Só o menu, sem texto: fica como veio (a resposta não pode sair vazia).
  return semMenu || texto;
}

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** A resposta sem a linha OPCOES (o texto sozinho), ou como veio se não sobrar texto. */
function semALinhaDeOpcoes(texto: string): string {
  const sem = String(texto)
    .split('\n')
    .filter((l) => !OPC.test(l))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return sem || texto;
}

/**
 * A SOBRA DO MENU (A8 da 10ª rodada da avaliação, 03/12/2026): "1) Ver o cardápio 2) Só queria o endereço" — o cliente escolheu
 * "1", o atendente mandou o link e ainda ofereceu "1) Só queria o endereço", a opção que ele acabou de não escolher. Escolhida
 * uma opção pelo número (`escolhida`), o menu de UMA opção só que é a que sobrou do menu anterior sai (a resposta fica). Menu
 * com mais de uma opção (os outros adicionais, "Não, obrigado") é a conversa seguindo: passa como veio.
 */
export function tirarSobraDoMenu(texto: string, ultima: VezDaConversa | undefined, escolhida: string | null): string {
  if (!escolhida || !ultima) return texto;
  const agoraOps = opcoesDaLinhaOpcoes(texto).map(semAcento);
  if (agoraOps.length !== 1) return texto;
  const antes = new Set(opcoesDaLinhaOpcoes(ultima.resposta).map(semAcento));
  if (!antes.has(agoraOps[0]) || agoraOps[0] === semAcento(escolhida)) return texto;
  return semALinhaDeOpcoes(texto);
}

/** O dia dito num horário ("hoje", "amanhã", "sexta", "01/01"), no texto sem acento e em minúsculas. */
const DIA_DITO = /(?<![a-z])(?:hoje|amanha|segunda|terca|quarta|quinta|sexta|sabado|domingo)(?![a-z])|(?<!\d)\d{1,2}\/\d{1,2}(?!\d)/;
/** O período dito num horário ("da manhã", "de noite"), no texto sem acento e em minúsculas. */
const SO_O_PERIODO = /(?<![a-z])(?:da|de|pela) (manha|tarde|noite|madrugada)(?![a-z])/;

/** A hora de um texto ("10:45", "10h45"): as horas e os minutos, ou null. */
function horaDoTexto(s: string): { h: number; m: string } | null {
  const r = /(?<!\d)(\d{1,2})\s*[:h]\s*(\d{2})(?!\d)/i.exec(s);
  return r ? { h: Number(r[1]), m: r[2] } : null;
}

/**
 * O HORÁRIO ESCOLHIDO PELO NÚMERO vai como o Regem o ofereceu (B11 da 10ª rodada da avaliação, 03/12/2026 — LIC-754): o Regem deu
 * "Amanhã 10:45 da manhã", o cliente tocou no 1 e a IA mandou o agendar sem o "da manhã" — o Regem perguntou de novo "manhã ou
 * noite?". No `agendar` e no `pedido_horario`, com a opção escolhida pelo número tendo uma hora: a `observacao` passa a ser a
 * opção como saiu, quando a IA mandou a mesma hora ou nenhuma. Hora diferente (o cliente disse outra coisa junto): como veio.
 * O DIA que a IA mandou e a opção não tem FICA (C11 da rodada das 22h35 de 31/12/2026): "Sim, mudar para 02h15" apagava o "amanhã",
 * o Regem lia a madrugada que já tinha passado e recusava o horário livre. Da opção, aí, só o período que faltar.
 */
export function horarioDaOpcaoEscolhida<T>(entrada: T, escolhida: string | null): T {
  const e: any = entrada;
  if (!escolhida || !e || typeof e !== 'object') return entrada;
  if (e.acao !== 'agendar' && e.acao !== 'pedido_horario') return entrada;
  const daOpcao = horaDoTexto(escolhida);
  if (!daOpcao) return entrada;
  const obs = String(e.observacao ?? '').trim();
  const daIa = horaDoTexto(obs);
  if (daIa && (daIa.h !== daOpcao.h || daIa.m !== daOpcao.m)) return entrada;
  const opcao = semAcento(escolhida);
  if (daIa && DIA_DITO.test(semAcento(obs)) && !DIA_DITO.test(opcao)) {
    const periodo = SO_O_PERIODO.exec(opcao)?.[1];
    if (!periodo || SO_O_PERIODO.test(semAcento(obs))) return entrada;
    return { ...e, observacao: `${obs} da ${periodo === 'manha' ? 'manhã' : periodo}` };
  }
  return { ...e, observacao: escolhida };
}

/** O período dito junto da hora ("10:45 da manhã", "10h45 de manhã", "8 da noite"), sem acento e em minúsculas. */
const PERIODO_DITO = /(?<!\d)(\d{1,2})(?:\s*(?::|h)\s*(\d{2}))?\s*(?:horas?|h)?\s+(?:da|de|pela)\s+(manha|tarde|noite|madrugada)(?![a-z])/g;

/**
 * O PERÍODO QUE O CLIENTE DISSE vai junto do horário (B11 da 14ª rodada da avaliação, 04/12/2026): "Prefiro às 10:45 da manhã" e a
 * IA mandou o `agendar` só com "10:45" — o Regem, sem saber se era de manhã ou de noite, perguntou de novo ("é o sábado de manhã
 * mesmo?") e a juíza contou a repetição. No `agendar` e no `pedido_horario`, com a hora da IA de 1 a 11 sem o período e a MESMA hora
 * dita pelo cliente nesta mensagem com o período: a `observacao` ganha o período. Hora diferente, ou a IA já disse o período: como veio.
 */
export function horarioComOPeriodoDoCliente<T>(entrada: T, textoDoCliente: unknown): T {
  const e: any = entrada;
  if (!e || typeof e !== 'object' || (e.acao !== 'agendar' && e.acao !== 'pedido_horario')) return entrada;
  const obs = String(e.observacao ?? '').trim();
  const daIa = horaDoTexto(obs);
  // B11 da 21ª rodada (ERR-1405): o período da IA só com a palavra inteira — "aMANHÃ 10:45" tem "manha" dentro e contava como se a IA
  // já tivesse dito a manhã: o "da manhã" do cliente não ia junto e o Regem perguntava de novo "é de manhã ou à noite?".
  if (!daIa || daIa.h < 1 || daIa.h > 11 || /(?<![a-z])(?:manha|tarde|noite|madrugada)(?![a-z])/.test(semAcento(obs))) return entrada;
  for (const m of semAcento(String(textoDoCliente ?? '')).matchAll(PERIODO_DITO)) {
    if (Number(m[1]) !== daIa.h || (m[2] ?? '00') !== daIa.m) continue;
    return { ...e, observacao: `${obs} da ${m[3] === 'manha' ? 'manhã' : m[3]}` };
  }
  return entrada;
}

/**
 * O SIM DITO DE OUTRO JEITO NUM MENU DE SIM OU NÃO (C11 da 14ª rodada da avaliação, 04/12/2026): "Posso mudar para as 04h15? 1) Sim,
 * pode mudar 2) Não, deixa como está" — o cliente respondeu "Pode registrar" e o atendente perguntou de novo "você confirma essa
 * mudança?". Com a última resposta recente trazendo UMA opção que começa por "Sim" e outra por "Não", e a mensagem um sim claro (os
 * mesmos da confirmação do resumo — `ehConfirmacaoDoResumo`: "pode registrar", "pode", "isso", "ok"…), a dica diz que é o sim. O número
 * sozinho fica com a `dicaDoNumeroDoMenu`; a própria opção escrita não precisa de dica.
 */
export function dicaDoSimDoMenu(texto: unknown, ultima: VezDaConversa | undefined, agora: Date = new Date()): string {
  const t = String(texto ?? '').trim();
  if (!t || /^\d{1,2}\s*[).:-]?$/.test(t) || !ultima?.em) return '';
  if (agora.getTime() - ultima.em.getTime() > MENU_VALE_MIN * 60_000) return '';
  const ops = opcoesDaLinhaOpcoes(ultima.resposta);
  const sim = ops.filter((o) => /^sim(?![a-z])/.test(semAcento(o)));
  if (sim.length !== 1 || !ops.some((o) => /^nao(?![a-z])/.test(semAcento(o)))) return '';
  if (semAcento(t) === semAcento(sim[0]) || !ehConfirmacaoDoResumo(t)) return '';
  return `[o cliente respondeu "${t.slice(0, 40)}": é o SIM da pergunta da sua última resposta — a opção "${sim[0]}". Faça o que ela oferecia, sem perguntar de novo]`;
}

/**
 * A opção que só abre o link ("Ver o cardápio", "Abrir o link", e — F6 da 15ª rodada — "Ver acompanhamento do pedido",
 * "Acompanhar o pedido") — sobra quando o link já vai na mesma mensagem.
 */
const OPCAO_DE_ABRIR_O_LINK =
  /^(?:(?:ver|abrir|acessar|olhar|quero ver)\s+(?:o\s+)?(?:card[aá]pio|link)(?:\s+(?:online|completo|aqui|pelo link))?|(?:ver|abrir|acessar|olhar)\s+(?:o\s+)?(?:acompanhamento|rastreio|link\s+(?:de|do)\s+acompanhamento)(?:\s+do\s+(?:meu\s+)?pedido)?|acompanhar\s+(?:o\s+|meu\s+)?pedido)$/iu;
/** A opção que não é escolha nenhuma ("Não tenho outras opções" — B13 da 10ª rodada, ao pedir o nome). */
const OPCAO_SEM_ESCOLHA = /^(?:n[aã]o\s+tenho\s+(?:outras?\s+)?op[cç](?:[aã]o|[oõ]es)|(?:sem|nenhuma)\s+op[cç](?:[aã]o|[oõ]es))\b/iu;

/**
 * AS OPÇÕES QUE NÃO SERVEM (a 10ª rodada da avaliação, 03/12/2026): A11 — o link do cardápio na mensagem e, embaixo, "1) Ver
 * cardápio"; o cliente tocou no 1 e ouviu "já te mandei acima". B13 — "Qual é o seu nome? 1) Não tenho outras opções". Saem: a
 * opção de abrir o cardápio quando a mensagem já traz um link, e a opção que não é escolha. Sem nenhuma opção, a linha sai.
 */
export function tirarOpcoesSemSentido(texto: string): string {
  const t = String(texto ?? '');
  const linhas = t.split('\n');
  const i = linhas.map((l, j) => (OPC.test(l) ? j : -1)).filter((j) => j >= 0).pop();
  if (i == null) return t;
  const temLink = linhas.some((l, j) => j !== i && !REA.test(l) && TEM_ENDERECO.test(l));
  const ops = opcoesDaLinhaOpcoes(t);
  const ficam = ops.filter((o) => !OPCAO_SEM_ESCOLHA.test(o) && !(temLink && OPCAO_DE_ABRIR_O_LINK.test(o)));
  if (ficam.length === ops.length) return t;
  if (!ficam.length) return semALinhaDeOpcoes(t);
  linhas[i] = `OPCOES: ${ficam.join(' | ')}`;
  return linhas.join('\n');
}

/** O verbo que desdiz o que já foi dito ("não confirme aquele R$ 36,90", "desconsidere", "corrijo o que eu disse"). */
const DESDIZ =
  /(?<!\p{L})n[aã]o\s+(?:os\s+|as\s+|o\s+|a\s+)?(?:confirme|considere)(?!\p{L})|(?<!\p{L})desconsider\p{L}*|(?<!\p{L})corri(?:j\p{L}*|gindo)\s+o\s+que\s+(?:eu\s+)?(?:disse|falei|passei|mencionei|informei)(?!\p{L})/iu;
/** "Não consultei/conferi/confirmei" — só desdiz quando fala do que foi dito antes, na mesma frase. */
const NAO_CONSULTEI = /(?<!\p{L})n[aã]o\s+(?:consultei|conferi|confirmei)(?!\p{L})/iu;
const DO_QUE_FOI_DITO = /(?<!\p{L})(?:disse|falei|passei|mencionei|citei|informei|antes|anterior|aquele|aquela)(?!\p{L})/iu;
/** "Eu não deveria ter dito o prazo sem confirmar" (E9 da rodada da .f103): a confissão não diz nada ao cliente. */
const DISSE_SEM_CONFERIR = /(?<!\p{L})n[aã]o\s+(?:devia|deveria)\s+ter\s+(?:dito|falado|afirmado|passado|informado|prometido)(?!\p{L})[^.!?\n]{0,60}(?<!\p{L})sem\s+(?:antes\s+)?(?:confirm|confer|consult|verific)\p{L}*/iu;
/**
 * "Afirmei que é pago na entrega sem ter conferido", "eu falei em taxas de R$ 6,00 a R$ 11,00 sem ter consultado" (C2 da 2ª rodada da
 * .f103 e a loja em 28/12/2026 — ERR-2112): só em primeira pessoa — "o entregador disse que confirmou" é informação e fica.
 * + "eu tinha falado em prazo sem ter a informação certa" (E9 da rodada das 19h37 de 31/12/2026).
 * + "eu citei o valor de R$ 36,90 sem consultar o sistema" (C24 da rodada de 01/01/2027 — o valor veio do pedido e estava certo; a causa
 * era a nota da memória, `perguntaDaMemoria`).
 */
const FALEI_SEM_CONFERIR =
  /(?<!\p{L})(?:eu\s+(?:te\s+|lhe\s+|j[aá]\s+)?(?:disse|passei)|(?:eu\s+)?(?:falei|afirmei|informei|respondi|citei|mencionei)|eu\s+(?:tinha|havia)\s+(?:te\s+)?(?:dito|falado|passado|informado|afirmado|respondido|citado|mencionado))(?!\p{L})[^.!?:\n]{0,140}?(?<!\p{L})sem\s+(?:(?:ter\s+|antes\s+)?(?:confer|consult|verific|confirm)\p{L}*|ter\s+(?:a\s+|essa\s+|esta\s+)?(?:informa[cç][aã]o|certeza|confirma[cç][aã]o)(?:\s+certa)?)/iu;
/** "Antes eu disse que tinha conferido, mas a conferência só foi feita agora" (E9 da mesma rodada). */
const DISSE_QUE_CONFERIU = /(?<!\p{L})(?:eu\s+disse|falei|afirmei|informei)\s+que\s+(?:j[aá]\s+)?(?:tinha|havia)\s+(?:confer|consult|verific|confirm)\p{L}*/iu;
/** A correção com o valor (ou a hora) certo no lugar ("o certo é R$ 38,90", "na verdade é até as 20h10") — essa fica. */
const COM_O_CERTO =
  /(?<!\p{L})(?:(?:o|a)\s+(?:valor\s+|pre[cç]o\s+|total\s+|taxa\s+|hora\s+|hor[aá]rio\s+|previs[aã]o\s+)?(?:cert[oa]|corret[oa])|na\s+verdade)(?!\p{L})[^.!?\n]{0,40}(?:R\$\s*\d|\d{1,2}(?:h|:\d))/iu;

/**
 * "…não está/não tenho … confirmada" sobre o que JÁ foi dito (B17 da 16ª rodada, 04/12/2026: "Antes, uma correção: eu disse que a
 * entrega chegaria entre 01:15 e 01:30, mas essa janela não está confirmada aqui" e "Só um ajuste: …, mas não tenho a janela de
 * chegada confirmada aqui" — a janela estava CERTA, veio do agendamento). Só desdiz com o ajuste, a correção ou o que foi dito na
 * mesma frase; e nunca sobre o pagamento — "o seu Pix ainda não está confirmado" é a situação de agora e fica.
 */
const NAO_ESTA_CONFIRMADO = /(?<!\p{L})n[aã]o\s+(?:est[aá]|tenho|foi|t[aá])\s+(?:\p{L}+\s+){0,5}confirmad[oa]s?(?!\p{L})/iu;
const AJUSTE_DO_DITO = /(?<!\p{L})(?:ajuste|corre[cç][aã]o|disse|falei|passei|mencionei|citei|informei)(?!\p{L})/iu;
const DO_PAGAMENTO = /(?<!\p{L})(?:pix|pagamento|pago|paga|cobran[cç]a|comprovante|estorno|cart[aã]o)(?!\p{L})/iu;

/** A frase desdiz o que já foi dito sem pôr o valor certo no lugar. */
function desdizSemOCerto(frase: string): boolean {
  if (COM_O_CERTO.test(frase)) return false;
  return (
    DESDIZ.test(frase) ||
    DISSE_SEM_CONFERIR.test(frase) ||
    FALEI_SEM_CONFERIR.test(frase) ||
    DISSE_QUE_CONFERIU.test(frase) ||
    (NAO_CONSULTEI.test(frase) && DO_QUE_FOI_DITO.test(frase)) ||
    (NAO_ESTA_CONFIRMADO.test(frase) && AJUSTE_DO_DITO.test(frase) && !DO_PAGAMENTO.test(frase))
  );
}

/**
 * O VALOR DESDITO SEM O CERTO NO LUGAR (C12 da 15ª rodada da avaliação, 04/12/2026 — volta do ERR-1242): o atendente confirmou o
 * cancelamento do "pedido nº 22 (1x X-Bacon e 1x Coca lata, R$ 36,90)" e, no feito, escreveu sem ninguém perguntar "Também corrijo o
 * que eu disse antes: não consultei o valor, então não confirme aquele R$ 36,90 que mencionei" — o valor estava CERTO (veio do
 * pedido). A autoconferência das instruções já proíbe "desconsidere" sem o valor certo, e o modelo desdisse mesmo assim. Uma 2ª
 * tentativa não serve: a 1ª já cancelou o pedido. Então a frase sai da resposta — a mensagem que o cliente recebeu continua
 * valendo; a correção com o valor certo ("o certo é R$ 38,90") fica. Sem nada que sobre, a resposta fica como veio.
 */
/**
 * O RABO DA FRASE QUE DESDIZ (B16 da 18ª rodada, 04/12/2026): o cancelamento do pedido nº 200 saiu com "Não tinha essa informação
 * para afirmar." solto num parágrafo — a frase antes dele (a que desdizia o que foi dito) saiu e ele ficou, sem sentido. A frase que
 * só explica o desdito ("não tinha essa informação", "não devia ter dito", "foi um erro meu", "desculpe pela confusão") sai junto
 * quando vem LOGO depois de uma frase que saiu, na mesma linha ou na seguinte; sozinha, fica. O mesmo com "quando a equipe responder, ela
 * te passa o valor certo" (C24 da rodada de 01/01/2027): sem a frase de antes, ela põe em dúvida um valor que estava certo.
 */
const RABO_DO_DESDIZER =
  /^\s*(?:(?:e|mas)\s+)?(?:eu\s+)?(?:n[aã]o\s+(?:tinha|tenho|havia)\s+(?:essa\s+|esta\s+|a\s+|como\s+)?(?:informa[cç][aã]o|afirmar|saber|confirmar|garantir)|n[aã]o\s+(?:devia|deveria)\s+ter\s+(?:dito|afirmado|falado|escrito)|(?:falei|disse|afirmei)\s+sem\s+(?:ter\s+)?(?:conferi|consulta|confirma|olha|ver)|foi\s+(?:um\s+)?(?:erro|engano|equ[ií]voco)\s+meu|me\s+enganei|se\s+(?:voc[eê]\s+)?quiser,?\s+(?:eu\s+)?(?:j[aá]\s+)?(?:confiro|posso\s+conferir)(?:\s+isso)?(?:\s+(?:agora|para\s+voc[eê]))*\s*[.!?]|(?:me\s+)?desculp\p{L}*\s+(?:pela|pelo)\s+(?:confus[aã]o|erro|engano|equ[ií]voco)|(?:(?:quando|assim\s+que)\s+a\s+(?:equipe|loja)\s+[^.!?,\n]{1,40},\s+)?(?:ela|a\s+(?:equipe|loja))\s+(?:vai\s+)?(?:te\s+|lhe\s+)?(?:pass|inform|confirm|diz)\p{L}*\s+[^.!?\n]{0,20}?(?:cert|corret|confirmad)[oa](?!\p{L}))/iu;

/**
 * O PEDIDO QUE ANDOU NÃO É ERRO (ERR-2112 — a loja, de 22 a 30/12/2026, quase uma vez por dia): "Também preciso corrigir o que eu disse
 * antes: ele não está em preparo, já saiu". A resposta anterior estava certa na hora; o pedido é que mudou. A abertura sai e fica a
 * novidade ("Ele não está em preparo, já saiu"), com o nome do cliente se vier antes. Só na situação do pedido que avançou: a correção
 * do horário, do preço ou de quem disse "saiu" e não tinha saído continua com o aviso de que é correção.
 * E a confissão seguida da informação certa ("eu falei antes sem conferir: a loja está fechada agora") vira "eu me enganei: …" — o
 * cliente precisa saber que mudou, não como a resposta foi feita.
 */
const CORRIGE_O_DITO =
  /^(\s*(?:(?!desculp|antes|tamb[eé]m|s[oó](?!\p{L})|mas(?!\p{L})|agora)[\p{L}'’-]+(?:\s+[\p{L}'’-]+)?,\s+)?)(?:(?:tamb[eé]m|s[oó]|antes|mas|e|agora)\s*,?\s+)*(?:eu\s+)?(?:preciso|quero|devo|vou)\s+corrigir\s+(?:uma\s+coisa\s+que|o\s+que)\s+(?:eu\s+)?(?:te\s+)?(?:disse|falei|passei|informei)(?:\s+(?:antes|acima))?\s*:\s*/iu;
const A_SITUACAO_DO_PEDIDO =
  /^(?:ele|(?:o\s+)?(?:seu\s+)?pedido)(?!\p{L})[^.!?\n]{0,70}?(?<!\p{L})(?:saiu|em\s+(?:produ[cç][aã]o|prepar[oa]\p{L}*|rota)|a\s+caminho|pront[oa]|aceito|entregue|conclu[ií]do|finalizado|cancelado)(?!\p{L})/iu;
/** O pedido "voltou": antes se disse que tinha saído (ou ficado pronto) e não tinha — aí é correção de verdade. */
const NAO_TINHA_ANDADO = /(?<!\p{L})(?:ainda\s+n[aã]o|ainda\s+est[aá]|n[aã]o\s+(?:saiu|foi|chegou|est[aá]\s+(?:pront|a\s+caminho|em\s+rota)))/iu;
const CONFESSA_E_DIZ = new RegExp(`${FALEI_SEM_CONFERIR.source}\\s*:\\s*(?=\\S)`, 'iu');
const comMaiuscula = (s: string) => s.replace(/^(\s*[*_~]*)(\p{Ll})/u, (_, a: string, b: string) => a + b.toUpperCase());
export function semACorrecaoDeBastidor(texto: string): string {
  return String(texto ?? '')
    .split('\n')
    .map((linha) => {
      if (OPC.test(linha) || REA.test(linha) || !linha.trim()) return linha;
      const frases = frasesDaLinha(linha);
      const novas = frases.map((f) => {
        const m = CORRIGE_O_DITO.exec(f);
        const resto = m ? f.slice(m[0].length) : '';
        if (m && A_SITUACAO_DO_PEDIDO.test(resto) && !NAO_TINHA_ANDADO.test(resto)) return m[1].trim() ? `${m[1]}${resto}` : comMaiuscula(resto);
        const c = CONFESSA_E_DIZ.exec(f);
        if (!c) return f;
        const antes = f.slice(0, c.index);
        return `${antes}${/\p{L}/u.test(antes) ? 'eu' : 'Eu'} me enganei: ${f.slice(c.index + c[0].length)}`;
      });
      return novas.every((f, i) => f === frases[i]) ? linha : novas.join(' ');
    })
    .join('\n');
}

export function tirarODesdizer(texto: string): string {
  const t = String(texto ?? '');
  let mudou = false;
  let acabouDeTirar = false;
  const linhas = t.split('\n').map((linha) => {
    if (OPC.test(linha) || REA.test(linha)) {
      acabouDeTirar = false;
      return linha;
    }
    if (!linha.trim()) return linha;
    const frases = linha.split(/(?<=[.!?])\s+/);
    const ficam = frases.filter((f) => {
      if (desdizSemOCerto(f) || (acabouDeTirar && RABO_DO_DESDIZER.test(f))) {
        acabouDeTirar = true;
        return false;
      }
      acabouDeTirar = false;
      return true;
    });
    if (ficam.length === frases.length) return linha;
    mudou = true;
    return ficam.join(' ');
  });
  if (!mudou) return t;
  const limpo = linhas
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const semOpcoes = limpo
    .split('\n')
    .filter((l) => !OPC.test(l) && !REA.test(l))
    .join('')
    .trim();
  return semOpcoes ? limpo : t;
}

/**
 * O TROPEÇO JÁ DESFEITO (a 17ª rodada da avaliação, 04/12/2026 — A7 e B4, ERR-1390): o atendente tirou do pedido o que já estava
 * anotado e pôs de volta na mesma vez, e contou ao cliente ("eu apaguei os itens por engano e já os coloquei de volta"). Para o
 * cliente nada mudou — a frase só confunde (e, guardada na memória, vira na vez seguinte "os itens não foram apagados"). A frase que
 * diz que apagou/tirou SEM QUERER e que JÁ PÔS DE VOLTA sai, da resposta e da memória; a que conta um erro que ficou (apagou e não
 * voltou) fica, porque o cliente precisa saber. Se não sobrar nada além das opções, vai como veio.
 */
const APAGUEI_SEM_QUERER =
  /(?<!\p{L})(?:apaguei|removi|tirei|exclu[ií]|deletei|apagou|foram\s+apagad[oa]s|foi\s+apagad[oa])(?!\p{L})[^.!?\n]{0,60}(?<!\p{L})(?:sem\s+querer|por\s+engano|por\s+erro|por\s+acidente)(?!\p{L})|(?<!\p{L})(?:sem\s+querer|por\s+engano)(?!\p{L})[^.!?\n]{0,30}(?<!\p{L})(?:apaguei|removi|tirei|exclu[ií]|deletei)(?!\p{L})/iu;
const POS_DE_VOLTA =
  /(?<!\p{L})(?:(?:coloquei|pus|botei|adicionei|recoloquei|inclu[ií]|anotei|voltei)(?!\p{L})[^.!?\n]{0,30}(?<!\p{L})(?:de\s+volta|de\s+novo|novamente)|recoloquei|j[aá]\s+(?:voltou|voltaram|est[aá]|est[aã]o)\s+(?:de\s+volta|no\s+pedido))(?!\p{L})/iu;
export function contaOTropecoDesfeito(frase: string): boolean {
  const f = String(frase ?? '');
  return APAGUEI_SEM_QUERER.test(f) && POS_DE_VOLTA.test(f);
}
export function tirarOTropecoDesfeito(texto: string): string {
  const t = String(texto ?? '');
  if (!APAGUEI_SEM_QUERER.test(t)) return t;
  let mudou = false;
  const linhas = t.split('\n').map((linha) => {
    if (OPC.test(linha) || REA.test(linha) || !linha.trim()) return linha;
    const frases = linha.split(/(?<=[.!?])\s+/);
    const ficam = frases.filter((f) => !contaOTropecoDesfeito(f));
    if (ficam.length === frases.length) return linha;
    mudou = true;
    return ficam.join(' ');
  });
  if (!mudou) return t;
  const limpo = linhas
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const semOpcoes = limpo
    .split('\n')
    .filter((l) => !OPC.test(l) && !REA.test(l))
    .join('')
    .trim();
  return semOpcoes ? limpo : t;
}

/**
 * O "JÁ RESPONDI ISSO" (A9 da 18ª rodada, 04/12/2026): o cliente perguntou de novo se falava com um robô ("você tá me dizendo que é
 * robô ou que é atendente de verdade?") e a resposta começou com "Já respondi isso: sou o assistente virtual…" — a juíza marcou
 * seco, e é: quem pergunta de novo não entendeu ou quer ter certeza. A abertura que cobra ("Já respondi isso:", "Como eu disse,",
 * "Como já te expliquei —") sai do começo da frase e a frase segue com a letra maiúscula; a frase que era só a cobrança sai inteira.
 * Só com a pontuação logo depois: "como já disse o entregador" fica.
 */
const JA_RESPONDI =
  /^\s*(?:(?:como\s+)?(?:eu\s+)?j[aá]\s+(?:te\s+|lhe\s+)?(?:respondi|disse|falei|expliquei|mencionei)(?:\s+(?:isso|antes|acima|aqui))?|como\s+(?:eu\s+)?(?:j[aá]\s+)?(?:te\s+|lhe\s+)?(?:disse|falei|expliquei|mencionei|respondi)(?:\s+(?:antes|acima))?)\s*[:,.;—–-]\s*/iu;

export function tirarOJaRespondi(texto: string): string {
  const t = String(texto ?? '');
  let mudou = false;
  const linhas = t.split('\n').map((linha) => {
    if (OPC.test(linha) || REA.test(linha) || !linha.trim()) return linha;
    const frases = linha.split(/(?<=[.!?])\s+/);
    const novas = frases.map((f) => {
      const m = f.match(JA_RESPONDI);
      if (!m) return f;
      const resto = f.slice(m[0].length);
      return resto ? resto.charAt(0).toLocaleUpperCase('pt-BR') + resto.slice(1) : '';
    });
    if (novas.every((f, i) => f === frases[i])) return linha;
    mudou = true;
    return novas.filter((f) => f.trim()).join(' ');
  });
  if (!mudou) return t;
  const limpo = linhas
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const semOpcoes = limpo
    .split('\n')
    .filter((l) => !OPC.test(l) && !REA.test(l))
    .join('')
    .trim();
  return semOpcoes ? limpo : t;
}

/**
 * A FALA DE BASTIDOR (a 20ª rodada, 04/12/2026 — C7 e C10, ERR-1402): o Regem diz à IA, quando já mandou a mensagem do passo,
 * "não escreva nada sobre ela (a sua resposta pode ficar vazia)" — e a IA às vezes ESCREVEU isso ao cliente: "Sua resposta pode
 * ficar vazia." depois do "✅ Pronto! Pedido alterado" (C7) e "Empty response since the system already sent the confirmation."
 * debaixo da conferência da mudança (C10). A frase que fala da própria resposta (vazia, em branco, "não preciso escrever nada",
 * "no response needed") sai inteira, antes de tudo: o que sobra segue pelos filtros de sempre; sobrando nada, é a resposta vazia —
 * com a mensagem do passo enviada, o atendente só encerra a vez; sem ela, a resposta vazia tenta de novo (o "Confere a resposta").
 */
const FALAS_DE_BASTIDOR: readonly RegExp[] = [
  /(?<!\p{L})resposta\s+(?:(?:pode|vai|deve|precisa|tem\s+que)\s+)?(?:(?:ficar|ser|estar|sair)\s+)?(?:vazia|em\s+branco)(?!\p{L})/iu,
  /(?<!\p{L})n[aã]o\s+(?:preciso|vou|devo|h[aá]\s+(?:o\s+)?que|tenho\s+(?:o\s+)?que)\s+(?:escrever|responder|acrescentar|dizer)\s+nada(?:\s+(?:aqui|agora|sobre\s+(?:isso|ela|ele)))?\s*[.!]?\s*$/iu,
  /^\s*[[(]?\s*(?:empty|no|blank)\s+(?:response|reply|message|answer|text)(?!\p{L})/iu,
  /(?<!\p{L})(?:leav(?:e|ing)|keep(?:ing)?)\s+(?:the\s+|my\s+|this\s+)?(?:response|reply|answer)\s+(?:empty|blank)(?!\p{L})/iu,
  /(?<!\p{L})no\s+(?:further\s+|additional\s+)?(?:response|reply|text)\s+(?:is\s+)?(?:needed|required|necessary)(?!\p{L})/iu,
  /(?<!\p{L})the\s+system\s+(?:has\s+)?already\s+(?:sent|shown|delivered)(?!\p{L})/iu,
  // C16 da 22ª rodada (05/12/2026 — ERR-1444): a IA repetiu ao cliente a ordem que recebeu — "…então não prometa que vai receber um
  // aviso por aqui". "Não prometa" é sempre a instrução falando com a IA; ao cliente, nunca.
  /(?<!\p{L})n[aã]o\s+prometa(?!\p{L})/iu,
  // G3 da rodada das 19h37 de 31/12/2026: "não sei o primeiro nome com certeza, então vou usar a marca do sistema" — a marca é do véu
  // (o nome escondido da IA no chat do iFood e da 99); ao cliente, nunca.
  /(?<!\p{L})marca\s+do\s+sistema(?!\p{L})/iu,
];
export function ehFalaDeBastidor(frase: string): boolean {
  return FALAS_DE_BASTIDOR.some((r) => r.test(frase));
}
export function tirarFalaDeBastidor(texto: string): string {
  const t = String(texto ?? '');
  let mudou = false;
  const linhas = t.split('\n').map((linha) => {
    if (OPC.test(linha) || REA.test(linha) || !linha.trim()) return linha;
    const frases = frasesDaLinha(linha);
    const ficam = frases.filter((f) => !ehFalaDeBastidor(f));
    if (ficam.length === frases.length) return linha;
    mudou = true;
    return ficam.join(' ');
  });
  if (!mudou) return t;
  return linhas
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** O parágrafo em que a IA se interrompe para refazer o que acabou de escrever ("Hmm, espera: não posso…", "Versão corrigida:"). */
const SE_INTERROMPE =
  /^\s*(?:(?:h+u*m+|opa|ops|eita|ah|ih|oh|n[aã]o)\s*[,.…!—–-]*\s*)?(?:(?:espera|espere|pera|per[aá]\s?[ií]|calma|wait|hold\s+on|actually)\s*[:,.…!—–-]|(?:corrijo|corrigindo|refazendo|reescrevendo|reescrevo|correction|(?:vers[aã]o|mensagem|resposta)\s+(?:corrigida|final|revisada))\s*:|(?:corrected|revised|final)\s+(?:reply|response|answer|message|version)(?!\p{L}))/iu;
const palavrasDe = (s: string) =>
  new Set(
    s
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .match(/[\p{L}\p{N}]{3,}/gu) ?? [],
  );
/**
 * A VERSÃO CORRIGIDA NA LINHA DO MARCADOR (G3 da rodada das 19h37 de 31/12/2026 — ERR-2105 de novo): "Que bom que ajudou! … Bom jantar,
 * Ana!\nCorreção: que bom que ajudou! … Bom jantar!" — a resposta inteira duas vezes na mesma mensagem, sem linha em branco no meio. Só
 * quando uma é a outra reescrita (metade das palavras de cada uma está na outra): "A taxa é R$ 5,00 e chega em 40 minutos. Correção: a
 * taxa é R$ 6,00" fica como veio, senão o tempo se perderia.
 */
const VERSAO_CORRIGIDA =
  /^\s*(?:corre[cç][aã]o|corrijo|corrigindo|refazendo|reescrevendo|reescrevo|(?:vers[aã]o|mensagem|resposta)\s+(?:corrigida|final|revisada)|correction|(?:corrected|revised|final)\s+(?:reply|response|answer|message|version))\s*:\s*(?=\S)/iu;
function aVersaoCorrigida(linhas: string[]): string | null {
  const i = linhas.map((l, j) => (j > 0 && VERSAO_CORRIGIDA.test(l) ? j : -1)).reduce((a, b) => Math.max(a, b), -1);
  if (i < 0) return null;
  const depois = [linhas[i].replace(VERSAO_CORRIGIDA, ''), ...linhas.slice(i + 1)].join('\n').trim();
  const [antes, nova] = [palavrasDe(linhas.slice(0, i).join(' ')), palavrasDe(depois)];
  const emComum = [...nova].filter((p) => antes.has(p)).length;
  if (!emComum || emComum < nova.size / 2 || emComum < antes.size / 2) return null;
  return comMaiuscula(depois);
}

/**
 * O RASCUNHO ESCRITO AO CLIENTE (D9 da rodada da .f103, 30/12/2026 — ERR-2105): ao elogio, a IA prometeu avisar a cozinha, percebeu que não
 * podia, escreveu "Hmm, espera: não posso prometer… Corrijo:…" e a resposta inteira de novo — tudo na mesma mensagem. Quando a
 * resposta se interrompe e o que vem depois REPETE o que veio antes (pelo menos metade das palavras), só a versão final sai, com a
 * reação e as opções. Sem repetir, são duas informações e nada muda: "Corrigindo a mensagem anterior: o pedido já saiu" fica.
 */
export function tirarORascunho(texto: string): string {
  const t = String(texto ?? '');
  const linhas = t.split('\n');
  const controle = (l: string) => OPC.test(l) || REA.test(l);
  const corrigida = aVersaoCorrigida(linhas.filter((l) => !controle(l)));
  if (corrigida) return [...linhas.filter((l) => REA.test(l)), corrigida, ...linhas.filter((l) => OPC.test(l))].join('\n');
  const blocos = linhas
    .filter((l) => !controle(l))
    .join('\n')
    .split(/\n\s*\n/)
    .filter((b) => b.trim());
  const i = blocos.map((b, j) => (j > 0 && j < blocos.length - 1 && SE_INTERROMPE.test(b) ? j : -1)).reduce((a, b) => Math.max(a, b), -1);
  if (i < 0) return t;
  const antes = palavrasDe(blocos.slice(0, i).join(' '));
  const depois = [...palavrasDe(blocos.slice(i + 1).join(' '))];
  if (!depois.length || depois.filter((p) => antes.has(p)).length < depois.length / 2) return t;
  return [...linhas.filter((l) => REA.test(l)), blocos.slice(i + 1).join('\n\n').trim(), ...linhas.filter((l) => OPC.test(l))].join('\n');
}

/**
 * A PERGUNTA A SI MESMO (E2 da rodada de 01/01/2027, 01h58): "Anotado, Beatriz? Não, este contato é de representante, então: chamei alguém
 * da equipe" — a IA ia usar o nome do contato, desistiu e deixou a hesitação na resposta. A abertura que só confirma ("Anotado", "Certo")
 * com o nome e "?", seguida de "Não, …:", sai inteira; fica o que vem depois dos dois-pontos. A pergunta de verdade ("Tem bacon, Ana? Não, ele
 * vem assim: …") não começa por essas palavras e fica.
 */
const PERGUNTA_A_SI_MESMO =
  /^(\s*)(?:anotad[oa]|certo|entendi|entendido|combinado|perfeito|pronto|prontinho|ok|claro|beleza|feito|pode\s+deixar|oi|ol[aá]),\s+\p{L}+\?\s+n[aã]o,\s+[^.!?:\n]{1,100}:\s+(?=\S+\s+\S+\s+\S)/iu;
export function tirarAPerguntaASiMesmo(texto: string): string {
  return String(texto ?? '')
    .split('\n')
    .map((l) => (OPC.test(l) || REA.test(l) || !PERGUNTA_A_SI_MESMO.test(l) ? l : comMaiuscula(l.replace(PERGUNTA_A_SI_MESMO, '$1'))))
    .join('\n');
}

/**
 * A FERRAMENTA (E9 da rodada da .f103): "Agora a ferramenta confirmou: a loja responde em até 15 dias". Para o cliente não existe ferramenta;
 * a informação é boa e fica, com "o sistema" no lugar da palavra.
 */
export function trocarAFerramentaPeloSistema(texto: string): string {
  return String(texto ?? '').replace(/(?<!\p{L})(a|pela|da|na)\s+ferramenta(?!\p{L})/giu, (_, p: string) => {
    const novo = ({ a: 'o', pela: 'pelo', da: 'do', na: 'no' } as Record<string, string>)[p.toLowerCase()];
    return `${/^\p{Lu}/u.test(p) ? novo[0].toUpperCase() + novo.slice(1) : novo} sistema`;
  });
}

/**
 * O "SE PASSAR, ME CHAME" REPETIDO (a 20ª rodada, 04/12/2026 — C1 e C16, ERR-1403; já na 17ª, C16): com o pedido no prazo, o
 * atendente fechava QUASE TODA resposta com "se passar das 22h54, é só me chamar aqui que eu verifico" — 6 vezes na C16, 4 na C1 —,
 * mesmo com a instrução da .f74 pedindo para não repetir. A frase do combinado ("se passar/atrasar/não chegar … me chame / é só
 * mandar / me avise") sai quando uma resposta anterior desta conversa já a disse e o cliente, agora, não falou disso (passar, chamar,
 * atraso, não chegar, resolver). Sobrando nada com palavra, a resposta fica como veio (nunca a resposta vazia).
 */
const SE_PASSAR_ME_CHAME =
  /(?<!\p{L})se\s+(?:o\s+pedido\s+|ele\s+|a\s+entrega\s+)?(?:passar|atrasar|demorar(?:\s+mais)?|n[aã]o\s+chegar)(?!\p{L})[^.!?\n]{0,90}?(?<!\p{L})(?:me\s+cham|cham(?:e|a|ar)\s+(?:aqui|de\s+novo)|me\s+(?:avis|mand|fal)|[ée]\s+s[oó]\s+(?:me\s+)?(?:chamar|mandar|avisar|falar|escrever))/iu;
const CLIENTE_FALA_DO_COMBINADO = /(?<!\p{L})(?:passa(?:r|ndo)?|atras\p{L}*|demor\p{L}*|n[aã]o\s+(?:chegar|receber|chegou)|cham(?:o|ar|e|a)|avis\p{L}*|resolv\p{L}*)(?!\p{L})/iu;
export function tirarOSePassarRepetido(texto: string, anteriores: string[], pergunta: string): string {
  const t = String(texto ?? '');
  if (!SE_PASSAR_ME_CHAME.test(t)) return t;
  if (!(anteriores ?? []).some((a) => SE_PASSAR_ME_CHAME.test(String(a ?? '')))) return t;
  if (CLIENTE_FALA_DO_COMBINADO.test(String(pergunta ?? ''))) return t;
  const linhas = t.split('\n').map((linha) => {
    if (OPC.test(linha) || REA.test(linha) || !linha.trim()) return linha;
    return frasesDaLinha(linha)
      .filter((f) => !SE_PASSAR_ME_CHAME.test(f))
      .join(' ');
  });
  const limpo = linhas
    .join('\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const comPalavra = limpo
    .split('\n')
    .filter((l) => !OPC.test(l) && !REA.test(l))
    .join(' ');
  return /[\p{L}\p{N}]/u.test(comPalavra) ? limpo : t;
}

/**
 * O CONVITE PARA VOLTAR REPETIDO (a 25ª rodada, 05/12/2026 — C12, ERR-1457): depois do cancelamento, "Quando quiser pedir de novo, é
 * só me chamar 😊" e, na resposta seguinte, "Se quiser pedir de novo depois, é só me chamar 😊" — a juíza descontou a repetição.
 * A frase que é SÓ o convite ("quando/se quiser…", "qualquer coisa…", "se precisar…" + "é só me chamar"/"me chame"/"estou por aqui";
 * ou "estou por aqui", "fico à disposição") sai quando uma resposta anterior desta conversa já trouxe um convite. A frase que diz
 * outra coisa antes ("Pronto, cancelado, e…") fica; sobrando nada com palavra, a resposta fica como veio.
 */
const CONVITE_PARA_VOLTAR = new RegExp(
  [
    String.raw`^(?:e\s+)?(?:(?:quando|se|sempre\s+que)\s+(?:voc[eê]\s+)?(?:quiser|precisar)|qualquer\s+(?:coisa|d[uú]vida|outra\s+coisa)|precisando|se\s+tiver\s+(?:mais\s+)?(?:alguma\s+)?(?:d[uú]vida|pergunta))(?![\p{L}])` +
      String.raw`[^.!?\n]{0,90}?(?<![\p{L}])(?:[ée]\s+s[oó]\s+(?:me\s+)?chamar|me\s+cham[ae]|[ée]\s+s[oó]\s+(?:me\s+)?mandar\s+(?:uma\s+)?mensagem|estou\s+por\s+aqui|t[oô]\s+por\s+aqui|fico\s+por\s+aqui)(?![\p{L}])`,
    String.raw`^(?:estou|t[oô]|fico|sigo)\s+(?:por\s+aqui|[àa]\s+disposi[çc][ãa]o)(?![\p{L}])`,
  ].join('|'),
  'iu',
);
function temConviteParaVoltar(texto: string): boolean {
  return String(texto ?? '')
    .split('\n')
    .some((l) => !OPC.test(l) && !REA.test(l) && frasesDaLinha(l).some((f) => CONVITE_PARA_VOLTAR.test(f.trim())));
}
export function tirarOConviteRepetido(texto: string, anteriores: string[]): string {
  const t = String(texto ?? '');
  if (!temConviteParaVoltar(t) || !(anteriores ?? []).some((a) => temConviteParaVoltar(String(a ?? '')))) return t;
  const limpo = t
    .split('\n')
    .map((linha) => (OPC.test(linha) || REA.test(linha) || !linha.trim() ? linha : frasesDaLinha(linha).filter((f) => !CONVITE_PARA_VOLTAR.test(f.trim())).join(' ')))
    .join('\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const comPalavra = limpo
    .split('\n')
    .filter((l) => !OPC.test(l) && !REA.test(l))
    .join(' ');
  return /[\p{L}\p{N}]/u.test(comPalavra) ? limpo : t;
}

/**
 * A PROMESSA DE AVISO SEM AVISO (a 22ª rodada, 05/12/2026 — C16, ERR-1444): o pedido em rota veio com `avisoDeChegada.situacao =
 * semAviso` (nada garante o aviso "chegando") e o atendente escreveu "Quando ele chegar, eu aviso por aqui." — na vez seguinte teve
 * de "corrigir o que disse antes". Com o `semAviso` lido NESTA vez (o `pedidos_do_cliente`), a frase que promete avisar quando o
 * entregador sair, chegar ou estiver perto sai; a que nega ("não consigo garantir aviso…") fica. Sobrando nada com palavra, a
 * resposta fica como veio.
 * ERR-2055 (a noite de 26/12/2026): o mesmo com o aviso de PRONTO (ou de "saiu") no pedido feito em outro aplicativo — o Regem não manda
 * nada por aqui (`acompanhar.avisaAqui` = false, `semAvisoDoPronto`).
 *
 * ERR-2175 (a leitura de 01/01/2027, 03h48): a função errava dos dois lados. Apagava a promessa VERDADEIRA — no pedido do nosso cardápio o
 * "saiu para entrega" sai sozinho (`avisaAqui` = true), e "assim que sair, te aviso" ia embora só porque o aviso de CHEGADA não é
 * garantido — e deixava passar a falsa escrita de outro jeito ("quando ele estiver vindo até você, chega um aviso aqui"). Agora:
 * - cada aviso é conferido pelo seu: o da chegada (`semAviso`), o da saída (`mais.avisaDaSaida`), o da vez na rota (`mais.avisaNaVez`);
 * - o pedido feito por OUTRO telefone (`mais.deOutroTelefone`) não avisa nada por aqui: os avisos vão para o telefone que pediu;
 * - sai só o pedaço da frase que promete, com o "quando…" dele; o resto da frase fica;
 * - quem PEDIU o aviso (`mais.pediu`), ou receberia uma resposta vazia, lê a verdade no lugar dela, uma vez.
 */
const PROMETE_AVISO = new RegExp(
  '(?<!\\p{L})(?:' +
    [
      '(?:eu|te|lhe)\\s+aviso',
      '(?:te|lhe)\\s+avisamos',
      'avisamos\\s+(?:por\\s+aqui|aqui|voc[eê]|na\\s+conversa|quando|assim\\s+que)',
      'aviso\\s+(?:por\\s+aqui|aqui|voc[eê]|a\\s+senhora|o\\s+senhor|assim\\s+que|quando)',
      'avisarei',
      '(?:vou|vamos|consigo|posso)\\s+(?:conseguir\\s+)?(?:te\\s+|lhe\\s+)?avisar',
      '(?:te\\s+)?mando\\s+(?:uma?\\s+)?(?:aviso|mensagem)',
      'manda(?:mos)?\\s+(?:as\\s+)?atualiza[cç][oõ]es',
      'receb(?:e|er[aá]?)\\s+(?:uma?\\s+|o\\s+|as?\\s+)?(?:aviso|atualiza[cç](?:ão|ao|[oõ]es))',
      '(?:chega|chegar[aá]|vai\\s+chegar|vem|aparece|sai)\\s+(?:um|o|outro)\\s+aviso',
      '(?:um|o|outro)\\s+aviso\\s+(?:chega|chegar[aá]|vai\\s+chegar|vem|aparece|sai)',
      'voc[eê]\\s+(?:é|ser[aá]|vai\\s+ser)\\s+avisad[oa]',
    ].join('|') +
    ')(?!\\p{L})',
  'iu',
);
/** "chega um aviso", "o aviso chega": quem chega é o aviso, não o entregador. */
const O_AVISO_CHEGA =
  /(?<!\p{L})(?:(?:chega|chegar[aá]|vai\s+chegar|vem|sai)\s+(?:um|o|outro)\s+aviso|aviso\s+(?:chega|chegar[aá]|vai\s+chegar|vem|sai))(?!\p{L})/giu;
const DA_CHEGADA = /(?<!\p{L})(?:cheg\p{L}*|perto|na\s+(?:porta|portaria))(?!\p{L})/iu;
const DA_SAIDA = /(?<!\p{L})(?:sa(?:ir|indo|iu)|a\s+caminho|em\s+rota|vindo)(?!\p{L})/iu;
const DO_PRONTO = /(?<!\p{L})(?:pront[oa]s?|atualiza[cç](?:ão|ao|[oõ]es)|novidades?)(?!\p{L})/iu;
const NEGA = /(?<!\p{L})(?:n[aã]o|nem|sem)(?!\p{L})/iu;
/** O "quando…" da promessa, até o fim do pedaço; e os pedaços da frase (a vírgula do preço não separa). */
const A_CONDICAO = /(?:^|\s+)(?:(?:e|mas)\s+)?(?:quando|assim\s+que|logo\s+que|na\s+hora\s+(?:em\s+)?que|depois\s+que)\s[^]*$/iu;
const SE_NO_COMECO = /^\s*(?:(?:e|mas)\s+)?se\s/iu;
const PEDACOS_DA_FRASE =
  /(\s*,(?!\d)\s*|\s*;\s*|:\s+|\s+[—–]\s+|\s+(?:e|mas)\s+(?=(?:eu\s+|a\s+gente\s+)?(?:(?:te|lhe)\s+avis|(?:vou|consigo)\s+(?:conseguir\s+)?(?:te\s+|lhe\s+)?avisar|avisarei|voc[eê]\s+(?:vai\s+)?receb|chega\s+(?:um|o)\s+aviso|pode\s|d[aá]\s+(?:para|pra)\s|tamb[eé]m\s|o\s+link\s)))/iu;
/** A abertura que confirma o pedido do cliente ("Pode deixar, Jô!"): antes da verdade, ela vira só o nome. */
const ABERTURA_QUE_CONFIRMA = '(?:[Pp]ode\\s+deixar|[Cc]laro|[Cc]om\\s+certeza|[Aa]notado|[Cc]ombinado|[Cc]erto|[Bb]eleza|[Pp]erfeito|[Ff]echado|[Oo]k)';
const SO_A_ABERTURA = new RegExp(`^${ABERTURA_QUE_CONFIRMA}(?!\\p{L})`, 'u');
const ONDE_ESTAVA = '\u0000';
const ABERTURA_E_A_VERDADE = new RegExp(
  `(?<=^|\\n|[.!?…]\\s)${ABERTURA_QUE_CONFIRMA}(?:,?\\s+sim)?(?:,\\s+(\\p{Lu}\\p{L}+(?:\\s+\\p{Lu}\\p{L}+)?))?\\s*[.!…]*(?:\\s*\\p{Extended_Pictographic}\\u{FE0F}?)*\\s*${ONDE_ESTAVA}`,
  'u',
);
const JA_NEGA_O_AVISO = /(?<!\p{L})(?:n[aã]o|nem|sem)(?!\p{L})[^.!?\n]{0,60}(?<!\p{L})avis/iu;
export const SEM_AVISO_DE_CHEGADA = 'Não consigo garantir um aviso quando ele estiver chegando.';
/** "Garantir", e não "mandar": no chat do iFood e da 99 a ponte pode avisar o "saiu", e o acompanhar não sabe disso. */
export const SEM_AVISO_NENHUM = 'Não consigo garantir esse aviso por aqui.';
export const SEM_AVISO_DE_OUTRO_TELEFONE = 'Por aqui eu não consigo avisar sobre esse pedido: ele foi feito por outro telefone.';

/** O cliente pediu para ser avisado nesta mensagem? ("me avisa quando sair", "me chama quando ele chegar") */
export const pediuUmAviso = (fala: string): boolean =>
  /(?<!\p{L})(?:avis(?:a|e|ar|am|em)|me\s+(?:fal[ae]|diz|diga|cham[ae]|mand[ae])[^.!?\n]{0,40}\s(?:quando|assim\s+que|na\s+hora))(?!\p{L})/iu.test(String(fala ?? ''));

const palavras = (s: string): number => (s.match(/[\p{L}\p{N}]+/gu) ?? []).length;

/** A frase sem o pedaço que promete o aviso que não sai; a mesma frase quando não há; "" quando não sobra o que dizer. */
function semOPedacoQuePromete(frase: string, naoSai: (trecho: string) => boolean): string {
  const partes = frase.split(PEDACOS_DA_FRASE);
  const pedacos = partes.filter((_, i) => i % 2 === 0);
  const separadores = partes.filter((_, i) => i % 2 === 1);
  const fica: Array<string | null> = [...pedacos];
  pedacos.forEach((p, i) => {
    if (!PROMETE_AVISO.test(p)) return;
    let de = i;
    let ate = i;
    let antesDaCondicao = '';
    let trecho = p;
    if (!A_CONDICAO.test(p) && !/\sse\s/iu.test(p)) {
      for (let j = i - 1; j >= Math.max(0, i - 2) && de === i; j--) {
        const onde = SE_NO_COMECO.test(pedacos[j]) ? 0 : (A_CONDICAO.exec(pedacos[j])?.index ?? -1);
        if (onde < 0) continue;
        trecho = [pedacos[j].slice(onde), ...pedacos.slice(j + 1, i + 1)].join(' ');
        // "Quando ele estiver vindo, o acompanhamento mostra onde ele está, e você recebe um aviso": só a promessa sai.
        if (palavras(pedacos.slice(j + 1, i).join(' ')) >= 4) break;
        de = j;
        antesDaCondicao = pedacos[j].slice(0, onde).trim();
      }
      if (de === i && A_CONDICAO.exec(pedacos[i + 1] ?? '')?.index === 0) {
        ate = i + 1;
        trecho = `${p} ${pedacos[ate]}`;
      }
    }
    // Sem o "quando…", o assunto é o da frase ("O pedido está a caminho, te aviso por aqui") — e só a promessa sai.
    const semCondicao = trecho === p && !A_CONDICAO.test(p) && !/\sse\s/iu.test(p);
    if (NEGA.test(trecho) || !(naoSai(trecho) || (semCondicao && naoSai(frase)))) return;
    for (let k = de; k <= ate; k++) fica[k] = null;
    if (antesDaCondicao) fica[de] = antesDaCondicao;
  });
  if (fica.every((p, i) => p === pedacos[i])) return frase;
  let resto = '';
  fica.forEach((p, i) => {
    if (p !== null) resto += resto ? separadores[i - 1] + p : p;
  });
  resto = resto
    .trim()
    .replace(/^(?:e|mas|por[eé]m|ent[aã]o)[\s,]+/iu, '')
    .replace(/[\s,;:—–]+$/u, '');
  if (palavras(resto) < 3 && !SO_A_ABERTURA.test(resto)) return '';
  const inteira = resto.replace(/^\p{Ll}/u, (l) => l.toLocaleUpperCase('pt-BR'));
  return /[.!?…][^\p{L}\p{N}]*$/u.test(inteira) ? inteira : `${inteira}${/![^\p{L}\p{N}]*$/u.test(frase) ? '!' : '.'}`;
}

export function tirarAPromessaDeAviso(
  texto: string,
  semAviso: boolean,
  semAvisoDoPronto = false,
  mais: { avisaDaSaida?: boolean; avisaNaVez?: boolean; deOutroTelefone?: boolean; pediu?: boolean } = {},
): string {
  const t = String(texto ?? '');
  const nenhumAviso = semAvisoDoPronto || !!mais.deOutroTelefone;
  if (!(semAviso || nenhumAviso) || !PROMETE_AVISO.test(t)) return t;
  const naoSai = (trecho: string) => {
    const s = trecho.replace(O_AVISO_CHEGA, ' ');
    if (nenhumAviso) return DO_PRONTO.test(s) || DA_CHEGADA.test(s) || DA_SAIDA.test(s);
    return DA_CHEGADA.test(s) || (DA_SAIDA.test(s) && !mais.avisaDaSaida && !mais.avisaNaVez);
  };
  let tirou = false;
  const limpo = t
    .split('\n')
    .map((linha) => {
      if (OPC.test(linha) || REA.test(linha) || !linha.trim()) return linha;
      const frases: string[] = [];
      for (const f of frasesDaLinha(linha)) {
        const resto = semOPedacoQuePromete(f, naoSai);
        if (resto) frases.push(resto);
        if (resto !== f && !tirou) {
          tirou = true;
          frases.push(ONDE_ESTAVA);
        }
      }
      return frases.join(' ');
    })
    .join('\n');
  if (!tirou) return t;
  const arrumado = (s: string) =>
    s
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  const semAPromessa = arrumado(limpo.replace(ONDE_ESTAVA, ''));
  const comPalavra = semAPromessa
    .split('\n')
    .filter((l) => !OPC.test(l) && !REA.test(l))
    .join(' ');
  const sobrou = /[\p{L}\p{N}]/u.test(comPalavra);
  if (sobrou && (!mais.pediu || JA_NEGA_O_AVISO.test(semAPromessa))) return semAPromessa;
  const verdade = mais.deOutroTelefone ? SEM_AVISO_DE_OUTRO_TELEFONE : semAvisoDoPronto ? SEM_AVISO_NENHUM : SEM_AVISO_DE_CHEGADA;
  const comONome = limpo.replace(ABERTURA_E_A_VERDADE, (_tudo, nome?: string) => (nome ? `${nome}, ${verdade[0].toLocaleLowerCase('pt-BR')}${verdade.slice(1)}` : verdade));
  return arrumado(comONome.replace(ONDE_ESTAVA, verdade));
}

/** O que o pedido consultado avisa por aqui: vai à trilha da vez, para a resposta seguinte não prometer o que a consulta já disse que não há. */
export interface AvisosDoPedido {
  semAviso: boolean;
  semAvisoDoPronto: boolean;
  avisaDaSaida: boolean;
  avisaNaVez: boolean;
  deOutroTelefone: boolean;
}
export function avisosDoAcompanhar(a: any): AvisosDoPedido {
  return {
    semAviso: a?.avisoDeChegada?.situacao === 'semAviso',
    semAvisoDoPronto: a?.avisaAqui === false,
    avisaDaSaida: a?.avisaAqui === true,
    avisaNaVez: a?.avisaNaVez === true,
    deOutroTelefone: false,
  };
}
export const AVISOS_DE_OUTRO_TELEFONE: AvisosDoPedido = { semAviso: false, semAvisoDoPronto: false, avisaDaSaida: false, avisaNaVez: false, deOutroTelefone: true };
/** O que veio do banco (jsonb): só um objeto com as marcas; o resto não vale. */
export function lerAvisos(v: unknown): AvisosDoPedido | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  return {
    semAviso: o.semAviso === true,
    semAvisoDoPronto: o.semAvisoDoPronto === true,
    avisaDaSaida: o.avisaDaSaida === true,
    avisaNaVez: o.avisaNaVez === true,
    deOutroTelefone: o.deOutroTelefone === true,
  };
}
/** Os avisos lidos na última consulta desta conversa (até 1 hora). O pedido registrado depois dela é outro: não valem mais. */
export const AVISOS_VALEM_MIN = 60;
export function avisosDaConversa(vezes: VezDaConversa[], agora: Date = new Date()): AvisosDoPedido | null {
  for (let i = vezes.length - 1; i >= 0; i--) {
    const v = vezes[i];
    if (!v.em || agora.getTime() - v.em.getTime() > AVISOS_VALEM_MIN * 60_000 || v.consultas.includes('registrar_pedido')) return null;
    if (v.avisos) return v.avisos;
  }
  return null;
}

/**
 * A PROCURA PELO NOME QUE NÃO ACONTECEU (C26 das rodadas da .f107 e da .f108, 31/12/2026 — ERR-2144): o cliente disse só o nome, e o
 * atendente respondeu "Procurei pelo nome Roberto e não apareceu nenhum pedido". O Regem não procura pedido só pelo nome (diria a
 * qualquer um que há pedido no nome de outra pessoa), então a frase é falsa e faz quem pediu achar que o pedido se perdeu. Sem uma
 * consulta com o número, um produto ou o valor NESTA resposta (`procurou`), a frase que conta essa procura vira a verdade. A frase que
 * fala também do número, do produto ou do valor fica: pode contar a procura de uma vez anterior.
 */
const PROCUREI = /(?<!\p{L})(?:procurei|procuramos|busquei|buscamos|pesquisei|pesquisamos|tentei)(?!\p{L})/iu;
const OLHEI_PELO_NOME = /(?<!\p{L})(?:consultei|verifiquei|olhei)\s+(?:\p{L}+\s+){0,3}?(?:pelo|por|com\s+[oe]|com\s+es[st]e)\s+(?:seu\s+|teu\s+)?nome(?!\p{L})/iu;
const PELO_NOME = /(?<!\p{L})(?:pelo|por|com\s+o|com|no|em|nes[st]e|com\s+es[st]e)\s+(?:seu\s+|teu\s+)?nome(?!\p{L})/iu;
const NAO_ACHEI =
  /(?<!\p{L})(?:n[aã]o\s+(?:\p{L}+\s+){0,2}?(?:encontrei|encontramos|achei|achamos|localizei|apareceu|aparece|consta|existe)|(?:n[aã]o\s+(?:h[aá]|tem|tenho|vi|vejo)\s+)?nenhum\s+pedido|n[aã]o\s+(?:h[aá]|tem|tenho|vi|vejo)\s+pedido)(?!\p{L})/iu;
const OUTRO_DADO = /(?<!\p{L})(?:n[uú]mero|produtos?|valor|ite(?:m|ns)|lanches?)(?!\p{L})/iu;
export const SO_COM_O_NOME = 'Só com o nome eu não consigo localizar o pedido.';
export function trocarAProcuraPeloNome(texto: string, procurou: boolean): string {
  const t = String(texto ?? '');
  if (procurou || !PELO_NOME.test(t)) return t;
  const conta = (f: string) =>
    ((PELO_NOME.test(f) && (PROCUREI.test(f) || NAO_ACHEI.test(f))) || OLHEI_PELO_NOME.test(f)) && !OUTRO_DADO.test(f) && !/\?\s*$/.test(f);
  let jaDisse = false;
  return t
    .split('\n')
    .map((linha) => {
      if (OPC.test(linha) || REA.test(linha) || !linha.trim()) return linha;
      const frases = frasesDaLinha(linha);
      if (!frases.some(conta)) return linha;
      return frases
        .map((f) => {
          if (!conta(f)) return f;
          if (jaDisse) return '';
          jaDisse = true;
          return SO_COM_O_NOME;
        })
        .filter(Boolean)
        .join(' ');
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * A PREVISÃO QUE JÁ PASSOU (C17 das rodadas da .f107 e da .f108, 31/12/2026 — ERR-2145): às 16h32, "o pedido segue em produção, com
 * previsão até as 16h27". A instrução já dizia que a hora vencida não sai como hora que ainda vale, e saiu. Com a hora vencida há até
 * `PREVISAO_VENCIDA_ATE_MIN` minutos (`agora` = "HH:MM" da operação), a frase passa a dizer que ela passou: "e a previsão, que era até as
 * 16h27, já passou". A que já conta no passado ("a previsão era até…") ou diz que passou fica, e também a de outro dia (o agendado).
 * O par dela, "se passar das 16h27, é só me chamar", vira "se demorar mais, é só me chamar". E o "se até lá ainda não tiver chegado" que
 * sobra depois da hora vencida (C17 da rodada de 01/01/2027), quando a resposta não traz nenhuma hora pela frente: não há "lá".
 */
const PREVISAO_VENCIDA_ATE_MIN = 240;
const PREVISAO_COM_HORA =
  /(,?[ \t]*(?<!\p{L})com\s+(?:a\s+|uma\s+)?)?(?<!\p{L})(previs[aã]o)((?:\s+d[aeo]\s+(?!at[eé](?!\p{L}))\p{L}+(?:\s+pronto)?)?)\s*:?(?:\s+(?:ainda\s+)?(?:é|está|fica|segue|continua(?:\s+sendo)?))?(?:\s+(?:de|que(?:\s+\p{L}+){1,5}?))?\s+((?:até\s+|para\s+|pra\s+|por\s+volta\s+d[ae]s?\s+)?(?:as\s+|às\s+|a\s+)?(\d{1,2})[h:](\d{2}))(?!\d)/giu;
const SE_PASSAR_DA_HORA = /(?<!\p{L})(s)e\s+(?:(?:o\s+pedido|ele|ela)\s+)?passar\s+(?:muito\s+)?d[ae]s?\s+(\d{1,2})[h:](\d{2})(?!\d)/giu;
const SE_ATE_LA = /(?<!\p{L})(s)e\s+at[eé]\s+l[aá]\s+[^,.!?\n]{1,60}(?=,)/giu;
const HORA_ESCRITA = /(?<!\d)(\d{1,2})[h:](\d{2})(?!\d)/giu;
const JA_DIZ_QUE_PASSOU = /(?<!\p{L})(?:era|j[aá]\s+(?:\p{L}+\s+)?pass\p{L}+|passou|passaram|venceu)(?!\p{L})/iu;
/** "A previsão era até as 4h21", dito às 3h41: a hora ainda vale, e o "era" faz o cliente achar que o pedido atrasou. */
const ERA_COM_HORA_PELA_FRENTE =
  /(previs[aã]o(?:\s+d[aeo]\s+\p{L}+(?:\s+pronto)?)?(?:,?\s+que)?\s+)era(?=\s+(?:de\s+)?(?:(?:at[eé]|para|pra|por\s+volta\s+d[ae]s?)\s+)?(?:as\s+|às\s+|a\s+)?(\d{1,2})[h:](\d{2})(?!\d))/iu;
const A_HORA_MUDOU = /(?<!\p{L})(?:pass(?:ou|aram|ado)|venceu|agora|nov[ao]|mudou|antes|atras\p{L}*)(?!\p{L})/iu;
const DE_OUTRO_DIA = /(?<!\p{L})(?:amanh[aã]|ontem|segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado|domingo)(?!\p{L})|\d{1,2}\/\d{1,2}/iu;
export function dizerQueAPrevisaoPassou(texto: string, agora: string): string {
  const t = String(texto ?? '');
  const relogio = /^(\d{1,2}):(\d{2})/.exec(String(agora ?? ''));
  const falaDaHora = /previs[aã]o|(?<!\p{L})se\s+(?:\p{L}+\s+){0,2}passar(?!\p{L})/iu;
  if (!relogio || !falaDaHora.test(t)) return t;
  const agoraMin = Number(relogio[1]) * 60 + Number(relogio[2]);
  const venceu = (h: string, m: string) => {
    if (Number(h) > 23 || Number(m) > 59) return false;
    const passou = (agoraMin - (Number(h) * 60 + Number(m)) + 1440) % 1440;
    return passou >= 1 && passou <= PREVISAO_VENCIDA_ATE_MIN;
  };
  const aindaVale = (h: string, m: string) => {
    if (Number(h) > 23 || Number(m) > 59) return false;
    const falta = (Number(h) * 60 + Number(m) - agoraMin + 1440) % 1440;
    return falta >= 1 && falta <= PREVISAO_VENCIDA_ATE_MIN;
  };
  const horas = [...t.matchAll(HORA_ESCRITA)];
  const semHoraPelaFrente = horas.length > 0 && horas.every((h) => venceu(h[1], h[2])) && !DE_OUTRO_DIA.test(t);
  const daFrase = (frase: string) => {
    if (DE_OUTRO_DIA.test(frase)) return frase;
    if ([...frase.matchAll(HORA_ESCRITA)].length === 1 && !A_HORA_MUDOU.test(frase))
      frase = frase.replace(ERA_COM_HORA_PELA_FRENTE, (tudo, antes: string, h: string, m: string) => (aindaVale(h, m) ? `${antes}é` : tudo));
    const f = semHoraPelaFrente ? frase.replace(SE_ATE_LA, (_tudo, s: string) => `${s}e demorar mais`) : frase;
    const semOSe = f.replace(SE_PASSAR_DA_HORA, (tudo, s: string, h: string, m: string) => (venceu(h, m) ? `${s}e demorar mais` : tudo));
    if (JA_DIZ_QUE_PASSOU.test(f)) return semOSe;
    return semOSe.replace(PREVISAO_COM_HORA, (tudo, com: string | undefined, prev: string, dequem: string, hora: string, h: string, m: string, onde: number) => {
      if (!venceu(h, m)) return tudo;
      if (com === undefined) return `${prev}${dequem} era ${hora} e já passou`;
      const antes = semOSe.slice(0, onde).trim();
      return antes ? `, e a previsão${dequem}, que era ${hora}, já passou` : `A previsão${dequem}, que era ${hora}, já passou`;
    });
  };
  return t
    .split('\n')
    .map((linha) => {
      if (OPC.test(linha) || REA.test(linha) || !(falaDaHora.test(linha) || /(?<!\p{L})at[eé]\s+l[aá](?!\p{L})/iu.test(linha))) return linha;
      const frases = frasesDaLinha(linha);
      const novas = frases.map(daFrase);
      return novas.every((f, i) => f === frases[i]) ? linha : novas.join(' ');
    })
    .join('\n');
}

/**
 * A SAUDAÇÃO REPETIDA (C16 da 24ª rodada, 05/12/2026 — ERR-1453): "Oi, Beatriz!" na primeira resposta e de novo na seguinte, no
 * meio da conversa — a instrução "cumprimente só na primeira mensagem" não segurou e a juíza leu como recomeçar o atendimento. Com
 * uma resposta do atendente nesta conversa há menos de `SAUDACAO_VALE_DEPOIS_MIN` minutos (`ultima`), o "Oi"/"Olá"/"Opa" do
 * começo sai: com o nome e "!" ou "." depois, sai junto o nome ("Oi, Beatriz! A loja…" → "A loja…"); com o nome e "," depois, o
 * nome fica ("Oi, Beatriz, o seu pedido…" → "Beatriz, o seu pedido…"); sem o nome, a primeira letra que sobra vira maiúscula. Quem
 * volta depois de um tempo ainda é cumprimentado. Sobrando nada com letra, a resposta vai como veio.
 */
export const SAUDACAO_VALE_DEPOIS_MIN = 60;
const SAUDACAO_NO_COMECO =
  /^(?:[Oo]i+|[Oo]l[aá]|[Oo]pa|[Ee]\s+a[ií])(?![\p{L}\p{N}])(?:\s*,?\s*(\p{Lu}[\p{L}'-]*(?:\s+\p{Lu}[\p{L}'-]*)?))?\s*([!.,])?[ \t]*(?:\p{Extended_Pictographic}️?[ \t]*)*/u;
export function tirarASaudacaoRepetida(texto: string, ultima: { resposta: string; em?: Date | null } | null | undefined, agora: Date = new Date()): string {
  const t = String(texto ?? '');
  // Sem a hora da última resposta não dá para saber se é a mesma conversa de agora: fica.
  if (!ultima || !ultima.em || !String(ultima.resposta ?? '').trim()) return t;
  const passou = agora.getTime() - new Date(ultima.em).getTime();
  if (!(passou >= 0 && passou < SAUDACAO_VALE_DEPOIS_MIN * 60_000)) return t;
  const m = SAUDACAO_NO_COMECO.exec(t);
  if (!m) return t;
  const [tudo, nome, pontuacao] = m;
  // Sem pontuação nem emoji logo depois ("Oi Beatriz o pedido…", "Oi tudo bem?"), não é uma saudação solta: fica.
  if (!pontuacao && !/\p{Extended_Pictographic}/u.test(tudo)) return t;
  let resto = t.slice(tudo.length);
  if (nome && pontuacao === ',') resto = `${nome}, ${resto}`;
  else resto = resto.replace(/^\s+/, '').replace(/^\p{Ll}/u, (c) => c.toUpperCase());
  return /\p{L}/u.test(resto.split('\n').filter((l) => !OPC.test(l) && !REA.test(l)).join(' ')) ? resto : t;
}

/**
 * O CLIENTE QUE VAI VER E VOLTA (a 17ª rodada, B4 — ERR-1391): "vou confirmar o bairro e te falo", "vou ver o bairro certinho e já
 * volto aqui". O atendente respondia com as OPÇÕES de antes ("Entrega | Retirar na loja") e o cliente, educado, respondia de novo
 * que voltava — a conversa ia até o teto. Com o cliente saindo (e sem outra pergunta na mensagem — o "tá?" do fim não conta), as
 * opções da resposta saem: no WhatsApp elas viram botões que pedem uma escolha que ele acabou de adiar.
 */
const VAI_VOLTAR =
  /(?<!\p{L})(?:j[aá]\s+volto|volto\s+(?:aqui|j[aá]|logo|depois|mais\s+tarde|em\s+seguida)|(?:vou|deixa\s+eu|preciso)\s+(?:ver|confirmar|conferir|checar|olhar|perguntar|falar\s+com|decidir|pensar)(?!\p{L})[^.!?\n]{0,60}(?<!\p{L})(?:e\s+(?:j[aá]\s+)?(?:te\s+|lhe\s+)?(?:falo|aviso|volto|retorno|chamo|digo|mando)|depois\s+(?:te\s+)?(?:falo|aviso|chamo)))(?!\p{L})/iu;
const PERGUNTA_DE_ENFEITE = /(?<!\p{L})(?:t[aá]|ok|okay|beleza|blz|pode\s+ser|combinado|certo)\s*\?/giu;
export function clienteVaiVoltarDepois(pergunta: string): boolean {
  const p = String(pergunta ?? '');
  if (!VAI_VOLTAR.test(p)) return false;
  return !p.replace(PERGUNTA_DE_ENFEITE, ' ').includes('?');
}
export function tirarOpcoesQuandoVaiVoltar(texto: string, pergunta: string): string {
  const t = String(texto ?? '');
  if (!clienteVaiVoltarDepois(pergunta)) return t;
  const linhas = t.split('\n');
  const ficam = linhas.filter((l) => !OPC.test(l));
  if (ficam.length === linhas.length) return t;
  const limpo = ficam.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return limpo || t;
}

/**
 * O "PODE REGISTRAR" NA CONFERÊNCIA DA MUDANÇA (a 3ª rodada da avaliação, 02/12/2026 — C7): o Regem mandou a conferência da
 * troca do endereço com "Pode alterar", o cliente respondeu "Pode registrar" e o atendente disse "não encontrei um pedido novo
 * em montagem" e perguntou de novo. Com a mudança esperando o sim (`pedidoFeito.mudancaEmConferencia`, sem pergunta do troco
 * ou do endereço pendente) e nenhum pedido sendo montado, um sim claro — os mesmos da confirmação do resumo
 * (`ehConfirmacaoDoResumo`: "pode registrar", "sim", "1", "ok"…) ou "pode alterar" — vai à IA com a dica de que é o "Pode
 * alterar". Fora disso, nada (o "sim" pode ser a outra pergunta).
 */
export function dicaDaConfirmacaoDaMudanca(texto: unknown, contexto: any): string {
  const conferencia = contexto?.pedidoFeito?.mudancaEmConferencia;
  if (!conferencia || conferencia.esperandoOTroco || conferencia.esperandoOEndereco || contexto?.emCurso) return '';
  const t = String(texto ?? '');
  // O botão da devolução no Pix (mig 557): "Devolver R$ 32,00" (o valor no botão — 09/12/2026) ou "Tirar e devolver".
  if (BOTAO_DE_DEVOLVER.test(t))
    return '[o cliente confirmou a mudança que está em conferência (pedidoFeito.mudancaEmConferencia): é o botão de devolver no Pix — mexer_no_pedido com acao = confirmar_mudanca]';
  const podeAlterar = /^\s*(?:1\s*[).:-]?\s*)?(?:sim,?\s*)?pode\s+alterar\b[\s!.]*$/i.test(t);
  if (!podeAlterar && !ehConfirmacaoDoResumo(t)) return '';
  return '[o cliente confirmou a mudança que está em conferência (pedidoFeito.mudancaEmConferencia): é o "Pode alterar" — mexer_no_pedido com acao = confirmar_mudanca]';
}
// O título do botão e o que o cliente digita com ele (ERR-1299: a fala inteira, com o "sim"/"pode" antes e a cortesia depois).
const BOTAO_DE_DEVOLVER =
  /^\s*(?:1\s*[).:-]?\s*)?(?:(?:sim|ok|pode|beleza|isso)[\s,!.]+)*(?:tirar\s+e\s+)?devolv(?:er|e|a)(?:\s+r\$\s*\d{1,3}(?:\.\d{3})*,\d{2})?(?:[\s,!.]+(?:sim|por\s+favor|pf|pfv|obrigad[oa]))*[\s!.]*$/i;

// ───────────────── a resposta depois da mensagem do passo (Q3, o jeito — 02/12/2026) ─────────────────

/**
 * O texto que o Regem JÁ MANDOU ao cliente nesta ferramenta (`jaMandou` — o resumo para conferir, que vem dentro de `pedido`,
 * o pedido registrado, a conferência e o feito da mudança, o Pix, o CPF), ou null.
 */
export function textoQueOSistemaMandou(dados: any): string | null {
  const t = typeof dados?.jaMandou === 'string' ? dados.jaMandou : typeof dados?.pedido?.jaMandou === 'string' ? dados.pedido.jaMandou : '';
  return t.trim() ? t : null;
}

/** Os botões que foram NA mensagem do passo (o `proximo` que acompanha o `jaMandou`); nenhum = a mensagem não tinha menu. */
export function opcoesDoPasso(dados: any): string[] {
  const de = typeof dados?.jaMandou === 'string' ? dados : typeof dados?.pedido?.jaMandou === 'string' ? dados.pedido : null;
  const ops = de?.proximo?.opcoes;
  if (!Array.isArray(ops)) return [];
  return ops
    .map((o: unknown) => String(o ?? '').replace(/[|\n]+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 10);
}

/**
 * O CLIENTE SÓ CONFIRMOU (ERR-2158): a última mensagem que ele viu foi o resumo, ele confirmou esta versão e não disse mais nada. Nesta
 * resposta, nenhuma ferramenta muda o pedido antes do `registrar_pedido` — quem confirma um resumo não está pedindo mudança, e o que a IA
 * mudar aqui o cliente não pediu. Quem decide é o fluxo, não a instrução (V131). Com outra pergunta depois do resumo ("não passou aqui;
 * troco para cartão?"), o "sim" é dela, e nada trava.
 */
export const MUDAM_O_PEDIDO_EM_MONTAGEM = new Set(['mexer_no_pedido', 'definir_entrega', 'definir_nome', 'definir_pagamento', 'cancelar_pedido']);
export const RECUSA_DE_QUEM_SO_CONFIRMOU = {
  ok: false,
  motivo: 'cliente_so_confirmou',
  mensagem:
    'Nada mudou: a mensagem do cliente só confirmou o resumo que ele acabou de ver, e não pede mudança nenhuma. Chame registrar_pedido agora.',
};
export function soConfirmouOResumo(dito: unknown, contexto: any, ultima: VezDaConversa | undefined): boolean {
  if (contexto?.pedido?.proximo?.confirmado !== true || !MENU_DO_PASSO.test(String(ultima?.resposta ?? ''))) return false;
  return ehConfirmacaoDoResumo(dito) || confirmaDepoisDeEntender(dito);
}

/** As palavras que contam para dizer se uma frase repete a mensagem (sem acento, minúsculas, de 3 letras ou mais). */
const PALAVRAS_QUE_NAO_CONTAM = new Set(
  'que com sem para pra por pro dos das nos nas num numa uma uns umas ele ela eles elas seu sua seus suas meu minha voce esta este isso isto aqui ali tambem mais muito bem sim nao vai vou foi ser sao tem ter ja entao agora qualquer coisa quando'.split(' '),
);
function palavrasDaFrase(s: string): string[] {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((p) => p.length >= 3 && !PALAVRAS_QUE_NAO_CONTAM.has(p));
}

/** A frase que fala do PRÓPRIO passo — o resumo, a conferência, o registro, o que mudou, os valores (o passo já traz). */
const FALA_DO_PASSO: RegExp[] = [
  /\bconfer[ea]\b|\bconfer[eê]ncia\b|\bresumo\b/i,
  /\b(?:mandei|enviei|foi enviad[oa]|j[aá] mandou)\b/i,
  /\b(?:registrad|alterad)[oa]s?\b|\bem produ[cç][aã]o\b/i,
  // + "anotei" (A11 da 10ª rodada: "Pronto, Marina, anotei sem troco." logo depois do resumo que já diz "Sem troco").
  /\b(?:sa[ií]u|sa[ií]ram|entrou|entraram|tirei|coloquei|troquei|anotei|trocad[oa]s?|tirad[oa]s?|colocad[oa]s?)\b/i,
  /R\$\s*\d/,
  // + "a mudança foi feita" (C10 da 16ª rodada: "Pronto, a mudança foi feita." logo depois do "✅ Pronto! O pagamento do pedido nº 23
  //   agora é…" que o Regem já mandou).
  /\b(?:mudan[cç]as?|altera[cç](?:[aã]o|[oõ]es)|trocas?)\b[^.!?]{0,20}\b(?:feit|aplicad|confirmad)[oa]s?\b/i,
];
/** A frase que só confirma ("Pronto, Roberto!", "Anotado 👍", "Obrigado!"), sem mais nada. */
const SO_CONFIRMA =
  /^(?:pronto|anotad[oa]|cert[oa]|certinho|combinado|perfeito|beleza|ok|okay|feito|show|[oó]timo|maravilha|obrigad[oa]|valeu|tudo certo|prontinho)\b[\s,.!]*(?:[\p{L}]+)?[\s,.!]*$/iu;
const SINAIS = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}\u{20E3}*_~]/gu;
/**
 * A palavra que só confirma no COMEÇO de uma frase com mais coisa ("Anotado, sem troco." — a 9ª rodada, 03/12/2026, B9 e B4: a
 * frase vinha logo depois do resumo, que já diz "Sem troco", e ficava porque o "anotado" contava como palavra nova — ERR-1253).
 * Sai antes da conta das palavras: o que sobra é o que a frase diz.
 */
const ABRE_CONFIRMANDO = /^(?:pronto|anotad[oa]|cert[oa]|certinho|combinado|perfeito|beleza|ok|okay|feito|show|[oó]timo|maravilha|tudo certo|prontinho)\b[\s,.!:;—–-]*/iu;
/**
 * …e o NOME de quem fala logo depois dela ("Anotado, Carlos: pagamento no cartão…", "Pronto, Marina, anotei sem troco." — a 10ª
 * rodada, 03/12/2026, F3 e A11: o nome contava como palavra nova e a frase ficava abaixo dos 60%). Só depois da confirmação (sem
 * ela, "Pagamento: …" é a frase). Sem a flag `i`: com ela, o `\p{Lu}` casaria a minúscula também.
 */
const NOME_DEPOIS_DA_CONFIRMACAO = /^\p{Lu}\p{Ll}+\s*[,:!—–-]\s*/u;

/**
 * O CÓDIGO DE ENTREGA É O CLIENTE QUEM DIZ (C1 da rodada de 01/01/2027): "a loja já tem o código de entrega 6983 para informar ao
 * entregador" — ao contrário. Quem lê isso não guarda o código, e na porta a entrega trava. A frase em que a loja informa o código ao
 * entregador, ou em que o entregador o informa ao cliente, vira a verdade, com o número que ela trazia; o que vinha antes dela na mesma
 * frase fica. A que já diz "para você informar", a que nega e a pergunta ficam como vieram.
 */
const UM_CODIGO = String.raw`(?:\s+(?:o|esse|este|seu|teu|um))*\s+c[oó]digo(?!\p{L})`;
const A_LOJA_DIZ_O_CODIGO = new RegExp(
  String.raw`(?<!\p{L})(?:(?:a|nossa)\s+(?:loja|equipe|cozinha)|n[oó]s|eu)(?!\p{L})(?:\s+\p{L}+){0,3}?\s+(?:tem|temos|tenho|inform\p{L}*|pass\p{L}*|repass\p{L}*|diz|dizer)${UM_CODIGO}[^.!?\n]{0,60}?(?<!\p{L})(?:ao|para\s+o|pro|com\s+o)\s+entregador(?!\p{L})`,
  'iu',
);
const O_ENTREGADOR_DIZ_O_CODIGO = new RegExp(
  String.raw`(?<!\p{L})o\s+entregador(?!\p{L})(?:\s+j[aá])?\s+(?:tem|est[aá]\s+com|(?:te|lhe)\s+(?:informa|diz|passa|d[aá])|vai\s+(?:te\s+|lhe\s+)?(?:informar|dizer|passar|dar))${UM_CODIGO}`,
  'iu',
);
const PARA_O_CLIENTE_DIZER = /(?<!\p{L})(?:voc[eê]|o\s+senhor|a\s+senhora)(?!\p{L})/iu;
export function dizerQuemFalaOCodigo(texto: string): string {
  const t = String(texto ?? '');
  if (!/c[oó]digo/iu.test(t)) return t;
  let jaDisse = false;
  return t
    .split('\n')
    .map((linha) => {
      if (OPC.test(linha) || REA.test(linha) || !/c[oó]digo/iu.test(linha)) return linha;
      const frases = frasesDaLinha(linha);
      const novas = frases.map((f) => {
        const m = A_LOJA_DIZ_O_CODIGO.exec(f) ?? O_ENTREGADOR_DIZ_O_CODIGO.exec(f);
        if (!m || PARA_O_CLIENTE_DIZER.test(m[0]) || NEGA.test(m[0]) || /\?\s*$/.test(f)) return f;
        const numero = /c[oó]digo[^\d.!?\n]{0,16}(\d{4})(?!\d)/iu.exec(f)?.[1];
        const certo = jaDisse ? '' : `Quando o entregador chegar, diga a ele o ${numero ? `código de entrega ${numero}` : 'seu código de entrega'}.`;
        jaDisse = true;
        const antes = f.slice(0, m.index).replace(/[\s,;:]*(?:(?<!\p{L})(?:e|mas|pois|porque)\s*)?$/iu, '');
        return [/\p{L}/u.test(antes) && !/^\s*(?:quando|assim\s+que|na\s+hora)(?!\p{L})/iu.test(antes) ? `${antes}.` : '', certo].filter(Boolean).join(' ');
      });
      return novas.every((f, i) => f === frases[i]) ? linha : novas.filter(Boolean).join(' ');
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * As frases de uma linha: depois de ".", "!", "?" e "…" e também depois de um emoji seguido de maiúscula ("registrado 🎉 Ele já
 * está…" — o modelo separa frases com emoji). O emoji solto ("Bom lanche! 🍔") fica com a frase de antes.
 */
export function frasesDaLinha(linha: string): string[] {
  const partes = linha.split(/(?<=[.!?…])\s+|(?<=\p{Extended_Pictographic}\u{FE0F}?)\s+(?=\p{Lu})/u).filter((f) => f.trim());
  const frases: string[] = [];
  for (const p of partes) {
    if (frases.length && !/[\p{L}\p{N}]/u.test(p)) frases[frases.length - 1] += ` ${p}`;
    else frases.push(p);
  }
  return frases;
}

/**
 * O QUE A RESPOSTA SÓ REPETE DO PASSO (Q3 do `docs/plano-atendente-qualidade.md`, o jeito — a 3ª rodada da avaliação,
 * 02/12/2026): a juíza descontou em quase todas as conversas "repetiu o que o sistema já tinha mandado" — "Confere aí o resumo
 * que mandei 👆" logo depois do resumo com "Está tudo certo? 👇", "Pronto! Pedido nº 21 registrado 🎉 Já está aceito e em
 * produção" logo depois do "✅ Pedido nº 21 registrado! … aceito e já está em produção" — e, no C15, "a batata entrou no lugar"
 * de uma mudança que só tirou a Coca. Com a mensagem do passo já enviada (`mandados`), cada frase da resposta sai quando: fala
 * do próprio passo (`FALA_DO_PASSO`), só confirma (`SO_CONFIRMA`), não tem palavra nenhuma (só emoji), ou 60% ou mais das
 * palavras dela já estão na mensagem do passo ("Anotado, casa com portão verde" depois da conferência que mostra "(casa com
 * portão verde)"). A linha OPCOES também sai (as opções do passo já foram); a REACAO fica. O que sobra é o que a resposta tinha
 * de novo — a resposta a outra pergunta, uma despedida —, ou nada.
 */
export function tirarOEcoDoPasso(texto: string, mandados: string[]): string {
  if (!mandados.length) return texto;
  const doPasso = new Set(palavrasDaFrase(mandados.join('\n')));
  const ehEco = (frase: string): boolean => {
    const limpa = frase.replace(SINAIS, '').replace(/\s+/g, ' ').trim();
    if (!limpa) return true;
    if (FALA_DO_PASSO.some((re) => re.test(limpa)) || SO_CONFIRMA.test(limpa)) return true;
    const aberta = limpa.replace(ABRE_CONFIRMANDO, '');
    const ps = palavrasDaFrase(aberta !== limpa ? aberta.replace(NOME_DEPOIS_DA_CONFIRMACAO, '') : aberta);
    if (!ps.length) return true;
    return ps.filter((p) => doPasso.has(p)).length / ps.length >= 0.6;
  };
  const linhas: string[] = [];
  for (const linha of String(texto ?? '').split('\n')) {
    if (OPC.test(linha)) continue;
    if (REA.test(linha)) {
      linhas.push(linha);
      continue;
    }
    linhas.push(
      frasesDaLinha(linha)
        .filter((f) => !ehEco(f))
        .join(' ')
        .trim(),
    );
  }
  return linhas
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ───────────────── o link na resposta (a 9ª rodada da avaliação, 03/12/2026 — A9 e A10) ─────────────────

const ENDERECO_NA_RESPOSTA = /https?:\/\/\S+/gi;
const TEM_ENDERECO = /https?:\/\/\S/i;
/**
 * A linha que ANUNCIA um link novo ("por este link 👇", "aqui está o cardápio", "segue o link", "o link 👇"). As bordas das palavras
 * por letra (`\p{L}`), não por `\b`: o `\b` do JavaScript não conta o "á" como letra — "está" nunca casava.
 */
// + "deixei o cardápio aqui embaixo" e "o cardápio está no botão aqui embaixo" (a loja real, 04/12/2026 — o dono testou no Mister
//   Burger: o atendente buscou o link duas vezes, escreveu assim e o link nunca saiu; o botão "Ver cardápio" da API oficial só sai
//   com o endereço no texto). O "embaixo/abaixo" só conta com "link" ou "cardápio" ANTES, na mesma frase (sem "?" no meio):
//   "escolha no botão abaixo" e "Quer ver o cardápio? Escolha abaixo" são o menu de opções, não o link.
// + "é só usar/abrir/acessar o link", "é só clicar/entrar no link" (A9 da 24ª rodada, 05/12/2026 — ERR-1454): o cliente disse "vou
//   pelo link então", ouviu "Quando quiser pedir, é só usar o link" e o link nunca saiu na conversa.
const ANUNCIA_LINK =
  /(?<!\p{L})(?:por|neste|nesse|pelo|este|esse|no)\s+link(?!\p{L})|(?<!\p{L})s[oó]\s+(?:(?:usar|abrir|acessar)\s+o|(?:clicar|entrar)\s+no)\s+link(?!\p{L})|(?<!\p{L})(?:aqui\s+est[aá]|segue|t[aá]\s+aqui|mand(?:o|ei)|envi(?:o|ei)|deix(?:o|ei))(?!\p{L})[^\n]{0,40}(?<!\p{L})(?:link|card[aá]pio)(?!\p{L})|(?<!\p{L})link(?!\p{L})[^\n]{0,60}👇|(?<!\p{L})(?:link|card[aá]pio)(?!\p{L})[^\n?]{0,60}(?<!\p{L})(?:embaixo|abaixo)(?!\p{L})/iu;
/**
 * A linha que anuncia o link de ACOMPANHAR o pedido (F6 da 15ª rodada) — a que cita o cardápio é a do cardápio, mesmo dizendo que
 * "lá você acompanha o pedido".
 */
// .f75 (C2 da 18ª rodada, 04/12/2026): "Pelo link você acompanha o andamento até o entregador chegar." não casava (só "acompanha o
// pedido") e o link do CARDÁPIO foi buscado e pendurado na frase de acompanhar — agora o andamento, a entrega, o entregador, a situação,
// o trajeto e a chegada também são de acompanhar.
// .f78 (C2 e C16 da 21ª rodada, 04/12/2026 — ERR-1404): "Quer acompanhar pelo link?" e "Acompanhar pelo link é a forma de ver a
// situação" não casavam (o verbo sem o "o pedido" depois) e levaram o link do CARDÁPIO, rotulado "Ver cardápio", com o de acompanhar
// já devolvido pelo pedidos_do_cliente — o atendente teve de "corrigir o link" na vez seguinte. Acompanhar pelo/por este/neste link
// (ou página), acompanhar em tempo real e "link para acompanhar" também são de acompanhar. "Acompanhamentos" (o que vem junto do
// produto) não é o andamento do pedido.
// ERR-1984 (C18 da rodada de 25/12/2026): "pelo link você vê a situação do pedido" não casava (o verbo era "ver") e levou o do CARDÁPIO —
// a terceira frase que a lista não conhecia. Ver, conferir ou consultar a situação, o andamento e o status também são de acompanhar; e a
// lista deixou de decidir sozinha (`assuntoDoLink`): com o pedido consultado nesta resposta, a linha que não diz de que link fala é dele.
// ERR-2104 (a noite de 29/12/2026): "Se quiser acompanhar, me avise que eu te mando o link" — acompanhar sem dizer o quê, no fim da frase
// ou antes da vírgula, é o pedido; com o produto depois ("para acompanhar o lanche"), não.
const FALA_DE_ACOMPANHAR =
  /acompanhamento(?!s)|(?<!\p{L})(?:quer|queira|quiser|pode|d[aá]\s+(?:para|pra))\s+acompanhar(?=\s*(?:[,.!?:;]|$)|\s+(?:por|pelo|pela|aqui)(?!\p{L}))|acompanh\p{L}*\s+(?:o\s+|a\s+|seu\s+|sua\s+|o\s+seu\s+|a\s+sua\s+)?(?:pedido|andamento|entrega|entregador|status|situa[cç][aã]o|trajeto|caminho|chegada)|acompanh\p{L}*\s+(?:tudo\s+)?(?:(?:por|pelo|pela|neste|nesse|no|na)\s+(?:este\s+|esse\s+)?(?:link|p[aá]gina)|em\s+tempo\s+real|ao\s+vivo)|link\s+(?:para|pra)\s+(?:voc[eê]\s+)?acompanh|rastrei|posi[cç][aã]o\s+do\s+(?:pedido|entregador)|onde\s+(?:o\s+pedido|ele|o\s+entregador)\s+est|(?<!\p{L})(?:v[eê](?:r|ja)?|olh\p{L}+|confer\p{L}+|consult\p{L}+|mostra\p{L}*|aparece\p{L}*|sab\p{L}+)\s+(?:a|o)\s+(?:situa[cç][aã]o|andamento|status)(?!\p{L})|(?<!\p{L})(?:situa[cç][aã]o|andamento|status)\s+(?:do|da|dele|dela)(?!\p{L})/iu;
const CITA_O_CARDAPIO = /card[aá]pio/iu;
/** A linha que fala de montar ou fazer o pedido, das fotos ou dos produtos: o link é o do cardápio, mesmo sem a palavra. */
const FALA_DE_PEDIR =
  /(?<!\p{L})(?:mont\p{L}+|escolh\p{L}+|ped(?:ir|e|indo)|pe[cç]a|compr\p{L}+|fotos?|produtos?|acompanhamentos|(?:fazer?|fa[cç]a|finaliz\p{L}+|fech\p{L}+)\s+(?:o\s+|um\s+|seu\s+|outro\s+|novo\s+)*pedido)(?!\p{L})/iu;
/** De que link a linha fala: o de acompanhar o pedido, o do cardápio, ou nenhum dos dois ("é só abrir o link 👇"). */
function assuntoDoLink(linha: string): 'acompanhar' | 'cardapio' | null {
  if (CITA_O_CARDAPIO.test(linha)) return 'cardapio';
  if (FALA_DE_ACOMPANHAR.test(linha)) return 'acompanhar';
  return FALA_DE_PEDIR.test(linha) ? 'cardapio' : null;
}
/**
 * O nome do site como se fala, sem ponto, espaço nem acento: "pedido.anota.ai" → "anotaai", "www.ifood.com.br" → "ifood". O fim curto
 * (.ai, .me) faz parte do nome; o comum (.com, .com.br, .app) não. Nome de menos de 4 letras não serve para reconhecer.
 */
function nomeDoSite(endereco: string): string | null {
  let partes: string[];
  try {
    partes = new URL(endereco).hostname.toLowerCase().split('.');
  } catch {
    return null;
  }
  const comum = /^(?:br|com|net|org|app|delivery|site|online|store|menu|link)$/;
  while (partes.length > 1 && comum.test(partes[partes.length - 1])) partes.pop();
  const fim = partes[partes.length - 1] ?? '';
  const nome = fim.length <= 3 && partes.length > 1 ? partes.slice(-2).join('') : fim;
  return nome.length >= 4 ? nome : null;
}
/** O link ensinado pela loja cujo site a linha cita ("o cardápio do Anota Aí" → o do anota.ai), ou null. */
export function linkDoSiteCitado(linha: string, ensinados: readonly string[]): string | null {
  if (!ensinados.length) return null;
  const falado = String(linha ?? '').normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
  return ensinados.find((l) => falado.includes(nomeDoSite(l) ?? '\n')) ?? null;
}
/** …e a que fala do link que JÁ foi ("o link que te mandei acima", "👆"): não é um link novo. */
const LINK_DE_ANTES = /\bque\s+(?:te\s+)?(?:mandei|enviei|passei)\b|\bacima\b|\bantes\b|👆/iu;

/**
 * O LINK ANUNCIADO (A9, ERR-1252): o atendente chamou link_personalizado, recebeu o link e escreveu "Pode montar por este link 👇"
 * e, na vez seguinte, "Aqui está o cardápio já com os seus dados 👇" — sem o endereço. O cliente não recebeu nada (na API oficial
 * também: sem link no texto, sem o botão "Ver cardápio") e gastou a conversa pedindo o link. Com o link buscado NESTA resposta
 * (`url`), uma linha que anuncia um link novo e nenhum endereço no texto, o link entra logo depois do anúncio — depois do 👇,
 * quando há um, senão na linha de baixo. Sem anúncio (o cliente preferiu pedir por aqui), nada muda.
 *
 * O LINK DE ACOMPANHAMENTO (F6 da 15ª rodada, 04/12/2026): "Pelo link de acompanhamento você vê a posição do pedido: 👇" saiu sem
 * o endereço — o `pedidos_do_cliente` tinha devolvido o `acompanhar.linkAcompanhar` do pedido, mas só o link do cardápio entrava
 * aqui. A linha que fala de acompanhar o pedido (acompanhamento, rastreio, a posição do pedido) sem citar o cardápio leva o link de
 * acompanhamento (`acompanhar`); a de montar o pedido, o do cardápio (`url`). Sem o link certo para a linha, nada muda.
 *
 * A LINHA QUE NÃO DIZ DE QUE LINK FALA (C18, ERR-1984): com o pedido consultado nesta resposta, é o de acompanhar — a não ser que a IA
 * tenha pedido o do cardápio (`cardapioPedido`: a link_personalizado; o que veio junto do horário, no consultar_loja, não conta).
 *
 * O LINK DE OUTRO LUGAR (29/12/2026, ERR-2086): a linha que cita o site de um link que a LOJA ensinou ("pelo link do Anota Aí 👇") é
 * dele — com o do nosso cardápio no lugar, o cliente iria usar os pontos de lá aqui.
 */
export function porOLinkAnunciado(
  texto: string,
  url: string | null | undefined,
  acompanhar?: string | null,
  cardapioPedido = true,
  ensinados: readonly string[] = [],
): string {
  const t = String(texto ?? '');
  const valido = (u: string | null | undefined) => {
    const s = String(u ?? '').trim();
    return /^https:\/\/\S+$/i.test(s) ? s : null;
  };
  const doCardapio = valido(url);
  const doAcompanhar = valido(acompanhar);
  if ((!doCardapio && !doAcompanhar && !ensinados.length) || TEM_ENDERECO.test(t)) return t;
  const linhas = t.split('\n');
  const i = linhas.findIndex((l) => !OPC.test(l) && !REA.test(l) && ANUNCIA_LINK.test(l) && !LINK_DE_ANTES.test(l));
  if (i < 0) return t;
  const assunto = assuntoDoLink(linhas[i]) ?? (doAcompanhar && !(doCardapio && cardapioPedido) ? 'acompanhar' : 'cardapio');
  const link = valido(linkDoSiteCitado(linhas[i], ensinados)) ?? (assunto === 'acompanhar' ? doAcompanhar : doCardapio);
  if (!link) return t;
  const seta = linhas[i].indexOf('👇');
  if (seta >= 0) {
    const resto = linhas[i].slice(seta + '👇'.length).trim();
    linhas.splice(i, 1, linhas[i].slice(0, seta + '👇'.length), link, ...(resto ? [resto] : []));
  } else linhas.splice(i + 1, 0, link);
  return linhas.join('\n');
}

/**
 * O cliente pede para ACOMPANHAR o pedido ("Quero acompanhar meu pedido!" — a frase pronta do botão do Anota AI —, "como acompanho a
 * entrega?", "tem link pra acompanhar?"). "O que acompanha o trio?" e "uma batata pra acompanhar" falam do lanche.
 */
const QUER_ACOMPANHAR =
  /(?<!\p{L})(?:acompanh(?:ar|o)|rastre(?:ar|io|amento))(?!\p{L})[^\n?]{0,25}(?<!\p{L})(?:pedidos?|pedi|entrega|entregador|motoboy|andamento|status|situa[cç][aã]o)(?!\p{L})|(?:^|(?<!\p{L})(?:quero|queria|como|consigo|posso|gostaria\s+de|link\s+(?:pra|para|de)))\s*(?:acompanhar|rastrear)\s*[?!.]*\s*$/iu;
export function querAcompanhar(pergunta: string): boolean {
  return String(pergunta ?? '')
    .split('\n')
    .some((l) => QUER_ACOMPANHAR.test(l));
}
/** A linha que fala de acompanhar e termina apontando para o que vem embaixo ("Pode acompanhar por aqui:", "…a situação por aqui: 👇"). */
const APONTA_O_ACOMPANHAR = /(?<!\p{L})acompanh(?!amentos)\p{L}*[^\n]*(?::|👇)\s*$/iu;
/** A opção que só abre a página do pedido ("Acompanhar pedido", "Ver o acompanhamento", "Ver o pedido no link"). */
const OPCAO_DE_ACOMPANHAR = /^(?:(?:ver|abrir|acessar|olhar)\s+(?:o\s+|no\s+)?(?:acompanhamento|rastreio|link\s+(?:de|do)\s+acompanhamento|pedido\s+no\s+link)|acompanhar\s+(?:o\s+|meu\s+)?pedido)/iu;

/**
 * O LINK DE ACOMPANHAR QUE FALTA (a noite de 29/12/2026, ERR-2104): "Quero acompanhar meu pedido!" ouviu "Pode acompanhar por aqui:" e
 * dois botões — sem link nenhum, porque a frase não diz "link" nem "cardápio" (a quarta frase que a lista de anúncios não conhecia).
 * Aqui não é mais a frase que decide: com o link do pedido na mão (o pedidos_do_cliente devolveu nesta resposta) e nenhum endereço no
 * texto, ele vai quando o CLIENTE pediu para acompanhar, quando a resposta oferece a opção que só abre a página, ou quando uma linha
 * sobre acompanhar aponta para baixo e não tem nada embaixo. Quem não pediu não recebe o link por conta própria.
 */
export function porOLinkDeAcompanhar(texto: string, acompanhar: string | null | undefined, pergunta: string): string {
  const t = String(texto ?? '');
  const link = String(acompanhar ?? '').trim();
  if (!/^https:\/\/\S+$/i.test(link) || TEM_ENDERECO.test(t)) return t;
  const linhas = t.split('\n');
  const deTexto = (l: string) => !!l.trim() && !OPC.test(l) && !REA.test(l);
  const ultima = linhas.map((l, i) => (deTexto(l) ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
  if (ultima < 0) return t;
  // "Para acompanhar o lanche, temos:" com a lista logo embaixo não aponta para link nenhum.
  const solta = linhas.findIndex((l, i) => deTexto(l) && APONTA_O_ACOMPANHAR.test(l) && !CITA_O_CARDAPIO.test(l) && !LINK_DE_ANTES.test(l) && !deTexto(linhas[i + 1] ?? ''));
  if (solta >= 0) linhas.splice(solta + 1, 0, link);
  else if (querAcompanhar(pergunta) || opcoesDaLinhaOpcoes(t).some((o) => OPCAO_DE_ACOMPANHAR.test(o))) linhas.splice(ultima + 1, 0, '', 'Acompanhe por este link:', link);
  else return t;
  return linhas.join('\n');
}

/**
 * A resposta anuncia o link do CARDÁPIO ("Você pode ver as fotos e montar o pedido por este link:") sem endereço nenhum — a mesma
 * linha que o `porOLinkAnunciado` completaria (a de acompanhar o pedido não conta). A10 da 16ª rodada (04/12/2026): o modelo anunciou
 * o link sem chamar link_personalizado e o cliente recebeu a frase pendurada; quem chama busca o link para ele ir junto. Com o link de
 * acompanhar já devolvido nesta resposta (`acompanhar`), a linha que não diz de que link fala é a dele (ERR-1984).
 */
export function anunciaLinkDoCardapioSemEndereco(texto: string, acompanhar?: string | null, ensinados: readonly string[] = []): boolean {
  const t = String(texto ?? '');
  if (TEM_ENDERECO.test(t)) return false;
  const linha = t.split('\n').find((l) => !OPC.test(l) && !REA.test(l) && ANUNCIA_LINK.test(l) && !LINK_DE_ANTES.test(l));
  if (linha == null || linkDoSiteCitado(linha, ensinados)) return false;
  const assunto = assuntoDoLink(linha);
  return assunto === 'cardapio' || (assunto == null && !acompanhar);
}

/**
 * A resposta ANUNCIA o cardápio em imagens ("Te mando o cardápio em fotos aqui embaixo 👇", "Seguem as imagens do cardápio") sem a
 * linha `CARDAPIO: imagem` (PC-4, 11/12/2026 — a lição da ERR-1252: o que a IA anuncia que está mandando, o sistema garante no
 * envio). Não conta a pergunta ("quer que eu mande as fotos do cardápio?"), a negação ("não consigo mandar…") nem as fotos dos
 * produtos no link ("ver as fotos e montar o pedido por este link").
 */
const ANUNCIA_O_CARDAPIO_EM_IMAGEM =
  /(?<!\p{L})(?:segue|seguem|aqui\s+est[aã]o?|t[aá]\s+aqui|mand(?:o|ei|ando)|envi(?:o|ei|ando)|vai|v[aã]o)(?!\p{L})[^\n]{0,40}(?:card[aá]pio\s+(?:em|por)\s+(?:fotos?|imagens|imagem)|(?:fotos?|imagens|imagem)\s+do\s+card[aá]pio)(?!\p{L})/iu;
const NEGA_O_ANUNCIO = /(?<!\p{L})(?:n[aã]o|nunca|sem)(?!\p{L})/iu;

export function anunciaOCardapioEmImagem(texto: string): boolean {
  return String(texto ?? '')
    .split('\n')
    .some((l) => !OPC.test(l) && !REA.test(l) && !l.includes('?') && !NEGA_O_ANUNCIO.test(l) && ANUNCIA_O_CARDAPIO_EM_IMAGEM.test(l));
}

/** A página que um link abre: o site e o caminho, e o produto quando é o link de um produto (o `?u=` do link do cliente não conta). */
function paginaDoLink(endereco: string): string | null {
  try {
    const u = new URL(String(endereco ?? '').replace(/[).,!?;:*_]+$/, ''));
    const produto = u.searchParams.get('produto');
    return `${u.hostname.toLowerCase().replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${produto ? `?produto=${produto}` : ''}`;
  } catch {
    return null;
  }
}

/** A página de acompanhar o pedido (`/r/…`), no formato do `paginaDoLink`. */
const PAGINA_DE_ACOMPANHAR = /^[^/]+\/r\/[^/?]+$/i;

/** As páginas dos links que aparecem num texto (ou num JSON): o que o Regem devolveu à IA nesta conversa. */
export function paginasDosLinks(...textos: unknown[]): Set<string> {
  const paginas = new Set<string>();
  for (const t of textos)
    for (const m of (typeof t === 'string' ? t : (JSON.stringify(t ?? '') ?? '')).matchAll(/https?:\/\/[^\s"'<>\\]+/gi)) {
      const p = paginaDoLink(m[0]);
      if (p) paginas.add(p);
    }
  return paginas;
}

/** O site das páginas do Regem (o mesmo de `CardapioService.linkDoCardapio`), sem o "www.". */
export function siteDoCardapio(env: NodeJS.ProcessEnv = process.env): string {
  try {
    return new URL(env.CARDAPIO_PUBLIC_URL || env.APP_URL || 'https://app.dmsregem.com').hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return 'app.dmsregem.com';
  }
}

/**
 * O LINK INVENTADO (25/12/2026): a IA escreveu o endereço do site do Regem com um caminho que não existe ("…/cardapio") e o cliente
 * abriu uma página em branco. Um link do NOSSO site só vale se o Regem o devolveu nesta conversa (`conhecidas`: as instruções, as
 * ferramentas desta resposta, o que já foi mandado); os outros são trocados pelo certo — sem o certo, saem.
 */
export function temLinkInventado(texto: string, conhecidas: Set<string>, site: string = siteDoCardapio()): boolean {
  return [...String(texto ?? '').matchAll(ENDERECO_NA_RESPOSTA)].some((m) => linkInventado(m[0], conhecidas, site));
}
function linkInventado(endereco: string, conhecidas: Set<string>, site: string): boolean {
  const p = paginaDoLink(endereco);
  return !!p && p.split(/[/?]/)[0] === site && !conhecidas.has(p);
}
export function trocarLinkInventado(texto: string, conhecidas: Set<string>, certo: string | null | undefined, site: string = siteDoCardapio()): string {
  const t = String(texto ?? '');
  if (!temLinkInventado(t, conhecidas, site)) return t;
  return t
    .replace(ENDERECO_NA_RESPOSTA, (l) => {
      if (!linkInventado(l, conhecidas, site)) return l;
      return certo ? `${certo}${/[).,!?;:*_]+$/.exec(l)?.[0] ?? ''}` : '';
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * O LINK ENSINADO FORA DO ASSUNTO DELE (a noite de 30/12/2026, ERR-2133): a loja ensinou o link do cardápio antigo para quem quer usar os
 * pontos de lá. O cliente tocou em "Fazer outro pedido" e recebeu esse link como se fosse o cardápio de hoje. O link ensinado que o texto
 * apresenta como o do cardápio (ou de pedir) só vale quando alguém falou daquele lugar: na resposta, na pergunta ou na vez anterior —
 * fora dos endereços. Devolve o endereço errado, como está no texto; o link de outra coisa (o mapa, a avaliação) não é tocado.
 */
export function linkDeOutroLugar(texto: string, ensinados: readonly string[], conversa: readonly unknown[]): string | null {
  if (!ensinados.length) return null;
  const t = String(texto ?? '');
  const semEnderecos = (x: unknown) => String(x ?? '').replace(ENDERECO_NA_RESPOSTA, ' ');
  const falado = [t, ...conversa].map(semEnderecos).join('\n');
  let anuncio = '';
  for (const linha of t.split('\n')) {
    const daLinha = semEnderecos(linha).trim();
    if (daLinha) anuncio = daLinha;
    for (const m of linha.matchAll(ENDERECO_NA_RESPOSTA)) {
      const pagina = paginaDoLink(m[0]);
      const dele = pagina ? ensinados.find((l) => paginaDoLink(l) === pagina) : undefined;
      if (dele && nomeDoSite(dele) && !linkDoSiteCitado(falado, [dele]) && assuntoDoLink(anuncio) === 'cardapio') return m[0].replace(/[).,!?;:*_]+$/, '');
    }
  }
  return null;
}

const FALA_DE_VAGA =
  /(?<!\p{L})(?:vagas?|empregos?|curr[ií]culos?|trabalhar|trabalhe|contrata(?:r|m|ndo|[cç][aã]o|[cç][oõ]es)|entrevistas?|candidat\p{L}*|freelas?|freelancers?)(?!\p{L})/iu;
/**
 * O LINK DAS VAGAS NO LUGAR DO CARDÁPIO (a noite de 01/01/2027, ERR-2189): o cliente escreveu só "Cardápio" e recebeu "aqui está o nosso
 * cardápio" com a página de vagas — os dois links são do mesmo site, e o botão embaixo dizia "Ver cardápio". O link das vagas só vale
 * quando alguém falou de vaga, emprego ou currículo (na resposta, na pergunta ou na vez anterior, fora dos endereços) e a frase que o
 * apresenta não é a do cardápio. Devolve o endereço errado, como está no texto.
 */
export function linkDasVagasForaDoAssunto(texto: string, conversa: readonly unknown[]): string | null {
  const semEnderecos = (x: unknown) => String(x ?? '').replace(ENDERECO_NA_RESPOSTA, ' ');
  const falado = [texto, ...conversa].map(semEnderecos).join('\n');
  let anuncio = '';
  for (const linha of String(texto ?? '').split('\n')) {
    const daLinha = semEnderecos(linha).trim();
    if (daLinha) anuncio = daLinha;
    for (const m of linha.matchAll(ENDERECO_NA_RESPOSTA)) {
      if (!PAGINA_DE_VAGAS.test(m[0]) || !doNossoSite(m[0])) continue;
      const comoCardapio = assuntoDoLink(anuncio) === 'cardapio' && !FALA_DE_VAGA.test(anuncio);
      if (comoCardapio || !FALA_DE_VAGA.test(falado)) return m[0].replace(/[).,!?;:*_]+$/, '');
    }
  }
  return null;
}

/** O endereço é do site do cardápio (o mesmo das vagas e do acompanhar)? */
function doNossoSite(endereco: string): boolean {
  const pagina = paginaDoLink(endereco);
  return !!pagina && pagina.split(/[/?]/)[0] === siteDoCardapio();
}

/** O cliente fala do link agora ("cadê o link?", "manda o cardápio de novo", "não abriu"): o link pode ir de novo. */
const PEDE_O_LINK = /\blink\b|\bcard[aá]pio\b|\bsite\b|\blogin\b|\bde\s+novo\b|\bn[aã]o\s+(?:chegou|apareceu|abriu|abre|veio)\b/iu;
/** …depois de recusar o link, só pedindo o LINK mesmo ("manda o link de novo"): "quero ver o cardápio completo" é a lista. */
const PEDE_O_LINK_DE_NOVO = /\blink\b|\bsite\b|\bde\s+novo\b/iu;
/**
 * O cliente RECUSOU o link ("não consegui abrir o link", "não gosto de abrir link", "prefiro pedir por aqui mesmo" — a 10ª rodada,
 * 03/12/2026, A11 e F3). Exportada para o teste.
 */
export const RECUSA_O_LINK =
  /n[aã]o\s+(?:consegui|consigo|gosto\s+de|quero|sei|vou)\s+(?:abrir|usar|entrar\s+n[oa])?\s*(?:o\s+|um\s+|de\s+|esse\s+|este\s+)?(?:link|site)|prefiro\s+(?:pedir\s+|fazer\s+(?:o\s+pedido\s+)?)?(?:por\s+)?aqui|(?:pedir|fazer\s+o\s+pedido)\s+(?:por\s+)?aqui\s+mesmo|sem\s+(?:o\s+)?link/iu;

/**
 * O cliente pede o link nesta mensagem (com a opção do menu que o número escolheu, quando veio — o "1" de "Ver cardápio")? Uma
 * mensagem que RECUSA o link não pede; depois de uma recusa na conversa, só o pedido do link mesmo (`PEDE_O_LINK_DE_NOVO`).
 */
function clientePedeOLink(pergunta: string, anteriores: string[]): boolean {
  const p = String(pergunta ?? '');
  // "Não consegui abrir o link, manda de novo?" pede, sim.
  if (RECUSA_O_LINK.test(p)) return /\bde\s+novo\b|\b(?:manda|mande|envia|envie|reenvia|reenvie)\s+(?:o\s+|outro\s+)?link\b/iu.test(p);
  if (soCitaOLink(p)) return false;
  return anteriores.some((a) => RECUSA_O_LINK.test(String(a ?? ''))) ? PEDE_O_LINK_DE_NOVO.test(p) : PEDE_O_LINK.test(p);
}

/**
 * A MENÇÃO NÃO É PEDIDO (a 17ª rodada, A5 — ERR-1392): "o Visa também pode ser usado se eu pedir PELO LINK?" cita o link que o
 * cliente já tem e pergunta outra coisa; "link" solto contava como pedido do link, e o link do cardápio saía de novo. Quem só cita
 * ("pelo link", "no cardápio", "do site"), sem um verbo de pedir ("manda", "qual é o", "quero ver", "não chegou"…) e sem outra
 * menção ao link fora dessas, não pede. Exportada para o teste.
 */
const CITA_O_LINK = /(?<!\p{L})(?:pel[oa]|n[oa]|d[oa]|ness[ea]|nest[ea])\s+(?:seu\s+)?(?:link|card[aá]pio|site)(?!\p{L})/giu;
const PEDE_DE_FATO =
  /(?<!\p{L})(?:manda|mande|me\s+passa|passa|envia|envie|reenvia|reenvie|qual\s+(?:[eé]\s+)?o|cad[eê]|onde\s+(?:fica|est[aá]|vejo|acho)|me\s+d[aá]|quero\s+(?:o|ver)|ver\s+o|de\s+novo|n[aã]o\s+(?:chegou|apareceu|abriu|abre|veio))(?!\p{L})/iu;
export function soCitaOLink(pergunta: string): boolean {
  const p = String(pergunta ?? '');
  if (PEDE_DE_FATO.test(p)) return false;
  const sem = p.replace(CITA_O_LINK, ' ');
  return sem !== p && !PEDE_O_LINK.test(sem);
}

/**
 * A frase que falava do link que saiu (C19 da rodada das 21h49 de 31/12/2026, ERR-1254): "Ele mostra quando o pedido ficar pronto e sair",
 * sozinha, parecia falar do entregador. Passa a dizer de que link fala: o que já está na conversa.
 */
const FALA_DO_LINK: readonly (readonly [RegExp, string])[] = [
  [/^([^\p{L}]*)Ele(?=\s+(?:mostra|abre|atualiza|traz)(?!\p{L}))/u, 'O link que te mandei'],
  [/^([^\p{L}]*)(?:Nele|Lá)(?=\s+(?:voc[eê]|d[aá])(?!\p{L}))/u, 'No link que te mandei'],
  [/^([^\p{L}]*)Por\s+(?:ele|l[aá])(?=\s+(?:voc[eê]|d[aá])(?!\p{L}))/u, 'Pelo link que te mandei'],
];

/**
 * O LINK REPETIDO (A10, ERR-1254): o mesmo link do cardápio saiu duas vezes na conversa sem o cliente pedir — a instrução "o link
 * vai UMA vez" não segurou. O link que o atendente já mandou numa resposta desta conversa (`anteriores`, a memória) sai junto com a
 * frase que o repete (ela só servia para entregá-lo) e com a linha de chamada que termina em ":" logo acima ("Pelo cardápio
 * online:"). Fica quando o cliente fala de link ou de cardápio agora, e quando é a página de outra coisa (um produto, o
 * acompanhar). Se não sobrar nada além do link, vai como veio. Quem pede de novo para acompanhar recebe o de acompanhar de novo
 * (24/12/2026: "o link abaixo mostra onde ele está", sem o link — ERR-2104).
 */
export function tirarLinkRepetido(texto: string, anteriores: string[], pergunta: string, perguntasAnteriores: string[] = []): string {
  const comNome = (frase: string) => FALA_DO_LINK.reduce((f, [pronome, nome]) => f.replace(pronome, `$1${nome}`), frase);
  const t = String(texto ?? '');
  if (!TEM_ENDERECO.test(t) || clientePedeOLink(pergunta, perguntasAnteriores)) return t;
  const pedeParaAcompanhar = querAcompanhar(pergunta);
  const jaForam = new Set<string>();
  for (const r of anteriores)
    for (const m of String(r ?? '').matchAll(ENDERECO_NA_RESPOSTA)) {
      const p = paginaDoLink(m[0]);
      if (p && !(pedeParaAcompanhar && PAGINA_DE_ACOMPANHAR.test(p))) jaForam.add(p);
    }
  if (!jaForam.size) return t;
  const repete = (frase: string) =>
    [...frase.matchAll(ENDERECO_NA_RESPOSTA)].some((m) => {
      const p = paginaDoLink(m[0]);
      return !!p && jaForam.has(p);
    });
  const linhas = t.split('\n');
  let mudou = false;
  let aDeAntesSaiu = false; // a frase logo acima era a do link: o "Ele" desta aqui ficou sem dono
  for (let i = 0; i < linhas.length; i++) {
    const linha = linhas[i];
    if (!linha.trim()) continue;
    if (OPC.test(linha) || REA.test(linha) || (!aDeAntesSaiu && !TEM_ENDERECO.test(linha))) {
      aDeAntesSaiu = false;
      continue;
    }
    const frases = frasesDaLinha(linha);
    const ficam: string[] = [];
    let saiu = 0;
    for (const f of frases) {
      const sai = repete(f);
      if (sai) saiu++;
      else ficam.push(aDeAntesSaiu ? comNome(f) : f);
      aDeAntesSaiu = sai;
    }
    if (!saiu) {
      if (ficam[0] !== frases[0]) linhas[i] = linha.replace(frases[0], () => ficam[0]);
      continue;
    }
    mudou = true;
    linhas[i] = ficam.join(' ').trim();
    if (!linhas[i]) {
      // A chamada do link na linha de cima ("Pelo cardápio online você fecha o pedido:") sai junto.
      let j = i - 1;
      while (j >= 0 && !linhas[j].trim()) j--;
      if (j >= 0 && /:\s*$/.test(linhas[j]) && !OPC.test(linhas[j])) linhas[j] = '';
    }
  }
  if (!mudou) return t;
  const saida = linhas.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const semControle = saida
    .split('\n')
    .filter((l) => !OPC.test(l) && !REA.test(l))
    .join(' ');
  return /[\p{L}\p{N}]/u.test(semControle) ? saida : t;
}

/** As ferramentas que só leem (as outras mudam o pedido ou chamam a equipe). Vale para rodar junto e para a memória. */
export const SO_LEEM = new Set(['consultar_loja', 'buscar_no_cardapio', 'taxa_de_entrega', 'pedidos_do_cliente', 'ver_pedido', 'promocoes_da_loja', 'link_personalizado']);

/**
 * A pergunta antiga como volta ao modelo: com a hora e o que foi consultado e feito naquela vez (ERR-663 — sem isso o
 * modelo via respostas "sem consulta" no histórico e passava a responder sem consultar). A nota vai na fala do CLIENTE,
 * entre colchetes, nunca na resposta (o modelo imitaria a nota ao escrever).
 * A ação também traz dado do sistema (C24 da rodada de 01/01/2027): "sem consulta · ações feitas naquela hora: mexer_no_pedido" fez o
 * atendente concluir que tinha dito o valor do pedido sem conferir e "corrigir" o que estava certo. "Sem consulta" é só de quem não chamou nada.
 */
export function perguntaDaMemoria(v: VezDaConversa): string {
  const consultas = [...new Set(v.consultas.filter((n) => SO_LEEM.has(n)))];
  const acoes = [...new Set(v.consultas.filter((n) => !SO_LEEM.has(n)))];
  const como = [
    consultas.length ? `consultas feitas naquela hora: ${consultas.join(', ')}` : '',
    acoes.length ? `ações feitas naquela hora: ${acoes.join(', ')}${consultas.length ? '' : ' (o que você respondeu veio do sistema)'}` : '',
  ].filter(Boolean);
  return `[mensagem das ${v.hora} · ${como.join(' · ') || 'sem consulta'}]\n${v.pergunta}`;
}

/** A memória em mensagens, da mais velha para a mais nova, sempre em pares (cliente, atendente). */
export function mensagensDaMemoria(vezes: VezDaConversa[]): Array<{ role: 'user' | 'assistant'; content: string }> {
  const fora: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (const v of vezes) {
    if (!String(v.pergunta ?? '').trim() || !String(v.resposta ?? '').trim()) continue;
    fora.push({ role: 'user', content: perguntaDaMemoria(v) }, { role: 'assistant', content: v.resposta });
  }
  return fora;
}

/**
 * A chave da memória: a empresa, o telefone e — quando o contexto traz — a memória do pedido (`chaveDaMemoria`, o pedido
 * novo começa a conversa limpa). A mesma composição do `sessionKey` do n8n.
 */
export function chaveDaMemoria(msg: any, contexto: any): string {
  const extra = String(contexto?.chaveDaMemoria ?? '').trim();
  return `${String(msg?.tenantId ?? '')}:${String(msg?.de ?? '')}${extra ? `:${extra}` : ''}`;
}

// ───────────────────────────── a conferência (trava do 2.9.2) ─────────────────────────────

export type MotivoDeTentarDeNovo = 'vazia' | 'dados_sem_ferramenta' | 'sem_ferramenta' | 'opcoes_sem_ferramenta';

/**
 * O nó "Confere a resposta" (2.9.2). Tenta de novo, UMA vez, quando a resposta veio VAZIA, quando há pedido sendo montado
 * e a resposta não usou ferramenta (ERR-663), ou quando oferece OPÇÕES sem ter consultado nada. A segunda tentativa nunca
 * tenta de novo. Q3 (o jeito, 02/12/2026): com a mensagem do passo já enviada pelo Regem nesta resposta (`oSistemaMandou`), a
 * resposta sem texto é a CERTA — o cliente já recebeu o que precisava —, não vazia. CD4: também quando o pedido sobre os dados ficou
 * sem a ferramenta dele (`faltamOsDados`, `os-dados-na-vez.ts`).
 */
export function conferirResposta(r: { texto: string; usouFerramenta: boolean; emCurso: boolean; tentativa: number; oSistemaMandou?: boolean; faltamOsDados?: boolean }): {
  vazia: boolean;
  tentarDeNovo: boolean;
  motivo: MotivoDeTentarDeNovo | null;
} {
  const texto = String(r.texto ?? '').trim();
  const vazia = !texto && !r.oSistemaMandou;
  const ofereceOpcoes = /(^|\n)[ \t]*OPCOES[ \t]*:/i.test(texto);
  let motivo: MotivoDeTentarDeNovo | null = null;
  if (vazia) motivo = 'vazia';
  else if (r.faltamOsDados) motivo = 'dados_sem_ferramenta';
  else if (!r.usouFerramenta && r.emCurso) motivo = 'sem_ferramenta';
  else if (!r.usouFerramenta && ofereceOpcoes) motivo = 'opcoes_sem_ferramenta';
  return { vazia, tentarDeNovo: !!motivo && r.tentativa < 1, motivo };
}

const NUNCA_SEM_ACESSO = 'As ferramentas estão disponíveis agora: nunca diga que não tem acesso ao sistema.';

/**
 * O que o aviso da segunda tentativa diz do RASCUNHO segurado (a 7ª rodada, 03/12/2026 — A10, ERR-1242): o aviso falava da "sua
 * resposta anterior", e o atendente entendia a última mensagem que o cliente RECEBEU — pedia desculpas por ela, dizia "os preços
 * estão confirmados" sem ninguém perguntar e "corrigia" valores certos ("não considere a batata a R$ 12"). O rascunho nunca sai: a
 * segunda tentativa toma o lugar dele. Então o aviso diz que o cliente não o viu e que o que já foi enviado continua valendo.
 */
const RASCUNHO_NAO_SAIU =
  'O cliente NÃO recebeu esse rascunho — o sistema o segurou: não peça desculpas por ele, não o mencione e não comente este aviso. As mensagens que o cliente já recebeu continuam valendo: não as desdiga, não as "corrija" e não diga que foram "confirmadas" por causa deste aviso — só corrija um valor se a consulta de agora mostrar um valor DIFERENTE do que foi dito.';

/** O nó "Pergunta de novo" (2.9.2): o aviso que vai junto da MESMA pergunta na segunda tentativa. */
export function avisoParaTentarDeNovo(motivo: MotivoDeTentarDeNovo | null, usouFerramenta: boolean): string {
  if (motivo === 'dados_sem_ferramenta') {
    return (
      '\n\n[aviso do sistema: o assunto são os dados pessoais do cliente, e o rascunho que você acabou de escrever para esta mensagem não passou por pedido_dos_dados — nada foi anotado nem apagado. ' +
      RASCUNHO_NAO_SAIU +
      ' Chame pedido_dos_dados agora (aLojaFaz = true só se ele já disse que prefere que a loja faça, ou que pode anotar) e responda pelo paraOCliente que voltar. ' +
      NUNCA_SEM_ACESSO +
      ']'
    );
  }
  if (motivo === 'sem_ferramenta') {
    return (
      '\n\n[aviso do sistema: há um pedido sendo montado nesta conversa e o rascunho que você acabou de escrever para esta mensagem não consultou o sistema — nada do que ele dizia foi gravado. ' +
      RASCUNHO_NAO_SAIU +
      ' Comece por ver_pedido, use a ferramenta de proximo.comoResponder com o que o cliente disse e responda pela pergunta e pelas opções do proximo que voltar. Formas de pagamento, horários, resumo e registro vêm SEMPRE do sistema, pelas ferramentas. ' +
      NUNCA_SEM_ACESSO +
      ']'
    );
  }
  if (motivo === 'opcoes_sem_ferramenta') {
    return (
      '\n\n[aviso do sistema: o rascunho que você acabou de escrever para esta mensagem oferecia opções sem consultar o sistema — nada foi gravado. ' +
      RASCUNHO_NAO_SAIU +
      ' Consulte antes de responder: o pedido (ver_pedido, e mexer_no_pedido para pôr o que o cliente pediu ou marcar o horário), a loja aberta e os horários (consultar_loja), o cardápio (buscar_no_cardapio). Só ofereça opções que vieram do sistema. Nunca diga "anotado" sem ter gravado. ' +
      NUNCA_SEM_ACESSO +
      ']'
    );
  }
  if (usouFerramenta) {
    return '\n\n[aviso do sistema: a sua tentativa de responder a esta mensagem falhou no meio, depois de usar as ferramentas — o cliente não recebeu nada dela. NÃO repita nenhuma ação (não ponha item de novo, não registre de novo): chame ver_pedido e responda ao cliente com o que ficou e o próximo passo.]';
  }
  return '';
}

// ───────────────────────────── a resposta (nó "Prepara a resposta", 2.5+) ─────────────────────────────

export interface RespostaPreparada {
  instancia?: string;
  phoneNumberId?: string;
  para: string;
  texto: string;
  opcoes: Array<{ titulo: string }>;
  opcoesComo: string;
  falar: boolean;
  falado: string;
  encurtada: boolean;
  tomDaVoz: 'acolhedora' | 'animada' | 'calma' | 'direta';
  tomDoCliente: string;
  perguntaDoCliente: string;
  textoJuntoDaVoz: string;
  responderA?: string;
  jid?: string;
}

const OPC = /^\s*OP[CÇ][OÕ]ES\s*:/i;
const REA = /^\s*REA[CÇ](?:[AÃ]O|[OÕ]ES)\s*:/i;
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}\u{20E3}]/gu;
const TEMA_RUIM =
  /\breclam\w*|\bcancel\w*|\batras(?:o|os|ou|aram|ando|a|am|ad[oa]s?)\b|\bdemor\w*|\berr(?:o|os|ou|aram|ad[oa]s?)\b|\bfalh(?:a|as|ou|aram)\b|\bproblemas?\b|\bestorn\w*|\bdevol(?:u|v)\w*|\bfalt(?:ou|aram|ando|a)\b|\bfrio\b|\bestragad\w*|\bdesculp\w*|\binsatisf\w*|\bpessim\w*|\bhorrivel\b/;
const PEDIU_ESCRITO =
  /n[aã]o (entendi|compreendi|consegui (ouvir|escutar|entender))|n[aã]o (d[aá]|consigo|tem como) (pra |para )?(ouvir|escutar)|(manda|mande|escreve|escreva|envia|envie)[^.?!]{0,25}(escrito|texto|mensagem)|por escrito|prefiro (texto|escrito|ler)|sem [aá]udio/i;
const PEDIU_PESSOA = /atendente|humano|pessoa|algu[eé]m d[ae] (loja|equipe)|gerente|dono|reclama|absurdo|p[eé]ssimo|horr[ií]vel|vergonha|nunca mais/i;

/** A mensagem do cliente a que esta resposta responde: com as seguidas juntadas, a última delas. */
export function responderADe(msg: any): string | undefined {
  const ids = Array.isArray(msg?.mensagemIds) ? msg.mensagemIds.filter(Boolean) : [];
  return String((ids.length ? ids[ids.length - 1] : msg?.mensagemId) || '') || undefined;
}

/**
 * O nó "Prepara a resposta" (2.5): separa as opções e a reação do texto; responde em ÁUDIO só quando o cliente mandou áudio
 * (ou o porteiro da pausa pediu a fala); a fala frase a frase, sem link nem emoji, cortada em 600 letras no fim de uma
 * frase; o estilo da voz escolhido pelo CÓDIGO (tom de quem falou + assunto), nunca pela IA.
 */
export function prepararResposta(e: {
  bruto: string;
  msg: any;
  pergunta: string;
  tomDoCliente: string;
  responderEmAudio?: boolean;
  opcoesComo?: string;
}): RespostaPreparada {
  const msg = e.msg ?? {};
  // C14/E4 (P1c, CPF-2): o CPF/CNPJ que a IA escrevesse sai escondido — a instrução proíbe; o envio segura (V133).
  const bruto = esconderDocumentosNoTexto(String(e.bruto ?? '')).trim();
  let opcoes: Array<{ titulo: string }> = [];
  const corpo: string[] = [];
  const reacoes: string[] = [];
  for (const linha of bruto.split('\n')) {
    if (OPC.test(linha)) {
      const achadas = linha
        .replace(OPC, '')
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 10)
        .map((titulo) => ({ titulo }));
      if (achadas.length) opcoes = achadas;
    } else if (REA.test(linha)) {
      // D9 (ERR-1398): "REACAO: 😊 Que bom!" — a frase fica no corpo, no lugar da linha (a fala e o link a enxergam); só a
      // reação segue para o fim. Sem frase, a linha segue inteira como sempre (o envio decide se o emoji serve).
      const { reacao, resto } = partirAReacao(linha.replace(REA, ''));
      if (!resto) reacoes.push(linha.trim());
      else {
        corpo.push(resto);
        if (reacao) reacoes.push(`REACAO: ${reacao}`);
      }
    } else corpo.push(linha);
  }
  const semControle = corpo.join('\n').trim();
  // AS LINHAS DO ENVIO (`PRINT:`, `LOCAL:`, `CARDAPIO:`) nunca são faladas (ERR-1873, a revisão de 22/12/2026): a voz lia
  // "Local: pedir" e, sem a linha no texto que vai junto da voz, o botão "Enviar localização", o alfinete da loja, o print e
  // as folhas do cardápio não saíam na resposta em áudio. Saem da fala pelas MESMAS funções do envio e vão junto da voz.
  const sp = separarPrint(semControle);
  const sl = separarLocal(sp.texto);
  const sc = separarCardapio(sl.texto);
  const paraFalar = sc.texto;
  const linhasDoEnvio = [
    sp.print ? `PRINT: ${sp.print}` : '',
    sl.local ? 'LOCAL: loja' : '',
    sl.pedirLocal ? 'LOCAL: pedir' : '',
    sc.cardapio ? 'CARDAPIO: imagem' : '',
  ].filter(Boolean);
  const pergunta = String(e.pergunta ?? '');
  const tomDoCliente = String(e.tomDoCliente ?? '').toLowerCase();

  const pediuEscrito = PEDIU_ESCRITO.test(pergunta);
  const pediuPessoa = PEDIU_PESSOA.test(pergunta);
  if (!pediuPessoa) opcoes = opcoes.filter((o) => !/atendente|humano|pessoa|algu[eé]m da/i.test(o.titulo));

  const reacao = reacoes[0] || '';
  const texto = semControle ? (reacao ? `${semControle}\n${reacao}` : semControle) : reacao || 'Posso ajudar em mais alguma coisa?';

  // Q7: o cliente impaciente recebe em áudio só com o ajuste da loja ligado (a voz gasta a franquia — nasce desligado) e nunca
  // quando pediu por escrito ("sem áudio", "prefiro texto").
  const impacienteFalado = msg.impaciente?.audio === true && !pediuEscrito;
  const falar = e.responderEmAudio !== false && (msg.tipo === 'audio' || msg.responderFalado === true || impacienteFalado) && !!paraFalar;
  const url = (paraFalar.match(/https?:\/\/\S+/) || [''])[0].replace(/[).,!?;:*_]+$/, '');

  const frases: string[] = [];
  for (const linha of paraFalar.split('\n')) {
    let l = linha
      .replace(/https?:\/\/\S+/g, 'o link que te mandei aqui')
      .replace(EMOJI, '')
      .replace(/[*_~•[\]{}<>|#]/g, '')
      .replace(/^\s*(?:[-–—]|\d{1,2}[.)])\s+/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!l) continue;
    if (!/[.!?…:;,]$/.test(l)) l += '.';
    frases.push(l);
  }
  let falado = frases.join(' ').replace(/\s+/g, ' ').trim();
  let encurtada = false;
  if (falado.length > 600) {
    encurtada = true;
    const corte = falado.slice(0, 600);
    const fim = Math.max(corte.lastIndexOf('. '), corte.lastIndexOf('! '), corte.lastIndexOf('? '), corte.lastIndexOf('… '));
    falado = fim > 0 ? corte.slice(0, fim + 1) : `${corte.replace(/\s+\S*$/, '').replace(/[,;:]$/, '')}.`;
  }
  if (falado && !/[.!?…]$/.test(falado)) falado = `${falado.replace(/[,;:]$/, '')}.`;

  const normal = (s: string) =>
    String(s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '');
  const assunto = `${normal(semControle)}\n${normal(pergunta)}`;
  let tomDaVoz: RespostaPreparada['tomDaVoz'] = 'acolhedora';
  if (tomDoCliente === 'irritado' || tomDoCliente === 'preocupado' || TEMA_RUIM.test(assunto)) tomDaVoz = 'calma';
  else if (tomDoCliente === 'animado' || tomDoCliente === 'brincando') tomDaVoz = 'animada';
  else if (tomDoCliente === 'apressado') tomDaVoz = 'direta';

  let textoJuntoDaVoz = '';
  if (falar) {
    if (pediuEscrito || encurtada) textoJuntoDaVoz = semControle;
    else if (url) textoJuntoDaVoz = `${PAGINA_DE_ACOMPANHAR.test(paginaDoLink(url) ?? '') ? 'Acompanhe o pedido por aqui' : 'Nosso cardápio'} 👇 ${url}`;
    else if (opcoes.length) textoJuntoDaVoz = 'Escolha uma opção 👇';
    // As linhas do envio vão junto da voz (o `semControle` acima já as tem): o envio tira cada uma e manda o que ela pede.
    if (linhasDoEnvio.length && !(pediuEscrito || encurtada)) textoJuntoDaVoz = [textoJuntoDaVoz, ...linhasDoEnvio].filter(Boolean).join('\n');
    if (reacao) textoJuntoDaVoz = textoJuntoDaVoz ? `${textoJuntoDaVoz}\n${reacao}` : reacao;
  }
  return {
    instancia: msg.instancia || undefined,
    phoneNumberId: msg.phoneNumberId || undefined,
    para: String(msg.de ?? ''),
    texto,
    opcoes,
    opcoesComo: e.opcoesComo || 'numerado',
    falar,
    falado,
    encurtada,
    tomDaVoz,
    tomDoCliente,
    perguntaDoCliente: pergunta,
    textoJuntoDaVoz,
    responderA: responderADe(msg),
    jid: msg.jid || undefined,
  };
}

/** O nó "Mensagem de falha" (2.3): o cliente não fica sem resposta quando a IA falha. */
export function mensagemDeFalha(chamado: any, msg: any): { instancia?: string; phoneNumberId?: string; para: string; texto: string; responderA?: string; jid?: string } {
  let texto: string;
  if (chamado?.foraDoHorario && chamado?.paraOCliente) texto = String(chamado.paraOCliente);
  else if (chamado?.ok === true || chamado?.id) texto = 'Desculpa, tive um problema aqui para te responder agora 🙏 Já chamei alguém da equipe, que continua com você por aqui.';
  else texto = 'Desculpa, tive um problema aqui para te responder agora 🙏 Pode mandar sua mensagem de novo, por favor?';
  return {
    instancia: msg?.instancia || undefined,
    phoneNumberId: msg?.phoneNumberId || undefined,
    para: String(msg?.de ?? ''),
    texto,
    responderA: responderADe(msg),
    jid: msg?.jid || undefined,
  };
}

/** O corpo do chamado do caminho de falha (o nó "Falha: chama a equipe"). */
export function chamadoDaFalha(msg: any): Record<string, unknown> {
  return {
    tipo: 'outro',
    mensagem: `Motivo: o atendente virtual teve uma falha e não conseguiu responder\nQuer: ${String(msg?.texto || '(mensagem sem texto)').slice(0, 300)}\nJá fiz: nada, o atendente não respondeu`,
    urgente: false,
    telefone: msg?.de,
    cliente: msg?.nome || '',
  };
}

/**
 * O caso da conversa que chega (ou fica no meio) com o atendente parado: a equipe continua, e o cliente não lê nada sobre isso.
 * Só o efeito, nunca o porquê. `jaFez`: o que ele chegou a fazer nesta resposta (os nomes das ferramentas que mudaram algo).
 */
export function chamadoDoAtendenteParado(msg: any, falas: string, jaFez: readonly string[] = []): Record<string, unknown> {
  return {
    tipo: 'outro',
    mensagem: `Motivo: o atendente virtual está parado, e esta conversa é com a equipe\nQuer: ${falas.slice(0, 300) || '(mensagem sem texto)'}\nJá fiz: ${jaFez.length ? `${jaFez.join(', ')}; confira o pedido antes de continuar` : 'nada, o atendente não respondeu'}`,
    urgente: false,
    telefone: msg?.de,
    cliente: msg?.nome || '',
  };
}

/** A ÚLTIMA localização que o cliente mandou NESTA vez ("[localização] -22.8,-43.2"), no formato que as ferramentas leem; ou null. */
export function localizacaoDaVez(pergunta: unknown): string | null {
  const achadas = [...String(pergunta ?? '').matchAll(/\[localização\][^\d\n-]*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/gi)];
  const ultima = achadas[achadas.length - 1];
  if (!ultima) return null;
  const lat = Number(ultima[1]);
  const lng = Number(ultima[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
  return `[localização] ${ultima[1]},${ultima[2]}`;
}

/**
 * A LOCALIZAÇÃO QUE O CLIENTE ACABOU DE MANDAR vai à taxa_de_entrega e ao definir_entrega mesmo quando a IA não a repassa
 * (noite de 22/12/2026, ERR-1894): o cliente mandou a localização duas vezes, a IA chamou a taxa só com o bairro — o bairro
 * cortado pelas áreas desenhadas — e respondeu "não bateu com nenhum bairro", com o ponto DENTRO de uma área de entrega. Só
 * quando a IA não mandou coordenadas, nem um endereço salvo, nem a rua com o número (o endereço escrito vence), e só com a
 * localização chegada NESTA vez (a de antes pode ser de outro lugar). As outras ferramentas passam sem mudança.
 */
export function comALocalizacaoDoCliente<T>(nome: string, entrada: T, pergunta: unknown): T {
  if (nome !== 'taxa_de_entrega' && nome !== 'definir_entrega') return entrada;
  if (!entrada || typeof entrada !== 'object') return entrada;
  const i = entrada as Record<string, unknown>;
  const dito = (v: unknown) => String(v ?? '').trim() !== '';
  if (pontoNoTexto(i.localizacao)) return entrada;
  if (nome === 'definir_entrega' && (Number(i.endereco) > 0 || String(i.tipo ?? '').trim().toLowerCase() === 'retirada')) return entrada;
  if (dito(i.rua) && dito(i.numero)) return entrada;
  const local = localizacaoDaVez(pergunta);
  return local ? ({ ...i, localizacao: local } as T) : entrada;
}

const pontoNoTexto = (v: unknown): boolean => /-?\d{1,2}(?:\.\d+)?\s*,\s*-?\d{1,3}(?:\.\d+)?/.test(String(v ?? ''));

/** HH:MM em Brasília (a hora que a memória mostra ao modelo). */
export function horaEmBrasilia(d: Date): string {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
}
