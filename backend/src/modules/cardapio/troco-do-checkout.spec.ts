import { pagaEmDinheiro, trocoDoCheckout } from './troco-do-checkout';

// O troco do fechamento (ERR-2187). A tela e o servidor lado a lado: `frontend/scripts/check-etapas.mjs`.
describe('o troco que o cardápio manda', () => {
  it('a nota maior vale; igual ao total, sem troco; ausente nunca é recusado (a página antiga não manda nada)', () => {
    expect(trocoDoCheckout(100, 48)).toEqual({ ok: true, troco: 100 });
    expect(trocoDoCheckout('50.00', 48)).toEqual({ ok: true, troco: 50 });
    expect(trocoDoCheckout(48, 48)).toEqual({ ok: true, troco: undefined });
    for (const v of [undefined, null, '', 0]) expect(trocoDoCheckout(v, 48)).toEqual({ ok: true, troco: undefined });
  });

  it('menor que o total, negativo, texto e valor de engano são recusados com o motivo, antes de gravar', () => {
    expect(trocoDoCheckout(20, 48)).toEqual({ ok: false, mensagem: expect.stringMatching(/^O pedido deu R\$\s48,00: informe para o troco uma nota maior ou igual\.$/) });
    for (const v of [-10, 'cem', '1e3', NaN, Infinity, {}, [100], true, 10000]) expect([String(v), trocoDoCheckout(v, 48).ok]).toEqual([String(v), false]);
  });

  it('dinheiro é a forma da loja com esse nome, a antiga "entrega" e a que ficou a combinar', () => {
    for (const f of ['Dinheiro', 'dinheiro na entrega', 'entrega', 'a_combinar']) expect([f, pagaEmDinheiro(f)]).toEqual([f, true]);
    for (const f of ['pix', 'cartao', 'Crédito', 'Vale refeição', '', null, undefined]) expect([f, pagaEmDinheiro(f)]).toEqual([f, false]);
  });
});
