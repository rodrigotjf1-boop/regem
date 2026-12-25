import {
  acoesDe,
  candidatosACasar,
  comOCredito,
  fraseDaReabertura,
  fraseDoFechado,
  mesesDoCredito,
  mesPedido,
  nomeDoMes,
  oQueFaltaParaFechar,
  podeCasar,
  porQueNaoServe,
  semOCredito,
  versaoDoMes,
  type AcoesDaLinha,
  type FechamentoDoMes,
} from './conciliacao.mes';
import { avaliar, type AjusteDePe, type Linha, type MarcaDaPessoa, type Recebivel, type Trecho } from './conciliacao.regras';
import { perguntaPronta } from './conciliacao.textos';
import { calculado, CASOS, CENTRO, combinada, CONTEXTO, credito, dados, linha99, linhas, NORTE, semana99 } from './conciliacao.teste-spec';

// O mês como a pessoa o vê, sem o banco: o que dá para fazer com cada linha, o que impede fechar e que crédito serve a cada recebível.

const ID = 'bbbbbbbb-0000-4000-8000-000000000001';
/** Os 16 recebíveis do protótipo com a chave que cada um tem de verdade: é por ela que se sabe se a linha tem um dono só. */
const CHAVES: Record<string, string> = {
  if16: `inf:${ID}`, if23: `inf:${ID}`, if09ln: `inf:${ID}`, n99a: `99:${ID}`, n99b: `99:${ID}`, n99ln09: `99:${ID}`, n99ln02: `99:${ID}`,
  maqcr: `maq:${CENTRO}:2026-12:credito`, maqdb: `maq:${CENTRO}:2026-12:debito`, pix: `pix:${CENTRO}:2026-12`, med1187: `golpe:${ID}`, vale: `vale:${CENTRO}:vr:2026-11-15`,
  dep: `dep:${CENTRO}:2026-12-14`, semvenda: `fora:${ID}`, anota: `anota:${CENTRO}:2026-12`, maqln: `maq:${NORTE}:2026-12`,
};
const linhaDe = (id: string, x: Partial<Recebivel> = {}, ajustes: AjusteDePe[] = []): Linha => avaliar({ ...CASOS.find((c) => c.id === id)!.r, chave: CHAVES[id], ...x }, ajustes, CONTEXTO);
const temPergunta = (l: Linha) => perguntaPronta(l, { empresa: 'Rede de Teste', loja: 'Loja Centro', cnpj: null }) !== null;
/** Só o que a tela ofereceria. */
const oferece = (l: Linha, mesAberto = true) => Object.fromEntries(Object.entries(acoesDe(l, { mesAberto, temPergunta: temPergunta(l) })).filter(([, v]) => v !== null && v !== false));
const marca = (tipo: MarcaDaPessoa['tipo'], x: Partial<MarcaDaPessoa> = {}): MarcaDaPessoa => ({ tipo, em: '2026-12-22', por: null, ...x });
const recusou = (f: () => unknown): string => {
  try {
    f();
  } catch (e) {
    return (e as { getResponse(): { code: string } }).getResponse().code;
  }
  return 'passou';
};

describe('o que dá para fazer com cada linha', () => {
  it.each<[string, Partial<AcoesDaLinha>]>([
    ['if16', { aceitar: { tipo: 'diferenca', centavos: 3_500 }, perguntei: true }],
    ['if23', { casar: true }],
    ['if09ln', { reconhecer: { centavos: 235_696 }, naoReconheco: true, perguntei: true }],
    ['n99a', {}],
    ['n99b', { casar: true }],
    ['n99ln09', { aceitar: { tipo: 'nao_caiu', centavos: 120_689 }, casar: true, perguntei: true }],
    ['n99ln02', {}],
    ['maqcr', { aceitar: { tipo: 'taxa', centavos: 5_520 }, perguntei: true, verATaxa: true }],
    ['maqdb', {}],
    ['pix', {}],
    ['med1187', { aceitar: { tipo: 'golpe', centavos: 8_650 }, casar: true, contestei: true, perguntei: true }],
    ['vale', { cienteDoPrazo: true, perguntei: true, verATaxa: true }],
    ['dep', {}],
    ['semvenda', { issoEOQue: expect.any(String) as unknown as string }],
    ['anota', {}],
    ['maqln', {}],
  ])('%s', (id, esperado) => {
    expect(oferece(linhaDe(id))).toEqual(esperado);
  });

  it('no mês fechado só sobra o acompanhamento: nada do que muda a conta é oferecido', () => {
    const sobra = new Set(CASOS.flatMap((c) => Object.keys(oferece(linhaDe(c.id), false))));
    expect([...sobra].sort()).toEqual(['contestei', 'perguntei', 'verATaxa']);
  });

  it('o que a pessoa já anotou não é oferecido de novo', () => {
    expect(oferece(linhaDe('n99ln09', { marcas: [marca('perguntei')] }))).not.toHaveProperty('perguntei');
    expect(oferece(linhaDe('med1187', { marcas: [marca('contestei')] }))).not.toHaveProperty('contestei');
    expect(oferece(linhaDe('vale', { marcas: [marca('ciente_prazo', { dados: { dias: 19 } })] }))).toEqual({ perguntei: true, verATaxa: true });
    // Quem não reconhece o repasse retido ainda pode mudar de ideia e reconhecer.
    expect(oferece(linhaDe('if09ln', { marcas: [marca('nao_reconheco')] }))).toEqual({ reconhecer: { centavos: 235_696 }, perguntei: true });
  });

  it('casar à mão só onde o crédito tem um dono só', () => {
    const naoCaiu = (chave: string) => podeCasar(linhaDe('n99ln09', { chave }));
    expect([`99:${ID}`, `inf:${ID}`, `vale:${CENTRO}:va:2026-11-30`].map(naoCaiu)).toEqual([true, true, true]);
    // A linha que junta vários lotes, a semana que ninguém informou e o mês da maquininha não têm um dono só.
    expect([`maq:${CENTRO}:2026-12:credito`, `99:${CENTRO}:2026-12-07`, `ifood:${CENTRO}:2026-12-07`, `maq:${NORTE}:2026-12`].map(naoCaiu)).toEqual([false, false, false, false]);
    // O vale com o combinado e sem o crédito do valor exato casa; sem o combinado, não se sabe nem quando ele cairia.
    const vale = { falta: 'o crédito da operadora', caiu: [], prazo: null };
    expect([podeCasar(linhaDe('vale', vale)), podeCasar(linhaDe('vale', { ...vale, previsto: null }))]).toEqual([true, false]);
    // O que a pessoa aceitou como "não caiu" e depois apareceu também casa: o ajuste se desfaz junto.
    const aceito: AjusteDePe = { id: 'aj', tipo: 'nao_caiu', centavos: 120_689, motivo: 'Perdido', dia: '2026-12-20', por: null };
    expect(podeCasar(linhaDe('n99ln09', {}, [aceito]))).toBe(true);
  });
});

describe('que crédito serve a cada recebível', () => {
  const semana = semana99(162_646, [linha99({ vendas: 162_646 })], { id: ID });
  const chave = `99:${ID}`;
  const lancamentos = [
    credito('2026-12-18', 100_000, { id: 'longe' }), credito('2026-12-16', 162_000, { id: 'perto' }), credito('2026-12-06', 90_000, { id: 'dez-dias-antes' }),
    credito('2026-12-05', 162_600, { id: 'cedo-demais' }), credito('2026-12-16', 162_646, { id: 'outra-loja', unidadeId: NORTE }), credito('2026-12-16', -162_646, { id: 'saida' }),
    credito('2026-12-16', 162_640, { id: 'nao-e-da-loja', situacao: 'nao_e_da_loja' }), credito('2026-12-16', 162_641, { id: 'ja-casado', situacao: 'casado' }),
  ];

  it('os de valor mais perto primeiro, só os que a gravação aceitaria', () => {
    const calc = calculado({ semanas99: [semana], lancamentos });
    const l = calc.linhas.find((x) => x.recebivel.chave === chave)!;
    expect(l.situacao).toBe('naocaiu');
    expect(candidatosACasar([calc], l, 8).map((c) => c.id)).toEqual(['perto', 'longe', 'dez-dias-antes']);
    expect(candidatosACasar([calc], l, 1).map((c) => c.id)).toEqual(['perto']);
    // Cada recusa diz o motivo, e é a mesma que a gravação daria.
    const porQue = Object.fromEntries(lancamentos.map((c) => [c.id, porQueNaoServe(c, l, new Set())?.codigo ?? null]));
    expect(porQue).toEqual({
      longe: null, perto: null, 'dez-dias-antes': null, 'cedo-demais': 'CREDITO_LONGE', 'outra-loja': 'OUTRA_LOJA', saida: 'SO_CREDITO', 'nao-e-da-loja': 'CREDITO_NAO_E_DA_LOJA', 'ja-casado': 'CREDITO_JA_USADO',
    });
  });

  it('o crédito que já é de outro recebível, neste mês ou no seguinte, não é oferecido; o de um mês fechado também não', () => {
    const outra = { ...semana, id: 'bbbbbbbb-0000-4000-8000-000000000002', valorCentavos: 50_000, linhas: [linha99({ vendas: 50_000 })] };
    const deJaneiro = { ...outra, id: 'bbbbbbbb-0000-4000-8000-000000000003', saqueEm: '2027-01-06', valorCentavos: 70_000, linhas: [linha99({ vendas: 70_000 })] };
    const todos = [credito('2026-12-16', 50_000, { id: 'da-outra' }), credito('2027-01-06', 70_000, { id: 'de-janeiro' }), credito('2027-01-08', 162_600, { id: 'atrasado' })];
    const dezembro = calculado({ semanas99: [semana, outra], lancamentos: todos.slice(0, 1) });
    const janeiro = (fechados: string[]) => calculado({ mes: '2027-01', hoje: '2027-01-20', semanas99: [semana, outra, deJaneiro], lancamentos: todos }, { fechados: new Map(fechados.map((m) => [m, new Map()])) });
    const l = dezembro.linhas.find((x) => x.recebivel.chave === chave)!;
    expect(candidatosACasar([dezembro, janeiro([])], l, 8).map((c) => c.id)).toEqual(['atrasado']);
    expect(candidatosACasar([dezembro, janeiro(['2027-01'])], l, 8)).toEqual([]);
  });

  it('procura no mês da linha e nos dois seguintes, sem passar de hoje', () => {
    expect(mesesDoCredito('2026-12', '2026-12-23')).toEqual(['2026-12']);
    expect(mesesDoCredito('2026-11', '2026-12-23')).toEqual(['2026-11', '2026-12']);
    expect(mesesDoCredito('2026-08', '2026-12-23')).toEqual(['2026-08', '2026-09', '2026-10']);
  });

  it('a prévia de casar e de desfazer é a mesma conta da tela, e não mexe no que recebeu', () => {
    const d = dados({ semanas99: [semana], lancamentos: [credito('2026-12-16', 162_000, { id: 'c-1' })] });
    const copia = JSON.stringify(d);
    const casada = comOCredito(d, chave, d.lancamentos[0], [])!;
    expect([casada.situacao, casada.caiuCentavos, casada.diferencaCentavos]).toEqual(['diferenca', 162_000, -646]);
    expect(comOCredito(d, 'nao-existe', d.lancamentos[0], [])).toBeNull();
    expect(JSON.stringify(d)).toBe(copia);

    const jaCasada = dados({ semanas99: [semana], lancamentos: [credito('2026-12-16', 162_000, { id: 'c-1', situacao: 'casado' })], casamentos: [{ chave, lancamentoId: 'c-1' }] });
    expect(linhas(jaCasada).find((l) => l.recebivel.chave === chave)!.situacao).toBe('diferenca');
    expect(semOCredito(jaCasada, chave, 'c-1', [])!.situacao).toBe('naocaiu');
  });

  it('casar um crédito na linha aceita como "não caiu" desfaz o ajuste junto', () => {
    const ajuste: AjusteDePe = { id: 'aj-1', tipo: 'nao_caiu', centavos: 162_646, motivo: 'Perdido', dia: '2026-12-20', por: null };
    const d = dados({ semanas99: [semana], lancamentos: [credito('2026-12-22', 162_640, { id: 'c-1' })], ajustes: new Map([[chave, [ajuste]]]) });
    expect(linhas(d).find((l) => l.recebivel.chave === chave)!.situacao).toBe('aceito');
    expect(comOCredito(d, chave, d.lancamentos[0], ['aj-1'])).toMatchObject({ situacao: 'diferenca', diferencaCentavos: -6 });
  });
});

describe('fechar o mês', () => {
  const LOJAS = [{ id: CENTRO, nome: 'Loja Centro', ativa: true }, { id: NORTE, nome: 'Loja Norte', ativa: true }];
  const extrato = (de: string, ate: string, ...mais: Trecho[]) => new Map<string, Trecho[]>([[CENTRO, [{ de, ate }, ...mais]], [NORTE, [{ de, ate }, ...mais]]]);

  it('diz tudo o que falta: o mês acabar, o extrato de cada loja e as decisões', () => {
    expect(oQueFaltaParaFechar('2026-12', '2026-12-23', CASOS.map((c) => linhaDe(c.id)), LOJAS, extrato('2026-11-23', '2026-12-22'))).toEqual([
      { codigo: 'MES_NAO_ACABOU', texto: 'Dezembro ainda não acabou: dá para fechar a partir de 01/01.' },
      { codigo: 'FALTA_EXTRATO', texto: 'Falta o extrato de 23 a 31/12 da Loja Centro.' },
      { codigo: 'FALTA_EXTRATO', texto: 'Falta o extrato de 23 a 31/12 da Loja Norte.' },
      { codigo: 'FALTA_DECIDIR', texto: '7 recebíveis pedem você antes.' },
    ]);
  });

  it('"a caminho" e "falta o dado" não impedem; um dia sem extrato no meio do mês, sim', () => {
    const semPendencia = ['n99a', 'n99b', 'n99ln02', 'anota', 'maqln', 'dep'].map((id) => linhaDe(id));
    expect(oQueFaltaParaFechar('2026-12', '2027-01-02', semPendencia, LOJAS, extrato('2026-11-23', '2026-12-31'))).toEqual([]);
    expect(oQueFaltaParaFechar('2026-12', '2027-01-02', semPendencia, LOJAS, extrato('2026-11-23', '2026-12-09', { de: '2026-12-11', ate: '2026-12-31' })).map((m) => m.texto)).toEqual([
      'Falta o extrato de 10/12 da Loja Centro.', 'Falta o extrato de 10/12 da Loja Norte.',
    ]);
  });

  it('a loja que não usa a conciliação não segura o mês; a que tem recebível à espera do banco, sim', () => {
    const doNorte = linhaDe('n99ln02');
    const soCentro = new Map([[CENTRO, [{ de: '2026-12-01', ate: '2026-12-31' }]]]);
    expect(oQueFaltaParaFechar('2026-12', '2027-01-02', [linhaDe('n99a')], LOJAS, soCentro)).toEqual([]);
    expect(oQueFaltaParaFechar('2026-12', '2027-01-02', [linhaDe('n99a'), doNorte], LOJAS, soCentro)).toEqual([{ codigo: 'FALTA_EXTRATO', texto: 'Falta o extrato de 01 a 31/12 da Loja Norte.' }]);
  });

  it('a versão do mês não depende da ordem das linhas e muda quando qualquer uma muda', () => {
    const todas = ['n99a', 'maqdb', 'dep'].map((id) => linhaDe(id));
    expect(versaoDoMes([...todas].reverse())).toBe(versaoDoMes(todas));
    expect(versaoDoMes([...todas.slice(1), linhaDe('n99a', { caiu: [{ lancamentoId: 'x', dia: '2026-12-16', centavos: 162_640, como: 'sozinho' }] })])).not.toBe(versaoDoMes(todas));
    expect(versaoDoMes(todas.slice(1))).not.toBe(versaoDoMes(todas));
  });

  it('a frase do mês fechado diz quem fechou, a conta e o que ficou de diferença', () => {
    const f: FechamentoDoMes = { id: 'f', recebiveis: 9, deviaCentavos: 4_261_802, caiuCentavos: 4_261_802, partes: {}, ajustes: 0, taxas: [], extratoAte: '2026-11-30', em: '2026-12-04T15:00:00.000Z', porId: 'eu', por: 'Paula', resumo: null };
    expect(fraseDoFechado(f, '2026-12-04', 'eu')).toBe('Fechado por você, sexta, 04/12, com o PIN: 9 recebíveis, R$ 42.618,02 deviam cair e R$ 42.618,02 caíram. Bateu.');
    expect(fraseDoFechado({ ...f, caiuCentavos: 4_260_562 }, '2026-12-04', 'outra')).toBe(
      'Fechado por Paula, sexta, 04/12, com o PIN: 9 recebíveis, R$ 42.618,02 deviam cair e R$ 42.605,62 caíram. A diferença é de −R$ 12,40, com a explicação de cada parte.',
    );
    expect(fraseDoFechado({ ...f, caiuCentavos: 4_260_562, ajustes: 1, por: null }, '2026-12-04', 'outra')).toBe(
      'Fechado pelo presidente, sexta, 04/12, com o PIN: 9 recebíveis, R$ 42.618,02 deviam cair e R$ 42.605,62 caíram. A diferença de −R$ 12,40 tem 1 ajuste aceito.',
    );
    expect(fraseDoFechado({ ...f, ajustes: 2 }, '2026-12-04', 'eu')).toMatch(/ Bateu, com 2 ajustes aceitos\.$/);
    expect(fraseDaReabertura({ porId: 'eu', por: 'Paula', motivo: 'Chegou outro extrato' }, '2026-12-07', 'eu')).toBe('Reaberto por você, segunda, 07/12, com o PIN: "Chegou outro extrato".');
  });

  it('o mês pedido: o de hoje quando não vem, nunca um que não começou', () => {
    expect([mesPedido(undefined, '2026-12-23'), mesPedido('2026-11', '2026-12-23'), nomeDoMes('2026-03')]).toEqual(['2026-12', '2026-11', 'Março de 2026']);
    expect(['2026-13', '2026-1', '12/2026', ''].map((m) => recusou(() => mesPedido(m, '2026-12-23')))).toEqual(['MES_INVALIDO', 'MES_INVALIDO', 'MES_INVALIDO', 'MES_INVALIDO']);
    expect(recusou(() => mesPedido('2027-01', '2026-12-23'))).toBe('MES_FUTURO');
  });
});

describe('o vale com o combinado e sem o crédito do valor exato', () => {
  it('oferece casar à mão, e o crédito escolhido dá a diferença em vez de "falta o dado"', () => {
    const d = dados({ vendasPorForma: [{ unidadeId: CENTRO, dia: '2026-11-10', grupo: 'vr', centavos: 215_000 }], taxas: [combinada('vr', 360, 15)], lancamentos: [credito('2026-12-01', 205_000, { id: 'c-1' })] });
    const l = linhas(d).find((x) => x.recebivel.canal === 'vale')!;
    expect([l.situacao, podeCasar(l)]).toEqual(['faltadado', true]);
    expect(comOCredito(d, l.recebivel.chave, d.lancamentos[0], [])).toMatchObject({ situacao: 'diferenca', caiuCentavos: 205_000, diferencaCentavos: -2_260 });
  });
});
