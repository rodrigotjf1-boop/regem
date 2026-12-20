import {
  DIAS_SEM_RESUMO_DO_LIAME,
  TIPOS_DO_LIAME,
  antesDaHoraDoAvisoDoPlano,
  cedoParaOAvisoDoPlano,
  chaveDoAvisoDoLiame,
  chaveDoLiameParou,
  ehVoltaDoPlano,
  recebeOAvisoDoMarketing,
  situacaoDoAvisoDoLiame,
  situacaoDoLiameParou,
  situacoesDoMarketing,
  situacoesDoMarketingNaVolta,
  type AvisoAbertoDoLiame,
  type AvisoDoMarketingAberto,
  type LojaLiberadaDoMarketing,
} from './mister-avisos-marketing';
import { DIAS_DO_AVISO_DO_PLANO, HORA_DO_AVISO_DO_PLANO, TIPOS_DE_AVISO, TIPOS_DO_MARKETING, textoDoAviso } from './mister-avisos.regras';
import { blocosParaAIa, noDiaDoPlano, ultimoDiaDoPlano } from './mister-marketing';

// PC11c (`docs/plano-mister-marketing.md`, protótipo P49, D-PC-44 e D-PC-46): as regras puras dos cinco avisos do grupo
// "Marketing (Liame)" — o aviso do Liame aberto e fechado pela referência, "o Liame parou de mandar o resumo" com 8 dias, o que a
// volta recebe quando a leitura falha ou a permissão sai, e quem recebe (o gerente só com o ajuste).

const T = '11111111-1111-4111-8111-111111111111';
const U = '22222222-2222-4222-8222-222222222222';
const AGORA = new Date('2026-12-06T15:00:00.000Z');
const diasAntes = (d: number, h = 0) => new Date(AGORA.getTime() - d * 86_400_000 - h * 3_600_000);

const avisoDoLiame = (aviso: Record<string, unknown>, referencia = 'ref-1'): AvisoAbertoDoLiame => ({
  tenantId: T,
  unidadeId: U,
  loja: 'Loja Tijuca',
  referencia,
  geradoEm: diasAntes(0, 2),
  aviso,
});
const loja = (extra: Partial<LojaLiberadaDoMarketing> = {}): LojaLiberadaDoMarketing => ({
  tenantId: T,
  unidadeId: U,
  loja: 'Loja Tijuca',
  daLoja: true,
  liberadoEm: diasAntes(30),
  ultimoResumo: diasAntes(2),
  ...extra,
});

describe('PC11c — os avisos do Liame: a referência é a chave, o texto é fixo e os números são os do Liame', () => {
  it('os quatro tipos do Liame viram os quatro do Mister, com a chave da loja + referência', () => {
    expect([...TIPOS_DO_LIAME].sort()).toEqual(TIPOS_DO_MARKETING.filter((t) => t !== 'marketing_liame_parou').sort());
    const s = situacaoDoAvisoDoLiame(avisoDoLiame({ tipo: 'conta_desconectada', situacao: 'aberto', desde: '2026-12-06T13:05:00.000Z', conta: 'instagram' }));
    expect(s).toMatchObject({
      tenantId: T,
      unidadeId: U,
      tipo: 'marketing_conta_desconectada',
      chave: `liame:${U}:ref-1`,
      titulo: 'Loja Tijuca · marketing: a conta do Instagram desconectou do Liame',
      dados: { liberado: true, origem: 'liame', referencia: 'ref-1', tipoDoLiame: 'conta_desconectada', conta: 'instagram', desde: '2026-12-06T13:05:00.000Z' },
    });
    // A hora no fuso da operação (10:05 em São Paulo), nunca a do servidor.
    expect(s!.detalhe).toContain('domingo, 06/12, 10:05');
    expect(chaveDoAvisoDoLiame(U, 'ref-1')).toBe(s!.chave);
  });

  it('cada número do aviso é o que o Liame mandou (V132): tentativas e quantidade; nada é contado aqui', () => {
    const falhou = situacaoDoAvisoDoLiame(avisoDoLiame({ tipo: 'publicacao_falhou', situacao: 'aberto', desde: '2026-12-06T14:00:00.000Z', formato: 'reels', tentativas: 2 }));
    expect(falhou!.detalhe).toContain('Um Reels aprovado não saiu na hora marcada; o Liame tentou de novo 2 vezes');
    const varias = situacaoDoAvisoDoLiame(avisoDoLiame({ tipo: 'publicacao_falhou', situacao: 'aberto', desde: '2026-12-06T14:00:00.000Z', quantidade: 3 }));
    expect(varias!.detalhe).toContain('3 postagens aprovadas não saíram');
    expect(varias!.dados).toMatchObject({ quantidade: 3 });
    const aprovar = situacaoDoAvisoDoLiame(
      avisoDoLiame({ tipo: 'aprovacao_vencendo', situacao: 'aberto', desde: '2026-12-06T12:00:00.000Z', prazo: '2026-12-07T01:00:00.000Z', quantidade: 6 }),
    );
    expect(aprovar!.titulo).toBe('Loja Tijuca · marketing: aprovação vencendo no Liame');
    expect(aprovar!.detalhe).toContain('6 postagens esperam a sua aprovação no Liame até domingo, 06/12, 22:00');
    // Um número torto (negativo, fração, texto) não entra — o aviso sai sem ele, nunca com um número inventado.
    const torto = situacaoDoAvisoDoLiame(avisoDoLiame({ tipo: 'publicacao_falhou', situacao: 'aberto', desde: '2026-12-06T14:00:00.000Z', tentativas: -1, quantidade: 2.5 }));
    expect(torto!.detalhe).not.toMatch(/-1|2,5|2\.5/);
    expect(torto!.dados).not.toHaveProperty('tentativas');
    expect(torto!.dados).not.toHaveProperty('quantidade');
  });

  it('o link só entra se for do endereço do Liame (D-PC-47); o resto fica "no Liame"', () => {
    const bom = situacaoDoAvisoDoLiame(avisoDoLiame({ tipo: 'plano_acabando', situacao: 'aberto', desde: '2026-12-06T12:00:00.000Z', link: 'https://app.agencialiame.com/agenda' }));
    expect(bom!.detalhe).toContain('no Liame: https://app.agencialiame.com/agenda');
    const ruim = situacaoDoAvisoDoLiame(avisoDoLiame({ tipo: 'plano_acabando', situacao: 'aberto', desde: '2026-12-06T12:00:00.000Z', link: 'https://golpe.example.com/agenda' }));
    expect(ruim!.detalhe).not.toContain('golpe');
    expect(ruim!.detalhe).toContain('no Liame.');
  });

  it('o tipo que este Regem não conhece ou o aviso sem a data não abre nada', () => {
    expect(situacaoDoAvisoDoLiame(avisoDoLiame({ tipo: 'novo_tipo', situacao: 'aberto', desde: '2026-12-06T12:00:00.000Z' }))).toBeNull();
    expect(situacaoDoAvisoDoLiame(avisoDoLiame({ tipo: 'conta_desconectada', situacao: 'aberto' }))).toBeNull();
    expect(situacaoDoAvisoDoLiame(avisoDoLiame({ tipo: 'conta_desconectada', situacao: 'aberto', desde: 'ontem' }))).toBeNull();
  });

  it('o texto do aviso (fixo): a aprovação vencendo e o plano acabando com o sinal do P49; o resto com ⚠️', () => {
    expect(textoDoAviso({ tipo: 'marketing_aprovacao_vencendo', titulo: 'Loja Tijuca · marketing: aprovação vencendo no Liame', detalhe: 'x' })).toBe(
      '⏱️ Loja Tijuca · marketing: aprovação vencendo no Liame.\n\nx',
    );
    expect(textoDoAviso({ tipo: 'marketing_plano_acabando', titulo: 'P', detalhe: null })).toBe('📅 P.');
    expect(textoDoAviso({ tipo: 'marketing_conta_desconectada', titulo: 'C', detalhe: null })).toBe('⚠️ C.');
  });
});

describe('PC11c — "o Liame parou de mandar o resumo" (D-PC-46): 8 dias, contados do último resumo ou da liberação', () => {
  it('abre com mais de 8 dias sem resumo; com 8 dias ainda não', () => {
    expect(DIAS_SEM_RESUMO_DO_LIAME).toBe(8);
    expect(situacaoDoLiameParou(loja({ ultimoResumo: diasAntes(8) }), AGORA)).toBeNull();
    const s = situacaoDoLiameParou(loja({ ultimoResumo: diasAntes(8, 1) }), AGORA);
    expect(s).toMatchObject({
      tipo: 'marketing_liame_parou',
      chave: chaveDoLiameParou(U),
      titulo: 'Loja Tijuca · marketing: o Liame parou de mandar o resumo',
      dados: { liberado: true, origem: 'regem', ultimoResumo: diasAntes(8, 1).toISOString() },
    });
    expect(s!.detalhe).toContain('há 8 dias');
    expect(s!.detalhe).toContain('Confira no Liame, em Contas conectadas › Regem.');
  });

  it('a liberação recente conta como o começo: liberou há 3 dias, sem resumo nenhum, ainda não avisa; há 9, avisa', () => {
    expect(situacaoDoLiameParou(loja({ ultimoResumo: null, liberadoEm: diasAntes(3) }), AGORA)).toBeNull();
    // Liberou de novo há 2 dias depois de um resumo velho: conta da liberação.
    expect(situacaoDoLiameParou(loja({ ultimoResumo: diasAntes(40), liberadoEm: diasAntes(2) }), AGORA)).toBeNull();
    const s = situacaoDoLiameParou(loja({ ultimoResumo: null, liberadoEm: diasAntes(9) }), AGORA);
    expect(s!.detalhe).toContain('nenhum resumo chegou até agora');
  });

  it('só o acesso DA LOJA manda resumo (D-PC-42): liberada só pelo acesso da empresa inteira, não avisa', () => {
    expect(situacaoDoLiameParou(loja({ daLoja: false, ultimoResumo: diasAntes(20) }), AGORA)).toBeNull();
    expect(situacaoDoLiameParou(loja({ ultimoResumo: null, liberadoEm: null }), AGORA)).toBeNull();
  });
});

describe('PC11c — o que a volta recebe: uma vez pela chave, "não li" nunca vira "Resolvido", a permissão tirada fecha calado', () => {
  const lido = (avisos: AvisoAbertoDoLiame[], lojas = [loja()], extra: { lojasNoTeto?: string[] } = {}) => ({ lojas, avisos, ...extra });
  const conta = avisoDoLiame({ tipo: 'conta_desconectada', situacao: 'aberto', desde: '2026-12-06T13:05:00.000Z', conta: 'instagram' });
  const aberto = (tipo: AvisoDoMarketingAberto['tipo'], chave: string, liberado = true): AvisoDoMarketingAberto => ({
    tenantId: T,
    unidadeId: U,
    tipo,
    chave,
    titulo: 't',
    detalhe: 'd',
    dados: { liberado },
  });

  it('a referência que o Liame já fechou não abre de novo (a mesma chave não abre duas vezes)', () => {
    expect(situacoesDoMarketing(lido([conta]), AGORA, new Set())).toHaveLength(1);
    expect(situacoesDoMarketing(lido([conta]), AGORA, new Set([`${T}|liame:${U}:ref-1`]))).toEqual([]);
    // Outra empresa com a mesma chave não é barrada.
    expect(situacoesDoMarketing(lido([conta]), AGORA, new Set([`outra|liame:${U}:ref-1`]))).toHaveLength(1);
  });

  it('o Liame fechou o aviso (some da leitura) e a loja segue liberada: fica de fora — a volta fecha com o "Resolvido"', () => {
    const fora = situacoesDoMarketingNaVolta([aberto('marketing_conta_desconectada', `liame:${U}:ref-1`)], lido([]), AGORA, new Set());
    expect(fora).toEqual([]);
  });

  it('a permissão tirada ou a ligação revogada (a loja sai da leitura): o aberto volta sem a liberação — a volta fecha calado', () => {
    const fora = situacoesDoMarketingNaVolta(
      [aberto('marketing_conta_desconectada', `liame:${U}:ref-1`), aberto('marketing_liame_parou', `liame:parou:${U}`)],
      lido([], []),
      AGORA,
      new Set(),
    );
    expect(fora.map((s) => [s.tipo, (s.dados as any).liberado])).toEqual([
      ['marketing_conta_desconectada', false],
      ['marketing_liame_parou', false],
    ]);
  });

  it('o "parou" da loja que só tem o acesso da empresa inteira fecha calado (não é resolvido)', () => {
    const fora = situacoesDoMarketingNaVolta([aberto('marketing_liame_parou', `liame:parou:${U}`)], lido([], [loja({ daLoja: false })]), AGORA, new Set());
    expect(fora).toEqual([expect.objectContaining({ tipo: 'marketing_liame_parou', dados: expect.objectContaining({ liberado: false }) })]);
  });

  it('o resumo chegou: o "parou" some da leitura e a volta fecha com o "Resolvido"', () => {
    const fora = situacoesDoMarketingNaVolta([aberto('marketing_liame_parou', `liame:parou:${U}`)], lido([], [loja({ ultimoResumo: diasAntes(0, 1) })]), AGORA, new Set());
    expect(fora).toEqual([]);
  });

  it('a leitura falhou ("não li"): os abertos voltam como estavam — nada fecha', () => {
    const abertos = [aberto('marketing_conta_desconectada', `liame:${U}:ref-1`), aberto('marketing_liame_parou', `liame:parou:${U}`)];
    expect(situacoesDoMarketingNaVolta(abertos, 'nao_li', AGORA, new Set()).map((s) => [s.chave, (s.dados as any).liberado])).toEqual([
      [`liame:${U}:ref-1`, true],
      [`liame:parou:${U}`, true],
    ]);
  });

  it('o marketing desligado nesta instalação: os abertos voltam sem a liberação (fecham calados)', () => {
    const fora = situacoesDoMarketingNaVolta([aberto('marketing_conta_desconectada', `liame:${U}:ref-1`)], 'desligado', AGORA, new Set());
    expect(fora).toEqual([expect.objectContaining({ dados: expect.objectContaining({ liberado: false }) })]);
  });

  it('a loja com mais avisos abertos do que a leitura traz: o aberto que ficou de fora não fecha', () => {
    const k = `${T}|${U}`;
    const fora = situacoesDoMarketingNaVolta([aberto('marketing_publicacao_falhou', `liame:${U}:velho`)], lido([conta], [loja()], { lojasNoTeto: [k] }), AGORA, new Set());
    expect(fora.map((s) => [s.chave, (s.dados as any).liberado])).toEqual([
      [`liame:${U}:ref-1`, true],
      [`liame:${U}:velho`, true],
    ]);
    // Sem o teto, o mesmo aberto fecharia com o "Resolvido" (sai da lista).
    expect(situacoesDoMarketingNaVolta([aberto('marketing_publicacao_falhou', `liame:${U}:velho`)], lido([conta], [loja()]), AGORA, new Set()).map((s) => s.chave)).toEqual([
      `liame:${U}:ref-1`,
    ]);
  });

  it('o aviso que não é de marketing fica fora desta parte da volta (os outros passos cuidam dele)', () => {
    const outro = { ...aberto('marketing_conta_desconectada', 'x'), tipo: 'impressora' as any };
    expect(situacoesDoMarketingNaVolta([outro], 'desligado', AGORA, new Set())).toEqual([]);
  });
});

describe('AG0 (B4 e B5) — o plano acabando: o último dia certo, a partir das 9h da loja, calado no fim e de novo no pedido que falhou', () => {
  // O plano termina no domingo, 27/12/2026. O Liame manda o prazo = a meia-noite que ABRE a segunda, 28/12, no fuso dele (São
  // Paulo: 03:00Z) e abre o aviso à meia-noite do primeiro dia do prazo dele (22/12, 00:05 em São Paulo = 03:05Z).
  const PRAZO_SP = '2026-12-28T03:00:00.000Z';
  const CHAVE = chaveDoAvisoDoLiame(U, 'plano-acabando:p1');
  const plano = (extra: Record<string, unknown> = {}, referencia = 'plano-acabando:p1', fuso?: string | null): AvisoAbertoDoLiame => ({
    ...avisoDoLiame({ tipo: 'plano_acabando', situacao: 'aberto', desde: '2026-12-22T03:05:00.000Z', prazo: PRAZO_SP, conta: null, ...extra }, referencia),
    ...(fuso !== undefined ? { fuso } : {}),
  });
  // O resumo chegando (o "parou" não entra nestas contas).
  const lojaEmDia = loja({ ultimoResumo: new Date('2026-12-22T00:00:00.000Z') });
  const lido = (...avisos: AvisoAbertoDoLiame[]) => ({ lojas: [lojaEmDia], avisos });
  const abertoNoMister = (chave = CHAVE): AvisoDoMarketingAberto => ({
    tenantId: T,
    unidadeId: U,
    tipo: 'marketing_plano_acabando',
    chave,
    titulo: 't',
    detalhe: 'd',
    dados: { liberado: true, prazo: PRAZO_SP },
  });

  it('a mensagem diz o ÚLTIMO dia do plano, sem a hora — o prazo é a meia-noite seguinte a ele', () => {
    const s = situacaoDoAvisoDoLiame(plano());
    expect(s!.detalhe).toBe(
      'O plano de conteúdo acaba no domingo, 27/12, e não há o próximo pedido no Liame. Depois disso, nada fica programado. Peça o próximo plano no Liame.',
    );
    // Antes: "acaba segunda, 28/12, 00:00" — o dia seguinte ao certo.
    expect(s!.detalhe).not.toContain('28/12');
    expect(s!.detalhe).not.toMatch(/\d{2}:\d{2}/);
    expect(s!.dados).toMatchObject({ prazo: PRAZO_SP, ultimoDia: '2026-12-27' });
    expect(situacaoDoAvisoDoLiame(plano({ prazo: '2026-12-29T03:00:00.000Z' }))!.detalhe).toContain('acaba na segunda, 28/12, e não há');
    expect(noDiaDoPlano('2026-12-26')).toBe('no sábado, 26/12');
    expect(noDiaDoPlano('2026-12-25')).toBe('na sexta, 25/12');
    expect(noDiaDoPlano('2027-01-06')).toBe('na quarta, 06/01');
    // Sem o prazo: "nos próximos dias", nunca uma data inventada.
    const semPrazo = situacaoDoAvisoDoLiame(plano({ prazo: null }));
    expect(semPrazo!.detalhe).toContain('acaba nos próximos dias e não há');
    expect(semPrazo!.dados).not.toHaveProperty('ultimoDia');
  });

  it('o mesmo último dia em qualquer fuso: a loja de Manaus ou de Noronha, o Liame com outro fuso, o servidor em UTC, o fuso inválido', () => {
    expect(ultimoDiaDoPlano(new Date(PRAZO_SP), 'America/Sao_Paulo')).toBe('2026-12-27');
    expect(ultimoDiaDoPlano(new Date(PRAZO_SP), 'America/Manaus')).toBe('2026-12-27');
    expect(ultimoDiaDoPlano(new Date(PRAZO_SP), 'America/Noronha')).toBe('2026-12-27');
    expect(ultimoDiaDoPlano(new Date(PRAZO_SP), 'UTC')).toBe('2026-12-27');
    // O Liame com a marca em Manaus (04:00Z) ou no Acre (05:00Z), o Regem em São Paulo.
    expect(ultimoDiaDoPlano(new Date('2026-12-28T04:00:00.000Z'), 'America/Sao_Paulo')).toBe('2026-12-27');
    expect(ultimoDiaDoPlano(new Date('2026-12-28T05:00:00.000Z'), 'America/Sao_Paulo')).toBe('2026-12-27');
    // O prazo à meia-noite UTC (um Liame sem o fuso da marca) também.
    expect(ultimoDiaDoPlano(new Date('2026-12-28T00:00:00.000Z'), 'America/Sao_Paulo')).toBe('2026-12-27');
    // Sem fuso ou com um que não existe: o da operação.
    expect(ultimoDiaDoPlano(new Date(PRAZO_SP), null)).toBe('2026-12-27');
    expect(ultimoDiaDoPlano(new Date(PRAZO_SP), 'Lugar/Nenhum')).toBe('2026-12-27');
    expect(situacaoDoAvisoDoLiame(plano({}, 'plano-acabando:p1', 'America/Manaus'))!.detalhe).toContain('acaba no domingo, 27/12,');
  });

  it('só abre a partir das 9h da loja: às 00:06 e às 08:59 espera, às 09:00 abre; Manaus às 9h DELA; os outros avisos não esperam', () => {
    expect(HORA_DO_AVISO_DO_PLANO).toBe(9);
    expect(situacoesDoMarketing(lido(plano()), new Date('2026-12-22T03:06:00.000Z'), new Set())).toEqual([]);
    expect(situacoesDoMarketing(lido(plano()), new Date('2026-12-22T11:59:00.000Z'), new Set())).toEqual([]);
    expect(situacoesDoMarketing(lido(plano()), new Date('2026-12-22T12:00:00.000Z'), new Set()).map((s) => s.chave)).toEqual([CHAVE]);
    // De noite (21:00) abre: a hora é "a partir das 9h" — o pedido recusado à noite avisa na hora.
    expect(situacoesDoMarketing(lido(plano()), new Date('2026-12-23T00:00:00.000Z'), new Set())).toHaveLength(1);
    // Manaus (UTC−4): às 09:30 de São Paulo ainda são 08:30 lá.
    const manaus = plano({}, 'plano-acabando:p1', 'America/Manaus');
    expect(antesDaHoraDoAvisoDoPlano(new Date('2026-12-22T12:30:00.000Z'), 'America/Manaus')).toBe(true);
    expect(situacoesDoMarketing(lido(manaus), new Date('2026-12-22T12:30:00.000Z'), new Set())).toEqual([]);
    expect(situacoesDoMarketing(lido(manaus), new Date('2026-12-22T13:00:00.000Z'), new Set())).toHaveLength(1);
    // O fuso inválido: o da operação (São Paulo).
    expect(antesDaHoraDoAvisoDoPlano(new Date('2026-12-22T11:59:00.000Z'), 'Lugar/Nenhum')).toBe(true);
    expect(antesDaHoraDoAvisoDoPlano(new Date('2026-12-22T12:00:00.000Z'), 'Lugar/Nenhum')).toBe(false);
    // A conta desconectada de madrugada não espera: só o plano acabando tem a hora.
    const conta = avisoDoLiame({ tipo: 'conta_desconectada', situacao: 'aberto', desde: '2026-12-22T03:05:00.000Z', conta: 'instagram' }, 'conta:1');
    expect(situacoesDoMarketing(lido(conta), new Date('2026-12-22T03:06:00.000Z'), new Set())).toHaveLength(1);
  });

  it('o já aberto no Mister segue de madrugada — sem ele, sumiria e fecharia com um "Resolvido" falso', () => {
    const madrugada = new Date('2026-12-23T03:30:00.000Z'); // 00:30 de 23/12 em São Paulo
    expect(situacoesDoMarketingNaVolta([abertoNoMister()], lido(plano()), madrugada, new Set()).map((s) => [s.chave, (s.dados as any).liberado])).toEqual([[CHAVE, true]]);
  });

  it('o Liame fechou ANTES do fim (pediram o próximo plano): fica de fora — "Resolvido"; DEPOIS do fim (acabou sem o próximo): fecha calado', () => {
    expect(situacoesDoMarketingNaVolta([abertoNoMister()], lido(), new Date('2026-12-23T18:00:00.000Z'), new Set())).toEqual([]);
    const fim = situacoesDoMarketingNaVolta([abertoNoMister()], lido(), new Date('2026-12-28T03:05:00.000Z'), new Set());
    expect(fim.map((s) => [s.tipo, s.chave, (s.dados as any).liberado])).toEqual([['marketing_plano_acabando', CHAVE, false]]);
    // Os outros avisos do Liame seguem a regra de sempre ("Resolvido"), com ou sem prazo vencido.
    const aprovacao = { ...abertoNoMister(chaveDoAvisoDoLiame(U, 'aprov:1')), tipo: 'marketing_aprovacao_vencendo' as const };
    expect(situacoesDoMarketingNaVolta([aprovacao], lido(), new Date('2026-12-28T03:05:00.000Z'), new Set())).toEqual([]);
  });

  it('depois do fim, o "vai acabar" que o Liame ainda manda atrasado não abre nem segue: o aberto fecha calado, também na loja do teto', () => {
    const depois = new Date('2026-12-28T12:00:00.000Z'); // 09:00 de 28/12 em São Paulo: o plano acabou ontem
    expect(situacoesDoMarketing(lido(plano()), depois, new Set())).toEqual([]);
    expect(situacoesDoMarketing(lido(plano()), depois, new Set(), new Set([`${T}|${CHAVE}`]))).toEqual([]);
    const liberado = (ss: { dados?: unknown }[]) => ss.map((s) => (s.dados as any).liberado);
    expect(liberado(situacoesDoMarketingNaVolta([abertoNoMister()], lido(plano()), depois, new Set()))).toEqual([false]);
    // A loja que passou do teto da leitura: o fim do plano não depende do que o Liame mandou — fecha calado também.
    expect(liberado(situacoesDoMarketingNaVolta([abertoNoMister()], { ...lido(), lojasNoTeto: [`${T}|${U}`] }, depois, new Set()))).toEqual([false]);
    // Um minuto antes do fim (23:59 do último dia), o aberto segue.
    expect(liberado(situacoesDoMarketingNaVolta([abertoNoMister()], lido(plano()), new Date('2026-12-28T02:59:00.000Z'), new Set()))).toEqual([true]);
  });

  it('B5: o próximo plano recusado ou que falhou volta com uma referência NOVA — abre outro episódio; a que o Liame fechou não reabre', () => {
    const tarde = new Date('2026-12-23T18:01:00.000Z');
    const fechadas = new Set([`${T}|${CHAVE}`]);
    const deNovo = plano({ desde: '2026-12-23T18:00:00.000Z' }, 'plano-acabando:p1:1');
    expect(situacoesDoMarketing(lido(deNovo), tarde, fechadas).map((s) => s.chave)).toEqual([chaveDoAvisoDoLiame(U, 'plano-acabando:p1:1')]);
    expect(situacoesDoMarketing(lido(plano()), tarde, fechadas)).toEqual([]);
    // De madrugada, o de novo também espera as 9h.
    expect(situacoesDoMarketing(lido(deNovo), new Date('2026-12-24T05:00:00.000Z'), fechadas)).toEqual([]);
  });

  describe('AG3 (D-AG-19) — o Liame manda 14 dias antes, com o dia de decidir; o Mister segura até 7 dias antes do fim', () => {
    // O plano acaba no domingo, 27/12; o Liame abre o aviso em 13/12 e o dia de decidir é 22/12 (5 dias antes: a folga das peças).
    const cedo = (extra: Record<string, unknown> = {}, referencia = 'plano-acabando:p1', fuso?: string | null) =>
      plano({ desde: '2026-12-13T03:05:00.000Z', decidir_ate: '2026-12-22', ...extra }, referencia, fuso);
    const as9 = (dia: string) => new Date(`${dia}T12:00:00.000Z`);

    it('em 13/12 e em 19/12 espera; em 20/12 às 08:59 espera e às 09:00 abre, com os dois prazos na mensagem', () => {
      expect(DIAS_DO_AVISO_DO_PLANO).toBe(7);
      expect(situacoesDoMarketing(lido(cedo()), as9('2026-12-13'), new Set())).toEqual([]);
      expect(situacoesDoMarketing(lido(cedo()), new Date('2026-12-20T02:59:00.000Z'), new Set())).toEqual([]); // 23:59 de 19/12
      expect(situacoesDoMarketing(lido(cedo()), new Date('2026-12-20T11:59:00.000Z'), new Set())).toEqual([]);
      const [s] = situacoesDoMarketing(lido(cedo()), as9('2026-12-20'), new Set());
      expect(s.detalhe).toBe(
        'O plano de conteúdo acaba no domingo, 27/12, e não há o próximo pedido no Liame. Depois disso, nada fica programado. ' +
          'Para os posts seguintes saírem a tempo, decida até terça, 22/12. Peça o próximo plano no Liame.',
      );
      expect(s.dados).toMatchObject({ ultimoDia: '2026-12-27', decidirAte: '2026-12-22' });
    });

    it('o dia é o da loja: em Noronha já é 20/12 quando em São Paulo ainda é 19/12; o aviso sai às 9h de lá', () => {
      const noronha = cedo({}, 'plano-acabando:p1', 'America/Noronha');
      expect(cedoParaOAvisoDoPlano(noronha.aviso, new Date('2026-12-20T02:30:00.000Z'), 'America/Noronha')).toBe(false);
      expect(cedoParaOAvisoDoPlano(noronha.aviso, new Date('2026-12-20T02:30:00.000Z'), 'America/Sao_Paulo')).toBe(true);
      expect(situacoesDoMarketing(lido(noronha), new Date('2026-12-20T11:00:00.000Z'), new Set())).toHaveLength(1);
    });

    it('o dia de decidir que chega antes dos 7 dias manda; o que já passou não entra na mensagem; o ilegível é ignorado', () => {
      expect(situacoesDoMarketing(lido(cedo({ decidir_ate: '2026-12-17' })), as9('2026-12-16'), new Set())).toEqual([]);
      expect(situacoesDoMarketing(lido(cedo({ decidir_ate: '2026-12-17' })), as9('2026-12-17'), new Set())).toHaveLength(1);
      expect(situacoesDoMarketing(lido(cedo()), as9('2026-12-22'), new Set())[0].detalhe).toContain('decida até terça, 22/12');
      expect(situacoesDoMarketing(lido(cedo()), as9('2026-12-23'), new Set())[0].detalhe).not.toContain('decida até');
      for (const torto of ['2026-02-30', '22/12/2026', 20261222, null]) {
        const [s] = situacoesDoMarketing(lido(cedo({ decidir_ate: torto })), as9('2026-12-20'), new Set());
        expect(s.detalhe).not.toContain('decida até');
        expect(s.dados).not.toHaveProperty('decidirAte');
      }
    });

    it('a volta do caso (o próximo pedido recusado ou que falhou) não espera os 7 dias, só as 9h; o já aberto segue', () => {
      const volta = cedo({ desde: '2026-12-15T18:00:00.000Z' }, 'plano-acabando:p1:1');
      expect(ehVoltaDoPlano('plano-acabando:p1:1')).toBe(true);
      expect(ehVoltaDoPlano('plano-acabando:3f2b6c1e-8d55-4a1b-9c3e-0123456789ab')).toBe(false);
      expect(situacoesDoMarketing(lido(volta), as9('2026-12-15'), new Set())).toHaveLength(1);
      expect(situacoesDoMarketing(lido(volta), new Date('2026-12-16T05:00:00.000Z'), new Set())).toEqual([]);
      expect(situacoesDoMarketing(lido(cedo()), as9('2026-12-13'), new Set(), new Set([`${T}|${CHAVE}`]))).toHaveLength(1);
    });

    it('o segurado que o Liame fecha (pediram o próximo plano antes) não vira aviso nem "Resolvido"', () => {
      expect(situacoesDoMarketingNaVolta([], lido(), as9('2026-12-16'), new Set())).toEqual([]);
    });

    it('na conversa do Mister, o dia de decidir vai escrito ao lado do último dia', () => {
      const bloco = blocosParaAIa({ avisos: { itens: [cedo().aviso] } }, true).blocos as any;
      expect(bloco.avisos[0]).toMatchObject({ ultimoDia: 'domingo, 27/12', decidirAte: 'terça, 22/12' });
    });
  });

  it('o catálogo diz os dias e a hora pelas constantes', () => {
    const d = TIPOS_DE_AVISO.find((t) => t.tipo === 'marketing_plano_acabando')!.descricao;
    expect(d.match(/\d+ dias?\b/g)).toEqual([`${DIAS_DO_AVISO_DO_PLANO} dias`]);
    expect(d).toContain(`a partir das ${HORA_DO_AVISO_DO_PLANO}:00 da loja`);
  });

  it('na conversa do Mister (o resumo para a IA), o plano acabando vai com o último dia, sem o "28/12 00:00"; os outros avisos com o prazo', () => {
    const avisos = (itens: unknown[]) => (blocosParaAIa({ avisos: { itens } }, true).blocos as any).avisos;
    const [fim] = avisos([{ tipo: 'plano_acabando', situacao: 'aberto', desde: '2026-12-22T03:05:00.000Z', prazo: PRAZO_SP }]);
    expect(fim).toEqual({ tipo: 'plano_acabando', situacao: 'aberto', desde: '22/12 00:05', ultimoDia: 'domingo, 27/12' });
    expect(JSON.stringify(fim)).not.toContain('28/12');
    // Sem prazo legível, nada de dia inventado.
    expect(avisos([{ tipo: 'plano_acabando', situacao: 'aberto', desde: '2026-12-22T03:05:00.000Z', prazo: 'amanhã' }])[0]).not.toHaveProperty('ultimoDia');
    // A aprovação vencendo segue com o instante do prazo (é uma hora de verdade).
    expect(avisos([{ tipo: 'aprovacao_vencendo', situacao: 'aberto', desde: '2026-12-22T03:05:00.000Z', prazo: '2026-12-23T01:00:00.000Z' }])[0]).toMatchObject({
      prazo: '22/12 22:00',
    });
  });
});

describe('PC11c — quem recebe o aviso de marketing (D-PC-43)', () => {
  it('o presidente sempre; o gerente só com "O gerente vê o marketing da loja dele"; os outros avisos não mudam', () => {
    expect(recebeOAvisoDoMarketing('marketing_publicacao_falhou', 'presidente', false)).toBe(true);
    expect(recebeOAvisoDoMarketing('marketing_publicacao_falhou', 'gerente', false)).toBe(false);
    expect(recebeOAvisoDoMarketing('marketing_publicacao_falhou', 'gerente', true)).toBe(true);
    expect(recebeOAvisoDoMarketing('marketing_publicacao_falhou', 'supervisao', true)).toBe(false);
    expect(recebeOAvisoDoMarketing('impressora', 'gerente', false)).toBe(true);
  });
});
