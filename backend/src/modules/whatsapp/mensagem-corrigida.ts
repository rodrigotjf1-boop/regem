/* eslint-disable @typescript-eslint/no-explicit-any */

// O CLIENTE CORRIGIU OU APAGOU UMA MENSAGEM (a noite de 26/12/2026 — ERR-2051). A Meta manda, na API oficial, um aviso próprio para
// cada coisa: `edit` (a mensagem com o texto novo, em `edit.message`, e o id da que mudou) e `revoke` (só o id da apagada). O Regem
// não lia nenhum dos dois: gravava a linha vazia e o atendente respondia "não consegui ler a sua mensagem" a quem só tinha
// consertado uma palavra — 13 correções, 4 apagadas e 2 avisos de troca de número em uma semana na loja-piloto.
//   https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/edit

/** O que não pede resposta: o cliente apagou uma mensagem, ou o WhatsApp avisou que o contato trocou de número. */
const AVISOS_SEM_FALA: Record<string, string> = {
  revoke: '🚫 (o cliente apagou uma mensagem)',
  system: '(aviso do WhatsApp sobre este contato)',
};

export function ehAvisoSemFala(tipo: unknown): boolean {
  return Object.prototype.hasOwnProperty.call(AVISOS_SEM_FALA, String(tipo ?? ''));
}

/** O texto novo da mensagem corrigida (a fala ou a legenda) e o id da que mudou. Sem texto legível, `texto` vazio. */
export function lerCorrecao(m: any): { originalId: string | null; texto: string } {
  const c = m?.edit?.message ?? {};
  const texto = c?.text?.body ?? ['image', 'video', 'document'].map((k) => c?.[k]?.caption).find((v) => typeof v === 'string') ?? '';
  return { originalId: String(m?.edit?.original_message_id ?? '').trim() || null, texto: String(texto).trim() };
}

/** Como a linha fica na conversa que a loja vê: a corrigida com o lápis, a apagada com o aviso; o resto, como veio. */
export function textoNaConversa(tipo: unknown, texto: string): string {
  const t = String(tipo ?? '');
  if (t === 'edit') return texto ? `✏️ ${texto}` : '';
  return AVISOS_SEM_FALA[t] ?? texto;
}

const soLetras = (s: unknown) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');

/** Só mudou acento, pontuação, espaço ou maiúscula: o atendente já entendeu a primeira — responder de novo repete a conversa. */
export function mudouSoAEscrita(antes: unknown, agora: unknown): boolean {
  const a = soLetras(antes);
  return !!a && a === soLetras(agora);
}

/** O que o atendente recebe: o texto novo, com o aviso de que é a correção de uma mensagem que ele pode já ter atendido. */
export function correcaoParaOAtendente(texto: string): string {
  return texto
    ? `[o cliente corrigiu uma mensagem que já tinha mandado — agora ela diz o que vem a seguir. Se isso não muda nada do que você já respondeu ou fez, não repita: diga em poucas palavras que entendeu]\n${texto}`
    : '[o cliente corrigiu uma mensagem que já tinha mandado, mas o texto novo não chegou até você: peça, em uma frase, para ele escrever de novo o que mudou]';
}
