// "A BEBIDA EM JANEIRO" (FR-9): quem perde o desconto, o período, a conta em inteiros e a planilha, com a venda da loja do protótipo.
import { lerXlsx } from '../cliente/ler-xlsx';
import { contaDaBebida, impostoAMais, periodoDaVenda, situacaoDaBebida, type VendaDoGrupo } from './fiscal-conferencia.bebida';
import { planilhaDaBebida } from './fiscal-conferencia.planilha';
import { caso, CASOS, HOJE } from './fiscal-conferencia.teste-spec';

const PRODUTOS = CASOS.map((c) => ({ id: c.id, nome: c.nome, categoria: c.categoria, ncm: c.ncm || null }));
const CENTRO = { id: 'centro', nome: 'Loja Centro' };
const NORTE = { id: 'norte', nome: 'Loja Norte' };
const grupo = (efetiva: string | null, vendas: Record<string, number>, ...lojas: VendaDoGrupo['lojas']): VendaDoGrupo => ({
  lojas: lojas.length ? lojas : [CENTRO], efetiva,
  itens: Object.entries(vendas).map(([chave, centavos]) => ({ produtoId: caso(chave).id, faturamento: centavos / 100 })),
});
const TUDO = Object.fromEntries(CASOS.map((c) => [c.chave, c.vendeu]));
const nomesDe = (c: ReturnType<typeof contaDaBebida>, situacao: string) => c.itens.filter((i) => i.situacao === situacao).map((i) => i.nome);

describe('a conta', () => {
  it('a venda da loja do protótipo: R$ 17.180,00 e R$ 243,32 a mais', () => {
    const conta = contaDaBebida(PRODUTOS, [grupo('9.1375', TUDO)], HOJE);
    expect(conta.perdem).toEqual({ produtos: 6, vendaCentavos: 1718000, impostoCentavos: 24332 });
    expect(nomesDe(conta, 'perde')).toEqual([
      'Refrigerante lata 350 ml', 'Cerveja long neck 330 ml', 'Cerveja puro malte 600 ml', 'Refrigerante 2 litros', 'Chope 300 ml', 'Energético 250 ml',
    ]);
    expect(nomesDe(conta, 'perguntar')).toEqual(['Água mineral 500 ml']);
    expect(nomesDe(conta, 'nao_tinha')).toEqual(['Caipirinha de limão', 'Vinho tinto, taça']);
    expect(conta.itens.filter((i) => i.situacao !== 'perde').every((i) => i.impostoCentavos === null)).toBe(true);
    expect(conta).toMatchObject({
      desde: '2027-01-01', jaVale: false, semAliquota: [], conta: '15,5% do DAS dessa venda. É uma conta aproximada; o contador confirma.',
      texto: 'Refrigerante, energético e cerveja perdem, em 01/01, o desconto do PIS e da Cofins no Simples.',
      pergunta: expect.stringMatching(/^Em janeiro, a bebida perde a separação do PIS e da Cofins\. Segue a venda de dezembro por produto\./),
    });
  });

  it('cada loja com a sua alíquota; o mesmo produto soma nas duas', () => {
    const conta = contaDaBebida(PRODUTOS, [grupo('9.1375', { lata: 100000 }), grupo('4.0000', { lata: 50000, vinho: 9000 }, NORTE)], HOJE);
    expect(conta.perdem).toEqual({ produtos: 1, vendaCentavos: 150000, impostoCentavos: impostoAMais(100000, '9.1375') + impostoAMais(50000, '4.0000') });
    expect(conta.itens.map((i) => [i.nome, i.vendaCentavos])).toEqual([['Refrigerante lata 350 ml', 150000], ['Vinho tinto, taça', 9000]]);
  });

  it('uma loja que vendeu e ainda não tem a alíquota do mês: a venda aparece, a conta do imposto não', () => {
    const conta = contaDaBebida(PRODUTOS, [grupo('9.1375', { lata: 100000 }), grupo(null, { lata: 50000 }, NORTE)], HOJE);
    expect(conta.perdem).toEqual({ produtos: 1, vendaCentavos: 150000, impostoCentavos: null });
    expect(conta.itens[0].impostoCentavos).toBeNull();
    expect(conta.semAliquota).toEqual(['Loja Norte']);
    expect(conta.conta).toBe('Falta a alíquota do Simples deste mês em Loja Norte: sem ela, não há a conta do imposto.');
    // Sem bebida que perde na loja sem a alíquota, ela não atrapalha.
    expect(contaDaBebida(PRODUTOS, [grupo('9.1375', { lata: 100000 }), grupo(null, { vinho: 900 }, NORTE)], HOJE).perdem.impostoCentavos).toBe(1416);
  });

  it('sem venda de bebida, tudo zero; o que não é do cadastro não conta', () => {
    const solto: VendaDoGrupo = { lojas: [CENTRO], efetiva: '9.1375', itens: [{ produtoId: null, faturamento: 90 }, { produtoId: 'apagado', faturamento: 90 }] };
    expect(contaDaBebida(PRODUTOS, [solto], HOJE)).toMatchObject({ perdem: { produtos: 0, vendaCentavos: 0, impostoCentavos: 0 }, itens: [] });
  });

  it('depois de 01/01/2027, a frase fala do que já aconteceu', () => {
    const conta = contaDaBebida(PRODUTOS, [grupo('9.1375', TUDO)], '2027-01-05');
    expect(conta.jaVale).toBe(true);
    expect(conta.texto).toBe('Refrigerante, energético e cerveja perderam, em 01/01/2027, o desconto do PIS e da Cofins no Simples.');
  });
});

describe('as partes', () => {
  it.each([
    ['2202.10.00', 'perde'], ['22029900', 'perde'], ['2203.00.00', 'perde'], ['2201.10.00', 'perguntar'], ['2204.21.00', 'nao_tinha'], ['2208.90.00', 'nao_tinha'],
    ['2209.00.00', null], ['2009.12.00', null], ['', null], [null, null],
  ])('%s: %s', (ncm, situacao) => expect(situacaoDaBebida(ncm)).toBe(situacao));

  it('o mês até ontem; no dia 1º, o mês anterior inteiro', () => {
    expect(periodoDaVenda(HOJE)).toEqual({ inicio: '2026-12-01', fim: '2026-12-21', texto: 'de 01 a 21/12' });
    expect(periodoDaVenda('2026-12-02')).toEqual({ inicio: '2026-12-01', fim: '2026-12-01', texto: 'em 01/12' });
    expect(periodoDaVenda('2027-01-01')).toEqual({ inicio: '2026-12-01', fim: '2026-12-31', texto: 'de 01 a 31/12' });
  });

  it('o imposto em inteiros, com o meio centavo para o par', () => {
    expect(impostoAMais(1718000, '9.1375')).toBe(24332);
    expect(impostoAMais(0, '9.1375')).toBe(0);
    // 10.000 × 10% × 15,50% = 155 exatos; 100 × 10% × 15,50% = 1,55 → 2; 1.000 × 1% × 15,50% = 1,55 → 2.
    expect([impostoAMais(10000, '10.0000'), impostoAMais(100, '10.0000'), impostoAMais(1000, '1.0000')]).toEqual([155, 2, 2]);
    // 100 × 100% × 15,50% = 15,50 → 16 (o par), e 300 → 46,50 → 46 (o par).
    expect([impostoAMais(100, '100.0000'), impostoAMais(300, '100.0000')]).toEqual([16, 46]);
  });

  it('a planilha leva a venda de cada bebida e o que acontece com ela, sem a conta do imposto', () => {
    const { arquivo, bytes } = planilhaDaBebida(contaDaBebida(PRODUTOS, [grupo('9.1375', { lata: 567050, agua: 136000, xburger: 100 })], HOJE));
    expect(arquivo).toBe('bebidas-2026-12-01-a-2026-12-21.xlsx');
    expect(lerXlsx(bytes)).toEqual([
      ['Bebida', 'Categoria', 'NCM', 'Vendeu de 01 a 21/12 (R$)', 'PIS e Cofins em janeiro'],
      ['Refrigerante lata 350 ml', 'Bebidas', '2202.10.00', '5670.5', 'Perde o desconto'],
      ['Água mineral 500 ml', 'Bebidas', '2201.10.00', '1360', 'Perguntar ao contador'],
    ]);
  });
});
