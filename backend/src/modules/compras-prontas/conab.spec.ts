import {
  ArquivoInesperado, diaLido, LeitorDaConab, nivelLido, parecidosNaConab, precoLido, procurarNaConab, segundaDaSemana, type Fonte, type ProdutoDaConab,
} from './conab';

// O leitor do arquivo da Conab, com arquivos INVENTADOS nos mesmos formatos. Nada aqui vai à rede.
const HOJE = '2027-01-12';
const SEMANAL = 'produto;classificao_produto;id_produto;uf;regiao;ano;mes;data_inicial_final_semana;semana;dsc_nivel_comercializacao;valor_produto_kg';
const CEASA = 'municipio_ceasa;cod_ibge_municipio;uf_ceasa;dsc_ceasa;dsc_produto;sig_unidade_medida;data_preco;preco_diario';

type Opcoes = { ufs?: string[]; codificacao?: BufferEncoding; pedaco?: number; teto?: number };
function ler(fonte: Fonte, texto: string, o: Opcoes = {}) {
  const l = new LeitorDaConab(fonte, { ufs: new Set(o.ufs ?? ['RJ']), hoje: HOJE }, o.teto);
  const b = Buffer.from(texto, o.codificacao ?? 'utf8');
  for (let i = 0; i < b.length; i += o.pedaco ?? b.length) l.escrever(b.subarray(i, i + (o.pedaco ?? b.length)));
  return l.terminar();
}
const semana = (periodo: string, preco: string, o: { uf?: string; nivel?: string; produto?: string; classe?: string } = {}) =>
  `${o.produto ?? 'QUEIJO MUÇARELA'};${o.classe ?? 'PEÇA'};4711;${o.uf ?? 'RJ'};SUDESTE;2027;1;${periodo};2;${o.nivel ?? 'ATACADO'};${preco}`;

describe('o arquivo por semana e por estado', () => {
  const arquivo = [
    SEMANAL,
    semana('28-12-2026 - 01-01-2027', '31,10'),
    semana('04-01-2027 - 08-01-2027', '32,00'),
    semana('04-01-2027 - 08-01-2027', '99,00', { uf: 'SP' }),
    semana('04-01-2027 - 08-01-2027', '20,00', { nivel: 'PREÇO RECEBIDO P/ PRODUTOR' }),
    semana('04-01-2027 - 08-01-2027', '45,90', { nivel: 'VAREJO' }),
    semana('01-06-2020 - 05-06-2020', '12,00'),
    '',
  ].join('\r\n');

  it('fica com o estado da loja, as últimas semanas e o preço que a loja paga', () => {
    const r = ler('semanal', arquivo);
    expect(r.linhas).toBe(6);
    expect(r.precos).toEqual([
      { uf: 'RJ', nivel: 'atacado', chave: 'queijo mucarela peca', nome: 'Queijo muçarela, peça', unidade: 'kg', semana: '2026-12-28', data: '2027-01-01', preco: 31.1 },
      { uf: 'RJ', nivel: 'atacado', chave: 'queijo mucarela peca', nome: 'Queijo muçarela, peça', unidade: 'kg', semana: '2027-01-04', data: '2027-01-08', preco: 32 },
      { uf: 'RJ', nivel: 'varejo', chave: 'queijo mucarela peca', nome: 'Queijo muçarela, peça', unidade: 'kg', semana: '2027-01-04', data: '2027-01-08', preco: 45.9 },
    ]);
  });

  it('as duas codificações, a marca no começo e o corte no meio da linha dão o mesmo resultado', () => {
    const certo = ler('semanal', arquivo);
    expect(ler('semanal', arquivo, { codificacao: 'latin1' })).toEqual(certo);
    expect(ler('semanal', `\uFEFF${arquivo}`)).toEqual(certo);
    for (const pedaco of [1, 7, 64]) expect(ler('semanal', arquivo, { pedaco })).toEqual(certo);
  });

  it('aspas, espaços, outra ordem de colunas e a data com barra também se leem', () => {
    const outra = ['uf;"valor_produto_kg";produto;dsc_nivel_comercializacao;data_inicial_final_semana', ' RJ ;"32.00";" OLEO DE SOJA ";Atacado;04/01/2027 a 08/01/2027'].join('\n');
    expect(ler('semanal', outra).precos).toEqual([
      { uf: 'RJ', nivel: 'atacado', chave: 'oleo de soja', nome: 'Oleo de soja', unidade: 'kg', semana: '2027-01-04', data: '2027-01-08', preco: 32 },
    ]);
  });

  it('a semana que ainda não acabou vale até hoje, e a data impossível fica de fora', () => {
    const r = ler('semanal', [SEMANAL, semana('11-01-2027 - 15-01-2027', '33'), semana('04-01-2072 - 08-01-2072', '33')].join('\n'));
    expect(r.precos.map((p) => [p.semana, p.data])).toEqual([['2027-01-11', HOJE]]);
  });
});

describe('o arquivo das Ceasas, por dia', () => {
  it('a semana é a média dos dias e das Ceasas do estado', () => {
    const linha = (dia: string, preco: string, uf = 'RJ') => `RIO;3304557;${uf};CEASA INVENTADA;TOMATE;KG;${dia};${preco}`;
    const r = ler('ceasa', [CEASA, linha('05/01/2027', '7,20'), linha('06/01/2027', '6,80'), linha('2027-01-11', '6.60'), linha('05/01/2027', '1', 'SP')].join('\n'));
    expect(r.precos).toEqual([
      { uf: 'RJ', nivel: 'atacado', chave: 'tomate', nome: 'Tomate', unidade: 'kg', semana: '2027-01-04', data: '2027-01-06', preco: 7 },
      { uf: 'RJ', nivel: 'atacado', chave: 'tomate', nome: 'Tomate', unidade: 'kg', semana: '2027-01-11', data: '2027-01-11', preco: 6.6 },
    ]);
  });
});

describe('o que não é o arquivo é recusado inteiro', () => {
  const motivo = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      return e instanceof ArquivoInesperado ? e.motivo : e;
    }
    return 'leu';
  };

  it('a página de erro do site, o arquivo vazio e o cabeçalho sem a coluna do preço', () => {
    expect(motivo(() => ler('semanal', '<!DOCTYPE html>\n<html><body>Em manutenção</body></html>'))).toBe('formato');
    expect(motivo(() => new LeitorDaConab('semanal', { ufs: new Set(['RJ']), hoje: HOJE }).terminar())).toBe('formato');
    expect(motivo(() => ler('semanal', `${SEMANAL.replace('valor_produto_kg', 'valor')}\n${semana('04-01-2027 - 08-01-2027', '32')}`))).toBe('formato');
    expect(motivo(() => ler('semanal', SEMANAL))).toBe('formato');
  });

  it('o arquivo compactado, e a linha que não termina', () => {
    expect(motivo(() => ler('semanal', Buffer.from([0x50, 0x4b, 3, 4, 0, 10, 0, 1]).toString('latin1'), { codificacao: 'latin1' }))).toBe('formato');
    expect(motivo(() => ler('semanal', `${SEMANAL}\n${'x'.repeat(20_000)}`))).toBe('formato');
  });

  it('linha estragada é pulada; metade delas, o arquivo mudou', () => {
    const boa = semana('04-01-2027 - 08-01-2027', '32');
    expect(ler('semanal', [SEMANAL, boa, 'x;y', boa].join('\n')).linhas).toBe(2);
    expect(motivo(() => ler('semanal', [SEMANAL, boa, 'x;y', semana('sem data', '32')].join('\n')))).toBe('formato');
  });

  it('o arquivo grande demais para no teto', () => {
    expect(motivo(() => ler('semanal', `${SEMANAL}\n${semana('04-01-2027 - 08-01-2027', '32')}`, { teto: 200, pedaco: 50 }))).toBe('tamanho');
  });
});

describe('cada campo', () => {
  it('o preço com vírgula, com ponto e com milhar', () => {
    expect(['12,34', '12.34', '1.234,56', '1,234.56', 'R$ 7', '0', '-3', 'abc', '', '123456'].map(precoLido)).toEqual([
      12.34, 12.34, 1234.56, 1234.56, 7, null, null, null, null, null,
    ]);
  });

  it('o último dia do período', () => {
    expect(['04-01-2027 - 08-01-2027', '04/01/2027 a 08/01/2027', '2027-01-04 / 2027-01-08', '08.01.2027', '31/02/2027', 'semana 2'].map(diaLido)).toEqual([
      '2027-01-08', '2027-01-08', '2027-01-08', '2027-01-08', null, null,
    ]);
    expect([segundaDaSemana('2027-01-10'), segundaDaSemana('2027-01-11')]).toEqual(['2027-01-04', '2027-01-11']);
  });

  it('atacado e varejo; o preço ao produtor, não', () => {
    expect(['ATACADO', 'Varejo', 'PREÇO NO ATACADO', 'PREÇO RECEBIDO P/ PRODUTOR'].map(nivelLido)).toEqual(['atacado', 'varejo', 'atacado', null]);
  });
});

describe('qual produto da Conab é o insumo', () => {
  const de = (nome: string, fonte: Fonte = 'semanal'): ProdutoDaConab => ({ fonte, chave: nome.toLowerCase(), nome });
  const CATALOGO = [
    de('Queijo mussarela, peça'), de('Queijo prato'), de('Carne bovina, patinho'), de('Carne bovina, acém'), de('Óleo de soja'), de('Tomate', 'ceasa'),
    de('Tomate, longa vida'), de('Frango, peito'), de('Ovos, brancos'), de('Limão, tahiti', 'ceasa'),
  ];
  const parecidos = parecidosNaConab(CATALOGO);
  const nomes = (...n: string[]) => parecidos(n).map((p) => p.nome);

  it('o mais parecido primeiro, por qualquer um dos nomes', () => {
    expect(nomes('Muçarela')).toEqual(['Queijo mussarela, peça']);
    expect(nomes('Tomate italiano')).toEqual(['Tomate', 'Tomate, longa vida']);
    expect(nomes('Carne moída de patinho')).toEqual(['Carne bovina, patinho']);
    expect(nomes('Peito de frango resfriado')).toEqual(['Frango, peito']);
    expect(nomes('Limões')).toEqual(['Limão, tahiti']);
    expect(nomes('Insumo 12', 'Óleo de soja 900 ml')).toEqual(['Óleo de soja']);
  });

  it('o que só leva o ingrediente no nome não é ele, e bebida e embalagem não têm preço público', () => {
    for (const n of ['Molho de tomate', 'Refrigerante em lata', 'Caixa para hambúrguer', 'Queijo', '']) expect(nomes(n)).toEqual([]);
    expect(nomes()).toEqual([]);
  });

  it('a busca que a pessoa escreve: todas as palavras, com ou sem acento, em qualquer ordem', () => {
    const achados = (busca: string) => procurarNaConab(CATALOGO, busca).map((p) => p.nome);
    expect(achados('oleo')).toEqual(['Óleo de soja']);
    expect(achados('PATINHO carne')).toEqual(['Carne bovina, patinho']);
    expect(achados('queijo')).toEqual(['Queijo mussarela, peça', 'Queijo prato']);
    expect([achados('  '), achados('gin')]).toEqual([[], []]);
  });
});
