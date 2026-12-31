import {
  BEBIDA_SO_NA_LOJA_AO_ATENDENTE,
  bebidaNaBusca,
  bebidaQueSaiu,
  linhaDaBebida,
  motivoDaBebida,
  soParaRetirar,
} from './robo-bebida';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O MOTIVO DA BEBIDA PARA O ATENDENTE (AP4): ele procura no cardápio digital, de onde ela saiu. Sem o motivo certo, diria que acabou.

const menu = (como: string, fora: { id: string; nome: string }[] = []): any => ({ produtos: [], robo: { bebida: { como, fora } } });
const SAIU = menu('fora', [{ id: 'b1', nome: 'Puro Malte da Serra' }, { id: 'b2', nome: 'Combo do happy hour' }]);

describe('a bebida alcoólica e o atendente', () => {
  it('a que saiu do cardápio, pelo nome dela ou por ser nome de bebida, tem o motivo', () => {
    for (const pedido of ['puro malte da serra', 'Puro Malte', 'combo do happy hour', 'uma cerveja', '2 chopes', 'vinho tinto']) expect([pedido, motivoDaBebida(SAIU, pedido)]).toEqual([pedido, BEBIDA_SO_NA_LOJA_AO_ATENDENTE]);
    for (const pedido of ['pizza', 'cerveja sem álcool', 'frango na cerveja', 'suco', '', null]) expect([pedido, motivoDaBebida(SAIU, pedido)]).toEqual([pedido, null]);
  });

  it('na loja que vende, na que só retira e no menu antigo, sem o campo, não há motivo', () => {
    for (const m of [menu('vende'), menu('so_retirada'), {}, null, { robo: {} }]) expect(motivoDaBebida(m, 'uma cerveja')).toBeNull();
  });

  it('a que está no pedido, pelo id', () => {
    expect(bebidaQueSaiu(SAIU, 'b1')).toEqual({ id: 'b1', nome: 'Puro Malte da Serra' });
    for (const id of ['x', null, undefined]) expect(bebidaQueSaiu(SAIU, id)).toBeNull();
    expect(bebidaQueSaiu({}, 'b1')).toBeNull();
  });

  it('só para retirar vem do próprio produto do cardápio', () => {
    expect(soParaRetirar({ bebidaAlcoolica: { aviso: 'x', soRetirada: true } })).toBe(true);
    for (const p of [{ bebidaAlcoolica: { aviso: 'x', soRetirada: false } }, {}, null, undefined]) expect(soParaRetirar(p)).toBe(false);
  });

  it('a linha do contexto só existe quando a regra vale, e a da busca só quando o cliente falou de bebida', () => {
    expect(linhaDaBebida(menu('vende'))).toBe('');
    expect(linhaDaBebida({})).toBe('');
    expect(linhaDaBebida(SAIU)).toContain('só na loja');
    expect(linhaDaBebida(menu('so_retirada'))).toContain('RETIRAR');
    expect(bebidaNaBusca(SAIU, 'cerveja')).toBe(linhaDaBebida(SAIU));
    expect(bebidaNaBusca(SAIU, 'batata')).toBe('');
    expect(bebidaNaBusca(menu('so_retirada'), 'chope')).toBe(linhaDaBebida(menu('so_retirada')));
    expect(bebidaNaBusca(menu('vende'), 'cerveja')).toBe('');
  });

  it('nada que chega ao atendente ensina a dizer que acabou, nem manda comprar pelo link', () => {
    for (const t of [linhaDaBebida(SAIU), linhaDaBebida(menu('so_retirada'))]) {
      expect(t).toContain('Nunca escreva que ela acabou');
      expect(t).toContain('nem mande o link do cardápio para comprar a bebida');
    }
    expect(BEBIDA_SO_NA_LOJA_AO_ATENDENTE).toContain('sem acrescentar outro motivo');
  });
});
