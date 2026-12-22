import {
  ACOES,
  ACOES_DE_PIN,
  REGEM_SEM_QUAL,
  TEXTOS_DAS_ACOES,
  apresentacaoDoPreco,
  canaisComOPreco,
  conferirAcao,
  lerCanalDoPreco,
  ondeOPreco,
  ondeOPrecoFicou,
  paresDaMudanca,
  paresGravados,
  precoDaAcao,
  precosEOnde,
  precosPedidos,
  reaisDaAcao,
  resolverCanaisDoPreco,
  resolverPrecoPedido,
  resumoDoPreco,
  sigaDaAcao,
  type MudancaDePreco,
} from './mister-acoes';

// M6j, lote 8: o preço de um produto por canal, com o PIN pelo link.

const base: MudancaDePreco = {
  nome: 'X-Bacon',
  para: 39.9,
  canais: [{ canal: 'ifood', de: 36.9 }],
  temPromocao: false,
  promocao: null,
  todasAsLojas: false,
};

describe('Mister · ações (lote 8) — o preço por canal', () => {
  it('é de PIN, pela permissão da rota e com "Ver valores em R$"', () => {
    expect(ACOES_DE_PIN).toContain('mudar_preco');
    expect(ACOES.mudar_preco).toMatchObject({ nivel: 'pin', permissao: 'loja', prazoMin: 15, pedeVerValores: true });
    expect(sigaDaAcao('mudar_preco')).toContain('Abrir no Regem');
    expect(sigaDaAcao('mudar_preco')).toContain('nunca peça o PIN na conversa');
    expect(sigaDaAcao('pausar_canal')).toContain('Autorizar');
  });

  it('o preço da IA: só número, maior que zero, no teto e em centavos (V109)', () => {
    expect(precoDaAcao(39.9)).toBe(39.9);
    expect(precoDaAcao(0.01)).toBe(0.01);
    expect(precoDaAcao(999999.99)).toBe(999999.99);
    for (const ruim of [0, -1, 1000000, 39.999, Number.NaN, Number.POSITIVE_INFINITY, '39,90', '39.9', null, undefined, true, {}]) expect(precoDaAcao(ruim)).toBeNull();
  });

  it('pede o produto, o canal e o preço final; o canal nunca se supõe', () => {
    expect(conferirAcao('mudar_preco', { produto: 'X-Bacon', canais: ['ifood', '99'], precoNovo: 39.9 })).toEqual({
      parametros: { acao: 'mudar_preco', produto: 'X-Bacon', canais: ['ifood', '99food'], precoNovo: 39.9 },
      resumo: 'Mudar o preço de "X-Bacon" para R$ 39,90 no iFood e na 99.',
    });
    // Mig 609 (achados 1, 6 e 8): o cardápio digital tem preço próprio — o canal "cardapio" não é mais o mesmo do balcão.
    expect(conferirAcao('mudar_preco', { produto: 'X-Bacon', canais: ['cardapio'], precoNovo: 20 })).toMatchObject({ parametros: { canais: ['cardapio'] } });
    expect(conferirAcao('mudar_preco', { produto: 'X-Bacon', canais: ['balcao'], precoNovo: 20 })).toMatchObject({ parametros: { canais: ['regem'] } });
    expect(conferirAcao('mudar_preco', { produto: 'X-Bacon', canais: ['regem'], precoNovo: 20 })).toMatchObject({ parametros: { canais: [REGEM_SEM_QUAL] } });
    for (const en of [
      { canais: ['ifood'], precoNovo: 10 },
      { produto: 'X-Bacon', precoNovo: 10 },
      { produto: 'X-Bacon', canais: [], precoNovo: 10 },
      { produto: 'X-Bacon', canais: ['rappi'], precoNovo: 10 },
      { produto: 'X-Bacon', canais: ['ifood'] },
      { produto: 'X-Bacon', canais: ['ifood'], precoNovo: '39,90' },
      { produto: 'X-Bacon', canais: ['ifood'], precoNovo: -5 },
    ])
      expect(conferirAcao('mudar_preco', en)).toHaveProperty('erro');
  });

  it('o resumo diz o preço de hoje e avisa do salto, da promoção e das outras lojas', () => {
    expect(resumoDoPreco(base)).toBe('Mudar o preço de "X-Bacon" para R$ 39,90 no iFood (hoje R$ 36,90).');
    expect(resumoDoPreco({ ...base, para: 369 })).toContain('Atenção: é o dobro ou mais do preço de hoje.');
    expect(resumoDoPreco({ ...base, para: 3.69 })).toContain('Atenção: é a metade ou menos do preço de hoje.');
    // A promoção é do Regem: no iFood ela não entra na conta.
    expect(resumoDoPreco({ ...base, temPromocao: true, promocao: 29.9 })).not.toContain('promoção');
    expect(resumoDoPreco({ ...base, canais: [{ canal: 'regem', de: 36.9 }], temPromocao: true, promocao: 29.9 })).toContain(
      'Ele está em promoção por R$ 29,90: no cardápio digital o cliente continua pagando a promoção.',
    );
    expect(resumoDoPreco({ ...base, todasAsLojas: true })).toContain('vale em todas as lojas');
  });

  it('sem poder ver valores, nenhum preço de hoje aparece', () => {
    const oculto: MudancaDePreco = { ...base, canais: [{ canal: 'regem', de: null }], temPromocao: true, promocao: null };
    const r = resumoDoPreco(oculto);
    expect(r).not.toContain('hoje');
    expect(r).not.toContain('36,90');
    expect(r).toContain('Ele está em promoção: no cardápio digital');
    expect(apresentacaoDoPreco(oculto).itens[0]).toBe('No balcão (Regem): passa a R$ 39,90.');
  });

  it('a página mostra o de → para de cada canal', () => {
    const m: MudancaDePreco = { ...base, canais: [{ canal: 'ifood', de: 36.9 }, { canal: '99food', de: 37.9 }] };
    expect(apresentacaoDoPreco(m)).toEqual({
      titulo: 'Mudar o preço de "X-Bacon"?',
      detalhe: null,
      valor: 39.9,
      botao: 'Autorizar a mudança',
      itens: ['No iFood: de R$ 36,90 para R$ 39,90.', 'Na 99: de R$ 37,90 para R$ 39,90.'],
    });
  });

  it('o efeito se confere em centavos, canal a canal', () => {
    const gravado = { precoVenda: '39.9', precoIfood: '39.90', preco99: null };
    expect(canaisComOPreco(gravado, ['regem', 'ifood', '99food'], 39.9)).toEqual(['regem', 'ifood']);
    expect(canaisComOPreco({ precoVenda: '39.91' }, ['regem'], 39.9)).toEqual([]);
    expect(reaisDaAcao(1234.5)).toBe('R$ 1.234,50');
  });
});

// Mig 609 (achados 1, 6 e 8 da revisão de 22/12/2026): no Regem há dois preços — o do balcão ('regem', `preco_venda`) e o do
// cardápio digital ('cardapio', `preco_cardapio`; em branco = segue o balcão). O "no Regem" sem dizer qual o servidor resolve.
describe('Mister · o preço no balcão e no cardápio digital (mig 609)', () => {
  const doBalcao = (temPrecoNoCardapio: boolean, precoNoCardapio: number | null = null): MudancaDePreco => ({
    ...base,
    canais: [{ canal: 'regem', de: 30 }],
    temPrecoNoCardapio,
    precoNoCardapio,
  });
  const doCardapio = (temPrecoNoCardapio: boolean): MudancaDePreco => ({
    ...base,
    canais: [{ canal: 'cardapio', de: temPrecoNoCardapio ? 34.9 : 30 }],
    temPrecoNoCardapio,
    precoNoCardapio: temPrecoNoCardapio ? 34.9 : null,
  });

  it('o canal como a pessoa diz: cardápio digital, balcão, "no Regem" sem dizer qual, iFood e 99', () => {
    for (const t of ['cardapio', 'Cardápio digital', 'cardapio online', 'CARDÁPIO DIGITAL', 'regem cardapio']) expect(lerCanalDoPreco(t)).toBe('cardapio');
    for (const t of ['balcao', 'Balcão', 'pdv', 'loja', 'regem balcao']) expect(lerCanalDoPreco(t)).toBe('regem');
    expect(lerCanalDoPreco('regem')).toBe(REGEM_SEM_QUAL);
    expect(lerCanalDoPreco('Regem')).toBe(REGEM_SEM_QUAL);
    expect(lerCanalDoPreco('ifood')).toBe('ifood');
    for (const t of ['99', '99food', 'food99']) expect(lerCanalDoPreco(t)).toBe('99food');
    for (const t of ['rappi', '', null, undefined, 'cardapio fisico']) expect(lerCanalDoPreco(t)).toBeNull();
    expect(ondeOPreco(['regem', 'cardapio', 'ifood'])).toBe('no balcão (Regem), no cardápio digital e no iFood');
    expect(ondeOPreco([REGEM_SEM_QUAL])).toBe('no Regem');
  });

  it('"no Regem" sem dizer qual: com o cardápio em branco é o balcão; com preço próprio no cardápio, nada é proposto — a IA pergunta', () => {
    expect(resolverCanaisDoPreco([REGEM_SEM_QUAL], false, 'X-Bacon')).toEqual({ canais: ['regem'] });
    expect(resolverCanaisDoPreco([REGEM_SEM_QUAL, 'ifood'], false, 'X-Bacon')).toEqual({ canais: ['regem', 'ifood'] });
    const ambiguo = resolverCanaisDoPreco([REGEM_SEM_QUAL], true, 'X-Bacon');
    expect(ambiguo).toEqual({ erro: TEXTOS_DAS_ACOES.precoQualNoRegem('X-Bacon') });
    // A pergunta diz os dois preços e os canais certos para a proposta de novo — sem R$ (a recusa não é origem de valor, V132).
    const erro = (ambiguo as { erro: string }).erro;
    expect(erro).toContain('o do balcão, o do cardápio digital ou os dois');
    expect(erro).toContain('balcao, cardapio');
    expect(erro).not.toMatch(/R\$/);
    expect(resolverCanaisDoPreco([REGEM_SEM_QUAL, 'ifood'], true, 'X-Bacon')).toHaveProperty('erro');
    // Dito qual, vale: o balcão, o cardápio ou os dois ("regem" junto do cardápio é o balcão).
    expect(resolverCanaisDoPreco(['regem'], true, 'X-Bacon')).toEqual({ canais: ['regem'] });
    expect(resolverCanaisDoPreco(['cardapio'], true, 'X-Bacon')).toEqual({ canais: ['cardapio'] });
    expect(resolverCanaisDoPreco([REGEM_SEM_QUAL, 'cardapio'], true, 'X-Bacon')).toEqual({ canais: ['regem', 'cardapio'] });
    expect(resolverCanaisDoPreco(['regem', 'cardapio'], false, 'X-Bacon')).toEqual({ canais: ['regem', 'cardapio'] });
  });

  it('o balcão com o cardápio em branco: a proposta, a página do PIN e a confirmação dizem que o cardápio segue junto', () => {
    const m = doBalcao(false);
    const nota = 'O cardápio digital segue o balcão (está em branco lá) e passa junto a R$ 39,90.';
    expect(resumoDoPreco(m)).toBe(`Mudar o preço de "X-Bacon" para R$ 39,90 no balcão (Regem) (hoje R$ 30,00). ${nota}`);
    expect(apresentacaoDoPreco(m).itens).toEqual(['No balcão (Regem): de R$ 30,00 para R$ 39,90.', nota]);
    expect(TEXTOS_DAS_ACOES.precoFeito('X-Bacon', 'R$ 39,90', ondeOPrecoFicou(['regem'], true), false)).toBe(
      '"X-Bacon" agora custa R$ 39,90 no balcão (Regem) e no cardápio digital, que segue o balcão.',
    );
  });

  it('o balcão com preço próprio no cardápio: muda só o balcão, e os três textos dizem que o cardápio fica', () => {
    const m = doBalcao(true, 34.9);
    expect(resumoDoPreco(m)).toContain('no balcão (Regem) (hoje R$ 30,00). Muda só o preço no balcão. O cardápio digital tem preço próprio (R$ 34,90) e continua como está');
    expect(resumoDoPreco(m)).not.toContain('segue');
    expect(apresentacaoDoPreco(m).itens[0]).toBe('No balcão (Regem): de R$ 30,00 para R$ 39,90.');
    expect(apresentacaoDoPreco(m).itens[1]).toContain('Muda só o preço no balcão.');
    expect(ondeOPrecoFicou(['regem'], false)).toBe('no balcão (Regem)');
    // Sem ver valores, o preço do cardápio não aparece.
    expect(resumoDoPreco({ ...doBalcao(true, null), canais: [{ canal: 'regem', de: null }] })).toContain('O cardápio digital tem preço próprio e continua como está');
  });

  it('o cardápio digital: com e sem preço próprio, e a confirmação', () => {
    expect(resumoDoPreco(doCardapio(true))).toBe(
      'Mudar o preço de "X-Bacon" para R$ 39,90 no cardápio digital (hoje R$ 34,90). Muda só o preço no cardápio digital: o do balcão continua como está.',
    );
    expect(apresentacaoDoPreco(doCardapio(true)).itens[0]).toBe('No cardápio digital: de R$ 34,90 para R$ 39,90.');
    expect(resumoDoPreco(doCardapio(false))).toBe(
      'Mudar o preço de "X-Bacon" para R$ 39,90 no cardápio digital (hoje R$ 30,00). Hoje o cardápio digital segue o balcão: ele passa a ter preço próprio, e o do balcão continua como está.',
    );
    expect(TEXTOS_DAS_ACOES.precoFeito('X-Bacon', 'R$ 39,90', ondeOPrecoFicou(['cardapio'], false), false)).toBe('"X-Bacon" agora custa R$ 39,90 no cardápio digital.');
    expect(TEXTOS_DAS_ACOES.precoIgual('X-Bacon', 'R$ 39,90', ondeOPreco(['cardapio']))).toBe('"X-Bacon" já custa R$ 39,90 no cardápio digital. Nada muda.');
  });

  it('os dois: o balcão e o cardápio na mesma proposta, sem a nota de "só um"', () => {
    const m: MudancaDePreco = { ...base, canais: [{ canal: 'regem', de: 30 }, { canal: 'cardapio', de: 34.9 }], temPrecoNoCardapio: true, precoNoCardapio: 34.9 };
    expect(resumoDoPreco(m)).toBe('Mudar o preço de "X-Bacon" para R$ 39,90 no balcão (Regem) (hoje R$ 30,00) e no cardápio digital (hoje R$ 34,90).');
    expect(ondeOPrecoFicou(['regem', 'cardapio'], false)).toBe('no balcão (Regem) e no cardápio digital');
    expect(ondeOPrecoFicou(['regem', 'cardapio'], true)).toBe('no balcão (Regem) e no cardápio digital');
  });

  it('a promoção vale só no cardápio digital: a nota sai quando o preço dele muda', () => {
    const promo = { temPromocao: true, promocao: 29.9 };
    const aviso = 'no cardápio digital o cliente continua pagando a promoção';
    expect(resumoDoPreco({ ...doCardapio(true), ...promo })).toContain(aviso);
    expect(resumoDoPreco({ ...doBalcao(false), ...promo })).toContain(aviso);
    // O balcão muda e o cardápio, com preço próprio, fica: a promoção não está no que muda.
    expect(resumoDoPreco({ ...doBalcao(true, 34.9), ...promo })).not.toContain(aviso);
  });

  it('o efeito do cardápio digital se confere pelo que o cliente paga: o próprio, ou o do balcão quando em branco', () => {
    expect(canaisComOPreco({ precoVenda: '30.00', precoCardapio: null }, ['cardapio'], 30)).toEqual(['cardapio']);
    expect(canaisComOPreco({ precoVenda: '30.00', precoCardapio: '34.90' }, ['cardapio'], 30)).toEqual([]);
    expect(canaisComOPreco({ precoVenda: '30.00', precoCardapio: '34.90' }, ['regem', 'cardapio'], 34.9)).toEqual(['cardapio']);
  });
});

describe('Mister · um preço diferente em cada canal numa proposta só (2ª revisão de 22/12/2026, achado 4)', () => {
  const ler = (en: Record<string, unknown>) => conferirAcao('mudar_preco', { acao: 'mudar_preco', produto: 'X-Burguer', ...en });
  // "Muda o X-Burguer para 30 no balcão e 35 no cardápio": o caso que motivou a frente.
  const pares: MudancaDePreco = {
    ...base,
    nome: 'X-Burguer',
    para: 30,
    canais: [
      { canal: 'regem', de: 29.9, para: 30 },
      { canal: 'cardapio', de: 29.9, para: 35 },
    ],
    temPrecoNoCardapio: false,
    precoNoCardapio: null,
  };

  it('a IA manda os pares em precos: um canal e o preço de cada, lidos pela mesma conferência dos canais', () => {
    expect(ler({ precos: [{ canal: 'cardapio digital', precoNovo: 35 }, { canal: 'balcao', precoNovo: 30 }] })).toEqual({
      parametros: {
        acao: 'mudar_preco',
        produto: 'X-Burguer',
        canais: ['regem', 'cardapio'],
        precoNovo: 30,
        precos: [
          { canal: 'regem', precoNovo: 30 },
          { canal: 'cardapio', precoNovo: 35 },
        ],
      },
      resumo: 'Mudar o preço de "X-Burguer" para R$ 30,00 no balcão (Regem) e R$ 35,00 no cardápio digital.',
    });
    // O mesmo preço nos pares é o jeito de antes: sem a lista.
    expect(ler({ precos: [{ canal: 'balcao', precoNovo: 30 }, { canal: 'cardapio', precoNovo: 30 }] })).toMatchObject({ parametros: { canais: ['regem', 'cardapio'], precoNovo: 30 } });
    expect((ler({ precos: [{ canal: 'balcao', precoNovo: 30 }, { canal: 'cardapio', precoNovo: 30 }] }) as any).parametros.precos).toBeUndefined();
    // A lista vence o canais + precoNovo mandados junto.
    expect(ler({ canais: ['ifood'], precoNovo: 99, precos: [{ canal: 'balcao', precoNovo: 30 }, { canal: 'cardapio', precoNovo: 35 }] })).toMatchObject({ parametros: { canais: ['regem', 'cardapio'], precoNovo: 30 } });
    // O mesmo canal com dois preços: recusado. O mesmo canal repetido com o mesmo preço: um só.
    expect(ler({ precos: [{ canal: 'balcao', precoNovo: 30 }, { canal: 'pdv', precoNovo: 31 }] })).toEqual({ erro: TEXTOS_DAS_ACOES.precoDoisNoMesmoCanal('no balcão (Regem)') });
    expect(ler({ precos: [{ canal: 'balcao', precoNovo: 30 }, { canal: 'pdv', precoNovo: 30 }] })).toMatchObject({ parametros: { canais: ['regem'], precoNovo: 30 } });
    // Par torto: canal desconhecido, preço inválido, item que não é par, lista maior que os canais.
    expect(ler({ precos: [{ canal: 'balcao', precoNovo: 30 }, { canal: 'rappi', precoNovo: 35 }] })).toEqual({ erro: expect.stringContaining('Diga em qual canal') });
    expect(ler({ precos: [{ canal: 'balcao', precoNovo: 30 }, { canal: 'cardapio', precoNovo: 35.555 }] })).toEqual({ erro: expect.stringContaining('Diga o preço final') });
    expect(ler({ precos: ['balcao'] })).toEqual({ erro: expect.stringContaining('Diga em qual canal') });
    expect(ler({ precos: Array.from({ length: 6 }, () => ({ canal: 'balcao', precoNovo: 30 })) })).toEqual({ erro: expect.stringContaining('Diga em qual canal') });
  });

  it('a resolução pelo cadastro: o "no Regem" com o cardápio dito é o balcão; o "no Regem" e o balcão com preços diferentes, recusados', () => {
    expect(resolverPrecoPedido([{ canal: REGEM_SEM_QUAL, precoNovo: 30 }, { canal: 'cardapio', precoNovo: 35 }], true, 'X')).toEqual({
      pares: [
        { canal: 'regem', para: 30 },
        { canal: 'cardapio', para: 35 },
      ],
    });
    expect(resolverPrecoPedido([{ canal: REGEM_SEM_QUAL, precoNovo: 30 }], true, 'X')).toEqual({ erro: TEXTOS_DAS_ACOES.precoQualNoRegem('X') });
    expect(resolverPrecoPedido([{ canal: REGEM_SEM_QUAL, precoNovo: 30 }, { canal: 'regem', precoNovo: 31 }], false, 'X')).toEqual({ erro: TEXTOS_DAS_ACOES.precoDoisNoMesmoCanal('no balcão (Regem)') });
    // Sem a lista: o jeito de antes, um preço em cada canal.
    expect(precosPedidos({ canais: ['regem', 'ifood'], precoNovo: 40 })).toEqual([
      { canal: 'regem', precoNovo: 40 },
      { canal: 'ifood', precoNovo: 40 },
    ]);
  });

  it('a proposta, a página do PIN e a confirmação dizem os DOIS preços; o salto se confere canal a canal', () => {
    expect(resumoDoPreco(pares)).toBe(
      'Mudar o preço de "X-Burguer": no balcão (Regem) para R$ 30,00 (hoje R$ 29,90) e no cardápio digital para R$ 35,00 (hoje R$ 29,90). Hoje o cardápio digital segue o balcão: ele passa a ter preço próprio.',
    );
    // Com o cardápio já com preço próprio, a nota de "passa a ter" não sai.
    expect(resumoDoPreco({ ...pares, temPrecoNoCardapio: true, precoNoCardapio: 33 })).not.toContain('passa a ter preço próprio');
    // A página: cada linha com o seu preço novo, e o valor em destaque sai (são dois).
    expect(apresentacaoDoPreco(pares)).toEqual({
      titulo: 'Mudar o preço de "X-Burguer"?',
      detalhe: null,
      valor: null,
      botao: 'Autorizar a mudança',
      itens: ['No balcão (Regem): de R$ 29,90 para R$ 30,00.', 'No cardápio digital: de R$ 29,90 para R$ 35,00.', 'Hoje o cardápio digital segue o balcão: ele passa a ter preço próprio.'],
    });
    // A confirmação e o "já custa": o preço de cada canal; o "ficou em parte" diz só o que ficou.
    expect(TEXTOS_DAS_ACOES.precoFeito('X-Burguer', '', precosEOnde(paresDaMudanca(pares)), false)).toBe('"X-Burguer" agora custa R$ 30,00 no balcão (Regem) e R$ 35,00 no cardápio digital.');
    expect(TEXTOS_DAS_ACOES.precoIgual('X-Burguer', '', precosEOnde(paresDaMudanca(pares)))).toBe('"X-Burguer" já custa R$ 30,00 no balcão (Regem) e R$ 35,00 no cardápio digital. Nada muda.');
    expect(TEXTOS_DAS_ACOES.precoEmParte('X-Burguer', '', precosEOnde([{ canal: 'regem', para: 30 }]), ondeOPreco(['cardapio']), 'recusou')).toBe(
      '"X-Burguer" ficou com R$ 30,00 no balcão (Regem), mas não mudou no cardápio digital (recusou). Confira em Delivery › Gestão do catálogo.',
    );
    // Com o cardápio em branco e só o balcão e um app, o cardápio seguiu o balcão — dito junto do preço do balcão.
    expect(
      precosEOnde(
        [
          { canal: 'regem', para: 30 },
          { canal: 'ifood', para: 35 },
        ],
        true,
      ),
    ).toBe('R$ 30,00 no balcão (Regem) e no cardápio digital, que segue o balcão; R$ 35,00 no iFood');
    // Um preço só: o mesmo texto de antes (`ondeOPrecoFicou`).
    expect(precosEOnde([{ canal: 'regem', para: 41 }], true)).toBe(`R$ 41,00 ${ondeOPrecoFicou(['regem'], true)}`);
    // O salto: o cardápio de 29,90 para 60 é o dobro, mesmo com o balcão quase igual.
    const salto: MudancaDePreco = { ...pares, canais: [pares.canais[0], { canal: 'cardapio', de: 29.9, para: 60 }] };
    expect(resumoDoPreco(salto)).toContain('Atenção: é o dobro ou mais do preço de hoje.');
    expect(resumoDoPreco(pares)).not.toContain('Atenção');
    // A proposta guardada antes dos pares (sem `para` no canal) continua igual: o `para` da mudança.
    expect(paresDaMudanca({ para: 39.9, canais: [{ canal: 'regem', de: 30 }] })).toEqual([{ canal: 'regem', para: 39.9 }]);
  });

  it('o efeito se confere com o preço de CADA canal', () => {
    const alvo = (c: string) => (c === 'regem' ? 30 : 35);
    expect(canaisComOPreco({ precoVenda: '30.00', precoCardapio: '35.00' }, ['regem', 'cardapio'], alvo)).toEqual(['regem', 'cardapio']);
    // O cardápio em branco paga o do balcão (30): não é o 35 pedido.
    expect(canaisComOPreco({ precoVenda: '30.00', precoCardapio: null }, ['regem', 'cardapio'], alvo)).toEqual(['regem']);
  });
});

describe('Mister · a nota e a execução saem do que será GRAVADO (3ª revisão de 22/12/2026, achado 5)', () => {
  // O balcão e o cardápio (em branco) com o MESMO preço e o iFood com outro: algum par difere, mas o cardápio não é gravado.
  const tres: MudancaDePreco = {
    ...base,
    nome: 'X-Burguer',
    para: 30,
    canais: [
      { canal: 'regem', de: 28, para: 30 },
      { canal: 'cardapio', de: 28, para: 30 },
      { canal: 'ifood', de: 33, para: 35 },
    ],
    temPrecoNoCardapio: false,
    precoNoCardapio: null,
  };

  it('paresGravados: o cardápio em branco com o preço do balcão fica de fora (continua seguindo o balcão); o resto vai como pedido', () => {
    expect(paresGravados(paresDaMudanca(tres), true)).toEqual([
      { canal: 'regem', para: 30 },
      { canal: 'ifood', para: 35 },
    ]);
    // Com preço próprio no cardápio, ele é gravado mesmo igual ao balcão (é o que a pessoa pediu).
    expect(paresGravados(paresDaMudanca(tres), false)).toEqual(paresDaMudanca(tres));
    // Preços diferentes: o cardápio passa a ter o próprio — é gravado.
    expect(
      paresGravados(
        [
          { canal: 'regem', para: 30 },
          { canal: 'cardapio', para: 35 },
        ],
        true,
      ),
    ).toEqual([
      { canal: 'regem', para: 30 },
      { canal: 'cardapio', para: 35 },
    ]);
    // Só o cardápio, sem o balcão: é gravado (não há balcão para ele seguir nesta mudança).
    expect(paresGravados([{ canal: 'cardapio', para: 30 }], true)).toEqual([{ canal: 'cardapio', para: 30 }]);
  });

  it('a proposta e a página não dizem "passa a ter preço próprio" quando o cardápio não será gravado — dizem que ele segue o balcão', () => {
    const r = resumoDoPreco(tres);
    expect(r).toBe(
      'Mudar o preço de "X-Burguer": no balcão (Regem) para R$ 30,00 (hoje R$ 28,00), no cardápio digital para R$ 30,00 (hoje R$ 28,00) e no iFood para R$ 35,00 (hoje R$ 33,00). O cardápio digital segue o balcão (está em branco lá) e passa junto a R$ 30,00.',
    );
    expect(r).not.toContain('preço próprio');
    expect(apresentacaoDoPreco(tres).itens).not.toContain('Hoje o cardápio digital segue o balcão: ele passa a ter preço próprio.');
    // O balcão e o cardápio com preços diferentes (o cardápio SERÁ gravado): a nota continua.
    const diferente: MudancaDePreco = { ...tres, canais: [tres.canais[0], { canal: 'cardapio', de: 28, para: 32 }, tres.canais[2]] };
    expect(resumoDoPreco(diferente)).toContain('Hoje o cardápio digital segue o balcão: ele passa a ter preço próprio.');
    expect(resumoDoPreco(diferente)).not.toContain('passa junto');
  });
});
