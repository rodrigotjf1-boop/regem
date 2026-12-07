// O RESUMO DA CONFERÊNCIA DA COMPRA (Estoque › Pedidos › "Conferir e receber") — EST-R1-62, auditoria do Estoque R1b.
// A regra é a do servidor (`compras.receber`, V74): o valor unitário DIGITADO vale, inclusive R$ 0 (bonificação); em branco,
// vale o do pedido; cada linha em centavos (`centavosDaLinha`, meio-para-cima); sai uma conta a pagar por fornecedor com
// total POSITIVO. Antes a tela somava o campo vazio como 0 (mostrava R$ 3 e o servidor gravava um título de R$ 23) e contava
// conta para todo fornecedor marcado (a bonificação a R$ 0 anunciava uma conta que o servidor não cria).
// Quem não vê valores em R$ não recebe o valor do pedido (o servidor manda só `temCustoNoPedido`): a linha em branco dessa
// pessoa vai pelo valor do pedido, que a tela não sabe somar — ela conta essas linhas à parte, sem inventar o valor.
// Só imports relativos: o spec do servidor (`compras/conferencia-da-compra-pg.spec.ts`) e o `check:recebimento` importam daqui.
import { numeroDoCampo } from './campo-opcional';
import { centavosDaLinha } from './total-da-venda';

/** O valor unitário que a linha manda ao servidor: o digitado (R$ 0 vale); em branco (ou o que não é número), ausente. */
export function custoDigitado(digitado: string | number | null | undefined): number | undefined {
  const n = numeroDoCampo(digitado);
  return n === null || Number.isNaN(n) ? undefined : n;
}

/** O custo que a linha vai gravar, como no servidor: o digitado (R$ 0 vale); em branco, o do pedido; sem os dois, nenhum. */
export function custoDaLinhaConferida(digitado: string | number | null | undefined, doPedido: string | number | null | undefined): number | null {
  const d = custoDigitado(digitado);
  if (d !== undefined) return d;
  const p = numeroDoCampo(doPedido);
  return p === null || Number.isNaN(p) ? null : p;
}

export type LinhaConferida = {
  /** A quantidade que chegou (o campo da tela). */
  quantidade: string | number;
  /** O valor unitário digitado (o campo da tela; vazio = o do pedido). */
  custo: string;
  /** O valor do pedido, como o servidor mandou (`null` para quem não vê valores em R$). */
  custoDoPedido: string | number | null | undefined;
  /** O pedido TEM valor nesta linha (o servidor diz mesmo a quem não vê o valor). */
  temCustoNoPedido?: boolean;
  /** De onde veio (o fornecedor); vazio = sem conta a pagar. */
  fornecedor: string | null | undefined;
};

export type ContaDaConferencia = {
  fornecedor: string;
  /** O que a tela soma em centavos (sem as linhas pelo valor do pedido que esta pessoa não vê). */
  centavos: number;
  /** As linhas que entram na conta (com custo). */
  itens: number;
  /** A conta leva linhas pelo valor do pedido que esta pessoa não vê: o total dela a tela não sabe. */
  comValorDoPedido: boolean;
};

export type ResumoDaConferencia = {
  /** O total que a tela sabe somar, em centavos — o mesmo do servidor quando não há linha pelo valor do pedido oculto. */
  totalCentavos: number;
  /** Linhas em branco que vão pelo valor do pedido que esta pessoa não vê (a tela não soma; diz quantas). */
  peloValorDoPedido: number;
  /** As contas a pagar que o servidor vai gerar: uma por fornecedor com total positivo (ou que depende do valor oculto). */
  contas: ContaDaConferencia[];
  /** Linhas sem fornecedor: não geram conta. */
  semFornecedor: number;
};

/** O resumo das linhas MARCADAS como recebidas, pela regra do servidor. */
export function resumoDaConferencia(linhas: LinhaConferida[]): ResumoDaConferencia {
  let totalCentavos = 0;
  let peloValorDoPedido = 0;
  let semFornecedor = 0;
  const porFornecedor = new Map<string, ContaDaConferencia>();
  for (const l of linhas) {
    const custo = custoDaLinhaConferida(l.custo, l.custoDoPedido);
    // Em branco, sem o valor do pedido na tela, mas o pedido tem valor: o servidor usa o do pedido.
    const oculto = custo == null && !!l.temCustoNoPedido;
    const q = numeroDoCampo(l.quantidade);
    const centavos = custo != null && q != null && Number.isFinite(q) ? centavosDaLinha(custo, q) : 0;
    if (custo != null) totalCentavos += centavos;
    if (oculto) peloValorDoPedido++;
    const f = l.fornecedor || null;
    if (!f) {
      semFornecedor++;
      continue;
    }
    if (custo == null && !oculto) continue; // sem custo nenhum: não entra na conta (como no servidor)
    const c = porFornecedor.get(f) ?? { fornecedor: f, centavos: 0, itens: 0, comValorDoPedido: false };
    c.centavos += centavos;
    c.itens++;
    if (oculto) c.comValorDoPedido = true;
    porFornecedor.set(f, c);
  }
  const contas = [...porFornecedor.values()].filter((c) => c.centavos > 0 || c.comValorDoPedido);
  return { totalCentavos, peloValorDoPedido, contas, semFornecedor };
}
