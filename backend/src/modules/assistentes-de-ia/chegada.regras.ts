// QUEM CHEGOU POR UM ASSISTENTE (fase VI1). Um número por dia, por loja e por assistente, de uma lista FECHADA. Nada de pessoa, de pedido, de
// endereço de rede nem de aparelho: a página manda só o nome do assistente, e o servidor só aceita um desta lista.
//
// A página descobre o assistente em `frontend/src/lib/chegada-do-assistente.ts`, pela origem escrita no link (`utm_source`) e pelo endereço
// de onde a pessoa veio. O que não diz de onde veio não entra na conta. O Google não diz quando a visita veio do Modo IA: não está na lista.
// A lista dos dois lados é a mesma, e a conferência `check:assistentes` compara.

export const ASSISTENTES = ['chatgpt', 'muse', 'claude', 'gemini', 'copilot', 'perplexity'] as const;
export type Assistente = (typeof ASSISTENTES)[number];
export const NOME_DO_ASSISTENTE: Record<Assistente, string> = {
  chatgpt: 'ChatGPT', muse: 'Muse, da Meta', claude: 'Claude', gemini: 'Gemini', copilot: 'Copilot', perplexity: 'Perplexity',
};
export const ehAssistente = (v: unknown): v is Assistente => typeof v === 'string' && (ASSISTENTES as readonly string[]).includes(v);

/** O período que o cartão mostra. */
export const DIAS_DA_CONTA = 30;
