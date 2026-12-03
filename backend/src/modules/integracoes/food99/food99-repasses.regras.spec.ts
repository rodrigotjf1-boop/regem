import {
  centavos,
  diaDe,
  erroDaResposta,
  esperaDepoisDaFalha,
  formaDaResposta,
  instanteDe,
  janelas,
  lerJsonDa99,
  linhasDaFatura,
  listaDaPagina,
  paraDaApi,
  partesDoRepasse,
  primeiroDiaDasFaturas,
  semanasDoRepasse,
} from './food99-repasses.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Os repasses da 99 pela Financial API (R4a, mig 549): as regras sem banco e sem rede. Os exemplos vêm da doc da 99 (Get Shop
// Bill Detail e Get Shop Bill Week, lidas em 03/12/2026).
describe('repasses da 99 — regras', () => {
  // ERR-1246: a lista vazia e o diagnóstico do formato.
  it('listaDaPagina: dentro de "data" ou no corpo; vazia só com o total ESCRITO zero', () => {
    expect(listaDaPagina({ errno: 0, data: { data: [1], total_num: 1, total_page: 1 } })).toEqual({ lista: [1], paginas: 1 });
    expect(listaDaPagina({ errno: 0, data: [2], total_num: 1, total_page: 1 })).toEqual({ lista: [2], paginas: 1 });
    expect(listaDaPagina({ errno: 0, data: { data: null, total_num: 0 } })).toEqual({ lista: [], paginas: 0 });
    expect(listaDaPagina({ errno: 0, data: { total_num: '0' } })).toEqual({ lista: [], paginas: 0 });
    expect(listaDaPagina({ errno: 0, data: null, total_num: 0 })).toEqual({ lista: [], paginas: 0 });
    // Campo ausente nunca vale zero (V20): sem o total, ou o total nulo/vazio/maior que zero, é erro de formato.
    expect(listaDaPagina({ errno: 0, data: null })).toBeNull();
    expect(listaDaPagina({ errno: 0, data: { data: null } })).toBeNull();
    expect(listaDaPagina({ errno: 0, data: { data: null, total_num: null } })).toBeNull();
    expect(listaDaPagina({ errno: 0, data: { data: null, total_num: '' } })).toBeNull();
    expect(listaDaPagina({ errno: 0, data: { data: null, total_num: 3 } })).toBeNull();
    expect(listaDaPagina({ errno: 0, data: { list: [1], total_num: 1 } })).toBeNull();
  });

  it('erroDaResposta: os dois envelopes de erro da 99; código zero ou ausente não é erro', () => {
    expect(erroDaResposta({ errno: 110005, errmsg: 'max 31 days' })).toEqual({ codigo: '110005', texto: 'max 31 days' });
    expect(erroDaResposta({ errno: '0', errmsg: 'success', data: {} })).toBeNull();
    expect(erroDaResposta({ error_code: 40301, error_description: 'no permission', Details: null, request_id: 'r-9' })).toEqual({
      codigo: '40301',
      texto: 'no permission (request_id r-9)',
    });
    expect(erroDaResposta({ error_code: 'AUTH_FAILED', error_description: 'x' })).toEqual({ codigo: 'AUTH_FAILED', texto: 'x' });
    expect(erroDaResposta({ error_code: 0, data: { data: [] } })).toBeNull();
    expect(erroDaResposta({ error_code: null, errno: undefined })).toBeNull();
    expect(erroDaResposta({ error_code: '' })).toBeNull();
    expect(erroDaResposta(null)).toBeNull();
    expect(erroDaResposta([1])).toBeNull();
  });

  it('formaDaResposta: chaves e tipos em dois níveis, nenhum valor (só o errmsg da 99)', () => {
    expect(formaDaResposta({ errno: 0, errmsg: 'success', data: { data: null, total_num: 0, extra: { a: 'x' } } })).toBe(
      '{errno:number, errmsg:"success", data:{data:null, total_num:number, extra:object}}',
    );
    expect(formaDaResposta({ data: [{ cnpj: '60.112.920/0001-23' }], nome: 'Loja' })).toBe('{data:array(1), nome:string}');
    expect(formaDaResposta(null)).toBe('null');
    expect(formaDaResposta('texto')).toBe('string');
  });

  it('centavos: inteiro (ou inteiro em texto); fração, vazio e número grande demais = nulo', () => {
    expect(centavos(-14900)).toBe(-14900);
    expect(centavos('595')).toBe(595);
    expect(centavos(' -37 ')).toBe(-37);
    expect(centavos(1.5)).toBeNull();
    expect(centavos('')).toBeNull();
    expect(centavos(null)).toBeNull();
    expect(centavos(2 ** 60)).toBeNull();
  });

  it('o dia: YYYYMMDD e ISO-8601; dia que não existe = nulo', () => {
    expect(diaDe('20260531')).toBe('2026-05-31');
    expect(diaDe('2026-06-03')).toBe('2026-06-03');
    expect(diaDe('2026-06-03T00:00:00-03:00')).toBe('2026-06-03');
    expect(diaDe('20260231')).toBeNull();
    expect(diaDe('03/06/2026')).toBeNull();
    expect(diaDe(20260531)).toBeNull();
  });

  it('o instante: segundos ou milissegundos; zero = nulo', () => {
    expect(instanteDe(1786364151)).toBe(new Date(1786364151000).toISOString());
    expect(instanteDe(1786364151000)).toBe(new Date(1786364151000).toISOString());
    expect(instanteDe('1786364151')).toBe(new Date(1786364151000).toISOString());
    expect(instanteDe(0)).toBeNull();
    expect(instanteDe('')).toBeNull();
  });

  it('as janelas: no máximo 31 dias contando início e fim, sem buraco nem sobreposição', () => {
    expect(janelas('2026-09-05', '2026-12-03')).toEqual([
      { de: '2026-09-05', ate: '2026-10-05' },
      { de: '2026-10-06', ate: '2026-11-05' },
      { de: '2026-11-06', ate: '2026-12-03' },
    ]);
    expect(janelas('2026-12-03', '2026-12-03')).toEqual([{ de: '2026-12-03', ate: '2026-12-03' }]);
    expect(janelas('2026-12-04', '2026-12-03')).toEqual([]);
    expect(paraDaApi('2026-09-05')).toBe('20260905');
  });

  it('o primeiro dia: 89 dias para trás na primeira vez; depois, 10 dias antes do lido, sem passar dos 89', () => {
    expect(primeiroDiaDasFaturas(null, '2026-12-03')).toBe('2026-09-05');
    expect(primeiroDiaDasFaturas('2026-12-02', '2026-12-03')).toBe('2026-11-22');
    expect(primeiroDiaDasFaturas('2026-06-01', '2026-12-03')).toBe('2026-09-05');
  });

  it('a espera depois da falha cresce e para em 6 h', () => {
    expect(esperaDepoisDaFalha(1)).toBe(5 * 60_000);
    expect(esperaDepoisDaFalha(2)).toBe(10 * 60_000);
    expect(esperaDepoisDaFalha(4)).toBe(40 * 60_000);
    expect(esperaDepoisDaFalha(30)).toBe(6 * 3_600_000);
  });

  it('o JSON da 99: o id grande vira texto com todos os dígitos; o número pequeno segue número', () => {
    const j = lerJsonDa99('{"shopId": 5764607775913806783, "withdrawAmount": 8, "orderId": "5764607775913806784"}');
    expect(j.shopId).toBe('5764607775913806783');
    expect(j.withdrawAmount).toBe(8);
    expect(j.orderId).toBe('5764607775913806784');
  });

  it('as linhas da fatura: chave pela própria linha, a mesma janela relida dá as mesmas chaves, iguais ganham ordem', () => {
    const venda = {
      orderId: '5764607775913806784',
      orderType: 1,
      deliveryType: 1,
      businessTs: 1786364151,
      mealOriginalAmount: 300,
      shopActivityOutcome: -174,
      shopActivitySubsidy: 43,
      freeDeliveryOutcome: -1000,
      freeDeliverySubsidy: 800,
      payCommissionAmount: -6,
      commissionRate: 3500,
      settlementAmount: -37,
      expectSettleDate: '20260603',
      dayPaymentId: 'D1',
    };
    const a = linhasDaFatura([venda, { ...venda }, { orderId: 'X', settlementAmount: 10 }, null]);
    expect(a.recusadas).toBe(2); // sem tipo; nulo
    expect(a.linhas).toHaveLength(2); // as duas iguais ficam, com ordens diferentes
    expect(a.linhas[0].chave).not.toBe(a.linhas[1].chave);
    expect(a.linhas[0]).toMatchObject({
      pedido99: '5764607775913806784',
      tipo: 1,
      entrega: 1,
      refeicao: 300,
      promocaoLoja: -174,
      promocao99: 43,
      entregaGratisLoja: -1000,
      entregaGratis99: 800,
      taxaPagamento: -6,
      comissaoTaxa: 3500,
      repasse: -37,
      repassePrevistoEm: '2026-06-03',
      diaPagamentoId: 'D1',
    });
    const b = linhasDaFatura([venda, { ...venda }]);
    expect(b.linhas.map((l) => l.chave)).toEqual(a.linhas.map((l) => l.chave));
    // Outro valor de repasse = outra linha (o estorno do mesmo pedido)
    const c = linhasDaFatura([{ ...venda, orderType: 2, settlementAmount: 37 }]);
    expect(c.linhas[0].chave).not.toBe(a.linhas[0].chave);
  });

  it('os repasses semanais: o exemplo da doc; repetido sai (V135); sem id ou sem valor fica de fora', () => {
    const ex = {
      weekPaymentId: 'W1',
      withdrawDate: '2026-06-03',
      withdrawAmount: 8,
      liability: 'Nourishflow',
      shopId: '5764607775913806783',
      settleStartDate: '20260525',
      settleEndDate: '20260531',
      currency: 'BRL',
      dayPaymentIDList: ['D1', 'D2'],
      dayPaymentAmountList: [5, 3],
      payeeCnpj: 'N',
      payerCnpj: '60.112.920/0001-23',
      cnpjWithdrawAmount: 8,
      cercAmount: 0,
    };
    const r = semanasDoRepasse([ex, { ...ex, withdrawAmount: 9 }, { weekPaymentId: '', withdrawAmount: 1 }, { weekPaymentId: 'W2' }]);
    expect(r.recusadas).toBe(2);
    expect(r.semanas).toEqual([
      {
        weekPaymentId: 'W1',
        saqueEm: '2026-06-03',
        valor: 9, // o último que chegou vale
        valorCnpj: 8,
        cerc: 0,
        periodoDe: '2026-05-25',
        periodoAte: '2026-05-31',
        moeda: 'BRL',
        responsavel: 'Nourishflow',
        dias: [
          { id: 'D1', valor: 5 },
          { id: 'D2', valor: 3 },
        ],
      },
    ]);
  });

  it('as partes: zero sai; o que falta para o repasse vira "Outros ajustes"; sem diferença, não aparece', () => {
    expect(partesDoRepasse({ vendas: 300, promocao_loja: -174, promocao_99: 43, entrega_gratis_loja: -1000, entrega_gratis_99: 800, taxa_pagamento: -6 }, -37).map((p) => [p.chave, p.valor])).toEqual([
      ['vendas', 300],
      ['promocao_loja', -174],
      ['promocao_99', 43],
      ['entrega_gratis_loja', -1000],
      ['entrega_gratis_99', 800],
      ['taxa_pagamento', -6],
    ]);
    const p = partesDoRepasse({ vendas: 10000, comissao: -2300 }, 7000);
    expect(p.map((x) => [x.chave, x.valor])).toEqual([
      ['vendas', 10000],
      ['comissao', -2300],
      ['outros', -700],
    ]);
    expect(p[2].rotulo).toContain('Outros ajustes');
  });
});
