// O RECADO DO CLIENTE À ENTREGA NA TELA DA LOJA (F2b da Q9 — `mockups/regem-chat-ponte-como-whatsapp.html`, vista "Na loja").
// O atendente do chat do iFood e da 99 grava o recado ("moro nos fundos", "quer falar com quem está levando") quando não há
// entregador marcado no Regem — hoje é sempre assim: a loja despacha pela Eclética (CH-4). O Painel do Delivery mostra o
// recado no pedido, com o som e o "Visto"; o "Quem leva?" mostra o dos pedidos escolhidos. Sem React: as regras se testam.

export type RecadoNaLoja = {
  id: string;
  pedidoId: string;
  /** O número do pedido no app (o código do iFood ou da 99). */
  numero: string | null;
  canal: string;
  texto: string;
  querFalar: boolean;
  /** Instante (ISO). */
  criadoEm: string;
};

/** Os recados de cada pedido, o mais antigo primeiro (a ordem em que o cliente falou). */
export function recadosPorPedido(recados: readonly RecadoNaLoja[]): Map<string, RecadoNaLoja[]> {
  const m = new Map<string, RecadoNaLoja[]>();
  for (const r of recados) {
    const l = m.get(r.pedidoId);
    if (l) l.push(r);
    else m.set(r.pedidoId, [r]);
  }
  for (const l of m.values()) l.sort((a, b) => a.criadoEm.localeCompare(b.criadoEm) || a.id.localeCompare(b.id));
  return m;
}

/**
 * O que a leitura nova traz de recado que a tela ainda não tinha visto: é o que toca o som. A primeira leitura (ao abrir o
 * Painel, `jaConhecidos = null`) não toca — os recados já estavam lá. O conjunto devolvido é o da lista de agora: o recado que
 * saiu (Visto, pedido fora da tela) não volta — o id é novo a cada recado —, então o conjunto não cresce sem fim.
 */
export function recadosNovos(
  jaConhecidos: ReadonlySet<string> | null,
  recados: readonly RecadoNaLoja[],
): { novos: RecadoNaLoja[]; conhecidos: Set<string> } {
  const novos = jaConhecidos ? recados.filter((r) => !jaConhecidos.has(r.id)) : [];
  return { novos, conhecidos: new Set(recados.map((r) => r.id)) };
}

/**
 * A leitura que falhou (`lido: false`) não apaga o que a tela mostra: guarda a última lista (V37 — "não li" não é "vazio").
 * A lida tira só os que a nuvem não devolveu mais (alguém marcou "Visto", o pedido saiu da tela).
 */
export function recadosDepoisDaLeitura(
  anteriores: readonly RecadoNaLoja[],
  leitura: { lido: boolean; recados?: readonly RecadoNaLoja[] | null } | null,
): { recados: RecadoNaLoja[]; naoLidos: boolean } {
  if (!leitura || !leitura.lido || !Array.isArray(leitura.recados)) return { recados: [...anteriores], naoLidos: true };
  return { recados: [...leitura.recados], naoLidos: false };
}

/** Os recados de vários pedidos (o "Quem leva?"), na ordem dos pedidos. */
export function recadosDosPedidos(recados: readonly RecadoNaLoja[], pedidoIds: readonly string[]): RecadoNaLoja[] {
  const por = recadosPorPedido(recados);
  return pedidoIds.flatMap((id) => por.get(id) ?? []);
}
