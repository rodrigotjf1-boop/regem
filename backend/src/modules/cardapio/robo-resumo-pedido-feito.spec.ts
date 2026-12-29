import { BadRequestException } from '@nestjs/common';
import { chegadaDeQuemAcabouDePedir, conferirCorpoDoResumo, formaDoPedidoParaOCliente, pagamentoDoPedidoFeito, textoDoPedidoFeito } from './robo-resumo';
import { dicaDoResumoDaChegada, resumoDaChegadaAchou } from '../atendente/resumo-da-chegada';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O RESUMO DO PEDIDO JÁ FEITO (pedido do dono de 24/12/2026 — "assim que o cliente faz o pedido e vem para o whatsapp, enviar o
// resumo do pedido dele"). Dados fictícios.
const PEDIDO: any = {
  id: 'p1',
  canal: 'cardapio',
  displayId: '#98',
  numero: '12',
  status: 'confirmado',
  tipo: 'entrega',
  itens: [
    { descricao: 'X-Teste · Grande (Bacon extra, Cebola)', quantidade: 2, precoUnitario: 25.5, observacao: 'sem tomate' },
    { descricao: 'Refrigerante Lata', quantidade: 1, precoUnitario: 6, observacao: null },
  ],
  valorBruto: '57.00',
  taxaEntrega: '7.00',
  desconto: '5.00',
  total: '59.00',
  enderecoRua: 'Rua das Flores',
  enderecoNumero: '100',
  enderecoBairro: 'Centro',
  enderecoReferencia: 'portão azul',
  formaPagamento: 'dinheiro',
  trocoPara: '100',
  statusPagamento: 'na_entrega',
  observacao: 'tocar a campainha',
  codigoEntrega: '4321',
};

describe('o resumo do pedido já feito (textoDoPedidoFeito)', () => {
  it('os itens com as escolhas e a observação, os valores, a entrega, o pagamento com o troco, a situação e o código', () => {
    const { texto, situacao, numero } = textoDoPedidoFeito(PEDIDO);
    expect(numero).toBe('98');
    expect(situacao).toBe('aceito e em produção');
    expect(texto.startsWith('🧾 *Resumo do seu pedido nº 98*')).toBe(true);
    expect(texto).toContain('*2x X-Teste · Grande* — R$ 51,00');
    expect(texto).toContain('   + Bacon extra');
    expect(texto).toContain('   📝 _sem tomate_');
    expect(texto).toContain('*1x Refrigerante Lata* — R$ 6,00');
    expect(texto).toContain('Subtotal: R$ 57,00');
    expect(texto).toContain('Taxa de entrega: R$ 7,00');
    expect(texto).toContain('Desconto: −R$ 5,00');
    expect(texto).toContain('💰 *Total: R$ 59,00*');
    expect(texto).toContain('Rua das Flores, 100');
    expect(texto).toContain('Ref.: portão azul');
    expect(texto).toContain('💳 *Pagamento*\nDinheiro');
    expect(texto).toContain('📝 *Observação do pedido*\ntocar a campainha');
    expect(texto).toContain('📍 *Situação:* aceito e em produção');
    expect(texto).toContain('🔑 Código de entrega: *4321*');
    expect(texto).not.toContain('Pedido feito pelo');
  });

  it('retirada sem o endereço; o entregue não vira "a loja vai aceitar"; sem itens gravados, diz isso', () => {
    const t = textoDoPedidoFeito({ ...PEDIDO, tipo: 'retirada', status: 'entregue', itens: [] }).texto;
    expect(t).toContain('🏪 *Retirada na loja*');
    expect(t).not.toContain('Rua das Flores');
    expect(t).toContain('📍 *Situação:* entregue');
    expect(t).toContain('_(os itens não estão no pedido gravado)_');
    expect(t).not.toContain('Código de entrega'); // só na entrega aceita e ainda não entregue
  });

  // 25/12/2026: o frete grátis e a taxa de serviço do Anota Aí só vêm no detalhe — o resumo pulava da taxa para um total que não fechava.
  it('o pedido do Anota Aí com o desconto e a taxa só no detalhe: a conta fecha linha por linha; quando não fecha, fica como antes', () => {
    const anota = {
      ...PEDIDO,
      canal: 'anotaai',
      displayId: '243',
      desconto: '0.00',
      descontos: [{ alvo: 'DELIVERY_FEE', origem: 'frete', quemBanca: 'loja', rotulo: 'FRETEGRATI', valor: 7 }],
      taxasExtrasDetalhe: [{ tipo: 'addition_pol', rotulo: 'Taxa de serviço', valor: 0.99 }],
      total: '57.99', // 57 + 7 + 0,99 − 7
    };
    const t = textoDoPedidoFeito(anota).texto;
    expect(t).toContain('Subtotal: R$ 57,00\nTaxa de entrega: R$ 7,00\nDesconto da entrega: −R$ 7,00\nTaxa de serviço: R$ 0,99\n💰');
    expect(t).toContain('💰 *Total: R$ 57,99*');
    const naoFecha = textoDoPedidoFeito({ ...anota, total: '50.00' }).texto;
    expect(naoFecha).not.toContain('Taxa de serviço');
    // quem bancou a entrega grátis aparece; e a taxa gravada já líquida (a 99) não leva o desconto dela de novo
    const doCanal = [{ alvo: 'DELIVERY_FEE', origem: 'frete', quemBanca: 'marketplace', rotulo: 'x', valor: 7 }];
    expect(textoDoPedidoFeito({ ...anota, canal: 'ifood', descontos: doCanal }).texto).toContain(
      'Taxa de entrega: R$ 7,00\nDesconto da entrega (iFood): −R$ 7,00\nTaxa de serviço: R$ 0,99\n💰',
    );
    const liquida = textoDoPedidoFeito({ ...anota, canal: '99food', descontos: doCanal, taxaEntrega: '3.00', total: '60.99' }).texto;
    expect(liquida).toContain('Taxa de entrega: R$ 3,00\nTaxa de serviço: R$ 0,99\n💰 *Total: R$ 60,99*');
    expect(liquida).not.toContain('Desconto da entrega');
    // o do cardápio, com o desconto na coluna, segue igual
    expect(textoDoPedidoFeito(PEDIDO).texto).toContain('Taxa de entrega: R$ 7,00\nDesconto: −R$ 5,00\n');
  });

  it('o pedido de outro canal diz de onde veio e nunca mostra o código de entrega (o canal avisa o dele)', () => {
    const t = textoDoPedidoFeito({ ...PEDIDO, canal: 'anotaai', displayId: '243' }).texto;
    expect(t).toContain('Pedido feito pelo Anota Aí');
    expect(t).not.toContain('Código de entrega');
    expect(textoDoPedidoFeito({ ...PEDIDO, canal: 'ifood' }).texto).toContain('Pedido feito pelo iFood');
  });

  // Pedido do dono (25/12/2026): a retirada de graça da Anota AI só traz o detalhe do desconto (a coluna fica zerada). O resumo pulava do
  // "Subtotal: R$ 57,00" para o "Total: R$ 0,00", com "Dinheiro" no pagamento.
  it('o pedido que o prêmio cobriu inteiro: a linha "Desconto plano fidelidade" e "Nada a pagar", também o da Anota AI', () => {
    const deGraca = {
      ...PEDIDO, canal: 'anotaai', tipo: 'retirada', taxaEntrega: '0', desconto: '0.00', total: '0.00', formaPagamento: 'Dinheiro', trocoPara: '100',
      descontos: [{ origem: 'fidelidade', quemBanca: 'loja', rotulo: 'loyalty', valor: 57 }],
    };
    const t = textoDoPedidoFeito(deGraca).texto;
    expect(t).toContain('Subtotal: R$ 57,00\nDesconto plano fidelidade: −R$ 57,00\n💰 *Total: R$ 0,00*');
    expect(t).toContain('💳 *Pagamento*\nNada a pagar neste pedido 🎉');
    expect(t).not.toMatch(/Dinheiro|[Tt]roco/);
  });

  it('o bairro marcado com "~" (o que o cliente digitou, fora do cadastro) não aparece', () => {
    expect(textoDoPedidoFeito({ ...PEDIDO, enderecoBairro: '~Bairro digitado' }).texto).not.toContain('Bairro digitado');
  });

  // V170: o pedido que espera o Pix não está na loja — "a loja vai aceitar em instantes" era falso.
  it('o novo que espera o Pix (ou o sinal) diz que espera o pagamento, nunca que a loja vai aceitar; agendado, com o horário', () => {
    const pix = { ...PEDIDO, status: 'novo', formaPagamento: 'pix', statusPagamento: 'aguardando', trocoPara: null };
    const t = textoDoPedidoFeito(pix);
    expect(t.situacao).toBe('aguardando o pagamento do Pix — assim que ele cair, o pedido vai para a loja');
    expect(t.texto).toContain('💳 *Pagamento*\nPix — aguardando o pagamento');
    expect(t.texto).not.toContain('a loja vai aceitar');
    expect(t.texto).not.toContain('Código de entrega');
    expect(textoDoPedidoFeito({ ...pix, statusPagamento: 'na_entrega', sinalStatus: 'pendente' }).situacao).toContain('aguardando o pagamento do sinal');
    expect(textoDoPedidoFeito({ ...pix, formaPagamento: 'Pagamento online' }).situacao).toContain('aguardando o pagamento online');
    // Agendado para as 19:30 do dia seguinte (São Paulo), lido às 20:00 do dia anterior.
    const agendado = textoDoPedidoFeito({ ...pix, retiradaTipo: 'agendado', agendamento: '2026-12-25T22:30:00Z' }, { agora: new Date('2026-12-24T23:00:00Z') });
    expect(agendado.situacao).toBe('aguardando o pagamento do Pix — assim que ele cair, fica garantido para amanhã (sexta), 19:30');
    // Pago, ou a pagar na entrega: a loja é que vai aceitar.
    expect(textoDoPedidoFeito({ ...pix, statusPagamento: 'aprovado', pago: true }).situacao).toBe('recebido — a loja vai aceitar em instantes');
    expect(textoDoPedidoFeito({ ...PEDIDO, status: 'novo' }).situacao).toBe('recebido — a loja vai aceitar em instantes');
  });

  it('o cancelado diz o que houve com o dinheiro só quando se sabe: o prazo do Pix e a devolução do Pix que o Regem cobrou', () => {
    const c = { ...PEDIDO, status: 'cancelado', formaPagamento: 'pix' };
    expect(textoDoPedidoFeito({ ...c, statusPagamento: 'aguardando', motivoCancelamento: 'Pagamento PIX não recebido no prazo (10 min)' }).situacao).toBe('cancelado — o Pix não foi pago no prazo');
    expect(textoDoPedidoFeito({ ...c, statusPagamento: 'aguardando', motivoCancelamento: 'o cliente desistiu' }).situacao).toBe('cancelado a seu pedido');
    // O motivo (ERR-2054) por uma frase da lista; o que não é para o cliente ouvir não sai.
    expect(textoDoPedidoFeito({ ...c, statusPagamento: 'na_entrega', motivoCancelamento: 'FORA DA AREA DE ENTREGA (autorizado por Fulana Teste)' }).situacao).toBe('cancelado porque o endereço fica fora da nossa área de entrega');
    expect(textoDoPedidoFeito({ ...c, statusPagamento: 'na_entrega', motivoCancelamento: 'CLIENTE EM DEBITO (autorizado por Fulana Teste)' }).situacao).toBe('cancelado');
    expect(textoDoPedidoFeito({ ...c, statusPagamento: 'aprovado', pago: true, gatewayPaymentId: 'pg-1' }).situacao).toBe('cancelado — o valor pago no Pix volta sozinho para a mesma conta');
    // Pago no aplicativo (sem a cobrança do Regem): a devolução é com o aplicativo — nada se promete.
    expect(textoDoPedidoFeito({ ...c, canal: 'anotaai', formaPagamento: 'Pago online', statusPagamento: 'aprovado', pago: true }).situacao).toBe('cancelado');
  });

  it('a retirada não "sai para entrega"; o pronto diz o que vem agora', () => {
    expect(textoDoPedidoFeito({ ...PEDIDO, status: 'pronto' }).situacao).toBe('pronto — logo sai para a entrega');
    expect(textoDoPedidoFeito({ ...PEDIDO, status: 'despachado' }).situacao).toBe('saiu para entrega');
    expect(textoDoPedidoFeito({ ...PEDIDO, tipo: 'retirada', status: 'pronto' }).situacao).toBe('pronto para retirada');
    expect(textoDoPedidoFeito({ ...PEDIDO, tipo: 'retirada', status: 'despachado' }).situacao).toBe('aguardando a retirada no balcão');
  });
});

describe('a forma de pagamento para o cliente', () => {
  it('as formas do Regem pelo nome do caixa; o Pix pela situação; o pago online e o do app; a combinação', () => {
    expect(formaDoPedidoParaOCliente({ formaPagamento: 'Pix', statusPagamento: 'aprovado' })).toBe('Pix — pago ✅');
    expect(formaDoPedidoParaOCliente({ formaPagamento: 'pix', statusPagamento: 'aguardando' })).toBe('Pix — aguardando o pagamento');
    expect(formaDoPedidoParaOCliente({ formaPagamento: 'Ifood-online-pix-payin' })).toBe('Pago online (Pix)');
    expect(formaDoPedidoParaOCliente({ formaPagamento: 'Pago online' })).toBe('Pago online');
    expect(formaDoPedidoParaOCliente({ formaPagamento: 'Pago online', statusPagamento: 'aguardando' })).toBe('Pagamento online — aguardando a confirmação');
    expect(formaDoPedidoParaOCliente({ formaPagamento: 'OTHER' })).toBe('Pago pelo aplicativo');
    expect(formaDoPedidoParaOCliente({ formaPagamento: '' })).toBe('a combinar');
    // ERR-1978: o prêmio da fidelidade cobriu tudo (o pedido é gravado "a_combinar", com o desconto do tamanho dele).
    expect(formaDoPedidoParaOCliente({ formaPagamento: 'a_combinar', total: '0.00', desconto: '35.00' })).toBe('Nada a pagar neste pedido 🎉');
    expect(formaDoPedidoParaOCliente({ formaPagamento: 'dinheiro', total: '0.00', desconto: '0.00' })).not.toContain('Nada a pagar');
    expect(formaDoPedidoParaOCliente({ formaPagamento: 'cartao + dinheiro' })).toContain(' + ');
  });
});

describe('a chegada de quem acabou de pedir (a mensagem pronta do cardápio)', () => {
  it('a mensagem do botão do cardápio, com o número', () => {
    expect(chegadaDeQuemAcabouDePedir('Olá, acabei de fazer o pedido Nº 98 e queria saber sobre o pedido.')).toEqual({ numero: '98' });
    expect(chegadaDeQuemAcabouDePedir('acabei de fazer o pedido #T5')).toEqual({ numero: 'T5' });
    expect(chegadaDeQuemAcabouDePedir('Oi! Acabei de finalizar meu pedido numero 0189')).toEqual({ numero: '0189' });
    expect(chegadaDeQuemAcabouDePedir('Olá, acabei de fazer o pedido Nº #98 e queria saber sobre o pedido.')).toEqual({ numero: '98' });
    expect(chegadaDeQuemAcabouDePedir('acabei de fazer o pedido 98 e queria saber o tempo')).toEqual({ numero: '98' });
    expect(chegadaDeQuemAcabouDePedir('fiz o pedido 98 agora')).toEqual({ numero: '98' });
    expect(chegadaDeQuemAcabouDePedir('fiz agora o pedido nº 98')).toEqual({ numero: '98' });
  });
  it('sem número: o mais recente do telefone (na última hora)', () => {
    expect(chegadaDeQuemAcabouDePedir('boa noite, acabei de fazer um pedido')).toEqual({ numero: '' });
    expect(chegadaDeQuemAcabouDePedir('acabei de pedir pelo cardápio')).toEqual({ numero: '' });
    expect(chegadaDeQuemAcabouDePedir('acabei de realizar um novo pedido')).toEqual({ numero: '' });
    expect(chegadaDeQuemAcabouDePedir('fiz um pedido agora, chegou aí?')).toEqual({ numero: '' });
    // A página sem o número (a mensagem pronta sai com o "Nº" vazio).
    expect(chegadaDeQuemAcabouDePedir('Olá, acabei de fazer o pedido Nº  e queria saber sobre o pedido.')).toEqual({ numero: '' });
  });
  it('o número da frase que não é o do pedido não vira pedido ("10 minutos atrás", "2x bacon", "2 lanches", "45,90")', () => {
    for (const fala of [
      'acabei de fazer um pedido 10 minutos atrás',
      'acabei de fazer um pedido 2x bacon e uma coca',
      'acabei de pedir 2',
      'acabei de fazer o pedido 45,90 no total',
      'acabei de fazer um pedido 20h30',
    ])
      expect([fala, chegadaDeQuemAcabouDePedir(fala)]).toEqual([fala, { numero: '' }]);
  });
  it('quem quer pedir, pergunta ou fala de outra coisa não é a chegada', () => {
    expect(chegadaDeQuemAcabouDePedir('quero fazer um pedido')).toBeNull();
    expect(chegadaDeQuemAcabouDePedir('posso fazer o pedido agora?')).toBeNull();
    expect(chegadaDeQuemAcabouDePedir('acabei de chegar em casa')).toBeNull();
    expect(chegadaDeQuemAcabouDePedir('acabei de fazer o pagamento')).toBeNull();
    expect(chegadaDeQuemAcabouDePedir('')).toBeNull();
    expect(chegadaDeQuemAcabouDePedir(`acabei de fazer o pedido ${'x'.repeat(500)}`)).toBeNull();
    // O pedido ainda não feito, o que já atrasou ("cadê?") e o "pedir" que não é o pedido.
    expect(chegadaDeQuemAcabouDePedir('ainda não acabei de fazer o pedido')).toBeNull();
    expect(chegadaDeQuemAcabouDePedir('fiz um pedido e até agora não chegou')).toBeNull();
    expect(chegadaDeQuemAcabouDePedir('fiz um pedido ontem')).toBeNull();
    expect(chegadaDeQuemAcabouDePedir('acabei de pedir para mudar o endereço')).toBeNull();
  });
  it('o pedido feito no iFood ou na 99 não traz o telefone do cliente: o resumo seria o de outro pedido dele', () => {
    for (const fala of ['acabei de fazer um pedido pelo iFood', 'acabei de pedir pela 99', 'fiz um pedido agora na 99Food', 'acabei de fazer o pedido no app 99'])
      expect([fala, chegadaDeQuemAcabouDePedir(fala)]).toEqual([fala, null]);
    // "Nº 99" é o número do pedido; o do Anota Aí traz o telefone.
    expect(chegadaDeQuemAcabouDePedir('acabei de fazer o pedido Nº 99 e queria saber sobre o pedido.')).toEqual({ numero: '99' });
    expect(chegadaDeQuemAcabouDePedir('acabei de fazer um pedido pelo Anota Aí')).toEqual({ numero: '' });
  });
});

describe('o corpo da rota do resumo (V158)', () => {
  it('só o número, a chegada e a loja; o resto é 400', () => {
    expect(conferirCorpoDoResumo({ numero: ' 98 ', instancia: 'i', phoneNumberId: 'p' })).toEqual({ numero: '98', chegada: false });
    expect(conferirCorpoDoResumo({ numero: 98, chegada: true })).toEqual({ numero: '98', chegada: true });
    expect(conferirCorpoDoResumo(undefined)).toEqual({ numero: '', chegada: false });
    expect(() => conferirCorpoDoResumo({ numero: '98', telefone: '5500000000000' })).toThrow(BadRequestException);
    expect(() => conferirCorpoDoResumo({ chegada: 'sim' })).toThrow(BadRequestException);
    expect(() => conferirCorpoDoResumo({ numero: '9'.repeat(31) })).toThrow(BadRequestException);
    expect(() => conferirCorpoDoResumo([])).toThrow(BadRequestException);
  });
});

// ERR-2074 (28/12/2026): o cliente confirma o troco que o resumo mostrou, e o atendente dizia "não consigo ver o valor aqui".
describe('o pagamento do pedido feito, para o atendente', () => {
  it('em dinheiro, a forma e o troco que ele pediu', () => {
    expect(pagamentoDoPedidoFeito(PEDIDO, { trocoPara: 100, trocoPossivel: true })).toEqual({ forma: 'Dinheiro', trocoPara: 'R$ 100,00' });
  });
  it('sem troco pedido, com a forma que mudou para cartão ou com o pedido sem custo: nenhum troco', () => {
    expect(pagamentoDoPedidoFeito(PEDIDO, { trocoPara: null, trocoPossivel: true })).toEqual({ forma: 'Dinheiro' });
    expect(pagamentoDoPedidoFeito({ ...PEDIDO, formaPagamento: 'Cartão' }, { trocoPara: 100, trocoPossivel: false })).not.toHaveProperty('trocoPara');
    const semCusto = { ...PEDIDO, total: '0.00', valorPagoCliente: '0.00', desconto: '64.00', formaPagamento: 'a_combinar', pagamentos: [] };
    expect(pagamentoDoPedidoFeito(semCusto, { trocoPara: 100, trocoPossivel: true })).not.toHaveProperty('trocoPara');
  });
});

describe('a dica à IA depois do resumo da chegada', () => {
  it('mandado agora: a resposta pode ficar vazia e nada do resumo se repete', () => {
    const feito = { ok: true, dados: { ok: true, numero: '98', situacao: 'aceito e em produção', jaMandou: '🧾 *Resumo…*' } };
    expect(resumoDaChegadaAchou(feito)).toBe(true);
    const d = dicaDoResumoDaChegada(feito);
    expect(d).toContain('JÁ MANDOU a ele o resumo completo');
    expect(d).toContain('a sua resposta pode ficar vazia');
    expect(d).toContain('nº 98');
  });
  it('já mandado há pouco: não manda de novo; não achou: diz que nada saiu; o envio falhou: o texto vai para a IA mandar', () => {
    const jaFoi = dicaDoResumoDaChegada({ ok: true, dados: { ok: true, numero: '98', situacao: 'aceito e em produção', jaMandadoHaPouco: true } });
    expect(jaFoi).toContain('já foi mandado há poucos minutos');
    // Nada saiu nesta vez: a resposta não pode ficar vazia (a trava leria como resposta sem texto).
    expect(jaFoi).not.toContain('pode ficar vazia');
    expect(jaFoi).toContain('diga numa frase que o resumo está logo acima e a situação do pedido');
    const naoAchou = { ok: true, dados: { ok: false, motivo: 'sem_pedido', mensagem: 'Este telefone não tem pedido.' } };
    expect(resumoDaChegadaAchou(naoAchou)).toBe(false);
    expect(dicaDoResumoDaChegada(naoAchou)).toContain('nenhum resumo foi mandado');
    expect(dicaDoResumoDaChegada({ ok: true, dados: { ok: true, resumo: 'TEXTO DO RESUMO' } })).toContain('TEXTO DO RESUMO');
  });
  it('sem tentativa ou com a ferramenta caída: nenhuma dica', () => {
    expect(dicaDoResumoDaChegada(null)).toBe('');
    expect(dicaDoResumoDaChegada({ ok: false, dados: { erro: 'x' } })).toBe('');
    expect(resumoDaChegadaAchou({ ok: false })).toBe(false);
  });
});
