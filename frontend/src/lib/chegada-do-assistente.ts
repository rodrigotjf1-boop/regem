// QUEM CHEGOU POR UM ASSISTENTE DE IA (mig 655). A página do cardápio (`/c/…`) e a de links (`/l/…`) dizem ao servidor só o NOME do
// assistente, e só quando a origem está escrita: no link (`utm_source`) ou no endereço de onde a pessoa veio. Nada da pessoa, do aparelho
// nem do pedido sai daqui. O que não diz de onde veio não é contado.
//
// A lista é a mesma do servidor (`backend/src/modules/assistentes-de-ia/chegada.regras.ts`): o `npm run check:assistentes` compara.
// Funções puras, sem import.

export const ASSISTENTES = ['chatgpt', 'muse', 'claude', 'gemini', 'copilot', 'perplexity'] as const;
export type Assistente = (typeof ASSISTENTES)[number];

/** O endereço de cada um. Vale ele inteiro ou o que termina em ".<ele>": um parecido ("naochatgpt.com") não vale. */
const ENDERECOS: Record<Assistente, readonly string[]> = {
  chatgpt: ['chatgpt.com', 'chat.openai.com'],
  muse: ['meta.ai'],
  claude: ['claude.ai'],
  gemini: ['gemini.google.com'],
  copilot: ['copilot.microsoft.com'],
  perplexity: ['perplexity.ai'],
};

const doEndereco = (host: string): Assistente | null => ASSISTENTES.find((a) => ENDERECOS[a].some((e) => host === e || host.endsWith(`.${e}`))) ?? null;

/**
 * De qual assistente a pessoa chegou. O que está escrito no link vence: é o que o assistente pôs. O link com outra origem ("instagram") não é
 * de um assistente, mesmo que a página anterior seja a de um.
 */
export function assistenteDaChegada(busca: string, veioDe: string): Assistente | null {
  const escrita = (new URLSearchParams(busca).get('utm_source') ?? '').trim().toLowerCase();
  if (escrita) return ASSISTENTES.find((a) => a === escrita) ?? doEndereco(escrita);
  try {
    return doEndereco(new URL(veioDe).hostname.toLowerCase());
  } catch {
    return null; // sem página anterior, ou uma que o navegador não disse
  }
}
