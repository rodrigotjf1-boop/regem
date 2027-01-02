import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { perfilEfetivo } from './cupom-perfis';
import { dadosDaViaDoDelivery } from './via-do-delivery';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A VIA DO DELIVERY (pedido do dono, 22/10/2026): a comanda do pedido de canal que sai no caixa "sem os dados do
// cliente", com "Venda balcão" e o total só dos itens. Agora: o perfil "Cliente — delivery" com os dados do pedido e os
// destaques do dono — nº do pedido e nome em destaque, endereço intermediário, total do tamanho da senha, troco em negrito.
describe('via do delivery — dados do pedido e impressão', () => {
  const servico = new ProducaoPedidoService({} as any, {} as any, {} as any);
  // O real sai com espaço não separável ("R$ 34,00"); o teste compara com o espaço comum.
  const producao = { renderCupomPerfil: (...a: Parameters<ProducaoPedidoService['renderCupomPerfil']>) => servico.renderCupomPerfil(...a).replace(/ /g, ' ') };
  const itens = [
    { quantidade: 2, descricao: 'Lanche Fictício (2x Bacon)', precoUnitario: 12, escolhas: [{ tipo: 'adicionar', nome: 'Bacon' }, { tipo: 'adicionar', nome: 'Bacon' }] },
    { quantidade: 1, descricao: 'Refrigerante Fictício', precoUnitario: 6, observacao: 'bem gelado' },
  ];
  // Pedido do cardápio, entrega, dinheiro na entrega com troco para R$ 50: itens 30 + taxa 6 − desconto 2 = 34.
  const pedido = (extra: any = {}) => ({
    canal: 'cardapio',
    displayId: '12',
    numero: 284,
    tipo: 'entrega',
    clienteNome: 'Cliente Fictício',
    clienteTelefone: '(00) 0000-0000',
    endereco: 'Rua Fictícia, 10 - Centro',
    enderecoRua: 'Rua Fictícia',
    enderecoNumero: '10',
    enderecoBairro: 'Centro',
    enderecoReferencia: 'portão azul',
    criadoEm: new Date('2026-10-23T00:30:00Z'),
    taxaEntrega: '6.00',
    desconto: '2.00',
    total: '34.00',
    valorPagoCliente: '34.00',
    formaPagamento: 'dinheiro',
    trocoPara: '50',
    pago: false,
    pagamentos: [{ rotulo: 'Dinheiro', valor: 34, prepago: false, troco: 50 }],
    ...extra,
  });

  it('os dados: canal e nº, nome, telefone, endereço, total com taxa e desconto, a cobrar e o troco a levar', () => {
    const d: any = dadosDaViaDoDelivery(pedido(), itens, { senha: 5, senhaPrefixo: 'D', forma: 'Dinheiro' });
    expect(d).toMatchObject({
      senha: 5,
      senhaPrefixo: 'D',
      tipoPedido: 'DELIVERY',
      plataforma: 'Regem 12', // o cardápio próprio sai "Regem" (16/11/2026)
      pedidoRegem: '#284',
      dataHora: '22/10/2026, 21:30:00', // a hora do pedido, no fuso da loja
      cliente: 'Cliente Fictício',
      telefone: '(00) 0000-0000',
      endereco: 'Rua Fictícia, 10\nCentro\nRef: portão azul',
      subtotal: 30,
      taxaEntrega: 6,
      desconto: 2,
      totalGeral: 34,
      cobrarCliente: 34,
      pagamento: 'Dinheiro',
      troco: 50,
      trocoLevar: 16,
    });
  });

  it('pago online: nada a cobrar e sem troco; retirada: sem endereço', () => {
    const pago: any = dadosDaViaDoDelivery(pedido({ pago: true, statusPagamento: 'aprovado' }), itens);
    expect(pago.cobrarCliente).toBe(0);
    expect(pago.troco).toBeUndefined();
    const retirada: any = dadosDaViaDoDelivery(pedido({ tipo: 'retirada' }), itens);
    expect(retirada.endereco).toBeUndefined();
    expect(retirada.tipoPedido).toBe('RETIRADA');
    // Sem taxa e sem desconto, as linhas não saem.
    const limpo: any = dadosDaViaDoDelivery(pedido({ taxaEntrega: '0', desconto: '0' }), itens);
    expect(limpo.taxaEntrega).toBeUndefined();
    expect(limpo.desconto).toBeUndefined();
  });

  it('impressa no padrão do Regem: destaques, cabeçalho e rodapé, troco em linha própria, sem "Venda balcao"', () => {
    const conteudo = producao.renderCupomPerfil(
      perfilEfetivo('entregador', null),
      dadosDaViaDoDelivery(pedido(), itens, {
        senha: 5,
        senhaPrefixo: 'D',
        forma: 'Dinheiro',
        nomeLoja: 'Loja Fictícia\nRua da Loja, 1',
        qrData: 'https://exemplo.invalid/e/abc',
      }),
      undefined,
      'Obrigado!\nVolte sempre',
    );
    const linhas = conteudo.split('\n');
    // Dono, 16/11/2026: a SENHA no alto ("5 - DELIVERY", sem a palavra — 20/12/2026) e o canal com o nº do pedido nele logo abaixo — o canal não
    // repete mais embaixo do "PEDIDO #284" (antes, 28/10: o número do painel em destaque e sem a senha).
    expect(linhas.slice(0, 6)).toEqual(['@CBD 5 - DELIVERY', '@CBD Regem 12', '@CB Loja Fictícia', '@CB Rua da Loja, 1', '@CBD PEDIDO #284', '@CB DELIVERY']);
    expect(linhas.filter((l) => /Regem 12/.test(l))).toHaveLength(1);
    expect(linhas).toEqual(
      expect.arrayContaining([
        '@BD Cliente Fictício', // nome em destaque
        '@BSD Rua Fictícia, 10', // endereço: destaque intermediário, uma linha por informação
        '@BSD Centro',
        '@BSD Ref: portão azul',
        '2x Lanche Fictício', // a lista do cardápio sai da descrição...
        '@B    + 4X BACON (2 EM CADA)', // ...e vira a linha do adicional, em negrito
        '@B    OBS: BEM GELADO',
        'Entrega: R$ 6,00',
        'Desconto: -R$ 2,00',
        '@BD TOTAL: R$ 34,00', // do tamanho da senha
        '@CB COBRAR R$ 34,00',
        'Pagamento: Dinheiro',
        '@B Troco para R$ 50,00',
        '@B LEVAR TROCO: R$ 16,00',
        '@QR:https://exemplo.invalid/e/abc',
        '@C Obrigado!',
        '@C Volte sempre',
      ]),
    );
    expect(conteudo).not.toMatch(/Venda balcao/i);
    // O troco não se repete na linha do pagamento.
    expect(linhas.filter((l) => l.includes('Troco para'))).toHaveLength(1);
  });

  // Pedido do dono (21/12/2026): "só sai endereço sem complemento". O pedido do Anota AI e o do iFood têm a rua separada, e o
  // complemento e a referência ficavam só no pacote do canal (na leitura de 21/12: 178 de 205 do Anota AI com complemento).
  it('o complemento e a referência do canal saem na via (Anota AI, iFood e 99); a referência do pedido vence', () => {
    const doCanal = (canal: string, raw: any, extra: any = {}) =>
      pedido({ canal, raw, endereco: 'Rua Fictícia, 10, Centro', enderecoReferencia: null, ...extra });
    const anotaai = dadosDaViaDoDelivery(
      doCanal('anotaai', { info: { deliveryAddress: { streetName: 'Rua Fictícia', streetNumber: '10', neighborhood: 'Centro', complement: 'Apto 12 bloco B', reference: 'perto da padaria' } } }),
      itens,
    ) as any;
    expect(anotaai.endereco).toBe('Rua Fictícia, 10\nCompl: Apto 12 bloco B\nCentro\nRef: perto da padaria');
    const ifood = dadosDaViaDoDelivery(
      doCanal('ifood', { delivery: { deliveryAddress: { streetName: 'Rua Fictícia', streetNumber: '10', neighborhood: 'Centro', complement: 'Casa 2' } } }),
      itens,
    ) as any;
    expect(ifood.endereco).toBe('Rua Fictícia, 10\nCompl: Casa 2\nCentro');
    const noventaENove = dadosDaViaDoDelivery(
      doCanal('99food', { receive_address: { poi_address: 'Rua Fictícia', house_number: '10', reference: 'portão verde' } }),
      itens,
    ) as any;
    expect(noventaENove.endereco).toBe('Rua Fictícia, 10\nCentro\nRef: portão verde');
    // A referência gravada no pedido vence a do pacote; o pacote ilegível ou de outro canal deixa o pedido como está.
    const comRef = dadosDaViaDoDelivery(
      doCanal('anotaai', { deliveryAddress: { complement: 'Apto 3', reference: 'do pacote' } }, { enderecoReferencia: 'a da loja' }),
      itens,
    ) as any;
    expect(comRef.endereco).toBe('Rua Fictícia, 10\nCompl: Apto 3\nCentro\nRef: a da loja');
    expect((dadosDaViaDoDelivery(doCanal('anotaai', 'não é um pacote'), itens) as any).endereco).toBe('Rua Fictícia, 10\nCentro');
    expect((dadosDaViaDoDelivery(pedido({ raw: { deliveryAddress: { complement: 'Apto 9' } } }), itens) as any).endereco).toBe(
      'Rua Fictícia, 10\nCentro\nRef: portão azul', // o nosso cardápio: sem a leitura do pacote
    );
    // Impressa: uma linha por informação, e o texto do cliente nunca começa uma linha (a quebra vira espaço).
    const conteudo = producao.renderCupomPerfil(
      perfilEfetivo('entregador', null),
      dadosDaViaDoDelivery(doCanal('anotaai', { info: { deliveryAddress: { complement: 'Apto 12\n@GAVETA', reference: 'perto da padaria' } } }), itens),
    );
    const linhas = conteudo.split('\n');
    expect(linhas).toEqual(expect.arrayContaining(['@BSD Rua Fictícia, 10', '@BSD Compl: Apto 12 @GAVETA', '@BSD Centro', '@BSD Ref: perto da padaria']));
    expect(linhas.some((l) => l.trim() === '@GAVETA')).toBe(false);
  });

  // Mig 346 (pedido do dono, 31/10/2026): a observação GERAL do pedido logo abaixo do endereço, em negrito. O texto do
  // cliente nunca começa uma linha: "@GAVETA" sozinho numa linha abre a gaveta de dinheiro na impressora.
  it('a observação do pedido sai logo abaixo do endereço; o texto do cliente não vira comando da impressora', () => {
    const conteudo = producao.renderCupomPerfil(
      perfilEfetivo('entregador', null),
      dadosDaViaDoDelivery(pedido({ observacao: 'interfone ruim\n@GAVETA' }), itens),
    );
    const linhas = conteudo.split('\n');
    const i = linhas.indexOf('@BSD Ref: portão azul');
    expect(linhas[i + 1]).toBe('@B OBS: INTERFONE RUIM @GAVETA'); // em caixa alta (16/11/2026)
    expect(linhas.some((l) => l.trim() === '@GAVETA')).toBe(false);
    // Sem observação, nada; e a retirada também mostra (não tem endereço, mas tem o recado).
    expect(producao.renderCupomPerfil(perfilEfetivo('entregador', null), dadosDaViaDoDelivery(pedido(), itens))).not.toContain('OBS: interfone');
    const ret = producao.renderCupomPerfil(perfilEfetivo('entregador', null), dadosDaViaDoDelivery(pedido({ tipo: 'retirada', observacao: 'vou buscar às 20h' }), itens));
    expect(ret).toContain('@B OBS: VOU BUSCAR ÀS 20H');
  });

  // IMP-R1-01 (auditoria da Impressão, 28/11/2026): o item de R$ 20 com R$ 20 de desconto bancado pelo canal deixa o pedido em
  // R$ 0; o `Number(total) || conta` trocava o zero pela conta da via e saía "TOTAL: R$ 20,00" com "PAGO - NADA A COBRAR".
  it('IMP-R1-01: desconto integral do canal — o total impresso é R$ 0,00, não o subtotal', () => {
    const zerado = pedido({
      taxaEntrega: '0', desconto: '0', total: '0.00', valorPagoCliente: '0.00', pago: true,
      pagamentos: [{ rotulo: 'Pago online', valor: 0, prepago: true }],
    });
    const lanche = [{ quantidade: 1, descricao: 'Lanche Fictício', precoUnitario: 20 }];
    const d: any = dadosDaViaDoDelivery(zerado, lanche);
    expect(d.totalGeral).toBe(0);
    const conteudo = producao.renderCupomPerfil(perfilEfetivo('entregador', null), d);
    expect(conteudo).toMatch(/TOTAL[^\n]*R\$ 0,00/);
    expect(conteudo).not.toMatch(/TOTAL[^\n]*R\$ 20,00/);
    expect(conteudo).toContain('PAGO - NADA A COBRAR');
    // Sem o valor informado (pedido antigo), a via ainda faz a própria conta.
    expect((dadosDaViaDoDelivery(pedido({ total: null, valorPagoCliente: null }), itens) as any).totalGeral).toBe(34);
  });

  it('pago online sai "PAGO - NADA A COBRAR" (antes, "COBRAR R$ 0,00")', () => {
    const conteudo = producao.renderCupomPerfil(perfilEfetivo('entregador', null), dadosDaViaDoDelivery(pedido({ pago: true }), itens));
    expect(conteudo).toContain('@CB PAGO - NADA A COBRAR');
    expect(conteudo).not.toContain('COBRAR R$');
  });

  it('perfil do balcão usado num pedido de canal: diz o tipo no lugar de "Venda balcao"', () => {
    const conteudo = producao.renderCupomPerfil(perfilEfetivo('caixa', null), { tipoPedido: 'DELIVERY', itens: [] });
    expect(conteudo).toContain('DELIVERY');
    expect(conteudo).not.toContain('Venda balcao');
    expect(producao.renderCupomPerfil(perfilEfetivo('caixa', null), { itens: [] })).toContain('Venda balcao');
  });

  // Dono, 28/10/2026: o "Trio 08" (lanche + batata + bebida) com a batata e a bebida cada uma na sua linha, recuadas e em
  // negrito, embaixo do produto — numa linha só, a bebida passava batida.
  it('combo do canal: quantidade + produto, e cada escolha na sua linha, recuada e em negrito', () => {
    const trio = [{ quantidade: 1, descricao: 'Trio 08', precoUnitario: 39.9, complementosTexto: 'Batata média · Coca-Cola lata' }];
    const conteudo = producao.renderCupomPerfil(perfilEfetivo('entregador', null), dadosDaViaDoDelivery(pedido({ canal: 'ifood', displayId: '6214' }), trio));
    const linhas = conteudo.split('\n');
    const i = linhas.indexOf('1x Trio 08');
    expect(i).toBeGreaterThan(-1);
    expect(linhas.slice(i + 1, i + 3)).toEqual(['@B    + BATATA MÉDIA', '@B    + COCA-COLA LATA']); // em caixa alta (16/11/2026)
    expect(linhas).toContain('@C iFood 6214'); // sem senha no pedido, o canal fica na linha dele
  });

  it('a bebida em negrito e o adicional com a conta, no modelo da loja sem negrito nos itens (02/01/2027)', () => {
    const daLoja = perfilEfetivo('entregador', { campos: [{ key: 'itens', negrito: false, visivel: true, alinhamento: 'esquerda' }] });
    const doPedido = [
      { quantidade: 1, descricao: 'Trio 01 + Batata + Refri Lata', precoUnitario: 30, complementosTexto: 'SPRITE - LATA 350ML · BATATA FRITA - GRANDE' },
      { quantidade: 2, descricao: 'X-Salada', precoUnitario: 20, complementosTexto: 'blend 150gr · sem Cebola' },
      { quantidade: 2, descricao: 'Coca lata', precoUnitario: 6 },
    ];
    const linhas = producao.renderCupomPerfil(daLoja, dadosDaViaDoDelivery(pedido(), doPedido)).split('\n');
    const da = (t: string) => linhas.find((l) => l.includes(t));
    expect(da('SPRITE')).toBe('@B    + SPRITE - LATA 350ML');
    expect(da('2x Coca lata')).toBe('@B 2x Coca lata');
    // O resto do pedido segue sem negrito: é o contraste que faz a bebida aparecer.
    expect(da('BATATA FRITA')).toBe('   + BATATA FRITA - GRANDE');
    expect(da('1x Trio 01')).toBe('1x Trio 01 + Batata + Refri Lata');
    expect(da('BLEND')).toBe('   + 2X BLEND 150GR (1 EM CADA)');
    expect(da('CEBOLA')).toBe('   SEM CEBOLA (NOS 2)');
    // A via de produção e a do balcão não mudam de negrito: quem pede o destaque é a via do delivery.
    expect(producao.renderCupomPerfil(daLoja, { itens: doPedido }).split('\n')).toContain('2x Coca lata');
  });

  it('via de produção de quem nunca editou o modelo: "PEDIDO #10", o canal embaixo, a senha pequena e o combo uma escolha por linha', () => {
    const ctx = { origem: 'delivery', plataforma: 'iFood', senhaPlataforma: '6214', senha: 1, senhaPrefixo: 'D', cliente: 'Ana', pedidoNumero: 10 };
    const its = [{ quantidade: 1, descricao: 'Trio 08', complementosTexto: 'Batata média · Coca-Cola lata', observacao: 'sem gelo' }];
    const linhas = (servico as any).renderTicket(ctx, its, 57, null).split('\n');
    expect(linhas.slice(0, 6)).toEqual(['*** PRODUCAO ***', '@CBD PEDIDO #10', '@C iFood 6214', '@B DELIVERY', '@B Ana', '@S 1 - DELIVERY']);
    expect(linhas.join('\n')).not.toContain('#57'); // o número da cozinha (outro contador) não sai
    const i = linhas.indexOf('1x Trio 08');
    expect(linhas.slice(i + 1, i + 4)).toEqual(['@B   + BATATA MÉDIA', '@B   + COCA-COLA LATA', '  ** OBS: SEM GELO']);
    // Sem o número do painel (cartão antigo): o cabeçalho de antes, com a senha grande.
    const antigo = (servico as any).renderTicket({ ...ctx, pedidoNumero: null }, its, 57, null).split('\n');
    expect(antigo).toEqual(expect.arrayContaining(['>>> 1 - DELIVERY <<<', 'DELIVERY · #57', '@B iFood 6214']));
    // Balcão (sem canal): como sempre — a senha é por onde a cozinha chama.
    const balcao = (servico as any).renderTicket({ origem: 'balcao', senha: 7, senhaPrefixo: 'B', pedidoNumero: 10 }, its, 58, null).split('\n');
    expect(balcao.slice(0, 3)).toEqual(['*** PRODUCAO ***', '>>> SENHA 7 - BALCÃO <<<', 'BALCAO · #58']);
  });
});

// Pedido do dono, 16/11/2026: o cupom do caixa ~30% maior, os de produção muito maiores, a senha por extenso, o canal
// embaixo da senha no cupom do delivery e o adicional e a observação em caixa alta.
describe('as vias de 16/11: senha por extenso, canal embaixo, caixa alta e o cupom maior', () => {
  const servico = new ProducaoPedidoService({} as any, {} as any, {} as any);
  const its = [
    { quantidade: 1, descricao: 'X-Bacon', complementosTexto: 'Cheddar extra', observacao: 'sem cebola', precoUnitario: 30 },
  ];
  // o perfil de produção como a loja de 16/11 gravou: todos os campos em "Normal" (sem escala)
  const daLoja = (id: string, extra: any = {}) =>
    perfilEfetivo(id, {
      campos: [
        { key: 'senha', visivel: true, negrito: true, alinhamento: 'centro' },
        { key: 'mesa', visivel: true, negrito: true, alinhamento: 'esquerda' },
        { key: 'dataHora', visivel: true, negrito: false, alinhamento: 'esquerda' },
        { key: 'itens', visivel: true, negrito: false, alinhamento: 'esquerda' },
      ],
      ...extra,
    } as any);

  it('produção da loja (tudo em Normal): dois passos maior — o dobro —, senha por extenso, adicional e observação em caixa alta', () => {
    const linhas = servico.renderCupomPerfil(daLoja('producao_balcao'), { senha: 7, senhaPrefixo: 'B', itens: its }).split('\n');
    expect(linhas).toEqual(
      expect.arrayContaining(['@CBD SENHA 7 - BALCÃO', '@BD BALCAO', '@D 1x X-Bacon', '@D    + CHEDDAR EXTRA', '@D    OBS: SEM CEBOLA']),
    );
    // a loja que escolher "Como os campos estão" volta ao tamanho gravado
    const comoEsta = servico.renderCupomPerfil(daLoja('producao_balcao', { aumento: 0 }), { senha: 7, senhaPrefixo: 'B', itens: its }).split('\n');
    expect(comoEsta).toEqual(expect.arrayContaining(['@CB SENHA 7 - BALCÃO', '@B BALCAO', '1x X-Bacon', '   + CHEDDAR EXTRA', '   OBS: SEM CEBOLA']));
  });

  it('caixa: um passo maior — o Normal vira Média (~+40%); o que já é Grande fica', () => {
    const linhas = servico
      .renderCupomPerfil(perfilEfetivo('caixa', null), { senha: 5, senhaPrefixo: 'B', dataHora: '16/11/2026 23:00', itens: its, totalGeral: 30 })
      .replace(/ /g, ' ')
      .split('\n');
    expect(linhas).toContain('@SD 16/11/2026 23:00'); // Normal → Média
    expect(linhas).toContain('@CBSD SENHA 5 - BALCÃO'); // a senha do padrão (Normal) também sobe para a Média
    // a loja de 16/11 gravou a senha do caixa em Grande: fica Grande (o aumento não passa do Grande)
    const daLoja = perfilEfetivo('caixa', { campos: [{ key: 'senha', visivel: true, negrito: true, alinhamento: 'centro', escala: 2 }, { key: 'itens', visivel: true }] } as any);
    expect(servico.renderCupomPerfil(daLoja, { senha: 5, senhaPrefixo: 'B', itens: its }).split('\n')[0]).toBe('@CBD SENHA 5 - BALCÃO');
  });

  it('cupom do delivery: a senha no alto e o canal com o nº do pedido nele logo abaixo — uma vez só; sem a senha à vista, o canal na linha dele', () => {
    const dados = { senha: 9, senhaPrefixo: 'D', plataforma: 'iFood 6214', pedidoRegem: 284, itens: its };
    const linhas = servico.renderCupomPerfil(perfilEfetivo('entregador', null), dados).split('\n');
    expect(linhas.slice(0, 2)).toEqual(['@CBD 9 - DELIVERY', '@CBD iFood 6214']);
    expect(linhas.filter((l) => l.includes('iFood 6214'))).toHaveLength(1);
    const semSenha = servico
      .renderCupomPerfil(perfilEfetivo('entregador', { campos: [{ key: 'senha', visivel: false }, { key: 'plataforma', visivel: true, alinhamento: 'centro' }, { key: 'itens', visivel: true }] } as any), dados)
      .split('\n');
    expect(semSenha).toContain('@C iFood 6214');
    expect(semSenha.join('\n')).not.toContain('SENHA');
    // o cardápio próprio sai "Regem"
    expect(dadosDaViaDoDelivery({ canal: 'cardapio', displayId: '12', numero: 284 } as any, []).plataforma).toBe('Regem 12');
  });
});

// AS LINHAS DO MEIO (pedido do dono, 29/11/2026 — as vias do iFood 9295 e 6013 ao lado das da Eclética): a via mostrava
// Subtotal e Entrega e pulava para o TOTAL pago pelo cliente; o desconto da loja, a entrega grátis paga pelo iFood e a
// taxa de serviço do iFood não apareciam (a via lia o campo velho `desconto`, 0 no canal). Valores reais, nomes fictícios.
describe('via do delivery — as linhas entre a entrega e o total fecham no que o cliente pagou', () => {
  const servico = new ProducaoPedidoService({} as any, {} as any, {} as any);
  const render = (d: any) => servico.renderCupomPerfil(perfilEfetivo('entregador', null), d).replace(/ /g, ' ').split('\n');
  const trio = [{ quantidade: 2, descricao: 'Trio Fictício', precoUnitario: 40.99 }];
  // iFood 9295 (27/11/2026): itens 81,98 + entrega 5,00 − promoção da loja 20,00 − entrega grátis do iFood 5,00 + taxa de
  // serviço do iFood 1,55 = 63,53 (o `orderAmount`, pago por Pix).
  const ifood9295 = {
    canal: 'ifood',
    displayId: '9295',
    numero: 117,
    tipo: 'entrega',
    taxaEntrega: '5.00',
    desconto: '0.00',
    total: '63.53',
    valorPagoCliente: '63.53',
    pago: true,
    statusPagamento: 'aprovado',
    descontos: [
      { alvo: 'ITEM', valor: 20, origem: 'promocao', rotulo: 'MERCHANT · FD_DESITEM_FICT', campanha: 'FD_DESITEM_FICT', quemBanca: 'loja' },
      { alvo: 'DELIVERY_FEE', valor: 5, origem: 'frete', rotulo: 'IFOOD · FD_DESPENT_FICT', campanha: 'FD_DESPENT_FICT', quemBanca: 'marketplace' },
    ],
    taxasExtrasDetalhe: [{ tipo: 'RESTAURANT_SERVICE_FEE_FICT', valor: 1.55, rotulo: 'Taxa de serviço' }],
  };

  // Pedido do dono (26/12/2026): "colocar o valor da taxa de entrega e logo em seguida o desconto da taxa de entrega", em qualquer
  // canal — antes o desconto da entrega saía lá embaixo, junto dos outros ("Entrega gratis (iFood)").
  it('iFood 9295: a entrega com o desconto dela logo embaixo, a taxa de serviço, o desconto da loja e o total de R$ 63,53', () => {
    const d: any = dadosDaViaDoDelivery(ifood9295, trio, { forma: 'Pix' });
    expect(d.subtotal).toBe(81.98);
    expect(d.desconto).toBeUndefined();
    expect(d.descontos).toEqual([{ rotulo: 'Desconto da loja', valor: 20 }]);
    expect(d.taxaEntrega).toBe(5);
    expect(d.descontosDaEntrega).toEqual([{ rotulo: 'Desconto da entrega (iFood)', valor: 5 }]);
    expect(d.taxasExtras).toEqual([{ rotulo: 'Taxa de serviço', valor: 1.55 }]);
    expect(d.totalGeral).toBe(63.53);
    const linhas = render(d);
    const de = (t: string) => linhas.indexOf(t);
    // A conta no papel, na ordem: subtotal, entrega, taxa, descontos, total.
    for (const l of ['Subtotal: R$ 81,98', 'Entrega: R$ 5,00', 'Taxa de serviço: R$ 1,55', 'Desconto da loja: -R$ 20,00', '@BD TOTAL: R$ 63,53'])
      expect(linhas).toContain(l);
    expect(linhas[de('Entrega: R$ 5,00') + 1]).toBe('Desconto da entrega (iFood): -R$ 5,00'); // logo em seguida
    expect(de('Subtotal: R$ 81,98')).toBeLessThan(de('Entrega: R$ 5,00'));
    expect(de('Taxa de serviço: R$ 1,55')).toBeLessThan(de('Desconto da loja: -R$ 20,00'));
    expect(de('Desconto da loja: -R$ 20,00')).toBeLessThan(de('@BD TOTAL: R$ 63,53'));
    expect(linhas.filter((l) => /entrega \(iFood\)|Entrega gratis/i.test(l))).toHaveLength(1); // o mesmo desconto não sai duas vezes
    expect(linhas).toContain('@CB PAGO - NADA A COBRAR');
  });

  it('iFood 6013: R$ 5 da loja, entrega grátis de R$ 6,50 e taxa de R$ 2,96 fecham em R$ 121,46', () => {
    const d: any = dadosDaViaDoDelivery(
      {
        ...ifood9295,
        displayId: '6013',
        taxaEntrega: '6.50',
        total: '121.46',
        valorPagoCliente: '121.46',
        descontos: [
          { alvo: 'ITEM', valor: 5, quemBanca: 'loja' },
          { alvo: 'DELIVERY_FEE', valor: 6.5, quemBanca: 'marketplace' },
        ],
        taxasExtrasDetalhe: [{ tipo: 'RESTAURANT_SERVICE_FEE_FICT', valor: 2.96, rotulo: 'Taxa de serviço' }],
      },
      [
        { quantidade: 3, descricao: 'Trio Fictício', precoUnitario: 33 },
        { quantidade: 1, descricao: 'Trio Kids Fictício', precoUnitario: 24.5 },
      ],
    );
    expect(d.descontos).toEqual([{ rotulo: 'Desconto da loja', valor: 5 }]);
    expect([d.taxaEntrega, d.descontosDaEntrega]).toEqual([6.5, [{ rotulo: 'Desconto da entrega (iFood)', valor: 6.5 }]]);
    expect(d.taxasExtras).toEqual([{ rotulo: 'Taxa de serviço', valor: 2.96 }]);
    expect(d.totalGeral).toBe(121.46);
  });

  it('99Food: a entrega já vem líquida da promoção — a via mostra a taxa cheia e o desconto dela, e a conta fecha', () => {
    // itens 30 + entrega líquida 0 (era 4,50, a 99 pagou) − desconto da loja 3 = 27 pago pelo cliente.
    const d: any = dadosDaViaDoDelivery(
      {
        canal: '99food', displayId: '77', taxaEntrega: '0', desconto: '0', total: '27', valorPagoCliente: '27', pago: true,
        descontos: [{ alvo: 'ITEM', valor: 3, quemBanca: 'loja' }, { alvo: 'DELIVERY_FEE', valor: 4.5, quemBanca: 'marketplace' }],
      },
      [{ quantidade: 1, descricao: 'Marmita Fictícia', precoUnitario: 30 }],
    );
    expect(d.descontos).toEqual([{ rotulo: 'Desconto da loja', valor: 3 }]);
    expect(d.totalGeral).toBe(27);
    // Antes a taxa zerada não saía, e o entregador não via que a entrega teve desconto.
    const linhas = render(d);
    const i = linhas.indexOf('Entrega: R$ 4,50');
    expect(i).toBeGreaterThan(-1);
    expect(linhas[i + 1]).toMatch(/^Desconto da entrega \(99.*\): -R\$ 4,50$/);
  });

  it('entrega grátis do nosso cardápio (a taxa gravada é zero) e da Anota AI (a taxa gravada é a cheia): a taxa e o desconto dela', () => {
    const gratis = { alvo: 'DELIVERY_FEE', valor: 7, origem: 'frete', rotulo: 'Frete grátis', quemBanca: 'loja' };
    const doCardapio: any = dadosDaViaDoDelivery({ canal: 'cardapio', displayId: '46', taxaEntrega: '0.00', desconto: '0.00', total: '81.98', valorPagoCliente: '81.98', descontos: [gratis] }, trio);
    const daAnotaAi: any = dadosDaViaDoDelivery({ canal: 'anotaai', displayId: '9', taxaEntrega: '7.00', desconto: '0.00', total: '81.98', valorPagoCliente: '81.98', descontos: [gratis] }, trio);
    for (const d of [doCardapio, daAnotaAi]) {
      expect([d.taxaEntrega, d.descontosDaEntrega, d.descontos]).toEqual([7, [{ rotulo: 'Desconto da entrega', valor: 7 }], undefined]);
      const linhas = render(d);
      expect(linhas[linhas.indexOf('Entrega: R$ 7,00') + 1]).toBe('Desconto da entrega: -R$ 7,00');
    }
    // A conta que não fecha (o canal arredondou um item): a taxa e o desconto dela estão gravados e saem do mesmo jeito.
    const arredondado: any = dadosDaViaDoDelivery({ canal: '99food', displayId: '8', taxaEntrega: '0', total: '81.90', valorPagoCliente: '81.90', descontos: [gratis] }, trio);
    expect([arredondado.taxaEntrega, arredondado.descontosDaEntrega]).toEqual([7, [{ rotulo: 'Desconto da entrega', valor: 7 }]]);
    // Sem desconto na entrega, só a taxa; sem taxa e sem desconto, nada.
    const cheia: any = dadosDaViaDoDelivery({ canal: 'anotaai', displayId: '9', taxaEntrega: '7.00', total: '88.98', valorPagoCliente: '88.98', descontos: [] }, trio);
    expect([cheia.taxaEntrega, cheia.descontosDaEntrega]).toEqual([7, undefined]);
    const nada: any = dadosDaViaDoDelivery({ canal: 'anotaai', displayId: '9', taxaEntrega: '0', total: '81.98', valorPagoCliente: '81.98', descontos: [] }, trio);
    expect([nada.taxaEntrega, nada.descontosDaEntrega]).toEqual([undefined, undefined]);
  });

  // ERR-2019 (26/12/2026): "PAGO - NADA A COBRAR" e, embaixo, "Pagamento: A combinar". O iFood manda OTHER na forma que o app não detalha.
  it('o iFood pago no app sem dizer a forma sai "Pagamento: Pago online", também na venda que já tinha "A combinar" gravado', () => {
    for (const forma of ['A combinar', 'OTHER', 'Pago online']) {
      const linhas = render(dadosDaViaDoDelivery(ifood9295, trio, { forma }));
      expect(linhas).toEqual(expect.arrayContaining(['@CB PAGO - NADA A COBRAR', 'Pagamento: Pago online']));
      expect(linhas.join('\n')).not.toMatch(/combinar|OTHER/i);
    }
    // A pagar na porta sem a forma combinada, continua como estava: aí é verdade.
    const naPorta = render(dadosDaViaDoDelivery({ ...ifood9295, pago: false }, trio, { forma: 'A combinar' }));
    expect(naPorta).toContain('Pagamento: A combinar');
  });

  // ERR-2020 (26/12/2026): o telefone do iFood é o 0800 da central, e ela pede o localizador do pedido.
  it('o localizador do iFood logo abaixo do 0800; a 99 com o celular do cliente não tem; o pedido do cardápio também não', () => {
    const doIfood = { ...ifood9295, clienteTelefone: '0800 000 0000', raw: { customer: { phone: { number: '0800 000 0000', localizer: '12345678' } } } };
    const linhas = render(dadosDaViaDoDelivery(doIfood, trio, { forma: 'Pix' }));
    const i = linhas.findIndex((l) => l.includes('0800 000 0000'));
    expect(i).toBeGreaterThan(-1);
    expect(linhas[i + 1]).toMatch(/Localizador: 1234 5678$/);
    for (const canal of ['cardapio', '99food', 'anotaai'])
      expect(render(dadosDaViaDoDelivery({ ...ifood9295, canal, clienteTelefone: '(00) 00000-0000', raw: {} }, trio)).join('\n')).not.toContain('Localizador');
  });

  // Pedido do dono (26/12/2026): na retirada, ao "entregar e receber", "Pago em [forma de pagamento]" e "Pagamento recebido caixa".
  it('a retirada recebida no caixa: "Pago em Dinheiro" e "Pagamento recebido caixa", sem repetir a forma', () => {
    const retirada = { canal: 'anotaai', displayId: '9', numero: 11, tipo: 'retirada', taxaEntrega: '0', total: '81.98', valorPagoCliente: '81.98', pago: true, bandeira: 'Visa', caixaSessaoId: 'turno', formaPagamento: 'dinheiro' };
    const linhas = render(dadosDaViaDoDelivery(retirada, trio, { forma: 'Cartão de crédito' })); // a venda guarda a forma do aceite
    const i = linhas.findIndex((l) => l.endsWith('Pago em Dinheiro'));
    expect(i).toBeGreaterThan(-1);
    expect(linhas[i + 1]).toMatch(/Pagamento recebido caixa$/);
    expect(linhas.join('\n')).not.toMatch(/NADA A COBRAR|Pagamento: |Bandeira/);
    // Dividido: cada parte com o nome dela.
    expect(render(dadosDaViaDoDelivery({ ...retirada, formaPagamento: 'dinheiro + pix' }, trio)).some((l) => l.endsWith('Pago em Dinheiro + Pix'))).toBe(true);
    // No modelo sem o "cobrar do cliente", sai no lugar da forma de pagamento.
    const semCobrar = perfilEfetivo('entregador', { campos: [{ key: 'cobrarCliente', visivel: false }, { key: 'pagamento', visivel: true }, { key: 'itens', visivel: true }] } as any);
    const outras = servico.renderCupomPerfil(semCobrar, dadosDaViaDoDelivery(retirada, trio)).split('\n');
    expect(outras.filter((l) => /Pago em Dinheiro$|Pagamento recebido caixa$/.test(l))).toHaveLength(2);
    // Paga no app (não passou pelo caixa), a pagar, ou entrega recebida do entregador: como sempre.
    for (const p of [{ ...retirada, caixaSessaoId: null }, { ...retirada, pagoOnline: true }, { ...retirada, pago: false }, { ...retirada, tipo: 'entrega' }])
      expect(render(dadosDaViaDoDelivery(p, trio)).join('\n')).not.toContain('Pagamento recebido caixa');
  });

  // O PLANO DE FIDELIDADE NA VIA (pedido do dono, 25/12/2026: "o desconto entra com o desconto 'Plano fidelidade desconto'… a nota sai
  // zerada, sem custo. E como não tem custo, não tem forma de pagamento nesses casos"). Antes: "Desconto da loja" e "PAGO".
  const doPlano = { alvo: 'ITEM', valor: 40.99, origem: 'fidelidade', rotulo: 'Fidelidade', quemBanca: 'loja' };
  const doCardapio = { canal: 'cardapio', displayId: '98', tipo: 'entrega', taxaEntrega: '5.00', desconto: '44.99', total: '41.99', valorPagoCliente: '41.99', formaPagamento: 'dinheiro', pago: false };

  it('o prêmio do plano sai com o nome dele, antes do resto que a loja descontou', () => {
    const cupom = { alvo: 'ITEM', valor: 4, origem: 'cupom', rotulo: 'Cupom NATAL', quemBanca: 'loja' };
    const d: any = dadosDaViaDoDelivery({ ...doCardapio, descontos: [cupom, doPlano], pagamentos: [{ rotulo: 'Dinheiro', valor: 41.99, prepago: false }] }, trio, { forma: 'Dinheiro' });
    expect(d.descontos).toEqual([
      { rotulo: 'Desconto plano fidelidade', valor: 40.99 },
      { rotulo: 'Desconto da loja', valor: 4 },
    ]);
    expect(d.semCusto).toBeUndefined();
    const linhas = render(d);
    for (const l of ['Desconto plano fidelidade: -R$ 40,99', 'Desconto da loja: -R$ 4,00', '@BD TOTAL: R$ 41,99', 'Pagamento: Dinheiro']) expect(linhas).toContain(l);
    // A conta das linhas não fecha com o total informado: o prêmio sai com o nome assim mesmo, separado do resto do desconto.
    const naoFecha: any = dadosDaViaDoDelivery({ ...doCardapio, total: '43.00', valorPagoCliente: '43.00', descontos: [cupom, doPlano] }, trio);
    expect(naoFecha.desconto).toBeUndefined();
    expect(naoFecha.descontos).toEqual([
      { rotulo: 'Desconto plano fidelidade', valor: 40.99 },
      { rotulo: 'Desconto', valor: 4 },
    ]);
  });

  it.each([
    ['do cardápio (a forma gravada é "a combinar")', { canal: 'cardapio', desconto: '81.98', formaPagamento: 'a_combinar', pagamentos: [{ rotulo: 'a_combinar', valor: 0, prepago: false }] }],
    ['da Anota AI (só o detalhe do desconto, e "Dinheiro" de R$ 0,00)', { canal: 'anotaai', desconto: '0.00', formaPagamento: 'Dinheiro', pagamentos: [{ codigo: 'money', rotulo: 'Dinheiro', valor: 0, prepago: false }] }],
  ])('a retirada que o prêmio cobriu inteira, %s: "NADA A COBRAR", sem forma de pagamento e sem "PAGO"', (_nome, extra) => {
    const p = { displayId: '99', tipo: 'retirada', taxaEntrega: '0', total: '0.00', valorPagoCliente: '0.00', pago: false, bandeira: 'Visa', trocoPara: '50', descontos: [{ ...doPlano, valor: 81.98 }], ...extra };
    const d: any = dadosDaViaDoDelivery(p, trio, { forma: 'Dinheiro' });
    expect(d).toMatchObject({ semCusto: true, totalGeral: 0, cobrarCliente: 0, descontos: [{ rotulo: 'Desconto plano fidelidade', valor: 81.98 }] });
    expect([d.pagamento, d.bandeiras, d.troco, d.trocoLevar]).toEqual([undefined, undefined, undefined, undefined]);
    const linhas = render(d);
    for (const l of ['Subtotal: R$ 81,98', 'Desconto plano fidelidade: -R$ 81,98', '@BD TOTAL: R$ 0,00', '@CB NADA A COBRAR']) expect(linhas).toContain(l);
    expect(linhas.join('\n')).not.toMatch(/PAGO|Pagamento|Bandeira|Troco|TROCO/);
  });

  it('não fecha (pedido antigo, sem o detalhe, ou detalhe que não bate): a via sai como antes, com o "Desconto" único', () => {
    const semDetalhe: any = dadosDaViaDoDelivery({ ...ifood9295, descontos: null, taxasExtrasDetalhe: null, desconto: '2' }, trio);
    expect(semDetalhe.descontos).toBeUndefined();
    expect(semDetalhe.taxasExtras).toBeUndefined();
    expect(semDetalhe.desconto).toBe(2);
    const naoBate: any = dadosDaViaDoDelivery({ ...ifood9295, valorPagoCliente: '70.00', total: '70.00' }, trio);
    expect(naoBate.descontos).toBeUndefined();
    expect(naoBate.taxasExtras).toBeUndefined();
    expect(naoBate.totalGeral).toBe(70);
    // O rótulo gravado é texto de fora: nunca começa a linha com comando da impressora.
    const comando: any = dadosDaViaDoDelivery({ ...ifood9295, taxasExtrasDetalhe: [{ valor: 1.55, rotulo: '@GAVETA' }] }, trio);
    expect(render(comando).some((l) => l.trim() === '@GAVETA')).toBe(false);
  });
});

// Pedido do dono (24/12/2026): "no delivery o NUMERO DO PEDIDO que geralmente e o numero que o cliente usa de referencia, ja se
// torna a SENHA DO DELIVERY como pedidos nao tem numeros iguais nao tem logica ter dois numeros". A senha do delivery passa a ser
// o nº do pedido (`serieDaSenha`), e cada via mostra o número UMA vez: fica o campo maior do modelo (no empate, o primeiro); o
// outro, que diria o mesmo número, não sai. Números diferentes (o pedido antigo, a senha do totem) continuam os dois.
describe('a senha do delivery é o nº do pedido: cada via mostra o número uma vez (24/12/2026)', () => {
  const servico = new ProducaoPedidoService({} as any, {} as any, {} as any);
  const its = [{ quantidade: 1, descricao: 'X-Bacon', precoUnitario: 30 }];
  // A data e a hora da impressão saem antes: às 09:46 o "46" estaria nelas também, e o teste ficava vermelho pelo relógio.
  const semAHora = (l: string) => l.replace(/\d{2}\/\d{2}\/\d{4},? \d{2}:\d{2}(:\d{2})?/g, '');
  const comONumero = (ls: string[], n: number) => ls.filter((l) => new RegExp(`(^|[^0-9])${n}([^0-9]|$)`).test(semAHora(l)));
  const linhas = (perfil: any, dados: any) => servico.renderCupomPerfil(perfil, { itens: its, ...dados }).replace(/ /g, ' ').split('\n');
  const dados = { senha: 284, senhaPrefixo: 'D', plataforma: 'iFood 6214', pedidoRegem: '#284', tipoPedido: 'DELIVERY', ticket: 57 };

  it('o padrão do Regem: na via do cliente fica a senha no alto (o canal embaixo); na de produção, o "PEDIDO #"', () => {
    const cliente = linhas(perfilEfetivo('entregador', null), dados);
    expect(cliente.slice(0, 2)).toEqual(['@CBD 284 - DELIVERY', '@CBD iFood 6214']);
    expect(comONumero(cliente, 284)).toEqual(['@CBD 284 - DELIVERY']);
    const producao = linhas(perfilEfetivo('producao_delivery', null), dados);
    expect(comONumero(producao, 284)).toHaveLength(1);
    expect(comONumero(producao, 284)[0]).toMatch(/PEDIDO #284$/);
    expect(producao.some((l) => /iFood 6214$/.test(l))).toBe(true); // o canal continua
    expect(producao.join('\n')).not.toMatch(/284 - DELIVERY/);
  });

  it('o modelo como a loja gravou (a senha grande no alto, o "PEDIDO #" pequeno embaixo): fica a senha, nas duas vias', () => {
    const entregador = perfilEfetivo('entregador', {
      campos: [
        { key: 'senha', visivel: true, negrito: true, alinhamento: 'centro', escala: 2 },
        { key: 'nomeLoja', visivel: true },
        { key: 'dataHora', visivel: true },
        { key: 'cliente', visivel: true },
        { key: 'ticket', visivel: true },
        { key: 'plataforma', visivel: true, negrito: true, alinhamento: 'centro', escala: 2, mini: true },
        { key: 'tipoPedido', visivel: true },
        { key: 'pedidoRegem', visivel: true, negrito: true, alinhamento: 'centro', escala: 1 },
        { key: 'itens', visivel: true },
      ],
    } as any);
    const cliente = linhas(entregador, dados);
    expect(comONumero(cliente, 284)).toHaveLength(1);
    expect(comONumero(cliente, 284)[0]).toMatch(/284 - DELIVERY$/);
    expect(cliente.join('\n')).not.toMatch(/PEDIDO #284/);
    const producaoDaLoja = perfilEfetivo('producao_delivery', {
      aumento: 2,
      campos: [
        { key: 'senha', visivel: true, negrito: true, alinhamento: 'centro', escala: 3 },
        { key: 'tipoPedido', visivel: true },
        { key: 'cliente', visivel: true },
        { key: 'dataHora', visivel: true },
        { key: 'nomeLoja', visivel: false },
        { key: 'ticket', visivel: true },
        { key: 'plataforma', visivel: true },
        { key: 'itens', visivel: true },
        { key: 'pedidoRegem', visivel: true, escala: 2, mini: true },
      ],
    } as any);
    const producao = linhas(producaoDaLoja, dados);
    expect(comONumero(producao, 284)).toHaveLength(1);
    expect(comONumero(producao, 284)[0]).toMatch(/284 - DELIVERY$/);
    expect(producao.join('\n')).not.toMatch(/PEDIDO #284/);
    expect(producao.some((l) => /iFood 6214$/.test(l))).toBe(true); // o canal continua
  });

  it('números diferentes continuam os dois: o pedido antigo (a senha do contador) e a senha do totem', () => {
    const antigo = linhas(perfilEfetivo('entregador', null), { ...dados, senha: 5 });
    expect(antigo).toEqual(expect.arrayContaining(['@CBD 5 - DELIVERY', '@CBD PEDIDO #284']));
    // O totem tem a série T (a senha do papel dele): mesmo com o número igual ao do pedido, é outra série — os dois saem.
    const totem = linhas(perfilEfetivo('entregador', null), { ...dados, senha: 12, senhaPrefixo: 'T', pedidoRegem: '#12', plataforma: 'Totem 12' });
    expect(totem.some((l) => /PEDIDO #12$/.test(l))).toBe(true);
    expect(totem.some((l) => /T-?12|SENHA 12/.test(l))).toBe(true);
  });

  it('a via de produção sem modelo: o "PEDIDO #284" no alto e a senha pequena, que era o mesmo número, não sai', () => {
    const ctx = { origem: 'delivery', plataforma: 'iFood', senhaPlataforma: '6214', senha: 284, senhaPrefixo: 'D', cliente: 'Ana', pedidoNumero: 284 };
    const l = (servico as any).renderTicket(ctx, its, 57, null).split('\n');
    expect(l.slice(0, 6)).toEqual(['*** PRODUCAO ***', '@CBD PEDIDO #284', '@C iFood 6214', '@B DELIVERY', '@B Ana', '--------------------------------']);
    expect(comONumero(l, 284)).toEqual(['@CBD PEDIDO #284']);
  });

  // 25/12/2026: o cliente do cardápio recebia um terceiro número (a senha própria do cardápio, "252"), e o papel dizia "Regem 252"
  // e "PEDIDO #46". Agora o código do pedido do cardápio É o número do pedido: o canal sai "Regem", sem repetir o 46.
  describe('o pedido do cardápio tem um número só, em toda via (25/12/2026)', () => {
    const doCardapio = (extra: any = {}) =>
      ({ canal: 'cardapio', displayId: '46', numero: 46, tipo: 'entrega', clienteNome: 'Cliente Fictício', total: '30.00', valorPagoCliente: '30.00', ...extra }) as any;
    const daVia = (perfil: any, p: any = doCardapio(), senha: number | null = 46) =>
      servico
        .renderCupomPerfil(perfil, dadosDaViaDoDelivery(p, its, { senha, senhaPrefixo: 'D' }))
        .replace(/ /g, ' ')
        .split('\n');
    /** O texto sem a marca de estilo do começo da linha ("@CB PEDIDO #46" → "PEDIDO #46"). */
    const semEstilo = (ls: string[]) => ls.map((x) => x.replace(/^@\S+ /, ''));
    /** O cartão da cozinha, como o aceite grava: o código vai vazio quando é o próprio número (`codigoDoCanal`). */
    const doCartao = { origem: 'delivery', plataforma: 'Cardápio', senhaPlataforma: null, senha: 46, senhaPrefixo: 'D', cliente: 'Cliente Fictício', pedidoNumero: 46 };

    it('a via do cliente no padrão do Regem: a senha grande no alto e "Regem" embaixo dela', () => {
      const l = daVia(perfilEfetivo('entregador', null));
      expect(l.slice(0, 2)).toEqual(['@CBD 46 - DELIVERY', '@CBD Regem']);
      expect(comONumero(l, 46)).toEqual(['@CBD 46 - DELIVERY']);
    });

    it('a via de produção, com e sem o modelo da loja: "PEDIDO #46" e o canal sem o número', () => {
      const semModelo = (servico as any).renderTicket(doCartao, its, 57, null).split('\n');
      expect(semModelo.slice(0, 5)).toEqual(['*** PRODUCAO ***', '@CBD PEDIDO #46', '@C Regem', '@B DELIVERY', '@B Cliente Fictício']);
      expect(comONumero(semModelo, 46)).toEqual(['@CBD PEDIDO #46']);
      const comModelo = (servico as any).renderTicket(doCartao, its, 57, { perfil: perfilEfetivo('producao_delivery', null) }).split('\n');
      expect(comONumero(comModelo, 46)).toHaveLength(1);
      expect(comONumero(comModelo, 46)[0]).toMatch(/PEDIDO #46$/);
      expect(comModelo.some((x: string) => /(^| )Regem$/.test(x))).toBe(true);
    });

    it('a loja que tirou do modelo a senha e o "PEDIDO #": o número fica ao lado do canal — a via nunca sai sem ele', () => {
      const soOCanal = (id: string) =>
        perfilEfetivo(id, {
          campos: [{ key: 'senha', visivel: false }, { key: 'pedidoRegem', visivel: false }, { key: 'plataforma', visivel: true }, { key: 'itens', visivel: true }],
        } as any);
      const oNumero = (ls: string[]) => semEstilo(comONumero(ls, 46));
      expect(oNumero(daVia(soOCanal('entregador')))).toEqual(['Regem 46']);
      expect(oNumero((servico as any).renderTicket(doCartao, its, 57, { perfil: soOCanal('producao_delivery') }).split('\n'))).toEqual(['Regem 46']);
      // Com um dos dois de volta, o canal sai sem o número.
      const comOPedido = perfilEfetivo('entregador', {
        campos: [{ key: 'senha', visivel: false }, { key: 'pedidoRegem', visivel: true }, { key: 'plataforma', visivel: true }, { key: 'itens', visivel: true }],
      } as any);
      expect(oNumero(daVia(comOPedido))).toEqual(['PEDIDO #46']);
      const comASenha = perfilEfetivo('entregador', {
        campos: [{ key: 'senha', visivel: true }, { key: 'pedidoRegem', visivel: false }, { key: 'plataforma', visivel: true }, { key: 'itens', visivel: true }],
      } as any);
      expect(oNumero(daVia(comASenha))).toEqual(['46 - DELIVERY']);
      // A senha à vista mas de OUTRO número (venda antiga): ela não diz o do pedido, então ele fica ao lado do canal.
      expect(semEstilo(daVia(comASenha, doCardapio(), 5))).toEqual(expect.arrayContaining(['5 - DELIVERY', 'Regem 46']));
    });

    it('o pedido de antes (o cliente recebeu "252") e o de outra plataforma continuam com o código ao lado do canal', () => {
      expect(daVia(perfilEfetivo('entregador', null), doCardapio({ displayId: '252' })).slice(0, 2)).toEqual(['@CBD 46 - DELIVERY', '@CBD Regem 252']);
      expect(daVia(perfilEfetivo('entregador', null), doCardapio({ canal: 'anotaai', displayId: '46' })).slice(0, 2)).toEqual(['@CBD 46 - DELIVERY', '@CBD Anota Aí 46']);
    });
  });
});
