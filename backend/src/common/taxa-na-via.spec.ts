import { perfilEfetivo } from '../modules/delivery/cupom-perfis';
import { ProducaoPedidoService } from '../modules/producao-pedido/producao-pedido.service';
import { taxaNaVia } from './taxa-na-via';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A taxa de serviço na conta do cliente: o valor à parte e "(opcional)". A soma das duas partes é sempre o que ele pagou.
describe('taxaNaVia', () => {
  const lanche = { precoUnitario: 10.95, quantidade: 1 };

  it('separa os 10% pela conta da venda, no centavo', () => {
    expect(taxaNaVia(12.05, 10, [lanche])).toEqual({ pct: 10, subtotal: 10.95, valor: 1.1, rotulo: 'Taxa de servico 10% (opcional)' });
    expect(taxaNaVia('110.00', '10.00', [{ precoUnitario: '50.00', quantidade: '2' }])).toMatchObject({ subtotal: 100, valor: 10 });
  });

  it('sem taxa, com taxa zero ou sem total: não há o que mostrar', () => {
    for (const pct of [0, '0', null, undefined, '', 'x', -10]) expect(taxaNaVia(10.95, pct as any, [lanche])).toBeNull();
    expect(taxaNaVia(0, 10, [])).toBeNull();
    expect(taxaNaVia(null, 10, null)).toBeNull();
  });

  it('os itens da via não fecham com o total: a taxa sai do próprio total, e as duas partes somam o que foi pago', () => {
    for (const total of [110, 12.05, 0.11, 99.99, 333.33]) {
      const t = taxaNaVia(total, 10, [{ precoUnitario: 1, quantidade: 1 }])!;
      expect(Math.round((t.subtotal + t.valor) * 100)).toBe(Math.round(total * 100));
      expect(t.valor).toBeCloseTo(total - total / 1.1, 1);
    }
  });

  it('o percentual com casa sai com vírgula', () => {
    expect(taxaNaVia(112.5, 12.5, [{ precoUnitario: 100, quantidade: 1 }])!.rotulo).toBe('Taxa de servico 12,5% (opcional)');
  });
});

describe('a via do cliente com a taxa de serviço', () => {
  const servico = new ProducaoPedidoService({} as any, {} as any, {} as any);
  const itens = [{ quantidade: 2, descricao: 'Lanche', precoUnitario: 50 }];
  /** As linhas de valor, sem as marcas de estilo da térmica. */
  const valores = (conteudo: string) =>
    conteudo
      .split('\n')
      .map((l) => l.replace(/^@[A-Z0-9]+ /, '').replace(/\u00a0/g, ' '))
      .filter((l) => /Subtotal|Taxa|TOTAL/.test(l));
  const COM_TAXA = ['Subtotal: R$ 100,00', 'Taxa de servico 10% (opcional): R$ 10,00', 'TOTAL: R$ 110,00'];

  it('no modelo do balcão: subtotal sem a taxa, a taxa à parte e o total', () => {
    expect(valores(servico.renderViaCliente({ itens, total: 110, taxaServicoPct: 10 }, {}, perfilEfetivo('caixa', null)))).toEqual(COM_TAXA);
  });

  it('a loja escondeu o subtotal, ou o juntou com o total na mesma linha: a taxa não some', () => {
    const campo = (key: string, extra: object = {}) => ({ key, visivel: true, negrito: false, alinhamento: 'esquerda' as const, ...extra });
    const semSubtotal = { campos: [campo('subtotal', { visivel: false }), campo('totalGeral')] };
    expect(valores(servico.renderViaCliente({ itens, total: 110, taxaServicoPct: 10 }, {}, perfilEfetivo('caixa', semSubtotal)))).toEqual(COM_TAXA.slice(1));
    const juntos = { campos: [campo('subtotal'), campo('totalGeral', { agrupado: true })] };
    expect(valores(servico.renderViaCliente({ itens, total: 110, taxaServicoPct: 10 }, {}, perfilEfetivo('caixa', juntos)))).toEqual(COM_TAXA);
  });

  it('no modelo antigo (sem perfil), as três linhas também', () => {
    expect(valores(servico.renderViaCliente({ itens, total: 110, taxaServicoPct: 10 }, {}, null))).toEqual(COM_TAXA);
  });

  it('venda sem taxa: o papel é igual ao de antes', () => {
    const p = perfilEfetivo('caixa', null);
    expect(valores(servico.renderViaCliente({ itens, total: 100, taxaServicoPct: '0' }, {}, p))).toEqual(['Subtotal: R$ 100,00', 'TOTAL: R$ 100,00']);
    expect(valores(servico.renderViaCliente({ itens, total: 100 }, {}, null))).toEqual(['TOTAL: R$ 100,00']);
  });
});
