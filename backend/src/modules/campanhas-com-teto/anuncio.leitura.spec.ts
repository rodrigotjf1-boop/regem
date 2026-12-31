import { lerAnuncio } from './anuncio.leitura';

// O anúncio como o Liame o manda no resumo, lido em 12/04/2027: 11 dias inteiros de abril, e faltam 19 até o dia 30.

const LIDO = '2027-04-12';
const DO_MES = { situacao: 'no_ar', inicio: '2027-04-01', fim: '2027-04-30' };
const INSTA = { ...DO_MES, nome: 'Praça Duplo, no Instagram', verba_planejada_centavos: 90000, verba_gasta_centavos: 42000, pedidos: 28, link: 'https://liame.example/c/1' };

describe('o anúncio pago, lido do Liame', () => {
  it('o do Instagram gasta rápido: a verba acaba em 24/04, e cada pedido custou R$ 15,00', () => {
    expect(lerAnuncio(INSTA, LIDO, false)).toEqual({
      nome: 'Praça Duplo, no Instagram', situacao: 'no_ar', desde: '2027-04-01', fim: '2027-04-30', link: 'https://liame.example/c/1', verba: 90000, gasto: 42000, pedidos: 28, porPedido: 1500,
      dias: 11, acabaEm: '2027-04-24', sobraNoFim: -24545, porDia: 2526,
    });
  });
  it('o do Google vai sobrar R$ 60,00: não há dia em que a verba acaba', () => {
    const a = lerAnuncio({ ...DO_MES, nome: 'Hambúrguer perto de mim, no Google', verba_planejada_centavos: 60000, verba_gasta_centavos: 19800, pedidos: 33 }, LIDO, false);
    expect(a).toMatchObject({ porPedido: 600, acabaEm: null, sobraNoFim: 6000, porDia: 2115, link: null });
  });
  it('sem o que gastou não há ritmo, e sem pedido não há custo por pedido', () => {
    expect(lerAnuncio({ ...INSTA, verba_gasta_centavos: 0, pedidos: 0 }, LIDO, false)).toMatchObject({ porPedido: null, acabaEm: null, sobraNoFim: null, porDia: 4736 });
  });
  it.each([
    ['o resumo velho', INSTA, true], ['o parado', { ...INSTA, situacao: 'pausada' }, false], ['o que já acabou', { ...INSTA, situacao: 'terminou' }, false],
    ['o recusado', { ...INSTA, situacao: 'recusada' }, false], ['o que acabou antes do resumo', { ...INSTA, fim: '2027-04-09' }, false], ['o que entrou no ar hoje', { ...INSTA, inicio: LIDO }, false],
    ['o que não tem dia para acabar', { ...INSTA, fim: null }, false],
  ])('%s não ganha ritmo nem dia em que a verba acaba', (_, item, velho) => {
    expect(lerAnuncio(item, LIDO, velho)).toMatchObject({ gasto: 42000, porPedido: 1500, acabaEm: null, sobraNoFim: null, porDia: null });
  });
  it('sem dia para acabar, a verba também não se diz; a situação que não se conhece vira "outra"', () => {
    expect(lerAnuncio({ ...INSTA, fim: null }, LIDO, false)!.verba).toBeNull();
    expect(lerAnuncio({ ...INSTA, situacao: 'recusada' }, LIDO, false)!.situacao).toBe('outra');
  });
  it('o que vem torto não derruba a lista: sem nome ou sem começo não entra, e o link só vale por https', () => {
    expect([lerAnuncio(null, LIDO, false), lerAnuncio({ ...INSTA, nome: '  ' }, LIDO, false), lerAnuncio({ ...INSTA, inicio: '01/04' }, LIDO, false)]).toEqual([null, null, null]);
    expect(lerAnuncio({ ...INSTA, link: 'javascript:alert(1)', verba_gasta_centavos: -5, pedidos: 'x' }, LIDO, false)).toMatchObject({ link: null, gasto: 0, pedidos: null });
  });
});
