import {
  avisaOStatusDepoisDaAlteracao,
  chaveDoItem,
  enderecoEmLinha,
  itensDoPedidoDepois,
  lerAjusteAlterado,
  lerTipoDaAlteracao,
  lerObservacaoDaAlteracao,
  observacaoDepois,
  origemDoCartaoPeloTipo,
  VERSAO_QUE_TROCA_O_TIPO,
  LINHAS_DO_DESCARTE,
  linhasDoAlteradoNaCozinha,
  linhasDoAlteradoNoEntregador,
  linhasDoRecadoNaCozinha,
  mudaACozinha,
  pagoAntes,
  pedidaVencida,
  podeAlterarNoCanal,
  resumoDaMudanca,
  VALIDADE_DA_PEDIDA_MIN,
  valoresDepois,
  VERSAO_QUE_APLICA_ALTERACAO,
  VERSAO_QUE_MUDA_A_FORMA,
  lerPagamentoDaAlteracao,
  pagamentoNaPorta,
  parcelasQueValemNaPorta,
  quitadoNaPorta,
  rotuloDaParcela,
  textoDasParcelas,
  type Mudanca,
} from './pedido-alterado';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO ALTERADO (mig 362; protótipo `mockups/regem-alteracao-pedido.html`, aprovado em 03/11/2026) — as regras puras.

const m = (o: Partial<Mudanca>): Mudanca => ({ itens: [], endereco: null, taxa: null, troco: null, ...o });

describe('pedido alterado — quem altera', () => {
  it('iFood, 99, Keeta e Rappi: quem manda no pedido é a plataforma; o resto (Regem, Anota AI, Cardápio Web) altera', () => {
    for (const c of ['ifood', 'iFood', '99food', 'keeta', 'rappi']) expect(podeAlterarNoCanal(c)).toBe(false);
    for (const c of ['cardapio', 'manual', 'anotaai', 'cardapio_web', 'robo', null]) expect(podeAlterarNoCanal(c)).toBe(true);
  });
});

describe('pedido alterado — a lista de itens do pedido', () => {
  const lista = [
    { descricao: 'X-Bacon', quantidade: 1, precoUnitario: 32 },
    { descricao: 'Coca-Cola lata', quantidade: 1, precoUnitario: 7 },
    { descricao: 'Coca-Cola  Lata', quantidade: 2, precoUnitario: 7 },
  ];

  it('o tirado leva a linha de mesma descrição e quantidade (sem acento, sem caixa); o posto entra no fim', () => {
    const r = itensDoPedidoDepois(lista, [{ descricao: 'coca-cola lata', quantidade: 2 }], [{ descricao: 'Guaraná', quantidade: 1 }]);
    expect(r.naoAchados).toBe(0);
    expect(r.itens.map((i) => `${i.quantidade} ${i.descricao}`)).toEqual(['1 X-Bacon', '1 Coca-Cola lata', '1 Guaraná']);
  });

  it('sem a mesma quantidade, a primeira de mesma descrição; sem par nenhum, não tira nada e conta', () => {
    const r = itensDoPedidoDepois(lista, [{ descricao: 'Coca-Cola lata', quantidade: 3 }, { descricao: 'Batata', quantidade: 1 }], []);
    expect(r.naoAchados).toBe(1);
    expect(r.itens.map((i) => i.quantidade)).toEqual([1, 2]);
    expect(itensDoPedidoDepois(null, [], [{ descricao: 'A' }]).itens).toEqual([{ descricao: 'A' }]);
  });

  it('a chave do item: sem acento, sem caixa, sem espaço sobrando', () => {
    expect(chaveDoItem('  Guaraná   Antárctica ')).toBe('guarana antarctica');
  });
});

describe('pedido alterado — os valores pela diferença', () => {
  const dinheiro = {
    total: '45.00',
    taxaEntrega: '6.00',
    valorBruto: '39.00',
    valorPagoCliente: '45.00',
    trocoPara: '50.00',
    pagamentos: [{ rotulo: 'Dinheiro', valor: 45, prepago: false, troco: 50 }],
  };

  it('pôr um item de R$ 14: total, bruto, pago pelo cliente e a forma na entrega sobem 14; o troco de R$ 100 cobre', () => {
    const r: any = valoresDepois(dinheiro, { deltaItens: 14, taxaNova: 6, trocoPara: 100 });
    expect(r.ok).toBe(true);
    expect(r.valores).toMatchObject({ total: '59.00', valorBruto: '53.00', valorPagoCliente: '59.00', trocoPara: '100.00', taxaEntrega: '6.00' });
    expect(r.valores.pagamentos).toEqual([{ rotulo: 'Dinheiro', valor: 59, prepago: false, troco: 100 }]);
    expect(r.aReceber).toBe(59);
    expect(dinheiro.pagamentos[0].valor).toBe(45); // a cópia — o pedido de antes não muda
  });

  it('o troco de antes (R$ 50) não cobre o novo valor: recusa e pede para perguntar ao cliente', () => {
    const r: any = valoresDepois(dinheiro, { deltaItens: 14, taxaNova: 6 });
    expect(r).toEqual({
      ok: false,
      recusa: { code: 'TROCO_INSUFICIENTE', message: expect.stringContaining('O troco para R$ 50,00 não cobre o novo valor (R$ 59,00)') },
    });
  });

  it('tirar e mudar a área: a diferença soma itens e taxa; "sem troco" (null) limpa o troco', () => {
    const r: any = valoresDepois(dinheiro, { deltaItens: -7, taxaNova: 8, trocoPara: null });
    expect(r.valores).toMatchObject({ total: '40.00', valorBruto: '32.00', taxaEntrega: '8.00', trocoPara: null });
    expect(r.valores.pagamentos[0]).toMatchObject({ valor: 40, troco: null });
  });

  it('pago fora da entrega (link, canal, totem): mudar o valor é recusado; sem mudar o valor, passa', () => {
    for (const ped of [
      { ...dinheiro, pago: true },
      { ...dinheiro, pagoOnline: true },
      { ...dinheiro, statusPagamento: 'aprovado' },
      { ...dinheiro, pagamentos: [{ rotulo: 'Pix online', valor: 45, prepago: true }] },
    ]) {
      expect(pagoAntes(ped)).toBe(true);
      expect((valoresDepois(ped, { deltaItens: 7, taxaNova: 6 }) as any).recusa?.code).toBe('PAGO_ONLINE');
      expect(valoresDepois(ped, { deltaItens: 0, taxaNova: 6 }).ok).toBe(true);
    }
    expect(pagoAntes(dinheiro)).toBe(false);
  });

  it('pagamento dividido: a diferença vai para a forma paga na entrega; a pré-paga fica', () => {
    const r: any = valoresDepois(
      { ...dinheiro, pagamentos: [{ rotulo: 'Pix', valor: 20, prepago: true }, { rotulo: 'Dinheiro', valor: 25, prepago: false }], trocoPara: null },
      { deltaItens: 7, taxaNova: 6 },
    );
    expect(r.valores.pagamentos).toEqual([{ rotulo: 'Pix', valor: 20, prepago: true }, { rotulo: 'Dinheiro', valor: 32, prepago: false }]);
    expect(r.aReceber).toBe(32);
  });

  it('sem detalhe do pagamento (base antiga): a cobrança é o valor pago pelo cliente, com a diferença', () => {
    const r: any = valoresDepois({ total: '30.00', taxaEntrega: '0', valorPagoCliente: null, pagamentos: null }, { deltaItens: 5, taxaNova: 0 });
    expect(r).toMatchObject({ ok: true, aReceber: 35, valores: { total: '35.00', valorPagoCliente: null, pagamentos: null } });
  });

  it('valor negativo: recusa', () => {
    expect((valoresDepois(dinheiro, { deltaItens: -60, taxaNova: 6 }) as any).recusa.code).toBe('VALOR_NEGATIVO');
  });

  // O Pix do item novo (mig 373): a diferença que o cliente ACABOU de pagar entra como mais um pagamento já feito.
  it('pago no Pix + a diferença paga agora (pagoNaHora): o total e o pago pelo cliente sobem; o entregador continua sem receber nada', () => {
    const pix = { ...dinheiro, pago: true, statusPagamento: 'aprovado', trocoPara: null, pagamentos: null };
    const r: any = valoresDepois(pix, { deltaItens: 12, taxaNova: 6, pagoNaHora: 12 });
    expect(r).toMatchObject({ ok: true, aReceber: 0, valores: { total: '57.00', valorBruto: '51.00', valorPagoCliente: '57.00', trocoPara: null } });
    // Com o detalhe do pagamento: o Pix do adicional é uma linha a mais, já paga.
    const comLinhas: any = valoresDepois({ ...pix, pagamentos: [{ rotulo: 'Pix online', valor: 45, prepago: true }] }, { deltaItens: 12, taxaNova: 6, pagoNaHora: 12 });
    expect(comLinhas.valores.pagamentos).toEqual([
      { rotulo: 'Pix online', valor: 45, prepago: true },
      { forma: 'pix', valor: 12, prepago: true, adicional: true },
    ]);
    expect(comLinhas.aReceber).toBe(0);
  });

  it('o Pix pago tem de ser a diferença, centavo a centavo; sem ele, o pago continua recusado', () => {
    const pix = { ...dinheiro, pago: true, statusPagamento: 'aprovado', pagamentos: null };
    expect((valoresDepois(pix, { deltaItens: 12, taxaNova: 6, pagoNaHora: 11.99 }) as any).recusa).toMatchObject({
      code: 'VALOR_DO_PIX',
      message: expect.stringContaining('não bate com a diferença do pedido (R$ 12,00)'),
    });
    expect((valoresDepois(pix, { deltaItens: 12, taxaNova: 6 }) as any).recusa.code).toBe('PAGO_ONLINE');
    expect((valoresDepois(pix, { deltaItens: 12, taxaNova: 6, pagoNaHora: null }) as any).recusa.code).toBe('PAGO_ONLINE');
  });
});

describe('pedido alterado — a via e o resumo', () => {
  const troca = m({
    itens: [
      { acao: 'por', descricao: 'Guaraná Antarctica lata', quantidade: 1, valor: 7 },
      { acao: 'tirar', descricao: 'Coca-Cola lata', quantidade: 1, valor: 7 },
    ],
  });

  it('cozinha: PEDIDO e ALTERADO em 4×, um em cada linha; "Descarte TODAS as vias anteriores" em 2× (o protótipo); NOVO e TIRAR', () => {
    const v = linhasDoAlteradoNaCozinha(troca, '19:51');
    expect(v.split('\n').slice(0, 5)).toEqual(['@CBD4 PEDIDO', '@CBD4 ALTERADO', '@CBD Descarte TODAS', '@CBD as vias', '@CBD anteriores']);
    expect(v).toContain('@CB O QUE MUDOU - 19:51');
    expect(v).toContain('@B + NOVO  1 Guaraná Antarctica lata');
    expect(v).toContain('@B - TIRAR 1 Coca-Cola lata');
    expect(v).not.toMatch(/[·→]/); // fora do ASCII some na impressora sem página de código
  });

  // 28/11 (o dono: "verifique se a reimpressão sai com a frase para descartar a via anterior em destaque"): a frase em 2×,
  // em linhas que cabem no papel de 58 mm (32 colunas; 16 em letra dobrada), nas duas vias.
  it('a frase do descarte em letra dobrada, nas vias da cozinha e do entregador, cada linha cabendo no papel de 58 mm', () => {
    for (const v of [linhasDoAlteradoNaCozinha(troca, '19:51'), linhasDoAlteradoNoEntregador(troca, '19:51')]) {
      const linhas = v.split('\n');
      expect(linhas.slice(2, 5)).toEqual([...LINHAS_DO_DESCARTE]);
      for (const l of LINHAS_DO_DESCARTE) {
        expect(l.startsWith('@CBD ')).toBe(true);
        expect(l.slice('@CBD '.length).length).toBeLessThanOrEqual(16);
      }
      expect(LINHAS_DO_DESCARTE.map((l) => l.slice('@CBD '.length)).join(' ')).toBe('Descarte TODAS as vias anteriores');
    }
  });

  // CH-9 (25/12/2026): o que o cliente pediu pelo chat do iFood ou da 99, sem mudar item nem preço.
  it('o recado do cliente à cozinha: o mesmo PEDIDO ALTERADO e Descarte, o item de que ele falou e o recado em 2×; nada de NOVO nem TIRAR', () => {
    const l = linhasDoRecadoNaCozinha({ hora: '20:41', texto: 'sem cebola', itens: ['X-Salada'], pedidoTodo: false }).split('\n');
    expect(l.slice(0, 5)).toEqual(linhasDoAlteradoNaCozinha(troca, '20:41').split('\n').slice(0, 5));
    const corpo = l.slice(5).filter(Boolean);
    expect(corpo[0]).toBe(corpo[corpo.length - 1]); // entre dois separadores
    expect(corpo.slice(1, -1)).toEqual(['@CB O CLIENTE PEDIU - 20:41', '@B X-Salada', '@BD SEM CEBOLA']);
    expect(l.join('\n')).not.toMatch(/NOVO|TIRAR|[·→…]/);
    const varios = linhasDoRecadoNaCozinha({ hora: '20:41', texto: 'bem passado', itens: ['Hambúrguer duplo', 'Hambúrguer duplo', 'Hambúrguer simples'], pedidoTodo: false });
    expect(varios.match(/@B Hambúrguer/g)).toHaveLength(2); // o item repetido, uma vez
    const todo = linhasDoRecadoNaCozinha({ hora: '20:41', texto: 'manda ketchup', itens: ['X-Salada', 'Coca-Cola lata'], pedidoTodo: true });
    expect(todo).toContain('@B NO PEDIDO TODO\n@BD MANDA KETCHUP');
    expect(todo).not.toContain('X-Salada');
    // nem o recado nem o nome do item viram comando da impressora
    const torto = linhasDoRecadoNaCozinha({ hora: '20:41', texto: 'oi\n@GAVETA', itens: ['X\n@GAVETA'], pedidoTodo: false });
    expect(torto.split('\n').some((x) => x.trim() === '@GAVETA')).toBe(false);
  });

  it('o texto do pedido nunca vira comando da impressora (ERR-334)', () => {
    const v = linhasDoAlteradoNaCozinha(m({ itens: [{ acao: 'por', descricao: 'X\n@GAVETA', quantidade: 1, valor: 1 }] }), '10:00');
    expect(v.split('\n').some((l) => l.trim() === '@GAVETA')).toBe(false);
  });

  it('entregador: os valores à direita, o endereço novo com o antigo, a taxa e o troco', () => {
    const v = linhasDoAlteradoNoEntregador(
      m({
        itens: [{ acao: 'por', descricao: 'Batata | média', quantidade: 1, valor: 14 }, { acao: 'tirar', descricao: 'Coca-Cola lata', quantidade: 1, valor: 7 }],
        endereco: { de: 'Rua das Flores, 120 · Centro', para: 'Rua Ipê, 45 · Jardim América', referencia: 'casa azul' },
        taxa: { de: 6, para: 8 },
        troco: { de: 50, para: 100 },
      }),
      '19:51',
    );
    expect(v).toContain('@LR+ 1 Batata / média|14,00');
    expect(v).toContain('@LR- 1 Coca-Cola lata|-7,00');
    expect(v).toContain('@B ENDERECO NOVO:');
    expect(v).toContain('@B Rua Ipê, 45 · Jardim América');
    expect(v).toContain('(era Rua das Flores, 120 · Centro)');
    expect(v).toContain('@B Entrega: de 6,00 para 8,00');
    expect(v).toContain('@B Troco para: 100,00 (era 50,00)');
  });

  it('resumo: a troca numa frase; o que entra e o que sai; o endereço; a cozinha só quando os itens mudam', () => {
    expect(resumoDaMudanca(troca)).toBe('troca de 1 Coca-Cola lata por 1 Guaraná Antarctica lata');
    expect(resumoDaMudanca(m({ itens: [{ acao: 'por', descricao: 'Batata', quantidade: 2, valor: 28 }] }))).toBe('+ 2 Batata');
    expect(resumoDaMudanca(m({ endereco: { de: null, para: 'Rua Ipê, 45', referencia: null } }))).toBe('endereço novo: Rua Ipê, 45');
    expect(resumoDaMudanca(m({ troco: { de: 50, para: 100 } }))).toBe('troco para R$ 100,00');
    expect(mudaACozinha(troca)).toBe(true);
    expect(mudaACozinha(m({ endereco: { de: null, para: 'x', referencia: null } }))).toBe(false);
  });

  it('o endereço numa linha: rua e número, depois o bairro; sem os campos, o texto combinado', () => {
    expect(enderecoEmLinha({ rua: 'Rua Ipê', numero: '45', bairro: 'Jardim América' })).toBe('Rua Ipê, 45 · Jardim América');
    expect(enderecoEmLinha({ endereco: 'Av. Brasil, 455' })).toBe('Av. Brasil, 455');
  });

  it('C9: a troca de tipo na via de quem leva ("AGORA E ENTREGA" em 2×, "ENTREGAR EM") e no resumo; a cozinha não é chamada', () => {
    const virouEntrega = m({
      tipo: { de: 'retirada', para: 'entrega' },
      endereco: { de: null, para: 'Rua Ipê, 45 · Jardim América', referencia: 'casa azul' },
      taxa: { de: 0, para: 8 },
    });
    const v = linhasDoAlteradoNoEntregador(virouEntrega, '19:49');
    expect(v).toContain('@CBD AGORA E ENTREGA\n');
    expect(v).toContain('@B ENTREGAR EM:\n@B Rua Ipê, 45 · Jardim América\nRef.: casa azul');
    expect(v).not.toContain('ENDERECO NOVO');
    expect(v).toContain('@B Entrega: de 0,00 para 8,00');
    // Cabe nas 16 letras do 2× no papel de 58 mm.
    for (const l of ['AGORA E ENTREGA', 'AGORA E RETIRADA']) expect(l.length).toBeLessThanOrEqual(16);
    const virouRetirada = m({ tipo: { de: 'entrega', para: 'retirada' }, taxa: { de: 8, para: 0 } });
    expect(linhasDoAlteradoNoEntregador(virouRetirada, '19:48')).toContain('@CBD AGORA E RETIRADA\n');
    expect(resumoDaMudanca(virouEntrega)).toBe('agora é entrega · endereço novo: Rua Ipê, 45 · Jardim América');
    expect(resumoDaMudanca(m({ tipo: { de: 'entrega', para: 'retirada' }, troco: { de: 50, para: null } }))).toBe('agora é retirada');
    expect(mudaACozinha(virouEntrega)).toBe(false);
  });

  it('C9 (RE-7): a observação para o entregador — o texto numa linha, até 140 letras; soma à de antes; na via e no resumo', () => {
    expect(lerObservacaoDaAlteracao(undefined)).toBeUndefined();
    expect(lerObservacaoDaAlteracao('  não\n buzinar ')).toBe('não buzinar');
    expect(() => lerObservacaoDaAlteracao('   ')).toThrow('Escreva a observação');
    expect(() => lerObservacaoDaAlteracao('x'.repeat(141))).toThrow('até 140 letras');
    expect(observacaoDepois(null, 'não buzinar')).toBe('não buzinar');
    expect(observacaoDepois('troco em notas pequenas', 'não buzinar')).toBe('troco em notas pequenas · não buzinar');
    const comObs = m({ observacao: { de: null, nova: 'não buzinar', para: 'não buzinar' } });
    expect(linhasDoAlteradoNoEntregador(comObs, '19:50')).toContain('@B OBS PARA O ENTREGADOR:\n@B não buzinar\n');
    expect(resumoDaMudanca(comObs)).toBe('para o entregador: não buzinar');
    expect(mudaACozinha(comObs)).toBe(false);
  });

  it('C9: o tipo da alteração — só "entrega" ou "retirada"; ausente não muda; a origem do cartão pela regra do aceite', () => {
    expect(lerTipoDaAlteracao(undefined)).toBeUndefined();
    expect(lerTipoDaAlteracao(null)).toBeUndefined();
    expect(lerTipoDaAlteracao('entrega')).toBe('entrega');
    expect(lerTipoDaAlteracao('retirada')).toBe('retirada');
    expect(() => lerTipoDaAlteracao('local')).toThrow('Tipo do pedido');
    expect(origemDoCartaoPeloTipo('retirada')).toBe('balcao');
    expect(origemDoCartaoPeloTipo('entrega')).toBe('delivery');
    // A troca de tipo pede a versão do servidor da loja que a conhece (mais nova que a da alteração).
    expect(VERSAO_QUE_TROCA_O_TIPO > VERSAO_QUE_APLICA_ALTERACAO).toBe(true);
  });
});

describe('pedido alterado — a alteração pedida na nuvem para o servidor da loja', () => {
  it('a pedida vale por 5 minutos (a mesma regra do servidor da loja e da tela)', () => {
    const agora = new Date('2026-11-04T20:00:00Z').getTime();
    expect(pedidaVencida(new Date(agora - 4 * 60_000), agora)).toBe(false);
    expect(pedidaVencida(new Date(agora - 5 * 60_000), agora)).toBe(false);
    expect(pedidaVencida(new Date(agora - 5 * 60_000 - 1), agora)).toBe(true);
    expect(pedidaVencida(null, agora)).toBe(false);
    expect(VALIDADE_DA_PEDIDA_MIN).toBe(5);
    expect(VERSAO_QUE_APLICA_ALTERACAO).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

describe('pedido alterado — o ajuste do som do KDS e o do robô', () => {
  it('só "uma", "1min" ou "2min"', () => {
    expect(lerAjusteAlterado({ som: '2min' })).toEqual({ som: '2min' });
    expect(() => lerAjusteAlterado({ som: '5min' })).toThrow('Som do pedido alterado');
    expect(() => lerAjusteAlterado(null)).toThrow();
  });

  it('"O robô faz mudanças simples": só verdadeiro/falso; o que não vem fica; nada dos dois é recusado', () => {
    expect(lerAjusteAlterado({ roboMuda: false })).toEqual({ roboMuda: false });
    expect(lerAjusteAlterado({ som: 'uma', roboMuda: true })).toEqual({ som: 'uma', roboMuda: true });
    expect(() => lerAjusteAlterado({ roboMuda: 'sim' })).toThrow('O robô faz mudanças simples');
    expect(() => lerAjusteAlterado({})).toThrow('nada para salvar');
    // O som torto recusa o grupo inteiro, mesmo com o robô certo (nada é gravado).
    expect(() => lerAjusteAlterado({ som: '5min', roboMuda: true })).toThrow('Som do pedido alterado');
  });
});

// C14 (FP-1, FP-7 — `mockups/regem-forma-pagamento-cpf.html`, aprovado pelo dono em 01/12/2026): a forma de pagar NA PORTA.
describe('pedido alterado — a forma de pagar na porta (C14)', () => {
  const naEntrega = (o: any = {}) => ({
    total: 50,
    pago: false,
    formaPagamento: 'entrega',
    trocoPara: 100,
    pagamentos: [{ rotulo: 'entrega', valor: 50, prepago: false, troco: 100 }],
    ...o,
  });

  it('lê uma ou duas formas; o troco só na parte em dinheiro; o Pix e o cartão pelo link não são da porta', () => {
    expect(lerPagamentoDaAlteracao(undefined)).toBeUndefined();
    expect(lerPagamentoDaAlteracao(null)).toBeUndefined();
    expect(lerPagamentoDaAlteracao({ parcelas: [{ forma: 'entrega', meio: 'cartao' }] })).toEqual([{ forma: 'entrega', meio: 'cartao', valor: null, troco: null }]);
    // a forma de dinheiro da loja vira o meio "dinheiro" sozinha
    expect(lerPagamentoDaAlteracao({ parcelas: [{ forma: 'Dinheiro', troco: 50 }] })).toEqual([{ forma: 'Dinheiro', meio: 'dinheiro', valor: null, troco: 50 }]);
    // troco zero = sem troco
    expect(lerPagamentoDaAlteracao({ parcelas: [{ forma: 'entrega', meio: 'dinheiro', troco: 0 }] })![0].troco).toBeNull();
    expect(() => lerPagamentoDaAlteracao({ parcelas: [] })).toThrow('diga como o cliente vai pagar');
    expect(() => lerPagamentoDaAlteracao({})).toThrow('diga como o cliente vai pagar');
    expect(() => lerPagamentoDaAlteracao({ parcelas: [{ forma: 'pix' }] })).toThrow('não são pagamento na entrega');
    expect(() => lerPagamentoDaAlteracao({ parcelas: [{ forma: 'entrega', meio: 'cheque' }] })).toThrow('"dinheiro" ou "cartao"');
    expect(() => lerPagamentoDaAlteracao({ parcelas: [{ forma: 'entrega', meio: 'cartao', troco: 50 }] })).toThrow('só da parte paga em dinheiro');
    expect(() => lerPagamentoDaAlteracao({ parcelas: [{ forma: 'entrega', meio: 'cartao' }, { forma: 'entrega', meio: 'dinheiro' }] })).toThrow('diga quanto vai em cada uma');
    expect(() => lerPagamentoDaAlteracao({ parcelas: [1, 2, 3].map(() => ({ forma: 'entrega', valor: 10 })) })).toThrow('até 2 formas');
    expect(() => lerPagamentoDaAlteracao({ parcelas: [{ forma: 'entrega', valor: -5 }] })).toThrow('o valor de cada forma');
    expect(() => lerPagamentoDaAlteracao({ parcelas: [{ forma: 'entrega', valor: true }] })).toThrow('o valor de cada forma');
    expect(VERSAO_QUE_MUDA_A_FORMA).toBe('1.30.17');
  });

  // V158 (LIC-737): só os campos que a tela e o atendente mandam, cada um com o valor exato — o resto recusa com o motivo.
  it('V158: campo de fora, valor em texto, mais de 2 casas e formato errado são recusados antes de gravar', () => {
    expect(() => lerPagamentoDaAlteracao({ parcelas: [{ forma: 'entrega', meio: 'cartao' }], desconto: 5 })).toThrow('campo que não existe (desconto)');
    expect(() => lerPagamentoDaAlteracao({ parcelas: [{ forma: 'entrega', meio: 'cartao', prepago: true }] })).toThrow('campo que não existe (prepago)');
    expect(() => lerPagamentoDaAlteracao({ parcelas: [{ forma: 'entrega', meio: 'cartao', valor: '30' }, { forma: 'entrega', meio: 'dinheiro', valor: 15 }] })).toThrow(
      'com até 2 casas',
    );
    expect(() => lerPagamentoDaAlteracao({ parcelas: [{ forma: 'entrega', meio: 'cartao', valor: 30.333 }, { forma: 'entrega', meio: 'dinheiro', valor: 15 }] })).toThrow(
      'com até 2 casas',
    );
    expect(() => lerPagamentoDaAlteracao({ parcelas: [{ forma: 'entrega', meio: 'dinheiro', troco: 50.001 }] })).toThrow('Informe o troco em reais, com até 2 casas');
    expect(() => lerPagamentoDaAlteracao([{ forma: 'entrega' }])).toThrow('mande { parcelas: [...] }');
    expect(() => lerPagamentoDaAlteracao({ parcelas: ['cartao'] })).toThrow('cada forma é { forma, meio, valor, troco }');
    // o fluxo legítimo passa (o que o atendente e a tela mandam)
    expect(lerPagamentoDaAlteracao({ parcelas: [{ forma: 'entrega', meio: 'cartao', valor: 25.5, troco: null }, { forma: 'entrega', meio: 'dinheiro', valor: 19.5, troco: 50 }] })).toHaveLength(2);
  });

  it('dinheiro → cartão: a parte da porta inteira no cartão, sem troco, e a via pede a maquininha', () => {
    const r = pagamentoNaPorta(naEntrega(), lerPagamentoDaAlteracao({ parcelas: [{ forma: 'entrega', meio: 'cartao' }] })!, 5000);
    expect(r.ok).toBe(true);
    const v = (r as any).valores;
    expect((r as any).igual).toBe(false);
    expect(v.pagamentos).toEqual([{ rotulo: 'Cartão (maquininha)', forma: 'entrega', meio: 'cartao', valor: 50, prepago: false, troco: null }]);
    expect(v.trocoPara).toBeNull();
    expect(v.formaPagamento).toBe('entrega');
    expect(v.mudanca).toEqual({ de: 'Dinheiro (troco para R$ 100,00)', para: 'Cartão (maquininha)', maquininha: true });
  });

  it('duas formas (FP-7): cartão R$ 30 + dinheiro R$ 20 com troco para R$ 50 — a soma fecha, o troco é da parte em dinheiro', () => {
    const r: any = pagamentoNaPorta(
      naEntrega(),
      lerPagamentoDaAlteracao({ parcelas: [{ forma: 'entrega', meio: 'cartao', valor: 30 }, { forma: 'entrega', meio: 'dinheiro', valor: 20, troco: 50 }] })!,
      5000,
    );
    expect(r.ok).toBe(true);
    expect(r.valores.pagamentos.map((p: any) => [p.rotulo, p.valor, p.troco])).toEqual([
      ['Cartão (maquininha)', 30, null],
      ['Dinheiro', 20, 50],
    ]);
    expect(r.valores.trocoPara).toBe('50.00');
    expect(r.valores.mudanca.para).toBe('Cartão (maquininha) R$ 30,00 + Dinheiro R$ 20,00 (troco para R$ 50,00)');
  });

  it('recusa: a soma que não fecha, o troco menor que a parte em dinheiro e o pedido já pago (FP-4)', () => {
    const soma: any = pagamentoNaPorta(naEntrega(), [{ forma: 'entrega', meio: 'cartao', valor: 30, troco: null }, { forma: 'entrega', meio: 'dinheiro', valor: 10, troco: null }], 5000);
    expect(soma).toMatchObject({ ok: false, recusa: { code: 'SOMA_DAS_FORMAS' } });
    expect(soma.recusa.message).toContain('R$ 40,00');
    expect(soma.recusa.message).toContain('R$ 50,00');
    const troco: any = pagamentoNaPorta(naEntrega(), [{ forma: 'entrega', meio: 'dinheiro', valor: null, troco: 20 }], 5000);
    expect(troco).toMatchObject({ ok: false, recusa: { code: 'TROCO_INSUFICIENTE' } });
    // uma forma com o valor errado também não fecha
    expect(pagamentoNaPorta(naEntrega(), [{ forma: 'entrega', meio: 'cartao', valor: 49, troco: null }], 5000)).toMatchObject({ ok: false, recusa: { code: 'SOMA_DAS_FORMAS' } });
    expect(pagamentoNaPorta(naEntrega({ pago: true }), [{ forma: 'entrega', meio: 'cartao', valor: null, troco: null }], 5000)).toMatchObject({ ok: false, recusa: { code: 'PAGO_ONLINE' } });
    expect(pagamentoNaPorta(naEntrega(), [{ forma: 'entrega', meio: 'cartao', valor: null, troco: null }], 0)).toMatchObject({ ok: false, recusa: { code: 'PAGO_ONLINE' } });
  });

  // 25/12/2026: o prêmio da fidelidade cobriu tudo — ninguém pagou, e não há o que devolver; com um item à parte, a forma entra.
  it('o pedido sem custo não é "já pago": a recusa diz que não há nada a pagar; com algo à parte, a forma vale para ele', () => {
    const deGraca = naEntrega({ total: 0, desconto: 50, trocoPara: null, formaPagamento: 'a_combinar', pagamentos: [{ rotulo: 'a_combinar', valor: 0, prepago: false }] });
    const cartao = [{ forma: 'entrega', meio: 'cartao' as const, valor: null, troco: null }];
    const r: any = pagamentoNaPorta(deGraca, cartao, 0);
    expect(r).toMatchObject({ ok: false, recusa: { code: 'SEM_CUSTO' } });
    expect(r.recusa.message).toBe('Este pedido saiu sem custo: não há nada a pagar.');
    const comItem: any = pagamentoNaPorta({ ...deGraca, total: 7, pagamentos: [{ rotulo: 'a_combinar', valor: 7, prepago: false }] }, cartao, 700);
    expect(comItem).toMatchObject({ ok: true, valores: { aReceber: 7, mudanca: { de: 'A combinar', para: 'Cartão (maquininha)' } } });
  });

  it('a parte pré-paga fica como está; a nota igual ao valor é "sem troco"; o pedido já assim é "igual"', () => {
    const misto = naEntrega({
      total: 80,
      trocoPara: null,
      pagamentos: [
        { rotulo: 'pix', valor: 30, prepago: true, troco: null, sinal: true },
        { rotulo: 'entrega', valor: 50, prepago: false, troco: null },
      ],
    });
    const r: any = pagamentoNaPorta(misto, [{ forma: 'entrega', meio: 'dinheiro', valor: null, troco: 50 }], 5000);
    expect(r.valores.pagamentos[0]).toEqual({ rotulo: 'pix', valor: 30, prepago: true, troco: null, sinal: true });
    expect(r.valores.pagamentos[1]).toMatchObject({ rotulo: 'Dinheiro', valor: 50, troco: null });
    expect(r.valores.trocoPara).toBeNull();
    // o mesmo de novo: igual (a alteração não tem o que salvar)
    const depois = { ...misto, pagamentos: r.valores.pagamentos, trocoPara: r.valores.trocoPara };
    expect((pagamentoNaPorta(depois, [{ forma: 'entrega', meio: 'dinheiro', valor: null, troco: null }], 5000) as any).igual).toBe(true);
  });

  // ERR-1460 (a 27ª rodada da avaliação do atendente, B15): o pedido com a forma gravada CRUA e a forma nova com o meio são o
  // mesmo pagamento — o atendente mandava "Cartão → Cartão (maquininha)" para o cliente confirmar.
  it('ERR-1460: "Cartão" cru × "Cartão (maquininha)" é o mesmo sentido; o painel segue pelo igual e as trocas de verdade não', () => {
    const cru = (forma: string, o: any = {}) =>
      naEntrega({ formaPagamento: forma, trocoPara: null, pagamentos: [{ rotulo: forma, valor: 50, prepago: false }], ...o });
    const cartao = [{ forma: 'entrega', meio: 'cartao' as const, valor: null, troco: null }];
    for (const forma of ['Cartão', 'cartao', 'Cartão na retirada']) {
      const r: any = pagamentoNaPorta(cru(forma), cartao, 5000);
      expect([forma, r.ok, r.igual, r.mesmoSentido]).toEqual([forma, true, false, true]);
      expect(r.valores.mudanca.de).not.toBe(r.valores.mudanca.para); // o painel ainda pode gravar o meio
    }
    // "pagar na entrega" com a nota = dinheiro com o mesmo troco
    const dinheiro: any = pagamentoNaPorta(naEntrega(), [{ forma: 'entrega', meio: 'dinheiro', valor: null, troco: 100 }], 5000);
    expect(dinheiro.mesmoSentido).toBe(true);
    // as trocas de verdade continuam trocas: cartão → dinheiro, outro troco, "na entrega" sem dizer o meio, o vale
    expect((pagamentoNaPorta(cru('Cartão'), [{ forma: 'entrega', meio: 'dinheiro', valor: null, troco: null }], 5000) as any).mesmoSentido).toBe(false);
    expect((pagamentoNaPorta(naEntrega(), [{ forma: 'entrega', meio: 'dinheiro', valor: null, troco: 200 }], 5000) as any).mesmoSentido).toBe(false);
    expect((pagamentoNaPorta(cru('entrega'), cartao, 5000) as any).mesmoSentido).toBe(false);
    expect((pagamentoNaPorta(cru('Cartão'), [{ forma: 'vr', meio: 'cartao', valor: null, troco: null }], 5000) as any).mesmoSentido).toBe(false);
    // o igual de sempre também é o mesmo sentido
    const ja = { ...naEntrega(), pagamentos: [{ rotulo: 'Cartão (maquininha)', forma: 'entrega', meio: 'cartao', valor: 50, prepago: false, troco: null }], trocoPara: null };
    expect(pagamentoNaPorta(ja, cartao, 5000)).toMatchObject({ ok: true, igual: true, mesmoSentido: true });
  });

  it('ERR-1460: o aviso de status depois da alteração só quando a troca de tipo muda o aviso do status atual (o pronto)', () => {
    const tipo = { de: 'entrega' as const, para: 'retirada' as const };
    expect(avisaOStatusDepoisDaAlteracao({ tipo }, 'pronto')).toBe(true);
    expect(avisaOStatusDepoisDaAlteracao({ tipo }, 'confirmado')).toBe(false);
    expect(avisaOStatusDepoisDaAlteracao({ tipo: null }, 'pronto')).toBe(false);
    expect(avisaOStatusDepoisDaAlteracao({}, 'confirmado')).toBe(false);
    expect(avisaOStatusDepoisDaAlteracao(null, 'pronto')).toBe(false);
  });

  // C14 P1b (FP-2, FP-7b): a parte paga AGORA no Pix (o Pix do adicional) entra pré-paga; a porta fica com o resto.
  it('P1b: o Pix agora — tudo (nada a cobrar), uma parte (a porta com o resto) e o Pix que passa do que falta', () => {
    const tudo: any = pagamentoNaPorta(naEntrega(), [], 4500, { pixCent: 4500 });
    expect(tudo.ok).toBe(true);
    expect(tudo.igual).toBe(false);
    expect(tudo.valores.pagamentos).toEqual([{ rotulo: 'Pix', forma: 'pix', meio: null, valor: 45, prepago: true, troco: null, adicional: true }]);
    expect(tudo.valores).toMatchObject({ trocoPara: null, formaPagamento: 'pix', aReceber: 0 });
    expect(tudo.valores.mudanca).toEqual({ de: 'Dinheiro (troco para R$ 100,00)', para: 'Pix', maquininha: false, pix: 45, nadaACobrar: true });
    const parte: any = pagamentoNaPorta(naEntrega(), [{ forma: 'entrega', meio: 'dinheiro', valor: null, troco: 50 }], 4500, { pixCent: 2000 });
    expect(parte.valores.pagamentos.map((p: any) => [p.rotulo, p.valor, p.prepago, p.troco])).toEqual([
      ['Pix', 20, true, null],
      ['Dinheiro', 25, false, 50],
    ]);
    expect(parte.valores.mudanca).toMatchObject({ para: 'Pix R$ 20,00 + Dinheiro R$ 25,00 (troco para R$ 50,00)', pix: 20, nadaACobrar: false });
    expect(pagamentoNaPorta(naEntrega(), [], 4500, { pixCent: 5000 })).toMatchObject({ ok: false, recusa: { code: 'SOMA_DAS_FORMAS' } });
    // o Pix de uma parte sem dizer o resto: a soma não fecha
    expect(pagamentoNaPorta(naEntrega(), [], 4500, { pixCent: 2000 })).toMatchObject({ ok: false, recusa: { code: 'SOMA_DAS_FORMAS' } });
    // a leitura aceita a porta vazia SÓ com o Pix na hora (chamada interna)
    expect(lerPagamentoDaAlteracao({ parcelas: [] }, { comPixNaHora: true })).toEqual([]);
    expect(() => lerPagamentoDaAlteracao({ parcelas: [] })).toThrow('diga como o cliente vai pagar');
    // a via: "PAGO NO PIX" e, com tudo pago, "NAO COBRAR" em 2×
    const via = linhasDoAlteradoNoEntregador(m({ pagamento: tudo.valores.mudanca }), '20:14');
    expect(via).toContain('@B PAGO NO PIX: 45,00');
    expect(via).toContain('@CBD NAO COBRAR');
    expect(via).toContain('@B PAGAMENTO:');
    expect(linhasDoAlteradoNoEntregador(m({ pagamento: parte.valores.mudanca }), '20:14')).toContain('@B PAGAMENTO NA ENTREGA:');
  });

  // FIN-R14-01 (auditoria do Financeiro, rodada 14): a encomenda ANTIGA com o sinal numa parcela só (pré-paga, do total) não é
  // "já pago" — vale o saldo reconciliado do recebimento; com o sinal que cobre o total, segue recusado.
  it('FIN-R14-01: a encomenda antiga com sinal de R$ 30 em R$ 100 troca a forma dos R$ 70; o sinal do total inteiro, não', () => {
    const antiga = { total: 100, sinalValor: 30, sinalStatus: 'pago', statusPagamento: 'sinal_pago', pago: false, pagamentos: [{ rotulo: 'pix', valor: 100, prepago: true, troco: null }] };
    const r: any = pagamentoNaPorta(antiga, [{ forma: 'entrega', meio: 'cartao', valor: null, troco: null }], 7000);
    expect(r.ok).toBe(true);
    expect(r.valores.pagamentos).toEqual([
      { rotulo: 'pix', valor: 30, prepago: true, troco: null, sinal: true },
      { rotulo: 'Cartão (maquininha)', forma: 'entrega', meio: 'cartao', valor: 70, prepago: false, troco: null },
    ]);
    expect(quitadoNaPorta(antiga, 7000)).toBe(false);
    const cheia = { ...antiga, sinalValor: 100 };
    expect(pagamentoNaPorta(cheia, [{ forma: 'entrega', meio: 'cartao', valor: null, troco: null }], 0)).toMatchObject({ ok: false, recusa: { code: 'PAGO_ONLINE' } });
    expect(parcelasQueValemNaPorta(antiga)).toHaveLength(2);
    expect(parcelasQueValemNaPorta({ pagamentos: [{ rotulo: 'entrega', valor: 45, prepago: false }] })).toEqual([{ rotulo: 'entrega', valor: 45, prepago: false }]);
  });

  it('pedido dividido (cartão + dinheiro) que ganha item: a diferença vai à 1ª parte; o troco fica e se confere na parte em dinheiro', () => {
    const dividido = naEntrega({
      total: 45,
      trocoPara: 50,
      pagamentos: [
        { rotulo: 'Cartão (maquininha)', forma: 'entrega', meio: 'cartao', valor: 25, prepago: false, troco: null },
        { rotulo: 'Dinheiro', forma: 'entrega', meio: 'dinheiro', valor: 20, prepago: false, troco: 50 },
      ],
    });
    const r: any = valoresDepois(dividido, { deltaItens: 12, taxaNova: 0 });
    expect(r.ok).toBe(true); // antes: R$ 50 contra os R$ 57 da porta = "o troco não cobre"
    expect(r.valores.pagamentos.map((p: any) => [p.rotulo, p.valor, p.troco])).toEqual([
      ['Cartão (maquininha)', 37, null],
      ['Dinheiro', 20, 50],
    ]);
    expect(r.aReceber).toBe(57);
    // o troco dito na mudança mora na parte em dinheiro, e se confere contra ela
    const novo: any = valoresDepois(dividido, { deltaItens: 12, taxaNova: 0, trocoPara: 100 });
    expect(novo.valores.pagamentos[1].troco).toBe(100);
    expect(novo.valores.pagamentos[0].troco).toBeNull();
    expect(valoresDepois(dividido, { deltaItens: 12, taxaNova: 0, trocoPara: 10 })).toMatchObject({ ok: false, recusa: { code: 'TROCO_INSUFICIENTE' } });
  });

  it('os nomes, o texto, o resumo e a via do entregador com "LEVE A MAQUININHA"', () => {
    expect(rotuloDaParcela('entrega', 'dinheiro')).toBe('Dinheiro');
    expect(rotuloDaParcela('entrega', 'cartao')).toBe('Cartão (maquininha)');
    expect(rotuloDaParcela('vr', 'cartao')).toBe('Vale-refeição');
    expect(rotuloDaParcela('Ticket', null)).toBe('Ticket');
    expect(textoDasParcelas([{ rotulo: 'Dinheiro', valor: 50, troco: 100 }])).toBe('Dinheiro (troco para R$ 100,00)');
    const mud = m({ troco: { de: 100, para: null }, pagamento: { de: 'Dinheiro (troco para R$ 100,00)', para: 'Cartão (maquininha)', maquininha: true } });
    expect(resumoDaMudanca(mud)).toBe('pagamento: Cartão (maquininha)');
    const via = linhasDoAlteradoNoEntregador(mud, '20:14');
    expect(via).toContain('@B PAGAMENTO NA ENTREGA:');
    expect(via).toContain('@CBD LEVE A\n@CBD MAQUININHA');
    expect(via).not.toContain('Troco para:'); // o troco já vai no texto da forma
    // no papel de 58 mm, em 2× cabem 16 letras
    for (const l of via.split('\n').filter((x) => x.startsWith('@CBD '))) expect(l.slice(5).length).toBeLessThanOrEqual(16);
  });
});
