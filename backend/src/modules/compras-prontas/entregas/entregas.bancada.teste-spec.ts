// SÓ PARA SPECS — o que chega na loja do protótipo, gravado como o Recebimento o grava: o pedido e a nota avulsa, as linhas, a entrada no
// estoque e quem recebeu. Tudo inventado.
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../../auth/auth-user';
import { insumo, type ChaveFornecedor } from '../compras-prontas.teste-spec';
import { inserir, inserirVarias, linhaDoMovimento, type Consulta, type LojaDoPrototipo } from '../compras-prontas.semente.teste-spec';

/** A hora no relógio da loja: "2027-01-11T09:41". */
export const em = (quando: string): Date => new Date(`${quando}:00-03:00`);

/** O que veio de um produto, na unidade do estoque. Sem o custo, vale o da última nota do protótipo; nulo: o recebimento foi lançado sem ele. */
export type Veio = {
  item: string;
  /** O pedido; na nota avulsa, o que ela cobrou. Nulo: ela não disse. */
  pediu: number | null;
  veio: number;
  motivo?: string;
  custo?: number | null;
  validade?: string;
  foto?: string;
};
export type Recebido = {
  id: string;
  /** A linha de cada produto, e o lançamento dela no estoque. */
  linha: Record<string, string>;
  lancamento: Record<string, string>;
};
const porUnidade = (chave: string): number => insumo(chave).preco / 100 / insumo(chave).por;

/** As peças de uma spec: a loja, e quem recebe a mercadoria. */
export function naDoca(q: Consulta, tenantId: string, p: LojaDoPrototipo, quemRecebe: () => AuthUser) {
  const entrar = async (loja: string, dia: string, itens: Veio[], ref: 'compra_item' | 'recebimento_item', linha: Record<string, string>) => {
    const entram = itens.filter((i) => i.veio > 0);
    const movimentos = entram.map((i) =>
      linhaDoMovimento(tenantId, loja, {
        item: p.item[i.item], tipo: 'entrada', quantidade: i.veio, custo: i.custo === undefined ? porUnidade(i.item) : (i.custo ?? undefined), dia, motivo: 'recebimento', ref: [ref, linha[i.item]],
      }));
    await inserirVarias(q, 'movimento_estoque', movimentos);
    return Object.fromEntries(entram.map((i, n) => [i.item, movimentos[n].id]));
  };
  const daLinha = (i: Veio) => ({
    id: randomUUID(), tenant_id: tenantId, item_id: p.item[i.item], custo_unitario: i.custo === undefined ? porUnidade(i.item) : i.custo, qtd_recebida: i.veio,
    divergencia: i.motivo ?? 'ok', validade: i.validade ?? null, foto_ref: i.foto ?? null,
  });

  return {
    /** O pedido recebido em Estoque › Pedidos. `previsto`: o dia combinado, quando não foi no mesmo. */
    async pedido(de: ChaveFornecedor | null, quando: string, itens: Veio[], o: { nota?: string; loja?: string; previsto?: string; quem?: AuthUser } = {}): Promise<Recebido> {
      const [loja, dia] = [o.loja ?? p.centro, quando.slice(0, 10)];
      const id = await inserir(q, 'compra_lista', {
        tenant_id: tenantId, unidade_id: loja, nome: `Pedido de ${dia}`, fornecedor_id: de && p.fornecedor[de], data_recebimento: o.previsto ?? dia, status: 'recebida',
        recebida_em: em(quando).toISOString(), nota_ref: o.nota ?? null, created_at: em(quando).toISOString(),
      });
      const linhas = itens.map(daLinha);
      await inserirVarias(q, 'compra_item', linhas.map((l, n) => ({ ...l, lista_id: id, quantidade: itens[n].pediu })));
      const linha = Object.fromEntries(itens.map((i, n) => [i.item, linhas[n].id]));
      const lancamento = await entrar(loja, dia, itens, 'compra_item', linha);
      await q(
        `insert into audit_log (tenant_id, actor_id, tipo, acao, entidade_tipo, entidade_id, unidade_id, created_at) values ($1, $2, 'estoque', 'recebeu_compra', 'compra_lista', $3, $4, $5)`,
        [tenantId, (o.quem ?? quemRecebe()).colaboradorId, id, loja, em(quando).toISOString()],
      );
      return { id, linha, lancamento };
    },

    /** A nota avulsa, confirmada em Estoque › Recebimento. `dia`: o da entrega, quando ela foi lançada depois. */
    async nota(de: ChaveFornecedor | null, quando: string, itens: Veio[], o: { nota?: string; loja?: string; dia?: string; quem?: AuthUser } = {}): Promise<Recebido> {
      const [loja, dia] = [o.loja ?? p.centro, o.dia ?? quando.slice(0, 10)];
      const id = await inserir(q, 'recebimento', {
        tenant_id: tenantId, unidade_id: loja, fornecedor_id: de && p.fornecedor[de], data: dia, status: 'conferido', nota_ref: o.nota ?? null,
        conferido_em: em(quando).toISOString(), conferido_por_id: (o.quem ?? quemRecebe()).colaboradorId,
      });
      const linhas = itens.map(daLinha);
      await inserirVarias(q, 'recebimento_item', linhas.map((l, n) => ({ ...l, recebimento_id: id, qtd_esperada: itens[n].pediu ?? 0 })));
      const linha = Object.fromEntries(itens.map((i, n) => [i.item, linhas[n].id]));
      return { id, linha, lancamento: await entrar(loja, dia, itens, 'recebimento_item', linha) };
    },

    /**
     * A correção em Movimentações, como o serviço a grava: o estorno da linha viva (o mesmo tipo, com o sinal trocado) e a nova, na cadeia da
     * raiz. `para` nulo: só o estorno (desfeita). Devolve a linha viva.
     */
    async corrigir(raiz: string, item: string, de: { viva?: string; quantidade: number }, para: number | null, custo = porUnidade(item)): Promise<string | null> {
      const viva = de.viva ?? raiz;
      const comum = { item: p.item[item], tipo: 'entrada' as const, dia: '2027-01-12', motivo: 'conferi de novo', corrige: raiz };
      await inserirVarias(q, 'movimento_estoque', [linhaDoMovimento(tenantId, p.centro, { ...comum, quantidade: -de.quantidade, custo: porUnidade(item), ref: ['correcao_estorno', viva] })]);
      if (para === null) return null;
      const nova = linhaDoMovimento(tenantId, p.centro, { ...comum, quantidade: para, custo, ref: ['correcao', viva] });
      await inserirVarias(q, 'movimento_estoque', [nova]);
      return nova.id;
    },
  };
}
export type Doca = ReturnType<typeof naDoca>;
