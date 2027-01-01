import { diasAtrasNaLoja, hojeNaLoja } from './hoje-na-loja';

// MISTER › PARA VOCÊ (AG2; protótipo `mockups/regem-mister-para-voce.html`, aprovado em 20/12/2026): os tipos do que o servidor
// responde em `/mister/para-voce` e as contas puras da tela. Quem decide o que espera, o que é obrigatório e o que cada botão
// faz é o servidor; aqui só se escreve.

export type SituacaoDoCartao = 'espera' | 'andamento' | 'feita' | 'guardado' | 'vencida';
/** 'ao_pin': o toque monta o pedido, e quem faz é o PIN, no cartão seguinte (os casos do Atendimento). */
export type NivelDoBotao = 'toque' | 'pin' | 'ao_pin' | 'conversa';

export type CartaoParaVoce = {
  id: string;
  // 'recado': a regra ou o lembrete que chegou com o Mister parado. 'plano': o pedido do próximo plano ao Liame (P55, mig 603), só do
  // presidente que pediu. 'conta': a cobrança segurada ou a conferir (Financeiro › Contas a pagar), quando não há outro cartão dela.
  fonte: 'aviso' | 'proposta' | 'documento' | 'sugestao' | 'recado' | 'plano' | 'conta';
  situacao: SituacaoDoCartao;
  tipo: string;
  area: string | null;
  unidadeId: string | null;
  loja: string | null;
  obrigatorio: boolean;
  titulo: string;
  porque: string | null;
  desde: string;
  /** Até quando responder: um instante ISO, ou só o dia ('AAAA-MM-DD'). */
  ate: string | null;
  semResposta: string | null;
  nota: string | null;
  botoes: { id: string; titulo: string; nivel: NivelDoBotao }[];
  podeCiente: boolean;
  podeAgoraNao: boolean;
  podeCalar: boolean;
  podeRefazer: boolean;
  perguntaSeFezFalta: boolean;
  /** Um link para fora (o plano pronto: "Abrir no Liame"); só o endereço que o servidor conferiu. */
  link?: { titulo: string; url: string };
};

export type ParaVoceLido = {
  nivel: string;
  nome: string;
  lidoEm: string;
  lojas: { id: string; nome: string }[];
  whatsapp: { ligado: boolean; pausadoEm: string | null };
  contagens: Record<SituacaoDoCartao, number>;
  areas: string[];
  itens: CartaoParaVoce[];
  cortado: boolean;
};

export type DetalheDoCartao = { cartao: CartaoParaVoce; porQue: string; caminho: { quando: string; texto: string }[] };
export type RespostaDoMister = { texto: string; botoes?: { id: string; titulo: string }[]; link?: { titulo: string; url: string } };

export type QuandoPodeFalar = {
  quieto: { das: string; as: string } | null;
  sugerido: { das: string; as: string };
  whatsapp: { ligado: boolean; pausadoEm: string | null };
  calados: { id: string; escopo: 'caso' | 'tipo' | 'area'; motivo: 'nao_mande' | 'agora_nao'; texto: string; ate: string | null; desde: string }[];
};

export type OQueOMisterFaz = {
  tarefas: { id: string; titulo: string; detalhe: string; ligado: boolean }[];
  obrigatorios: { texto: string; aQualquerHora: boolean }[];
  iaDoMesUsd: number;
  /** O mesmo valor em reais, pelo último dólar do Banco Central; null (ou ausente) sem nenhum lido. */
  iaDoMesReais?: number | null;
};

/** As situações da lista, na ordem da tela, com o que dizer quando cada uma está vazia. */
export const SITUACOES: { v: SituacaoDoCartao; rotulo: string }[] = [
  { v: 'espera', rotulo: 'Esperando você' },
  { v: 'andamento', rotulo: 'Em andamento' },
  { v: 'feita', rotulo: 'Feitas' },
  { v: 'guardado', rotulo: 'Só aqui' },
  { v: 'vencida', rotulo: 'Sem resposta' },
];

export const NIVEL_DO_BOTAO: Record<NivelDoBotao, string> = { toque: 'um toque', pin: 'pede o PIN', ao_pin: 'pede o PIN', conversa: 'continua na conversa' };

const soODia = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
const FUSO = 'America/Sao_Paulo';
export const horaDe = (d: Date) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: FUSO });

/** "hoje", "amanhã" ou "qui., 21/01" (com o ano, quando não é o de agora). O dia é o da loja. */
export function diaEscrito(dia: string, agora: Date = new Date()): string {
  const hoje = hojeNaLoja(agora);
  if (dia === hoje) return 'hoje';
  if (dia === diasAtrasNaLoja(-1, agora)) return 'amanhã';
  if (dia === diasAtrasNaLoja(1, agora)) return 'ontem';
  const semana = new Date(`${dia}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'short', timeZone: 'UTC' });
  return `${semana} ${dia.slice(8, 10)}/${dia.slice(5, 7)}${dia.slice(0, 4) === hoje.slice(0, 4) ? '' : `/${dia.slice(0, 4)}`}`;
}

/** Um instante por extenso, no fuso da loja: "hoje, às 21:05". */
export function instanteEscrito(iso: string | null | undefined, agora: Date = new Date()): string {
  const d = new Date(String(iso ?? ''));
  if (!iso || Number.isNaN(d.getTime())) return '—';
  return `${diaEscrito(hojeNaLoja(d), agora)}, às ${horaDe(d)}`;
}

/** "Responder até: …". O prazo que já passou é dito, nunca escondido. */
export function prazoEscrito(ate: string, agora: Date = new Date()): string {
  if (soODia(ate)) return `${diaEscrito(ate, agora)}${ate < hojeNaLoja(agora) ? ' (já passou)' : ''}`;
  const passou = new Date(ate).getTime() <= agora.getTime();
  return `${instanteEscrito(ate, agora)}${passou ? ' (já passou)' : ''}`;
}

/** "No último dia com folga" só existe com um dia marcado, e depois de amanhã (a mesma régua do servidor). */
export const temUltimoDia = (ate: string | null, agora: Date = new Date()): boolean => !!ate && soODia(ate) && ate > diasAtrasNaLoja(-1, agora);

/** Os asteriscos do negrito do WhatsApp não aparecem na tela. */
export const semNegrito = (t: string): string => t.replace(/\*([^*\n]+)\*/g, '$1');

/** A resposta cabe num aviso rápido: um texto curto, de uma linha, sem botão nem link. */
export function cabeNoAviso(respostas: RespostaDoMister[]): boolean {
  if (respostas.length !== 1) return false;
  const [r] = respostas;
  return !r.botoes?.length && !r.link && r.texto.length <= 140 && !r.texto.includes('\n');
}

/** O link da conversa no WhatsApp, pelo número que o servidor mostra ("+55 21 5555-0100"); null sem número. */
export function linkDaConversa(numero: string | null | undefined): string | null {
  const d = String(numero ?? '').replace(/\D+/g, '');
  return d.length >= 10 ? `https://wa.me/${d}` : null;
}

/** "Neste mês o Mister gastou cerca de R$ 6,98 da chave de IA da empresa" (em dólar só enquanto nenhum dólar foi lido). */
export function custoDoMes(usd: number, reais?: number | null): string {
  if (!(usd > 0)) return 'Neste mês o Mister ainda não gastou da chave de IA da empresa.';
  const [moeda, valor] = typeof reais === 'number' && reais > 0 ? ['R$', reais] : ['US$', usd];
  if (valor < 0.01) return `Neste mês o Mister gastou menos de ${moeda}\u00a00,01 da chave de IA da empresa; o resto está incluído no seu plano.`;
  const v = valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `Neste mês o Mister gastou cerca de ${moeda}\u00a0${v} da chave de IA da empresa; o resto está incluído no seu plano.`;
}

/** "5 esperando você" do Painel. */
export const esperandoVoce = (n: number): string => `${n > 99 ? '99+' : n} esperando você`;

/** O endereço de um cartão na API (`aviso:<uuid>`): os dois-pontos vão codificados. */
export const rotaDoItem = (id: string, acao = ''): string => `/mister/para-voce/itens/${encodeURIComponent(id)}${acao ? `/${acao}` : ''}`;
