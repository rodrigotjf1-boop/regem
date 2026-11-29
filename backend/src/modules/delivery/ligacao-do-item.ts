/**
 * A quem o item do canal se liga no aceite (V57): pelo CÓDIGO do produto, depois pelo código de uma VARIAÇÃO, depois pelo NOME
 * igual. O código PDV do produto é o mesmo que os canais mandam; a variação existe para o marketplace que vende cada tamanho
 * como um SKU próprio ("Coca 500ml" × "Coca 1L").
 *
 * Antes a variação vinha PRIMEIRO (INT-R1-07): com o produto A no código PDV1 e uma variação do produto B também no PDV1, o
 * pedido que trazia o código e o nome exatos de A virava B — na comanda, no KDS, na ficha que baixa e no relatório. Agora o
 * código do produto vence; a variação só liga quando nenhum produto tem aquele código e UMA variação só o tem. Código repetido
 * em duas variações é ambíguo: não liga por código (o nome ainda pode ligar), e quem chama registra o conflito.
 * Os escritores (cadastro do produto) recusam código de variação repetido daqui para a frente.
 */
export type VariacaoDoCodigo = { id: string; produtoId: string; codigo: string | null };

export type ItemDoCanal = { produtoId?: string | null; variacaoId?: string | null; codigo?: string | null; descricao?: string | null };

export type LigacaoDoItem = {
  produtoId: string | null;
  variacaoId: string | null;
  /** Código que existia em mais de uma variação e por isso não ligou (para o log da loja). */
  codigoAmbiguo?: string;
};

/** As variações agrupadas pelo código (um código pode estar em mais de uma — é o caso ambíguo). */
export function variacoesPorCodigo(variacoes: VariacaoDoCodigo[]): Map<string, VariacaoDoCodigo[]> {
  const m = new Map<string, VariacaoDoCodigo[]>();
  for (const v of variacoes) {
    const c = String(v.codigo ?? '').trim();
    if (!c) continue;
    const l = m.get(c) ?? [];
    if (!l.some((x) => x.id === v.id)) l.push(v);
    m.set(c, l);
  }
  return m;
}

export function ligarItemDoCanal(
  it: ItemDoCanal,
  porCodigoDoProduto: Map<string, string>,
  porCodigoDaVariacao: Map<string, VariacaoDoCodigo[]>,
  porNome: Map<string, string>,
): LigacaoDoItem {
  const codigo = String(it.codigo ?? '').trim();
  // Origem interna (nosso cardápio, pedido manual) já traz o produto e a variação escolhidos. Sem a variação, vale a do
  // código só se ela for DESTE produto (como antes).
  if (it.produtoId) {
    if (it.variacaoId) return { produtoId: it.produtoId, variacaoId: it.variacaoId };
    const doProduto = (porCodigoDaVariacao.get(codigo) ?? []).filter((v) => v.produtoId === it.produtoId);
    return { produtoId: it.produtoId, variacaoId: doProduto.length === 1 ? doProduto[0].id : null };
  }
  const nome = String(it.descricao ?? '').trim().toLowerCase();
  const peloNome = (nome && porNome.get(nome)) || null;
  if (codigo) {
    const produto = porCodigoDoProduto.get(codigo);
    if (produto) return { produtoId: produto, variacaoId: null };
    const vs = porCodigoDaVariacao.get(codigo) ?? [];
    if (vs.length === 1) return { produtoId: vs[0].produtoId, variacaoId: vs[0].id };
    if (vs.length > 1) return { produtoId: peloNome, variacaoId: null, codigoAmbiguo: codigo };
  }
  return { produtoId: peloNome, variacaoId: null };
}
