import { doPrototipo, HOJE_DO_DESENHO as HOJE } from '../prototipo.teste-spec';
import { type CasoNaConta, limiteDe, momentoDoCaso, NORMA_DA_LUZ, podeConsertar, prazosDaDistribuidora, venceu } from './prazos-da-distribuidora';

const P = doPrototipo();
/** O caso do desenho: o freezer da batata, que caiu em 26/01 às 21:32 e foi pedido em 27/01. */
const caso = (p: Partial<CasoNaConta> = {}): CasoNaConta => ({
  caiu: P.Q.caiu[0],
  guardaComida: true,
  pedido: P.Q.pedido[0],
  vistoria: null,
  resposta: null,
  pago: null,
  ...p,
});
const datas = (c: CasoNaConta, hoje: string, daCidade: string[] = []) => {
  const x = prazosDaDistribuidora(c, hoje, daCidade);
  return [x.vistoria.ate, x.resposta.ate, x.pagamento?.ate ?? null];
};
const momento = (c: CasoNaConta & { fim?: string | null }, hoje: string, daCidade: string[] = []) => momentoDoCaso(c, prazosDaDistribuidora(c, hoje, daCidade), hoje);

describe('os prazos da distribuidora nos quatro momentos do protótipo', () => {
  const doDesenho = P.diz.prazos.map((x: string[]) => [...x]) as string[][];

  it('para pedir (27/01): com o pedido de hoje, a vistoria é no dia seguinte', () => {
    const x = prazosDaDistribuidora(caso({ pedido: null }), '2027-01-27');
    expect([x.vistoria.ate, x.resposta.ate, x.pagamento!.ate, x.semNotaFiscal, x.ultimoDia]).toEqual(doDesenho[0]);
    expect([x.seFosseHoje, x.resposta.suposta, x.tardio]).toEqual([true, true, false]);
    expect(momento(caso({ pedido: null }), '2027-01-27')).toBe('pedir');
  });

  it('esperando a vistoria (28/01, o último dia)', () => {
    const x = prazosDaDistribuidora(caso(), HOJE);
    expect([x.vistoria.ate, x.resposta.ate, x.pagamento!.ate, x.semNotaFiscal, x.ultimoDia]).toEqual(doDesenho[0]);
    expect(x.vistoria).toMatchObject({ artigo: 'art. 613', dias: 1, uteis: true, conta: 'pedido', podeSer: null, paradoDesde: null });
    expect(x.resposta).toMatchObject({ artigo: 'art. 617', dias: 15, conta: 'vistoria', suposta: true });
    expect(x.pagamento).toMatchObject({ artigo: 'art. 618', dias: 20, conta: 'resposta', suposta: true });
    expect([momento(caso(), HOJE), podeConsertar(caso(), x, HOJE)]).toEqual(['vistoria', false]);
  });

  it('ninguém veio (29/01): os 15 dias contam do pedido, e a loja já conserta', () => {
    const x = prazosDaDistribuidora(caso(), '2027-01-29');
    expect([x.vistoria.ate, x.resposta.ate, x.pagamento!.ate, x.semNotaFiscal, x.ultimoDia]).toEqual(doDesenho[1]);
    expect(x.resposta).toMatchObject({ conta: 'pedido', suposta: false });
    expect([momento(caso(), '2027-01-29'), podeConsertar(caso(), x, '2027-01-29')]).toEqual(['passou', true]);
  });

  it('disseram não (12/02): não há o que pagar, e o caso não acaba', () => {
    const c = caso({ vistoria: '2027-01-28', resposta: { dia: '2027-02-12', disse: 'nao' } });
    const x = prazosDaDistribuidora(c, '2027-02-12');
    expect([x.vistoria.ate, x.resposta.ate, x.pagamento]).toEqual([doDesenho[0][0], doDesenho[0][1], null]);
    expect(momento(c, '2027-02-12')).toBe('negou');
  });
});

describe('o dia útil e a virada (art. 656)', () => {
  it('pedido na sexta: vistoria na segunda; na véspera de feriado: depois dele; em 31/12: no primeiro dia útil do ano', () => {
    const vistoria = (pedido: string) => prazosDaDistribuidora(caso({ caiu: pedido, pedido }), pedido).vistoria.ate;
    expect(vistoria('2027-01-29')).toBe('2027-02-01');
    expect(vistoria('2027-04-20')).toBe('2027-04-22');
    expect(vistoria('2026-12-31')).toBe('2027-01-04');
    // Segunda e terça de Carnaval não têm gente: a sexta de antes vence na quarta.
    expect(vistoria('2027-02-05')).toBe('2027-02-10');
  });

  it('pedido no sábado começa na segunda: a vistoria do que guarda comida é na terça', () => {
    expect(prazosDaDistribuidora(caso({ caiu: '2027-01-30', pedido: '2027-01-30' }), '2027-01-30').vistoria.ate).toBe('2027-02-02');
  });

  it('o aparelho que não guarda comida: 10 dias corridos, e o fim no sábado passa para a segunda', () => {
    const ar = (pedido: string) => prazosDaDistribuidora(caso({ caiu: pedido, pedido, guardaComida: false }), pedido).vistoria;
    expect(ar('2026-12-28')).toMatchObject({ ate: '2027-01-07', dias: 10, uteis: false });
    expect(ar('2027-01-06').ate).toBe('2027-01-18');
  });

  it('a resposta e o pagamento que cairiam no fim de semana passam para o próximo dia útil', () => {
    // Vistoria em 29/01 (sexta) mais 15 = 13/02, sábado; dali, 15/02 mais 20 = 07/03, domingo.
    expect(datas(caso({ pedido: '2027-01-28', vistoria: '2027-01-29' }), '2027-01-29')).toEqual(['2027-01-29', '2027-02-15', '2027-03-08']);
  });

  it('o feriado da cidade não muda a data: vai ao lado, e ninguém diz que venceu antes dele', () => {
    const c = caso({ caiu: '2027-01-21', pedido: '2027-01-22' });
    const x = prazosDaDistribuidora(c, '2027-01-26', ['2027-01-25']);
    expect([x.vistoria.ate, x.vistoria.podeSer, limiteDe(x.vistoria)]).toEqual(['2027-01-25', '2027-01-26', '2027-01-26']);
    expect([venceu(x.vistoria, '2027-01-26'), venceu(x.vistoria, '2027-01-27')]).toEqual([false, true]);
    expect([momento(c, '2027-01-26', ['2027-01-25']), momento(c, '2027-01-26'), momento(c, '2027-01-27', ['2027-01-25'])]).toEqual(['vistoria', 'passou', 'passou']);
    // O feriado da cidade que não cai no caminho não muda nada.
    expect(prazosDaDistribuidora(c, '2027-01-26', ['2027-06-01']).vistoria.podeSer).toBeNull();
  });
});

describe('a resposta e o pagamento', () => {
  it('vieram no primeiro dia útil: os 15 dias contam da vistoria; vieram atrasados: contam do dia em que vieram', () => {
    expect(datas(caso({ vistoria: '2027-01-28' }), '2027-02-01')[1]).toBe('2027-02-12');
    const tarde = prazosDaDistribuidora(caso({ vistoria: '2027-02-03' }), '2027-02-04');
    expect(tarde.resposta).toMatchObject({ ate: '2027-02-18', conta: 'vistoria', suposta: false });
  });

  it('pedido com mais de 90 dias da queda: 30 dias para responder; com 90 cravados, 15', () => {
    const tarde = prazosDaDistribuidora(caso({ caiu: '2026-10-28' }), HOJE);
    expect([tarde.tardio, tarde.resposta.dias, tarde.resposta.ate]).toEqual([true, 30, '2027-03-01']);
    const noventa = prazosDaDistribuidora(caso({ caiu: '2026-10-29' }), HOJE);
    expect([noventa.tardio, noventa.resposta.dias, noventa.semNotaFiscal]).toEqual([false, 15, '2027-01-27']);
  });

  it('disseram sim: os 20 dias contam da resposta; a resposta atrasada não empurra o pagamento', () => {
    const c = (dia: string) => caso({ vistoria: '2027-01-28', resposta: { dia, disse: 'sim' as const } });
    expect(datas(c('2027-02-03'), '2027-02-04')[2]).toBe('2027-02-23');
    expect(datas(c('2027-02-22'), '2027-02-23')[2]).toBe('2027-03-04');
    expect([momento(c('2027-02-03'), '2027-02-23'), momento(c('2027-02-03'), '2027-02-24')]).toEqual(['pagar', 'sem_pagamento']);
  });

  it('faltou papel da loja: a conta deles para, e volta com os dias em que esteve parada', () => {
    const c = (ate: string | null, de = '2027-02-01') => caso({ vistoria: '2027-01-28', pausas: [{ de, ate }] });
    const parado = prazosDaDistribuidora(c(null), '2027-03-20');
    expect(parado.resposta).toMatchObject({ ate: null, podeSer: null, paradoDesde: '2027-02-01' });
    expect(parado.pagamento).toMatchObject({ ate: null, paradoDesde: '2027-02-01' });
    // Parado, ninguém diz que a resposta não veio.
    expect(momento(c(null), '2027-03-20')).toBe('resposta');
    // Quatro dias parada: 12/02 vira 16/02.
    expect(datas(c('2027-02-05'), '2027-02-10')[1]).toBe('2027-02-16');
    // Pedido depois que o prazo já tinha passado: não para mais nada.
    expect(datas(c(null, '2027-02-15'), '2027-02-20')[1]).toBe('2027-02-12');
    expect(momento(c(null, '2027-02-15'), '2027-02-20')).toBe('sem_resposta');
  });

  it('a vistoria não para por falta de papel', () => {
    expect(prazosDaDistribuidora(caso({ pausas: [{ de: '2027-01-27', ate: null }] }), HOJE).vistoria.ate).toBe('2027-01-28');
  });

  it('o prazo da resposta venceu sem resposta, com e sem vistoria; o fim fecha o caso', () => {
    expect([momento(caso({ vistoria: '2027-01-28' }), '2027-02-12'), momento(caso({ vistoria: '2027-01-28' }), '2027-02-15')]).toEqual(['resposta', 'sem_resposta']);
    expect([momento(caso(), '2027-02-11'), momento(caso(), '2027-02-12')]).toEqual(['passou', 'sem_resposta']);
    expect([momento(caso({ pago: '2027-03-01' }), '2027-03-02'), momento({ ...caso(), fim: '2027-02-20' }, '2027-02-20')]).toEqual(['fim', 'fim']);
  });
});

it('os prazos da loja são os da conta seca: 90 dias e 5 anos da queda, mesmo caindo no fim de semana', () => {
  const x = prazosDaDistribuidora(caso({ caiu: '2027-02-28', pedido: '2027-03-01' }), '2027-03-01');
  // 29/05/2027 é um sábado.
  expect([x.semNotaFiscal, x.ultimoDia]).toEqual(['2027-05-29', '2032-02-28']);
});

it('a norma vai com o dia em que foi lida', () => {
  expect(NORMA_DA_LUZ).toMatchObject({ nome: 'Resolução 1.000/2021 da ANEEL', lidaEm: '2026-12-28' });
});
