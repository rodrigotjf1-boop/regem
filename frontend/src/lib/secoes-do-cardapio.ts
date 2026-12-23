// AS SEÇÕES DA VITRINE DO CARDÁPIO DIGITAL: os produtos sem categoria primeiro (sem título), depois cada categoria com produto,
// na ordem do cardápio. DES-R1-33 (auditoria de Desempenho, rodada 2): cada categoria percorria TODOS os produtos
// (`produtos.filter(...)` por categoria) — 40 categorias e 800 produtos davam 33.600 leituras do `categoriaId` a cada vez que o
// cardápio mudava. Agora os produtos se agrupam numa passagem só (800 leituras) e as seções saem na ordem das categorias.
// O resultado é o de antes, nos casos de borda também: categoria vazia não aparece; categoria repetida mostra os mesmos produtos
// nas duas seções; produto sem categoria ou com uma que não existe (órfão) vai para "Outros" ("Cardápio" quando a loja não tem
// categorias); o produto casa com a categoria pelo mesmo `===` de antes. Conferido por `scripts/check-desempenho-telas.mjs`.
// "Também aparece em" (mig 610): o produto com `categoriasExtras` entra também na seção de cada uma delas, na mesma ordem dos
// produtos — o mesmo produto (mesmo id) nas duas seções; o carrinho e o pedido são dele.

/* eslint-disable @typescript-eslint/no-explicit-any */
export type SecaoDoCardapio = { id: string; nome: string; descricao: string | null; imagemRef: string | null; itens: any[] };

export function secoesDoCardapio(categorias: any[], produtos: any[]): SecaoDoCardapio[] {
  const ids = new Set(categorias.map((c) => c.id));
  const soltos: any[] = [];
  const porCategoria = new Map<unknown, any[]>();
  const porNaSecao = (cat: unknown, p: any) => {
    const grupo = porCategoria.get(cat);
    if (grupo) grupo.push(p);
    else porCategoria.set(cat, [p]);
  };
  for (const p of produtos) {
    const cat = p.categoriaId;
    if (!cat || !ids.has(cat)) soltos.push(p);
    if (cat === cat) porNaSecao(cat, p); // NaN: o `===` de antes nunca casava (o Map casaria)
    // "Também aparece em" (mig 610): o MESMO produto também na seção de cada categoria extra aberta que o menu manda
    // (`categoriasExtras`). Só nas categorias do cardápio — extra que não está nele não vira "Outros".
    const extras = p.categoriasExtras;
    if (Array.isArray(extras)) extras.forEach((c, i) => c !== cat && ids.has(c) && extras.indexOf(c) === i && porNaSecao(c, p));
  }
  const lista: SecaoDoCardapio[] = [];
  for (const c of categorias) {
    const itens = porCategoria.get(c.id);
    if (itens?.length) lista.push({ id: String(c.id), nome: String(c.nome ?? ''), descricao: c.descricao ?? null, imagemRef: c.imagemRef ?? null, itens });
  }
  return soltos.length ? [{ id: '_outros', nome: categorias.length ? 'Outros' : 'Cardápio', descricao: null, imagemRef: null, itens: soltos }, ...lista] : lista;
}
