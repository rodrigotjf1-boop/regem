import {
  type BaseDaDevolucao,
  descontoJaUsadoCent,
  descricaoDoQueSai,
  devolucaoDaSaida,
  lerDescontos,
  limiteCruzado,
  limitesDoPedido,
  motivoDaBase,
  reaisDe,
  soTiraItem,
  textoDaDevolucaoConfirmadaPelaLoja,
  textoDaDevolucaoFeita,
  textoDaDevolucaoNaoSaiu,
  textoDaDevolucaoNaoSaiuNaHora,
  textoDaDevolucaoPedida,
  textoDaEquipeSemDevolucao,
  valorDaDevolucao,
} from './devolucao-pix';
import { lerAjusteAlterado, valoresDepois } from './pedido-alterado';

// A DEVOLUÇÃO PARCIAL DO PIX (mig 557 — `mockups/regem-estorno-parcial-pix.html`, decisões EP-1 a EP-11). O dono pediu "bem
// feito e testado para só estornar o valor correto": estes testes provam a CONTA (o valor do item menos a parte dele no cupom,
// em centavos), que a soma das devoluções nunca passa do que o cliente pagou e as saídas para a equipe.

const base = (o: Partial<BaseDaDevolucao> = {}): BaseDaDevolucao => ({
  ligado: true,
  pagoNoPix: true,
  provedor: 'mercadopago',
  canal: 'cardapio',
  status: 'confirmado',
  comNota: false,
  comAdicionalPix: false,
  lojaSemVersao: false,
  descontos: lerDescontos([]),
  descontoRestanteCent: 0,
  itensCent: 7100,
  limites: [],
  ...o,
});

describe('valorDaDevolucao — quanto volta (EP-2)', () => {
  it('sem cupom: volta o valor cheio do que sai', () => {
    expect(valorDaDevolucao({ itensAntesCent: 7100, removidoCent: 3200, descontoRestanteCent: 0 })).toEqual({ valorCent: 3200, descontoCent: 0 });
  });

  it('com cupom: a parte do item no cupom fica com a loja (o exemplo do protótipo: R$ 10 de cupom em R$ 71, sai R$ 32)', () => {
    // 1000 × 3200/7100 = 450,7 → 451 (o resto vai para a maior fração, como o rateio da NFC-e).
    expect(valorDaDevolucao({ itensAntesCent: 7100, removidoCent: 3200, descontoRestanteCent: 1000 })).toEqual({ valorCent: 2749, descontoCent: 451 });
  });

  it('cupom de 10% num pedido de R$ 64 tirando um de R$ 32: volta R$ 28,80 (nunca o preço cheio)', () => {
    expect(valorDaDevolucao({ itensAntesCent: 6400, removidoCent: 3200, descontoRestanteCent: 640 })).toEqual({ valorCent: 2880, descontoCent: 320 });
  });

  it('nada sai → nada volta', () => {
    expect(valorDaDevolucao({ itensAntesCent: 7100, removidoCent: 0, descontoRestanteCent: 1000 })).toEqual({ valorCent: 0, descontoCent: 0 });
  });

  it('duas devoluções seguidas + o que fica = exatamente o que o cliente pagou (nenhum centavo a mais ou a menos)', () => {
    const pago = 7100 - 1000;
    const a = valorDaDevolucao({ itensAntesCent: 7100, removidoCent: 3200, descontoRestanteCent: 1000 });
    const restante1 = 1000 - a.descontoCent;
    const b = valorDaDevolucao({ itensAntesCent: 3900, removidoCent: 2000, descontoRestanteCent: restante1 });
    const restante2 = restante1 - b.descontoCent;
    const fica = 1900 - restante2;
    expect(a.valorCent + b.valorCent + fica).toBe(pago);
    expect(a.valorCent).toBe(2749);
    expect(b.valorCent).toBe(1718);
  });

  it('a parte do cupom nunca passa do valor do item que sai', () => {
    const v = valorDaDevolucao({ itensAntesCent: 1000, removidoCent: 100, descontoRestanteCent: 5000 });
    expect(v.descontoCent).toBeLessThanOrEqual(100);
    expect(v.valorCent).toBeGreaterThanOrEqual(0);
  });

  it('centavos ímpares em várias linhas: a soma das partes do cupom fecha o cupom inteiro', () => {
    const itens = [1999, 1999, 3333];
    let restante = 777;
    let antes = itens.reduce((s, v) => s + v, 0);
    let devolvido = 0;
    for (const sai of itens.slice(0, 2)) {
      const v = valorDaDevolucao({ itensAntesCent: antes, removidoCent: sai, descontoRestanteCent: restante });
      devolvido += v.valorCent;
      restante -= v.descontoCent;
      antes -= sai;
    }
    // O que fica: o último item menos o que sobrou do cupom. Tudo somado = os itens − o cupom inteiro.
    expect(devolvido + (antes - restante)).toBe(1999 + 1999 + 3333 - 777);
  });
});

describe('lerDescontos e descontoJaUsadoCent', () => {
  it('lê o cupom, o frete grátis e os benefícios', () => {
    const d = lerDescontos([
      { origem: 'cupom', valor: 10, campanha: 'BEMVINDO' },
      { origem: 'frete', valor: 6, rotulo: 'Frete grátis acima de R$ 50' },
      { origem: 'cashback', valor: 3 },
    ]);
    expect(d).toEqual({ cupomCent: 1000, cupomCodigo: 'BEMVINDO', freteGratis: true, freteDoCupom: false, beneficios: ['cashback'] });
  });

  it('o frete grátis do cupom é marcado como do cupom; lixo não conta', () => {
    expect(lerDescontos([{ origem: 'frete', valor: 6, rotulo: 'Cupom FRETE0' }]).freteDoCupom).toBe(true);
    expect(lerDescontos('x' as any)).toEqual({ cupomCent: 0, cupomCodigo: null, freteGratis: false, freteDoCupom: false, beneficios: [] });
  });

  it('a parte do cupom das devoluções anteriores', () => {
    expect(descontoJaUsadoCent([{ devolucaoPix: { valor: 27.49, desconto: 4.51 } }, { total: 10 }, { devolucaoPix: { desconto: 2.82 } }])).toBe(733);
  });
});

describe('limites do pedido (EP-3)', () => {
  it('cruzar o pedido mínimo vai à equipe; ficar acima, não', () => {
    const limites = [{ nome: 'pedido mínimo', valorCent: 4000 }];
    expect(limiteCruzado({ antesCent: 7100, depoisCent: 3900, limites })).toEqual(limites[0]);
    expect(limiteCruzado({ antesCent: 7100, depoisCent: 4000, limites })).toBeNull();
    // Já estava abaixo (o pedido entrou assim): não é a devolução que cruza.
    expect(limiteCruzado({ antesCent: 3000, depoisCent: 2000, limites })).toBeNull();
  });

  it('limitesDoPedido: o mínimo e o frete grátis só na entrega; o mínimo do cupom sempre', () => {
    const descontos = lerDescontos([{ origem: 'frete', valor: 6, rotulo: 'Frete grátis' }]);
    const comum = { descontos, cupomMinimo: 30, areaModo: null, pedidoMinimo: 20, freteGratisAcima: 50, areas: [] };
    expect(limitesDoPedido({ ...comum, tipo: 'entrega' })).toEqual([
      { nome: 'pedido mínimo', valorCent: 2000 },
      { nome: 'valor do frete grátis', valorCent: 5000 },
      { nome: 'mínimo do cupom', valorCent: 3000 },
    ]);
    expect(limitesDoPedido({ ...comum, tipo: 'retirada' })).toEqual([{ nome: 'mínimo do cupom', valorCent: 3000 }]);
  });
});

describe('soTiraItem — só tirar vale devolução (EP-1)', () => {
  const xb = { produtoId: 'xb', variacaoId: null, descricao: 'X-Bacon', quantidade: 2, precoUnitario: 32 };
  it('a linha inteira sai', () => expect(soTiraItem([xb], [])).toBe(true));
  it('fica o mesmo item com menos', () => expect(soTiraItem([xb], [{ ...xb, quantidade: 1 }])).toBe(true));
  it('nada sai', () => expect(soTiraItem([], [])).toBe(false));
  it('a mesma quantidade (não tira nada)', () => expect(soTiraItem([xb], [{ ...xb }])).toBe(false));
  it('troca por outro produto', () => expect(soTiraItem([xb], [{ ...xb, produtoId: 'bt', quantidade: 1 }])).toBe(false));
  it('o mesmo produto por outro preço', () => expect(soTiraItem([xb], [{ ...xb, quantidade: 1, precoUnitario: 30 }])).toBe(false));
  it('outra variação', () => expect(soTiraItem([xb], [{ ...xb, variacaoId: 'g', quantidade: 1 }])).toBe(false));
  it('dois postos para um tirado só', () => expect(soTiraItem([xb], [{ ...xb, quantidade: 1 }, { ...xb, quantidade: 1 }])).toBe(false));

  it('descricaoDoQueSai: o que sai de verdade', () => {
    expect(descricaoDoQueSai([xb], [])).toBe('2x X-Bacon');
    expect(descricaoDoQueSai([xb], [{ ...xb, quantidade: 1 }])).toBe('1x X-Bacon');
  });
});

describe('devolucaoDaSaida e motivoDaBase — quando é com a equipe', () => {
  it('ok: o valor e a parte do cupom', () => {
    const b = base({ descontoRestanteCent: 1000 });
    expect(devolucaoDaSaida(b, '123', 3200)).toEqual({ ok: true, valorCent: 2749, descontoCent: 451 });
  });

  it.each([
    ['desligado (EP-10)', { ligado: false }, 'devolucao_desligada'],
    ['não pago no Pix online', { pagoNoPix: false }, 'devolucao_sem_pix'],
    ['gateway que não é do Pix', { provedor: 'stripe' }, 'devolucao_sem_pix'],
    ['outro canal', { canal: 'ifood' }, 'devolucao_sem_pix'],
    ['já pronto', { status: 'pronto' }, 'devolucao_pronto'],
    ['servidor da loja antigo', { lojaSemVersao: true }, 'loja_sem_versao'],
    ['nota fiscal (EP-8)', { comNota: true }, 'nota'],
    ['dois Pix (EP-6)', { comAdicionalPix: true }, 'devolucao_dois_pix'],
    ['cashback (EP-3)', { descontos: lerDescontos([{ origem: 'cashback', valor: 5 }]) }, 'devolucao_beneficio'],
    ['fidelidade (EP-3)', { descontos: lerDescontos([{ origem: 'fidelidade', valor: 5 }]) }, 'devolucao_beneficio'],
    ['o atendente passou do limite dele (Q12)', { passouDoTeto: 'já fez 2 devoluções' }, 'devolucao_teto'],
  ])('%s → equipe', (_n, o, motivo) => {
    const r = devolucaoDaSaida(base(o as Partial<BaseDaDevolucao>), '123', 3200);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.motivo.motivo).toBe(motivo);
      expect(r.motivo.chamaEquipe).toBe(true);
    }
    expect(motivoDaBase(base(o as Partial<BaseDaDevolucao>), '123')?.motivo).toBe(motivo);
  });

  it('sem a base (não lida) → equipe', () => expect(motivoDaBase(null, '1')?.motivo).toBe('devolucao_desligada'));

  it('o último item: é cancelar (o Pix volta inteiro), sem chamar a equipe', () => {
    const r = devolucaoDaSaida(base({ itensCent: 3200 }), '123', 3200);
    expect(r).toEqual({ ok: false, motivo: expect.objectContaining({ motivo: 'devolucao_ultimo_item', chamaEquipe: false }) });
  });

  it('cruzar um limite → equipe', () => {
    const r = devolucaoDaSaida(base({ limites: [{ nome: 'pedido mínimo', valorCent: 4000 }] }), '123', 3200);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo.motivo).toBe('devolucao_limite');
  });

  it('valor zero → nada a devolver', () => {
    const r = devolucaoDaSaida(base(), '123', 0);
    expect(r.ok).toBe(false);
  });
});

describe('textos', () => {
  it('reaisDe em pt-BR', () => {
    expect(reaisDe(2749)).toBe('R$ 27,49');
    expect(reaisDe(123456)).toBe('R$ 1.234,56');
    expect(reaisDe(-50)).toBe('-R$ 0,50');
  });

  it('"devolvi" só no feito; o pedido e o não saiu nunca dizem "devolvi" (EP-5)', () => {
    expect(textoDaDevolucaoFeita('123', 3200)).toContain('devolvi R$ 32,00');
    expect(textoDaDevolucaoPedida('123', 3200)).not.toMatch(/devolvi/);
    expect(textoDaDevolucaoNaoSaiu('123', 3200)).not.toMatch(/devolvi/);
    const t = { oQueSai: '1 X-Bacon', totalCent: 4700 };
    expect(textoDaDevolucaoNaoSaiuNaHora('123', 3200, t)).not.toMatch(/devolvi/);
    expect(textoDaDevolucaoConfirmadaPelaLoja('123', 3200, t)).not.toMatch(/devolvi/);
    expect(textoDaDevolucaoPedida('123', 3200, t)).not.toMatch(/devolvi/);
  });

  // O detalhe 2 do "5 ok" (09/12/2026): o "Pronto" diz o que saiu e o total de agora, como no protótipo.
  it('o que saiu e o total de agora nas respostas do "Tirar e devolver"', () => {
    const t = { oQueSai: '1 X-Bacon', totalCent: 4700 };
    expect(textoDaDevolucaoFeita('123', 3200, t)).toBe(
      '✅ Pronto! Tirei 1 X-Bacon do pedido nº 123, que agora fica em R$ 47,00, e devolvi R$ 32,00 no Pix, para a conta que pagou. ' +
        'No extrato do seu banco, aparece como devolução de Pix.',
    );
    expect(textoDaDevolucaoPedida('123', 3200, t)).toBe(
      '✅ Pronto! Tirei 1 X-Bacon do pedido nº 123, que agora fica em R$ 47,00. Já pedi ao banco a devolução de R$ 32,00 no Pix, ' +
        'para a conta que pagou — te aviso aqui quando cair.',
    );
    expect(textoDaDevolucaoNaoSaiuNaHora('123', 3200, t)).toMatch(/^Tirei 1 X-Bacon do pedido nº 123, que agora fica em R\$ 47,00\. A devolução de R\$ 32,00 não saiu pelo sistema\. Já passei para a equipe/);
    expect(textoDaDevolucaoConfirmadaPelaLoja('123', 3200, t)).toMatch(
      /^✅ A loja confirmou\. Tirei 1 X-Bacon do pedido nº 123, que agora fica em R\$ 47,00\. Agora peço ao banco a devolução de R\$ 32,00 no Pix/,
    );
    // Sem o que saiu e sem o total: a frase curta, sem vírgula solta.
    expect(textoDaDevolucaoFeita('123', 3200)).toBe('✅ Pronto! Tirei do pedido nº 123 e devolvi R$ 32,00 no Pix, para a conta que pagou.');
    expect(textoDaDevolucaoPedida('123', 3200, { oQueSai: '1 X-Bacon', totalCent: null })).toMatch(/^✅ Pronto! Tirei 1 X-Bacon do pedido nº 123\. Já pedi/);
    // Total que não é número não entra.
    expect(textoDaDevolucaoFeita('123', 3200, { totalCent: Number.NaN })).not.toMatch(/agora fica/);
  });

  it('o texto da equipe para cada motivo manda ao caminho certo', () => {
    expect(textoDaEquipeSemDevolucao('devolucao_ultimo_item')).toMatch(/cancele o pedido/);
    expect(textoDaEquipeSemDevolucao('nota')).toMatch(/Fiscal › Notas/);
    for (const m of ['devolucao_pronto', 'loja_sem_versao', 'devolucao_dois_pix', 'devolucao_beneficio', 'devolucao_limite', 'devolucao_sem_pix', 'outro'])
      expect(textoDaEquipeSemDevolucao(m)).toMatch(/cancele o pedido — o Pix volta inteiro para a conta que pagou — e faça de novo/);
  });

  // ERR-1473: o texto mandava "Salve a mudança sem devolver e devolva pelo app do banco" e a tela tinha o botão — mas o SERVIDOR
  // recusa o pedido pago que mudaria de valor sem a devolução (PAGO_ONLINE, decisão 4A). O texto só oferece o que ele aceita.
  it('nenhum motivo oferece salvar sem devolver: o servidor recusa essa gravação (ERR-1473)', () => {
    const pagoNoPix = { total: '39.00', taxaEntrega: '5.00', pago: true, statusPagamento: 'aprovado', pagamentos: [{ rotulo: 'Pix', valor: 39, prepago: true }], trocoPara: null };
    // A gravação "sem devolver" que o botão fazia: tirar um Número 10 de R$ 18 do pedido #83 sem `devolvidoNoPix`.
    const semDevolver = valoresDepois(pagoNoPix, { deltaItens: -18, taxaNova: 5 });
    expect(semDevolver).toEqual({ ok: false, recusa: expect.objectContaining({ code: 'PAGO_ONLINE', message: expect.stringMatching(/cancele e refaça/) }) });
    for (const m of ['devolucao_ultimo_item', 'devolucao_pronto', 'loja_sem_versao', 'nota', 'devolucao_dois_pix', 'devolucao_beneficio', 'devolucao_limite', 'devolucao_sem_pix', 'devolucao_sem_valor', 'outro']) {
      const t = textoDaEquipeSemDevolucao(m);
      expect(t).not.toMatch(/sem devolver|app do banco|salve a mudança/i);
      expect(t).toMatch(/cancele (o pedido|a nota)/);
    }
  });
});

describe('valoresDepois com a devolução (o total cai pelo que VOLTA)', () => {
  const pago = (o: any = {}) => ({
    total: '57.60',
    taxaEntrega: '0.00',
    pago: true,
    valorBruto: '64.00',
    valorPagoCliente: '57.60',
    pagamentos: [{ rotulo: 'Pix', valor: 57.6, prepago: true }],
    trocoPara: null,
    ...o,
  });

  it('cupom de 10%: sai um X-Bacon de R$ 32, voltam R$ 28,80 e o pedido fica em R$ 28,80', () => {
    const v = valoresDepois(pago(), { deltaItens: -32, taxaNova: 0, devolvidoNoPix: 28.8 });
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.valores.total).toBe('28.80');
      expect(v.valores.valorPagoCliente).toBe('28.80');
      expect(v.valores.valorBruto).toBe('32.00');
      expect(v.valores.pagamentos).toEqual([{ rotulo: 'Pix', valor: 28.8, prepago: true }]);
      expect(v.aReceber).toBe(0);
    }
  });

  it('devolver mais que o valor do que sai: recusa', () => {
    const v = valoresDepois(pago(), { deltaItens: -32, taxaNova: 0, devolvidoNoPix: 32.01 });
    expect(v).toEqual({ ok: false, recusa: expect.objectContaining({ code: 'VALOR_DA_DEVOLUCAO' }) });
  });

  it('pedido não pago, taxa que muda ou Pix de item novo junto: recusa', () => {
    expect(valoresDepois(pago({ pago: false, pagamentos: [{ rotulo: 'Dinheiro', valor: 57.6 }] }), { deltaItens: -32, taxaNova: 0, devolvidoNoPix: 28.8 }).ok).toBe(false);
    expect(valoresDepois(pago(), { deltaItens: -32, taxaNova: 5, devolvidoNoPix: 28.8 }).ok).toBe(false);
    expect(valoresDepois(pago(), { deltaItens: -32, taxaNova: 0, devolvidoNoPix: 28.8, pagoNaHora: 5 }).ok).toBe(false);
  });

  it('tirar tudo: recusa (o caminho é cancelar)', () => {
    const v = valoresDepois(pago({ total: '28.80' }), { deltaItens: -32, taxaNova: 0, devolvidoNoPix: 28.8 });
    expect(v).toEqual({ ok: false, recusa: expect.objectContaining({ code: 'VALOR_NEGATIVO' }) });
  });

  it('sem a devolução, o pedido pago continua recusando a mudança de valor (como antes)', () => {
    expect(valoresDepois(pago(), { deltaItens: -32, taxaNova: 0 })).toEqual({ ok: false, recusa: expect.objectContaining({ code: 'PAGO_ONLINE' }) });
  });
});

describe('o ajuste "O atendente devolve no Pix o item tirado de pedido pago" (EP-10)', () => {
  it('liga e desliga só com booleano (V15)', () => {
    expect(lerAjusteAlterado({ roboDevolvePix: true })).toEqual({ roboDevolvePix: true });
    expect(lerAjusteAlterado({ roboDevolvePix: false })).toEqual({ roboDevolvePix: false });
    expect(() => lerAjusteAlterado({ roboDevolvePix: 'sim' })).toThrow(/devolve no Pix/);
  });
});
