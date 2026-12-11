// A ENTREGA DAS MENSAGENS DA LOJA NO WHATSAPP OFICIAL, NA TELA (11/12/2026 — ERR-1769): a Meta aceita o envio e só depois
// devolve a recusa pelo webhook, que o servidor grava no `status` da mensagem ("failed: 131047 Re-engagement message…").
// A caixa de conversas (Delivery › WhatsApp) e a conversa do caso (Atendimento) mostravam a bolha como enviada e o aviso
// "Cardápio enviado" — o dono mandou o cardápio ao próprio número fora das 24 h e nada chegou. Aqui ficam as duas regras:
// o motivo da recusa em português e o aviso ANTES de enviar, pela janela que a lista de conversas traz do servidor
// (`backend/src/modules/whatsapp/janela-de-atendimento.ts`, contada pelo relógio do banco).

const FORA_DAS_24H = 'o cliente não escreve há mais de 24 h — pela API oficial, só um modelo aprovado chega';

/** Os códigos de recusa da Meta que a loja encontra no dia a dia (a lista de erros da Cloud API), em português. */
const MOTIVOS: Record<string, string> = {
  '131047': FORA_DAS_24H,
  '470': FORA_DAS_24H, // o código antigo da mesma regra
  '131026': 'a Meta não conseguiu entregar (o número pode não ter WhatsApp ou o aplicativo está desatualizado)',
  '131049': 'a Meta segurou a mensagem (limite de mensagens de marketing para este cliente)',
  '131051': 'a Meta não aceita este tipo de mensagem',
  '131053': 'a Meta não aceitou o arquivo',
  '131056': 'mensagens demais para este cliente em pouco tempo — espere um pouco',
};

/** O `status` da mensagem da loja → o motivo da recusa em português; `null` quando não falhou. */
export function motivoDaFalha(status: unknown): string | null {
  const s = typeof status === 'string' ? status.trim() : '';
  if (!/^failed\b/i.test(s)) return null;
  const m = /^failed:\s*(\d+)\s*(.*)$/i.exec(s);
  if (!m) return 'a Meta não entregou';
  const conhecido = MOTIVOS[m[1]];
  if (conhecido) return conhecido;
  const detalhe = m[2].trim().slice(0, 80);
  return `a Meta recusou (código ${m[1]}${detalhe ? `: ${detalhe}` : ''})`;
}

/** A conversa como a lista do servidor traz: `janela` aberta/fechada/null e a última mensagem do cliente que ele viu. */
export type JanelaDaConversa = { janela?: unknown; ultimaEntrada?: unknown } | null | undefined;
type MensagemDaTela = { fromMe?: boolean; timestamp?: unknown };

/**
 * Fora da janela de 24 h: o servidor viu a conversa fechada e nenhuma mensagem do cliente chegou depois da que ele viu
 * (a lista se relê a cada 8 s; a conversa, a cada 4 s — quem acabou de escrever reabre a janela na hora). Só compara
 * datas do servidor: a hora deste computador não entra. Evolution e conversa nova (sem a janela): nunca avisa.
 */
export function foraDaJanela(conversa: JanelaDaConversa, msgs: readonly MensagemDaTela[]): boolean {
  if (conversa?.janela !== 'fechada') return false;
  const vista = Number(conversa.ultimaEntrada) || 0;
  return !msgs.some((m) => !m.fromMe && Number(m.timestamp) > vista);
}

/** O aviso acima do campo de escrever, fora da janela. */
export const AVISO_FORA_DA_JANELA =
  'O cliente não escreve há mais de 24 h. Pela API oficial do WhatsApp, mensagem, foto e cardápio só chegam depois que ele escrever de novo.';
