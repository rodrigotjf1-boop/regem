import { custoForaDaFaixa } from './custo-fora-da-faixa';
import {
  FRASES_DA_NOTA,
  cadastroDaEmbalagem,
  conferirEmbalagens,
  contaPelaDescricao,
  conteudosDaEmbalagem,
  ehFracaoDeEmbalagem,
  medidaDaDescricao,
  propostaDaEmbalagem,
  razaoDoPedido,
  repeteOConteudo,
  type ItemNoMister,
  type NotaNoMister,
  type PedidoDaNota,
} from './nota-por-foto';

// ERR-628 (a nota da Rucas, 27/11/2026): o fornecedor imprime "UN" para a embalagem fechada, e a conversão do cadastro (o que vem
// DENTRO da caixa) fazia cada UN valer uma fração dela — 25 caixas de Guaravita entravam como 1,04; 40 pacotes de blend, 6,67.
// As linhas abaixo são as da nota real (a descrição, a quantidade e a unidade do estoque).

const linha = (o: Partial<ItemNoMister>): ItemNoMister => ({
  descricao: 'X',
  codigo: null,
  quantidade: 1,
  unidade: 'UN',
  valorUnitarioCentavos: null,
  valorTotalCentavos: null,
  insumoId: 'i-1',
  insumoNome: 'Insumo',
  unidadeDoEstoque: 'caixa',
  fator: 1,
  estado: 'ligado',
  sugestoes: [],
  ...o,
});

const pedido = (itens: Array<{ itemId: string; quantidade: number }>): PedidoDaNota => ({
  listaId: 'l-1',
  nome: 'Lista do Mister · 25/11',
  fornecedor: 'Rucas',
  criado: '25/11',
  itens: itens.length,
  batem: itens.length,
  resposta: 'receber',
  itensDoPedido: itens.map((x, k) => ({ compraItemId: `c-${k}`, itemId: x.itemId, nome: x.itemId, quantidade: x.quantidade })),
});

describe('a fração de embalagem vira dúvida com a conta proposta (ERR-628)', () => {
  it('Guaravita "CX 24", estoque em caixa, 1 UN = 1/24 caixa: volta a perguntar, propondo 1 caixa por UN', () => {
    const it = linha({ descricao: 'GUARAVITA CX 24 290ml', quantidade: 25, fator: 1 / 24, pelaIa: true });
    conferirEmbalagens({ itens: [it] });
    expect(it).toMatchObject({ estado: 'fator', fator: null, fatorProposto: 1 });
  });

  it('blend "900G 1pc", estoque em pacote, 1 UN = 1/6 pacote: propõe 1 pacote por UN', () => {
    const it = linha({ descricao: 'BLEND DISCADO 150G - 900G 1pc', quantidade: 40, unidadeDoEstoque: 'pacote', fator: 1 / 6 });
    conferirEmbalagens({ itens: [it] });
    expect(it).toMatchObject({ estado: 'fator', fatorProposto: 1 });
  });

  it('queijo "2270gx8", estoque em peça: sem o pedido não há prova (a pessoa diz); com o pedido de 24 peças, 8 por UN', () => {
    const sem = linha({ descricao: 'QUEIJO SCHREIBER EMB CHEDDAR 2270gx8', quantidade: 3, unidadeDoEstoque: 'peça', fator: 1 / 184 });
    conferirEmbalagens({ itens: [sem] });
    expect(sem).toMatchObject({ estado: 'fator', fatorProposto: null });

    const com = linha({ descricao: 'QUEIJO SCHREIBER EMB CHEDDAR 2270gx8', quantidade: 3, unidadeDoEstoque: 'peça', fator: 1 / 184 });
    conferirEmbalagens({ itens: [com], pedido: pedido([{ itemId: 'i-1', quantidade: 24 }]) });
    expect(com).toMatchObject({ estado: 'fator', fatorProposto: 8 });
  });

  it('hambúrguer de frango "900gx4", estoque em saco (1 UN = 0,1 saco): o pedido de 20 sacos para 5 UN dá 4 por UN', () => {
    const it = linha({ descricao: 'HAMBURGUER DE FRANGO EMP CONG PT SADIA 900gx4', quantidade: 5, unidadeDoEstoque: 'saco', fator: 0.1 });
    conferirEmbalagens({ itens: [it], pedido: pedido([{ itemId: 'i-1', quantidade: 20 }]) });
    expect(it).toMatchObject({ estado: 'fator', fatorProposto: 4 });
  });

  it('guardanapo "500un", estoque em caixa (1 UN = 1/300): sem pedido, sem proposta; o pedido de 5 caixas para 5 UN dá 1', () => {
    const sem = linha({ descricao: 'GUARDANAPO PAPEL SACHE 28X20,5 IMPR 500un', quantidade: 5, fator: 1 / 300 });
    conferirEmbalagens({ itens: [sem] });
    expect(sem.fatorProposto).toBeNull();
    const com = linha({ descricao: 'GUARDANAPO PAPEL SACHE 28X20,5 IMPR 500un', quantidade: 5, fator: 1 / 300 });
    conferirEmbalagens({ itens: [com], pedido: pedido([{ itemId: 'i-1', quantidade: 5 }]) });
    expect(com.fatorProposto).toBe(1);
  });

  it('a descrição que chama a embalagem pelo nome do estoque ("PCT 100un" num estoque em pacote) propõe 1', () => {
    const it = linha({ descricao: 'EMB DESC ISOPOR HAMBURGUEIRA H1 PCT BRANCO 100un', quantidade: 8, unidadeDoEstoque: 'pacote', fator: 1 / 50 });
    conferirEmbalagens({ itens: [it] });
    expect(it).toMatchObject({ estado: 'fator', fatorProposto: 1 });
  });

  it('o pedido que não bate com 1 nem com a embalagem (veio faltando) não vira prova', () => {
    const it = linha({ descricao: 'QUEIJO SCHREIBER EMB CHEDDAR 2270gx8', quantidade: 3, unidadeDoEstoque: 'peça', fator: 1 / 184 });
    conferirEmbalagens({ itens: [it], pedido: pedido([{ itemId: 'i-1', quantidade: 30 }]) });
    expect(it.fatorProposto).toBeNull();
  });

  it('não mexe no que está certo: a conta confirmada pela pessoa, a unidade solta, o peso e a conta inteira', () => {
    const confirmada = linha({ descricao: 'COCA LATA 350ML', quantidade: 6, unidadeDoEstoque: 'fardo', fator: 1 / 12, fatorConfirmado: true });
    const solta = linha({ descricao: 'COCA COLA ZERO LT 12UN 350ml', quantidade: 30, unidadeDoEstoque: 'unidade', fator: 12 });
    const peso = linha({ descricao: 'BACON FATIADO 500g', quantidade: 4, unidadeDoEstoque: 'kg', fator: 0.5 });
    const inteira = linha({ descricao: 'CATCHUP SACHET 144X7g PREDILECTA', quantidade: 40, fator: 1 });
    conferirEmbalagens({ itens: [confirmada, solta, peso, inteira] });
    expect([confirmada, solta, peso, inteira].map((x) => [x.estado, x.fator])).toEqual([
      ['ligado', 1 / 12],
      ['ligado', 12],
      ['ligado', 0.5],
      ['ligado', 1],
    ]);
  });

  it('a regra "36un" de antes continua: 1 UN = 1/36 caixa com a descrição "36un" propõe 1 caixa', () => {
    const it = linha({ descricao: 'HAMBURGUER CG FAROESTE CX AURORA BOVINO 56G 2016G 36un', quantidade: 100, fator: 1 / 36 });
    conferirEmbalagens({ itens: [it] });
    expect(it).toMatchObject({ estado: 'fator', fatorProposto: 1 });
  });

  it('a linha que espera a conta sem conversão no cadastro (UN → saco) ganha a proposta, e o pedido decide', () => {
    const it = linha({ descricao: 'BATATA PALHA', quantidade: 10, unidadeDoEstoque: 'saco', fator: null, estado: 'fator' });
    conferirEmbalagens({ itens: [it], pedido: pedido([{ itemId: 'i-1', quantidade: 10 }]) });
    expect(it.fatorProposto).toBe(1);
  });

  it('a linha com a proposta da IA ainda sem insumo ganha a conta da proposta (o pedido da linha, não da nota inteira)', () => {
    const it = linha({
      descricao: 'QUEIJO SCHREIBER EMB CHEDDAR 2270gx8',
      quantidade: 3,
      estado: 'item',
      insumoId: null,
      insumoNome: null,
      unidadeDoEstoque: null,
      fator: null,
      propostaDaIa: true,
      sugestoes: [{ id: 'queijo', nome: 'Fatia de queijo cheddar', unidade: 'peça' }],
    });
    conferirEmbalagens({ itens: [it], pedido: pedido([{ itemId: 'queijo', quantidade: 24 }]) });
    expect(it).toMatchObject({ estado: 'item', fatorProposto: 8 });
  });
});

describe('a conta que repete o conteúdo da embalagem (ERR-628)', () => {
  const caixaDe24 = [{ unidadeDe: 'caixa', fator: 24, unidadePara: 'unidade' }];

  it('o cadastro diz o que vem dentro: 1 caixa = 24 unidade', () => {
    expect(conteudosDaEmbalagem('caixa', caixaDe24)).toEqual([24]);
    expect(cadastroDaEmbalagem('caixa', caixaDe24)).toEqual(['1 caixa = 24 unidade']);
    expect(cadastroDaEmbalagem('kg', [])).toEqual([]);
    expect(cadastroDaEmbalagem('caixa', [{ unidadeDe: 'caixa', fator: 6, unidadePara: 'kg' }])).toContain('1 caixa = 6 kg');
  });

  it('"1 UN = 24 caixas" com 1 caixa = 24 unidade é o conteúdo, não a quantidade; 8 peças com 184 fatias por peça, não', () => {
    expect(repeteOConteudo({ unidade: 'UN' }, 'caixa', 24, conteudosDaEmbalagem('caixa', caixaDe24))).toBe(true);
    expect(repeteOConteudo({ unidade: 'UN' }, 'caixa', 1, conteudosDaEmbalagem('caixa', caixaDe24))).toBe(false);
    expect(repeteOConteudo({ unidade: 'UN' }, 'peça', 8, conteudosDaEmbalagem('peça', [{ unidadeDe: 'peça', fator: 184, unidadePara: 'unidade' }]))).toBe(false);
    // O estoque em unidade solta: "12" latas por UN é a conta de verdade.
    expect(repeteOConteudo({ unidade: 'UN' }, 'unidade', 12, [12])).toBe(false);
  });

  it('a fração de embalagem só vale para UN num estoque em embalagem', () => {
    expect(ehFracaoDeEmbalagem({ unidade: 'UN' }, 'caixa', 1 / 24)).toBe(true);
    expect(ehFracaoDeEmbalagem({ unidade: 'KG' }, 'caixa', 0.1)).toBe(false);
    expect(ehFracaoDeEmbalagem({ unidade: 'UN' }, 'kg', 0.5)).toBe(false);
    expect(ehFracaoDeEmbalagem({ unidade: 'UN' }, 'unidade', 0.5)).toBe(false);
    expect(ehFracaoDeEmbalagem({ unidade: 'UN' }, 'caixa', 1)).toBe(false);
  });

  it('a prova do pedido: a quantidade pedida ÷ a da nota no mesmo insumo; "Não é deste pedido" não conta', () => {
    const n: Pick<NotaNoMister, 'itens' | 'pedido'> = { itens: [linha({ quantidade: 3, insumoId: 'q' })], pedido: pedido([{ itemId: 'q', quantidade: 24 }]) };
    expect(razaoDoPedido(n, 'q')).toBe(8);
    expect(razaoDoPedido({ ...n, pedido: { ...n.pedido!, resposta: 'nao' } }, 'q')).toBeNull();
    expect(razaoDoPedido(n, 'outro')).toBeNull();
    expect(propostaDaEmbalagem({ descricao: 'X 2270gx8' }, 'peça', 8)).toBe(8);
    expect(propostaDaEmbalagem({ descricao: 'X 2270gx8' }, 'peça', 7.5)).toBeNull();
  });
});

// ERR-1300 (NF 67211, 03/12/2026): a regra do ERR-628 só olhava linha em "UN" com a contagem de peças. A Maionese "1KG" (a MEDIDA,
// não peças) num produto por caixa de 6 kg entrou como 24 caixas, e a Fanta "6X350ML" em FD num fardo de 12 entrou como 28 fardos
// de 12. As duas linhas abaixo são as da nota real (a descrição, a quantidade, a unidade e o preço), com o cadastro e o custo médio
// de antes.
describe('a descrição contra o cadastro e o custo fora da faixa (ERR-1300)', () => {
  const caixaDe6kg = [{ unidadeDe: 'caixa', fator: 6, unidadePara: 'kg' }];
  const fardoDe12 = [{ unidadeDe: 'fardo', fator: 12, unidadePara: 'unidade' }];
  const cadastro = (conversoes: Array<{ unidadeDe: string; fator: number; unidadePara: string }>, custo: number | null) =>
    new Map([['i-1', { conversoes, custo }]]);
  const maionese = (o: Partial<ItemNoMister> = {}) =>
    linha({
      descricao: 'MERC MAIONESE LE CHEFF SH VIGOR LECO 1KG',
      codigo: '1216',
      quantidade: 24,
      unidade: 'UN',
      valorUnitarioCentavos: 1039,
      valorTotalCentavos: 24_936,
      insumoNome: 'Maionese',
      unidadeDoEstoque: 'caixa',
      fator: null,
      estado: 'fator',
      fatorProposto: 1,
      pelaIa: true,
      ...o,
    });
  const fanta = (o: Partial<ItemNoMister> = {}) =>
    linha({
      descricao: 'BEB FANTA UVA LT 6X350ML',
      codigo: '10692',
      quantidade: 28,
      unidade: 'FD',
      valorUnitarioCentavos: 2034,
      valorTotalCentavos: 56_952,
      insumoNome: 'Fanta uva lata',
      unidadeDoEstoque: 'fardo',
      fator: 1,
      estado: 'ligado',
      pelaIa: true,
      ...o,
    });

  it('a medida da descrição: "1KG" numa caixa de 6 kg é 1/6 de caixa por UN — a proposta 1 de antes vira 1/6, com o porquê', () => {
    const it = maionese();
    conferirEmbalagens({ itens: [it] }, cadastro(caixaDe6kg, 52.2));
    expect(it.estado).toBe('fator');
    expect(it.fatorProposto).toBeCloseTo(1 / 6, 9);
    expect(it.porQue).toBe('a descrição diz 1 kg, e no cadastro 1 caixa = 6 kg');
    // 4 caixas a R$ 62,34: dentro da faixa do custo de antes (R$ 52,20).
    expect(it.custoFora).toBeNull();
  });

  it('a Maionese ligada com 1 UN = 1 caixa (a memória errada) volta a perguntar, propondo 1/6', () => {
    const it = maionese({ estado: 'ligado', fator: 1, fatorProposto: null });
    conferirEmbalagens({ itens: [it] }, cadastro(caixaDe6kg, 52.2));
    expect(it).toMatchObject({ estado: 'fator', fator: null });
    expect(it.fatorProposto).toBeCloseTo(1 / 6, 9);
  });

  it('sem o cadastro, a proposta da embalagem é a de antes (1); com as conversões, 1/6', () => {
    expect(propostaDaEmbalagem(maionese(), 'caixa')).toBe(1);
    expect(propostaDaEmbalagem(maionese(), 'caixa', null, caixaDe6kg)).toBeCloseTo(1 / 6, 9);
  });

  it('o conteúdo da embalagem nomeada: "FD 6X350ML" num fardo de 12 é meio fardo por FD (14 fardos, não 28)', () => {
    const it = fanta();
    conferirEmbalagens({ itens: [it] }, cadastro(fardoDe12, 39.99));
    expect(it).toMatchObject({ estado: 'fator', fator: null, fatorProposto: 0.5 });
    expect(it.porQue).toBe('a descrição diz 6 por embalagem, e no cadastro 1 fardo = 12 unidade');
  });

  it('o fardo de 12 (a grande maioria) segue ligado; o fardinho de 6 com a memória de 0,5 também; o de 12 com a memória de 0,5 pergunta', () => {
    const de12 = fanta({ descricao: 'BEB FANTA UVA LT 12X350ML' });
    const de6ComMemoria = fanta({ fator: 0.5 });
    const de12ComMemoria = fanta({ descricao: 'BEB FANTA UVA LT 12X350ML', fator: 0.5 });
    conferirEmbalagens({ itens: [de12, de6ComMemoria, de12ComMemoria] }, cadastro(fardoDe12, 39.99));
    expect([de12.estado, de12.fator]).toEqual(['ligado', 1]);
    expect([de6ComMemoria.estado, de6ComMemoria.fator]).toEqual(['ligado', 0.5]);
    expect(de12ComMemoria).toMatchObject({ estado: 'fator', fatorProposto: 1, porQue: 'a descrição diz 12 por embalagem, e no cadastro 1 fardo = 12 unidade' });
  });

  it('a conta que a pessoa disse nesta nota vale, mesmo contra a descrição', () => {
    const it = fanta({ fatorConfirmado: true });
    conferirEmbalagens({ itens: [it] }, cadastro(fardoDe12, 39.99));
    expect([it.estado, it.fator]).toEqual(['ligado', 1]);
  });

  it('o custo fora da faixa sem prova na descrição: volta a perguntar SEM proposta, com o custo de antes e o de agora', () => {
    const it = maionese({ descricao: 'MAIONESE VIGOR', estado: 'ligado', fator: 1, fatorProposto: null });
    conferirEmbalagens({ itens: [it] }, cadastro(caixaDe6kg, 52.2));
    expect(it).toMatchObject({ estado: 'fator', fator: null, fatorProposto: null, custoFora: { antes: 52.2, depois: 10.39, fator: 1 } });
  });

  it('a proposta que deixaria o custo fora da faixa também sai (o "Aceitar as sugestões" não a confirma)', () => {
    const it = maionese({ descricao: 'MAIONESE VIGOR' });
    conferirEmbalagens({ itens: [it] }, cadastro(caixaDe6kg, 52.2));
    expect(it).toMatchObject({ estado: 'fator', fatorProposto: null, custoFora: { antes: 52.2, depois: 10.39, fator: 1 } });
  });

  it('o custo não pergunta: dentro da faixa, a primeira entrada (sem custo), a bonificação (R$ 0) e a conta confirmada', () => {
    const dentro = maionese({ descricao: 'MAIONESE VIGOR', estado: 'ligado', fator: 1, fatorProposto: null });
    conferirEmbalagens({ itens: [dentro] }, cadastro(caixaDe6kg, 15));
    const primeira = maionese({ descricao: 'MAIONESE VIGOR', estado: 'ligado', fator: 1, fatorProposto: null });
    conferirEmbalagens({ itens: [primeira] }, cadastro(caixaDe6kg, null));
    const bonificacao = maionese({ descricao: 'MAIONESE VIGOR', estado: 'ligado', fator: 1, fatorProposto: null, valorUnitarioCentavos: 0, valorTotalCentavos: 0 });
    conferirEmbalagens({ itens: [bonificacao] }, cadastro(caixaDe6kg, 52.2));
    const confirmada = maionese({ descricao: 'MAIONESE VIGOR', estado: 'ligado', fator: 1, fatorProposto: null, fatorConfirmado: true });
    conferirEmbalagens({ itens: [confirmada] }, cadastro(caixaDe6kg, 52.2));
    expect([dentro, primeira, bonificacao, confirmada].map((x) => [x.estado, x.fator, x.custoFora ?? null])).toEqual([
      ['ligado', 1, null],
      ['ligado', 1, null],
      ['ligado', 1, null],
      ['ligado', 1, null],
    ]);
  });

  it('com o cadastro, o que estava certo continua: o peso, a unidade solta, a caixa nomeada com a medida da peça, a linha em kg', () => {
    const peso = linha({ descricao: 'BACON FATIADO 500g', quantidade: 4, unidadeDoEstoque: 'kg', fator: 0.5 });
    const solta = linha({ descricao: 'COCA COLA ZERO LT 12UN 350ml', quantidade: 30, unidadeDoEstoque: 'unidade', fator: 12 });
    const guaravita = linha({ descricao: 'GUARAVITA CX 24 290ml', quantidade: 25, fator: 1 });
    const emKg = linha({ descricao: 'BATATA PALITO 2,5KG', quantidade: 25, unidade: 'KG', unidadeDoEstoque: 'kg', fator: 1 });
    const cad = new Map([
      ['i-1', { conversoes: [{ unidadeDe: 'caixa', fator: 24, unidadePara: 'unidade' }, { unidadeDe: 'unidade', fator: 290, unidadePara: 'ml' }], custo: null }],
    ]);
    conferirEmbalagens({ itens: [peso, solta, guaravita, emKg] }, cad);
    expect([peso, solta, guaravita, emKg].map((x) => [x.estado, x.fator])).toEqual([
      ['ligado', 0.5],
      ['ligado', 12],
      ['ligado', 1],
      ['ligado', 1],
    ]);
  });

  it('a medida da descrição: uma só, ou as peças × a medida; duas medidas, a contagem solta e o "12 LT" não provam', () => {
    expect(medidaDaDescricao('MERC MAIONESE LE CHEFF SH VIGOR LECO 1KG')).toEqual({ quantidade: 1, unidade: 'kg', pecas: null });
    expect(medidaDaDescricao('BATATA PRE FRITA 2,5 KG')).toEqual({ quantidade: 2.5, unidade: 'kg', pecas: null });
    expect(medidaDaDescricao('REFRI COCA COLA PET 2LT')).toEqual({ quantidade: 2, unidade: 'litro', pecas: null });
    expect(medidaDaDescricao('BEB FANTA UVA LT 6X350ML')).toEqual({ quantidade: 350, unidade: 'ml', pecas: 6 });
    expect(medidaDaDescricao('QUEIJO SCHREIBER EMB CHEDDAR 2270gx8')).toEqual({ quantidade: 2270, unidade: 'grama', pecas: 8 });
    expect(medidaDaDescricao('PAO BRIOCHE 50G 1KG')).toBeNull();
    expect(medidaDaDescricao('HAMBURGUER BOVINO 56G 36un')).toBeNull();
    expect(medidaDaDescricao('SUCO DE UVA 12 LT')).toBeNull();
    expect(medidaDaDescricao('GUARDANAPO')).toBeNull();
  });

  it('as peças × a medida contra o cadastro por medida: "900gx4" com 1 saco = 900 g são 4 sacos por UN', () => {
    expect(contaPelaDescricao({ descricao: 'HAMBURGUER DE FRANGO SADIA 900gx4', unidade: 'UN' }, 'saco', [{ unidadeDe: 'saco', fator: 900, unidadePara: 'grama' }])).toEqual({
      fator: 4,
      porQue: 'a descrição diz 4 × 900 grama, e no cadastro 1 saco = 900 grama',
    });
  });

  it('o pedido que NASCEU da própria nota não prova a conta', () => {
    const n: Pick<NotaNoMister, 'itens' | 'pedido'> = { itens: [linha({ quantidade: 24, insumoId: 'q' })], pedido: { ...pedido([{ itemId: 'q', quantidade: 24 }]), criadoPelaNota: true } };
    expect(razaoDoPedido(n, 'q')).toBeNull();
  });

  it('a regra do selo: abaixo da metade ou acima do dobro; sem custo de antes ou sem custo novo, não', () => {
    expect(custoForaDaFaixa(52.2, 10.39)).toBe(true);
    expect(custoForaDaFaixa(39.99, 20.34)).toBe(false); // −49%: dentro (a Fanta foi pega pela descrição, não pelo custo)
    expect(custoForaDaFaixa(10, 20.01)).toBe(true);
    expect(custoForaDaFaixa(10, 20)).toBe(false);
    expect(custoForaDaFaixa(null, 5)).toBe(false);
    expect(custoForaDaFaixa(0, 5)).toBe(false);
    expect(custoForaDaFaixa(10, 0)).toBe(false);
  });

  it('as dúvidas juntas dizem o porquê, o que entra e o custo; a linha sem proposta mostra o custo de antes e o de agora', () => {
    const m = maionese();
    const f = fanta();
    const semProva = maionese({ descricao: 'MAIONESE VIGOR', estado: 'ligado', fator: 1, fatorProposto: null, insumoId: 'i-2' });
    const cads = new Map([
      ['i-1', { conversoes: caixaDe6kg, custo: 52.2 }],
      ['i-2', { conversoes: caixaDe6kg, custo: 52.2 }],
    ]);
    conferirEmbalagens({ itens: [m] }, cads);
    conferirEmbalagens({ itens: [f] }, new Map([['i-1', { conversoes: fardoDe12, custo: 39.99 }]]));
    conferirEmbalagens({ itens: [semProva] }, cads);
    const nota = { chave: null, numero: '67211', emitenteNome: 'ATACADO', emitenteCnpj: null, valorTotalCentavos: 100_000, duplicatas: [], itens: [m, f, semProva] } as NotaNoMister;
    const texto = FRASES_DA_NOTA.pendenciasJuntas(nota);
    expect(texto).toContain('Cada UN = 0,167 caixa, entram 4 caixas a R$ 62,34? (a descrição diz 1 kg, e no cadastro 1 caixa = 6 kg)');
    expect(texto).toContain('Cada FD = 0,5 fardo, entram 14 fardos a R$ 40,68? (a descrição diz 6 por embalagem, e no cadastro 1 fardo = 12 unidade)');
    expect(texto).toContain('⚠️ Com cada UN = 1 caixa, cada caixa sairia a R$ 10,39, e o custo médio é R$ 52,20.');
  });
});

describe('as dúvidas juntas mostram a conta junto da proposta da IA (ERR-628)', () => {
  it('"é o Guaravita (cada UN = 1 caixa: entram 25 caixas)?" — o "Aceitar as sugestões" vale para as duas', () => {
    const nota = {
      chave: null,
      numero: null,
      emitenteNome: 'RUCAS',
      emitenteCnpj: null,
      valorTotalCentavos: 58_725,
      duplicatas: [],
      itens: [
        linha({
          descricao: 'GUARAVITA CX 24 290ml',
          quantidade: 25,
          estado: 'item',
          insumoId: null,
          insumoNome: null,
          unidadeDoEstoque: null,
          fator: null,
          propostaDaIa: true,
          fatorProposto: 1,
          sugestoes: [{ id: 'g', nome: 'Guaravita copo 290ml', unidade: 'caixa' }],
        }),
      ],
    } as NotaNoMister;
    expect(FRASES_DA_NOTA.pendenciasJuntas(nota)).toContain('é o *Guaravita copo 290ml* (cada UN = 1 caixa: entram 25 caixas)?');
  });
});
