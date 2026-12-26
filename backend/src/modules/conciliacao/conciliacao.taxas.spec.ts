import { faixaDaTaxa, proximoCombinado, semOsValores, taxasDoMes, versaoDoCombinado, type LinhaDeTaxa } from './conciliacao.taxas';
import type { Informado } from './conciliacao.montagem';
import { calculado, CENTRO, combinada, credito, informado, linha99, NORTE, semana99 } from './conciliacao.teste-spec';

// As "Taxas do mês", sem o banco: o combinado de cada forma contra o que foi cobrado de verdade.

const HOJE = '2026-12-23';
const doMes = (c: ReturnType<typeof calculado>) => taxasDoMes(c, '2026-12', HOJE);
const de = (ts: LinhaDeTaxa[], forma: string, loja = CENTRO) => ts.find((t) => t.forma === forma && t.unidadeId === loja)!;
const venda = (grupo: string, centavos: number, dia = '2026-12-10', unidadeId = CENTRO) => ({ unidadeId, dia, grupo, centavos });
const noCanal = (plataforma: string, centavos: number, onlineCentavos = 0) => ({ unidadeId: CENTRO, dia: '2026-12-10', plataforma, centavos, pedidos: 3, onlineCentavos, onlinePedidos: onlineCentavos ? 3 : 0 });
const lote = (modalidade: string, dia: string, previsto: string, bruto: number, taxaCentesimos: number, x: Partial<Informado> = {}) =>
  informado({ modalidade, de: dia, ate: dia, previsto, brutoCentavos: bruto, taxaCentesimos, valorCentavos: bruto - Math.round((bruto * taxaCentesimos) / 10_000), ...x });
const MARGEM = { loja: { comissao: 1_090, pagamento: 320 }, app: { comissao: 890, pagamento: 320 } };

describe('as taxas do mês', () => {
  it('a maquininha com o relatório: acima, igual e, sem o combinado, só o cobrado', () => {
    const ts = doMes(calculado({
      taxas: [combinada('credito', 249, 30, { temContrato: true, quemCobra: 'Maquininha A' }), combinada('debito', 110, 1)],
      informados: [
        lote('credito', '2026-11-02', '2026-12-02', 100_000, 279), lote('credito', '2026-11-03', '2026-12-03', 200_000, 279), lote('debito', '2026-12-01', '2026-12-02', 50_000, 110),
        lote('credito', '2026-11-02', '2026-12-02', 40_000, 310, { unidadeId: NORTE }),
      ],
      lancamentos: [
        credito('2026-12-02', 97_210), credito('2026-12-03', 194_420), credito('2026-12-02', 49_450), credito('2026-12-02', 38_760, { unidadeId: NORTE }),
      ],
    }));
    // O que pede atenção vem primeiro.
    expect(ts.map((t) => [t.loja, t.forma, t.situacao])).toEqual([['Loja Centro', 'credito', 'acima'], ['Loja Norte', 'credito', 'semcomb'], ['Loja Centro', 'debito', 'igual']]);
    const cr = de(ts, 'credito');
    expect(cr).toMatchObject({
      nome: 'Cartão de crédito', quemCobra: 'Maquininha A', ondeMuda: 'aqui', falta: null, baseCentavos: 300_000, aMaisCentavos: 900, recebivel: `maq:${CENTRO}:2026-12:credito`,
      combinado: { taxa: '2,49%', centesimos: 249, prazo: 'em 30 dias', prazoDias: 30, desde: '2026-08-01', contratoId: expect.any(String) },
      cobrado: { taxa: '2,79%', centesimos: 279, deOnde: 'o relatório da maquininha' },
    });
    expect(faixaDaTaxa(cr)).toEqual({ tom: 'warn', titulo: 'Acima do combinado', texto: '2,79% no lugar de 2,49%: R$ 9,00 a mais em R$ 3.000,00.' });
    // CN-4: sem o combinado, mostra o cobrado e não diz se está acima.
    const norte = de(ts, 'credito', NORTE);
    expect([norte.combinado, norte.cobrado?.taxa, norte.aMaisCentavos, norte.recebivel]).toEqual([null, '3,1%', 0, null]);
    expect(faixaDaTaxa(norte)).toEqual({ tom: 'info', titulo: 'Sem o combinado', texto: 'Ninguém informou o contrato desta forma.' });
    expect(de(ts, 'debito').combinado?.contratoId).toBeNull();
  });

  it('sem o relatório, falta o dado: a taxa nunca sai de uma conta pela tabela (CN-3)', () => {
    const ts = doMes(calculado({
      taxas: [combinada('credito', 249, 30), combinada('pix_cardapio', 99, 0)],
      vendasPorForma: [venda('credito', 90_000), venda('cartao', 12_000), venda('dinheiro', 5_000), venda('credito', 33_000, '2026-11-30')],
      vendasPorCanal: [noCanal('anotaai', 60_000, 40_000)],
      pixDoCardapio: [{ unidadeId: CENTRO, dia: '2026-12-05', centavos: 8_000, n: 1 }],
      lancamentos: [credito('2026-12-11', 87_000, { fonte: 'maquininha' })],
    }));
    expect(ts.map((t) => [t.forma, t.situacao, t.cobrado, t.aMaisCentavos])).toEqual(expect.arrayContaining([['credito', 'falta', null, 0], ['cartao', 'falta', null, 0], ['pix_cardapio', 'falta', null, 0], ['anota', 'falta', null, 0]]));
    expect(ts).toHaveLength(4); // o dinheiro não tem taxa
    expect(de(ts, 'credito')).toMatchObject({ baseCentavos: 90_000, falta: 'o relatório da maquininha da Loja Centro' });
    expect(faixaDaTaxa(de(ts, 'pix_cardapio'))).toEqual({ tom: 'info', titulo: 'Falta o dado', texto: 'Falta o relatório do provedor do Pix.' });
    // O cartão que a venda não separou não tem combinado a informar; o do Anota AI pede a planilha e o contrato.
    expect([de(ts, 'cartao').ondeMuda, de(ts, 'cartao').combinado]).toEqual([null, null]);
    expect(de(ts, 'anota')).toMatchObject({ baseCentavos: 40_000, falta: 'a planilha do portal do iFood Pago, e o combinado do contrato' });
  });

  it('o vale que atrasou: a taxa confere, o prazo passou; na hora combinada, os dois conferem', () => {
    const base = { vendasPorForma: [venda('vr', 215_000, '2026-11-10')], taxas: [combinada('vr', 360, 15)] };
    const [atrasado] = doMes(calculado({ ...base, lancamentos: [credito('2026-12-04', 207_260)] }));
    expect(atrasado).toMatchObject({ forma: 'vr', situacao: 'prazo', cobrado: { taxa: '3,6%', prazo: 'em 19 dias', deOnde: 'o extrato: o crédito que bateu com a venda menos a taxa combinada' }, aMaisCentavos: 0 });
    expect(atrasado.recebivel).toBe(`vale:${CENTRO}:vr:2026-11-15`);
    expect(faixaDaTaxa(atrasado)).toEqual({ tom: 'warn', titulo: 'Prazo acima do combinado', texto: 'Caiu em 19 dias; o combinado é em 15 dias.' });
    // 16 a 30/11 mais 5 dias cai no sábado: o crédito da segunda é o do prazo.
    const [emDia] = doMes(calculado({ vendasPorForma: [venda('vr', 215_000, '2026-11-20')], taxas: [combinada('vr', 360, 5)], lancamentos: [credito('2026-12-07', 207_260)] }));
    expect([emDia.situacao, emDia.recebivel, faixaDaTaxa(emDia).texto]).toEqual(['igual', null, 'A taxa e o prazo conferem.']);
  });

  it('"na hora" é um prazo como os outros', () => {
    const [t] = doMes(calculado({
      taxas: [combinada('pix_maquininha', 99, 0)],
      informados: [lote('pix', '2026-12-02', '2026-12-02', 100_000, 99)],
      lancamentos: [credito('2026-12-02', 99_010)],
    }));
    expect(t).toMatchObject({ forma: 'pix_maquininha', situacao: 'igual', combinado: { prazo: 'na hora', prazoDias: 0 } });
    expect(faixaDaTaxa({ ...t, cobrado: { ...t.cobrado!, prazo: 'na hora', prazoDias: 0 } }).texto).toBe('A taxa e o prazo conferem.');
  });

  it('a 99 se compara com Taxas e margem, só na comissão; o iFood ainda não diz o que cobrou', () => {
    const semana = semana99(88_000, [linha99({ vendas: 100_000, comissao: -12_000 }, { taxaComissao: 1_200, comissaoBase: 100_000 })], { id: 'bbbbbbbb-0000-4000-8000-000000000001' });
    const x = { semanas99: [semana], comissao99: new Map([[CENTRO, { loja: 1_090, app: 890 }]]), lancamentos: [credito('2026-12-16', 88_000)], vendasPorCanal: [noCanal('99food', 100_000), noCanal('ifood', 50_000)] };
    const ts = doMes(calculado(x, { margem: new Map([[CENTRO, { ifood: MARGEM, '99food': MARGEM }]]) }));
    expect(de(ts, '99')).toMatchObject({ situacao: 'acima', ondeMuda: 'taxas_e_margem', quemCobra: '99 · entrega da loja', combinado: { taxa: '10,9% + 3,2%', prazo: 'toda semana' }, cobrado: { taxa: '12% de comissão' }, aMaisCentavos: 1_100 });
    expect(de(ts, 'ifood')).toMatchObject({ situacao: 'falta', cobrado: null, falta: 'o que o iFood informa de cada repasse', baseCentavos: 50_000 });
    const semTaxa = doMes(calculado({ ...x, comissao99: new Map() }));
    expect(semTaxa.map((t) => [t.forma, t.situacao]).sort()).toEqual([['99', 'semcomb'], ['ifood', 'semcomb']]);
    expect(faixaDaTaxa(de(semTaxa, '99')).texto).toBe('Ninguém salvou a taxa em Delivery › Gestão do catálogo › Taxas e margem.');
  });

  it('aceitar a diferença não apaga a taxa que foi cobrada a mais', () => {
    const chave = `maq:${CENTRO}:2026-12:credito`;
    const x = { taxas: [combinada('credito', 249, 30)], informados: [lote('credito', '2026-11-02', '2026-12-02', 100_000, 279)], lancamentos: [credito('2026-12-02', 97_210)] };
    const ajustes = new Map([[chave, [{ id: 'aj', tipo: 'taxa' as const, centavos: 300, motivo: 'Vou cobrar', dia: '2026-12-20', por: null }]]]);
    const c = calculado({ ...x, ajustes });
    expect(c.linhas.find((l) => l.recebivel.chave === chave)!.situacao).toBe('aceito');
    expect(doMes(c)[0]).toMatchObject({ situacao: 'acima', aMaisCentavos: 300 });
  });

  it('no mês em curso vale o combinado de hoje; o que começa depois é "próximo"; no mês passado, o do último dia dele', () => {
    const taxas = [combinada('credito', 249, 30, { id: 'a' }), combinada('credito', 219, 30, { id: 'b', valeDesde: '2026-12-10' }), combinada('credito', 199, 1, { id: 'c', valeDesde: '2027-01-10' })];
    const c = calculado({ taxas });
    expect(doMes(c)[0].combinado).toMatchObject({ centesimos: 219, desde: '2026-12-10' });
    expect(proximoCombinado(taxas, { unidadeId: CENTRO, forma: 'credito' }, HOJE)).toEqual({ taxa: '1,99%', prazo: 'em 1 dia', desde: '2027-01-10' });
    expect(taxasDoMes(calculado({ mes: '2026-11', taxas }), '2026-11', HOJE)[0].combinado).toMatchObject({ centesimos: 249 });
    expect(proximoCombinado(taxas, { unidadeId: NORTE, forma: 'credito' }, HOJE)).toBeNull();
  });

  it('a versão do combinado muda com ele, e só com ele', () => {
    const [a, b, doNorte] = [combinada('credito', 249, 30, { id: 'a' }), combinada('credito', 219, 30, { id: 'b' }), combinada('credito', 300, 30, { id: 'c', unidadeId: NORTE })];
    expect(versaoDoCombinado([b, a], CENTRO, 'credito')).toBe(versaoDoCombinado([a, b, doNorte], CENTRO, 'credito'));
    expect(versaoDoCombinado([a], CENTRO, 'credito')).not.toBe(versaoDoCombinado([a, b], CENTRO, 'credito'));
    expect(versaoDoCombinado([], CENTRO, 'credito')).toMatch(/^[0-9a-f]{16}$/);
  });

  it('sem "Ver valores em R$", vai a forma, quem cobra e a situação: nenhuma taxa, prazo nem real (CN-13)', () => {
    const [t] = doMes(calculado({ taxas: [combinada('credito', 249, 30)], informados: [lote('credito', '2026-11-02', '2026-12-02', 100_000, 279)], lancamentos: [credito('2026-12-02', 97_210)] }));
    const semValores = semOsValores(t);
    expect(Object.keys(semValores).sort()).toEqual(['chave', 'forma', 'loja', 'nome', 'ondeMuda', 'quemCobra', 'situacao', 'unidadeId']);
    expect(JSON.stringify({ ...semValores, chave: '', unidadeId: '' })).not.toMatch(/\d|%|R\$/);
  });
});
