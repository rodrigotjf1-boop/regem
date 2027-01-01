// A BUSCA DA GAVETA MOVIMENTAÇÕES no servidor (EST-R1-103, auditoria do Estoque R1, 06/12/2026): a tela filtrava só as linhas
// que já tinham chegado (a 1ª página de 100) — o documento da 101ª dizia "Nada com essa busca". Agora a busca é aplicada ANTES
// da página, com a contagem dela. Função pura, sem import: o `check:movimentacoes` do frontend a carrega e confere que o título
// é o MESMO que a tela mostra (`tituloDaLinha` de `frontend/src/lib/movimentacoes.ts` — V74, uma régua só).

/** O título da linha — o mesmo da tela (`tituloDaLinha`): a origem decide (nota, contagem, produção, perda, à mão). */
export function tituloDoMovimento(tipo: string, origem: string): string {
  if (tipo === 'vendas') return 'Vendas do dia';
  if ((origem === 'compra_item' || origem === 'recebimento_item') && tipo === 'entrada')
    return origem === 'recebimento_item' ? 'Entrada pela nota' : 'Entrada pelo pedido';
  if (origem === 'contagem_item' && tipo === 'ajuste') return 'Ajuste da contagem';
  if (origem === 'saldo_contado' && tipo === 'ajuste') return 'Acerto pelo saldo contado';
  if (origem === 'producao') return tipo === 'entrada' ? 'Entrada pela produção' : 'Saída pela produção';
  if (origem === 'desperdicio') return 'Perda (desperdício)';
  if (origem === 'doacao') return 'Doação';
  if (tipo === 'entrada') return 'Entrada lançada à mão';
  if (tipo === 'saida') return 'Saída lançada à mão';
  return 'Ajuste lançado à mão';
}

/** Sem acento e em minúsculas: "Conferência" acha "conferencia" e o contrário. */
export function normalizarBusca(texto: string): string {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

/** O que a busca procura numa linha da gaveta: o título, o documento, o motivo, o motivo da correção e quem a liberou. */
export function textoDaBusca(l: {
  tipo: string;
  origem: string;
  documento?: string | null;
  motivo?: string | null;
  correcao?: { motivo?: string | null; liberadoPor?: string | null } | null;
}): string {
  return normalizarBusca(
    [tituloDoMovimento(l.tipo, l.origem), l.documento, l.motivo, l.correcao?.motivo, l.correcao?.liberadoPor].filter(Boolean).join(' '),
  );
}
