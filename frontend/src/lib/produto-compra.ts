// Nome comercial e marcas do produto do estoque (mig 311).
//
// O `nome` do produto é o da ficha técnica, da contagem e dos relatórios ("Fatia de queijo
// cheddar"). Na COMPRA aparece o nome comercial — como o produto é comprado ("Barra de queijo
// cheddar fatiado") — e, quando o produto tem duas ou mais marcas, quem gera a lista escolhe uma.
// O estoque, o custo e a ficha continuam um só: a marca só acompanha o pedido.
//
// As regras daqui espelham as do servidor (`estoque/produto-nome.ts` e `compras.service.ts`): a
// tela só não oferece o que ele recusaria.

type ComNome = { nome?: string | null; nomeComercial?: string | null } | null | undefined;
type ComMarcas = { marcas?: unknown } | null | undefined;

export const MARCAS_MAX = 20;
export const MARCA_MAX = 60;

const limpo = (t: unknown): string => (typeof t === 'string' ? t.replace(/\s+/g, ' ').trim() : '');

/** Chave de comparação, a mesma do servidor: sem acento, minúscula, pontuação vira espaço. */
export function chaveDaMarca(t: unknown): string {
  return limpo(t)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** O nome que aparece na compra: o comercial, quando o produto tem; senão o nome do produto. */
export function nomeDeCompra(i: ComNome): string {
  return limpo(i?.nomeComercial) || limpo(i?.nome);
}

/** O nome do produto (o da ficha), para vir embaixo do comercial — só quando os dois diferem. */
export function nomeDeApoio(i: ComNome): string {
  const comercial = limpo(i?.nomeComercial);
  const nome = limpo(i?.nome);
  return comercial && chaveDaMarca(comercial) !== chaveDaMarca(nome) ? nome : '';
}

/** As marcas cadastradas do produto (lista limpa; produto antigo, sem o campo, não tem nenhuma). */
export function marcasDe(i: ComMarcas): string[] {
  return Array.isArray(i?.marcas) ? (i!.marcas as unknown[]).map(limpo).filter(Boolean) : [];
}

/** Acrescenta uma marca digitada: sem vazia, sem repetida ("Marca Alfa" = "marca alfa") e no limite. */
export function juntarMarca(lista: string[], nova: string): string[] {
  const nome = limpo(nova).slice(0, MARCA_MAX).trim();
  const chave = chaveDaMarca(nome);
  if (!chave || lista.length >= MARCAS_MAX || lista.some((m) => chaveDaMarca(m) === chave)) return lista;
  return [...lista, nome];
}

/**
 * A marca que vale para a linha da compra: sem marca cadastrada, nenhuma; com uma só, ela; com
 * duas ou mais, a escolhida — se for uma das cadastradas. '' = ainda falta escolher (ou não há).
 */
export function marcaDaLinha(marcas: string[], escolhida?: string | null): string {
  if (!marcas.length) return '';
  if (marcas.length === 1) return marcas[0];
  const chave = chaveDaMarca(escolhida);
  return (chave && marcas.find((m) => chaveDaMarca(m) === chave)) || '';
}

/** Produto com duas ou mais marcas e nenhuma escolhida: o servidor recusa a lista. */
export function faltaMarca(marcas: string[], escolhida?: string | null): boolean {
  return marcas.length >= 2 && !marcaDaLinha(marcas, escolhida);
}

/** Onde a busca procura: nome do produto, nome comercial e marcas. */
export function textoDeBusca(i: (ComNome & ComMarcas) | null | undefined): string {
  return [limpo(i?.nome), limpo(i?.nomeComercial), ...marcasDe(i)].filter(Boolean).join(' ');
}

/** Marcas já usadas em outros produtos (sugestões do cadastro), sem repetir, em ordem alfabética. */
export function marcasConhecidas(itens: ComMarcas[]): string[] {
  const vistas = new Map<string, string>();
  for (const i of itens) for (const m of marcasDe(i)) if (!vistas.has(chaveDaMarca(m))) vistas.set(chaveDaMarca(m), m);
  return [...vistas.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/** As marcas que podem ser a 2ª opção do pedido: as do produto, menos a 1ª. */
export function outrasMarcas(marcas: string[], primeira?: string | null): string[] {
  const chave = chaveDaMarca(primeira);
  return marcas.filter((m) => chaveDaMarca(m) !== chave);
}

/**
 * A 2ª opção de marca que vale para a linha da compra ("se faltar a 1ª, pode vir esta"): só em
 * produto com duas ou mais marcas, com a 1ª já escolhida, e diferente dela. '' = sem 2ª opção.
 */
export function segundaMarcaDaLinha(marcas: string[], primeira?: string | null, segunda?: string | null): string {
  if (marcas.length < 2 || !marcaDaLinha(marcas, primeira)) return '';
  const chave = chaveDaMarca(segunda);
  return (chave && outrasMarcas(marcas, primeira).find((m) => chaveDaMarca(m) === chave)) || '';
}

/** Quanto faltou do pedido: 0 quando veio tudo ou a mais. Tira a sujeira da conta (10 − 9,7 = 0,3). */
export function quantoFaltou(pedida: unknown, recebida: unknown): number {
  const falta = Math.round(((Number(pedida) || 0) - (Number(recebida) || 0)) * 1e6) / 1e6;
  return falta > 0 ? falta : 0;
}

/** O que foi pedido, em texto: "Marca: Alfa · 2ª opção: Beta". '' quando o item não tem marca. */
export function textoDaMarcaPedida(i: { marca?: string | null; marcaAlternativa?: string | null } | null | undefined): string {
  const marca = limpo(i?.marca);
  const segunda = limpo(i?.marcaAlternativa);
  return [marca ? `Marca: ${marca}` : '', segunda ? `2ª opção: ${segunda}` : ''].filter(Boolean).join(' · ');
}

// ── Contagem por marca (mig 312) ────────────────────────────────────────────────────────────
// O produto com duas ou mais marcas é contado marca a marca; a SOMA é o contado do produto e é ela
// que ajusta o estoque, que continua um só. O servidor confere a mesma soma.

const quantidade = (v: unknown): number => Math.max(0, Number(v) || 0);

/** A soma do que foi digitado nas marcas; `null` enquanto nenhuma foi preenchida (produto não contado). */
export function somaPorMarca(marcas: string[], valores: Record<string, string> | null | undefined): number | null {
  if (!valores || !marcas.some((m) => (valores[m] ?? '') !== '')) return null;
  return Math.round(marcas.reduce((s, m) => s + quantidade(valores[m]), 0) * 1e6) / 1e6;
}

/** O detalhe que vai para o servidor: todas as marcas do produto — a que ficou em branco conta 0. */
export function porMarcaParaEnviar(marcas: string[], valores: Record<string, string> | null | undefined): { marca: string; quantidade: number }[] {
  return marcas.map((m) => ({ marca: m, quantidade: quantidade(valores?.[m]) }));
}

/** O detalhe gravado, em texto: "Marca Alfa 4 · Marca Beta 2". */
export function textoPorMarca(porMarca: Record<string, number> | null | undefined, formato: (n: number) => string = String): string {
  return Object.entries(porMarca ?? {}).map(([m, q]) => `${m} ${formato(Number(q))}`).join(' · ');
}

// ── A prévia do pedido (10/10/2026) ─────────────────────────────────────────────────────────
// O que a pessoa já marcou ao montar o pedido, na ordem em que marcou — é o que a prévia ao lado
// mostra, com a quantidade, a marca, a 2ª opção e o valor estimado de cada linha.

export type LinhaDoPedido = {
  id: string;
  /** O nome que aparece na compra (o comercial, quando há). */
  titulo: string;
  quantidade: number;
  unidade: string;
  marca: string;
  segunda: string;
  /** Produto com duas ou mais marcas e nenhuma escolhida ainda. */
  faltaMarca: boolean;
  /** Quantidade × custo informado (0 quando falta um dos dois). */
  valor: number;
};
type LinhaMarcada = { quantidade?: string; custoUnitario?: string; marca?: string; marcaAlternativa?: string };

export function linhasDoPedido(
  itens: ({ id: string; unidadeLista?: string | null; unidadeMedida?: string | null } & ComNome & ComMarcas)[],
  escolha: Record<string, LinhaMarcada>,
): LinhaDoPedido[] {
  const porId = new Map(itens.map((i) => [i.id, i]));
  const linhas: LinhaDoPedido[] = [];
  for (const [id, l] of Object.entries(escolha)) {
    const i = porId.get(id);
    if (!i) continue; // produto que saiu da lista (excluído em outra aba) não entra no pedido
    const marcas = marcasDe(i);
    const marca = marcaDaLinha(marcas, l.marca);
    const quantidade = Math.max(0, Number(l.quantidade) || 0);
    linhas.push({
      id,
      titulo: nomeDeCompra(i),
      quantidade,
      unidade: limpo(i?.unidadeLista) || limpo(i?.unidadeMedida),
      marca,
      segunda: segundaMarcaDaLinha(marcas, marca, l.marcaAlternativa),
      faltaMarca: faltaMarca(marcas, l.marca),
      valor: Math.round(quantidade * Math.max(0, Number(l.custoUnitario) || 0) * 100) / 100,
    });
  }
  return linhas;
}

/**
 * "Duplicar" em Estoque › Produtos (pedido do dono, 27/11/2026: "auxiliar cadastros novos de um mesmo produto, porém de
 * outra marca"): a gaveta abre como produto NOVO (sem id), com o nome "(cópia)" para trocar, as marcas em branco e o resto
 * igual (categoria, unidade, conversões, fornecedores, setores, mínimo, validade). Ficam de fora o que é do produto de
 * origem: a ficha técnica ligada, o custo e o mínimo por loja. O saldo começa do zero, como todo produto novo. Os alérgenos e o
 * álcool passam sem a conferência, porque o rótulo da outra marca ninguém olhou: `rotuloDaCopia` (`lib/rotulo-do-insumo.ts`).
 */
export function copiaParaDuplicar<T extends Record<string, any>>(i: T): T {
  const nome = String(i?.nome ?? '').trim();
  return {
    ...i,
    id: undefined,
    nome: nome ? `${nome} (cópia)`.slice(0, 120) : '',
    marcas: [],
    marca: null,
    fichaId: null,
    fichaNome: null,
    custoMedio: undefined,
    custoFicha: undefined,
    minimoPorLoja: undefined,
    minimoDaLoja: undefined,
  };
}
