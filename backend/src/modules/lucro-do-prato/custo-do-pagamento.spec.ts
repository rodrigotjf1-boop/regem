import type { FormaCombinada } from '../conciliacao/conciliacao.regras';
import { custoDoPagamento, type Combinada, type Recebido } from './custo-do-pagamento';

// Quanto a forma de pagamento leva no salão e no cardápio digital: a média do que cada forma custa, pesada pelo que entrou nela.

const DITAS: Partial<Record<FormaCombinada, number>> = { credito: 3.5, debito: 1.5, pix_maquininha: 0.99, pix_cardapio: 1, vr: 8, anota: 4.2 };
const combinada: Combinada = (f) => DITAS[f] ?? null;
const nada: Combinada = () => null;
const entrou = (forma: string, reais: number, noPixDoCardapio = false): Recebido => ({ forma, centavos: reais * 100, ...(noPixDoCardapio && { noPixDoCardapio }) });
const pct = (...r: Recebido[]) => custoDoPagamento('balcao', r, combinada, 3.2).pct;

describe('quanto a forma de pagamento leva', () => {
  it('a média pesa cada forma pelo que entrou nela, e o dinheiro não paga taxa', () => {
    const r = [entrou('Dinheiro', 500), entrou('Crédito', 300), entrou('Débito', 200)];
    expect(custoDoPagamento('balcao', r, combinada, 3.2)).toEqual({ pct: 1.35, de: 'vendas', semTaxa: [] });
  });

  it('cada forma vai pela taxa dela: o Pix da maquininha, o da página do pedido, o vale e o pago pelo Anota AI', () => {
    expect([pct(entrou('Pix', 90)), pct(entrou('Pix', 90, true)), pct(entrou('Vale refeição', 90)), pct(entrou('Pagamento online', 90))]).toEqual([0.99, 1, 8, 4.2]);
    expect([pct(entrou('Pix transferido', 90)), pct(entrou('Fiado', 90)), pct(entrou('Dinheiro', 90))]).toEqual([0, 0, 0]);
  });

  it('o cartão que a venda não separou vai pela maior das duas taxas', () => {
    expect(pct(entrou('Cartão', 90))).toBe(3.5);
    expect(custoDoPagamento('balcao', [entrou('Cartão', 90)], (f) => (f === 'debito' ? 1.5 : null), 3.2).pct).toBe(1.5);
  });

  it('a forma sem taxa combinada vai pela da maquininha de "Taxas e margem", e a conta diz quais foram', () => {
    const r = [entrou('Débito', 100), entrou('Crédito', 100), entrou('Vale alimentação', 100), entrou('Dinheiro', 100)];
    expect(custoDoPagamento('balcao', r, nada, 3.2)).toEqual({ pct: 2.4, de: 'vendas', semTaxa: ['credito', 'debito', 'va'] });
  });

  it('a venda que não diz a forma não entra na média: nem como de graça, nem como cartão', () => {
    expect(pct(entrou('', 900), entrou('—', 900), entrou('Crédito', 100))).toBe(3.5);
    expect(pct(entrou('Crédito', 100), { forma: 'Dinheiro', centavos: 0 })).toBe(3.5);
  });

  it('sem venda no período: no cardápio, a taxa do Pix dele; no salão ou sem ela, a da maquininha', () => {
    expect(custoDoPagamento('cardapio', [], combinada, 3.2)).toEqual({ pct: 1, de: 'pix_cardapio', semTaxa: [] });
    expect(custoDoPagamento('cardapio', [], nada, 3.2)).toEqual({ pct: 3.2, de: 'maquininha', semTaxa: [] });
    expect(custoDoPagamento('balcao', [entrou('—', 50)], combinada, 3.2)).toEqual({ pct: 3.2, de: 'maquininha', semTaxa: [] });
  });
});
