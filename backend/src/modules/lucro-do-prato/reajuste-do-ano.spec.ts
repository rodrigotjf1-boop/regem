import type { LinhaDoCadastro } from './custos-dos-pratos';
import { CUSTOS_DO_DESENHO, DO_DESENHO, HOJE_DO_DESENHO, INFLACAO_DO_DESENHO, linhaDoDesenho, PRATOS_DO_DESENHO, vendasDoDesenho } from './desenho-do-lucro.teste-spec';
import { ENDERECO_DA_INFLACAO, escolherInflacao, lerInflacao, PAIS, type NoMes } from './inflacao-de-comer-fora';
import { montarQuadro } from './quadro-do-lucro';
import { reajusteDoAno } from './reajuste-do-ano';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O reajuste do ano contra o desenho, a resposta do IBGE e a escolha da cidade.

const quadro = (muda: (l: LinhaDoCadastro) => Partial<LinhaDoCadastro> = () => ({}), hoje = HOJE_DO_DESENHO) => ({
  ...montarQuadro({
    cadastro: PRATOS_DO_DESENHO.map(linhaDoDesenho).map((l) => ({ ...l, ...muda(l) })), lojas: [{ id: 'loja-a', custos: CUSTOS_DO_DESENHO, taxas: DO_DESENHO }],
    vendas: vendasDoDesenho('loja-a'), direitos: { ifood: true, '99food': true },
  }),
  hoje, trocas: new Map(PRATOS_DO_DESENHO.map((p) => [p.id, { mudou: p.subiu, subiu: p.subiu }])),
});

describe('o reajuste do ano', () => {
  it('é o do desenho: quem não sobe há um ano, do mais antigo ao mais novo, com o preço novo de cada lugar e quanto volta', () => {
    const lista = reajusteDoAno(quadro(), INFLACAO_DO_DESENHO);
    expect(lista.map((p) => [p.prato, p.preco.meses, p.efeitos.map((e) => e.para), p.volta])).toEqual([
      ['batata', 14, [2350, 2350, 2350, 2350], 51950], ['refri', 13, [800, 800, 850, 850], 35780], ['suco', 12, [1300, 1300, 1400, 1400], 30865],
    ]);
    // O cardápio digital em branco muda junto com o balcão, e continua em branco.
    expect(lista[2].gravar).toEqual([{ prato: 'suco', lugar: 'balcao', de: 1200, para: 1300 }, { prato: 'suco', lugar: 'ifood', de: 1300, para: 1400 }, { prato: 'suco', lugar: '99food', de: 1300, para: 1400 }]);
  });

  it('fica de fora o que mudou no último ano, o que não tem custo e o que a inflação não chega a mudar', () => {
    const q = quadro();
    q.trocas.set('batata', { mudou: '2026-12-20', subiu: '2025-11-03' }); // baixou no mês passado
    q.trocas.set('caldo', { mudou: '2025-01-10', subiu: '2025-01-10' }); // parado, e sem o custo
    expect(reajusteDoAno(q, INFLACAO_DO_DESENHO).map((p) => p.prato)).toEqual(['refri', 'suco']);
    // Com 1%, só os R$ 7,90 do refrigerante chegam ao próximo degrau.
    expect(reajusteDoAno(quadro(), 100).map((p) => [p.prato, p.gravar.map((g) => [g.lugar, g.para])])).toEqual([['refri', [['ifood', 800], ['99food', 800]]]]);
    expect([reajusteDoAno(quadro(), 0), reajusteDoAno(quadro(), -50)]).toEqual([[], []]);
  });

  it('o prato que não é vendido no balcão ganha o preço do cardápio digital, em vez de mexer no do balcão', () => {
    const lista = reajusteDoAno(quadro((l) => (l.id === 'suco' ? { noBalcao: false, noIfood: false, na99: false } : {}), HOJE_DO_DESENHO), INFLACAO_DO_DESENHO);
    // Vendeu no balcão nos 30 dias: ainda está na conta de lá.
    expect(lista.find((p) => p.prato === 'suco')!.gravar.map((g) => g.lugar)).toContain('balcao');
    const semVenda = { ...montarQuadro({ cadastro: [{ ...linhaDoDesenho(PRATOS_DO_DESENHO[7]), noBalcao: false, noIfood: false, na99: false }], lojas: [{ id: 'loja-a', custos: CUSTOS_DO_DESENHO, taxas: DO_DESENHO }], vendas: [], direitos: { ifood: true, '99food': true } }), hoje: HOJE_DO_DESENHO, trocas: quadro().trocas };
    expect(reajusteDoAno(semVenda, INFLACAO_DO_DESENHO).map((p) => p.gravar)).toEqual([[{ prato: 'suco', lugar: 'cardapio', de: null, para: 1300 }]]);
  });

  it('a lista para onde uma mudança só ainda cabe, sem cortar um prato no meio', () => {
    const q = quadro();
    const muitos = Array.from({ length: 400 }, (_, i) => ({ ...q.pratos.find((p) => p.id === 'batata')!, id: `batata-${String(i).padStart(3, '0')}` }));
    const lista = reajusteDoAno({ ...q, pratos: muitos, trocas: new Map(muitos.map((p) => [p.id, { mudou: '2025-11-03', subiu: '2025-11-03' }])) }, INFLACAO_DO_DESENHO);
    expect([lista.length, lista.flatMap((p) => p.gravar).length]).toEqual([333, 999]);
  });
});

/** A resposta do IBGE de 29/12/2026, com três dos 17 lugares. */
const serie = (id: string, nome: string, valor: string, mes = '202611') => ({ localidade: { id, nivel: { id: 'N7', nome: 'Região' }, nome }, serie: { [mes]: valor } });
const resposta = (...series: unknown[]) => [{ id: '2265', variavel: 'IPCA - Variação acumulada em 12 meses', unidade: '%', resultados: [{ classificacoes: [{ id: '315', categoria: { '7432': '12.Alimentação fora do domicílio' } }], series }] }];
const CERTA = resposta(serie('1', 'Brasil', '6.15'), serie('3301', 'Rio de Janeiro - RJ', '3.54'), serie('3501', 'São Paulo - SP', '6.79'));

describe('a resposta do IBGE', () => {
  it('cada lugar com o mês e o número em centésimos; o pedido não leva nada das lojas', () => {
    expect(lerInflacao(CERTA)).toEqual([{ lugar: '1', mes: '2026-11', centesimos: 615 }, { lugar: '3301', mes: '2026-11', centesimos: 354 }, { lugar: '3501', mes: '2026-11', centesimos: 679 }]);
    expect(decodeURIComponent(ENDERECO_DA_INFLACAO)).toBe('https://servicodados.ibge.gov.br/api/v3/agregados/7060/periodos/-1/variaveis/2265?localidades=N1[all]|N6[all]|N7[all]&classificacao=315[7432]');
  });

  it('o lugar sem número, desconhecido ou estragado fica de fora; sem o do país, a resposta não é aquela', () => {
    const outras = [serie('3501', 'São Paulo - SP', '...'), serie('9999', 'Lugar novo', '5.00'), serie('3301', 'Rio', '6,79'), serie('4101', 'Curitiba', '1234'), serie('4301', 'Porto Alegre', '6.20', '2026'), {}, null, 'x'];
    expect(lerInflacao(resposta(serie('1', 'Brasil', '-0.30'), ...outras))).toEqual([{ lugar: '1', mes: '2026-11', centesimos: -30 }]);
    // Repetido, vale o último: a gravação leva cada lugar uma vez.
    expect(lerInflacao(resposta(serie('1', 'Brasil', '6.00'), serie('1', 'Brasil', '6.15')))).toEqual([{ lugar: '1', mes: '2026-11', centesimos: 615 }]);
    for (const ruim of [null, {}, [], [{}], 'texto', resposta(), resposta(serie('3501', 'São Paulo - SP', '6.79'))]) expect(() => lerInflacao(ruim)).toThrow('não está no formato esperado');
  });
});

describe('com que número a loja se compara', () => {
  const guardados: NoMes[] = [{ lugar: PAIS, mes: '2026-11', centesimos: 615 }, { lugar: '3301', mes: '2026-11', centesimos: 354 }, { lugar: '3501', mes: '2026-11', centesimos: 679 }];
  const [SAO_PAULO, GUARULHOS, RIO, CAMPINAS] = [3550308, 3518800, 3304557, 3509502];
  const de = (escolha: string, cidades: (number | null)[], g = guardados) => {
    const i = escolherInflacao(escolha, cidades, g);
    return i && [i.nome, i.onde, i.centesimos, i.porque];
  };

  it('a da cidade da loja; a cidade da região metropolitana usa a da região', () => {
    expect([de('cidade', [SAO_PAULO]), de('cidade', [GUARULHOS, SAO_PAULO]), de('cidade', [RIO])]).toEqual([
      ['São Paulo', 'em São Paulo', 679, null], ['São Paulo', 'em São Paulo', 679, null], ['Rio de Janeiro', 'no Rio de Janeiro', 354, null],
    ]);
  });

  it('sem o índice da cidade, a do país, com o motivo', () => {
    const doPais = (porque: string | null) => ['Brasil', 'no país', 615, porque];
    expect([de('cidade', [CAMPINAS]), de('cidade', [null]), de('cidade', [SAO_PAULO, null]), de('cidade', [SAO_PAULO, RIO]), de('cidade', [SAO_PAULO, CAMPINAS])]).toEqual([
      doPais('sem_indice'), doPais('sem_cidade'), doPais('sem_cidade'), doPais('lojas_diferentes'), doPais('lojas_diferentes'),
    ]);
    // A região tem índice, e o número dela não veio nenhuma vez.
    expect([de('cidade', [SAO_PAULO], [guardados[0]]), de('4101', [SAO_PAULO])]).toEqual([doPais('sem_indice'), doPais('sem_indice')]);
  });

  it('a escolha da pessoa vale mais do que a cidade; sem nada lido, não há número', () => {
    expect([de('pais', [SAO_PAULO]), de('3301', [SAO_PAULO])]).toEqual([['Brasil', 'no país', 615, null], ['Rio de Janeiro', 'no Rio de Janeiro', 354, null]]);
    expect([de('cidade', [SAO_PAULO], []), de('pais', [], [])]).toEqual([null, null]);
  });
});
