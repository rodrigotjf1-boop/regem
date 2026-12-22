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
  precoDaAcao,
  reaisDaAcao,
  resolverCanaisDoPreco,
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
