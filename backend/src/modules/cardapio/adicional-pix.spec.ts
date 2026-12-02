import {
  VALIDADE_DO_PIX_DO_ADICIONAL_MIN,
  avisoDoPixNaConferencia,
  descricaoDoQueEntra,
  doQueOPixPaga,
  ehPixDaEntrega,
  ehPixDoPagamento,
  textoDaLojaConfirmou,
  textoDoAlerta,
  textoDoCasoDoEstorno,
  textoDoNaoEntrou,
  textoDoPagoAplicado,
  textoDoPagoPedido,
  textoDoPix,
  textoDoVencido,
} from './adicional-pix';

// O Pix do item novo no pedido já pago (mig 373): o que o cliente e a equipe leem em cada passo.
describe('Pix do item novo — os textos', () => {
  // 28/11: era 5 min e o código vencia antes de o cliente conseguir pagar ("o pix dizia 5 min só que já era criado e
  // expirava") — o mesmo prazo do Pix do pedido, que o cliente paga sem problema.
  it('o Pix vale 10 minutos (o mesmo do Pix do pedido) e o cliente lê isso antes de pagar', () => {
    expect(VALIDADE_DO_PIX_DO_ADICIONAL_MIN).toBe(10);
    expect(textoDoPix('57', '1x Coca lata', 6)).toBe(
      [
        'Aqui está o Pix de R$ 6,00 para pôr 1x Coca lata no pedido nº 57 👇',
        'Vale por 10 minutos. Assim que o pagamento cair, o item entra no pedido e eu te aviso aqui.',
        'Se não for pago a tempo, o código expira e o pedido pode sair sem o item.',
      ].join('\n'),
    );
  });

  it('pago (na hora ou pela loja), vencido e o que não entrou — o valor volta pela instituição financeira', () => {
    expect(textoDoPagoAplicado('57', '1x Coca lata', 40)).toBe('✅ Pagamento recebido! 1x Coca lata entrou no pedido nº 57.\nTotal: R$ 40,00.');
    expect(textoDoPagoPedido('57', '1x Coca lata')).toBe('✅ Pagamento recebido! Pedi à loja para pôr 1x Coca lata no pedido nº 57 ⏳ Te confirmo aqui em instantes.');
    expect(textoDaLojaConfirmou('57', '1x Coca lata', 40)).toBe('✅ A loja confirmou: 1x Coca lata entrou no pedido nº 57.\nTotal: R$ 40,00.');
    expect(textoDaLojaConfirmou(null, '1x Coca lata', null)).toBe('✅ A loja confirmou: 1x Coca lata entrou no pedido.');
    expect(textoDoVencido('57', '1x Coca lata')).toMatch(/^O Pix para pôr 1x Coca lata no pedido nº 57 expirou sem pagamento, e o pedido segue como estava\./);
    const nao = textoDoNaoEntrou('57', '1x Coca lata', 6);
    expect(nao).toMatch(/^Recebi o Pix de R\$ 6,00, mas não deu para pôr 1x Coca lata no pedido nº 57/);
    expect(nao).toMatch(/será devolvido automaticamente para a mesma conta, pela instituição financeira/);
  });

  it('o alerta da Central: "segure o pedido" enquanto espera o Pix e enquanto a mudança paga entra', () => {
    expect(textoDoAlerta({ numero: '57', descricao: '1x Coca lata', valor: 6, situacao: 'aguardando' })).toBe(
      'Pedido #57: o robô está pondo 1x Coca lata (R$ 6,00) e espera o Pix do cliente. Segure o pedido: não libere até a conclusão.',
    );
    for (const situacao of ['pago', 'pedido_a_loja'])
      expect(textoDoAlerta({ numero: '57', descricao: '1x Coca lata', valor: 6, situacao })).toMatch(/foi pago — a mudança está entrando\. Segure o pedido/);
  });

  it('o caso urgente do estorno que não saiu diz o gateway e o motivo', () => {
    expect(
      textoDoCasoDoEstorno({ numero: '57', descricao: '1x Coca lata', valor: 6, gateway: 'pagseguro', motivo: 'PagBank 400' }),
    ).toBe('O estorno do Pix do item novo do pedido #57 (1x Coca lata, R$ 6,00) não saiu: devolva o valor ao cliente pelo app do PagBank. Motivo do PagBank: PagBank 400');
  });

  it('a descrição do que entra', () => {
    expect(descricaoDoQueEntra({ tipo: 'por', entra: { quantidade: 2, descricao: 'Coca lata' } })).toBe('2x Coca lata');
    expect(descricaoDoQueEntra({ tipo: 'tirar' })).toBe('o item');
  });
});

// C9 (RE-2): o Pix só da TAXA DE ENTREGA da retirada já paga no Pix que vira entrega — os mesmos passos, os textos da entrega.
describe('Pix da taxa de entrega (C9) — os textos', () => {
  const virar = { tipo: 'endereco', virarEntrega: true, para: { rua: 'Rua Ipê', numero: '45' } };
  const d = descricaoDoQueEntra(virar);

  it('a descrição diz para onde vai — e é por ela que cada texto escolhe a versão da entrega (a do item começa pela quantidade)', () => {
    expect(d).toBe('entrega na Rua Ipê, 45');
    expect(descricaoDoQueEntra({ tipo: 'endereco', virarEntrega: true, para: {} })).toBe('entrega');
    expect([ehPixDaEntrega(d), ehPixDaEntrega('1x Coca lata'), ehPixDaEntrega(null)]).toEqual([true, false, false]);
    expect([doQueOPixPaga(d), doQueOPixPaga('1x Coca lata')]).toEqual(['da taxa de entrega', 'do item novo']);
  });

  it('a conferência, o código, o pago (na hora ou pela loja), o vencido e o que não entrou', () => {
    expect(avisoDoPixNaConferencia(8, { entrega: true })).toBe(
      'O pedido já foi pago no Pix. Para virar entrega, eu te mando um Pix da taxa de R$ 8,00.\n' +
        'Ele vale 10 minutos: se não for pago a tempo, o código expira e o pedido continua para retirar.',
    );
    expect(textoDoPix('123', d, 8)).toBe(
      [
        'Aqui está o Pix de R$ 8,00 da entrega do pedido nº 123 👇',
        'Vale por 10 minutos. Assim que o pagamento cair, o pedido vira entrega e eu te aviso aqui.',
        'Se não for pago a tempo, o código expira e o pedido continua para retirar.',
      ].join('\n'),
    );
    expect(textoDoPagoAplicado('123', d, 47)).toBe('✅ Pagamento recebido! O pedido nº 123 agora é entrega na Rua Ipê, 45.\nTotal: R$ 47,00.');
    expect(textoDoPagoPedido('123', d)).toBe('✅ Pagamento recebido! Pedi à loja para o pedido nº 123 virar entrega na Rua Ipê, 45 ⏳ Te confirmo aqui em instantes.');
    expect(textoDaLojaConfirmou('123', d, 47)).toBe('✅ A loja confirmou: o pedido nº 123 agora é entrega na Rua Ipê, 45.\nTotal: R$ 47,00.');
    expect(textoDoVencido('123', d)).toBe(
      'O Pix da entrega do pedido nº 123 expirou sem pagamento, e o pedido continua para retirar. Se ainda quiser a entrega, é só me dizer.',
    );
    expect(textoDoNaoEntrou('123', d, 8).split('\n')[0]).toBe('Recebi o Pix de R$ 8,00, mas não deu para o pedido nº 123 virar entrega agora.');
  });

  it('o alerta da Central e o caso do estorno dizem que é a taxa de entrega', () => {
    expect(textoDoAlerta({ numero: '123', descricao: d, valor: 8, situacao: 'aguardando' })).toBe(
      'Pedido #123: a retirada vai virar entrega na Rua Ipê, 45 e o robô espera o Pix da taxa (R$ 8,00). Segure o pedido: não libere até a conclusão.',
    );
    expect(textoDoAlerta({ numero: '123', descricao: d, valor: 8, situacao: 'pago' })).toContain('o Pix da taxa de entrega (R$ 8,00) foi pago');
    expect(textoDoCasoDoEstorno({ numero: '123', descricao: d, valor: 8, gateway: 'mercadopago', motivo: 'x' })).toContain(
      'O estorno do Pix da taxa de entrega do pedido #123 (entrega na Rua Ipê, 45, R$ 8,00) não saiu',
    );
  });
});

// C14 P1b (FP-2, FP-7b — `mockups/regem-forma-pagamento-cpf.html`): o Pix AGORA do pagamento do pedido pago na entrega.
describe('Pix do pagamento (C14 P1b) — os textos', () => {
  const tudo = 'pagamento: tudo no Pix';
  const parte = 'pagamento: Pix R$ 20,00 + Dinheiro R$ 25,00 (troco para R$ 50,00)';

  it('a descrição vem da forma: "tudo no Pix" sem porta, ou a forma inteira', () => {
    expect(descricaoDoQueEntra({ tipo: 'forma', partes: [], pix: 45, para: 'Pix' })).toBe(tudo);
    expect(
      descricaoDoQueEntra({ tipo: 'forma', partes: [{ forma: 'entrega', meio: 'dinheiro', valor: 25 }], pix: 20, para: 'Pix R$ 20,00 + Dinheiro R$ 25,00 (troco para R$ 50,00)' }),
    ).toBe(parte);
    expect(ehPixDoPagamento(tudo)).toBe(true);
    expect(ehPixDoPagamento('1x Coca lata')).toBe(false);
    expect(ehPixDaEntrega(tudo)).toBe(false);
    expect(doQueOPixPaga(tudo)).toBe('do pagamento');
  });

  it('o código, o pago (tudo e parte), a loja confirmou, o vencido, o não entrou e o alerta', () => {
    expect(textoDoPix('57', tudo, 45)).toBe(
      [
        'Aqui está o Pix de R$ 45,00 do pedido nº 57 👇',
        `Vale por ${VALIDADE_DO_PIX_DO_ADICIONAL_MIN} minutos. Assim que o pagamento cair, eu te aviso aqui.`,
        'Se não for pago a tempo, o código expira e o pedido continua como estava, para pagar na entrega.',
      ].join('\n'),
    );
    expect(textoDoPagoAplicado('57', tudo, 45)).toBe('✅ Pix recebido! O pedido nº 57 está pago: o entregador não cobra nada.');
    expect(textoDoPagoAplicado('57', parte, 45)).toBe('✅ Pix recebido! O pagamento do pedido nº 57 agora é Pix R$ 20,00 + Dinheiro R$ 25,00 (troco para R$ 50,00).');
    expect(textoDoPagoPedido('57', tudo)).toContain('Pedi à loja para registrar o pagamento do pedido nº 57');
    expect(textoDaLojaConfirmou('57', tudo, 45)).toBe('✅ A loja confirmou: o pedido nº 57 está pago, e o entregador não cobra nada.');
    expect(textoDaLojaConfirmou('57', parte, 45)).toContain('o pagamento do pedido nº 57 agora é Pix R$ 20,00 + Dinheiro');
    expect(textoDoVencido('57', tudo)).toBe(
      'O Pix do pedido nº 57 expirou sem pagamento, e o pedido continua como estava, para pagar na entrega. Se ainda quiser pagar no Pix, é só me dizer.',
    );
    expect(textoDoNaoEntrou('57', tudo, 45)).toContain('não deu para registrar o pagamento do pedido nº 57 agora: ele segue para pagar na entrega, como estava.');
    expect(textoDoAlerta({ numero: '57', descricao: tudo, valor: 45, situacao: 'aguardando' })).toContain('o cliente vai pagar R$ 45,00 no Pix agora');
    expect(textoDoAlerta({ numero: '57', descricao: tudo, valor: 45, situacao: 'pago' })).toContain('o pagamento do pedido está mudando');
    expect(textoDoCasoDoEstorno({ numero: '57', descricao: tudo, valor: 45, gateway: 'mercadopago', motivo: 'x' })).toContain('O estorno do Pix do pagamento do pedido #57');
  });
});
