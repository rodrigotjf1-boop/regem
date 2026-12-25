// O PRÊMIO DA FIDELIDADE NA TELA DO CARDÁPIO (25/12/2026, ERR-1977 e ERR-1979): quanto ele tira do pedido, por que ainda não entrou e se
// o pedido soma ponto — antes de o cliente enviar, e com as MESMAS contas que o servidor cobra (V74).
//
// De onde veio: a tela zerava todos os trios da sacola com um prêmio que dá um, mostrava o desconto na entrega abaixo do pedido mínimo
// (o servidor não dava) e prometia pontos pelo valor do pedido ("35 pontos a caminho"), quando cada pedido soma UM.
//
// ⚠️ As contas são as de `backend/src/modules/fidelidade/premio-do-plano.ts` e `quem-conta-ponto.ts`: mudou lá, muda aqui — o
// `npm run check:premio-do-plano` roda as duas pontas com os mesmos casos.

/** O que o prêmio dá, como o servidor manda. */
export type PremioDoPlano = { recompensaTipo: string | null; recompensaValor?: unknown; recompensaProdutos?: unknown };

/** Uma linha da sacola, com o preço de uma unidade. `precoSemExtras`: sem os adicionais pagos (ausente = não tem). */
export type LinhaDoPremio = { produtoId: string; precoUnitario: number; quantidade: number; precoSemExtras?: number | null };

const centavos = (reais: unknown): number => {
  const n = Number(reais ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
const reais = (cent: number): number => Math.round(cent) / 100;
const parte = (cent: number, pct: number): number => Math.round((Math.round(cent) * pct) / 100);
const percentualDe = (p: PremioDoPlano): number => Math.min(100, Math.max(0, Number(p.recompensaValor) || 0));

/** Os produtos marcados no plano, sem repetir. Vazio quando o prêmio não é de produtos. */
export function produtosDoPremio(p: PremioDoPlano): string[] {
  if (p.recompensaTipo !== 'percentual_produtos' || !Array.isArray(p.recompensaProdutos)) return [];
  return [...new Set(p.recompensaProdutos.map((id) => String(id ?? '')))].filter(Boolean);
}

/** O prêmio é UM produto por conta da loja (100% em produtos selecionados)? */
export const ehProdutoDeGraca = (p: PremioDoPlano): boolean => p.recompensaTipo === 'percentual_produtos' && percentualDe(p) >= 100;

/**
 * Quanto o prêmio tira desta sacola. No produto de graça sai UM, o mais caro dos marcados, sem os adicionais pagos; `linha` é a
 * posição dele (`null` nos outros prêmios e quando nenhum marcado está na sacola).
 */
export function contaDoPremio(p: PremioDoPlano, itens: LinhaDoPremio[], subtotal: number): { desconto: number; linha: number | null } {
  const subtotalCent = centavos(subtotal);
  if (p.recompensaTipo === 'valor_fixo') return { desconto: reais(Math.min(subtotalCent, centavos(p.recompensaValor))), linha: null };
  if (p.recompensaTipo !== 'percentual_produtos') return { desconto: reais(parte(subtotalCent, percentualDe(p))), linha: null };

  const marcados = new Set(produtosDoPremio(p));
  if (!ehProdutoDeGraca(p)) {
    const base = itens
      .filter((i) => marcados.has(i.produtoId))
      .reduce((soma, i) => soma + Math.round(centavos(i.precoUnitario) * (Number(i.quantidade) || 0)), 0);
    return { desconto: reais(parte(base, percentualDe(p))), linha: null };
  }
  let maior = 0;
  let linha: number | null = null;
  itens.forEach((i, n) => {
    if (!marcados.has(i.produtoId)) return;
    const comExtras = centavos(i.precoUnitario);
    const semExtras = i.precoSemExtras == null ? comExtras : Math.min(comExtras, centavos(i.precoSemExtras));
    const cent = Math.round(semExtras * Math.min(1, Math.max(0, Number(i.quantidade) || 0)));
    if (cent > maior) {
      maior = cent;
      linha = n;
    }
  });
  return { desconto: reais(maior), linha };
}

export type SituacaoDoPremio = {
  /** Quanto o prêmio tira deste pedido, em reais. */
  desconto: number;
  /** Qual linha da sacola sai por conta da loja (só no produto de graça). */
  linha: number | null;
  /**
   * Por que ele ainda não entrou: `produto` = nenhum produto dele na sacola; `minimo` = a entrega está abaixo do pedido mínimo (com
   * quanto falta em itens). `null` = entrou, ou não há o que esperar.
   */
  espera: { motivo: 'produto' } | { motivo: 'minimo'; minimo: number; falta: number } | null;
};

/** O prêmio nesta sacola. `minimoNaEntrega`: o pedido mínimo da loja quando o pedido é entrega (na retirada o prêmio não pede mínimo). */
export function situacaoDoPremio(p: PremioDoPlano, itens: LinhaDoPremio[], subtotal: number, minimoNaEntrega: number | null): SituacaoDoPremio {
  const conta = contaDoPremio(p, itens, subtotal);
  if (conta.desconto <= 0) return { desconto: 0, linha: null, espera: produtosDoPremio(p).length ? { motivo: 'produto' } : null };
  const faltaCent = centavos(minimoNaEntrega) - centavos(subtotal);
  if (minimoNaEntrega != null && faltaCent > 0) {
    return { desconto: 0, linha: null, espera: { motivo: 'minimo', minimo: reais(centavos(minimoNaEntrega)), falta: reais(faltaCent) } };
  }
  return { ...conta, espera: null };
}

/** A sacola como a conta do prêmio a lê: o preço de uma unidade, com e sem os adicionais pagos. */
export const linhasDoPremio = (sacola: { produtoId: string; preco: number; precoSemExtras?: number; qtd: number }[]): LinhaDoPremio[] =>
  sacola.map((i) => ({ produtoId: i.produtoId, precoUnitario: i.preco, quantidade: i.qtd, precoSemExtras: i.precoSemExtras ?? null }));

const NO_PROXIMO = ' no próximo pedido';
/** O prêmio dito na hora de usar: sem o "no próximo pedido", que é o de agora. */
export const premioNestePedido = (recompensa: string): string =>
  recompensa.endsWith(NO_PROXIMO) ? recompensa.slice(0, -NO_PROXIMO.length) : recompensa;

/** O que o plano pede para o pedido contar ponto, como o servidor manda (`planos[].pontua`). */
export type QuemPontua = { tipo: string; ids?: string[] | null };

/** O pedido com estes produtos conta ponto neste plano? Cada pedido que conta soma UM ponto, seja qual for o valor. */
export function contaNoPlano(pontua: QuemPontua, itens: { produtoId: string; categoriaId?: string | null }[]): boolean {
  if (pontua.tipo === 'qualquer') return true;
  const alvos = new Set(pontua.ids ?? []);
  return itens.some((i) => alvos.has(String(pontua.tipo === 'categoria' ? (i.categoriaId ?? '') : i.produtoId)));
}

/** O plano que a tela mostra ao cliente e o que o pedido de agora faz nele. */
export type PontoDoPedido = {
  id: string;
  nome: string;
  recompensa: string;
  meta: number;
  /** O saldo do cliente; `null` = ele não se identificou (ou a leitura falhou). */
  pontos: number | null;
  pontua: QuemPontua | null;
  /**
   * `soma` = este pedido soma um ponto; `itens` = falta na sacola um item que conte; `intervalo` = ele pontuou há pouco, e os pedidos
   * voltam a somar em `voltaEm`; `null` = não se sabe (a tela diz a regra, sem prometer o ponto).
   */
  situacao: 'soma' | 'itens' | 'intervalo' | null;
  voltaEm: string | null;
};

type PlanoNaTela = { id: string; nome?: string | null; recompensa?: string | null; pontosMeta?: unknown; pontos?: unknown; ativo?: boolean; pontua?: QuemPontua | null };

/**
 * O ponto deste pedido. `planos`: os da loja (`/promos`), com o que faz o pedido contar; `cliente`: o saldo dele (`/pontos`), que traz
 * `proximoPontoEm` quando o servidor reconheceu o telefone. Com mais de um plano, o que conta com a sacola de agora.
 */
export function pontoDoPedido(
  planos: PlanoNaTela[],
  cliente: { planos?: PlanoNaTela[] | null; proximoPontoEm?: string | null } | null | undefined,
  itens: { produtoId: string; categoriaId?: string | null }[],
  agora: Date,
): PontoDoPedido | null {
  const identificado = !!cliente && cliente.proximoPontoEm !== undefined;
  const dele = identificado ? (cliente.planos ?? []) : [];
  const validos = (planos.length ? planos : dele.filter((p) => p.ativo !== false)).filter((p) => Number(p.pontosMeta) > 0);
  const conta = (p: PlanoNaTela): boolean | null => (p.pontua ? contaNoPlano(p.pontua, itens) : null);
  const plano = validos.find((p) => conta(p)) ?? validos[0];
  if (!plano) return null;

  const contou = conta(plano);
  const volta = (identificado && cliente.proximoPontoEm) || null;
  const voltaEm = volta && new Date(volta).getTime() > agora.getTime() ? volta : null;
  return {
    id: plano.id,
    nome: String(plano.nome ?? ''),
    recompensa: String(plano.recompensa ?? ''),
    meta: Number(plano.pontosMeta),
    pontos: identificado ? Number(dele.find((p) => p.id === plano.id)?.pontos) || 0 : null,
    pontua: plano.pontua ?? null,
    situacao: contou === false ? 'itens' : !identificado || contou === null ? null : voltaEm ? 'intervalo' : 'soma',
    voltaEm,
  };
}

const ou = (nomes: string[]): string => (nomes.length > 1 ? `${nomes.slice(0, -1).join(', ')} ou ${nomes[nomes.length - 1]}` : nomes[0]);

/** O que o pedido precisa ter para contar ponto, com os nomes do cardápio: "um item de Combos ou Trios". `null` = qualquer pedido conta. */
export function itemQuePontua(
  pontua: QuemPontua | null | undefined,
  categorias: { id: string; nome: string }[],
  produtos: { id: string; nome: string }[],
): string | null {
  if (pontua?.tipo === 'qualquer') return null;
  const alvos = new Set(pontua?.ids ?? []);
  const porCategoria = pontua?.tipo === 'categoria';
  const nomes = (porCategoria ? categorias : produtos).filter((x) => alvos.has(x.id)).map((x) => x.nome);
  // A categoria pode estar fora do cardápio agora (horário dela): sem o nome, a regra continua dita.
  if (!nomes.length) return 'um dos itens do plano';
  const ditos = nomes.length > 4 ? [...nomes.slice(0, 3), porCategoria ? 'outra categoria do plano' : 'outro produto do plano'] : nomes;
  return porCategoria ? `um item de ${ou(ditos)}` : ou(ditos);
}

/** "Cada pedido soma 1 ponto", "Cada pedido com um item de Combos soma 1 ponto". */
export const regraDoPonto = (item: string | null): string => `Cada pedido${item ? ` com ${item}` : ''} soma 1 ponto`;

/** O nome do plano num título. A loja escreve o que quiser nele; a frase com a regra inteira não é título: vira "Fidelidade". */
export function nomeDoPlano(nome: unknown): string {
  const n = String(nome ?? '').trim();
  return n && n.length <= 40 ? n : 'Fidelidade';
}

/** "1 ponto", "2 pontos". */
export const emPontos = (n: number): string => `${n} ${n === 1 ? 'ponto' : 'pontos'}`;
/** "Falta 1 ponto", "Faltam 2 pontos". */
export const faltamPontos = (n: number): string => `${n === 1 ? 'Falta' : 'Faltam'} ${emPontos(n)}`;
