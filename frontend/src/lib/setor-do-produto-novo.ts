// O SETOR DO PRODUTO NOVO (pedido do dono, 24/12/2026: "ainda vou cadastrar produtos, deixe a opção dele default para quando
// houver novos cadastros ja fique com a config similar a dos novos"). Cadastros › Cardápio abre o produto novo com o "Setor de
// produção (KDS)" como os outros da mesma categoria estão — a pessoa vê e pode trocar. A régua é a mesma do servidor
// (`produto.service.ts › setorDosOutrosProdutos`, que vale para o produto criado sem o campo — planilha, Mister): o setor que a
// maioria dos produtos ativos da categoria usa, e "sem setor" também conta (a categoria das bebidas que não vão à cozinha continua
// sem setor); a categoria ainda sem produto segue a maioria da loja inteira. No empate, um setor vence o "sem setor" e, entre
// setores, o de menor id. O setor que não existe mais conta como "sem setor".
//
// Sem importação de propósito: o `check:setor-do-produto-novo` carrega este arquivo sozinho.

export type ProdutoComSetor = {
  ativo?: boolean | null;
  categoriaId?: string | null;
  setorProducaoId?: string | null;
};

/** O setor do produto novo; '' = sem setor. */
export function setorDoProdutoNovo(
  produtos: readonly ProdutoComSetor[],
  setoresQueExistem: readonly { id: string }[],
  categoriaId?: string | null,
): string {
  const existe = new Set(setoresQueExistem.map((s) => s.id));
  const ativos = produtos.filter((p) => p.ativo !== false);
  const daCategoria = categoriaId ? ativos.filter((p) => p.categoriaId === categoriaId) : [];
  const base = daCategoria.length ? daCategoria : ativos;
  const contagem = new Map<string, number>(); // '' = sem setor
  for (const p of base) {
    const s = p.setorProducaoId && existe.has(p.setorProducaoId) ? p.setorProducaoId : '';
    contagem.set(s, (contagem.get(s) ?? 0) + 1);
  }
  // No empate: um setor antes do "sem setor"; entre setores, o de menor id (a ordem do uuid no banco é a do texto em minúsculas).
  const venceNoEmpate = (a: string, b: string) => (a !== '' && b === '') || (a !== '' && b !== '' && a < b);
  let melhor: string | null = null;
  for (const [s, n] of contagem) {
    if (melhor === null) {
      melhor = s;
      continue;
    }
    const m = contagem.get(melhor) ?? 0;
    if (n > m || (n === m && venceNoEmpate(s, melhor))) melhor = s;
  }
  return melhor ?? '';
}
