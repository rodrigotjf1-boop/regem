import { AREAS, Area } from './mister-areas';
import type { OQueSegurou } from './mister-para-voce';

// "POR QUE VOCÊ ME MANDOU ISSO?", "POR QUE NÃO ME AVISOU?" E "NÃO ME MANDE ISSO", PELA CONVERSA (AG2, passo 5; 5.14 do plano do
// ecossistema de agentes). Regras puras: o serviço é o `mister-meus-avisos.service.ts`.
//
//  • A resposta tem sempre três partes, montadas aqui a partir do diário e do cadastro: O FATO, A REGRA QUE PESOU e O QUE DÁ PARA
//    MUDAR ali mesmo. A IA só escreve a frase: pedir que ela explique depois o que pesou daria uma história, não o motivo.
//  • "Não me mande isso" é uma pergunta só: só hoje, só este caso ou o assunto inteiro. O assunto inteiro pede o toque da pessoa.
//  • O aviso obrigatório não se cala por aqui, e a resposta diz o que tira ele do WhatsApp (PARAR AVISOS).

export const ACOES_DOS_MEUS_AVISOS = ['por_que', 'por_que_nao', 'guardados', 'calar', 'voltar', 'ordens', 'horario'] as const;
export type AcaoDosMeusAvisos = (typeof ACOES_DOS_MEUS_AVISOS)[number];
export const ehAcaoDosMeusAvisos = (v: unknown): v is AcaoDosMeusAvisos => (ACOES_DOS_MEUS_AVISOS as readonly string[]).includes(String(v));
/** As que só leem: nem um texto encaminhado nem uma foto pode pedir as outras pela pessoa. */
export const soLeOsMeusAvisos = (acao: unknown): boolean => ['por_que', 'guardados', 'ordens'].includes(String(acao));

/** O que calar: só hoje (este tipo de aviso), só este caso ou o assunto inteiro. */
export const O_QUE_CALAR = ['hoje', 'caso', 'assunto'] as const;
export type OQueCalar = (typeof O_QUE_CALAR)[number];
export const ehOQueCalar = (v: unknown): v is OQueCalar => (O_QUE_CALAR as readonly string[]).includes(String(v));

/** Quantos dias o "por que" olha para trás, e quantas linhas mostra. */
export const DIAS_DO_PORQUE = 7;
export const MOSTRA_NO_PORQUE = 5;
export const MOSTRA_GUARDADOS = 10;

const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Palavras que não dizem de que aviso é. */
const VAZIAS = new Set(['aviso', 'avisos', 'mensagem', 'mensagens', 'isso', 'isto', 'esse', 'essa', 'este', 'esta', 'sobre', 'dos', 'das', 'que', 'por', 'para', 'com', 'uma', 'mister', 'regem']);
const palavras = (t: string): string[] =>
  semAcento(t)
    .split(/[^a-z0-9]+/)
    .filter((p) => p.length >= 3 && !VAZIAS.has(p))
    .map((p) => (p.length > 4 && p.endsWith('s') ? p.slice(0, -1) : p));

/** Este texto é do que a pessoa falou? Todas as palavras dela têm de aparecer. Sem palavra que diga algo, não casa com nada. */
export function falaDisso(trecho: unknown, textos: ReadonlyArray<string | null | undefined>): boolean {
  const ditas = palavras(String(trecho ?? '').slice(0, 200));
  const onde = semAcento(textos.filter(Boolean).join(' '));
  return ditas.length > 0 && ditas.every((p) => onde.includes(p));
}

/** O assunto como a pessoa disse ("estoque", "apps de entrega" não): o nome de uma das 17 áreas, sem acento e sem caixa. */
export function areaDita(v: unknown): Area | null {
  const t = semAcento(String(v ?? '').replace(/^\s*tudo\s+(de|da|do)\s+/i, '').trim());
  if (!t) return null;
  return AREAS.find((a) => semAcento(a) === t) ?? (t.length >= 5 ? (AREAS.filter((a) => semAcento(a).split(' ')[0] === t)[0] ?? null) : null);
}

// ───────────────────────────── por que mandou ─────────────────────────────

export interface MandadaParaExplicar {
  origem: string;
  /** O tipo dentro da origem: impressora, resumo_dia… */
  assunto: string;
  fase: string | null;
  obrigatorio: boolean;
  /** Só do aviso: para onde ele vai (os nomes dos destinos) e em quantos minutos sobe quando ninguém resolve. */
  vaiPara?: string[];
  subiu?: boolean;
  escalaMin?: number | null;
}

/** A regra que pesou. Pura: a mesma linha do diário dá sempre a mesma frase. */
export function regraQuePesou(m: MandadaParaExplicar, presidente: boolean): string {
  switch (m.origem) {
    case 'regra':
      return 'Foi uma regra que você pediu ao Mister.';
    case 'lembrete':
      return 'Foi você quem marcou este lembrete, com esta hora.';
    case 'relatorio':
      return presidente ? 'É um relatório ligado em Mister › Avisos e relatórios.' : 'É um relatório que o presidente ligou em Mister › Avisos e relatórios.';
    case 'sugestao':
      return 'O Mister percebeu que isto se repete na loja e sugere uma vez.';
    case 'pedido':
      return 'O gerente pediu a sua autorização, e só o presidente responde.';
  }
  if (m.assunto === 'fim_do_silencio') return 'É a mensagem única do fim do seu horário de ficar quieto: junta o que aconteceu nele.';
  if (m.obrigatorio) return 'É um aviso obrigatório: o Mister manda sempre, e ninguém desliga.';
  if (m.fase === 'resolveu') return 'Você recebeu o aviso quando aconteceu, e por isso soube também que se resolveu.';
  const vai = m.vaiPara?.length ? `Em Mister › Avisos e relatórios, este aviso vai para: ${m.vaiPara.join(', ')}.` : 'É um aviso ligado em Mister › Avisos e relatórios.';
  return m.subiu || m.fase === 'escalou' ? `${vai} Ninguém resolveu${m.escalaMin ? ` em ${m.escalaMin} minutos` : ''}, e por isso ele subiu.` : vai;
}

/** O que dá para mudar ali mesmo, pela conversa — e o que só muda na tela, com quem pode. */
export function daParaMudar(m: MandadaParaExplicar, presidente: boolean, area: string | null): string {
  switch (m.origem) {
    case 'regra':
      return 'Mudar, pausar ou apagar a regra, aqui na conversa.';
    case 'lembrete':
      return 'Marcar outra hora ou cancelar o lembrete, aqui na conversa.';
    case 'relatorio':
      return presidente ? 'A hora e o liga e desliga ficam em Mister › Avisos e relatórios.' : 'A hora e o liga e desliga são com o presidente, em Mister › Avisos e relatórios.';
    case 'pedido':
      return 'Responder, ou deixar vencer: sem resposta, nada é feito.';
  }
  if (m.assunto === 'fim_do_silencio') return 'Mudar ou desligar o seu horário de ficar quieto, aqui na conversa.';
  if (m.obrigatorio) return 'Não dá para calar só este. Responder PARAR AVISOS tira todos do WhatsApp, e o obrigatório passa a aparecer na tela.';
  const calar = `Parar de receber: só hoje, só este caso${area ? ` ou tudo de ${area}` : ''}. Continua na tela.`;
  return presidente && m.origem === 'aviso' ? `${calar} Desligar para todos é em Mister › Avisos e relatórios.` : calar;
}

// ───────────────────────────── por que não avisou ─────────────────────────────

export const REGRA_DO_SEGURADO: Record<Exclude<OQueSegurou, null>, string> = {
  teto: 'Chegaram muitos avisos de uma vez, e o Mister segurou os próximos para não encher o WhatsApp.',
  silencio: 'Aconteceu no seu horário de ficar quieto.',
  calado: 'Você pediu para não mandar isso.',
  pausa: 'Você respondeu PARAR AVISOS, e nada vai ao seu WhatsApp até responder VOLTAR AVISOS.',
  parado: 'O Mister estava parado naquela hora. Só os avisos importantes foram ao WhatsApp.',
};
export const MUDAR_O_SEGURADO: Record<Exclude<OQueSegurou, null>, string> = {
  teto: 'O limite protege de enxurrada e não muda por pessoa. Deixar só o que interessa faz ele não ser atingido.',
  silencio: 'Mudar ou desligar o horário de ficar quieto, aqui na conversa.',
  calado: 'Voltar a mandar, aqui na conversa.',
  pausa: 'Responder VOLTAR AVISOS, aqui mesmo no WhatsApp.',
  parado: 'Nada a mudar: ele já voltou, e os próximos seguem as suas escolhas de sempre.',
};
export const ONDE_FICOU = 'Mister › Para você, em "Só aqui"';

// ───────────────────────────── os botões ─────────────────────────────
// `calar:<o quê>:<empresa>:<alvo>:<até quando o botão vale>`. O quê: h (só hoje), c (só este caso), a (o assunto inteiro: pergunta),
// s (sim, o assunto inteiro) e n (não). O alvo é o tipo do aviso, o id dele ou o número da área. O botão de uma conversa antiga
// não cala nada: ele vence em 24 horas, e a resposta diz para pedir de novo.

export const PREFIXO_DE_CALAR = 'calar:';
export const BOTAO_DE_CALAR_VALE_HORAS = 24;
export type QualBotao = 'h' | 'c' | 'a' | 's' | 'n';
export interface BotaoDeCalar {
  qual: QualBotao;
  tenantId: string;
  alvo: string;
  venceu: boolean;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function botaoDeCalar(qual: QualBotao, tenantId: string, alvo: string, agora: Date): string {
  const vence = Math.floor(agora.getTime() / 60_000) + BOTAO_DE_CALAR_VALE_HORAS * 60;
  return `${PREFIXO_DE_CALAR}${qual}:${tenantId}:${alvo}:${vence.toString(36)}`;
}
/** O id do botão, conferido pedaço a pedaço; qualquer coisa fora do formato é null. */
export function lerBotaoDeCalar(id: unknown, agora: Date): BotaoDeCalar | null {
  const m = /^calar:([hcasn]):([0-9a-f-]{36}):([a-z0-9_-]{1,60}):([0-9a-z]{4,8})$/.exec(String(id ?? ''));
  if (!m || !UUID.test(m[2])) return null;
  const qual = m[1] as QualBotao;
  const alvoServe = qual === 'h' ? /^[a-z0-9_]+$/.test(m[3]) : qual === 'c' ? UUID.test(m[3]) : /^\d{1,2}$/.test(m[3]) && Number(m[3]) < AREAS.length;
  return alvoServe ? { qual, tenantId: m[2], alvo: m[3], venceu: parseInt(m[4], 36) <= agora.getTime() / 60_000 } : null;
}

/** "Só hoje, só este caso ou o assunto inteiro?" — só as que valem para este aviso (o caso já resolvido não tem o que calar). */
export function botoesDoQueCalar(a: { tenantId: string; tipo: string; caso: string | null; area: Area | null }, agora: Date): { id: string; titulo: string }[] {
  return [
    { id: botaoDeCalar('h', a.tenantId, a.tipo, agora), titulo: 'Só hoje' },
    ...(a.caso ? [{ id: botaoDeCalar('c', a.tenantId, a.caso, agora), titulo: 'Só este caso' }] : []),
    ...(a.area ? [{ id: botaoDeCalar('a', a.tenantId, String(AREAS.indexOf(a.area)), agora), titulo: 'O assunto inteiro' }] : []),
  ];
}
export function botoesDaArea(tenantId: string, area: Area, agora: Date): { id: string; titulo: string }[] {
  const alvo = String(AREAS.indexOf(area));
  return [
    { id: botaoDeCalar('s', tenantId, alvo, agora), titulo: 'Sim, pode parar' },
    { id: botaoDeCalar('n', tenantId, alvo, agora), titulo: 'Não, continua' },
  ];
}

export const TEXTOS_DE_CALAR = {
  confirmarArea: (area: string) => `Paro de mandar tudo de ${area} no seu WhatsApp? Continua na tela, e uma vez por mês eu lembro que está parado. O que é obrigatório chega do mesmo jeito.`,
  hoje: (titulo: string) => `Certo. Hoje não mando mais "${titulo}" aqui. Amanhã volta ao normal.`,
  caso: 'Certo. Não falo mais deste caso aqui. Ele continua na tela até se resolver.',
  area: (area: string) => `Certo. Não mando mais nada de ${area} aqui. Continua na tela, e é só dizer "volta a mandar ${area.toLowerCase()}" para eu voltar.`,
  continua: 'Certo. Continua como está.',
  venceu: 'Esse botão já venceu, e nada mudou. Diga de novo o que você não quer receber.',
  jaResolveu: 'Esse aviso já se resolveu, e não havia mais o que parar. Nada mudou.',
  obrigatorio: 'Este é um aviso obrigatório, e não dá para parar só ele. Responder PARAR AVISOS tira todos do seu WhatsApp, e o obrigatório passa a aparecer na tela do Regem.',
  semAcesso: 'Não consigo mudar isso agora: o seu acesso ao Mister mudou.',
} as const;
