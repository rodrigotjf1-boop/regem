import { casarPares } from '../banco-repasses/casar-pelo-valor';
import {
  avaliar,
  cobre,
  combinadaEm,
  comOsAjustes,
  conciliacaoDisponivel,
  conciliacaoLigada,
  contaDoMes,
  contestarAte,
  diferenca,
  ehMes,
  extratoAte,
  filtrar,
  informado,
  juntarTrechos,
  mesAnterior,
  mesDoRecebivel,
  mesEmQueAparece,
  mesSeguinte,
  oQueAceitar,
  oQueMudaria,
  oQueReconhecer,
  ordenar,
  pedeAPessoa,
  PARTES_DO_MES,
  segundaDe,
  semExtrato,
  SITUACOES,
  situacaoDaTaxa,
  taxaEmCentavos,
  ultimoDiaDoMes,
  type AjusteDePe,
  type ItemDoFechado,
  type Linha,
  type Recebivel,
  type TaxaCombinada,
} from './conciliacao.regras';
import { CASOS, CENTRO, CONTEXTO, DEZEMBRO, DEZEMBRO_SEM_O_IFOOD, FIM_DO_EXTRATO, NORTE, semOIfood } from './conciliacao.teste-spec';

const linhaDe = (id: string, ajustes: AjusteDePe[] = [], ctx = CONTEXTO): Linha => avaliar(CASOS.find((c) => c.id === id)!.r, ajustes, ctx);
const ajuste = (x: Partial<AjusteDePe> & Pick<AjusteDePe, 'tipo' | 'centavos'>): AjusteDePe => ({ id: 'aj-1', motivo: 'Conferi com o canal.', dia: '2026-12-23', por: 'Presidente de teste', ...x });
const somaDosDebitos = (l: Linha) => l.recebivel.debitos.reduce((s, d) => s + d.centavos, 0);

describe('a chave da frente', () => {
  it('nasce desligada, liga com CONCILIACAO=1 e nunca vale no servidor da loja', () => {
    expect(conciliacaoLigada({})).toBe(false);
    expect(conciliacaoLigada({ CONCILIACAO: '0' })).toBe(false);
    expect(conciliacaoLigada({ CONCILIACAO: '1' })).toBe(true);
    const antes = process.env.EDGE_MODE;
    try {
      delete process.env.EDGE_MODE;
      expect(conciliacaoDisponivel({ CONCILIACAO: '1' })).toBe(true);
      process.env.EDGE_MODE = 'true';
      expect(conciliacaoDisponivel({ CONCILIACAO: '1' })).toBe(false);
    } finally {
      if (antes === undefined) delete process.env.EDGE_MODE;
      else process.env.EDGE_MODE = antes;
    }
  });
});

describe('os 16 recebíveis do protótipo', () => {
  it.each(CASOS.map((c) => [c.id, c] as const))('%s: o que devia, a diferença e a situação', (_id, c) => {
    const l = avaliar(c.r, [], CONTEXTO);
    expect({ devia: l.deviaCentavos, dif: l.diferencaCentavos, situacao: l.situacao }).toEqual({ devia: c.devia, dif: c.dif, situacao: c.situacao });
  });

  it('as partes explicam a diferença ao centavo em todos os que caíram', () => {
    for (const c of CASOS) {
      const l = avaliar(c.r, [], CONTEXTO);
      if (l.deviaCentavos === null || (!c.r.caiu.length && l.situacao !== 'retido')) continue;
      expect([c.id, somaDosDebitos(l)]).toEqual([c.id, l.deviaCentavos - l.caiuCentavos]);
    }
  });

  it('o que o canal informou não tira o retido: ele informou o valor e o segurou', () => {
    expect(informado(CASOS.find((c) => c.id === 'if09ln')!.r)).toBe(235_696);
    expect(informado(CASOS.find((c) => c.id === 'if16')!.r)).toBe(314_200);
    expect(informado(CASOS.find((c) => c.id === 'maqln')!.r)).toBeNull();
  });

  it('dezembro fecha ao centavo, com o iFood informado e sem ele', () => {
    for (const [casos, esperado] of [
      [CASOS.map((c) => c.r), DEZEMBRO],
      [CASOS.map((c) => semOIfood(c.r)), DEZEMBRO_SEM_O_IFOOD],
    ] as const) {
      const m = contaDoMes(casos.map((r) => avaliar(r, [], CONTEXTO)));
      expect(m.recebiveis).toBe(esperado.recebiveis);
      expect([m.deviaCentavos, m.caiuCentavos]).toEqual([esperado.devia, esperado.caiu]);
      expect(m.partes).toEqual(esperado.partes);
      expect(PARTES_DO_MES.reduce((s, p) => s + m.partes[p], 0)).toBe(m.deviaCentavos - m.caiuCentavos);
      expect(m.canais.map((c) => [c.canal, c.deviaCentavos, c.caiuCentavos])).toEqual(esperado.canais);
    }
  });

  it('a lista sai pela situação e pelo previsto; a contagem não muda com a situação escolhida', () => {
    const linhas = CASOS.map((c) => avaliar(c.r, [], CONTEXTO));
    const texto = (l: Linha) => `${l.recebivel.chave} ${l.recebivel.debitos.map((d) => d.texto).join(' ')}`;
    const todas = filtrar(linhas, {}, texto);
    expect(Object.fromEntries(todas.contagem.map((c) => [c.situacao, c.n]))).toEqual({
      todas: 16, retido: 1, golpe: 1, naocaiu: 1, diferenca: 1, acima: 2, semvenda: 1, faltadado: 2, caminho: 2, aceito: 1, bateu: 4,
    });
    expect(todas.linhas.map((l) => l.recebivel.chave).slice(0, 6)).toEqual(['if09ln', 'med1187', 'n99ln09', 'if16', 'vale', 'maqcr']);
    const acima = filtrar(linhas, { situacao: 'acima' }, texto);
    expect(acima.linhas).toHaveLength(2);
    expect(acima.contagem).toEqual(todas.contagem);
    // Com o filtro da loja e a busca (sem acento), a contagem acompanha; a situação escolhida continua à vista com zero.
    const norte = filtrar(linhas, { unidadeId: NORTE, situacao: 'golpe', busca: 'RECLAMACAO' }, texto);
    expect(norte.linhas).toHaveLength(0);
    expect(norte.contagem).toEqual([{ situacao: 'todas', n: 1 }, { situacao: 'golpe', n: 0 }, { situacao: 'aceito', n: 1 }]);
  });

  it('a ordem é total: a mesma lista embaralhada sai igual', () => {
    const linhas = CASOS.map((c) => avaliar(c.r, [], CONTEXTO));
    const chaves = (ls: Linha[]) => ordenar(ls).map((l) => l.recebivel.chave);
    expect(chaves([...linhas].reverse())).toEqual(chaves(linhas));
    expect(new Set(linhas.map((l) => SITUACOES.indexOf(l.situacao))).size).toBe(10);
  });
});

describe('"Não caiu" só com o extrato lido', () => {
  const so = (trechos: { de: string; ate: string }[], diasDeEspera = 5) => ({ diasDeEspera, trechos: () => trechos });

  it('sem extrato, ou com o extrato antes do fim da espera, a linha fica "A caminho"', () => {
    expect(linhaDe('n99ln09', [], so([])).situacao).toBe('caminho');
    // Previsto em 09/12, 5 dias de espera: o extrato até 14/12 ainda não diz; o de 15/12 diz.
    expect(linhaDe('n99ln09', [], so([{ de: '2026-12-01', ate: '2026-12-14' }])).situacao).toBe('caminho');
    expect(linhaDe('n99ln09', [], so([{ de: '2026-12-01', ate: '2026-12-15' }])).situacao).toBe('naocaiu');
  });

  it('um dia sem extrato no meio da janela também não deixa dizer', () => {
    const comBuraco = juntarTrechos([{ de: '2026-12-01', ate: '2026-12-09' }, { de: '2026-12-11', ate: '2026-12-22' }]);
    expect(linhaDe('n99ln09', [], so(comBuraco)).situacao).toBe('caminho');
    const semBuraco = juntarTrechos([{ de: '2026-12-10', ate: '2026-12-22' }, { de: '2026-12-01', ate: '2026-12-09' }]);
    expect(semBuraco).toEqual([{ de: '2026-12-01', ate: '2026-12-22' }]);
    expect(linhaDe('n99ln09', [], so(semBuraco)).situacao).toBe('naocaiu');
  });

  it('os dias de espera são o ajuste da empresa', () => {
    const ate13 = [{ de: '2026-12-01', ate: '2026-12-13' }];
    expect(linhaDe('n99ln09', [], so(ate13, 3)).situacao).toBe('naocaiu');
    expect(linhaDe('n99ln09', [], so(ate13, 5)).situacao).toBe('caminho');
  });

  it('as sangrias sem depósito nunca viram "Não caiu"', () => {
    const dep = CASOS.find((c) => c.id === 'dep')!.r;
    expect(avaliar({ ...dep, previsto: '2026-12-07', caiu: [] }, [], CONTEXTO).situacao).toBe('caminho');
  });

  it('os dias que faltam importar para fechar o mês', () => {
    const t = juntarTrechos([{ de: '2026-11-28', ate: '2026-12-10' }, { de: '2026-12-14', ate: FIM_DO_EXTRATO }, { de: null, ate: null }]);
    expect(semExtrato(t, '2026-12-01', '2026-12-31')).toEqual([{ de: '2026-12-11', ate: '2026-12-13' }, { de: '2026-12-23', ate: '2026-12-31' }]);
    expect(semExtrato([], '2026-12-01', '2026-12-31')).toEqual([{ de: '2026-12-01', ate: '2026-12-31' }]);
    expect(semExtrato([{ de: '2026-11-01', ate: '2027-01-05' }], '2026-12-01', '2026-12-31')).toEqual([]);
    expect(cobre(t, '2026-12-01', '2026-12-10')).toBe(true);
    expect(extratoAte(t)).toBe(FIM_DO_EXTRATO);
  });
});

describe('o que a pessoa aceita', () => {
  it('cada situação aceita o seu valor', () => {
    expect(oQueAceitar(linhaDe('if16'))).toEqual({ tipo: 'diferenca', centavos: 3_500 }); // só o que ninguém explicou
    expect(oQueAceitar(linhaDe('med1187'))).toEqual({ tipo: 'golpe', centavos: 8_650 });
    expect(oQueAceitar(linhaDe('maqcr'))).toEqual({ tipo: 'taxa', centavos: 5_520 });
    expect(oQueAceitar(linhaDe('n99ln09'))).toEqual({ tipo: 'nao_caiu', centavos: 120_689 });
    expect(oQueReconhecer(linhaDe('if09ln'))).toEqual({ tipo: 'retido', centavos: 235_696 });
    for (const id of ['vale', 'if09ln', 'n99a', 'if23', 'semvenda', 'anota', 'n99ln02']) expect([id, oQueAceitar(linhaDe(id))]).toEqual([id, null]);
  });

  it.each([
    ['if16', 'diferenca', 3_500],
    ['med1187', 'golpe', 8_650],
    ['maqcr', 'taxa', 5_520],
    ['n99ln09', 'nao_caiu', 120_689],
    ['if09ln', 'retido', 235_696],
  ] as const)('%s aceito vira "Ajuste aceito", com a mesma diferença, no explicado do mês', (id, tipo, centavos) => {
    const antes = linhaDe(id);
    const l = linhaDe(id, [ajuste({ tipo, centavos })]);
    expect(l.situacao).toBe('aceito');
    expect([l.deviaCentavos, l.caiuCentavos]).toEqual([antes.deviaCentavos, antes.caiuCentavos]);
    expect(somaDosDebitos(l)).toBe(l.deviaCentavos! - l.caiuCentavos);
    expect(contaDoMes([l]).partes).toEqual({ retido: 0, naocaiu: 0, golpe: 0, taxa: 0, falta: 0, exp: l.deviaCentavos! - l.caiuCentavos });
    expect(l.versao).not.toBe(antes.versao);
    expect(pedeAPessoa(l)).toBe(false);
  });

  it('o cancelamento explicado também espera o "aceito" quando não há mais nada a explicar', () => {
    const r = CASOS.find((c) => c.id === 'if16')!.r;
    const soExplicado = avaliar({ ...r, debitos: r.debitos.slice(0, 2), caiu: [{ ...r.caiu[0], centavos: 317_700 }] }, [], CONTEXTO);
    expect(soExplicado.situacao).toBe('diferenca');
    expect(oQueAceitar(soExplicado)).toEqual({ tipo: 'diferenca', centavos: 8_500 });
  });

  it('o que ninguém explicou aparece sozinho, mesmo quando o canal não o informa', () => {
    const r = CASOS.find((c) => c.id === 'n99a')!.r;
    const aMenos = avaliar({ ...r, caiu: [{ ...r.caiu[0], centavos: 162_640 }] }, [], CONTEXTO);
    expect(aMenos.situacao).toBe('diferenca');
    expect(aMenos.recebivel.debitos).toEqual([{ tipo: 'falta', centavos: 6, texto: 'Diferença sem explicação' }]);
    const aMais = avaliar({ ...r, caiu: [{ ...r.caiu[0], centavos: 162_700 }] }, [], CONTEXTO);
    expect(oQueAceitar(aMais)).toEqual({ tipo: 'diferenca', centavos: -54 });
    expect(avaliar({ ...r, caiu: [{ ...r.caiu[0], centavos: 162_700 }] }, [ajuste({ tipo: 'diferenca', centavos: -54 })], CONTEXTO).situacao).toBe('aceito');
  });

  it('aceitar vale para o valor visto: a diferença que muda depois volta a pedir', () => {
    const r = CASOS.find((c) => c.id === 'if16')!.r;
    const maior: Recebivel = { ...r, debitos: [...r.debitos.slice(0, 2), { ...r.debitos[2], centavos: 5_000 }], caiu: [{ ...r.caiu[0], centavos: 312_700 }] };
    const l = avaliar(maior, [ajuste({ tipo: 'diferenca', centavos: 3_500 })], CONTEXTO);
    expect(l.situacao).toBe('diferenca');
    expect(oQueAceitar(l)).toEqual({ tipo: 'diferenca', centavos: 1_500 });
  });

  it('o dinheiro que cai depois de aceito como "não caiu" pede para desfazer, não para aceitar outro', () => {
    const r = CASOS.find((c) => c.id === 'n99ln09')!.r;
    const l = avaliar({ ...r, caiu: [{ lancamentoId: 'x', dia: '2026-12-20', centavos: 120_689, como: 'sozinho' }] }, [ajuste({ tipo: 'nao_caiu', centavos: 120_689 })], CONTEXTO);
    expect(l.situacao).toBe('diferenca');
    expect(diferenca(l.recebivel)).toBe(0);
    expect(somaDosDebitos(l)).toBe(0);
    expect(oQueAceitar(l)).toBeNull();
  });

  it('o ajuste não some se o crédito for retificado pelo banco: volta a esperar o dinheiro', () => {
    const r = CASOS.find((c) => c.id === 'if16')!.r;
    expect(avaliar({ ...r, caiu: [] }, [ajuste({ tipo: 'diferenca', centavos: 3_500 })], CONTEXTO).situacao).toBe('naocaiu');
  });

  it('o repasse que o canal zerou não fica esperando crédito', () => {
    const r = CASOS.find((c) => c.id === 'n99a')!.r;
    const zerado: Recebivel = { ...r, debitos: [{ tipo: 'exp', centavos: 162_646, texto: 'Pedidos cancelados' }], caiu: [] };
    expect(avaliar(zerado, [], CONTEXTO).situacao).toBe('diferenca');
    expect(avaliar({ ...r, vendCentavos: 0, partes: [], caiu: [] }, [], CONTEXTO).situacao).toBe('bateu');
  });

  it('o prazo acima sai do "pede você" quando a pessoa diz que está ciente, e a situação continua', () => {
    const r = CASOS.find((c) => c.id === 'vale')!.r;
    expect(pedeAPessoa(avaliar(r, [], CONTEXTO))).toBe(true);
    const ciente = avaliar({ ...r, marcas: [{ tipo: 'ciente_prazo', em: '2026-12-23', por: null }] }, [], CONTEXTO);
    expect([ciente.situacao, pedeAPessoa(ciente)]).toEqual(['acima', false]);
    // Ela disse que sabia dos 19 dias. Outro lote que leve 25 é outro atraso, e volta a pedir.
    const comDias = (real: number) => pedeAPessoa(avaliar({ ...r, prazo: { combinado: 15, real, passou: true }, marcas: [{ tipo: 'ciente_prazo', em: '2026-12-23', por: null, dados: { dias: 19 } }] }, [], CONTEXTO));
    expect([19, 25].map(comDias)).toEqual([false, true]);
    // A taxa acima não some com o "ciente": é dinheiro.
    const taxa = CASOS.find((c) => c.id === 'maqcr')!.r;
    expect(pedeAPessoa(avaliar({ ...taxa, marcas: [{ tipo: 'ciente_prazo', em: '2026-12-23', por: null }] }, [], CONTEXTO))).toBe(true);
  });

  it('comOsAjustes não mexe no recebível que recebeu', () => {
    const r = CASOS.find((c) => c.id === 'if16')!.r;
    const copia = JSON.parse(JSON.stringify(r));
    comOsAjustes(r, [ajuste({ tipo: 'diferenca', centavos: 3_500 })]);
    expect(r).toEqual(copia);
  });

  it('o Pix devolvido por golpe se contesta em até 80 dias da devolução', () => {
    expect(contestarAte('2026-12-19')).toBe('2027-03-09');
  });
});

describe('casar pelo valor (a janela de 2 dias antes a 5 depois)', () => {
  const e = (id: string, dia: string, centavos: number) => ({ id, dia, centavos });
  it('só o valor exato, na janela, um par de cada lado', () => {
    const creditos = [e('c1', '2026-12-16', 100), e('c2', '2026-12-17', 100), e('c3', '2026-12-16', 101), e('c4', '2026-12-22', 200), e('c5', '2026-12-13', 300)];
    const pares = casarPares([e('a', '2026-12-16', 100), e('b', '2026-12-16', 200), e('c', '2026-12-16', 300), e('d', '2026-12-16', 100)], creditos);
    // `a` e `d` disputam o mesmo dia: o menor id leva o mais perto, e o outro fica com o do dia seguinte. 200 e 300 passam da janela.
    expect([...pares].sort()).toEqual([['a', 'c1'], ['d', 'c2']]);
  });
  it('o crédito escolhe o previsto mais perto dele', () => {
    const pares = casarPares([e('longe', '2026-12-12', 500), e('perto', '2026-12-16', 500)], [e('c', '2026-12-17', 500)]);
    expect([...pares]).toEqual([['perto', 'c']]);
  });
  it('respeita a origem que cada um aceita e as pontas da janela', () => {
    const esperado = { ...e('x', '2026-12-16', 700), serve: (c: { id: string }) => c.id !== 'nao' };
    expect([...casarPares([esperado], [e('nao', '2026-12-16', 700), e('sim', '2026-12-21', 700)])]).toEqual([['x', 'sim']]);
    expect(casarPares([esperado], [e('sim', '2026-12-14', 700)]).size).toBe(1);
    expect(casarPares([esperado], [e('sim', '2026-12-13', 700)]).size).toBe(0);
  });
});

describe('os meses do banco', () => {
  it('o mês é o do crédito; sem crédito, o do previsto', () => {
    const r = (id: string) => CASOS.find((c) => c.id === id)!.r;
    expect(mesDoRecebivel(r('vale'))).toBe('2026-12'); // previsto em 30/11, caiu em 04/12
    expect(mesDoRecebivel({ ...r('vale'), caiu: [] })).toBe('2026-11');
    expect([mesSeguinte('2026-12'), mesAnterior('2026-01'), ultimoDiaDoMes('2028-02')]).toEqual(['2027-01', '2025-12', '2028-02-29']);
    expect(['2026-12', '2026-13', '26-12', 202612, '2026-12-01'].map(ehMes)).toEqual([true, false, false, false, false]);
    expect([segundaDe('2026-12-13'), segundaDe('2026-12-14')]).toEqual(['2026-12-07', '2026-12-14']);
  });

  const item = (l: Linha): [string, ItemDoFechado] => [l.recebivel.chave, { chave: l.recebivel.chave, situacao: l.situacao, conta: l.conta, lancamentos: [] }];
  it('o que estava a caminho no mês fechado passa para o primeiro mês aberto; o que contou fica nele', () => {
    const l = linhaDe('n99b');
    const fechados = new Map([['2026-12', new Map([item(l), item(linhaDe('n99a'))])]]);
    expect(mesEmQueAparece(l, new Map())).toBe('2026-12');
    expect(mesEmQueAparece(l, fechados)).toBe('2027-01');
    expect(mesEmQueAparece(linhaDe('n99a'), fechados)).toBe('2026-12');
    // Caiu em janeiro o que dezembro já contou como perdido: aparece como pergunta em dezembro, não conta de novo em janeiro.
    const perdido = linhaDe('n99ln09', [ajuste({ tipo: 'nao_caiu', centavos: 120_689 })]);
    const comPerdido = new Map([['2026-12', new Map([item(perdido)])]]);
    const chegou = avaliar({ ...perdido.recebivel, debitos: [], caiu: [{ lancamentoId: 'x', dia: '2027-01-05', centavos: 120_689, como: 'sozinho' }] }, [], CONTEXTO);
    expect(mesEmQueAparece(chegou, comPerdido)).toBe('2026-12');
    // A caminho em dezembro e em janeiro, os dois fechados: segue para fevereiro.
    const dois = new Map([['2026-12', new Map([item(l)])], ['2027-01', new Map([item(l)])]]);
    expect(mesEmQueAparece(l, dois)).toBe('2027-02');
    // Janeiro fechou antes de dezembro, sem ela: fica em dezembro enquanto ele está aberto, e fechado ele pula janeiro, que não recebe nada.
    const janeiroSemEla: [string, Map<string, ItemDoFechado>] = ['2027-01', new Map()];
    expect(mesEmQueAparece(l, new Map([janeiroSemEla]))).toBe('2026-12');
    expect(mesEmQueAparece(l, new Map([janeiroSemEla, ['2026-12', new Map([item(l)])]]))).toBe('2027-02');
    // As sangrias sem depósito não passam de mês.
    const dep = avaliar({ ...CASOS.find((c) => c.id === 'dep')!.r, caiu: [] }, [], CONTEXTO);
    expect(mesEmQueAparece(dep, new Map([['2026-12', new Map([item(dep)])]]))).toBe('2026-12');
  });

  it('o mês fechado compara com a conta de hoje e só pergunta', () => {
    const agora = [linhaDe('n99a'), linhaDe('maqcr'), linhaDe('dep')];
    const copia = [
      { chave: 'n99a', situacao: 'bateu' as const, deviaCentavos: 162_646, caiuCentavos: 162_646 },
      { chave: 'maqcr', situacao: 'faltadado' as const, deviaCentavos: null, caiuCentavos: 1_788_664 },
      { chave: 'sumiu', situacao: 'bateu' as const, deviaCentavos: 10, caiuCentavos: 10 },
      // Estava a caminho e passou para o mês seguinte: não é mudança.
      { chave: 'passou', situacao: 'caminho' as const, deviaCentavos: 10, caiuCentavos: 0 },
    ];
    expect(oQueMudaria(copia, agora).map((m) => [m.chave, m.motivo])).toEqual([['dep', 'novo'], ['maqcr', 'mudou'], ['sumiu', 'saiu']]);
    expect(oQueMudaria(copia.slice(0, 1), agora.slice(0, 1))).toEqual([]);
  });
});

describe('a taxa combinada', () => {
  const t = (valeDesde: string, centesimos: number, x: Partial<TaxaCombinada> = {}): TaxaCombinada => ({
    id: valeDesde, unidadeId: CENTRO, forma: 'credito', quemCobra: 'A maquininha', centesimos, prazoDias: 30, valeDesde, temContrato: false, ...x,
  });
  it('vale da data dela para a frente, por loja e por forma', () => {
    const taxas = [t('2026-12-10', 219), t('2026-08-01', 249), t('2026-08-01', 110, { forma: 'debito' }), t('2026-01-01', 300, { unidadeId: NORTE })];
    expect(combinadaEm(taxas, CENTRO, 'credito', '2026-12-09')?.centesimos).toBe(249);
    expect(combinadaEm(taxas, CENTRO, 'credito', '2026-12-10')?.centesimos).toBe(219);
    expect(combinadaEm(taxas, CENTRO, 'debito', '2026-12-10')?.centesimos).toBe(110);
    expect(combinadaEm(taxas, NORTE, 'credito', '2026-12-10')?.centesimos).toBe(300);
    expect(combinadaEm(taxas, CENTRO, 'credito', '2026-07-31')).toBeNull();
    expect(combinadaEm(taxas, CENTRO, 'vr', '2026-12-10')).toBeNull();
  });
  it('a taxa em centavos, arredondada uma vez', () => {
    expect([taxaEmCentavos(1_840_000, 249), taxaEmCentavos(930_000, 110), taxaEmCentavos(633_350, 99), taxaEmCentavos(8_650, 99), taxaEmCentavos(215_000, 360)]).toEqual([45_816, 10_230, 6_270, 86, 7_740]);
  });
  it('a situação de cada forma no mês', () => {
    const comb = { centesimos: 249, prazoDias: 30 };
    expect(situacaoDaTaxa(comb, { centesimos: 279, prazoDias: 30 })).toBe('acima');
    expect(situacaoDaTaxa(comb, { centesimos: 249, prazoDias: 31 })).toBe('prazo');
    expect(situacaoDaTaxa(comb, { centesimos: 249, prazoDias: 30 })).toBe('igual');
    expect(situacaoDaTaxa(comb, { centesimos: 239, prazoDias: null })).toBe('igual');
    expect(situacaoDaTaxa(comb, null)).toBe('falta');
    expect(situacaoDaTaxa(comb, { centesimos: null, prazoDias: null })).toBe('falta');
    expect(situacaoDaTaxa(null, { centesimos: 249, prazoDias: 30 })).toBe('semcomb');
    expect(situacaoDaTaxa(null, null)).toBe('semcomb');
  });
});
