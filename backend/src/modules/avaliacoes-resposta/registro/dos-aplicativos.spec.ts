import { assuntoDoCaso, feitoDoCaso, linhasDosAplicativos, type CasoDoAplicativo } from './dos-aplicativos';

// O que chega pelo iFood e pela 99, sem banco: o que é reclamação, como acabou e a linha única de cada pedido.
const FUSO = 'America/Sao_Paulo';
const em = (dia: string, hora = '20:00'): number => Date.parse(`${dia}T${hora}:00-03:00`);
const LOJA = { id: 'l1', nome: 'Loja Centro', fuso: FUSO } as any;
const caso = (o: Partial<CasoDoAplicativo> = {}): CasoDoAplicativo => ({
  id: 'c1', pedidoId: 'p1', lugar: 'ifood', lojaId: 'l1', tipo: 'disputa', aberto: false, emMs: em('2027-01-12'), fechadoEm: em('2027-01-12', '20:30'), decisao: 'aceito', proposta: null, disputa: 'DELAY',
  motivo: null, produtos: [], cancelado: false, ...o,
});

describe('o que é reclamação', () => {
  it.each([
    ['a demora', {}, 'Quis cancelar pela demora'],
    ['a demora, com o pedido cancelado', { cancelado: true }, 'Quis cancelar pela demora'],
    ['depois de entregue', { disputa: 'AFTER_DELIVERY' }, 'Pediu o dinheiro de volta'],
    ['uma parte', { disputa: 'AFTER_DELIVERY_PARTIALLY' }, 'Pediu de volta uma parte do dinheiro'],
    ['desistiu antes de ficar pronto', { disputa: 'PREPARATION_TIME' }, null],
    ['só chegou o fim da conversa', { disputa: null }, 'Quis cancelar ou receber o dinheiro de volta'],
    ['só chegou o fim, e o pedido foi cancelado', { disputa: null, cancelado: true }, null],
    ['um motivo que o iFood criou depois', { disputa: 'OUTRO_QUALQUER' }, 'Quis cancelar ou receber o dinheiro de volta'],
    ['o reembolso da 99', { tipo: 'reembolso_99', disputa: null }, 'Pediu o dinheiro de volta'],
    ['o que a equipe marcou vale mais', { motivo: 'faltou', produtos: ['A batata'] }, 'Faltou a batata'],
    ['a equipe disse que não foi', { motivo: 'nao' }, null],
    ['o chat marcado', { tipo: 'chat', disputa: null, motivo: 'embalagem' }, 'A embalagem chegou aberta ou derramou'],
    ['o chat sem marca', { tipo: 'chat', disputa: null }, null],
    ['o chat em que o robô viu um erro', { tipo: 'erro', disputa: null }, 'Reclamação do pedido'],
    ['o gosto', { tipo: 'erro', disputa: null, motivo: 'qualidade' }, null],
  ])('%s', (_n, o, assunto) => expect(assuntoDoCaso(caso(o as Partial<CasoDoAplicativo>))).toBe(assunto));
});

it.each([
  ['aceito', null, 'A loja aceitou'], ['recusado', null, 'A loja não aceitou'], ['recusado_automatico', null, 'A loja não aceitou'], ['expirou', null, 'O prazo acabou sem resposta'],
  ['proposta_aceita', 'ADDITIONAL_TIME', 'O cliente aceitou esperar mais'], ['proposta_aceita', 'REFUND', 'O cliente aceitou a proposta da loja'], ['reembolsado_pela_99', null, 'A 99 devolveu o dinheiro'],
  ['encerrado_na_99', null, 'A 99 encerrou o assunto'], [null, null, 'Resolvida em Atendimento'],
])('como acabou: %s %s', (decisao, proposta, feito) => {
  // 23:50 na loja já é o dia seguinte no servidor: vale o dia dela.
  expect(feitoDoCaso(caso({ decisao, proposta, fechadoEm: em('2027-01-12', '23:50') }), FUSO)).toEqual({ feito, resolvida: '2027-01-12' });
  expect(feitoDoCaso(caso({ decisao, proposta, aberto: true, fechadoEm: null }), FUSO)).toEqual({ feito: 'A equipe está cuidando em Atendimento', resolvida: null });
});

describe('uma linha por pedido', () => {
  const linhas = (casos: CasoDoAplicativo[], jaContados: string[] = []) => linhasDosAplicativos(casos, [LOJA], new Set(jaContados));
  it('dois casos do mesmo pedido: chegou no primeiro, diz o que a equipe marcou e fica aberta enquanto um estiver', () => {
    const chat = caso({ id: 'c2', tipo: 'chat', disputa: null, motivo: 'frio', emMs: em('2027-01-12', '21:00'), aberto: true, fechadoEm: null, decisao: null });
    expect(linhas([caso(), chat])).toEqual([{
      tipo: 'atendimento', id: 'c2', lugar: 'ifood', lojaId: 'l1', loja: 'Loja Centro', emMs: em('2027-01-12'), dia: '2027-01-12', hora: '20:00', assunto: 'O pedido chegou frio',
      feito: 'A equipe está cuidando em Atendimento', resolvida: null,
    }]);
    const [fechada] = linhas([{ ...chat, aberto: false, fechadoEm: em('2027-01-13', '10:00') }, caso()]);
    expect([fechada.id, fechada.feito, fechada.resolvida]).toEqual(['c2', 'Resolvida em Atendimento', '2027-01-13']);
  });
  it('o que a equipe disse que não foi sai sozinho, sem levar o outro caso do pedido', () =>
    expect(linhas([caso(), caso({ id: 'c2', tipo: 'chat', disputa: null, motivo: 'nao' })]).map((x) => [x.id, x.assunto])).toEqual([['c1', 'Quis cancelar pela demora']]));
  it('o pedido que já entrou pela avaliação não conta duas vezes; o caso sem pedido conta', () =>
    expect(linhas([caso(), caso({ id: 'c3', pedidoId: null }), caso({ id: 'c4', pedidoId: null, lugar: '99food', tipo: 'reembolso_99', disputa: null })], ['p1']).map((x) => [x.id, x.lugar])).toEqual([['c3', 'ifood'], ['c4', '99food']]));
  it('o caso sem loja fica sem loja', () => expect(linhas([caso({ lojaId: null })])[0]).toMatchObject({ lojaId: null, loja: null }));
});
