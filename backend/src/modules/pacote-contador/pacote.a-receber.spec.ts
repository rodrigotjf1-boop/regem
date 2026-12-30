import type { TaxaCombinada } from '../conciliacao/conciliacao.regras';
import { formaEscrita } from './fontes/vendas';
import { aReceber, type RepasseInformado, type VendidoPorForma } from './pacote.a-receber';
import type { FatosAReceber } from './pacote.fatos';
import { CENTRO, NORTE } from './pacote.exemplo.teste-spec';

// 31/12/2026 é uma quinta, e a semana dela começa na segunda, 28/12.
const ULTIMO = '2026-12-31';
const taxa = (unidadeId: string, forma: TaxaCombinada['forma'], prazoDias: number, valeDesde = '2026-01-01'): TaxaCombinada =>
  ({ id: `${unidadeId}-${forma}-${valeDesde}`, unidadeId, forma, prazoDias, valeDesde, quemCobra: 'Maquininha', centesimos: 200, temContrato: false });
const TAXAS = [
  taxa('centro', 'credito', 1), taxa('centro', 'debito', 1), taxa('centro', 'vr', 15), taxa('centro', 'va', 15),
  taxa('norte', 'credito', 30), taxa('norte', 'debito', 1),
];
const venda = (forma: string, dia: string, centavos: number, loja = CENTRO, canal = 'balcao'): VendidoPorForma => ({ loja, dia, canal, forma, centavos });
const conta = (vendido: VendidoPorForma[], repasses: RepasseInformado[] = [], taxas = TAXAS): FatosAReceber => aReceber(vendido, { ultimoDia: ULTIMO, taxas, repasses });
const itens = (f: FatosAReceber): unknown[] => f.itens.map((i) => [i.lojaId, i.nome, i.centavos, i.porque]);
const fora = (f: FatosAReceber): unknown[] => f.fora.map((x) => [x.motivo, x.nome, x.loja.id, x.centavos]);

describe('vendido e não recebido até 31/12', () => {
  it('o cartão conta pelo prazo combinado de cada loja, e o que vence sem banco cai no dia seguinte em que ele abre', () => {
    const f = conta([
      venda('credito', '2026-12-30', 1000), venda('credito', '2026-12-31', 2000), venda('debito', '2026-12-31', 300),
      venda('credito', '2026-12-01', 5000, NORTE), venda('credito', '2026-12-02', 7000, NORTE), venda('credito', '2026-12-20', 11000, NORTE), venda('credito', '2026-12-28', 1, NORTE),
      venda('credito', '2026-12-29', 1, NORTE),
    ]);
    // Na Centro, o crédito de 30/12 caiu em 31/12; o de 31/12 só em 04/01. Na Norte, o de 01/12 caiu no último dia, e os outros não.
    expect(itens(f)).toEqual([
      ['centro', 'Cartão de crédito', 2000, 'As vendas de 31/12'], ['norte', 'Cartão de crédito', 18002, 'O dinheiro cai em 30 dias'],
      ['centro', 'Cartão de débito', 300, 'As vendas de 31/12'],
    ]);
    expect(f.fora).toEqual([]);
  });

  it('a venda de antes do mês que ainda não tinha caído também entra', () =>
    expect(itens(conta([venda('credito', '2026-11-30', 900, NORTE), venda('credito', '2026-12-01', 100, NORTE)], [], [taxa('norte', 'credito', 32)])))
      .toEqual([['norte', 'Cartão de crédito', 1000, 'As vendas de 30/11 e 01/12']]));

  it('o dinheiro e o Pix sem prazo combinado caem na hora; o Pix com prazo segue o combinado', () => {
    const L = [venda('dinheiro', '2026-12-31', 10), venda('pix', '2026-12-31', 20), venda('pix', '2026-12-31', 40, CENTRO, 'cardapio'), venda('online', '2026-12-31', 80, CENTRO, 'cardapio')];
    expect(conta(L)).toMatchObject({ itens: [], fora: [] });
    expect(itens(conta(L, [], [...TAXAS, taxa('centro', 'pix_cardapio', 1)]))).toEqual([
      ['centro', 'Pix', 40, 'As vendas de 31/12'], ['centro', 'Pago online', 80, 'As vendas de 31/12'],
    ]);
  });

  it('o Pix transferido, como estiver gravado, é uma forma à parte e já entrou: não fica a receber nem com prazo combinado para o Pix da loja', () => {
    const comPrazo = [...TAXAS, taxa('centro', 'pix_maquininha', 1)];
    for (const gravada of ['Pix transferido', 'pix_transferido', 'PIX  TRANSFERIDO']) {
      const escrita = formaEscrita(gravada, 'balcao');
      expect(escrita).toEqual({ forma: 'pix_transferido', nome: 'Pix transferido, direto na conta do dono' });
      expect(conta([venda(escrita.forma, '2026-12-31', 500)], [], comPrazo)).toMatchObject({ itens: [], fora: [] });
    }
    const daLoja = formaEscrita('Pix', 'balcao');
    expect(daLoja).toEqual({ forma: 'pix', nome: 'Pix' });
    expect(itens(conta([venda(daLoja.forma, '2026-12-31', 500)], [], comPrazo))).toEqual([['centro', 'Pix', 500, 'As vendas de 31/12']]);
  });

  it('o Pix transferido que o presidente conferiu e não achou fica a receber, com o valor e o dia; o de janeiro, não', () => {
    const f = aReceber([venda('pix_transferido', '2026-12-12', 9000)], {
      ultimoDia: ULTIMO, taxas: TAXAS, repasses: [],
      naoCairam: [{ loja: CENTRO, dia: '2026-12-12', centavos: 4500 }, { loja: CENTRO, dia: '2026-12-14', centavos: 500 }, { loja: NORTE, dia: '2026-11-02', centavos: 700 }, { loja: CENTRO, dia: '2027-01-01', centavos: 99 }],
    });
    expect(itens(f)).toEqual([
      ['centro', 'Pix transferido que não caiu', 5000, 'Conferido, e não estava na conta: as vendas de 12 e 14/12'],
      ['norte', 'Pix transferido que não caiu', 700, 'Conferido, e não estava na conta: a venda de 02/11'],
    ]);
    expect(f.fora).toEqual([]);
  });

  it('o vale paga a quinzena junta, com o prazo da operadora', () => {
    // A primeira quinzena fecha em 15/12 e cai em 30/12; a segunda, só em janeiro.
    const f = conta([venda('vr', '2026-12-15', 100), venda('vr', '2026-12-16', 200), venda('va', '2026-12-31', 400)]);
    expect(itens(f)).toEqual([['centro', 'Vale', 600, 'As operadoras pagam em janeiro']]);
  });

  describe('os aplicativos', () => {
    it('sem o informe do iFood vale a regra dele: a semana cai na quarta seguinte', () =>
      expect(itens(conta([venda('ifood', '2026-12-22', 100, CENTRO, 'ifood'), venda('ifood', '2026-12-28', 200, CENTRO, 'ifood')])))
        .toEqual([['centro', 'iFood', 200, 'O repasse da última semana']]));

    it('o que o iFood informou vence a regra: o repasse que ele disse que paga em janeiro ainda não tinha caído', () => {
      const semana = (cai: string | null, lojaId: string | null = 'centro'): RepasseInformado => ({ canal: 'ifood', lojaId, de: '2026-12-21', ate: '2026-12-27', cai });
      const L = [venda('ifood', '2026-12-22', 100, CENTRO, 'ifood'), venda('ifood', '2026-12-28', 200, CENTRO, 'ifood')];
      expect(itens(conta(L, [semana('2027-01-04')]))).toEqual([['centro', 'iFood', 300, 'As vendas desde 22/12']]);
      expect(itens(conta(L, [semana('2026-12-30')]))).toEqual([['centro', 'iFood', 200, 'O repasse da última semana']]);
      expect(itens(conta(L, [semana(null)]))).toEqual([['centro', 'iFood', 300, 'As vendas desde 22/12']]);
      // O da loja vence o que veio sem dizer de qual loja é; e o de outra loja não vale.
      expect(itens(conta(L, [semana('2027-01-04', null), semana('2026-12-30')]))).toEqual([['centro', 'iFood', 200, 'O repasse da última semana']]);
      expect(itens(conta(L, [semana('2027-01-04', 'norte')]))).toEqual([['centro', 'iFood', 200, 'O repasse da última semana']]);
    });

    it('a 99 não documenta o dia em que paga: a semana que tinha acabado há pouco fica fora da conta, com o valor', () => {
      const L = [venda('99food', '2026-12-15', 100, NORTE, '99food'), venda('99food', '2026-12-23', 200, NORTE, '99food'), venda('99food', '2026-12-30', 400, NORTE, '99food')];
      const f = conta(L);
      expect(itens(f)).toEqual([['norte', '99', 400, 'O repasse da última semana']]);
      expect(fora(f)).toEqual([['repasse', '99', 'norte', 200]]);
      const informada = conta(L, [{ canal: '99food', lojaId: 'norte', de: '2026-12-21', ate: '2026-12-27', cai: '2026-12-30' }]);
      expect([itens(informada), informada.fora]).toEqual([[['norte', '99', 400, 'O repasse da última semana']], []]);
    });
  });

  describe('o que não dá para saber nunca vale zero: fica fora da conta, com o valor e o que falta', () => {
    it('a forma sem prazo combinado, só com as vendas do mês', () => {
      const f = conta([venda('vr', '2026-11-30', 999, NORTE), venda('vr', '2026-12-10', 100, NORTE), venda('va', '2026-12-11', 50, NORTE)]);
      expect(f.itens).toEqual([]);
      expect(f.fora).toEqual([{ motivo: 'prazo', nome: 'Vale', falta: ['Vale'], loja: NORTE, centavos: 150 }]);
    });
    it('o "cartão" sem dizer qual conta quando o crédito e o débito dão a mesma resposta', () => {
      expect(itens(conta([venda('cartao', '2026-12-31', 100)]))).toEqual([['centro', 'Cartão, sem dizer se é crédito ou débito', 100, 'As vendas de 31/12']]);
      expect(fora(conta([venda('cartao', '2026-12-10', 100, NORTE)]))).toEqual([['forma', 'Cartão, sem dizer se é crédito ou débito', 'norte', 100]]);
      expect(conta([venda('cartao', '2026-12-10', 100, NORTE)], [], [taxa('norte', 'credito', 30)]).fora[0].falta).toEqual(['Cartão de débito']);
    });
    it('a combinar, sem forma e o pago online de canal que não é nosso', () =>
      expect(fora(conta([venda('outro', '2026-12-10', 1), venda('sem', '2026-12-10', 2), venda('online', '2026-12-10', 4, CENTRO, 'gogem')])).sort()).toEqual([
        ['forma', 'A combinar', 'centro', 1], ['forma', 'Pago online', 'centro', 4], ['forma', 'Sem a forma gravada', 'centro', 2],
      ]));
  });

  it('a primeira taxa cadastrada vale também para trás; depois, a de cada dia', () => {
    const taxas = [taxa('centro', 'credito', 30, '2026-12-20'), taxa('centro', 'credito', 1, '2026-12-28')];
    const f = conta([venda('credito', '2026-12-10', 100), venda('credito', '2026-12-21', 200), venda('credito', '2026-12-29', 400), venda('credito', '2026-12-31', 800)], [], taxas);
    expect(itens(f)).toEqual([['centro', 'Cartão de crédito', 1100, 'As vendas de 10, 21 e 31/12']]);
  });

  it('nada vendido depois do último dia entra, e o estorno que zerou a venda não vira linha', () =>
    expect(conta([venda('credito', '2027-01-01', 100), venda('credito', '2026-12-31', 100), venda('credito', '2026-12-31', -100)])).toMatchObject({ itens: [], fora: [] }));
});
