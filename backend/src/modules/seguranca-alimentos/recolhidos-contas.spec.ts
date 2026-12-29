import {
  comprasDoRecolhido,
  compradoEm,
  etiquetasNaoUsar,
  faixaDosRecolhidos,
  leituraDita,
  marcaQueBate,
  marcasDoAviso,
  mesmoProduto,
  naLoja,
  outraVez,
  prepararAviso,
  prepararLista,
  situacaoDoRecolhido,
  sobraDaCompra,
  topoDoRecolhido,
  type AvisoGuardado,
  type CompraDoProduto,
  type ConferenciaDoLote,
  type ItemComprado,
  type RecolhidoNaLoja,
} from './recolhidos-contas';

// O QUE A ANVISA MANDOU RECOLHER × O QUE A LOJA COMPROU, pelos três recolhidos do protótipo no HOJE dele, e pelos casos de borda. Nenhum
// produto, marca, empresa ou processo daqui existe.

const HOJE = '2027-01-19';
const aviso = (produto: string, publicadoEm: string, o: Partial<AvisoGuardado> = {}): AvisoGuardado => ({
  processo: '1', produto, empresa: null, medida: 'Proibição: Recolhimento: Uso.', risco: null, publicadoEm, ...o,
});
const compra = (dia: string, quantidade: number, o: Partial<CompraDoProduto> = {}): CompraDoProduto => ({ dia, quantidade, marca: null, fornecedor: null, lotes: null, ...o });
const item = (id: string, nome: string, marcas: string[], compras: CompraDoProduto[], nomeComercial: string | null = null): ItemComprado => ({ id, produto: { nome, nomeComercial, marcas }, compras });
const cruzar = (avisos: AvisoGuardado[], itens: ItemComprado[], hoje = HOJE) => prepararLista(avisos)(itens, hoje);

describe('O cruzamento da lista com as compras', () => {
  const PIMENTA = aviso('PIMENTA-DO-REINO MOÍDA, MARCA SABOR DA SERRA', '2027-01-18', { processo: '10' });
  const OREGANO = aviso('Orégano, marca Campo Fino', '2026-12-16', { processo: '11' });
  const COCO = aviso('LEITE DE COCO MARCA PRAIA MANSA EMBALAGEM 200 ML LOTE A1', '2026-12-02', { processo: '12' });
  const pimenta = item('pimenta', 'Pimenta-do-reino moída', ['Sabor da Serra'], [compra('2026-12-08', 6), compra('2026-11-10', 6)]);
  const oregano = item('oregano', 'Orégano', [], [compra('2026-12-01', 4, { marca: 'Campo Fino' })]);
  const coco = item('coco', 'Leite de coco', ['Praia Mansa', 'Outra'], [compra('2026-09-22', 6)]);

  test('os três do protótipo: pelo cadastro, pela marca da compra e pela lista das marcas', () => {
    const r = cruzar([COCO, OREGANO, PIMENTA], [coco, oregano, pimenta, item('sal', 'Sal refinado', ['Sabor da Serra'], [compra('2026-12-08', 6)])]);
    expect(r.map((x) => [x.itemId, x.processo, x.marca, x.publicadoEm])).toEqual([
      ['pimenta', '10', 'Sabor da Serra', '2027-01-18'],
      ['oregano', '11', 'Campo Fino', '2026-12-16'],
      ['coco', '12', 'Praia Mansa', '2026-12-02'],
    ]);
  });

  test('só o produto não avisa, nem só a marca', () => {
    expect(cruzar([OREGANO], [item('a', 'Orégano', ['Outra Marca'], [compra('2026-12-01', 4)])])).toEqual([]);
    expect(cruzar([OREGANO], [item('a', 'Orégano', [], [compra('2026-12-01', 4)])])).toEqual([]);
    expect(cruzar([OREGANO], [item('a', 'Manjericão', ['Campo Fino'], [compra('2026-12-01', 4)])])).toEqual([]);
  });

  test('a marca que veio na compra manda mais que a do cadastro', () => {
    const daOutra = item('a', 'Orégano', ['Campo Fino'], [compra('2026-12-01', 4, { marca: 'Outra Marca' })]);
    expect(cruzar([OREGANO], [daOutra])).toEqual([]);
    const dasDuas = item('a', 'Orégano', ['Campo Fino', 'Outra Marca'], [compra('2026-11-01', 4, { marca: 'Outra Marca' }), compra('2026-12-01', 2, { marca: 'campo  FINO' })]);
    expect(cruzar([OREGANO], [dasDuas]).map((x) => x.itemId)).toEqual(['a']);
  });

  test('a marca escrita só no nome do produto também bate', () => {
    expect(cruzar([OREGANO], [item('a', 'Orégano Campo Fino 100 g', [], [compra('2026-12-01', 4)])]).map((x) => x.marca)).toEqual(['Campo Fino']);
    expect(cruzar([OREGANO], [item('a', 'Tempero verde', [], [compra('2026-12-01', 4)], 'Orégano desidratado Campo Fino')]).map((x) => x.marca)).toEqual(['Campo Fino']);
  });

  test('sem a marca escrita, vale o nome da empresa; com a marca escrita, a empresa não decide', () => {
    const semMarca = aviso('MOLHO DE TOMATE TRADICIONAL 340 G', '2027-01-10', { empresa: 'CAMPO FINO ALIMENTOS LTDA' });
    const molho = item('m', 'Molho de tomate', ['Campo Fino'], [compra('2026-12-20', 10)]);
    expect(cruzar([semMarca], [molho])).toHaveLength(1);
    expect(cruzar([{ ...semMarca, produto: 'MOLHO DE TOMATE MARCA OUTRA COISA' }], [molho])).toEqual([]);
  });

  test('a compra velha, e a que veio muito depois do recolhimento, não contam', () => {
    const com = (...dias: string[]) => cruzar([OREGANO], [item('a', 'Orégano', ['Campo Fino'], dias.map((d) => compra(d, 1)))]).length;
    expect(com('2026-01-18')).toBe(0);
    expect(com('2026-01-19')).toBe(1);
    // O aviso é de 16/12/2026: dois meses depois ainda conta; mais que isso, é mercadoria nova.
    expect(prepararLista([OREGANO])([item('a', 'Orégano', ['Campo Fino'], [compra('2027-02-14', 1)])], '2027-03-01')).toHaveLength(1);
    expect(prepararLista([OREGANO])([item('a', 'Orégano', ['Campo Fino'], [compra('2027-02-15', 1)])], '2027-03-01')).toHaveLength(0);
  });

  test('dois recolhimentos do mesmo produto são dois avisos; vários textos do mesmo processo, um só', () => {
    const r = cruzar(
      [
        OREGANO,
        aviso('ORÉGANO GRANEL, MARCA CAMPO FINO', '2027-01-05', { processo: '99' }),
        aviso('ORÉGANO 10 G, MARCA CAMPO FINO', '2026-12-20', { processo: '11', medida: 'mais nova' }),
        aviso('ORÉGANO 5 KG, MARCA CAMPO FINO', '2026-12-01', { processo: '11' }),
      ],
      [oregano],
    );
    expect(r.map((x) => [x.processo, x.publicadoEm, x.textos.length, x.medida])).toEqual([
      ['99', '2027-01-05', 1, 'Proibição: Recolhimento: Uso.'],
      ['11', '2026-12-20', 3, 'mais nova'],
    ]);
    expect(r[1].textos[0]).toBe('ORÉGANO 10 G, MARCA CAMPO FINO');
  });

  test('o aviso leva o nome da empresa da publicação mais nova', () => {
    const r = cruzar([{ ...OREGANO, empresa: 'Primeira' }, aviso('ORÉGANO 10 G, MARCA CAMPO FINO', '2026-12-20', { processo: '11', empresa: 'Segunda' })], [oregano]);
    expect(r.map((x) => x.empresa)).toEqual(['Segunda']);
  });

  test('as compras do aviso guardado são as da marca, por qualquer um dos textos, e não somem com o tempo', () => {
    const guardado = { textos: ['ORÉGANO 5 KG, MARCA CAMPO FINO', 'MANJERICÃO, MARCA OUTRA HORTA'], empresa: null, publicadoEm: '2026-12-16' };
    const compras = [
      compra('2026-12-01', 4, { marca: 'Campo Fino' }), compra('2026-11-20', 1, { marca: 'Terceira' }), compra('2026-02-01', 2, { marca: 'campo fino' }),
      compra('2025-12-01', 2, { marca: 'Campo Fino' }), compra('2027-03-01', 2, { marca: 'Campo Fino' }),
    ];
    const dias = (nome: string, achadoEm: string) => comprasDoRecolhido(guardado, { nome, nomeComercial: null, marcas: [] }, compras, achadoEm).map((c) => c.dia);
    // A de mais de um ano antes do aviso e a que veio meses depois dele não são a mercadoria recolhida.
    expect(dias('Orégano', '2026-12-17')).toEqual(['2026-02-01', '2026-12-01']);
    expect(dias('Manjericão', '2026-12-17')).toEqual([]);
    expect(comprasDoRecolhido({ ...guardado, textos: [] }, { nome: 'Orégano', nomeComercial: null, marcas: [] }, compras, '2026-12-17')).toEqual([]);
    // A mesma compra que bate com dois textos aparece uma vez só.
    const dois = { ...guardado, textos: ['ORÉGANO 5 KG, MARCA CAMPO FINO', 'ORÉGANO 10 G, MARCA CAMPO FINO'] };
    expect(comprasDoRecolhido(dois, { nome: 'Orégano', nomeComercial: null, marcas: [] }, compras, '2026-12-17')).toHaveLength(2);
  });

  test('o texto que fala da marca inteira pega todo produto dela', () => {
    const todos = aviso('TODOS OS SUPLEMENTOS DA MARCA CAMPO FINO', '2027-01-10');
    expect(cruzar([todos], [item('a', 'Proteína em pó', ['Campo Fino'], [compra('2026-12-20', 1)])])).toHaveLength(1);
    expect(cruzar([todos], [item('a', 'Proteína em pó', ['Outra'], [compra('2026-12-20', 1)])])).toEqual([]);
    // "Todos os lotes" de um produto continua sendo de um produto.
    const lotes = aviso('TODOS OS LOTES DE ORÉGANO DA MARCA CAMPO FINO', '2027-01-10');
    expect(cruzar([lotes], [item('a', 'Páprica', ['Campo Fino'], [compra('2026-12-20', 1)])])).toEqual([]);
    expect(cruzar([lotes], [oregano])).toHaveLength(1);
  });
});

describe('A marca e o produto no texto', () => {
  test('a marca é o que vem depois da palavra, até o que não é mais dela', () => {
    const casos: [string, string[]][] = [
      ['PIMENTA, MARCA SABOR DA SERRA', ['SABOR DA SERRA']],
      ['Biscoito marca: "Alfa Beta", 200 g', ['Alfa Beta']],
      ['MOLHO MARCA ALFA SABOR PICANTE LOTE 12', ['ALFA']],
      ['ALECRIM 25 G MARCA ALFA 25 G', ['ALFA']],
      ['QUEIJOS DAS MARCAS ALFA E BETA', ['ALFA E BETA', 'ALFA', 'BETA']],
      ['ALECRIM MARCA FLOR E SAL', ['FLOR E SAL']],
      ['MARCA ALFA - PEITO DE FRANGO CONGELADO', ['ALFA']],
      ['PEITO DE FRANGO MARCA BOM SABOR', ['BOM SABOR']],
      ['ARROZ MARCA DO VALE VAL. 10/2027', ['DO VALE']],
      ['LEITE DE COCO MARCA PRAIA MANSA EMBALAGEM 200 ML', ['PRAIA MANSA']],
      ['ALECRIM SEM NADA', []],
      ['PRODUTO DE MARCANTE SABOR', []],
    ];
    for (const [t, m] of casos) expect([t, marcasDoAviso(t)]).toEqual([t, m]);
  });

  test('o mesmo produto: o que distingue um dos dois está no outro', () => {
    const igual = (texto: string, nome: string, comercial: string | null = null) => mesmoProduto(prepararAviso(aviso(texto, HOJE)), { nome, nomeComercial: comercial, marcas: [] }, 'Alfa');
    expect(igual('PIMENTA DO REINO EM PÓ, MARCA ALFA', 'Pimenta-do-reino moída')).toBe(true);
    expect(igual('QUEIJO MUÇARELA FATIADO MARCA ALFA', 'Mussarela')).toBe(true); // o cadastro diz menos, e na dúvida a pessoa confere
    expect(igual('QUEIJO MUÇARELA FATIADO MARCA ALFA', 'Queijo mussarela')).toBe(true);
    expect(igual('QUEIJO MUÇARELA FATIADO MARCA ALFA', 'Queijo prato')).toBe(false);
    expect(igual('MARCA ALFA - PEITO DE FRANGO CONGELADO', 'Peito de frango')).toBe(true);
    expect(igual('MARCA ALFA - PEITO DE FRANGO CONGELADO', 'Coxa de frango')).toBe(false);
    expect(igual('PÃES DE HAMBÚRGUER MARCA ALFA', 'Pão de hambúrguer')).toBe(true);
    expect(igual('HAMBÚRGUERES BOVINOS MARCA ALFA', 'Hambúrguer bovino')).toBe(true);
    expect(igual('AMENDOINS E CEREAIS MATINAIS MARCA ALFA', 'Cereal matinal')).toBe(true);
    expect(igual('VINAGRES MARCA ALFA', 'Vinagre')).toBe(true);
    expect(igual('LEITE DE COCO MARCA ALFA', 'Leite integral')).toBe(false);
    expect(igual('CREME DE LEITE MARCA ALFA', 'Creme', 'Creme de leite 17%')).toBe(true);
    expect(igual('PRODUTOS DA MARCA ALFA', 'Qualquer coisa')).toBe(true);
  });

  test('a marca de uma letra só não bate com nada, e a mais comprida do cadastro bate com a do texto', () => {
    const a = prepararAviso(aviso('ORÉGANO, MARCA CAMPO FINO', HOJE));
    const p = (marcas: string[]) => ({ nome: 'Orégano', nomeComercial: null, marcas });
    expect(marcaQueBate(a, p(['O']), null)).toBeNull();
    expect(marcaQueBate(a, p(['Campo Fino Gourmet']), null)).toBe('Campo Fino Gourmet');
    expect(marcaQueBate(a, p(['Fino']), null)).toBe('Fino'); // parte da marca: na dúvida, avisa
    expect(marcaQueBate(a, p(['Campofino']), null)).toBeNull();
  });
});

describe('O que sobra e a situação', () => {
  const com = (...sobras: number[]) => compra('2026-12-08', 6, { lotes: sobras.map((sobra) => ({ codigo: null, sobra })) });

  test('com o lote no sistema, a conta é a dele; sem o lote, diz que não sabe', () => {
    expect(sobraDaCompra([com(0), com(3)], 40)).toEqual({ quanto: 3, ate: null });
    expect(sobraDaCompra([com(0), com(-1)], 40)).toEqual({ quanto: 0, ate: null });
    expect(sobraDaCompra([com(0.1, 0.2)], 40)).toEqual({ quanto: 0.3, ate: null });
    expect(sobraDaCompra([com(3), compra('2026-12-20', 6)], 40)).toEqual({ quanto: null, ate: 12 });
    expect(sobraDaCompra([compra('2026-12-20', 6)], 2)).toEqual({ quanto: null, ate: 2 });
    expect(sobraDaCompra([compra('2026-12-20', 6)], 0)).toEqual({ quanto: 0, ate: null });
    expect(sobraDaCompra([compra('2026-12-20', 6)], -4)).toEqual({ quanto: 0, ate: null });
    expect([naLoja({ quanto: 3, ate: null }, 'pote'), naLoja({ quanto: 1, ate: null }, 'pote'), naLoja({ quanto: 0, ate: null }, 'pote'), naLoja({ quanto: null, ate: 2.5 }, 'kg')]).toEqual([
      'Sobram 3 potes', 'Sobra 1 pote', 'Não sobrou', 'Até 2,5 kg',
    ]);
    expect(compradoEm([{ dia: '2026-11-10' }, { dia: '2026-12-08' }, { dia: '2026-12-08' }])).toBe('Comprado em 10/11 e 08/12');
  });

  const conferencia = (o: Partial<ConferenciaDoLote> = {}): ConferenciaDoLote => ({ resposta: 'outro', lote: 'CF-2211', quem: 'Marina', dia: '2026-12-16', publicadoEm: '2026-12-16', ...o });
  const situacao = (c: ConferenciaDoLote | null, sobra: number | null, publicadoEm = '2026-12-16', dias = ['2026-12-01']) =>
    situacaoDoRecolhido({ conferencia: c, publicadoEm, compras: dias.map((dia) => ({ dia })), sobra: sobra === null ? { quanto: null, ate: 5 } : { quanto: sobra, ate: null } });

  test('as situações do protótipo, e o lote recolhido ou ilegível que continua separado', () => {
    expect(situacao(null, 3)).toBe('confira');
    expect(situacao(null, null)).toBe('confira');
    expect(situacao(conferencia(), 3)).toBe('outro');
    expect(situacao(null, 0)).toBe('acabou');
    expect(situacao(conferencia({ resposta: 'recolhido' }), 3)).toBe('separado');
    expect(situacao(conferencia({ resposta: 'ilegivel' }), 0)).toBe('separado');
  });

  test('a conferência vale para o que a pessoa viu: publicou de novo ou chegou mais, confere outra vez', () => {
    expect(situacao(conferencia(), 3, '2026-12-17')).toBe('confira');
    expect(outraVez(conferencia(), '2026-12-17', [])).toBe('publicou');
    expect(situacao(conferencia(), 3, '2026-12-16', ['2026-12-01', '2026-12-17'])).toBe('confira');
    expect(outraVez(conferencia(), '2026-12-16', [{ dia: '2026-12-17' }])).toBe('chegou');
    expect(situacao(conferencia(), 3, '2026-12-16', ['2026-12-16'])).toBe('outro');
    expect(outraVez(conferencia(), '2026-12-16', [{ dia: '2026-12-16' }])).toBeNull();
    expect(outraVez(null, '2026-12-16', [])).toBeNull();
  });

  test('uma etiqueta por unidade que sobra; do que se pesa, uma', () => {
    expect([etiquetasNaoUsar({ quanto: 3, ate: null }, 'pote'), etiquetasNaoUsar({ quanto: 2.4, ate: null }, 'un'), etiquetasNaoUsar({ quanto: 2.4, ate: null }, 'kg')]).toEqual([3, 3, 1]);
    expect([etiquetasNaoUsar({ quanto: null, ate: 500 }, 'un'), etiquetasNaoUsar({ quanto: 0, ate: null }, 'un')]).toEqual([30, 1]);
  });

  const naTela = (o: Partial<RecolhidoNaLoja> = {}): RecolhidoNaLoja => ({
    nome: 'Pimenta-do-reino moída', marca: 'Sabor da Serra', unidade: 'pote', situacao: 'confira', sobra: { quanto: 3, ate: null }, conferencia: null, outraVez: null, ...o,
  });
  test('a faixa e o topo dizem o que o sistema sabe', () => {
    expect(faixaDosRecolhidos([naTela(), naTela({ situacao: 'outro' })])).toEqual({
      tom: 'crit', titulo: 'Separe: pimenta-do-reino moída Sabor da Serra', texto: 'O sistema diz que sobram 3 potes. A lista da Anvisa não traz o lote: confira na embalagem.',
    });
    expect(faixaDosRecolhidos([naTela({ situacao: 'acabou' })])).toBeNull();
    expect(faixaDosRecolhidos([naTela(), naTela({ nome: 'Orégano Campo Fino', marca: 'Campo Fino' })])).toEqual({
      tom: 'crit', titulo: 'Separe 2 produtos', texto: 'Pimenta-do-reino moída Sabor da Serra e orégano Campo Fino. A lista da Anvisa não traz o lote: confira na embalagem.',
    });
    expect(faixaDosRecolhidos([naTela({ sobra: { quanto: null, ate: 12 } })])?.texto).toBe('O estoque tem até 12 potes, e o sistema não separa por lote. A lista da Anvisa não traz o lote: confira na embalagem.');
    expect(topoDoRecolhido(naTela())).toEqual({ tom: 'crit', titulo: 'Separe 3 potes e confira o lote', texto: 'Até lá, ninguém usa.' });
    expect(topoDoRecolhido(naTela({ sobra: { quanto: null, ate: 12 }, outraVez: 'chegou' }))).toEqual({
      tom: 'crit', titulo: 'Separe o que tiver e confira o lote', texto: 'Chegou mais depois da última conferência. Até lá, ninguém usa.',
    });
    expect(topoDoRecolhido(naTela({ situacao: 'outro', conferencia: conferencia() }))).toEqual({ tom: 'ok', titulo: 'O seu lote não está na lista', texto: 'Conferido por Marina em 16/12/2026.' });
    expect(topoDoRecolhido(naTela({ situacao: 'separado', conferencia: conferencia({ resposta: 'recolhido' }) }))).toEqual({
      tom: 'warn', titulo: 'Separado: é um dos lotes recolhidos', texto: 'Conferido por Marina em 16/12/2026. O destino quem diz é o fabricante.',
    });
    expect(topoDoRecolhido(naTela({ situacao: 'acabou' })).titulo).toBe('Já tinha acabado');
  });
});

describe('A última leitura', () => {
  const hoje7 = { dia: HOJE, hora: '07:00' };
  const ontem7 = { dia: '2027-01-18', hora: '07:00' };

  test('"nada recolhido" só com a lista de hoje lida', () => {
    expect(leituraDita({ leuEm: hoje7, tentouEm: hoje7, falhou: false }, 0, HOJE)).toEqual({
      emDia: true, tom: 'ok', titulo: 'Nada do que a loja comprou foi recolhido', texto: 'Li a lista da Anvisa hoje, às 07:00. Volto a ler amanhã.',
    });
    expect(leituraDita({ leuEm: ontem7, tentouEm: hoje7, falhou: true }, 1, HOJE)).toEqual({
      emDia: false, tom: 'warn', titulo: 'A lista da Anvisa não abriu hoje', texto: 'A última leitura foi ontem, às 07:00, e tinha 1 aviso para você.',
    });
    for (const l of [
      { leuEm: null, tentouEm: null, falhou: false },
      { leuEm: null, tentouEm: hoje7, falhou: true },
      { leuEm: ontem7, tentouEm: ontem7, falhou: false },
      { leuEm: ontem7, tentouEm: hoje7, falhou: true },
      { leuEm: { dia: '2026-12-30', hora: '07:00' }, tentouEm: hoje7, falhou: true },
    ]) {
      const d = leituraDita(l, 0, HOJE);
      expect(d.emDia).toBe(false);
      expect(d.titulo).not.toMatch(/nada/i);
    }
  });

  test('lendo agora, por comparar ou desligada: nenhuma delas diz "nada", e a última leitura continua à mostra', () => {
    const l = { leuEm: ontem7, tentouEm: hoje7, falhou: false };
    const daUltima = 'A última leitura foi ontem, às 07:00, e tinha 1 aviso para você.';
    expect(leituraDita({ ...l, lendo: true }, 1, HOJE)).toEqual({ emDia: false, tom: 'info', titulo: 'Lendo a lista da Anvisa', texto: `Leva mais ou menos um minuto. ${daUltima}` });
    expect(leituraDita({ ...l, porComparar: true }, 1, HOJE)).toEqual({
      emDia: false, tom: 'info', titulo: 'A lista ainda não foi comparada com as suas compras', texto: `${daUltima} Eu comparo de novo na próxima hora.`,
    });
    // Desligada vence tudo, também a lista de hoje.
    expect(leituraDita({ leuEm: hoje7, tentouEm: hoje7, falhou: false, desligada: true, lendo: true }, 0, HOJE)).toEqual({
      emDia: false, tom: 'info', titulo: 'A leitura da lista da Anvisa está desligada',
      texto: 'A última leitura foi hoje, às 07:00, e não tinha nada que a loja comprou. Quem liga é o presidente, em Configurações › Cozinha e alimentos.',
    });
    expect(leituraDita({ leuEm: null, tentouEm: null, falhou: false, desligada: true }, 0, HOJE).texto).toBe('Quem liga é o presidente, em Configurações › Cozinha e alimentos.');
    expect(leituraDita({ leuEm: null, tentouEm: hoje7, falhou: false, lendo: true }, 0, HOJE).texto).toBe('Leva mais ou menos um minuto.');
  });

  test('a leitura velha diz o dia dela', () => {
    expect(leituraDita({ leuEm: { dia: '2026-12-30', hora: '07:05' }, tentouEm: hoje7, falhou: true }, 0, HOJE).texto).toBe('A última leitura foi em 30/12/2026, às 07:05, e não tinha nada que a loja comprou.');
    expect(leituraDita({ leuEm: ontem7, tentouEm: ontem7, falhou: false }, 2, HOJE)).toMatchObject({ titulo: 'A lista de hoje ainda não foi lida', texto: 'A última leitura foi ontem, às 07:00, e tinha 2 avisos para você.' });
  });
});
