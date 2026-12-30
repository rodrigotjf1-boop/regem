import { LUGARES } from './conta-do-prato';
import type { LinhaDoCadastro } from './custos-dos-pratos';
import { CUSTOS_DO_DESENHO, DO_DESENHO, HOJE_DO_DESENHO, linhaDoDesenho, PRATOS_DO_DESENHO, vendasDoDesenho } from './desenho-do-lucro.teste-spec';
import { montarQuadro } from './quadro-do-lucro';
import type { QuadroLido } from './quadro-do-lucro.service';
import { fichasQueFaltam, notasAConferir, parouHaUmAno, precoNoTempo, telaDoLucro, type AoLado, type MudouNaLoja, type PratoNaTela } from './tela-do-lucro';

// A resposta da tela contra o desenho: a faixa, "O que pede você", quanto sobrou por lugar, a gaveta de cada prato; e a do gerente, que
// nasce sem custo, sem sobra e sem taxa.

const LOJA = { id: 'loja-a', nome: 'Loja Centro', sozinha: true };
const PAGAMENTO = { balcao: { pct: 2.9, de: 'vendas' as const, semTaxa: ['debito' as const] }, cardapio: { pct: 1, de: 'pix_cardapio' as const, semTaxa: [] } };
const lido = (muda: (l: LinhaDoCadastro) => Partial<LinhaDoCadastro> = () => ({}), o: Partial<QuadroLido> = {}): QuadroLido => ({
  ...montarQuadro({
    cadastro: PRATOS_DO_DESENHO.map(linhaDoDesenho).map((l) => ({ ...l, ...muda(l) })), lojas: [{ id: LOJA.id, custos: CUSTOS_DO_DESENHO, taxas: DO_DESENHO }],
    vendas: vendasDoDesenho(LOJA.id), direitos: { ifood: true, '99food': true },
  }),
  hoje: HOJE_DO_DESENHO, de: '2026-12-07', ate: HOJE_DO_DESENHO, direitos: { ifood: true, '99food': true },
  trocas: new Map(PRATOS_DO_DESENHO.map((p) => [p.id, { mudou: p.subiu, subiu: p.subiu }])), taxas: [{ lojaId: LOJA.id, salvas: true, maquininha: 3.2, pagamento: PAGAMENTO }], ...o,
});
const CARNE = { itemId: 'item-carne', nome: 'Carne', dia: '2026-12-29', pct: 14 };
const SECA = { itemId: 'item-seca', nome: 'Carne-seca', dia: '2026-12-18', pct: 11 };
/** O exec custa 17,90 no salão e 19,00 na entrega; o escondidinho, 21,50 no salão. */
const naNota = (o: Partial<MudouNaLoja> = {}): MudouNaLoja => ({ lojaId: LOJA.id, canal: 'balcao', dia: '2026-12-29', de: 1640, para: 1790, causas: [CARNE], perdeEm: [], ...o });
const DA_SECA = naNota({ dia: '2026-12-18', de: 2040, para: 2150, causas: [SECA], perdeEm: ['ifood'] });
const MUDARAM = new Map([['exec', [naNota()]], ['escond', [DA_SECA]]]);
const VELHOS = ['batata', 'refri', 'suco'];
const REAJUSTE = { quantos: 3, nomes: ['Batata frita grande', 'Refrigerante lata', 'Suco de laranja'] };
const lado = (o: Partial<AoLado> = {}): AoLado => ({ mostrarTipos: true, adiados: new Map(), mudaram: MUDARAM, voltam: new Map(), noReajuste: new Set(VELHOS), ...o });
const tela = (o: { q?: QuadroLido; ao?: Partial<AoLado>; muda?: boolean } = {}) => telaDoLucro(o.q ?? lido(), [LOJA], lado(o.ao), REAJUSTE, o.muda ?? true);
const doPrato = (t: { pratos: PratoNaTela[] }, id: string) => t.pratos.find((p) => p.id === id)!;

describe('a tela do presidente', () => {
  const t = tela();

  it('a faixa, o que pede uma decisão e quanto sobrou por lugar são os do desenho', () => {
    expect(t.perde).toEqual({ prato: 'escond', nome: 'Escondidinho', lugar: 'ifood', cada: 62, vendeu: 64, outros: 0 });
    expect(t.pedem).toEqual([{ como: 'prejuizo', prato: 'escond' }, { como: 'apertou', prato: 'exec' }, { como: 'reajuste', ...REAJUSTE }, { como: 'parado', prato: 'salada' }]);
    expect(t.pedemMais).toBe(0);
    expect(t.totais.lugares.map((l) => [l.lugar, l.sobrou, l.deCadaCem])).toEqual([['balcao', 1731182, 4937], ['cardapio', 500105, 4530], ['ifood', 753250, 3119], ['99food', 204305, 3510]]);
    expect([t.totais.vendas, t.totais.sobrou]).toEqual([7607410, 3188842]);
    expect([t.semCusto, t.precoDeTodas, t.pode, t.lojas]).toEqual([1, false, { mudar: true }, [{ id: LOJA.id, nome: 'Loja Centro' }]]);
    expect(t.taxas).toEqual([{ loja: 'Loja Centro', salvas: true, balcao: { pct: 2.9, de: 'vendas', semTaxa: ['Cartão de débito'] }, cardapio: { pct: 1, de: 'pix_cardapio', semTaxa: [] } }]);
  });

  it('cada prato vem com a conta inteira de cada lugar, e as partes somam o preço', () => {
    const exec = doPrato(t, 'exec');
    expect(exec.lugares.map((l) => [l.lugar, l.preco, l.conta!.sobra, l.vendeu])).toEqual([['balcao', 3490, 1390, 214], ['cardapio', 3490, 1266, 62], ['ifood', 3690, 928, 148], ['99food', 3690, 969, 37]]);
    for (const p of t.pratos)
      for (const { preco, conta } of p.lugares) if (conta) expect(conta.custo + conta.taxa + conta.imposto + conta.entrega + conta.sobra).toBe(preco);
    expect(exec).toMatchObject({
      tipo: 'vs', resumo: { sobrou: 549149, media: 1191, pior: 'ifood', melhor: 'balcao' }, fonte: 'ficha', sugestao: { lugar: 'ifood', de: 3690, para: 4090, deixa: 1243, volta: 46620 },
      mudou: { dia: '2026-12-29', de: 1640, para: 1790, causas: [CARNE], aperta: true }, preco: { subiu: '2026-04-06', desde: '2026-04-06', meses: 8, aoMenos: false },
    });
    // Sem o custo, o prato continua à vista, com o que falta e o que vendeu, e nenhum número de sobra.
    expect(doPrato(t, 'caldo')).toMatchObject({ tipo: 'custo', falta: { nomes: ['Músculo'] }, vendeu: 64, resumo: null, sugestao: null, lugares: [{ lugar: 'balcao', conta: null, sobrou: null }, { lugar: 'cardapio', conta: null, sobrou: null }] });
  });

  it('só sugere preço ao que dá prejuízo, ao que apertou e ao que vende muito e sobra pouco fora do reajuste', () => {
    expect(t.pratos.filter((p) => p.sugestao).map((p) => p.id).sort()).toEqual(['escond', 'exec']);
    // Fora do reajuste, a batata e o refrigerante também teriam o que subir.
    expect(tela({ ao: { noReajuste: new Set() } }).pedem.filter((p) => p.como === 'pouco').map((p) => 'prato' in p && p.prato).sort()).toEqual(['batata', 'refri']);
  });

  it('o preço que mudou depois da nota já é a resposta a ela', () => {
    const comTroca = (mudou: string) => {
      const q = lido();
      q.trocas.set('exec', { mudou, subiu: mudou });
      return doPrato(tela({ q }), 'exec').mudou!.aperta;
    };
    expect([comTroca('2026-12-28'), comTroca('2026-12-29'), comTroca('2027-01-02')]).toEqual([true, false, false]);
    // O custo que baixou aparece na gaveta, e não pede nada.
    const baixou = tela({ ao: { mudaram: new Map([['burger', [naNota({ de: 1300, para: 1120, causas: [] })]]]) } });
    expect([doPrato(baixou, 'burger').mudou!.aperta, baixou.pedem.some((p) => p.como === 'apertou')]).toEqual([false, false]);
  });

  it('a nota corrigida, ou a seguinte mais barata, solta o prato quando sobra menos da metade da alta', () => {
    const doExec = (...mudou: MudouNaLoja[]) => doPrato(tela({ ao: { mudaram: new Map([['exec', mudou]]) } }), 'exec').mudou!;
    // Dos R$ 16,40 de antes para os R$ 17,90 de agora são R$ 1,50.
    expect([naNota({ para: 1940 }), naNota({ para: 1941 }), naNota({ de: 1790, para: 1950 })].map((m) => doExec(m).aperta)).toEqual([true, false, false]);
    // O custo da entrega se compara com o da entrega.
    expect([naNota({ canal: 'delivery', de: 1750, para: 1900 }), naNota({ canal: 'delivery', de: 1900, para: 2060 })].map((m) => doExec(m).aperta)).toEqual([true, false]);
    // De duas altas, a que ainda vale; de outra loja, que esta conta não tem, não se sabe se voltou.
    expect(doExec(naNota({ dia: '2027-01-03', de: 1790, para: 1950 }), naNota())).toEqual({ dia: '2026-12-29', de: 1640, para: 1790, causas: [CARNE], perdeEm: [], aperta: true });
    expect(doExec(naNota({ lojaId: 'outra', de: 1790, para: 1950 })).aperta).toBe(true);
    expect(tela({ ao: { mudaram: new Map([['exec', [naNota({ de: 1790, para: 1950 })]]]) } }).pedem.some((p) => p.como === 'apertou')).toBe(false);
  });

  it('"Deixar assim" tira o prato da faixa e do que pede até o dia combinado; na lista ele continua', () => {
    const ate = (dia: string) => tela({ ao: { adiados: new Map([['escond', dia], ['exec', dia]]) } });
    expect(ate('2027-01-12')).toMatchObject({ perde: null, pedem: [{ como: 'reajuste' }, { como: 'parado', prato: 'salada' }] });
    expect(doPrato(ate('2027-01-12'), 'escond')).toMatchObject({ tipo: 'preju', adiadoAte: '2027-01-12' });
    // No dia combinado ele volta a pedir.
    expect(ate(HOJE_DO_DESENHO).pedem).toHaveLength(4);
    expect(doPrato(ate(HOJE_DO_DESENHO), 'escond').adiadoAte).toBeNull();
  });

  it('com os tipos desligados, sobra o prejuízo e o custo que falta; o resto fica sem situação', () => {
    const sem = tela({ ao: { mostrarTipos: false } });
    expect([...new Set(sem.pratos.map((p) => p.tipo))]).toEqual(['preju', 'sem_tipo', 'custo']);
    expect(sem.pedem.map((p) => p.como)).toEqual(['prejuizo', 'apertou', 'reajuste']);
    expect(sem.pratos.every((p) => p.semCorte === null)).toBe(true);
  });

  it('o grupo pequeno diz por que não separa em tipos', () => {
    const q = lido((l) => (['parmeg', 'escond', 'salada'].includes(l.id) ? { ativo: false } : {}));
    expect(doPrato(tela({ q }), 'exec')).toMatchObject({ tipo: 'sem_tipo', semCorte: 'poucos' });
  });

  it('com muitos pedindo, o cartão mostra os cinco primeiros e diz quantos faltam; o que perde mais dinheiro vem antes', () => {
    const q = lido((l) => (l.id === 'caldo' ? {} : { precoIfood: 9, preco99: null, na99: false }));
    const t2 = tela({ q });
    expect(t2.pedem.filter((p) => p.como === 'prejuizo')).toHaveLength(5);
    expect(t2.pedemMais).toBe(t2.pratos.filter((p) => p.tipo === 'preju').length - 5);
    const perdas = t2.pedem.flatMap((p) => ('prato' in p && p.como === 'prejuizo' ? [doPrato(t2, p.prato)] : [])).map((p) => -p.lugares.find((l) => l.lugar === p.resumo!.pior)!.sobrou!);
    expect(perdas).toEqual([...perdas].sort((a, b) => b - a));
    expect(t2.perde).toMatchObject({ prato: t2.pedem[0].como === 'prejuizo' ? t2.pedem[0].prato : '', outros: t2.pratos.filter((p) => p.tipo === 'preju').length - 1 });
  });

  it('o que já está em destaque, ou fora do cardápio digital, não é o parado da vez', () => {
    const parado = (muda: Partial<LinhaDoCadastro>) => {
      const p = tela({ q: lido((l) => (l.id === 'salada' ? muda : {})) }).pedem.find((x) => x.como === 'parado');
      return p && 'prato' in p ? p.prato : null;
    };
    expect([parado({}), parado({ destaque: true }), parado({ noCardapio: false })]).toEqual(['salada', 'pudim', 'pudim']);
  });

  it('quem vê e não muda preço recebe a conta, e nenhuma decisão de preço', () => {
    const doGerente = tela({ muda: false });
    expect([doGerente.pode, doGerente.pedem, doGerente.pedemMais]).toEqual([{ mudar: false }, [], 0]);
    expect(doPrato(doGerente, 'exec').resumo).toEqual(doPrato(t, 'exec').resumo);
  });

  it('com outras lojas na empresa, a conta é a da escolhida, e a tela sabe que o preço é de todas', () => {
    expect(telaDoLucro(lido(), [{ ...LOJA, sozinha: false }], lado(), null, true).precoDeTodas).toBe(true);
  });
});

describe('desde quando o preço não sobe', () => {
  const p = (criadoEm: string) => ({ criadoEm });
  it('pela última alta; sem ela, pelo cadastro ou pelo começo da trilha, e aí a tela diz "ao menos"', () => {
    expect(precoNoTempo(p('2025-06-01'), { mudou: '2026-12-01', subiu: '2026-04-06' }, '2027-01-05')).toEqual({ subiu: '2026-04-06', desde: '2026-04-06', meses: 8, aoMenos: false });
    expect(precoNoTempo(p('2025-06-01'), undefined, '2027-01-05')).toEqual({ subiu: null, desde: '2026-11-11', meses: 1, aoMenos: true });
    expect(precoNoTempo(p('2026-12-20'), undefined, '2027-01-05')).toEqual({ subiu: null, desde: '2026-12-20', meses: 0, aoMenos: false });
    // Só baixou: não se sabe quando subiu.
    expect(precoNoTempo(p('2025-06-01'), { mudou: '2026-12-01', subiu: null }, '2027-12-05')).toMatchObject({ subiu: null, desde: '2026-11-11', meses: 12 });
  });

  it('parou há um ano só quem não mudou nada em 12 meses: o que baixou no mês passado foi decisão de alguém', () => {
    const parou = (criadoEm: string, mudou: string | null, hoje: string) => parouHaUmAno(p(criadoEm), mudou ? { mudou, subiu: null } : undefined, hoje);
    expect([parou('2025-06-01', '2026-01-05', '2027-01-05'), parou('2025-06-01', '2026-01-06', '2027-01-05')]).toEqual([true, false]);
    expect([parou('2025-06-01', null, '2027-11-10'), parou('2025-06-01', null, '2027-11-11'), parou('2027-02-01', null, '2027-11-11')]).toEqual([false, true, false]);
  });
});

describe('a vista do gerente', () => {
  it('as fichas que faltam e as notas que subiram, cada insumo uma vez por nota, sem nada do que custa', () => {
    const queijo = { ...CARNE, itemId: 'item-queijo', nome: 'Queijo', certo: true };
    const notas = [{ ...DA_SECA, prato: 'escond' }, { ...naNota({ causas: [CARNE, SECA] }), prato: 'exec' }, { ...naNota({ causas: [queijo] }), prato: 'exec' }];
    // A do frango já foi corrigida: o custo voltou, e não há o que conferir.
    const corrigida = { ...naNota({ de: 1790, para: 1950, causas: [{ ...CARNE, itemId: 'item-frango', nome: 'Frango' }] }), prato: 'exec' };
    expect([...fichasQueFaltam(lido()), ...notasAConferir(lido(), [...notas, corrigida])]).toEqual([
      { tipo: 'ficha', prato: 'caldo', produtoId: 'caldo', nome: 'Caldo do dia', falta: { motivo: 'insumo', nomes: ['Músculo'], fichaId: 'ficha-caldo', ficha: 'Caldo do dia' } },
      { tipo: 'nota', itemId: 'item-carne', insumo: 'Carne', dia: '2026-12-29', subiuPct: 14 },
      { tipo: 'nota', itemId: 'item-seca', insumo: 'Carne-seca', dia: '2026-12-18', subiuPct: 11 },
    ]);
  });

  it('todo lugar da conta tem nome e jeito de dizer onde é', () => {
    expect(Object.keys(tela().textos.lugares)).toEqual([...LUGARES]);
  });
});
