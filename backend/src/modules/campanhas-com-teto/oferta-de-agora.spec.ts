import { citaOPreco, ofertaMudou, trocarPreco, type LidaAgora } from './oferta-de-agora';

// O preço dentro do texto, sem banco: achar o que a mensagem diz e trocar só ele.

describe('o preço que a mensagem diz', () => {
  it.each([
    ['por R$ 29,90.', 2990], ['por R$ 29,90', 2990], ['a 29,90 só hoje', 2990], ['R$29.90!', 2990], ['por 29,9', 2990], ['R$ 1.234,56 no total', 123456], ['por R$ 30', 3000], ['por 30 reais', 3000],
    ['de R$ 34,80 por R$ 29,90', 2990],
  ])('%s', (texto, centavos) => expect(citaOPreco(texto, centavos)).toBe(true));
  it.each([
    ['são 30 anos de casa', 3000], ['dia 29.90.10', 2990], ['por R$ 129,90', 2990], ['por R$ 29,905', 2990], ['por R$ 29,95', 2990], ['pedido 2990', 2990], ['por R$ 1.229,90', 2990],
  ])('não é o preço: %s', (texto, centavos) => expect(citaOPreco(texto, centavos)).toBe(false));

  it('troca só o preço que mudou, do jeito que ele estava escrito', () => {
    expect(trocarPreco('De R$ 34,80 por R$ 29,90, até 29/90.', 2990, 3190)).toBe('De R$ 34,80 por R$ 31,90, até 29/90.');
    expect(trocarPreco('Só 29,90! Isso, R$29,90.', 2990, 3200)).toBe('Só 32,00! Isso, R$32,00.');
    expect(trocarPreco('Por R$ 30, ou 30 reais.', 3000, 3200)).toBe('Por R$ 32, ou 32 reais.');
    expect(trocarPreco('Por R$ 30.', 3000, 3250)).toBe('Por R$ 32,50.');
    expect(trocarPreco('Por R$ 999,90.', 99990, 123456)).toBe('Por R$ 1.234,56.');
    expect(trocarPreco('Há 30 anos, por R$ 30.', 3000, 2900)).toBe('Há 30 anos, por R$ 29.');
  });
  it('o preço trocado é achado de novo', () => {
    for (const para of [1, 50, 990, 3000, 3190, 123456, 9999999]) expect(citaOPreco(trocarPreco('Tem por R$ 29,90 aqui.', 2990, para), para)).toBe(true);
  });
});

describe('o que a mensagem anuncia ainda vale?', () => {
  const lida = (o: Partial<LidaAgora> = {}): LidaAgora => ({
    mensagem: 'Praça Duplo por R$ 29,90', conta: { preco: 2990 }, produtoId: 'p', variacaoId: null, produto: 'Praça Duplo', ativo: true, noCardapio: true, pausado: false, precoVenda: '34.80', precoCardapio: null,
    precoPromocional: '29.90', variacoes: [], ...o,
  });
  const fora = { tipo: 'fora', produto: 'Praça Duplo' };
  it('sem mudança, com o preço de outro e sem preço nenhum', () => {
    expect([ofertaMudou(lida()), ofertaMudou(lida({ precoPromocional: null }))]).toEqual([null, { tipo: 'preco', produto: 'Praça Duplo', de: 2990, para: 3480 }]);
    expect(ofertaMudou(lida({ mensagem: 'Tem Praça Duplo', precoPromocional: null }))).toBeNull();
  });
  it('sem prato conhecido não há o que conferir; o prato apagado do cadastro está fora', () => {
    expect(ofertaMudou(lida({ produtoId: null, conta: null, produto: null }))).toBeNull();
    expect(ofertaMudou(lida({ produtoId: null, produto: null }))).toEqual({ tipo: 'fora', produto: null });
  });
  it('fora: inativo, pausado, tirado do cardápio, ou com o preço zerado', () => {
    expect([lida({ ativo: false }), lida({ pausado: true }), lida({ noCardapio: false }), lida({ precoVenda: '0', precoPromocional: null })].map(ofertaMudou)).toEqual([fora, fora, fora, fora]);
  });
  it('o prato que só se vende no salão nunca esteve no cardápio digital: basta estar à venda', () => {
    const doSalao = { conta: null, noCardapio: false, mensagem: 'Hoje tem rodízio' };
    expect([ofertaMudou(lida(doSalao)), ofertaMudou(lida({ ...doSalao, pausado: true }))]).toEqual([null, fora]);
  });
});
