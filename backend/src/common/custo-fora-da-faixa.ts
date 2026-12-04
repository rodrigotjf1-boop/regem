// O CUSTO FORA DA FAIXA (MV-12 do protótipo `mockups/regem-estoque-movimentacoes.html`, aprovado em 04/12/2026; ERR-1300).
//
// Uma entrada cujo custo, na unidade do estoque, sai abaixo da METADE ou acima do DOBRO do custo médio de antes quase sempre é
// conta de embalagem errada: a Maionese "1KG" que entrou como 24 caixas a R$ 10,39 (o custo da caixa era R$ 52,20). O Mister
// pergunta antes de receber (M0), e a lista de movimentos marca a linha com o selo (M2). A MESMA regra nos dois lugares.

/** Abaixo de antes ÷ 2 ou acima de antes × 2. Sem custo de antes (a primeira entrada) ou sem custo novo (bonificação), não. */
export function custoForaDaFaixa(antes: number | null | undefined, depois: number | null | undefined): boolean {
  if (typeof antes !== 'number' || !Number.isFinite(antes) || antes <= 0) return false;
  if (typeof depois !== 'number' || !Number.isFinite(depois) || depois <= 0) return false;
  return depois < antes / 2 || depois > antes * 2;
}
