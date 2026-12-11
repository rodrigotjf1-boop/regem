/* eslint-disable @typescript-eslint/no-explicit-any */

// AS MARCAS DE CACHE DA ANTHROPIC (prompt caching), comuns ao atendente e ao Mister.
//
// A doc oficial (platform.claude.com/docs/en/build-with-claude/prompt-caching, lida em 11/12/2026): até 4 marcas por
// pedido; a validade padrão é de 5 minutos e a de 1 hora sai com `ttl: '1h'`; "cache entries with longer TTL must appear
// before shorter TTLs" — a marca de 1 hora nunca vem depois de uma de 5 minutos. A gravação de 5 min custa 1,25× a entrada
// e a de 1 hora, 2× (`PRECOS_POR_MILHAO`); a leitura, 0,1×.

export type MensagemDaIa = { role: 'user' | 'assistant'; content: any };

/** A marca de 5 minutos (a padrão). */
export const MARCA_5_MIN = { type: 'ephemeral' } as const;
/** A marca de 1 hora: só no trecho que não muda entre as perguntas (as instruções), e sempre antes das de 5 minutos. */
export const MARCA_1_HORA = { type: 'ephemeral', ttl: '1h' } as const;

/**
 * A última mensagem com a marca de cache de 5 minutos (só ela — o máximo da API são 4 marcas e as instruções já usam uma).
 * Tira qualquer marca que as outras mensagens tragam: a marca anda junto com a conversa a cada volta do laço, e a volta
 * seguinte lê do cache o que a anterior gravou.
 */
export function comMarcaNaUltima(messages: MensagemDaIa[]): MensagemDaIa[] {
  return messages.map((m, i) => {
    const blocos = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : Array.isArray(m.content) ? m.content : [];
    const sem = blocos.map((b: any) => {
      if (!b || typeof b !== 'object' || !('cache_control' in b)) return b;
      const { cache_control: _fora, ...resto } = b;
      return resto;
    });
    if (i !== messages.length - 1 || !sem.length) return { role: m.role, content: sem.length ? sem : m.content };
    const ultimo = sem.length - 1;
    // Bloco de raciocínio não leva marca: a marca vai no último bloco que aceita (texto ou resultado de ferramenta).
    let alvo = ultimo;
    while (alvo >= 0 && (sem[alvo]?.type === 'thinking' || sem[alvo]?.type === 'redacted_thinking')) alvo--;
    if (alvo < 0) return { role: m.role, content: sem };
    return { role: m.role, content: sem.map((b: any, j: number) => (j === alvo ? { ...b, cache_control: MARCA_5_MIN } : b)) };
  });
}
