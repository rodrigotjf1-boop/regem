import { motivoDoCancelamentoParaOCliente as dizer } from './motivo-do-cancelamento';

// POR QUE O PEDIDO FOI CANCELADO, DITO AO CLIENTE (ERR-2054, a noite de 26/12/2026). Os textos são do jeito que a equipe escreve (sem
// acento, com erro de digitação e com o nome de quem liberou) — os nomes daqui são inventados.
describe('o motivo do cancelamento para o cliente', () => {
  it('o que a equipe escreveu vira uma frase da lista, sem o nome de quem autorizou', () => {
    const casos: [string, string][] = [
      ['FORA DA AREA DE ENTREGA (autorizado por Fulana Teste)', ' porque o endereço fica fora da nossa área de entrega'],
      ['cliente fora da area de entrega (autorizado por Fulana Teste)', ' porque o endereço fica fora da nossa área de entrega'],
      ['problema com falta de energia (autorizado por Fulana Teste)', ' por causa de uma falta de energia na loja'],
      ['pediu duas vezes (autorizado por Fulana Teste)', ' porque estava repetido (havia outro pedido igual)'],
      ['cliente fez 2 pedidos iguais', ' porque estava repetido (havia outro pedido igual)'],
      ['cliente nao retirou pedido', ' porque não foi retirado na loja'],
      ['nao veio retirar pedido', ' porque não foi retirado na loja'],
      ['O cliente não veio buscar', ' porque não foi retirado na loja'],
      ['endereço sem numero e cliente nao atende telefone', ' porque o endereço de entrega estava incompleto'],
      ['entregador não achou o endereço', ' porque o endereço de entrega não foi encontrado'],
      ['nao atendeu entregador e nem contato loja', ' porque não conseguimos falar com você'],
      ['estamos sem o produto no momento', ' porque um item do pedido estava em falta'],
      ['estamos sem suco e não conseguimos contato com o cliente', ' porque um item do pedido estava em falta'],
      ['sem motoboy', ' porque não havia entregador disponível'],
      ['fechados', ' porque a loja já estava fechada'],
      ['cliente solicitou cancelamento', ' a seu pedido'],
      ['Cancelado pelo cliente (WhatsApp)', ' a seu pedido'],
    ];
    for (const [texto, frase] of casos) expect([texto, dizer(texto)]).toEqual([texto, frase]);
  });

  it('o que não é para o cliente ouvir, e o que não se sabe, fica com a equipe (null) — nunca o texto dela', () => {
    for (const t of [
      'CLIENTE EM DEBITO fixar contato nao pagou',
      'problema com cliente',
      'cliente bloqueado',
      'pix nao esta indo',
      'cliente nao quiz receber',
      'erro ao lançar',
      'cancelou', // não diz quem
      'cancelado (autorizado por Fulana Teste)',
      'falta de troco',
      'estamos sem troco',
      'produto não encontrado',
    ])
      expect([t, dizer(t)]).toEqual([t, null]);
  });

  it('sem motivo, só o nome de quem liberou, o canal sem motivo e o pedido de teste: nada a dizer', () => {
    for (const t of [null, undefined, '', '  ', '(autorizado por Fulana Teste)', 'autorizado por Fulana Teste', 'cancelado pelo ifood', 'teste de estorno parcial']) expect([t, dizer(t)]).toEqual([t, '']);
  });

  it('o nome de quem autorizou nunca decide a frase', () => {
    expect(dizer('mudou de ideia (autorizado por Pedro da Luz)')).toBeNull();
    expect(dizer('(autorizado por Ana Teste)')).toBe('');
  });
});
