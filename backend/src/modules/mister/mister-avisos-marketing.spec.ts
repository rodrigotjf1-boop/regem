import {
  DIAS_SEM_RESUMO_DO_LIAME,
  TIPOS_DO_LIAME,
  chaveDoAvisoDoLiame,
  chaveDoLiameParou,
  recebeOAvisoDoMarketing,
  situacaoDoAvisoDoLiame,
  situacaoDoLiameParou,
  situacoesDoMarketing,
  situacoesDoMarketingNaVolta,
  type AvisoAbertoDoLiame,
  type AvisoDoMarketingAberto,
  type LojaLiberadaDoMarketing,
} from './mister-avisos-marketing';
import { TIPOS_DO_MARKETING, textoDoAviso } from './mister-avisos.regras';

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

describe('PC11c — quem recebe o aviso de marketing (D-PC-43)', () => {
  it('o presidente sempre; o gerente só com "O gerente vê o marketing da loja dele"; os outros avisos não mudam', () => {
    expect(recebeOAvisoDoMarketing('marketing_publicacao_falhou', 'presidente', false)).toBe(true);
    expect(recebeOAvisoDoMarketing('marketing_publicacao_falhou', 'gerente', false)).toBe(false);
    expect(recebeOAvisoDoMarketing('marketing_publicacao_falhou', 'gerente', true)).toBe(true);
    expect(recebeOAvisoDoMarketing('marketing_publicacao_falhou', 'supervisao', true)).toBe(false);
    expect(recebeOAvisoDoMarketing('impressora', 'gerente', false)).toBe(true);
  });
});
