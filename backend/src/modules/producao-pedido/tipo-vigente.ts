// O TIPO VIGENTE da venda na cozinha (auditoria do KDS, rodada 6 — KDS-R6-03).
//
// A troca de retirada ↔ entrega (RE-8, `trocarOrigemDaVenda`) muda a origem só dos cartões ainda em andamento; o cancelado e
// o entregue guardam a origem de antes (é o histórico deles). O cabeçalho do cartão novo do adicional e a origem do pedido no
// despacho vinham do cartão MAIS ANTIGO da venda — com um cartão cancelado às 16h00 e o vivo às 16h01, a retirada que virou
// entrega ganhava a batata nascendo "balcão" (a senha chamada no balcão) e o despacho dizia "chame a senha". A MESMA regra
// nos dois lugares: vale o cartão em andamento mais antigo; sem nenhum em andamento, quem chama decide pelo pedido.

const EM_ANDAMENTO = new Set(['recebido', 'preparo', 'pronto']);

/** O cartão que representa o tipo vigente da venda: o mais antigo ainda em andamento (recebido, preparo ou pronto), ou null. */
export function cartaoDoTipoVigente<T extends { status: string; criadoEm?: Date | string | null }>(cartoes: readonly T[]): T | null {
  const vivos = cartoes.filter((c) => EM_ANDAMENTO.has(c.status));
  if (!vivos.length) return null;
  const t = (c: T) => (c.criadoEm == null ? Number.POSITIVE_INFINITY : new Date(c.criadoEm).getTime());
  return [...vivos].sort((a, b) => t(a) - t(b))[0];
}

/**
 * A origem que o cartão novo herda quando nenhum cartão da venda está em andamento (todos cancelados ou entregues — a origem
 * deles pode ser de antes da troca): a do pedido de canal pelo tipo dele (retirada → balcão; entrega → delivery). Só troca
 * entre balcão e delivery (mesa e totem ficam), como a troca de tipo.
 */
export function origemPeloTipoDoPedido(origemDoCartao: string | null | undefined, tipoDoPedido: string | null | undefined): string | null | undefined {
  if (origemDoCartao !== 'balcao' && origemDoCartao !== 'delivery') return origemDoCartao;
  if (tipoDoPedido === 'retirada') return 'balcao';
  if (tipoDoPedido === 'entrega') return 'delivery';
  return origemDoCartao;
}
