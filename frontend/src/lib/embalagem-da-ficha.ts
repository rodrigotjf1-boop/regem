// Embalagem na ficha técnica — a MESMA regra do servidor (`backend/src/common/embalagem-da-ficha.ts`;
// mude os dois juntos — `scripts/check-embalagem.mjs` roda os mesmos casos nos dois arquivos).
//
// Cada linha da ficha é: ingrediente (entra em toda venda), embalagem do DELIVERY (`somenteDelivery`)
// ou embalagem do BALCÃO (`somenteBalcao`). A empresa diz, numa chave só, se usa a MESMA embalagem
// no balcão e no delivery: ligada, fica um cadastro só — o do delivery — valendo para as duas
// vendas, e a embalagem de balcão que houver fica guardada, sem contar.

/** Para que venda o custo está sendo calculado. `nenhum` = só os ingredientes. */
export type CanalDaFicha = 'balcao' | 'delivery' | 'nenhum';

export type LinhaDeCanal = { somenteDelivery?: boolean | null; somenteBalcao?: boolean | null };

/** A linha da ficha entra nesta venda? */
export function linhaEntra(linha: LinhaDeCanal, canal: CanalDaFicha, mesmaEmbalagem: boolean): boolean {
  if (linha.somenteDelivery) return canal === 'delivery' || (canal === 'balcao' && mesmaEmbalagem);
  if (linha.somenteBalcao) return canal === 'balcao' && !mesmaEmbalagem;
  return true;
}

// ─── O custo enquanto a pessoa digita (só a tela; a conta do servidor é `custoTotalFicha`, em `common/regras-negocio.ts`) ───

/** O custo de 1 unidade do rendimento de uma sub-receita em cada venda, como a lista de fichas devolve (`computarDois`). */
export type CustoDaSubReceita = { custoPorcao?: unknown; custoPorcaoDelivery?: unknown; custoPorcaoInsumos?: unknown };

/**
 * A sub-receita entra na ficha-mãe pelo custo dela NA MESMA VENDA (EST-R1-39 da auditoria do Estoque) — como o `custoTotalFicha`
 * do servidor, que desce na sub-receita com o mesmo canal. A tela usava o custo do balcão nas duas: a sub-receita com R$ 5 de
 * ingrediente e R$ 4 de embalagem do delivery aparecia R$ 5 (CMV 25%) também no delivery, onde o servidor conta R$ 9 (45%).
 * Resposta antiga do servidor (sem o custo do delivery ou o só dos ingredientes): o do balcão, como antes.
 */
export function custoDaSubReceitaNoCanal(sub: CustoDaSubReceita, canal: CanalDaFicha): number {
  const balcao = Number(sub.custoPorcao) || 0;
  if (canal === 'delivery') return sub.custoPorcaoDelivery != null ? Number(sub.custoPorcaoDelivery) || 0 : balcao;
  if (canal === 'nenhum') return sub.custoPorcaoInsumos != null ? Number(sub.custoPorcaoInsumos) || 0 : balcao;
  return balcao;
}

export type LinhaDeCusto = LinhaDeCanal & { quantidade?: unknown; fatorCorrecao?: unknown; custoUnitario?: unknown };

/**
 * O custo da linha numa venda: 0 se ela não entra (`linhaEntra`); senão quantidade × FC × o custo de 1 unidade — o da sub-receita
 * NESTA venda (× `fatorDaSub`, a unidade escolhida na linha → a do rendimento dela), ou o da própria linha.
 */
export function custoDaLinhaNoCanal(
  linha: LinhaDeCusto,
  canal: CanalDaFicha,
  mesmaEmbalagem: boolean,
  sub?: CustoDaSubReceita | null,
  fatorDaSub = 1,
): number {
  if (!linhaEntra(linha, canal, mesmaEmbalagem)) return 0;
  // A linha que a produção não consome (quantidade × fator ≤ 0) não entra no custo — a mesma régua de `custoTotalFicha` no servidor
  // (EST-R1-53). O fator vazio vale 1, como no salvar; o custo negativo vale zero ("sem custo").
  const consumida = (Number(linha.quantidade) || 0) * (Number(linha.fatorCorrecao) || 1);
  if (!(consumida > 0)) return 0;
  const unitario = sub ? custoDaSubReceitaNoCanal(sub, canal) * fatorDaSub : Number(linha.custoUnitario) > 0 ? Number(linha.custoUnitario) : 0;
  return consumida * unitario;
}

/** Número como a pessoa digitaria: sem os zeros que o banco devolve ("2.000" → "2", "1.250" → "1.25"). */
export function semZerosFinais(valor: unknown, vazio = ''): string {
  if (valor == null || valor === '') return vazio;
  const n = Number(valor);
  return Number.isFinite(n) ? String(n) : String(valor);
}
