import type { ComprasService } from '../compras/compras.service';
import type { CreateCompraListaDto } from '../compras/dto/create-compra-lista.dto';
import { agoraNaLoja, recusa, type Executor, type Loja } from './compras-prontas.comum';
import { lerEstoqueEPedidos } from './insumos-da-loja.leitura';
import { chegouOuPediram, nomeDoPedido } from './pedidos-prontos';
import { fecharRascunhos, type LinhaLida, type Quem, type RascunhoLido } from './rascunhos.banco';

// O RASCUNHO QUE VIRA PEDIDO: o que "Abrir no meu WhatsApp" (a pessoa manda) e "Mandar" (o Regem manda) fazem igual. Os dois criam o
// pedido de sempre em Estoque › Pedidos, com a mesma chave: um rascunho nunca vira dois pedidos.

/** As linhas que vão: a que está em zero fica de fora. */
export const oQueVai = (r: Pick<RascunhoLido, 'linhas'>): LinhaLida[] => r.linhas.filter((l) => l.embalagens > 0);

export const semItens = () => recusa('O pedido está sem nenhuma quantidade.', 'SEM_ITENS');

/** Depois da conta que a pessoa viu, chegou mercadoria ou alguém pediu parte destes produtos por outro caminho? */
export async function mudouDesdeAConta(tx: Executor, tenantId: string, loja: Loja, r: RascunhoLido, vao: readonly LinhaLida[], agora: Date): Promise<boolean> {
  const { insumos, pedidos } = await lerEstoqueEPedidos(tx, tenantId, loja, vao.map((l) => l.itemId));
  const deAgora = new Map(insumos.map((i) => [i.id, i]));
  const hoje = agoraNaLoja(loja.fuso, agora).dia;
  return vao.some((l) => chegouOuPediram(l, deAgora.get(l.itemId), pedidos.get(l.itemId) ?? [], hoje, r.seguinteEm));
}

export type MarcaEscolhida = { itemId: string; marca: string };
/**
 * A marca de cada produto: a única do cadastro; com duas ou mais, a que a pessoa escolheu ou a da última compra. `faltam`: as que ninguém
 * disse, e a pessoa escolhe.
 */
export function marcasDoPedido(vao: readonly LinhaLida[], escolhidas: readonly MarcaEscolhida[]): { marcas: Map<string, string>; faltam: LinhaLida[] } {
  const escolhida = new Map(escolhidas.map((m) => [m.itemId, m.marca]));
  const marcas = new Map<string, string>();
  const faltam: LinhaLida[] = [];
  for (const l of vao) {
    if (!l.marcas.length) continue;
    const m = l.marcas.length === 1 ? l.marcas[0] : (escolhida.get(l.itemId) ?? l.marca);
    if (m && l.marcas.includes(m)) marcas.set(l.itemId, m);
    else faltam.push(l);
  }
  return { marcas, faltam };
}
export const escolhaAMarca = (faltam: readonly LinhaLida[]) =>
  recusa(`Escolha a marca de ${faltam.map((l) => l.nome).join(', ')}.`, 'ESCOLHA_A_MARCA', {
    itens: faltam.map((l) => ({ itemId: l.itemId, nome: l.nome, marcas: l.marcas })),
  });

export const nomeDoRascunho = (r: RascunhoLido): string => nomeDoPedido({ fornecedor: r.fornecedor.nome, entregaEm: r.entregaEm, numero: r.numero });

/**
 * O pedido em Estoque › Pedidos, e o rascunho fechado, na transação de quem chama. Sem o preço nas linhas: o da última nota é só referência,
 * e o pedido é o que se combina com o fornecedor.
 */
export async function virarPedido(
  tx: Executor, compras: ComprasService, tenantId: string, loja: Loja, r: RascunhoLido, marcas: ReadonlyMap<string, string>,
  situacao: 'virou_pedido' | 'enviado', agora: Date, quem: Quem,
): Promise<string> {
  const lista = await compras.createLista(
    tenantId,
    {
      chave: `rascunho:${r.id}`, nome: nomeDoRascunho(r), fornecedorId: r.fornecedorId, dataRecebimento: r.entregaEm,
      itens: oQueVai(r).map((l) => ({ itemId: l.itemId, quantidade: l.quantidade, marca: marcas.get(l.itemId), unidade: l.conta.unidade })),
    } as CreateCompraListaDto,
    loja.id,
    tx as never,
  );
  await fecharRascunhos(tx, tenantId, [{ id: r.id, situacao, listaId: lista.id }], agora, quem);
  return lista.id as string;
}
