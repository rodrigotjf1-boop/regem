// O TOTAL DA VENDA EM CENTAVOS — UMA regra só (FIN-R2-07, auditoria do Financeiro, rodada 2, 29/11/2026).
//
// Antes, cada caminho fazia a conta em número de ponto flutuante e arredondava do seu jeito: a tela do balcão usava
// `toFixed(2)` (R$ 10,95 + 10% = 12,044999… → R$ 12,04, troco de R$ 7,96 para R$ 20), o servidor do balcão usava
// `Math.round(x * 100)` (R$ 12,05 no caixa), a comanda do salão gravava R$ 12,04 e o acerto do garçom R$ 12,05, e 500 g a
// R$ 19,99/kg davam R$ 9,99 (o decimal certo é 9,995 → R$ 10,00).
//
// A regra: cada linha = preço unitário × quantidade, com a conta EXATA em decimal e arredondada a centavos meio-para-cima
// (como o `round(numeric, 2)` do Postgres e o valor do item da NFC-e); o subtotal é a soma das linhas; a taxa de serviço =
// subtotal × percentual, também exata e meio-para-cima; o total = subtotal + taxa. A tela, o troco, a comanda, o caixa, o
// pagamento e o acerto usam ESTE resultado. Esta é a cópia da TELA; a do servidor é `backend/src/common/total-da-venda.ts` — o
// `npm run check:total-venda` do frontend roda os mesmos casos nos dois arquivos e falha se algum diferir.
//
// A conta é feita em BigInt (sem literal `1n`, que a tela compila para ES2017): o preço e a quantidade viram inteiros com
// 6 casas, o produto tem 12 casas e é dividido até os centavos.

const DEZ = BigInt(10);
const CASAS = 6;

/** Valor decimal (número ou texto do banco, como "10.95") → inteiro com `casas` casas, arredondado meio-para-cima. */
function escalado(v: number | string | null | undefined, casas: number): bigint {
  let s: string;
  if (typeof v === 'number') s = Number.isFinite(v) ? v.toFixed(casas + 2) : '0';
  else s = String(v ?? '').trim() || '0';
  const m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (!m[2] && !m[3])) return BigInt(0);
  const [, sinal, inteira, fracao = ''] = m;
  // Uma casa a mais decide o arredondamento; o que vem depois dela não muda o meio-para-cima.
  const digitos = (inteira || '0') + (fracao + '0'.repeat(casas + 1)).slice(0, casas + 1);
  const n = (BigInt(digitos) + BigInt(5)) / DEZ;
  return sinal === '-' ? -n : n;
}

/** a ÷ d arredondado meio-para-cima (para longe do zero), com d > 0. */
function dividir(a: bigint, d: bigint): bigint {
  const neg = a < BigInt(0);
  const abs = neg ? -a : a;
  const q = (abs * BigInt(2) + d) / (d * BigInt(2));
  return neg ? -q : q;
}

/** Centavos de uma linha: preço unitário × quantidade, exato, arredondado meio-para-cima. */
export function centavosDaLinha(precoUnitario: number | string | null | undefined, quantidade: number | string | null | undefined): number {
  const produto = escalado(precoUnitario, CASAS) * escalado(quantidade, CASAS); // 12 casas
  return Number(dividir(produto, DEZ ** BigInt(2 * CASAS - 2)));
}

/** Centavos da taxa de serviço sobre um subtotal em centavos (`pct` = 10 para 10%). */
export function centavosDoServico(subtotalCentavos: number, pct: number | string | null | undefined): number {
  const p = escalado(pct ?? 0, 4); // 4 casas no percentual
  if (p <= BigInt(0) || !Number.isSafeInteger(subtotalCentavos)) return 0;
  return Number(dividir(BigInt(subtotalCentavos) * p, DEZ ** BigInt(6))); // ÷ 100 (percentual) ÷ 10⁴ (casas)
}

export type TotalDaVenda = { subtotalCentavos: number; servicoCentavos: number; totalCentavos: number };

/** Subtotal (soma das linhas), taxa de serviço e total da venda, em centavos. */
export function totalDaVenda(
  linhas: { precoUnitario: number | string | null | undefined; quantidade: number | string | null | undefined }[],
  taxaServicoPct?: number | string | null,
): TotalDaVenda {
  const subtotalCentavos = linhas.reduce((s, l) => s + centavosDaLinha(l.precoUnitario, l.quantidade), 0);
  const servicoCentavos = centavosDoServico(subtotalCentavos, taxaServicoPct);
  return { subtotalCentavos, servicoCentavos, totalCentavos: subtotalCentavos + servicoCentavos };
}
