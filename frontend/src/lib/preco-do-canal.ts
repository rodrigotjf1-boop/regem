// O PREÇO NO BALCÃO × O PREÇO NO CARDÁPIO DIGITAL na tela (mig 609, protótipo `mockups/regem-preco-balcao-cardapio.html`,
// decisões P-1 a P-11). A regra é a mesma do servidor (`backend/src/common/preco-do-canal.ts`): o cardápio digital usa o preço
// dele; em branco (ou o gravado fora da faixa), vale o do balcão. O servidor confere de novo tudo o que chega daqui.

/** O número do campo como a tela guarda (texto com ponto ou vírgula, ou o número do servidor); `null` = vazio; `NaN` = inválido. */
export function numeroDoPreco(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  const s = String(v ?? '').trim();
  if (!s) return null;
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}

/** O preço que o cardápio digital cobra: o dele, quando maior que zero; senão o do balcão (P-3). */
export function precoNoCardapioDigital(precoBalcao: unknown, precoCardapio: unknown): number {
  const c = numeroDoPreco(precoCardapio);
  if (c !== null && Number.isFinite(c) && c > 0) return c;
  const b = numeroDoPreco(precoBalcao);
  return b !== null && Number.isFinite(b) ? b : 0;
}

/** O canal do preço de um pedido do Delivery (o pedido do cardápio e a entrega lançada à mão = o cardápio; o resto, o balcão). */
export function canalDoPedidoDoDelivery(canal: string | null | undefined, tipo: string | null | undefined): 'balcao' | 'cardapio' {
  if (canal === 'cardapio') return 'cardapio';
  if (canal === 'manual' && tipo === 'entrega') return 'cardapio';
  return 'balcao';
}

/**
 * A conferência da tela para o preço do cardápio digital (P-11): vazio vale (= o do balcão); zero, negativo, acima do teto ou
 * com mais de 2 casas = a frase da recusa. `null` = está certo.
 */
export function recusaDoPrecoNoCardapio(valor: unknown, rotulo = 'O preço no cardápio digital'): string | null {
  const n = numeroDoPreco(valor);
  if (n === null) return null;
  if (Number.isNaN(n)) return `${rotulo} é inválido: use centavos (ex.: 19,90) ou deixe em branco.`;
  if (n <= 0) return `${rotulo} tem de ser maior que zero: sairia de graça para o cliente. Informe o preço ou deixe em branco — vale o do balcão.`;
  if (n > 999_999.99) return `${rotulo} passa de R$ 999.999,99: confira o valor digitado.`;
  if (Math.abs(Math.round(n * 100) - n * 100) > 1e-6) return `${rotulo} tem mais de 2 casas decimais: use centavos (ex.: 19,90).`;
  return null;
}

/**
 * O que mandar ao EDITAR um preço (P-6: só o que a pessoa mudou vai ao servidor — a Gestão do catálogo pode ter mudado o outro
 * no meio): `undefined` = não mudou (ou não é número: um erro de digitação não apaga o guardado); `null` = esvaziado agora
 * (só no preço opcional, o do cardápio); número = o novo.
 */
export function precoQueMudou(agora: unknown, antes: unknown): number | null | undefined {
  const a = numeroDoPreco(agora);
  const b = numeroDoPreco(antes);
  if (a !== null && Number.isNaN(a)) return undefined;
  const centavos = (n: number | null) => (n === null || Number.isNaN(n) ? null : Math.round(n * 100));
  if (centavos(a) === centavos(b)) return undefined;
  return a;
}
