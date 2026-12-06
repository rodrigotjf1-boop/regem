import { escreverCsv, escreverXlsx } from '../../common/escrever-planilha';
import {
  PLANILHA_MAX_LINHAS,
  formatarTexto,
  lerTabela,
  montarPrevia,
  numeroDaCelula,
  tabelaDeExportacao,
} from './produtos-planilha';

// Importação/exportação do cadastro de produtos por planilha — a parte que não toca o banco.
// As planilhas daqui são montadas no teste, com produtos inventados, no MESMO desenho do
// relatório de estoque do Alô Chefia (títulos e texto dentro da célula, sem sharedStrings).

const CAB_ALO_CHEFIA = ['ID', 'Produto', 'Quantidade', 'Unidade', 'Último preço', 'Preço médio', 'Estoque mínimo', 'Categorias', 'Ficha técnica?'];
const ALO_CHEFIA = [
  CAB_ALO_CHEFIA,
  [900001, 'cebolinha de teste', 3, 'und', 5.49, 5.49, 0, 'INSUMO PRODUÇÃO DIURNA', 'Não'],
  [900002, 'queijo de teste peça', 11.6, 'kg', 23.06034483, 23.06034483, 5, 'INSUMO PRODUÇÃO DIURNA, RESFRIADOS', 'Sim'],
  [900003, 'TOMATE DE TESTE', 0.427, 'kg', 12.59, 12.59, 0, 'INSUMOS', 'Não'],
  [900004, 'refri zeta lata 350ml 12 uni', 4, 'pct', 39.9, 39.9, 5, 'BEBIDAS', 'Não'],
  [900005, 'bisnaga de teste', 0, 'bisnaga', 42.19, '', 2, 'INSUMOS', 'Não'],
  [900006, 'Cebolinha de Teste', 1, 'und', 5, 5, 0, 'INSUMOS', 'Não'],
  [900007, 'caixa misteriosa', 2, 'lt', 10, 10, 0.5, '', 'Não'],
];
const NO_REGEM = [
  { id: 'a1', nome: 'Tomate de teste' },
  { id: 'a2', nome: 'Refri Zeta lata 350ml' },
  { id: 'a3', nome: 'Óleo de teste' },
];

const previaDe = (linhas: (string | number | null)[][], existentes = NO_REGEM, categorias = ['Bebidas']) => {
  const { tabela, decimalPonto } = lerTabela(escreverXlsx(linhas), 'estoque_completo.xlsx');
  return montarPrevia(tabela, decimalPonto, existentes, categorias);
};

describe('planilha de produtos — leitura e classificação', () => {
  it('reconhece o relatório do Alô Chefia, ignora o ID e acha cada coluna pelo título', () => {
    const p = previaDe(ALO_CHEFIA);
    expect(p.formato).toBe('alochefia');
    expect(p.colunas).toEqual({
      nome: 'Produto', comercial: null, marcas: null, unidade: 'Unidade', categoria: 'Categorias',
      minimo: 'Estoque mínimo', custo: 'Preço médio', quantidade: 'Quantidade',
    });
    expect(p.linhas).toHaveLength(7);
    expect(p.linhas[0]).toMatchObject({
      linha: 2, nome: 'cebolinha de teste', nomeFormatado: 'Cebolinha de teste',
      unidadeArquivo: 'und', unidade: 'unidade', categoria: 'Insumo produção diurna',
      estoqueMinimo: 0, custo: 5.49, quantidade: 3, situacao: 'novo', existente: null,
    });
  });

  it('separa novo, igual, parecido e repetido — e o resumo fecha com o total', () => {
    const p = previaDe(ALO_CHEFIA);
    const situacao = Object.fromEntries(p.linhas.map((l) => [l.nome, [l.situacao, l.existente?.nome ?? null]]));
    expect(situacao).toEqual({
      'cebolinha de teste': ['novo', null],
      'queijo de teste peça': ['novo', null],
      'TOMATE DE TESTE': ['igual', 'Tomate de teste'], // maiúsculas não fazem produto novo
      'refri zeta lata 350ml 12 uni': ['parecido', 'Refri Zeta lata 350ml'],
      'bisnaga de teste': ['novo', null],
      'Cebolinha de Teste': ['repetido', null], // a 2ª vez dentro do próprio arquivo
      'caixa misteriosa': ['novo', null],
    });
    expect(p.resumo).toEqual({ total: 7, novos: 4, parecidos: 1, iguais: 1, repetidos: 1, semNome: 0 });
    const r = p.resumo;
    expect(r.novos + r.parecidos + r.iguais + r.repetidos).toBe(r.total);
  });

  it('unidades: sugere a da lista, conta os produtos e deixa a ambígua para a pessoa', () => {
    const p = previaDe(ALO_CHEFIA);
    expect(p.unidades).toEqual([
      { noArquivo: 'und', sugestao: 'unidade', produtos: 2 },
      { noArquivo: 'kg', sugestao: 'kg', produtos: 2 },
      { noArquivo: 'pct', sugestao: 'pacote', produtos: 1 },
      { noArquivo: 'bisnaga', sugestao: 'bisnaga', produtos: 1 },
      { noArquivo: 'lt', sugestao: null, produtos: 1 }, // lata ou litro? não chuta
    ]);
    expect(p.linhas.find((l) => l.nome === 'caixa misteriosa')?.unidade).toBeNull();
  });

  it('categorias: usa a 1ª da célula, ajeita a caixa e só lista como nova a que não existe', () => {
    const p = previaDe(ALO_CHEFIA);
    expect(p.linhas[1].categoria).toBe('Insumo produção diurna'); // "INSUMO PRODUÇÃO DIURNA, RESFRIADOS"
    expect(p.linhas[6].categoria).toBe(''); // sem categoria
    expect(p.categoriasNovas).toEqual(['Insumo produção diurna', 'Insumos']); // "Bebidas" já existe
  });

  it('números: o valor cru do Excel (ponto) e a célula vazia', () => {
    const p = previaDe(ALO_CHEFIA);
    expect(p.linhas[1]).toMatchObject({ quantidade: 11.6, custo: 23.060345, estoqueMinimo: 5 });
    expect(p.linhas[4]).toMatchObject({ quantidade: 0, custo: null, estoqueMinimo: 2 }); // sem preço médio
    expect(p.linhas[6].estoqueMinimo).toBe(0.5);
  });

  it('aceita uma linha de título antes do cabeçalho e títulos com outra caixa', () => {
    const p = previaDe([
      ['Relatório de Estoque — Loja de teste'],
      ['NOME DO PRODUTO', 'UNIDADE DE MEDIDA', 'CATEGORIA', 'ESTOQUE MÍNIMO'],
      ['Farinha de teste', 'kg', 'Secos', 10],
    ], []);
    expect(p.formato).toBe('generico');
    expect(p.linhas).toEqual([
      expect.objectContaining({ linha: 3, nome: 'Farinha de teste', unidade: 'kg', categoria: 'Secos', estoqueMinimo: 10, custo: null, quantidade: null, situacao: 'novo' }),
    ]);
  });

  it('linha sem nome é contada à parte; linha toda vazia é ignorada', () => {
    const p = previaDe([['Produto', 'Unidade'], ['', 'kg'], ['', ''], ['Sal de teste', 'kg']], []);
    expect(p.resumo).toMatchObject({ total: 1, semNome: 1 });
    expect(p.linhas[0].linha).toBe(4);
  });

  it('CSV com ponto e vírgula, vírgula decimal, BOM e CRLF', () => {
    const csv = '﻿Produto;Unidade;Estoque mínimo;Custo médio;Saldo\r\nAzeite de teste;gf;1,5;"1.234,56";12\r\n"Molho; da casa";pt;2;7,9;\r\n';
    const { tabela, decimalPonto } = lerTabela(Buffer.from(csv, 'utf8'), 'produtos.csv');
    const p = montarPrevia(tabela, decimalPonto, [], []);
    expect(p.linhas).toEqual([
      expect.objectContaining({ nome: 'Azeite de teste', unidade: 'garrafa', estoqueMinimo: 1.5, custo: 1234.56, quantidade: 12 }),
      expect.objectContaining({ nome: 'Molho; da casa', unidade: 'pote', estoqueMinimo: 2, custo: 7.9, quantidade: null }),
    ]);
  });

  it('CSV em Latin-1 (acentos) e CSV separado por vírgula', () => {
    const latin = Buffer.from('Produto;Unidade\nAçúcar de teste;sc\n', 'latin1');
    const a = lerTabela(latin, 'a.csv');
    expect(montarPrevia(a.tabela, a.decimalPonto, [], []).linhas[0]).toMatchObject({ nome: 'Açúcar de teste', unidade: 'saco' });
    const b = lerTabela(Buffer.from('nome,unidade,estoque\n"Pão, de teste",un,3\n', 'utf8'), 'b.csv');
    expect(montarPrevia(b.tabela, b.decimalPonto, [], []).linhas[0]).toMatchObject({ nome: 'Pão, de teste', unidade: 'unidade', quantidade: 3 });
  });

  it('recusa com a frase que explica: sem coluna de nome, sem produto, formato que não lê, arquivo grande demais', () => {
    expect(() => previaDe([['Código', 'Valor'], ['1', '2']])).toThrow(/coluna com o nome do produto/);
    expect(() => previaDe([['Produto', 'Unidade']])).toThrow(/nenhum produto/);
    expect(() => lerTabela(Buffer.from('%PDF-1.7'), 'estoque.pdf')).toThrow(/Excel \(\.xlsx\) ou CSV/);
    expect(() => lerTabela(Buffer.from('qualquer'), 'estoque.xls')).toThrow(/Excel \(\.xlsx\) ou CSV/);
    const grande = [['Produto'], ...Array.from({ length: PLANILHA_MAX_LINHAS + 1 }, (_, i) => [`Produto ${i}`])];
    expect(() => previaDe(grande, [])).toThrow(/limite por importação/);
  });

  it('numeroDaCelula: formatos do Excel e do CSV brasileiro', () => {
    expect(numeroDaCelula('23.06034483', true)).toBe(23.060345);
    expect(numeroDaCelula('1.2E-2', true)).toBe(0.012);
    expect(numeroDaCelula('0,5', true)).toBe(0.5); // Excel salvo como texto com vírgula
    expect(numeroDaCelula('R$ 5,49', false)).toBe(5.49);
    expect(numeroDaCelula('1.234,56', false)).toBe(1234.56);
    expect(numeroDaCelula('1.500', false)).toBe(1500);
    expect(numeroDaCelula('23.06', false)).toBe(23.06);
    expect(numeroDaCelula('3 pote', false)).toBe(3);
    expect(numeroDaCelula('', false)).toBeNull();
    expect(numeroDaCelula('sem estoque', false)).toBeNull();
    expect(numeroDaCelula(undefined, true)).toBeNull();
  });

  it('formatarTexto: só mexe no que veio todo em maiúsculas ou todo em minúsculas', () => {
    expect(formatarTexto('CALDAS E COBERTURAS')).toBe('Caldas e coberturas');
    expect(formatarTexto('queijo de teste peça kg')).toBe('Queijo de teste peça kg');
    expect(formatarTexto('Zeta-Cola Zero')).toBe('Zeta-Cola Zero');
    expect(formatarTexto('lEGUMINOSA')).toBe('Leguminosa'); // Caps Lock invertido
    expect(formatarTexto('Pão de Queijo')).toBe('Pão de Queijo');
    expect(formatarTexto('  molho   1,3k ')).toBe('Molho 1,3k');
    expect(formatarTexto('350')).toBe('350');
    expect(formatarTexto('')).toBe('');
  });

  // Regra do dono (25/11/2026): a planilha de estoque de outro sistema traz o NOME COMERCIAL (o da compra); o `nome`
  // do produto foi renomeado para a ficha técnica. Casando só pelo nome, o produto da ficha virava "novo" — e a
  // importação criava o cadastro em dobro (na loja real, 14 produtos de 153 linhas).
  describe('nome comercial (o da compra) também acha o produto', () => {
    const COM_COMERCIAL = [
      { id: 'c1', nome: 'Carne de teste 56gr', nomeComercial: 'Caixa hamburguer de teste 56gr' },
      { id: 'c2', nome: 'Molho de teste', nomeComercial: 'Molho alfa de teste' },
      { id: 'c3', nome: 'Molho alfa de teste', nomeComercial: null }, // o NOME de outro produto
      { id: 'c4', nome: 'Pão de teste', nomeComercial: '   ' }, // comercial em branco não conta
    ];
    const situacoes = (p: ReturnType<typeof previaDe>) =>
      Object.fromEntries(p.linhas.map((l) => [l.nome, [l.situacao, l.existente?.id ?? null, l.existente?.pelo ?? null]]));

    it('a linha com o nome comercial é "igual" ao produto da ficha; parecido também vale pelo comercial', () => {
      const p = previaDe([
        CAB_ALO_CHEFIA,
        [1, 'caixa hamburguer de teste 56gr', 47, 'cx', 100, 100, 0, 'CARNES', 'Não'],
        [2, 'CARNE DE TESTE 56GR', 1, 'cx', 100, 100, 0, 'CARNES', 'Não'],
        [3, 'caixa hamburguer de teste 56gr 12 uni', 2, 'cx', 100, 100, 0, 'CARNES', 'Não'],
        [4, 'pão de teste', 6, 'pct', 10, 10, 0, 'PÃES', 'Não'],
      ], COM_COMERCIAL);
      expect(situacoes(p)).toEqual({
        'caixa hamburguer de teste 56gr': ['igual', 'c1', 'comercial'],
        'CARNE DE TESTE 56GR': ['igual', 'c1', 'nome'],
        'caixa hamburguer de teste 56gr 12 uni': ['parecido', 'c1', 'comercial'],
        'pão de teste': ['igual', 'c4', 'nome'],
      });
      // O que a tela mostra: o nome do produto (o da ficha) e o comercial pelo qual casou.
      expect(p.linhas[0].existente).toEqual({ id: 'c1', nome: 'Carne de teste 56gr', pelo: 'comercial', nomeComercial: 'Caixa hamburguer de teste 56gr' });
      expect(p.resumo).toMatchObject({ total: 4, iguais: 3, parecidos: 1, novos: 0 });
    });

    it('o NOME vence: o comercial de um produto igual ao nome de outro não rouba a linha', () => {
      const p = previaDe([CAB_ALO_CHEFIA, [1, 'molho alfa de teste', 3, 'gl', 10, 10, 0, 'MOLHOS', 'Não']], COM_COMERCIAL);
      expect(situacoes(p)).toEqual({ 'molho alfa de teste': ['igual', 'c3', 'nome'] });
    });

    it('planilha com a coluna "Nome comercial": o comercial da linha também acha o produto', () => {
      const p = previaDe([
        ['Produto', 'Nome comercial', 'Unidade'],
        ['Hambúrguer pequeno de teste', 'Caixa hamburguer de teste 56gr', 'cx'],
      ], COM_COMERCIAL);
      expect(situacoes(p)).toEqual({ 'Hambúrguer pequeno de teste': ['igual', 'c1', 'comercial'] });
    });

    // EST-R1-06 (auditoria do Estoque, 28/11/2026): a confirmação barra o repetido pelo nome E pelo nome comercial
    // (`produtos-planilha.service` `confirmar`); a prévia só olhava o nome — prometia importar a 2ª linha, e ela sumia.
    it('a 2ª linha com o MESMO nome comercial (ou cujo nome é o comercial de uma anterior) é "repetido", como na gravação', () => {
      const p = previaDe([
        ['Produto', 'Nome comercial', 'Unidade'],
        ['Farinha de teste', 'Saco marca Z', 'saco'],
        ['Mistura de teste', 'Saco marca Z', 'saco'],
        ['Saco marca Z', '', 'saco'],
        ['Fubá de teste', 'Saco marca W', 'saco'],
      ], []);
      expect(situacoes(p)).toEqual({
        'Farinha de teste': ['novo', null, null],
        'Mistura de teste': ['repetido', null, null],
        'Saco marca Z': ['repetido', null, null],
        'Fubá de teste': ['novo', null, null],
      });
      expect(p.resumo).toMatchObject({ novos: 2, repetidos: 2 });
    });

    // EST-R2-14 (auditoria do Estoque, rodada 2, 29/11/2026): só a linha que PODE entrar reserva o nome. A gravação (`importar`)
    // reserva só o que importa; a prévia reservava também o da linha repetida/igual e descartava um produto válido.
    it('a linha repetida não reserva o nome comercial dela: o Xarope novo segue importável', () => {
      const p = previaDe([
        ['Produto', 'Nome comercial', 'Unidade'],
        ['Açúcar de teste', 'Pacote 5 kg', 'pct'],
        ['Pacote 5 kg', 'Xarope de agave de teste', 'pct'],
        ['Xarope de agave de teste', '', 'un'],
      ], []);
      expect(situacoes(p)).toEqual({
        'Açúcar de teste': ['novo', null, null],
        'Pacote 5 kg': ['repetido', null, null],
        'Xarope de agave de teste': ['novo', null, null],
      });
      // A repetida diz qual linha a bloqueia e o que seria sem o bloqueio (a tela libera se a pessoa desmarcar a 1ª).
      expect(p.linhas.find((l) => l.nome === 'Pacote 5 kg')).toMatchObject({ repetidoDe: 2, situacaoSemRepeticao: 'novo' });
    });

    // Conferência da R2 (30/11/2026): a tela aplica a régua gulosa da gravação sobre o que está marcado — ela precisa das chaves
    // de cada linha (o nome e o comercial como a gravação os compara), não só do 1º bloqueador.
    it('cada linha manda as chaves do nome e do nome comercial (sem acento e sem caixa), uma vez cada', () => {
      const p = previaDe([
        ['Produto', 'Nome comercial', 'Unidade'],
        ['Arroz de teste', '', 'kg'],
        ['Feijão de teste', '', 'kg'],
        ['ARROZ DE TESTE', 'Feijão de teste', 'kg'],
        ['Sal de teste', 'sal de teste', 'kg'],
      ], []);
      const chaves: Record<number, string[]> = Object.fromEntries(p.linhas.map((l) => [l.linha, (l as any).chaves]));
      expect(chaves[2]).toHaveLength(1);
      expect(chaves[4]).toEqual([chaves[2][0], chaves[3][0]]); // o nome da linha 2 e o comercial = o nome da linha 3
      expect(chaves[5]).toHaveLength(1); // comercial igual ao nome: uma chave só
      expect(chaves[2][0]).toBe(chaves[4][0]);
    });

    it('a linha igual a um cadastro também não reserva: o comercial dela não derruba a linha seguinte', () => {
      const p = previaDe([
        ['Produto', 'Nome comercial', 'Unidade'],
        ['Tomate de teste', 'Caixa vermelha de teste', 'kg'],
        ['Caixa vermelha de teste', '', 'cx'],
      ]);
      expect(situacoes(p)).toEqual({
        'Tomate de teste': ['igual', 'a1', 'nome'],
        'Caixa vermelha de teste': ['novo', null, null],
      });
    });
  });

  // EST-R2-22: o título acima do cabeçalho escolhia o separador pela 1ª linha (ponto e vírgula) e o cabeçalho virava uma célula.
  it('CSV por vírgula com um título antes do cabeçalho: acha os títulos e o separador juntos', () => {
    const t = lerTabela(Buffer.from('Relatório de estoque\nProduto,Unidade,Quantidade\nFeijão de teste,kg,3\n', 'utf8'), 'r.csv');
    const p = montarPrevia(t.tabela, t.decimalPonto, [], []);
    expect(p.linhas[0]).toMatchObject({ nome: 'Feijão de teste', unidade: 'kg', quantidade: 3 });
    // Os controles: sem o título, e por ponto e vírgula e tabulação com o título.
    for (const [sep, nome] of [[',', 'Sem título'], [';', 'Com ponto e vírgula'], ['\t', 'Com tabulação']] as const) {
      const texto = (sep === ',' ? '' : 'Relatório de estoque\n') + ['Produto', 'Unidade'].join(sep) + '\n' + [nome, 'kg'].join(sep) + '\n';
      const x = lerTabela(Buffer.from(texto, 'utf8'), 'x.csv');
      expect(montarPrevia(x.tabela, x.decimalPonto, [], []).linhas[0]).toMatchObject({ nome, unidade: 'kg' });
    }
    // Campos entre aspas, com a vírgula dentro do nome, e o título antes.
    const aspas = lerTabela(Buffer.from('Relatório de estoque\n"Produto","Unidade","Quantidade"\n"Feijão, carioca de teste",kg,3\n', 'utf8'), 'a.csv');
    expect(montarPrevia(aspas.tabela, aspas.decimalPonto, [], []).linhas[0]).toMatchObject({ nome: 'Feijão, carioca de teste', unidade: 'kg', quantidade: 3 });
  });

  // DP-12 da conferência da R2: o separador era recalculado para CADA linha (até 10 linhas × 3 separadores a cada uma) — um CSV
  // grande e curto travava o laço da API antes da recusa por tamanho.
  it('CSV de 50 mil linhas: o separador sai uma vez e a leitura termina rápido', () => {
    const texto = 'Relatório de estoque\nProduto,Unidade\n' + Array.from({ length: 50_000 }, (_, i) => `Item ${i},kg`).join('\n');
    const ini = Date.now();
    const t = lerTabela(Buffer.from(texto, 'utf8'), 'grande.csv');
    const ms = Date.now() - ini;
    expect(t.tabela).toHaveLength(50_002);
    expect(t.tabela[2]).toEqual(['Item 0', 'kg']);
    expect(ms).toBeLessThan(1500); // antes: dezenas de segundos
  });

  // Decisão do dono (rodada 2, a recomendada): a prévia diz o que fica de fora.
  it('a prévia lista as colunas que ficam de fora (a exportação do Regem traz fornecedores, setores, conversões)', () => {
    const p = previaDe([
      ['ID', 'Produto', 'Unidade', 'Fornecedores', 'Setores', 'Conversões'],
      [1, 'Arroz de teste', 'kg', 'Atacado', 'Depósito', '1 saco = 5 kg'],
    ], []);
    expect((p as any).colunasIgnoradas).toEqual(['ID', 'Fornecedores', 'Setores', 'Conversões']);
    expect(p.colunas.nome).toBe('Produto');
  });
});

describe('planilha de produtos — exportação', () => {
  const ITENS = [
    {
      id: 'i1', nome: 'Refri Zeta lata 350 ml', categoriaNome: 'Bebidas', unidadeMedida: 'fardo', estoqueMinimo: '5', saldo: '3',
      custoMedio: 39.9, valorEstoque: 119.7, fornecedorNomes: ['Atacado de teste', 'Distribuidora de teste'], setorNomes: ['Depósito', 'Bar'],
      conversoes: [{ unidadeDe: 'fardo', fator: 12, unidadePara: 'unidade' }], validadeAbertoDias: null,
    },
    {
      id: 'i2', nome: 'Queijo de teste', categoriaNome: null, unidadeMedida: 'kg', estoqueMinimo: '5.000', saldo: '11.6',
      custoMedio: 23.060345, valorEstoque: 267.5, fornecedorNomes: [], setorNomes: [],
      conversoes: [{ unidadeDe: 'peça', fator: 2.5, unidadePara: 'kg' }], validadeAbertoDias: 3,
    },
  ];

  it('com financeiro: custo e valor entram; sem financeiro: as colunas nem existem', () => {
    const com = tabelaDeExportacao(ITENS, true);
    expect(com.linhas[0]).toEqual(['Produto', 'Nome comercial', 'Marcas', 'Categoria', 'Unidade', 'Estoque mínimo', 'Saldo', 'Custo médio', 'Valor em estoque', 'Fornecedores', 'Setores', 'Conversões', 'Validade após aberto (dias)']);
    expect(com.linhas[1]).toEqual(['Refri Zeta lata 350 ml', '', '', 'Bebidas', 'fardo', 5, 3, 39.9, 119.7, 'Atacado de teste, Distribuidora de teste', 'Depósito, Bar', '1 fardo = 12 unidade', null]);
    expect(com.linhas[2]).toEqual(['Queijo de teste', '', '', '', 'kg', 5, 11.6, 23.0603, 267.5, '', '', '1 peça = 2,5 kg', 3]);
    expect(com.larguras).toHaveLength(com.linhas[0].length);

    const sem = tabelaDeExportacao(ITENS.map((i) => ({ ...i, custoMedio: null, valorEstoque: null })), false);
    expect(sem.linhas[0]).not.toContain('Custo médio');
    expect(sem.linhas[0]).not.toContain('Valor em estoque');
    expect(sem.linhas[1]).toHaveLength(sem.linhas[0].length);
    expect(sem.larguras).toHaveLength(sem.linhas[0].length);
  });

  it('o arquivo exportado entra de volta: Excel e CSV, com unidade, mínimo, saldo e custo', () => {
    const { linhas } = tabelaDeExportacao(ITENS, true);
    for (const [nome, arquivo] of [['p.xlsx', escreverXlsx(linhas)], ['p.csv', escreverCsv(linhas)]] as [string, Buffer][]) {
      const { tabela, decimalPonto } = lerTabela(arquivo, nome);
      const p = montarPrevia(tabela, decimalPonto, [], ['Bebidas']);
      expect([nome, p.formato]).toEqual([nome, 'regem']);
      expect(p.linhas).toEqual([
        expect.objectContaining({ nome: 'Refri Zeta lata 350 ml', unidade: 'fardo', categoria: 'Bebidas', estoqueMinimo: 5, quantidade: 3, custo: 39.9, situacao: 'novo' }),
        expect.objectContaining({ nome: 'Queijo de teste', unidade: 'kg', categoria: '', estoqueMinimo: 5, quantidade: 11.6, custo: 23.0603, situacao: 'novo' }),
      ]);
      expect(p.categoriasNovas).toEqual([]);
    }
  });

  // EST-R1-61 (auditoria do Estoque R1b; V164, ERR-1325 da categoria): a marca com vírgula voltava dividida ao importar o
  // próprio arquivo do Regem ("Campo, Serra e Mar" + "Boa Mesa" viravam 3 marcas). No formato do Regem a lista é reversível.
  it('EST-R1-61: marcas com vírgula (e com ";") voltam literais do próprio arquivo, em CSV e em Excel; saldo, mínimo e custo preservados', () => {
    const marcas = ['Campo, Serra e Mar', 'Boa Mesa', 'Sabor; Raiz', 'Fim;'];
    const item = {
      id: 'm1', nome: 'Arroz de marca', nomeComercial: 'Arroz tipo 1, pacote 5 kg', marcas, categoriaNome: 'Grãos, cereais e farinhas',
      unidadeMedida: 'kg', estoqueMinimo: '1.25', saldo: '3.125', custoMedio: 5.49, valorEstoque: 17.16, fornecedorNomes: [], setorNomes: [], conversoes: [], validadeAbertoDias: null,
    };
    const { linhas } = tabelaDeExportacao([item], true);
    expect(linhas[1][2]).toBe('Campo, Serra e Mar; Boa Mesa; Sabor;; Raiz; Fim;;');
    for (const [nome, arquivo] of [['p.xlsx', escreverXlsx(linhas)], ['p.csv', escreverCsv(linhas)]] as [string, Buffer][]) {
      const { tabela, decimalPonto } = lerTabela(arquivo, nome);
      const p = montarPrevia(tabela, decimalPonto, [], []);
      expect([nome, p.formato]).toEqual([nome, 'regem']);
      expect([nome, p.linhas[0]]).toEqual([
        nome,
        expect.objectContaining({
          nome: 'Arroz de marca', nomeComercial: 'Arroz tipo 1, pacote 5 kg', marcas, categoria: 'Grãos, cereais e farinhas',
          quantidade: 3.125, estoqueMinimo: 1.25, custo: 5.49,
        }),
      ]);
    }
  });

  it('EST-R1-61: a planilha de FORA (genérica) segue a heurística de texto livre — vírgula, ";" e "|" separam marcas', () => {
    const p = montarPrevia([['Produto', 'Marcas'], ['Feijão de teste', 'Marca A, Marca B; Marca C | Marca D']], false, [], []);
    expect(p.formato).toBe('generico');
    expect(p.linhas[0].marcas).toEqual(['Marca A', 'Marca B', 'Marca C', 'Marca D']);
  });

  it('reimportar na mesma empresa não traz nada de novo: tudo "igual"', () => {
    const { linhas } = tabelaDeExportacao(ITENS, false);
    const { tabela, decimalPonto } = lerTabela(escreverXlsx(linhas), 'p.xlsx');
    const p = montarPrevia(tabela, decimalPonto, ITENS.map((i) => ({ id: i.id, nome: i.nome })), []);
    expect(p.resumo).toMatchObject({ total: 2, iguais: 2, novos: 0, parecidos: 0 });
  });
});
