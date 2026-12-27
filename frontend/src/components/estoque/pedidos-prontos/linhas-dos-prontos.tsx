'use client';

import { minuscula, produtosNaLinha, reaisDe, type PedidoNaLista } from '@/lib/compras-prontas';
import { quemPediu, TOM_DO_ENVIO } from '@/lib/envio-ao-fornecedor';
import { NomeComApoio, Selo, dataBr, texto2, type Coluna } from '@/components/ui/lista';

// O PEDIDO PRONTO como linha da lista de Estoque › Pedidos: a mesma tabela, com o que ele tem de seu em cada coluna. Ele ainda não é um
// pedido de compra (não recebe, não envia, não se exclui): a única ação é "Abrir".

export type LinhaDoPronto = { id: string; nome: string; fornecedorNome: string; pronto: PedidoNaLista };
export const linhaDoPronto = (p: PedidoNaLista): LinhaDoPronto => ({
  id: `pronto-${p.id}`,
  nome: p.fornecedor.nome,
  fornecedorNome: p.fornecedor.nome,
  pronto: p,
});
/** O que a busca olha: o número do rascunho e os produtos também aparecem na linha. */
export const buscaDoPronto = (p: PedidoNaLista): string => `rascunho ${p.numero} ${p.loja.nome} ${p.produtos.join(' ')}`;

const embaixo = `block text-xs ${texto2}`;
const DO_PRONTO: Record<string, (p: PedidoNaLista, comLoja: boolean) => React.ReactNode> = {
  Pedido: (p, comLoja) => <NomeComApoio nome={p.fornecedor.nome} apoio={[`Rascunho ${p.numero}`, comLoja ? p.loja.nome : '', produtosNaLinha(p.produtos)].filter(Boolean).join(' · ')} />,
  Itens: (p) => <span className="font-mono">{p.produtos.length}</span>,
  Previsão: (p) => (
    <>
      <span className="font-mono">{dataBr(p.entrega.dia)}</span>
      {p.entrega.hora && <span className={embaixo}>às {p.entrega.hora}</span>}
    </>
  ),
  Conferente: () => <span className={texto2}>Sem conferente</span>,
  Valor: (p) =>
    p.totalCentavos === null ? null : (
      <>
        <span className="whitespace-nowrap font-mono">{reaisDe(p.totalCentavos)}</span>
        <span className={embaixo}>estimado</span>
        {p.semPreco > 0 && <span className={embaixo}>{p.semPreco === 1 ? '1 produto sem preço' : `${p.semPreco} produtos sem preço`}</span>}
      </>
    ),
  // A mensagem que não fechou o pedido vem primeiro: não saiu, está saindo, ou não se sabe se foi.
  Situação: ({ limite, envio: { ultimo, pediu } }) => (
    <>
      {ultimo ? <Selo tom={TOM_DO_ENVIO[ultimo.situacao]}>{minuscula(ultimo.selo)}</Selo> : <Selo tom={limite.passou ? 'aviso' : 'info'}>pronto para mandar</Selo>}
      <span className="mt-0.5 block text-xs font-semibold">{limite.texto}</span>
      {pediu && <span className={embaixo}>{quemPediu(pediu)}</span>}
    </>
  ),
};

/** As colunas de sempre, com o que o pedido pronto mostra em cada uma. Nas outras linhas, nada muda. */
/* eslint-disable @typescript-eslint/no-explicit-any */
export const comOsProntos = (colunas: Coluna<any>[], comLoja: boolean): Coluna<any>[] =>
  colunas.map((c) => ({ ...c, celula: (l: any) => (l.pronto ? DO_PRONTO[c.titulo]?.(l.pronto, comLoja) : c.celula(l)) }));
