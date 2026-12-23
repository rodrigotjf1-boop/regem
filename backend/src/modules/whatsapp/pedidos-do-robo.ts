// OS PEDIDOS DO CLIENTE PARA O ROBÔ ("cadê meu pedido") — a rota já traz do mais novo ao mais velho; aqui cada um ganha
// a posição, a marca do mais recente e a hora em São Paulo. No teste de 29/10/2026 o robô respondeu "pedido 10" numa
// pergunta e "pedido 64" na outra: com a lista sem marca, cada resposta escolheu um. Só acrescenta campos — o robô
// antigo do n8n lê a mesma rota.

/** "29/10 21:43" (horário de São Paulo), ou null. */
export function horaDoPedido(v: unknown): string | null {
  if (v == null || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v));
  if (Number.isNaN(d.getTime())) return null;
  return d
    .toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
    .replace(',', '');
}

/** Os pedidos na ordem em que chegaram (o mais novo primeiro), com `ordem`, `maisRecente` e `criadoEmTexto`. */
export function pedidosParaORobo<T extends { criadoEm?: unknown }>(
  pedidos: T[],
): (T & { ordem: number; maisRecente: boolean; criadoEmTexto: string | null })[] {
  return pedidos.map((p, i) => ({ ...p, ordem: i + 1, maisRecente: i === 0, criadoEmTexto: horaDoPedido(p.criadoEm) }));
}

/**
 * De onde o cliente fez o pedido, como ELE conhece (vai ao atendente como `pediuPor`). Noite de 22/12/2026 (ERR-1893): sem a
 * origem, o atendente chamava de "pedido 19" (a senha do dia) o pedido que o cliente conhecia pelo código do Anota Aí, e dizia
 * que o pedido do Anota Aí "foi pelo nosso cardápio".
 */
export function pediuPorDoCanal(canal: unknown): string {
  const c = String(canal ?? '').trim().toLowerCase();
  const nomes: Record<string, string> = {
    cardapio: 'o cardápio online da loja',
    'cardápio': 'o cardápio online da loja',
    n8n: 'o WhatsApp da loja',
    manual: 'a equipe da loja (pedido lançado na loja)',
    ifood: 'o iFood',
    '99food': 'a 99',
    keeta: 'o Keeta',
    rappi: 'o Rappi',
    anotaai: 'o Anota Aí',
    cardapio_web: 'o Cardápio Web',
    totem: 'o totem da loja',
    gogem: 'o totem da loja',
    balcao: 'o balcão da loja',
  };
  return nomes[c] ?? (c || 'a loja');
}

/**
 * O número que o cliente RECEBEU de onde pediu: o código do pedido — o do resumo e da página do cardápio online, o do iFood,
 * da 99 ou do Anota Aí —, sem o "#"; sem ele, a senha do dia. A senha (`numero`) é a organização da loja.
 */
export function numeroParaOCliente(p: { displayId?: unknown; numero?: unknown }): string | null {
  const codigo = String(p?.displayId ?? '').trim().replace(/^#+/, '');
  if (codigo) return codigo;
  const senha = String(p?.numero ?? '').trim();
  return senha || null;
}
